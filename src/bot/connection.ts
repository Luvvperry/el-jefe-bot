import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import type { WASocket } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import { HttpsProxyAgent } from 'hpagent';
import type { BotConfig } from '../config';
import type { AiClient } from '../ai/gemini';
import { handleIncomingMessage } from '../events/message';
import type { RouterDeps } from '../events/message';
import { createMessageDispatcher } from './dispatcher';
import { handleGroupParticipants } from '../events/group';
import { getLogger, recordError } from '../utils/logger';
import { setConnected, setDisconnectReason, setQrAvailable, setBotJid, getBotState } from './state';
import { pruneProcessedMessages } from '../database';

const log = getLogger();

export interface BotHandle {
  stop: () => Promise<void>;
  getSock: () => WASocket | null;
}

function normalizeJid(raw: string | undefined): string {
  if (!raw) return '';
  // Baileys a veces devuelve "123456:78@s.whatsapp.net"; las menciones usan "123456@s.whatsapp.net".
  const [user] = raw.split(':');
  return user.includes('@') ? user : `${user}@s.whatsapp.net`;
}

function statusCodeOf(err: unknown): number | undefined {
  const e = err as { output?: { statusCode?: number }; status?: number } | undefined;
  return e?.output?.statusCode ?? e?.status;
}

// En entornos donde la salida a internet pasa por un proxy HTTP(S)
// (variables HTTPS_PROXY / https_proxy), el WebSocket de Baileys no usa
// el proxy solo: hay que pasarle un agente explícito o el TLS falla.
// Sin proxy configurado devuelve undefined y la conexión es directa.
function getProxyAgent(): HttpsProxyAgent | undefined {
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.ALL_PROXY ?? process.env.all_proxy;
  if (!proxy) return undefined;
  try {
    return new HttpsProxyAgent({ proxy });
  } catch {
    return undefined;
  }
}

