import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { DEFAULT_GROUP_SETTINGS, type GroupSettings, type XpInfo } from '../types';
import { CARDS_SCHEMA, seedCharacters } from './cards';
import { ensureLote4Schema } from './lote4';
import { ensureLote5Schema } from './lote5';
import { ensureLote6Schema } from './lote6';
import { ensureLote7Schema } from './lote7';
import { ensureLote8Schema } from './lote8';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  jid TEXT PRIMARY KEY,
  name TEXT,
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_settings (
  group_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (group_id, key)
);
CREATE TABLE IF NOT EXISTS group_rules (
  group_id TEXT PRIMARY KEY,
  rules TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  reason TEXT,
  warned_by TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS command_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT,
  user_jid TEXT NOT NULL,
  command TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sticker_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_jid TEXT NOT NULL,
  group_id TEXT,
  category TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sticker_pack_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id INTEGER NOT NULL REFERENCES sticker_packs(id),
  file_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS achievements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_jid TEXT NOT NULL,
  code TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  UNIQUE(user_jid, code)
);
CREATE TABLE IF NOT EXISTS ai_context (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_jid TEXT NOT NULL,
  group_id TEXT,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS processed_messages (
  message_id TEXT PRIMARY KEY,
  processed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_rewards (
  user_jid TEXT NOT NULL,
  group_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (user_jid, group_id)
);
CREATE TABLE IF NOT EXISTS autorespuestas (
  group_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  response TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, keyword)
);
CREATE TABLE IF NOT EXISTS group_joins (
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  joined_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_joins_recent ON group_joins(group_id, joined_at);
CREATE TABLE IF NOT EXISTS cooldowns (
  key TEXT PRIMARY KEY,
  last_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vaults (
  jid TEXT PRIMARY KEY,
  amount INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS blackjack_games (
  user_jid TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hangman_games (
  group_id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wordle_games (
  user_jid TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  day TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS game_sessions (
  group_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, kind)
);
CREATE TABLE IF NOT EXISTS game_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  challenger TEXT NOT NULL,
  rival TEXT NOT NULL,
  bet INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_jid TEXT,
  admin_jid TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '📦',
  price INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  effect_kind TEXT NOT NULL DEFAULT 'xp',
  effect_min INTEGER NOT NULL DEFAULT 0,
  effect_max INTEGER NOT NULL DEFAULT 0,
  effect_hours INTEGER NOT NULL DEFAULT 0,
  in_shop INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS inventory (
  user_jid TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES shop_items(id),
  qty INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  PRIMARY KEY (user_jid, item_id)
);
CREATE TABLE IF NOT EXISTS profile_fields (
  jid TEXT PRIMARY KEY,
  bio TEXT,
  color TEXT,
  background TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_jid TEXT NOT NULL,
  group_id TEXT,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_context_user ON ai_context(user_jid, created_at);
CREATE INDEX IF NOT EXISTS idx_warnings_group_user ON warnings(group_id, user_jid);
CREATE INDEX IF NOT EXISTS idx_cmd_history ON command_history(created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_jid, created_at);
CREATE INDEX IF NOT EXISTS idx_inventory_user ON inventory(user_jid);
${CARDS_SCHEMA}
`;

export function openDatabase(dataDir: string): Database.Database {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'el-jefe.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  ensureLote4Schema(db);
  ensureLote5Schema(db);
  ensureLote6Schema(db);
  ensureLote7Schema(db);
  ensureLote8Schema(db);
  // Migración: bases existentes creadas antes de la moneda no tienen la columna.
  const cols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'credits')) {
    db.exec('ALTER TABLE users ADD COLUMN credits INTEGER NOT NULL DEFAULT 0');
  }
  seedShopItems(db);
  seedCharacters(db);
  return db;
}

function now(): string {
  return new Date().toISOString();
}

/* ---------------- usuarios / XP ---------------- */

export function ensureUser(db: Database.Database, jid: string, name?: string): void {
  db.prepare(
    `INSERT INTO users (jid, name, xp, level, created_at, updated_at)
     VALUES (?, ?, 0, 1, ?, ?)
     ON CONFLICT(jid) DO UPDATE SET name = COALESCE(excluded.name, users.name), updated_at = excluded.updated_at`,
  ).run(jid, name ?? null, now(), now());
}

export function xpForLevel(level: number): number {
  // XP acumulada necesaria para llegar al nivel N (nivel 1 = 0).
  return 100 * ((level - 1) * level) / 2;
}

export function levelFromXp(xp: number): number {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level += 1;
  return level;
}

/** Suma XP y devuelve la info actualizada (y si subió de nivel). */
export function addXp(
  db: Database.Database,
  jid: string,
  amount: number,
): { info: XpInfo; leveledUp: boolean } {
  ensureUser(db, jid);
  const row = db.prepare('SELECT xp, level FROM users WHERE jid = ?').get(jid) as { xp: number; level: number };
  const newXp = row.xp + amount;
  const newLevel = levelFromXp(newXp);
  db.prepare('UPDATE users SET xp = ?, level = ?, updated_at = ? WHERE jid = ?').run(newXp, newLevel, now(), jid);
  const next = xpForLevel(newLevel + 1);
  return {
    info: { xp: newXp, level: newLevel, xpForNextLevel: next, xpIntoLevel: newXp - xpForLevel(newLevel) },
    leveledUp: newLevel > row.level,
  };
}

export function getXpInfo(db: Database.Database, jid: string): XpInfo {
  const row = db.prepare('SELECT xp, level FROM users WHERE jid = ?').get(jid) as { xp: number; level: number } | undefined;
  if (!row) return { xp: 0, level: 1, xpForNextLevel: xpForLevel(2), xpIntoLevel: 0 };
  const next = xpForLevel(row.level + 1);
  return { xp: row.xp, level: row.level, xpForNextLevel: next, xpIntoLevel: row.xp - xpForLevel(row.level) };
}

export function topUsers(db: Database.Database, limit = 10): { jid: string; name: string | null; xp: number; level: number }[] {
  return db.prepare('SELECT jid, name, xp, level FROM users ORDER BY xp DESC LIMIT ?').all(limit) as {
    jid: string; name: string | null; xp: number; level: number;
  }[];
}

/* ---------------- grupos y configuración ---------------- */

export function ensureGroup(db: Database.Database, id: string, name?: string): void {
  db.prepare(
    `INSERT INTO groups (id, name, enabled, created_at, updated_at)
     VALUES (?, ?, 0, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = COALESCE(excluded.name, groups.name), updated_at = excluded.updated_at`,
  ).run(id, name ?? null, now(), now());
}

export function getGroupSettings(db: Database.Database, groupId: string): GroupSettings {
  const settings: GroupSettings = { ...DEFAULT_GROUP_SETTINGS };
  const rows = db.prepare('SELECT key, value FROM group_settings WHERE group_id = ?').all(groupId) as { key: string; value: string }[];
  for (const r of rows) {
    const k = r.key as keyof GroupSettings;
    if (k in settings) {
      const current = settings[k];
      if (typeof current === 'boolean') settings[k] = (r.value === '1' || r.value === 'true') as never;
      else if (typeof current === 'number') settings[k] = Number(r.value) as never;
      else settings[k] = r.value as never;
    }
  }
  const enabledRow = db.prepare('SELECT enabled FROM groups WHERE id = ?').get(groupId) as { enabled: number } | undefined;
  if (enabledRow) settings.enabled = enabledRow.enabled === 1;
  const rulesRow = db.prepare('SELECT rules FROM group_rules WHERE group_id = ?').get(groupId) as { rules: string } | undefined;
  if (rulesRow) settings.rules = rulesRow.rules;
  return settings;
}

export function setGroupSetting(db: Database.Database, groupId: string, key: string, value: string | boolean | number): void {
  ensureGroup(db, groupId);
  db.prepare(
    `INSERT INTO group_settings (group_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value`,
  ).run(groupId, key, String(value));
}

export function setGroupEnabled(db: Database.Database, groupId: string, enabled: boolean): void {
  ensureGroup(db, groupId);
  db.prepare('UPDATE groups SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, now(), groupId);
}

export function isGroupEnabled(db: Database.Database, groupId: string): boolean {
  const row = db.prepare('SELECT enabled FROM groups WHERE id = ?').get(groupId) as { enabled: number } | undefined;
  return row?.enabled === 1;
}

export function listEnabledGroups(db: Database.Database): { id: string; name: string | null }[] {
  return db.prepare('SELECT id, name FROM groups WHERE enabled = 1 ORDER BY name').all() as { id: string; name: string | null }[];
}

export function listAllGroups(db: Database.Database): { id: string; name: string | null; enabled: number }[] {
  return db.prepare('SELECT id, name, enabled FROM groups ORDER BY updated_at DESC').all() as { id: string; name: string | null; enabled: number }[];
}

export function setGroupRules(db: Database.Database, groupId: string, rules: string): void {
  ensureGroup(db, groupId);
  db.prepare(
    `INSERT INTO group_rules (group_id, rules) VALUES (?, ?)
     ON CONFLICT(group_id) DO UPDATE SET rules = excluded.rules`,
  ).run(groupId, rules);
}

/* ---------------- advertencias ---------------- */

export function addWarning(db: Database.Database, groupId: string, userJid: string, reason: string, warnedBy: string): number {
  db.prepare('INSERT INTO warnings (group_id, user_jid, reason, warned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
    groupId, userJid, reason, warnedBy, now(),
  );
  const row = db.prepare('SELECT COUNT(*) AS c FROM warnings WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { c: number };
  return row.c;
}

export function countWarnings(db: Database.Database, groupId: string, userJid: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM warnings WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { c: number };
  return row.c;
}

export function listWarnings(db: Database.Database, groupId: string, userJid: string): { reason: string | null; created_at: string }[] {
  return db.prepare('SELECT reason, created_at FROM warnings WHERE group_id = ? AND user_jid = ? ORDER BY created_at DESC').all(groupId, userJid) as { reason: string | null; created_at: string }[];
}

export function removeWarning(db: Database.Database, groupId: string, userJid: string): boolean {
  const row = db.prepare('SELECT id FROM warnings WHERE group_id = ? AND user_jid = ? ORDER BY created_at DESC LIMIT 1').get(groupId, userJid) as { id: number } | undefined;
  if (!row) return false;
  db.prepare('DELETE FROM warnings WHERE id = ?').run(row.id);
  return true;
}

export function clearWarnings(db: Database.Database, groupId: string, userJid: string): void {
  db.prepare('DELETE FROM warnings WHERE group_id = ? AND user_jid = ?').run(groupId, userJid);
}

/* ---------------- historial / logs ---------------- */

export function logCommand(db: Database.Database, groupId: string | null, userJid: string, command: string): void {
  try {
    db.prepare('INSERT INTO command_history (group_id, user_jid, command, created_at) VALUES (?, ?, ?, ?)').run(groupId, userJid, command, now());
  } catch {
    /* el historial nunca debe romper el bot */
  }
}

export function logAdminAction(db: Database.Database, groupId: string, action: string, targetJid: string | null, adminJid: string, detail = ''): void {
  try {
    db.prepare('INSERT INTO admin_log (group_id, action, target_jid, admin_jid, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      groupId, action, targetJid, adminJid, detail, now(),
    );
  } catch {
    /* no romper */
  }
}

export function recentAdminActions(db: Database.Database, limit = 20): { group_id: string; action: string; target_jid: string | null; admin_jid: string | null; detail: string | null; created_at: string }[] {
  return db.prepare('SELECT group_id, action, target_jid, admin_jid, detail, created_at FROM admin_log ORDER BY created_at DESC LIMIT ?').all(limit) as {
    group_id: string; action: string; target_jid: string | null; admin_jid: string | null; detail: string | null; created_at: string;
  }[];
}

export function commandStats(db: Database.Database): { total: number; byCommand: { command: string; c: number }[] } {
  const total = db.prepare('SELECT COUNT(*) AS c FROM command_history').get() as { c: number };
  const byCommand = db.prepare('SELECT command, COUNT(*) AS c FROM command_history GROUP BY command ORDER BY c DESC LIMIT 10').all() as { command: string; c: number }[];
  return { total: total.c, byCommand };
}

/* ---------------- mensajes procesados (anti-duplicados) ---------------- */

export function isMessageProcessed(db: Database.Database, messageId: string): boolean {
  const row = db.prepare('SELECT 1 AS x FROM processed_messages WHERE message_id = ?').get(messageId) as { x: number } | undefined;
  return Boolean(row);
}

export function markMessageProcessed(db: Database.Database, messageId: string): void {
  db.prepare('INSERT OR IGNORE INTO processed_messages (message_id, processed_at) VALUES (?, ?)').run(messageId, now());
}

export function pruneProcessedMessages(db: Database.Database, olderThanDays = 7): void {
  db.prepare("DELETE FROM processed_messages WHERE processed_at < datetime('now', ?)").run(`-${olderThanDays} days`);
}

/* ---------------- contexto de IA ---------------- */

export function saveAiMessage(db: Database.Database, userJid: string, groupId: string | null, role: 'user' | 'assistant', content: string): void {
  db.prepare('INSERT INTO ai_context (user_jid, group_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(userJid, groupId, role, content, now());
  // Mantener solo los últimos 20 mensajes por usuario (memoria limitada, por privacidad).
  db.prepare(
    `DELETE FROM ai_context WHERE user_jid = ? AND id NOT IN
     (SELECT id FROM ai_context WHERE user_jid = ? ORDER BY created_at DESC LIMIT 20)`,
  ).run(userJid, userJid);
}

export function getAiHistory(db: Database.Database, userJid: string, limit = 10): { role: string; content: string }[] {
  const rows = db.prepare('SELECT role, content FROM ai_context WHERE user_jid = ? ORDER BY created_at DESC LIMIT ?').all(userJid, limit) as { role: string; content: string }[];
  return rows.reverse();
}

export function clearAiContext(db: Database.Database, userJid: string): void {
  db.prepare('DELETE FROM ai_context WHERE user_jid = ?').run(userJid);
}

export function countAiMessages(db: Database.Database): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM ai_context').get() as { c: number };
  return row.c;
}

/* ---------------- packs de stickers ---------------- */

export function createStickerPack(db: Database.Database, name: string, ownerJid: string, groupId: string | null, category = 'general'): number {
  const info = db.prepare('INSERT INTO sticker_packs (name, owner_jid, group_id, category, created_at) VALUES (?, ?, ?, ?, ?)').run(name, ownerJid, groupId, category, now());
  return Number(info.lastInsertRowid);
}

export function listStickerPacks(db: Database.Database, ownerJid?: string): { id: number; name: string; owner_jid: string; category: string | null; items: number }[] {
  const rows = ownerJid
    ? (db.prepare(
        `SELECT p.id, p.name, p.owner_jid, p.category, COUNT(i.id) AS items
         FROM sticker_packs p LEFT JOIN sticker_pack_items i ON i.pack_id = p.id
         WHERE p.owner_jid = ? GROUP BY p.id ORDER BY p.created_at DESC`,
      ).all(ownerJid) as { id: number; name: string; owner_jid: string; category: string | null; items: number }[])
    : (db.prepare(
        `SELECT p.id, p.name, p.owner_jid, p.category, COUNT(i.id) AS items
         FROM sticker_packs p LEFT JOIN sticker_pack_items i ON i.pack_id = p.id
         GROUP BY p.id ORDER BY p.created_at DESC LIMIT 50`,
      ).all() as { id: number; name: string; owner_jid: string; category: string | null; items: number }[]);
  return rows;
}

export function getStickerPack(db: Database.Database, packId: number): { id: number; name: string; owner_jid: string; category: string | null } | null {
  const row = db.prepare('SELECT id, name, owner_jid, category FROM sticker_packs WHERE id = ?').get(packId) as { id: number; name: string; owner_jid: string; category: string | null } | undefined;
  return row ?? null;
}

export function addStickerToPack(db: Database.Database, packId: number, filePath: string): void {
  db.prepare('INSERT INTO sticker_pack_items (pack_id, file_path, created_at) VALUES (?, ?, ?)').run(packId, filePath, now());
}

export function getPackItems(db: Database.Database, packId: number): string[] {
  return (db.prepare('SELECT file_path FROM sticker_pack_items WHERE pack_id = ? ORDER BY created_at').all(packId) as { file_path: string }[]).map((r) => r.file_path);
}

/* ---------------- logros ---------------- */

export function unlockAchievement(db: Database.Database, userJid: string, code: string): boolean {
  try {
    db.prepare('INSERT INTO achievements (user_jid, code, unlocked_at) VALUES (?, ?, ?)').run(userJid, code, now());
    return true;
  } catch {
    return false; // ya lo tenía
  }
}

export function listAchievements(db: Database.Database, userJid: string): string[] {
  return (db.prepare('SELECT code FROM achievements WHERE user_jid = ?').all(userJid) as { code: string }[]).map((r) => r.code);
}

/* ---------------- créditos (moneda del grupo) ---------------- */

export function getCredits(db: Database.Database, jid: string): number {
  const row = db.prepare('SELECT credits FROM users WHERE jid = ?').get(jid) as { credits: number } | undefined;
  return row?.credits ?? 0;
}

/** Suma (o resta, con cantidad negativa) créditos. Nunca baja de 0. Devuelve el saldo nuevo. */
export function addCredits(db: Database.Database, jid: string, amount: number): number {
  ensureUser(db, jid);
  const current = getCredits(db, jid);
  const next = Math.max(0, current + amount);
  db.prepare('UPDATE users SET credits = ?, updated_at = ? WHERE jid = ?').run(next, now(), jid);
  return next;
}

/* ---------------- recompensa diaria ---------------- */

export const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const DAILY_CREDITS = 100;
export const DAILY_XP = 25;

/** Milisegundos que faltan para volver a cobrar el diario (0 = ya se puede). */
export function getDailyRemaining(db: Database.Database, userJid: string, groupId: string, nowMs = Date.now()): number {
  const row = db.prepare('SELECT claimed_at FROM daily_rewards WHERE user_jid = ? AND group_id = ?').get(userJid, groupId) as { claimed_at: number } | undefined;
  if (!row) return 0;
  return Math.max(0, row.claimed_at + DAILY_COOLDOWN_MS - nowMs);
}

/**
 * Reclama la recompensa diaria (una vez cada 24 h por usuario y grupo).
 * Sin excepciones: ni los admins pueden saltarse el cooldown.
 */
export function claimDaily(
  db: Database.Database,
  userJid: string,
  groupId: string,
  nowMs = Date.now(),
): { ok: true; claimedAt: number; nextAt: number } | { ok: false; claimedAt: number; nextAt: number } {
  const row = db.prepare('SELECT claimed_at FROM daily_rewards WHERE user_jid = ? AND group_id = ?').get(userJid, groupId) as { claimed_at: number } | undefined;
  const claimedAt = row?.claimed_at ?? 0;
  if (row && nowMs - claimedAt < DAILY_COOLDOWN_MS) {
    return { ok: false, claimedAt, nextAt: claimedAt + DAILY_COOLDOWN_MS };
  }
  db.prepare(
    `INSERT INTO daily_rewards (user_jid, group_id, claimed_at) VALUES (?, ?, ?)
     ON CONFLICT(user_jid, group_id) DO UPDATE SET claimed_at = excluded.claimed_at`,
  ).run(userJid, groupId, nowMs);
  return { ok: true, claimedAt: nowMs, nextAt: nowMs + DAILY_COOLDOWN_MS };
}

/* ---------------- autorespuestas ---------------- */

export const MAX_AUTORESPUESTAS = 20;

export function listAutorespuestas(db: Database.Database, groupId: string): { keyword: string; response: string }[] {
  return db.prepare('SELECT keyword, response FROM autorespuestas WHERE group_id = ? ORDER BY keyword').all(groupId) as { keyword: string; response: string }[];
}

/** Guarda o actualiza una autorespuesta. Devuelve 'added' | 'updated' | 'limit'. */
export function addAutorespuesta(
  db: Database.Database,
  groupId: string,
  keyword: string,
  response: string,
  createdBy: string,
): 'added' | 'updated' | 'limit' {
  const key = keyword.toLowerCase().trim();
  const existing = db.prepare('SELECT 1 AS x FROM autorespuestas WHERE group_id = ? AND keyword = ?').get(groupId, key) as { x: number } | undefined;
  if (!existing) {
    const row = db.prepare('SELECT COUNT(*) AS c FROM autorespuestas WHERE group_id = ?').get(groupId) as { c: number };
    if (row.c >= MAX_AUTORESPUESTAS) return 'limit';
  }
  db.prepare(
    `INSERT INTO autorespuestas (group_id, keyword, response, created_by, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(group_id, keyword) DO UPDATE SET response = excluded.response, created_by = excluded.created_by, created_at = excluded.created_at`,
  ).run(groupId, key, response, createdBy, now());
  return existing ? 'updated' : 'added';
}

export function deleteAutorespuesta(db: Database.Database, groupId: string, keyword: string): boolean {
  const info = db.prepare('DELETE FROM autorespuestas WHERE group_id = ? AND keyword = ?').run(groupId, keyword.toLowerCase().trim());
  return info.changes > 0;
}

/** Coincidencia simple por subcadena, sin distinguir mayúsculas. Devuelve la respuesta o null. */
export function findAutorespuesta(db: Database.Database, groupId: string, text: string): string | null {
  const lowered = text.toLowerCase();
  const rows = listAutorespuestas(db, groupId);
  for (const r of rows) {
    if (r.keyword && lowered.includes(r.keyword)) return r.response;
  }
  return null;
}

/* ---------------- entradas al grupo (antiraid) ---------------- */

export function recordGroupJoin(db: Database.Database, groupId: string, userJid: string, atMs = Date.now()): void {
  db.prepare('INSERT INTO group_joins (group_id, user_jid, joined_at) VALUES (?, ?, ?)').run(groupId, userJid, atMs);
}

/** JIDs que entraron al grupo desde el instante dado. */
export function recentJoins(db: Database.Database, groupId: string, sinceMs: number): string[] {
  return (db.prepare('SELECT user_jid FROM group_joins WHERE group_id = ? AND joined_at >= ? ORDER BY joined_at').all(groupId, sinceMs) as { user_jid: string }[]).map((r) => r.user_jid);
}

export function pruneGroupJoins(db: Database.Database, groupId: string, beforeMs: number): void {
  db.prepare('DELETE FROM group_joins WHERE group_id = ? AND joined_at < ?').run(groupId, beforeMs);
}

/* ---------------- cooldowns genéricos (economía, juegos) ---------------- */

/**
 * Reclama un cooldown genérico (clave libre, ej. "trabajar:<jid>").
 * Sin excepciones: nadie se salta el cooldown.
 */
export function claimCooldown(
  db: Database.Database,
  key: string,
  cooldownMs: number,
  nowMs = Date.now(),
): { ok: true; nextAt: number } | { ok: false; nextAt: number } {
  const row = db.prepare('SELECT last_at FROM cooldowns WHERE key = ?').get(key) as { last_at: number } | undefined;
  const lastAt = row?.last_at ?? 0;
  if (row && nowMs - lastAt < cooldownMs) {
    return { ok: false, nextAt: lastAt + cooldownMs };
  }
  db.prepare(
    `INSERT INTO cooldowns (key, last_at) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET last_at = excluded.last_at`,
  ).run(key, nowMs);
  return { ok: true, nextAt: nowMs + cooldownMs };
}

/* ---------------- bóveda (créditos protegidos de /robar) ---------------- */

export function getVault(db: Database.Database, jid: string): number {
  const row = db.prepare('SELECT amount FROM vaults WHERE jid = ?').get(jid) as { amount: number } | undefined;
  return row?.amount ?? 0;
}

/** Suma (o resta, con cantidad negativa) a la bóveda. Nunca baja de 0. Devuelve el total nuevo. */
export function addVault(db: Database.Database, jid: string, amount: number): number {
  const current = getVault(db, jid);
  const next = Math.max(0, current + amount);
  db.prepare(
    `INSERT INTO vaults (jid, amount) VALUES (?, ?)
     ON CONFLICT(jid) DO UPDATE SET amount = excluded.amount`,
  ).run(jid, next);
  return next;
}

/* ---------------- contador global ---------------- */

/** Lee un contador persistente (0 si nunca se contó). */
export function getCounter(db: Database.Database, name = 'global'): number {
  const row = db.prepare('SELECT value FROM counters WHERE name = ?').get(name) as { value: number } | undefined;
  return row?.value ?? 0;
}

export function incrementCounter(db: Database.Database, name = 'global'): number {
  db.prepare(
    `INSERT INTO counters (name, value) VALUES (?, 1)
     ON CONFLICT(name) DO UPDATE SET value = value + 1`,
  ).run(name);
  const row = db.prepare('SELECT value FROM counters WHERE name = ?').get(name) as { value: number };
  return row.value;
}

/* ---------------- blackjack ---------------- */

export function saveBlackjack(db: Database.Database, userJid: string, state: string, expiresAt: number): void {
  db.prepare(
    `INSERT INTO blackjack_games (user_jid, state, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(user_jid) DO UPDATE SET state = excluded.state, expires_at = excluded.expires_at`,
  ).run(userJid, state, expiresAt);
}

export function getBlackjack(db: Database.Database, userJid: string): { state: string; expiresAt: number } | null {
  const row = db.prepare('SELECT state, expires_at FROM blackjack_games WHERE user_jid = ?').get(userJid) as { state: string; expires_at: number } | undefined;
  return row ? { state: row.state, expiresAt: row.expires_at } : null;
}

export function clearBlackjack(db: Database.Database, userJid: string): void {
  db.prepare('DELETE FROM blackjack_games WHERE user_jid = ?').run(userJid);
}

/* ---------------- ahorcado (por grupo) ---------------- */

export function saveHangman(db: Database.Database, groupId: string, state: string): void {
  db.prepare(
    `INSERT INTO hangman_games (group_id, state, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
  ).run(groupId, state, Date.now());
}

export function getHangman(db: Database.Database, groupId: string): string | null {
  const row = db.prepare('SELECT state FROM hangman_games WHERE group_id = ?').get(groupId) as { state: string } | undefined;
  return row?.state ?? null;
}

export function clearHangman(db: Database.Database, groupId: string): void {
  db.prepare('DELETE FROM hangman_games WHERE group_id = ?').run(groupId);
}

/* ---------------- wordle (por usuario y día) ---------------- */

/* ---------------- sesiones de minijuegos (Lote 3) ---------------- */

export const GAME_TTL_MS: Record<string, number> = {
  trivia: 5 * 60_000,
  triviagrupo: 10 * 60_000,
  adivina: 10 * 60_000,
  anagrama: 5 * 60_000,
  completa: 5 * 60_000,
  mates: 10 * 60_000,
  mayormenor: 5 * 60_000,
  adivinapj: 5 * 60_000,
  distinto: 5 * 60_000,
  uno: 10 * 60_000,
  ttt: 10 * 60_000,
  c4: 10 * 60_000,
  damas: 10 * 60_000,
  naval: 10 * 60_000,
  duelo: 10 * 60_000,
  impostor: 10 * 60_000,
  mafia: 30 * 60_000,
};

export function gameTtl(kind: string): number {
  return GAME_TTL_MS[kind] ?? 10 * 60_000;
}

export interface GameSessionRow {
  group_id: string;
  kind: string;
  state: string;
  updated_at: number;
  expires_at: number;
}

/** Lee una sesión; si venció, la borra y devuelve null. */
export function getGameSession(db: Database.Database, groupId: string, kind: string, nowMs = Date.now()): GameSessionRow | null {
  const row = db.prepare('SELECT group_id, kind, state, updated_at, expires_at FROM game_sessions WHERE group_id = ? AND kind = ?').get(groupId, kind) as GameSessionRow | undefined;
  if (!row) return null;
  if (row.expires_at <= nowMs) {
    db.prepare('DELETE FROM game_sessions WHERE group_id = ? AND kind = ?').run(groupId, kind);
    return null;
  }
  return row;
}

export function saveGameSession(db: Database.Database, groupId: string, kind: string, state: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO game_sessions (group_id, kind, state, updated_at, expires_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(group_id, kind) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at, expires_at = excluded.expires_at`,
  ).run(groupId, kind, state, nowMs, nowMs + gameTtl(kind));
}

export function clearGameSession(db: Database.Database, groupId: string, kind: string): void {
  db.prepare('DELETE FROM game_sessions WHERE group_id = ? AND kind = ?').run(groupId, kind);
}

/** Todas las sesiones activas (sin vencer) de un grupo. */
export function listGameSessions(db: Database.Database, groupId: string, nowMs = Date.now()): GameSessionRow[] {
  const rows = db.prepare('SELECT group_id, kind, state, updated_at, expires_at FROM game_sessions WHERE group_id = ?').all(groupId) as GameSessionRow[];
  const live: GameSessionRow[] = [];
  for (const r of rows) {
    if (r.expires_at <= nowMs) {
      db.prepare('DELETE FROM game_sessions WHERE group_id = ? AND kind = ?').run(groupId, r.kind);
    } else {
      live.push(r);
    }
  }
  return live;
}

/** Todas las sesiones activas de un tipo en cualquier grupo (para acciones por DM, ej. mafia). */
export function listGameSessionsByKind(db: Database.Database, kind: string, nowMs = Date.now()): GameSessionRow[] {
  const rows = db.prepare('SELECT group_id, kind, state, updated_at, expires_at FROM game_sessions WHERE kind = ?').all(kind) as GameSessionRow[];
  return rows.filter((r) => r.expires_at > nowMs);
}

/* ---------------- invitaciones a duelo/partida (Lote 3) ---------------- */

export interface GameInviteRow {
  id: number;
  group_id: string;
  kind: string;
  challenger: string;
  rival: string;
  bet: number;
  created_at: number;
  expires_at: number;
}

export function createGameInvite(
  db: Database.Database,
  groupId: string,
  kind: string,
  challenger: string,
  rival: string,
  bet = 0,
  nowMs = Date.now(),
): number {
  const info = db.prepare(
    'INSERT INTO game_invites (group_id, kind, challenger, rival, bet, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(groupId, kind, challenger, rival, bet, nowMs, nowMs + 5 * 60_000);
  return Number(info.lastInsertRowid);
}

export function getPendingInviteFor(db: Database.Database, groupId: string, rivalJid: string, nowMs = Date.now()): GameInviteRow | null {
  const row = db.prepare(
    'SELECT id, group_id, kind, challenger, rival, bet, created_at, expires_at FROM game_invites WHERE group_id = ? AND rival = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
  ).get(groupId, rivalJid, nowMs) as GameInviteRow | undefined;
  return row ?? null;
}

export function listPendingInvites(db: Database.Database, groupId: string, nowMs = Date.now()): GameInviteRow[] {
  return db.prepare(
    'SELECT id, group_id, kind, challenger, rival, bet, created_at, expires_at FROM game_invites WHERE group_id = ? AND expires_at > ? ORDER BY created_at',
  ).all(groupId, nowMs) as GameInviteRow[];
}

export function deleteGameInvite(db: Database.Database, id: number): void {
  db.prepare('DELETE FROM game_invites WHERE id = ?').run(id);
}

export function deleteInvitesBetween(db: Database.Database, groupId: string, kind: string, a: string, b: string): void {
  db.prepare(
    'DELETE FROM game_invites WHERE group_id = ? AND kind = ? AND ((challenger = ? AND rival = ?) OR (challenger = ? AND rival = ?))',
  ).run(groupId, kind, a, b, b, a);
}

export function saveWordle(db: Database.Database, userJid: string, state: string, day: string): void {
  db.prepare(
    `INSERT INTO wordle_games (user_jid, state, day) VALUES (?, ?, ?)
     ON CONFLICT(user_jid) DO UPDATE SET state = excluded.state, day = excluded.day`,
  ).run(userJid, state, day);
}

export function getWordle(db: Database.Database, userJid: string): { state: string; day: string } | null {
  const row = db.prepare('SELECT state, day FROM wordle_games WHERE user_jid = ?').get(userJid) as { state: string; day: string } | undefined;
  return row ?? null;
}

export function clearWordle(db: Database.Database, userJid: string): void {
  db.prepare('DELETE FROM wordle_games WHERE user_jid = ?').run(userJid);
}

/* ---------------- tienda, inventario y perfil (Lote 1) ---------------- */

export interface ShopItem {
  id: string;
  name: string;
  emoji: string;
  price: number;
  description: string;
  /** xp: suma XP | credits: suma créditos | shield: anti-robo por effect_hours | fish: se vende al usar */
  effect_kind: 'xp' | 'credits' | 'shield' | 'fish';
  effect_min: number;
  effect_max: number;
  effect_hours: number;
  in_shop: number;
}

/** Catálogo fijo de la tienda. effect_min/max = rango del efecto al usar el objeto. */
export const SHOP_CATALOG: Omit<ShopItem, 'in_shop'>[] = [
  { id: 'pocionxp', name: 'Poción de XP', emoji: '🧪', price: 150, description: 'Te da +120 XP al usarla. Para subir de nivel sin hablar tanto.', effect_kind: 'xp', effect_min: 120, effect_max: 120, effect_hours: 0 },
  { id: 'pocionoro', name: 'Poción de oro', emoji: '💰', price: 250, description: 'Al usarla te suelta entre 150 y 350 créditos. Pura suerte, wey.', effect_kind: 'credits', effect_min: 150, effect_max: 350, effect_hours: 0 },
  { id: 'pocionsalud', name: 'Poción de salud', emoji: '❤️', price: 100, description: 'Te deja como nuevo: +60 XP y salud al 100%.', effect_kind: 'xp', effect_min: 60, effect_max: 60, effect_hours: 0 },
  { id: 'armadura', name: 'Armadura pesada', emoji: '🛡️', price: 500, description: 'Nadie te puede robar por 12 horas. Ni el más ratero del grupo.', effect_kind: 'shield', effect_min: 0, effect_max: 0, effect_hours: 12 },
  { id: 'escudo', name: 'Escudo', emoji: '🔰', price: 200, description: 'Te protege de /robar por 4 horas. Para cuando andas con feria encima.', effect_kind: 'shield', effect_min: 0, effect_max: 0, effect_hours: 4 },
  { id: 'cana', name: 'Caña dorada', emoji: '🎣', price: 300, description: 'Al usarla pescas un pez gordo: +120 créditos en el acto.', effect_kind: 'credits', effect_min: 120, effect_max: 120, effect_hours: 0 },
  { id: 'amuleto', name: 'Amuleto de la suerte', emoji: '🍀', price: 400, description: 'Un amuleto chido: +200 XP al usarlo.', effect_kind: 'xp', effect_min: 200, effect_max: 200, effect_hours: 0 },
  { id: 'cerveza', name: 'Cerveza fría', emoji: '🍺', price: 50, description: 'Para relajarse, compa. +15 XP y cero estrés.', effect_kind: 'xp', effect_min: 15, effect_max: 15, effect_hours: 0 },
  { id: 'ticket', name: 'Ticket dorado', emoji: '🎫', price: 1000, description: 'El ticket de la suerte: al usarlo te paga entre 500 y 1000 créditos.', effect_kind: 'credits', effect_min: 500, effect_max: 1000, effect_hours: 0 },
  // La pesca no se vende en la tienda: se gana con /pescar y se vende con /usar pez.
  { id: 'pez', name: 'Pez', emoji: '🐟', price: 0, description: 'Pescado con /pescar. Úsalo para venderlo por 15 créditos.', effect_kind: 'fish', effect_min: 15, effect_max: 15, effect_hours: 0 },
];

export function seedShopItems(db: Database.Database): void {
  const stmt = db.prepare(
    `INSERT INTO shop_items (id, name, emoji, price, description, effect_kind, effect_min, effect_max, effect_hours, in_shop)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, emoji = excluded.emoji, price = excluded.price,
       description = excluded.description, effect_kind = excluded.effect_kind,
       effect_min = excluded.effect_min, effect_max = excluded.effect_max,
       effect_hours = excluded.effect_hours, in_shop = excluded.in_shop`,
  );
  for (const item of SHOP_CATALOG) {
    stmt.run(item.id, item.name, item.emoji, item.price, item.description, item.effect_kind, item.effect_min, item.effect_max, item.effect_hours, item.id === 'pez' ? 0 : 1);
  }
}

export function listShopItems(db: Database.Database): ShopItem[] {
  return db.prepare('SELECT * FROM shop_items WHERE in_shop = 1 ORDER BY price').all() as ShopItem[];
}

export function getShopItem(db: Database.Database, idOrName: string): ShopItem | null {
  const key = idOrName.toLowerCase().trim();
  const byId = db.prepare('SELECT * FROM shop_items WHERE id = ?').get(key) as ShopItem | undefined;
  if (byId) return byId;
  const rows = db.prepare('SELECT * FROM shop_items').all() as ShopItem[];
  return rows.find((r) => r.name.toLowerCase().includes(key)) ?? null;
}

/* ---------------- inventario ---------------- */

export interface InventoryRow {
  item_id: string;
  qty: number;
  expires_at: number | null;
  name: string;
  emoji: string;
  description: string;
  effect_kind: string;
  effect_min: number;
  effect_max: number;
  effect_hours: number;
}

export function addInventoryItem(db: Database.Database, userJid: string, itemId: string, qty = 1): void {
  ensureUser(db, userJid);
  db.prepare(
    `INSERT INTO inventory (user_jid, item_id, qty, expires_at) VALUES (?, ?, ?, NULL)
     ON CONFLICT(user_jid, item_id) DO UPDATE SET qty = qty + excluded.qty`,
  ).run(userJid, itemId, qty);
}

/** Quita cantidad del inventario. Devuelve false si no tenía suficiente. */
export function removeInventoryItem(db: Database.Database, userJid: string, itemId: string, qty = 1): boolean {
  const row = db.prepare('SELECT qty FROM inventory WHERE user_jid = ? AND item_id = ?').get(userJid, itemId) as { qty: number } | undefined;
  if (!row || row.qty < qty) return false;
  if (row.qty === qty) {
    db.prepare('DELETE FROM inventory WHERE user_jid = ? AND item_id = ?').run(userJid, itemId);
  } else {
    db.prepare('UPDATE inventory SET qty = qty - ? WHERE user_jid = ? AND item_id = ?').run(qty, userJid, itemId);
  }
  return true;
}

export function getInventory(db: Database.Database, userJid: string, nowMs = Date.now()): InventoryRow[] {
  return db.prepare(
    `SELECT i.item_id, i.qty, i.expires_at, s.name, s.emoji, s.description, s.effect_kind, s.effect_min, s.effect_max, s.effect_hours
     FROM inventory i JOIN shop_items s ON s.id = i.item_id
     WHERE i.user_jid = ? AND (i.qty > 0 OR (i.expires_at IS NOT NULL AND i.expires_at > ?)) ORDER BY s.name`,
  ).all(userJid, nowMs) as InventoryRow[];
}

export function getInventoryQty(db: Database.Database, userJid: string, itemId: string): number {
  const row = db.prepare('SELECT qty FROM inventory WHERE user_jid = ? AND item_id = ?').get(userJid, itemId) as { qty: number } | undefined;
  return row?.qty ?? 0;
}

/** ¿El usuario tiene un escudo/armadura activo (sin vencer)? */
export function hasActiveShield(db: Database.Database, userJid: string, nowMs = Date.now()): { itemId: string; expiresAt: number } | null {
  const rows = db.prepare(
    `SELECT i.item_id, i.expires_at FROM inventory i JOIN shop_items s ON s.id = i.item_id
     WHERE i.user_jid = ? AND s.effect_kind = 'shield' AND i.expires_at IS NOT NULL AND i.expires_at > ?`,
  ).all(userJid, nowMs) as { item_id: string; expires_at: number }[];
  if (rows.length === 0) return null;
  const best = rows.sort((a, b) => b.expires_at - a.expires_at)[0];
  return { itemId: best.item_id, expiresAt: best.expires_at };
}

/** Activa un escudo/armadura: consume 1 unidad y pone (o extiende) la expiración. */
export function activateShield(db: Database.Database, userJid: string, itemId: string, hours: number, nowMs = Date.now()): number {
  const row = db.prepare('SELECT qty, expires_at FROM inventory WHERE user_jid = ? AND item_id = ?').get(userJid, itemId) as { qty: number; expires_at: number | null } | undefined;
  if (!row || row.qty < 1) return 0;
  const base = Math.max(nowMs, row.expires_at ?? 0);
  const expiresAt = base + hours * 60 * 60 * 1000;
  // Consume 1 unidad; la fila queda (aunque sea con qty 0) para guardar la expiración activa.
  db.prepare('UPDATE inventory SET qty = qty - 1, expires_at = ? WHERE user_jid = ? AND item_id = ?').run(expiresAt, userJid, itemId);
  return expiresAt;
}

/* ---------------- perfil (fondo, color, bio) ---------------- */

export interface ProfileFields {
  bio: string | null;
  color: string | null;
  background: string | null;
}

export function getProfileFields(db: Database.Database, jid: string): ProfileFields {
  const row = db.prepare('SELECT bio, color, background FROM profile_fields WHERE jid = ?').get(jid) as ProfileFields | undefined;
  return row ?? { bio: null, color: null, background: null };
}

export function setProfileField(db: Database.Database, jid: string, field: 'bio' | 'color' | 'background', value: string | null): void {
  ensureUser(db, jid);
  const cols: Record<'bio' | 'color' | 'background', string | null> = { bio: null, color: null, background: null };
  cols[field] = value;
  db.prepare(
    `INSERT INTO profile_fields (jid, bio, color, background, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(jid) DO UPDATE SET ${field} = excluded.${field}, updated_at = excluded.updated_at`,
  ).run(jid, cols.bio, cols.color, cols.background, now());
}

/* ---------------- registro de movimientos (transacciones) ---------------- */

export type TransactionType = 'ganancia' | 'gasto' | 'transferencia' | 'apuesta' | 'compra' | 'uso' | 'otro';

export interface TransactionRow {
  id: number;
  type: string;
  amount: number;
  description: string;
  created_at: string;
}

/** Registra un movimiento. Nunca debe romper el comando que lo llama. */
export function logTransaction(
  db: Database.Database,
  userJid: string,
  groupId: string | null,
  type: TransactionType,
  amount: number,
  description: string,
): void {
  try {
    db.prepare('INSERT INTO transactions (user_jid, group_id, type, amount, description, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      userJid, groupId, type, amount, description, now(),
    );
  } catch {
    /* el registro nunca debe romper el bot */
  }
}

export function listTransactions(db: Database.Database, userJid: string, limit = 15): TransactionRow[] {
  return db.prepare(
    'SELECT id, type, amount, description, created_at FROM transactions WHERE user_jid = ? ORDER BY id DESC LIMIT ?',
  ).all(userJid, limit) as TransactionRow[];
}

/* ---------------- cooldowns: tiempo restante ---------------- */

/** Milisegundos que faltan para que un cooldown se libere (0 = libre). */
export function getCooldownRemaining(db: Database.Database, key: string, cooldownMs: number, nowMs = Date.now()): number {
  const row = db.prepare('SELECT last_at FROM cooldowns WHERE key = ?').get(key) as { last_at: number } | undefined;
  if (!row) return 0;
  return Math.max(0, row.last_at + cooldownMs - nowMs);
}

/* ---------------- ranking del grupo ---------------- */

/**
 * Top de XP entre los usuarios que han usado comandos en este grupo.
 * El XP es global por usuario (no hay XP por grupo), así que el ranking del
 * grupo se calcula sobre los que tienen actividad registrada en él.
 */
export function topUsersInGroup(db: Database.Database, groupId: string, limit = 10): { jid: string; name: string | null; xp: number; level: number }[] {
  return db.prepare(
    `SELECT u.jid, u.name, u.xp, u.level FROM users u
     WHERE u.jid IN (SELECT DISTINCT user_jid FROM command_history WHERE group_id = ?)
     ORDER BY u.xp DESC LIMIT ?`,
  ).all(groupId, limit) as { jid: string; name: string | null; xp: number; level: number }[];
}
