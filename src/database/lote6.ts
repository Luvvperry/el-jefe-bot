import type Database from 'better-sqlite3';

/**
 * LOTE 6 — Grupo/organización + moderación/control + robos y policía + antiporno.
 *
 * Tablas:
 * - afk: ausencias por grupo (se avisa cuando mencionan al ausente).
 * - group_members: registro de usuarios en el grupo (/registrar).
 * - group_filters: palabras prohibidas por grupo (/filtro).
 * - reports: reportes de mensajes/usuarios (/reportar, /reportes, /resolver).
 * - group_events: eventos del grupo (/evento, con recordatorio 15 min antes).
 * - group_schedule: horario de cierre/apertura automático (/horario).
 * - bot_allowlist: bots de confianza por grupo (/antibots, /esbot).
 * - police_optin: quién participa en robos y policía (/riesgo).
 * - patrols: patrullas de 20 min (/patrullar).
 * - police_cases: investigaciones abiertas (/casos, /investigar, /botin).
 * - police_blindaje: blindaje de 12 h (/blindaje, /defensa).
 * - group_activity: conteo de mensajes y última actividad por usuario
 *   (/actividad, /analiticas, /inactivos).
 * - membership_log: entradas y salidas del grupo (/radar, /analiticas).
 * - group_announcements + announcement_reads: avisos y acuses (/aviso, /recibido).
 * - error_reports: fallos reportados a los creadores (/reportarfallo).
 * - pending_confirmations: confirmaciones en dos pasos para acciones
 *   destructivas (/expulsar, /apagar, /borrarbot).
 * - antiporno_ok: mensajes marcados como falso positivo (/noporn).
 *
 * Los ajustes extra por grupo (antiporno, idioma, grupo público, enlace
 * público) viven en la tabla genérica group_settings con claves propias
 * ('antiporno', 'lang', 'public', 'publicLink'), leídas con getGroupFlag /
 * getGroupText para no tocar el tipo GroupSettings existente.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS afk (
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  since INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_jid)
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  name TEXT,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_jid)
);
CREATE TABLE IF NOT EXISTS group_filters (
  group_id TEXT NOT NULL,
  word TEXT NOT NULL,
  added_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, word)
);
CREATE TABLE IF NOT EXISTS reports (
  code TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  reporter_jid TEXT NOT NULL,
  target_jid TEXT,
  reason TEXT NOT NULL DEFAULT '',
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'abierto',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
);
CREATE TABLE IF NOT EXISTS group_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  reminded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_schedule (
  group_id TEXT PRIMARY KEY,
  close_at TEXT NOT NULL,
  open_at TEXT NOT NULL,
  last_state TEXT NOT NULL DEFAULT 'abierto',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_allowlist (
  group_id TEXT NOT NULL,
  bot_jid TEXT NOT NULL,
  added_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, bot_jid)
);
CREATE TABLE IF NOT EXISTS police_optin (
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  opted_in INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_jid)
);
CREATE TABLE IF NOT EXISTS patrols (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  caught INTEGER NOT NULL DEFAULT 0,
  loot INTEGER NOT NULL DEFAULT 0,
  case_code TEXT
);
CREATE TABLE IF NOT EXISTS police_cases (
  code TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  owner_jid TEXT NOT NULL,
  title TEXT NOT NULL,
  loot INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'abierto',
  claimed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS police_blindaje (
  user_jid TEXT PRIMARY KEY,
  until INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_activity (
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_jid)
);
CREATE TABLE IF NOT EXISTS membership_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL,
  user_jid TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (announcement_id, user_jid)
);
CREATE TABLE IF NOT EXISTS error_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_jid TEXT NOT NULL,
  group_id TEXT,
  context TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_confirmations (
  key TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  target TEXT,
  by_jid TEXT NOT NULL,
  group_id TEXT,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS antiporno_ok (
  group_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  marked_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_reports_group_status ON reports(group_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_group_events_group ON group_events(group_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_patrols_user ON patrols(group_id, user_jid, resolved);
CREATE INDEX IF NOT EXISTS idx_cases_group_status ON police_cases(group_id, status);
CREATE INDEX IF NOT EXISTS idx_activity_group ON group_activity(group_id, messages DESC);
CREATE INDEX IF NOT EXISTS idx_membership_group ON membership_log(group_id, created_at);
`;

export function ensureLote6Schema(db: Database.Database): void {
  db.exec(SCHEMA);
}

/** Código corto tipo RPT-AB12 / POL-AB12 (sin caracteres confusos). */
export function makeCode(prefix: string): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `${prefix}-${out}`;
}

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/* ---------------- ajustes extra por grupo (group_settings genérico) ---------------- */

