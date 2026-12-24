import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import type { WASocket } from '@whiskeysockets/baileys';
import { getLogger } from '../utils/logger';

const log = getLogger();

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
 * Lo que este módulo SÍ hace (desde 2026-12-24, persistente):
 * contar cada fallo que Baileys nos reporta como stub CIPHERTEXT,
 * agrupado por chat, en SQLite (`decrypt_failures`, sobrevive a
 * restart/redeploy del Render — antes era solo memoria y moría a cada
 * reinicio). Cuando un grupo acumula DECRYPT_ALERT_THRESHOLD fallos en
 * DECRYPT_ALERT_WINDOW_MS, registra un `error` contable y deja un aviso
 * pendiente: `sendDecryptAlert(sock, groupId)` lo manda al grupo
 * (el envío no depende de descifrar). El panel (`/api/decrypt-diag`)
 * muestra el historial persistido y los grupos con aviso pendiente.
 *
 * Punto de enganche real (verificado en @whiskeysockets/baileys v7):
 *   - `lib/Utils/decode-wa-message.js`: `decrypt()` captura el SignalError,
 *     pone `messageStubType = CIPHERTEXT` y `messageStubParameters = [error]`.
 *   - `lib/Socket/messages-recv.js`: `handleMessage` envía el retry receipt
 *     y luego cae en `upsertMessage(msg, 'notify')`, así que el stub LLEGA a
 *     nuestro handler de `messages.upsert`. El dispatcher (`dispatcher.ts`)
 *     detecta el stub ahí y llama a `recordDecryptFailure`.
 *
 * NOTA SOBRE BAILEYS 7.2.2+ (avaliação 2026-12-24): o suporte nativo a
 * sound sticker e os fixes de LID/retry/metadados de sticker dessa versão
 * JÁ ESTÃO no 7.3.0 que o bot usa — e o `no sender key record` continuou
 * acontecendo no 7.3.0 (150 falhas em 2026-12-24 07:55–08:06). Ou seja:
 * o upgrade NÃO resolve a descriptografia; o conserto segue operacional
 * (remover e adicionar o bot no grupo de novo).
 */

export interface DecryptGroupStat {
  groupId: string;
  count: number;
  /** Epoch ms del primer fallo registrado en ese grupo. */
  firstAt: number;
  /** Epoch ms del último fallo registrado en ese grupo. */
  lastAt: number;
  /** Fallos en la ventana actual de alerta (10 min). */
  windowCount: number;
  /** ¿Hay un aviso pendiente de enviar a este grupo? */
  alertPending: boolean;
}

export interface DecryptStats {
  total: number;
  byGroup: DecryptGroupStat[];
  lastError: string | null;
  /** ¿Los contadores vienen de SQLite (sobreviven al restart)? */
  persisted: boolean;
  /** Grupos con aviso pendiente (umbral cruzado, aviso aún no enviado). */
  alertsPending: string[];
}

/** 5 fallos en 10 minutos en un grupo = aviso (una sola vez por ventana). */
export const DECRYPT_ALERT_THRESHOLD = 5;
export const DECRYPT_ALERT_WINDOW_MS = 10 * 60 * 1000;

/** Tope de grupos distintos guardados: evita que un flood de chats crezca sin límite. */
const MAX_TRACKED_GROUPS = 500;

const counts = new Map<string, { count: number; firstAt: number; lastAt: number; windowStart: number; windowCount: number; alertedAt: number | null }>();
let totalFailures = 0;
let lastError: string | null = null;

// ---------------------------------------------------------------------------
// Persistencia SQLite (misma base del bot, `el-jefe.db`, modo WAL).
// Conexión perezosa y separada de la principal: si no se puede abrir
// (p. ej. en tests sin DATA_DIR), todo sigue en memoria y nada lanza.
// ---------------------------------------------------------------------------

let persistDb: Database.Database | null = null;
let persistTried = false;

function decryptDbPath(): string | null {
  try {
    const dataDir = process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(process.cwd(), 'data');
    const dbPath = path.join(dataDir, 'el-jefe.db');
    // Solo persistir si la base ya existe (la crea openDatabase al arrancar
    // el bot): no crear archivos en tests ni en arranques parciales.
    if (!process.env.DATA_DIR && !fs.existsSync(dbPath)) return null;
    return dbPath;
  } catch {
    return null;
  }
}

