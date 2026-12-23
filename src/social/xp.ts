import type Database from 'better-sqlite3';
import { addXp, getXpInfo, unlockAchievement } from '../database';

/** XP por mensaje: 1-3, con cooldown de 60 s por usuario. */
const lastXpAt = new Map<string, number>();
const XP_COOLDOWN_MS = 60 * 1000;

export function grantMessageXp(
  db: Database.Database,
  jid: string,
  name?: string,
): { leveledUp: boolean; level: number } | null {
  const now = Date.now();
  const last = lastXpAt.get(jid) ?? 0;
  if (now - last < XP_COOLDOWN_MS) return null;
  lastXpAt.set(jid, now);
  const amount = 1 + Math.floor(Math.random() * 3);
  const { info, leveledUp } = addXp(db, jid, amount);
  if (leveledUp) {
    unlockAchievement(db, jid, `nivel-${info.level}`);
  }
  return { leveledUp, level: info.level };
}

export { getXpInfo };
export type { XpInfo } from '../types';