export function getGroupFlag(db: Database.Database, groupId: string, key: string, def = false): boolean {
  const row = db.prepare('SELECT value FROM group_settings WHERE group_id = ? AND key = ?').get(groupId, key) as { value: string } | undefined;
  if (!row) return def;
  return row.value === '1' || row.value === 'true';
}

export function setGroupFlag(db: Database.Database, groupId: string, key: string, value: boolean): void {
  db.prepare(
    `INSERT INTO group_settings (group_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value`,
  ).run(groupId, key, value ? '1' : '0');
}

export function getGroupText(db: Database.Database, groupId: string, key: string): string | null {
  const row = db.prepare('SELECT value FROM group_settings WHERE group_id = ? AND key = ?').get(groupId, key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setGroupText(db: Database.Database, groupId: string, key: string, value: string): void {
  db.prepare(
    `INSERT INTO group_settings (group_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value`,
  ).run(groupId, key, value);
}

export function deleteGroupSetting(db: Database.Database, groupId: string, key: string): void {
  db.prepare('DELETE FROM group_settings WHERE group_id = ? AND key = ?').run(groupId, key);
}

/** Idioma del grupo: 'es' (por defecto) o 'en'. */
export function getGroupLang(db: Database.Database, groupId: string): 'es' | 'en' {
  return getGroupText(db, groupId, 'lang') === 'en' ? 'en' : 'es';
}

export function setGroupLang(db: Database.Database, groupId: string, lang: 'es' | 'en'): void {
  setGroupText(db, groupId, 'lang', lang);
}

/* ---------------- AFK ---------------- */

export interface AfkRow {
  group_id: string;
  user_jid: string;
  reason: string;
  since: number;
}

export function setAfk(db: Database.Database, groupId: string, userJid: string, reason: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO afk (group_id, user_jid, reason, since) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, user_jid) DO UPDATE SET reason = excluded.reason, since = excluded.since`,
  ).run(groupId, userJid, reason, nowMs);
}

export function getAfk(db: Database.Database, groupId: string, userJid: string): AfkRow | null {
  const row = db.prepare('SELECT * FROM afk WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as AfkRow | undefined;
  return row ?? null;
}

export function clearAfk(db: Database.Database, groupId: string, userJid: string): boolean {
  return db.prepare('DELETE FROM afk WHERE group_id = ? AND user_jid = ?').run(groupId, userJid).changes > 0;
}

export function listAfk(db: Database.Database, groupId: string): AfkRow[] {
  return db.prepare('SELECT * FROM afk WHERE group_id = ? ORDER BY since').all(groupId) as AfkRow[];
}

/* ---------------- registro de miembros ---------------- */

export function registerMember(db: Database.Database, groupId: string, userJid: string, name: string | null, nowMs = Date.now()): boolean {
  const existing = db.prepare('SELECT 1 AS x FROM group_members WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { x: number } | undefined;
  if (existing) return false;
  db.prepare('INSERT INTO group_members (group_id, user_jid, name, joined_at) VALUES (?, ?, ?, ?)').run(groupId, userJid, name, nowMs);
  return true;
}

export function getMember(db: Database.Database, groupId: string, userJid: string): { name: string | null; joined_at: number } | null {
  const row = db.prepare('SELECT name, joined_at FROM group_members WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { name: string | null; joined_at: number } | undefined;
  return row ?? null;
}

export function countMembers(db: Database.Database, groupId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?').get(groupId) as { c: number };
  return row.c;
}

/* ---------------- filtro de palabras ---------------- */

export function addFilter(db: Database.Database, groupId: string, word: string, addedBy: string, nowMs = Date.now()): boolean {
  const w = word.toLowerCase().trim();
  if (!w) return false;
  const existing = db.prepare('SELECT 1 AS x FROM group_filters WHERE group_id = ? AND word = ?').get(groupId, w) as { x: number } | undefined;
  if (existing) return false;
  db.prepare('INSERT INTO group_filters (group_id, word, added_by, created_at) VALUES (?, ?, ?, ?)').run(groupId, w, addedBy, nowMs);
  return true;
}

export function removeFilter(db: Database.Database, groupId: string, word: string): boolean {
  return db.prepare('DELETE FROM group_filters WHERE group_id = ? AND word = ?').run(groupId, word.toLowerCase().trim()).changes > 0;
}

export function listFilters(db: Database.Database, groupId: string): string[] {
  return (db.prepare('SELECT word FROM group_filters WHERE group_id = ? ORDER BY word').all(groupId) as { word: string }[]).map((r) => r.word);
}

/** Devuelve la palabra prohibida encontrada en el texto, o null. Coincidencia por subcadena, sin mayúsculas. */
export function matchesFilter(db: Database.Database, groupId: string, text: string): string | null {
  const lowered = text.toLowerCase();
  for (const word of listFilters(db, groupId)) {
    if (word && lowered.includes(word)) return word;
  }
  return null;
}

/* ---------------- reportes ---------------- */

export interface ReportRow {
  code: string;
  group_id: string;
  reporter_jid: string;
  target_jid: string | null;
  reason: string;
  message_id: string | null;
  status: string;
  created_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
}

export function createReport(
  db: Database.Database,
  groupId: string,
  reporterJid: string,
  targetJid: string | null,
  reason: string,
  messageId: string | null,
  nowMs = Date.now(),
): string {
  const code = makeCode('RPT');
  db.prepare('INSERT INTO reports (code, group_id, reporter_jid, target_jid, reason, message_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    code, groupId, reporterJid, targetJid, reason, messageId, 'abierto', nowMs,
  );
  return code;
}

export function listReports(db: Database.Database, groupId: string, status = 'abierto'): ReportRow[] {
  return db.prepare('SELECT * FROM reports WHERE group_id = ? AND status = ? ORDER BY created_at DESC LIMIT 20').all(groupId, status) as ReportRow[];
}

export function countOpenReports(db: Database.Database, groupId: string): number {
  const row = db.prepare("SELECT COUNT(*) AS c FROM reports WHERE group_id = ? AND status = 'abierto'").get(groupId) as { c: number };
  return row.c;
}

export function resolveReport(db: Database.Database, groupId: string, code: string, resolverJid: string, nowMs = Date.now()): boolean {
  const info = db.prepare("UPDATE reports SET status = 'resuelto', resolved_at = ?, resolved_by = ? WHERE group_id = ? AND code = ? AND status = 'abierto'").run(
    nowMs, resolverJid, groupId, code.toUpperCase(),
  );
  return info.changes > 0;
}

/* ---------------- eventos ---------------- */

export interface GroupEventRow {
  id: number;
  group_id: string;
  title: string;
  starts_at: number;
  description: string;
  created_by: string | null;
  reminded: number;
  created_at: number;
}

export function createGroupEvent(
  db: Database.Database,
  groupId: string,
  title: string,
  startsAt: number,
  description: string,
  createdBy: string,
  nowMs = Date.now(),
): number {
  const info = db.prepare('INSERT INTO group_events (group_id, title, starts_at, description, created_by, reminded, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
    groupId, title, startsAt, description, createdBy, nowMs,
  );
  return Number(info.lastInsertRowid);
}

export function listUpcomingEvents(db: Database.Database, groupId: string, nowMs = Date.now()): GroupEventRow[] {
  return db.prepare('SELECT * FROM group_events WHERE group_id = ? AND starts_at >= ? ORDER BY starts_at LIMIT 10').all(groupId, nowMs) as GroupEventRow[];
}

/** Eventos que empiezan en los próximos 15 min y aún no tuvieron recordatorio. */
export function dueEventReminders(db: Database.Database, nowMs = Date.now()): GroupEventRow[] {
  return db.prepare('SELECT * FROM group_events WHERE starts_at >= ? AND starts_at <= ? AND reminded = 0').all(nowMs, nowMs + 15 * 60_000) as GroupEventRow[];
}

export function markEventReminded(db: Database.Database, id: number): void {
  db.prepare('UPDATE group_events SET reminded = 1 WHERE id = ?').run(id);
}

/* ---------------- horario de cierre/apertura ---------------- */

/** Valida "HH:MM" (00:00-23:59). Devuelve la hora normalizada o null. */
export function parseHHMM(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * ¿El grupo debe estar cerrado a esta hora? El horario cruza la medianoche
 * (cierra 23:00, abre 08:00): cerrado si hora >= cierre O hora < apertura.
 */
export function shouldBeClosed(closeAt: string, openAt: string, hhmm: string): boolean {
  if (closeAt <= openAt) return hhmm >= closeAt && hhmm < openAt;
  return hhmm >= closeAt || hhmm < openAt;
}

export interface GroupScheduleRow {
  group_id: string;
  close_at: string;
  open_at: string;
  last_state: string;
  updated_at: number;
}

export function setGroupSchedule(db: Database.Database, groupId: string, closeAt: string, openAt: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO group_schedule (group_id, close_at, open_at, last_state, updated_at) VALUES (?, ?, ?, 'abierto', ?)
     ON CONFLICT(group_id) DO UPDATE SET close_at = excluded.close_at, open_at = excluded.open_at, updated_at = excluded.updated_at`,
  ).run(groupId, closeAt, openAt, nowMs);
}