function getPersistDb(): Database.Database | null {
  if (persistTried) return persistDb;
  persistTried = true;
  try {
    const dbPath = decryptDbPath();
    if (!dbPath) return null;
    const db = new Database(dbPath);
    db.pragma('busy_timeout = 5000');
    db.exec(
      `CREATE TABLE IF NOT EXISTS decrypt_failures (
        group_id TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0,
        first_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL,
        last_error TEXT,
        window_start INTEGER NOT NULL,
        window_count INTEGER NOT NULL DEFAULT 0,
        alerted_at INTEGER
      )`,
    );
    persistDb = db;
  } catch {
    persistDb = null;
  }
  return persistDb;
}

/** Carga el historial persistido a memoria (una vez por proceso). */
function loadPersisted(): void {
  const db = getPersistDb();
  if (!db) return;
  try {
    const rows = db
      .prepare(
        'SELECT group_id, count, first_at, last_at, last_error, window_start, window_count, alerted_at FROM decrypt_failures',
      )
      .all() as Array<{
      group_id: string;
      count: number;
      first_at: number;
      last_at: number;
      last_error: string | null;
      window_start: number;
      window_count: number;
      alerted_at: number | null;
    }>;
    for (const r of rows) {
      counts.set(r.group_id, {
        count: r.count,
        firstAt: r.first_at,
        lastAt: r.last_at,
        windowStart: r.window_start,
        windowCount: r.window_count,
        alertedAt: r.alerted_at,
      });
      totalFailures += r.count;
      if (r.last_error) lastError = r.last_error;
    }
    if (rows.length > 0) {
      const last = rows.reduce((a, b) => (b.last_at > a.last_at ? b : a));
      lastError = last.last_error ?? lastError;
    }
  } catch {
    /* el diagnóstico nunca debe romper el pipeline de mensajes */
  }
}

let loadedPersisted = false;

function ensureLoaded(): void {
  if (loadedPersisted) return;
  loadedPersisted = true;
  loadPersisted();
}

function persistFailure(
  groupId: string,
  stat: { count: number; firstAt: number; lastAt: number; windowStart: number; windowCount: number; alertedAt: number | null },
  error: string,
): void {
  const db = getPersistDb();
  if (!db) return;
  try {
    db.prepare(
      `INSERT INTO decrypt_failures (group_id, count, first_at, last_at, last_error, window_start, window_count, alerted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(group_id) DO UPDATE SET
         count = excluded.count,
         last_at = excluded.last_at,
         last_error = excluded.last_error,
         window_start = excluded.window_start,
         window_count = excluded.window_count,
         alerted_at = excluded.alerted_at`,
    ).run(groupId, stat.count, stat.firstAt, stat.lastAt, error, stat.windowStart, stat.windowCount, stat.alertedAt);
    // Evicción: si hay demasiados grupos, soltar el más antiguo.
    const total = (db.prepare('SELECT COUNT(*) AS n FROM decrypt_failures').get() as { n: number }).n;
    if (total > MAX_TRACKED_GROUPS) {
      db.prepare(
        'DELETE FROM decrypt_failures WHERE group_id IN (SELECT group_id FROM decrypt_failures ORDER BY last_at ASC LIMIT ?)',
      ).run(total - MAX_TRACKED_GROUPS);
    }
  } catch {
    /* persistir nunca debe romper el pipeline */
  }
}

/**
 * Registra un fallo de descifrado reportado por Baileys para un chat.
 * `error` es el texto que Baileys pone en `messageStubParameters[0]`
 * (p. ej. "no sender key record"). Nunca lanza.
 * Al cruzar el umbral (5 fallos en 10 min), registra un `error` contable
 * y marca el aviso como pendiente (ver `sendDecryptAlert`).
 */
