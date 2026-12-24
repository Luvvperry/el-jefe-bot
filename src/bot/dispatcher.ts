/**
 * Dispatcher de mensajes entrantes: paralelismo con orden por chat.
 *
 * EL PROBLEMA QUE RESUELVE:
 * Antes, `messages.upsert` hacía `for (msg) await handleIncomingMessage(...)`:
 * un solo `/play` (yt-dlp hasta 180 s), una llamada a Gemini sin timeout o
 * cualquier comando lento bloqueaba TODOS los demás chats hasta terminar.
 *
 * EL DISEÑO (3 piezas):
 *   1. Pool global limitado (semáforo, por defecto 4 handlers a la vez):
 *      chats distintos corren en paralelo; un comando lento en el grupo A ya
 *      no congela el grupo B.
 *   2. Fila por chat (cadena de promesas por `remoteJid`): los mensajes del
 *      MISMO chat se ejecutan en orden de llegada, uno tras otro. Esto evita
 *      carreras en economía, juegos y XP, donde dos comandos del mismo grupo
 *      tocando la misma fila de SQLite no pueden solaparse.
 *   3. Backpressure con descarte elegante: si la cola global o la de un chat
 *      se llena (p. ej. un flood), el mensaje nuevo se descarta con un log
 *      `warn` y un contador, en vez de acumular promesas hasta agotar memoria.
 *
 * Además el dispatcher es el punto donde se detectan los stubs CIPHERTEXT de
 * Baileys (mensajes que fallaron al descifrar): se registran en
 * `decrypt-diag.ts` y NO ocupan un slot de la cola ni llegan al router (el
 * router no podría hacer nada con ellos: no tienen texto).
 *
 * Presencia ("escribiendo..."): antes de ejecutar el handler se dispara
 * `composing(chatId)` y al terminar `composingDone(chatId)` — ambos
 * fire-and-forget, provistos por `connection.ts` vía
 * `sock.sendPresenceUpdate`. Si el socket falla, se traga el error: la
 * presencia nunca debe romper el procesamiento.
 *
 * GARANTÍAS:
 * - `dispatch()` nunca lanza y nunca bloquea al llamador (encola y vuelve).
 * - Un handler que rechaza no rompe la cadena del chat ni el pool.
 * - Los mensajes propios (`fromMe`) y `status@broadcast` se descartan aquí
 *   porque el router los ignoraría igual (primeras líneas de
 *   `handleIncomingMessage`); así no gastan slots ni disparan "escribiendo".
 *   Excepción: un stub CIPHERTEXT propio SÍ se registra (es el mismo
 *   problema de sender keys, visto desde el otro lado).
 */
import type { WAMessage } from '@whiskeysockets/baileys';
import { WAMessageStubType } from '@whiskeysockets/baileys';
import type { RouterDeps } from '../events/message';
import { recordDecryptFailure, decryptAlertPending, sendDecryptAlert } from './decrypt-diag';
import { getLogger } from '../utils/logger';

const log = getLogger();

export interface DispatcherOptions {
  /** Handlers simultáneos como máximo en todos los chats. Por defecto 4. */
  maxConcurrent?: number;
  /** Mensajes en espera (encolados, sin correr) como máximo en total. Por defecto 200. */
  maxPending?: number;
  /** Mensajes en espera como máximo por chat. Por defecto 20. */
  maxPerChat?: number;
  /** El trabajo real por mensaje (normalmente `handleIncomingMessage`). */
  handle: (deps: RouterDeps, msg: WAMessage) => Promise<void>;
  /** Fire-and-forget: mostrar "escribiendo..." en el chat. */
  composing?: (chatId: string) => void;
  /** Fire-and-forget: quitar el "escribiendo..." al terminar. */
  composingDone?: (chatId: string) => void;
  /** Avisado cuando un mensaje se descarta por backpressure. */
  onDrop?: (chatId: string, reason: string) => void;
}

export interface Dispatcher {
  /** Encola un mensaje. Nunca lanza ni espera a que se procese. */
  dispatch(deps: RouterDeps, msg: WAMessage): void;
  activeCount(): number;
  pendingCount(): number;
  droppedCount(): number;
}

const DEFAULT_MAX_CONCURRENT = 4;
const DEFAULT_MAX_PENDING = 200;
const DEFAULT_MAX_PER_CHAT = 20;