export function clearGroupSchedule(db: Database.Database, groupId: string): boolean {
  return db.prepare('DELETE FROM group_schedule WHERE group_id = ?').run(groupId).changes > 0;
}

export function getGroupSchedule(db: Database.Database, groupId: string): GroupScheduleRow | null {
  const row = db.prepare('SELECT * FROM group_schedule WHERE group_id = ?').get(groupId) as GroupScheduleRow | undefined;
  return row ?? null;
}

export function listGroupSchedules(db: Database.Database): GroupScheduleRow[] {
  return db.prepare('SELECT * FROM group_schedule').all() as GroupScheduleRow[];
}

export function setScheduleState(db: Database.Database, groupId: string, state: 'abierto' | 'cerrado'): void {
  db.prepare('UPDATE group_schedule SET last_state = ? WHERE group_id = ?').run(state, groupId);
}

/* ---------------- bots permitidos ---------------- */

export function allowBot(db: Database.Database, groupId: string, botJid: string, addedBy: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO bot_allowlist (group_id, bot_jid, added_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, bot_jid) DO NOTHING`,
  ).run(groupId, botJid, addedBy, nowMs);
}

export function disallowBot(db: Database.Database, groupId: string, botJid: string): boolean {
  return db.prepare('DELETE FROM bot_allowlist WHERE group_id = ? AND bot_jid = ?').run(groupId, botJid).changes > 0;
}

export function isBotAllowed(db: Database.Database, groupId: string, botJid: string): boolean {
  const row = db.prepare('SELECT 1 AS x FROM bot_allowlist WHERE group_id = ? AND bot_jid = ?').get(groupId, botJid) as { x: number } | undefined;
  return Boolean(row);
}

export function listAllowedBots(db: Database.Database, groupId: string): string[] {
  return (db.prepare('SELECT bot_jid FROM bot_allowlist WHERE group_id = ? ORDER BY bot_jid').all(groupId) as { bot_jid: string }[]).map((r) => r.bot_jid);
}

/* ---------------- robos y policía ---------------- */

export function setRiesgo(db: Database.Database, groupId: string, userJid: string, on: boolean, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO police_optin (group_id, user_jid, opted_in, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, user_jid) DO UPDATE SET opted_in = excluded.opted_in, updated_at = excluded.updated_at`,
  ).run(groupId, userJid, on ? 1 : 0, nowMs);
}

