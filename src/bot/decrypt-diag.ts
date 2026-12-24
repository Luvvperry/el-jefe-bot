/**
 * Diagnóstico de fallos de descifrado (Signal / sender keys) — SOLO diagnóstico.
 *
 * QUÉ ES ESTO (léelo antes de pedirle un milagro):
 * ------------------------------------------------
 * Cuando WhatsApp entrega un mensaje de grupo que el bot no puede descifrar
 * (típico: `SignalError: no sender key record`, código `NO_SESSION`), Baileys
 * NO entrega el mensaje al router: lo registra en su propio log, envía un
 * "retry receipt" al remitente pidiendo que lo reenvíe y, si el reenvío
 * tampoco trae claves, el mensaje se pierde. Lo único que sí llega a la app
 * es el "stub" CIPHERTEXT vía `messages.upsert` (`messageStubType === 2`,
 * `messageStubParameters[0]` con el texto del error, p. ej.
 * "no sender key record").
 *
 * ESTE MÓDULO NO CURA NADA. No existe un fix en código para una sender key
 * ausente: la clave vive en el teléfono del remitente y en el Signal store
 * del bot, y ningún código nuestro puede inventarla. Los únicos caminos
 * reales son:
 *   1. El reenvío automático vía retry receipt (Baileys ya lo hace solo).
 *   2. Que el remitente vuelva a enviar el mensaje.
 *   3. Sacar el número del bot del grupo y volver a meterlo (las sender keys
 *      del grupo se renegocian y el problema suele desaparecer).
 *   4. Si el problema es generalizado tras un emparejamiento nuevo, borrar
 *      la sesión y volver a vincular (último recurso: se pierden las claves).
 *
 * Lo que este módulo SÍ hace: contar cada fallo que Baileys nos reporta como
 * stub CIPHERTEXT, agrupado por chat, con el último error visto. Sirve para
 * responder "¿qué grupos están afectados y desde cuándo?" en vez de cazar el
 * fallo en el log crudo. Los contadores son EN MEMORIA: se pierden al
 * reiniciar el proceso (a propósito: es diagnóstico efímero, no telemetría).
 *
 * Punto de enganche real (verificado en @whiskeysockets/baileys v7):
 *   - `lib/Utils/decode-wa-message.js`: `decrypt()` captura el SignalError,
 *     pone `messageStubType = CIPHERTEXT` y `messageStubParameters = [error]`.
 *   - `lib/Socket/messages-recv.js`: `handleMessage` envía el retry receipt
 *     y luego cae en `upsertMessage(msg, 'notify')`, así que el stub LLEGA a
 *     nuestro handler de `messages.upsert`. El dispatcher (`dispatcher.ts`)
 *     detecta el stub ahí y llama a `recordDecryptFailure`.
 */

export interface DecryptGroupStat {
  groupId: string;
  count: number;
  /** Epoch ms del último fallo registrado en ese grupo. */
  lastAt: number;
}

export interface DecryptStats {
  total: number;
  byGroup: DecryptGroupStat[];
  lastError: string | null;
}

/** Tope de grupos distintos guardados: evita que un flood de chats crezca sin límite. */
const MAX_TRACKED_GROUPS = 500;

const counts = new Map<string, { count: number; lastAt: number }>();
let totalFailures = 0;
let lastError: string | null = null;

/**
 * Registra un fallo de descifrado reportado por Baileys para un chat.
 * `error` es el texto que Baileys pone en `messageStubParameters[0]`
 * (p. ej. "no sender key record"). Nunca lanza.
 */
export function recordDecryptFailure(groupId: string, error: string): void {
  try {
    const id = groupId || 'unknown';
    const err = error || 'unknown decrypt failure';
    totalFailures += 1;
    lastError = err;
    const prev = counts.get(id);
    if (prev) {
      prev.count += 1;
      prev.lastAt = Date.now();
    } else {
      if (counts.size >= MAX_TRACKED_GROUPS) {
        // Evicción simple: soltar el grupo con el fallo más antiguo.
        let oldestKey: string | null = null;
        let oldestAt = Infinity;
        for (const [key, stat] of counts) {
          if (stat.lastAt < oldestAt) {
            oldestAt = stat.lastAt;
            oldestKey = key;
          }
        }
        if (oldestKey) counts.delete(oldestKey);
      }
      counts.set(id, { count: 1, lastAt: Date.now() });
    }
  } catch {
    /* el diagnóstico nunca debe romper el pipeline de mensajes */
  }
}

/**
 * Instantánea de los fallos de descifrado registrados en este proceso.
 * `byGroup` viene ordenado por número de fallos (desc) y luego por
 * último fallo (desc). `total` es el acumulado desde el arranque.
 */
export function getDecryptStats(): DecryptStats {
  const byGroup: DecryptGroupStat[] = [...counts.entries()]
    .map(([groupId, stat]) => ({ groupId, count: stat.count, lastAt: stat.lastAt }))
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  return { total: totalFailures, byGroup, lastError };
}
