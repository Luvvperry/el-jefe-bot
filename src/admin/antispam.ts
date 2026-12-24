import type Database from 'better-sqlite3';
import { logAdminAction } from '../database';

/** Detección de flood: N mensajes en una ventana corta. */
interface FloodState {
  timestamps: number[];
  warnedAt: number;
}

const floodMap = new Map<string, FloodState>();

export interface SpamCheck {
  isSpam: boolean;
  reason?: string;
}

/**
 * Antispam: si un usuario manda más de `maxMessages` en `windowMs`, es flood.
 * Devuelve true solo una vez por ventana para no spamear avisos.
 */
export function checkFlood(
  groupId: string,
  userJid: string,
  maxMessages = 8,
  windowMs = 10_000,
): SpamCheck {
  const key = `${groupId}:${userJid}`;
  const now = Date.now();
  const state = floodMap.get(key) ?? { timestamps: [], warnedAt: 0 };
  state.timestamps = state.timestamps.filter((t) => now - t < windowMs);
  state.timestamps.push(now);
  floodMap.set(key, state);

  if (state.timestamps.length > maxMessages) {
    if (now - state.warnedAt < 30_000) return { isSpam: false };
    state.warnedAt = now;
    return { isSpam: true, reason: `flood: ${state.timestamps.length} mensajes en ${windowMs / 1000}s` };
  }
  return { isSpam: false };
}

/** Mensaje repetido muchas veces seguidas (mismo texto exacto). */
const lastMessage = new Map<string, { text: string; count: number }>();

export function checkRepeatedMessage(groupId: string, userJid: string, text: string, maxRepeats = 4): boolean {
  const key = `${groupId}:${userJid}`;
  const prev = lastMessage.get(key);
  if (prev && prev.text === text) {
    prev.count += 1;
    if (prev.count >= maxRepeats) {
      prev.count = 0;
      return true;
    }
    return false;
  }
  lastMessage.set(key, { text, count: 1 });
  return false;
}

const LINK_REGEX = /(https?:\/\/|www\.)[^\s]+/i;

/** ¿El texto contiene un enlace? */
export function containsLink(text: string): boolean {
  return LINK_REGEX.test(text);
}

/** Registrar una acción antispam/antilink en el log de administración. */
export function logModeration(
  db: Database.Database,
  groupId: string,
  action: string,
  targetJid: string,
  detail: string,
): void {
  logAdminAction(db, groupId, action, targetJid, 'CHAKA BOT (auto)', detail);
}