export function isRiesgo(db: Database.Database, groupId: string, userJid: string): boolean {
  const row = db.prepare('SELECT opted_in FROM police_optin WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { opted_in: number } | undefined;
  return row?.opted_in === 1;
}

export interface PatrolRow {
  id: number;
  group_id: string;
  user_jid: string;
  started_at: number;
  ends_at: number;
  resolved: number;
  caught: number;
  loot: number;
  case_code: string | null;
}

export const PATROL_MINUTES = 20;
export const PATROL_COOLDOWN_MS = 60 * 60_000;

export function startPatrol(db: Database.Database, groupId: string, userJid: string, nowMs = Date.now()): { ok: true; endsAt: number } | { ok: false; reason: string } {
  const active = db.prepare('SELECT * FROM patrols WHERE group_id = ? AND user_jid = ? AND resolved = 0 AND ends_at > ?').get(groupId, userJid, nowMs) as PatrolRow | undefined;
  if (active) return { ok: false, reason: `Ya estás patrullando, wey. Tu ronda termina a las ${new Date(active.ends_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}.` };
  const last = db.prepare('SELECT ends_at FROM patrols WHERE group_id = ? AND user_jid = ? ORDER BY ends_at DESC LIMIT 1').get(groupId, userJid) as { ends_at: number } | undefined;
  if (last && nowMs - last.ends_at < PATROL_COOLDOWN_MS - PATROL_MINUTES * 60_000) {
    return { ok: false, reason: 'Acabas de patrullar, wey. Descansa una hora antes de la siguiente ronda.' };
  }
  const endsAt = nowMs + PATROL_MINUTES * 60_000;
  db.prepare('INSERT INTO patrols (group_id, user_jid, started_at, ends_at, resolved, caught, loot) VALUES (?, ?, ?, ?, 0, 0, 0)').run(groupId, userJid, nowMs, endsAt);
  return { ok: true, endsAt };
}

export function getActivePatrol(db: Database.Database, groupId: string, userJid: string, nowMs = Date.now()): PatrolRow | null {
  const row = db.prepare('SELECT * FROM patrols WHERE group_id = ? AND user_jid = ? AND resolved = 0 AND ends_at > ? ORDER BY ends_at DESC LIMIT 1').get(groupId, userJid, nowMs) as PatrolRow | undefined;
  return row ?? null;
}

export function listActivePatrols(db: Database.Database, groupId: string, nowMs = Date.now()): PatrolRow[] {
  return db.prepare('SELECT * FROM patrols WHERE group_id = ? AND resolved = 0 AND ends_at > ? ORDER BY ends_at').all(groupId, nowMs) as PatrolRow[];
}

/** Patrullas vencidas sin resolver (las resuelve el scheduler o /policia). */
export function duePatrols(db: Database.Database, nowMs = Date.now()): PatrolRow[] {
  return db.prepare('SELECT * FROM patrols WHERE resolved = 0 AND ends_at <= ?').all(nowMs) as PatrolRow[];
}

export interface PatrolOutcome {
  caught: boolean;
  loot: number;
  caseCode: string | null;
}

/**
 * Resuelve una patrulla vencida. `caught`/`loot` se pueden inyectar (tests);
 * por defecto: 45% de probabilidad de agarrar a un ladrón, botín 50-200.
 */
export function resolvePatrol(
  db: Database.Database,
  patrolId: number,
  nowMs = Date.now(),
  opts?: { caught?: boolean; loot?: number },
): PatrolOutcome | null {
  const patrol = db.prepare('SELECT * FROM patrols WHERE id = ? AND resolved = 0').get(patrolId) as PatrolRow | undefined;
  if (!patrol) return null;
  const caught = opts?.caught ?? Math.random() < 0.45;
  const loot = caught ? (opts?.loot ?? randInt(50, 200)) : 0;
  let caseCode: string | null = null;
  if (caught) {
    caseCode = makeCode('POL');
    db.prepare('INSERT INTO police_cases (code, group_id, owner_jid, title, loot, status, claimed, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').run(
      caseCode, patrol.group_id, patrol.user_jid, 'Ladrón atrapado en patrulla', loot, 'abierto', nowMs,
    );
  }
  db.prepare('UPDATE patrols SET resolved = 1, caught = ?, loot = ?, case_code = ? WHERE id = ?').run(caught ? 1 : 0, loot, caseCode, patrolId);
  return { caught, loot, caseCode };
}

export interface PoliceCaseRow {
  code: string;
  group_id: string;
  owner_jid: string;
  title: string;
  loot: number;
  status: string;
  claimed: number;
  created_at: number;
  resolved_at: number | null;
}

export function listCases(db: Database.Database, groupId: string, status?: string): PoliceCaseRow[] {
  if (status) {
    return db.prepare('SELECT * FROM police_cases WHERE group_id = ? AND status = ? ORDER BY created_at DESC LIMIT 20').all(groupId, status) as PoliceCaseRow[];
  }
  return db.prepare('SELECT * FROM police_cases WHERE group_id = ? ORDER BY created_at DESC LIMIT 20').all(groupId) as PoliceCaseRow[];
}

export function getCase(db: Database.Database, groupId: string, code: string): PoliceCaseRow | null {
  const row = db.prepare('SELECT * FROM police_cases WHERE group_id = ? AND code = ?').get(groupId, code.toUpperCase()) as PoliceCaseRow | undefined;
  return row ?? null;
}

/** Investiga un caso. `success` inyectable (tests); por defecto 60%. */
export function investigateCase(
  db: Database.Database,
  groupId: string,
  code: string,
  success?: boolean,
  nowMs = Date.now(),
): { ok: boolean; resolved?: boolean; reason?: string } {
  const c = getCase(db, groupId, code);
  if (!c) return { ok: false, reason: 'Ese código no existe, wey. Revisa /casos.' };
  if (c.status !== 'abierto') return { ok: false, reason: 'Ese caso ya está cerrado.' };
  const won = success ?? Math.random() < 0.6;
  if (!won) return { ok: true, resolved: false };
  db.prepare("UPDATE police_cases SET status = 'resuelto', resolved_at = ? WHERE code = ?").run(nowMs, c.code);
  return { ok: true, resolved: true };
}

/** Cobra el botín de los casos resueltos del usuario que aún no se cobraron. */
export function claimLoot(db: Database.Database, groupId: string, userJid: string): { total: number; count: number } {
  const rows = db.prepare("SELECT code, loot FROM police_cases WHERE group_id = ? AND owner_jid = ? AND status = 'resuelto' AND claimed = 0").all(groupId, userJid) as { code: string; loot: number }[];
  let total = 0;
  for (const r of rows) {
    db.prepare('UPDATE police_cases SET claimed = 1 WHERE code = ?').run(r.code);
    total += r.loot;
  }
  return { total, count: rows.length };
}

/* ---------------- blindaje ---------------- */

export const BLINDAJE_HOURS = 12;
export const BLINDAJE_COST = 150;

export function setBlindaje(db: Database.Database, userJid: string, until: number): void {
  db.prepare(
    `INSERT INTO police_blindaje (user_jid, until) VALUES (?, ?)
     ON CONFLICT(user_jid) DO UPDATE SET until = excluded.until`,
  ).run(userJid, until);
}

export function getBlindajeUntil(db: Database.Database, userJid: string, nowMs = Date.now()): number | null {
  const row = db.prepare('SELECT until FROM police_blindaje WHERE user_jid = ?').get(userJid) as { until: number } | undefined;
  if (!row || row.until <= nowMs) return null;
  return row.until;
}

export function hasBlindaje(db: Database.Database, userJid: string, nowMs = Date.now()): boolean {
  return getBlindajeUntil(db, userJid, nowMs) !== null;
}

/* ---------------- actividad del grupo ---------------- */

export function recordActivity(db: Database.Database, groupId: string, userJid: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO group_activity (group_id, user_jid, messages, last_seen) VALUES (?, ?, 1, ?)
     ON CONFLICT(group_id, user_jid) DO UPDATE SET messages = messages + 1, last_seen = excluded.last_seen`,
  ).run(groupId, userJid, nowMs);
}

export function topActive(db: Database.Database, groupId: string, limit = 10): { user_jid: string; messages: number; last_seen: number }[] {
  return db.prepare('SELECT user_jid, messages, last_seen FROM group_activity WHERE group_id = ? ORDER BY messages DESC LIMIT ?').all(groupId, limit) as { user_jid: string; messages: number; last_seen: number }[];
}

export function groupMessageStats(db: Database.Database, groupId: string): { total: number; users: number } {
  const row = db.prepare('SELECT COALESCE(SUM(messages), 0) AS total, COUNT(*) AS users FROM group_activity WHERE group_id = ?').get(groupId) as { total: number; users: number };
  return row;
}

export function lastSeen(db: Database.Database, groupId: string, userJid: string): number | null {
  const row = db.prepare('SELECT last_seen FROM group_activity WHERE group_id = ? AND user_jid = ?').get(groupId, userJid) as { last_seen: number } | undefined;
  return row?.last_seen ?? null;
}

/** Usuarios cuya última actividad fue antes de `sinceMs` (o sin registro). */
export function inactiveSince(db: Database.Database, groupId: string, sinceMs: number): { user_jid: string; messages: number; last_seen: number }[] {
  return db.prepare('SELECT user_jid, messages, last_seen FROM group_activity WHERE group_id = ? AND last_seen < ? ORDER BY last_seen').all(groupId, sinceMs) as { user_jid: string; messages: number; last_seen: number }[];
}

/* ---------------- entradas/salidas ---------------- */

export function logMembership(db: Database.Database, groupId: string, userJid: string, action: 'join' | 'leave', nowMs = Date.now()): void {
  db.prepare('INSERT INTO membership_log (group_id, user_jid, action, created_at) VALUES (?, ?, ?, ?)').run(groupId, userJid, action, nowMs);
}

export function membershipStats(db: Database.Database, groupId: string, sinceMs: number): { joins: number; leaves: number } {
  const row = db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN action = 'join' THEN 1 ELSE 0 END), 0) AS joins,
       COALESCE(SUM(CASE WHEN action = 'leave' THEN 1 ELSE 0 END), 0) AS leaves
     FROM membership_log WHERE group_id = ? AND created_at >= ?`,
  ).get(groupId, sinceMs) as { joins: number; leaves: number };
  return row;
}