export function recordDecryptFailure(groupId: string, error: string): void {
  try {
    ensureLoaded();
    const id = groupId || 'unknown';
    const err = error || 'unknown decrypt failure';
    const now = Date.now();
    totalFailures += 1;
    lastError = err;
    let stat = counts.get(id);
    if (!stat) {
      if (counts.size >= MAX_TRACKED_GROUPS) {
        // Evicción simple: soltar el grupo con el fallo más antiguo.
        let oldestKey: string | null = null;
        let oldestAt = Infinity;
        for (const [key, s] of counts) {
          if (s.lastAt < oldestAt) {
            oldestAt = s.lastAt;
            oldestKey = key;
          }
        }
        if (oldestKey) counts.delete(oldestKey);
      }
      stat = { count: 0, firstAt: now, lastAt: now, windowStart: now, windowCount: 0, alertedAt: null };
      counts.set(id, stat);
    }
    stat.count += 1;
    stat.lastAt = now;
    // Ventana de alerta: si el último fallo es de hace más de 10 min,
    // la ventana se reinicia (y el aviso puede volver a dispararse).
    if (now - stat.windowStart > DECRYPT_ALERT_WINDOW_MS) {
      stat.windowStart = now;
      stat.windowCount = 0;
      stat.alertedAt = null;
    }
    stat.windowCount += 1;
    if (stat.windowCount === DECRYPT_ALERT_THRESHOLD && !stat.alertedAt) {
      stat.alertedAt = -1; // marcado como pendiente (aún no enviado)
      log.error(
        { groupId: id, windowCount: stat.windowCount, lastError: err },
        'DESCRIPCIÓN FALLIDA: no puedo leer los mensajes de este grupo (no sender key record). Quita el bot del grupo y vuelve a meterlo. Ver /api/decrypt-diag.',
      );
    }
    persistFailure(id, stat, err);
  } catch {
    /* el diagnóstico nunca debe romper el pipeline de mensajes */
  }
}

/** ¿Este grupo cruzó el umbral y aún no recibió el aviso? */
export function decryptAlertPending(groupId: string): boolean {
  ensureLoaded();
  const stat = counts.get(groupId || 'unknown');
  return !!stat && stat.alertedAt === -1;
}

/** Grupos con aviso pendiente (para el panel o un chequeo periódico). */
export function getDecryptAlertsPending(): string[] {
  ensureLoaded();
  return [...counts.entries()]
    .filter(([, s]) => s.alertedAt === -1)
    .map(([id]) => id);
}

/** Texto del aviso al grupo (español neutro, sin jerga). */
export function getDecryptAlertMessage(groupId: string, count: number): string {
  void groupId;
  return (
    `no estoy pudiendo leer los mensajes de este grupo (${count} mensajes perdidos por error de descifrado). ` +
    `para arreglarlo, un admin tiene que sacarme del grupo y volver a meterme, y después mandar /activar de nuevo. ` +
    `no es un fallo del sticker ni del comando: es la clave de cifrado del grupo, que se renegocia al reingresar.`
  );
}

/** Marca el aviso como enviado (para no repetirlo en la misma ventana). */
export function markDecryptAlertSent(groupId: string): void {
  try {
    ensureLoaded();
    const stat = counts.get(groupId || 'unknown');
    if (!stat) return;
    stat.alertedAt = Date.now();
    persistFailure(groupId, stat, lastError ?? '');
  } catch {
    /* nunca lanzar */
  }
}

/**
 * Envía el aviso al grupo si está pendiente. El envío NO depende de
 * descifrar (es un mensaje saliente normal). Devuelve true si lo envió.
 * CABLEADO: llamar desde el dispatcher (o un chequeo periódico) cuando
 * `decryptAlertPending(groupId)` sea true — una línea:
 *   `if (decryptAlertPending(chatId)) void sendDecryptAlert(sock, chatId);`
 * Nunca lanza.
 */
export async function sendDecryptAlert(sock: WASocket, groupId: string): Promise<boolean> {
  try {
    if (!decryptAlertPending(groupId)) return false;
    const stat = counts.get(groupId);
    const count = stat?.windowCount ?? 0;
    await sock.sendMessage(groupId, { text: getDecryptAlertMessage(groupId, count) });
    markDecryptAlertSent(groupId);
    log.info({ groupId, count }, 'Aviso de descifrado enviado al grupo');
    return true;
  } catch (err) {
    log.warn({ err, groupId }, 'No se pudo enviar el aviso de descifrado al grupo');
    return false;
  }
}

/**
 * Instantánea de los fallos de descifrado registrados (persistidos en
 * SQLite cuando hay base disponible; en memoria si no). `byGroup` viene
 * ordenado por número de fallos (desc) y luego por último fallo (desc).
 * `total` es el acumulado histórico, no solo de esta sesión.
 */
export function getDecryptStats(): DecryptStats {
  ensureLoaded();
  const byGroup: DecryptGroupStat[] = [...counts.entries()]
    .map(([groupId, stat]) => ({
      groupId,
      count: stat.count,
      firstAt: stat.firstAt,
      lastAt: stat.lastAt,
      windowCount: stat.windowCount,
      alertPending: stat.alertedAt === -1,
    }))
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  return {
    total: totalFailures,
    byGroup,
    lastError,
    persisted: getPersistDb() !== null,
    alertsPending: getDecryptAlertsPending(),
  };
}