export function createMessageDispatcher(opts: DispatcherOptions): Dispatcher {
  const maxConcurrent = opts.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  const maxPending = opts.maxPending ?? DEFAULT_MAX_PENDING;
  const maxPerChat = opts.maxPerChat ?? DEFAULT_MAX_PER_CHAT;

  // Cadena por chat: cada mensaje espera a que termine el anterior del mismo chat.
  const chains = new Map<string, Promise<void>>();
  // En espera por chat (para el tope por chat).
  const perChatPending = new Map<string, number>();
  // Semáforo global: resolvers en espera de un slot, en orden FIFO.
  const slotWaiters: Array<() => void> = [];
  let active = 0;
  let pending = 0;
  let dropped = 0;

  function acquireSlot(): Promise<() => void> {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve(releaseSlot);
    }
    return new Promise<() => void>((resolve) => {
      slotWaiters.push(() => {
        active += 1;
        resolve(releaseSlot);
      });
    });
  }

  function releaseSlot(): void {
    active -= 1;
    const next = slotWaiters.shift();
    if (next) next();
  }

  function dispatch(deps: RouterDeps, msg: WAMessage): void {
    const chatId = msg.key?.remoteJid ?? '';
    if (!chatId) return;

    // 1) Stub CIPHERTEXT: Baileys no pudo descifrar este mensaje. No tiene
    //    texto ni contenido útil: solo diagnóstico, sin cola ni router.
    if (msg.messageStubType === WAMessageStubType.CIPHERTEXT) {
      const error = msg.messageStubParameters?.[0] ?? 'unknown decrypt failure';
      recordDecryptFailure(chatId, error);
      log.warn({ chatId, error, msgId: msg.key?.id }, 'Mensaje no descifrado (stub CIPHERTEXT): Baileys envió retry receipt');
      // Aviso al grupo al cruzar el umbral (5 fallos en 10 min): el envío
      // NO depende de descifrar, y sin este cableado el aviso quedaba solo
      // en el panel + log y el grupo seguía ciego. sendDecryptAlert marca
      // el aviso como enviado, así que no se repite en la misma ventana.
      if (chatId.endsWith('@g.us') && decryptAlertPending(chatId)) {
        void sendDecryptAlert(deps.sock, chatId);
      }
      return;
    }

    // 2) El router ignoraría estos dos casos sin ningún efecto secundario.
    if (msg.key?.fromMe) return;
    if (chatId === 'status@broadcast') return;

    // 3) Backpressure: descartar con log en vez de dejar crecer la cola.
    if (pending >= maxPending) {
      dropped += 1;
      log.warn({ chatId, pending, msgId: msg.key?.id }, 'Cola de mensajes llena: descartando mensaje (backpressure)');
      opts.onDrop?.(chatId, 'global-queue-full');
      return;
    }
    const chatPending = perChatPending.get(chatId) ?? 0;
    if (chatPending >= maxPerChat) {
      dropped += 1;
      log.warn({ chatId, chatPending, msgId: msg.key?.id }, 'Cola del chat llena: descartando mensaje (backpressure)');
      opts.onDrop?.(chatId, 'chat-queue-full');
      return;
    }

    pending += 1;
    perChatPending.set(chatId, chatPending + 1);

    const prev = chains.get(chatId) ?? Promise.resolve();
    const task = prev.then(async () => {
      pending -= 1;
      const left = (perChatPending.get(chatId) ?? 1) - 1;
      if (left <= 0) perChatPending.delete(chatId);
      else perChatPending.set(chatId, left);

      const release = await acquireSlot();
      try {
        try {
          opts.composing?.(chatId);
        } catch {
          /* presencia es best-effort */
        }
        await opts.handle(deps, msg);
      } catch (err) {
        // handleIncomingMessage ya captura sus propios errores; esto es el cinturón.
        log.error({ err, chatId, msgId: msg.key?.id }, 'Error en el handler del dispatcher');
      } finally {
        try {
          opts.composingDone?.(chatId);
        } catch {
          /* presencia es best-effort */
        }
        release();
      }
    });

    // La cadena guardada nunca rechaza: un fallo no rompe el siguiente mensaje del chat.
    const settled = task.catch(() => {});
    chains.set(chatId, settled);
    void settled.then(() => {
      if (chains.get(chatId) === settled) chains.delete(chatId);
    });
  }

  return {
    dispatch,
    activeCount: () => active,
    pendingCount: () => pending,
    droppedCount: () => dropped,
  };
}