/* ---------------- avisos ---------------- */

export function createAnnouncement(db: Database.Database, groupId: string, text: string, createdBy: string, nowMs = Date.now()): number {
  const info = db.prepare('INSERT INTO group_announcements (group_id, text, created_by, created_at) VALUES (?, ?, ?, ?)').run(groupId, text, createdBy, nowMs);
  return Number(info.lastInsertRowid);
}

export function latestAnnouncement(db: Database.Database, groupId: string): { id: number; text: string; created_at: number } | null {
  const row = db.prepare('SELECT id, text, created_at FROM group_announcements WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(groupId) as { id: number; text: string; created_at: number } | undefined;
  return row ?? null;
}

export function markAnnouncementRead(db: Database.Database, announcementId: number, userJid: string, nowMs = Date.now()): boolean {
  try {
    db.prepare('INSERT INTO announcement_reads (announcement_id, user_jid, read_at) VALUES (?, ?, ?)').run(announcementId, userJid, nowMs);
    return true;
  } catch {
    return false; // ya lo había marcado
  }
}

export function announcementReadCount(db: Database.Database, announcementId: number): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM announcement_reads WHERE announcement_id = ?').get(announcementId) as { c: number };
  return row.c;
}

/* ---------------- reportes de fallos ---------------- */

export function logErrorReport(db: Database.Database, reporterJid: string, groupId: string | null, context: string, nowMs = Date.now()): number {
  const info = db.prepare('INSERT INTO error_reports (reporter_jid, group_id, context, created_at) VALUES (?, ?, ?, ?)').run(reporterJid, groupId, context, nowMs);
  return Number(info.lastInsertRowid);
}

