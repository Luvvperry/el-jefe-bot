import type Database from 'better-sqlite3';
import { addWarning, countWarnings, clearWarnings, getGroupSettings } from '../database';

/** Resultado de aplicar una advertencia. */
export interface WarnResult {
  total: number;
  maxWarns: number;
  actionTaken: 'none' | 'kick' | 'mute';
}

/**
 * Aplica una advertencia. Si el usuario llega al máximo, devuelve la acción
 * configurada (kick/mute/none) para que el llamador la ejecute (y la pueda
 * validar con permisos reales del bot).
 */
export function applyWarning(
  db: Database.Database,
  groupId: string,
  userJid: string,
  reason: string,
  warnedBy: string,
): WarnResult {
  const total = addWarning(db, groupId, userJid, reason, warnedBy);
  const settings = getGroupSettings(db, groupId);
  const maxWarns = settings.maxWarns || 3;
  if (total >= maxWarns) {
    clearWarnings(db, groupId, userJid);
    return { total, maxWarns, actionTaken: settings.warnAction };
  }
  return { total, maxWarns, actionTaken: 'none' };
}

export function getWarningCount(db: Database.Database, groupId: string, userJid: string): number {
  return countWarnings(db, groupId, userJid);
}
