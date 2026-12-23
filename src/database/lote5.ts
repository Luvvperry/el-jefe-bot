import type Database from 'better-sqlite3';

/**
 * LOTE 5 — Interacciones (96 acciones con GIF + vínculo).
 *
 * Tablas:
 * - interactions_vinculo: un renglón por par (A,B) y grupo, con el nivel
 *   del vínculo (0-100, empieza en 50) y contadores de cariño/pique.
 * - interactions_log: cada gesto, para "lo que más hacen" y para detectar
 *   correspondencias (el mismo gesto de vuelta en menos de 3 minutos).
 */

export const BOND_START = 50;
export const BOND_MIN = 0;
export const BOND_MAX = 100;
/** Ventana para que devolver el mismo gesto cuente como correspondido. */
export const RECIPROCATE_WINDOW_MS = 3 * 60_000;
/** Extra de vínculo cuando el gesto es correspondido. */
export const RECIPROCATE_BONUS = 3;

/** Cambio de vínculo por tipo de gesto. */
export const KIND_DELTA: Record<string, number> = {
  carino: 2,
  pique: -2,
  neutro: 0,
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS interactions_vinculo (
  group_id TEXT NOT NULL,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 50,
  total INTEGER NOT NULL DEFAULT 0,
  carino INTEGER NOT NULL DEFAULT 0,
  pique INTEGER NOT NULL DEFAULT 0,
  reciprocated INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_a, user_b)
);
CREATE TABLE IF NOT EXISTS interactions_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  from_jid TEXT NOT NULL,
  to_jid TEXT NOT NULL,
  action TEXT NOT NULL,
  reciprocated INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interactions_log_pair ON interactions_log(group_id, from_jid, to_jid, created_at);
CREATE INDEX IF NOT EXISTS idx_interactions_log_action ON interactions_log(group_id, from_jid, to_jid, action);
`;

export function ensureLote5Schema(db: Database.Database): void {
  db.exec(SCHEMA);
}

/* ---------------- activación por grupo ---------------- */

/** ¿Las interacciones están activadas en este grupo? (por defecto no). */
export function isInteractionsEnabled(db: Database.Database, groupId: string): boolean {
  const row = db.prepare('SELECT value FROM group_settings WHERE group_id = ? AND key = ?').get(groupId, 'interactions') as { value: string } | undefined;
  return row?.value === '1' || row?.value === 'true';
}

export function setInteractionsEnabled(db: Database.Database, groupId: string, enabled: boolean): void {
  db.prepare(
    `INSERT INTO group_settings (group_id, key, value) VALUES (?, 'interactions', ?)
     ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value`,
  ).run(groupId, enabled ? '1' : '0');
}

/* ---------------- vínculo ---------------- */

/** El par siempre se guarda ordenado, para que (A,B) y (B,A) sean el mismo vínculo. */
export function pairKey(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

export interface VinculoRow {
  group_id: string;
  user_a: string;
  user_b: string;
  level: number;
  total: number;
  carino: number;
  pique: number;
  reciprocated: number;
  updated_at: number;
}

export function getVinculo(db: Database.Database, groupId: string, a: string, b: string): VinculoRow | null {
  const [x, y] = pairKey(a, b);
  const row = db.prepare('SELECT * FROM interactions_vinculo WHERE group_id = ? AND user_a = ? AND user_b = ?').get(groupId, x, y) as VinculoRow | undefined;
  return row ?? null;
}

/** Nombre del nivel del vínculo según el puntaje (0-100). */
export function bondLevelName(level: number): string {
  if (level <= 9) return '😡 Enemigos';
  if (level <= 29) return '😐 Apenas se toleran';
  if (level <= 49) return '🙂 Conocidos';
  if (level <= 69) return '😄 Compas';
  if (level <= 84) return '💛 Mejores amigos';
  if (level <= 94) return '💕 Casi algo';
  return '💍 Almas gemelas';
}

export interface RecordResult {
  /** true cuando el gesto fue para uno mismo (no hay vínculo que mover). */
  self: boolean;
  level: number;
  delta: number;
  reciprocated: boolean;
  total: number;
}

/**
 * Registra un gesto y mueve el vínculo del par.
 * - Cariño +2, pique −2, neutro 0 (siempre dentro de 0-100).
 * - Si el otro le devolvió EL MISMO gesto en los últimos 3 minutos, es
 *   correspondido: +3 extra de vínculo.
 */
export function recordInteraction(
  db: Database.Database,
  groupId: string,
  fromJid: string,
  toJid: string,
  action: string,
  kind: 'carino' | 'pique' | 'neutro',
  nowMs = Date.now(),
): RecordResult {
  if (fromJid === toJid) {
    db.prepare('INSERT INTO interactions_log (group_id, from_jid, to_jid, action, reciprocated, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
      groupId, fromJid, toJid, action, nowMs,
    );
    return { self: true, level: BOND_START, delta: 0, reciprocated: false, total: 0 };
  }

  // ¿El otro le devolvió el mismo gesto hace menos de 3 minutos?
  const prev = db.prepare(
    `SELECT 1 AS x FROM interactions_log
     WHERE group_id = ? AND from_jid = ? AND to_jid = ? AND action = ? AND created_at >= ?
     ORDER BY created_at DESC LIMIT 1`,
  ).get(groupId, toJid, fromJid, action, nowMs - RECIPROCATE_WINDOW_MS) as { x: number } | undefined;
  const reciprocated = Boolean(prev);

  const delta = (KIND_DELTA[kind] ?? 0) + (reciprocated ? RECIPROCATE_BONUS : 0);
  const [x, y] = pairKey(fromJid, toJid);
  const current = getVinculo(db, groupId, fromJid, toJid);
  const level = Math.min(BOND_MAX, Math.max(BOND_MIN, (current?.level ?? BOND_START) + delta));
  const total = (current?.total ?? 0) + 1;
  const carino = (current?.carino ?? 0) + (kind === 'carino' ? 1 : 0);
  const pique = (current?.pique ?? 0) + (kind === 'pique' ? 1 : 0);
  const recipCount = (current?.reciprocated ?? 0) + (reciprocated ? 1 : 0);

  db.prepare(
    `INSERT INTO interactions_vinculo (group_id, user_a, user_b, level, total, carino, pique, reciprocated, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id, user_a, user_b) DO UPDATE SET
       level = excluded.level, total = excluded.total, carino = excluded.carino,
       pique = excluded.pique, reciprocated = excluded.reciprocated, updated_at = excluded.updated_at`,
  ).run(groupId, x, y, level, total, carino, pique, recipCount, nowMs);

  db.prepare('INSERT INTO interactions_log (group_id, from_jid, to_jid, action, reciprocated, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    groupId, fromJid, toJid, action, reciprocated ? 1 : 0, nowMs,
  );

  return { self: false, level, delta, reciprocated, total };
}

/** Las acciones que más hace el par, con su conteo (para /vinculo). */
export function topActionsForPair(
  db: Database.Database,
  groupId: string,
  a: string,
  b: string,
  limit = 3,
): { action: string; count: number }[] {
  return db.prepare(
    `SELECT action, COUNT(*) AS count FROM interactions_log
     WHERE group_id = ? AND ((from_jid = ? AND to_jid = ?) OR (from_jid = ? AND to_jid = ?))
     GROUP BY action ORDER BY count DESC, action ASC LIMIT ?`,
  ).all(groupId, a, b, b, a, limit) as { action: string; count: number }[];
}