export function listErrorReports(db: Database.Database, limit = 20): { id: number; reporter_jid: string; group_id: string | null; context: string; created_at: number }[] {
  return db.prepare('SELECT * FROM error_reports ORDER BY id DESC LIMIT ?').all(limit) as { id: number; reporter_jid: string; group_id: string | null; context: string; created_at: number }[];
}

/* ---------------- confirmaciones en dos pasos ---------------- */

export function requestConfirmation(
  db: Database.Database,
  key: string,
  action: string,
  target: string | null,
  byJid: string,
  groupId: string | null,
  nowMs = Date.now(),
  ttlMs = 2 * 60_000,
): void {
  db.prepare(
    `INSERT INTO pending_confirmations (key, action, target, by_jid, group_id, expires_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at, target = excluded.target`,
  ).run(key, action, target, byJid, groupId, nowMs + ttlMs);
}

/** Consume la confirmación si existe y no venció. Devuelve la fila o null. */
export function consumeConfirmation(db: Database.Database, key: string, nowMs = Date.now()): { action: string; target: string | null } | null {
  const row = db.prepare('SELECT action, target, expires_at FROM pending_confirmations WHERE key = ?').get(key) as { action: string; target: string | null; expires_at: number } | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM pending_confirmations WHERE key = ?').run(key);
  if (row.expires_at <= nowMs) return null;
  return { action: row.action, target: row.target };
}