export async function startBot(config: BotConfig, db: Database.Database, ai: AiClient | null): Promise<BotHandle> {
  let sock: WASocket | null = null;
  let stopped = false;
  let reconnectAttempts = 0;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let pairingRequested = false;

  const qrPath = path.join(config.dataDir, 'qr.png');

  async function connect(): Promise<void> {
    if (stopped) return;
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      logger: log.child({ module: 'baileys' }),
      printQRInTerminal: false,
      agent: getProxyAgent(),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, log.child({ module: 'baileys-keys' })),
      },
      browser: ['CHAKA BOT', 'Chrome', '1.0.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      // Latido cada 20 s para que el proxy no cierre el WebSocket por
      // inactividad (causa de los cortes con código 428).
      keepAliveIntervalMs: 20_000,
    });

    sock.ev.on('creds.update', saveCreds);

    // Vinculación por código (sin QR): si PAIRING_PHONE está configurado y
    // no hay sesión guardada, se pide el código de 8 caracteres que el
    // usuario escribe en el teléfono (Dispositivos vinculados → vincular
    // con número). El código expira en pocos minutos: si caduca, basta
    // reiniciar el bot para pedir uno nuevo.
    // IMPORTANTE: se pide UNA sola vez por proceso. Cada vez que se pide un
    // código nuevo, el anterior deja de funcionar; si la reconexión pidiera
    // otro, el usuario estaría escribiendo un código ya inválido.
    if (config.pairingPhone && !state.creds.registered && !pairingRequested) {
      pairingRequested = true;
      const codePath = path.join(config.dataDir, 'pairing-code.txt');
      const requestCode = async (attempt: number): Promise<void> => {
        try {
          const code = await (sock as WASocket).requestPairingCode(config.pairingPhone as string);
          fs.writeFileSync(codePath, `${code}\n`, 'utf8');
          log.info(`Código de vinculación para ${config.pairingPhone}: ${code} — escríbelo en WhatsApp → Dispositivos vinculados → Vincular un dispositivo → vincular con número.`);
        } catch (err) {
          log.warn({ err }, `No se pudo pedir el código de vinculación (intento ${attempt})`);
          if (attempt < 2) setTimeout(() => void requestCode(attempt + 1), 5_000);
        }
      };
      // Pequeña espera: en algunas versiones pedirlo al instante falla.
      setTimeout(() => void requestCode(1), 3_000);
    }

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        // Sesión guardada inválida: las credenciales dicen "registered" pero
        // WhatsApp pide registrarse de nuevo (el emparejamiento anterior no
        // se completó del lado del servidor). Borrar y pedir código nuevo.
        if (state.creds.registered && config.pairingPhone) {
          log.warn('La sesión guardada no es válida en WhatsApp. Borrando credenciales y pidiendo un código de vinculación nuevo.');
          pairingRequested = false;
          try {
            fs.rmSync(config.authDir, { recursive: true, force: true });
            fs.mkdirSync(config.authDir, { recursive: true });
          } catch { /* ignorar */ }
          scheduleReconnect(3_000);
          return;
        }
        setQrAvailable(true);
        log.info('Escanea el QR con el número secundario de WhatsApp (CHAKA BOT).');
        try {
          qrcodeTerminal.generate(qr, { small: true });
        } catch { /* no pasa nada */ }
        try {
          await QRCode.toFile(qrPath, qr, { width: 320, margin: 2 });
          log.info(`QR guardado también en ${qrPath} (visible en el panel).`);
        } catch (err) {
          log.warn({ err }, 'No se pudo guardar el QR como imagen');
        }
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        setConnected(true);
        setQrAvailable(false);
        try {
          fs.unlinkSync(qrPath);
        } catch { /* no existía */ }
        const me = normalizeJid(sock?.user?.id);
        setBotJid(me || null);
        log.info(`CHAKA BOT conectado como ${me}. Grupos: esperando mensajes...`);
      }

      if (connection === 'close') {
        setConnected(false);
        const code = statusCodeOf(lastDisconnect?.error);
        const reason = `desconectado (código ${code ?? '?'})`;
        setDisconnectReason(reason);
        log.warn(`Conexión cerrada: ${reason}`);
        recordError(`WhatsApp: ${reason}`);

        if (code === DisconnectReason.loggedOut) {
          // Sesión cerrada desde el teléfono: hay que escanear el QR de nuevo.
          log.error('Sesión cerrada (loggedOut). Borrando credenciales: escanea el QR de nuevo con el número secundario.');
          try {
            fs.rmSync(config.authDir, { recursive: true, force: true });
            fs.mkdirSync(config.authDir, { recursive: true });
          } catch { /* ignorar */ }
          scheduleReconnect(5_000);
          return;
        }
        if (code === DisconnectReason.restartRequired) {
          scheduleReconnect(1_000);
          return;
        }
        scheduleReconnect();
      }
    });

    // Dispatcher con paralelismo limitado + orden por chat (ver dispatcher.ts):
    // un /play lento en un grupo ya no congela los demás; dentro de cada chat
    // los mensajes siguen procesándose en orden. Se crea por conexión porque
    // los callbacks de presencia cierran sobre el `sock` vigente.
    const dispatcher = createMessageDispatcher({
      handle: (deps, msg) => handleIncomingMessage(deps, msg),
      composing: (chatId) => {
        void sock?.sendPresenceUpdate('composing', chatId).catch(() => {});
      },
      composingDone: (chatId) => {
        void sock?.sendPresenceUpdate('paused', chatId).catch(() => {});
      },
      onDrop: (chatId, reason) => {
        recordError(`Dispatcher: mensaje descartado en ${chatId} (${reason})`);
      },
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      const botJid = normalizeJid(sock?.user?.id);
      const deps: RouterDeps = { sock: sock as WASocket, db, ai, config, botJid };
      for (const msg of messages) {
        dispatcher.dispatch(deps, msg);
      }
    });

    sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
      await handleGroupParticipants(sock as WASocket, db, id, participants.map((p) => p.id), action);
    });
  }

  function scheduleReconnect(delayMs?: number): void {
    if (stopped) return;
    reconnectAttempts += 1;
    const delay = delayMs ?? Math.min(1_000 * 2 ** reconnectAttempts, 60_000);
    log.info(`Reconectando en ${Math.round(delay / 1000)}s (intento ${reconnectAttempts})...`);
    reconnectTimer = setTimeout(() => {
      void connect().catch((err) => {
        log.error({ err }, 'Error al reconectar');
        scheduleReconnect();
      });
    }, delay);
    // Sin unref: este temporizador debe mantener vivo el proceso durante
    // la reconexión. Con unref, si no quedaba otro handle activo, Node
    // apagaba el bot en silencio en plena reconexión.
  }

  // Limpieza diaria de IDs de mensajes procesados.
  const pruneTimer = setInterval(() => {
    try {
      pruneProcessedMessages(db, 7);
    } catch { /* no romper */ }
  }, 24 * 60 * 60_000);
  pruneTimer.unref?.();

  await connect();

  return {
    getSock: () => sock,
    stop: async () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(pruneTimer);
      try {
        sock?.end(undefined);
      } catch { /* ya cerrado */ }
      log.info('CHAKA BOT detenido.');
    },
  };
}

export function botStatusSummary(): ReturnType<typeof getBotState> {
  return getBotState();
}