export function hasPendingConfirmation(db: Database.Database, key: string, nowMs = Date.now()): boolean {
  const row = db.prepare('SELECT expires_at FROM pending_confirmations WHERE key = ?').get(key) as { expires_at: number } | undefined;
  return Boolean(row && row.expires_at > nowMs);
}

/* ---------------- antiporno: falsos positivos ---------------- */

export function markMessageOk(db: Database.Database, groupId: string, messageId: string, markedBy: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO antiporno_ok (group_id, message_id, marked_by, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, message_id) DO NOTHING`,
  ).run(groupId, messageId, markedBy, nowMs);
}

export function isMessageOk(db: Database.Database, groupId: string, messageId: string): boolean {
  const row = db.prepare('SELECT 1 AS x FROM antiporno_ok WHERE group_id = ? AND message_id = ?').get(groupId, messageId) as { x: number } | undefined;
  return Boolean(row);
}

/* ---------------- advertencias (vista del grupo) ---------------- */

export interface WarningSummary {
  user_jid: string;
  count: number;
  last_reason: string | null;
  last_at: string;
}

export function listAllWarnings(db: Database.Database, groupId: string): WarningSummary[] {
  return db.prepare(
    `SELECT user_jid, COUNT(*) AS count,
            (SELECT reason FROM warnings w2 WHERE w2.group_id = warnings.group_id AND w2.user_jid = warnings.user_jid ORDER BY w2.id DESC LIMIT 1) AS last_reason,
            MAX(created_at) AS last_at
     FROM warnings WHERE group_id = ? GROUP BY user_jid ORDER BY count DESC, last_at DESC LIMIT 20`,
  ).all(groupId) as WarningSummary[];
}

export function countAllWarnings(db: Database.Database, groupId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM warnings WHERE group_id = ?').get(groupId) as { c: number };
  return row.c;
}
