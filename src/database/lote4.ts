import type Database from 'better-sqlite3';
import { addCredits, getCredits, logTransaction } from './index';

/**
 * Lote 4 — Casino restante (bote), La Torre, Arcade 3D (códigos de premio)
 * y Ciudad Neón (contratos cooperativos).
 *
 * Tablas nuevas (migración automática vía ensureLote4Schema, llamada desde
 * openDatabase): bote, boletos, torre_progress, arcade_codes, ciudad_state,
 * contracts, contract_contribs.
 */

export const LOTE4_SCHEMA = `
CREATE TABLE IF NOT EXISTS bote (
  group_id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  pot INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'activo',
  winner_jid TEXT,
  prize INTEGER,
  created_at TEXT NOT NULL,
  drawn_at TEXT
);
CREATE TABLE IF NOT EXISTS boletos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  code TEXT NOT NULL,
  user_jid TEXT NOT NULL,
  bought_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_boletos_code ON boletos(code);
CREATE TABLE IF NOT EXISTS torre_progress (
  user_jid TEXT NOT NULL,
  group_id TEXT NOT NULL,
  piso INTEGER NOT NULL DEFAULT 0,
  equipo INTEGER NOT NULL DEFAULT 1,
  esencia INTEGER NOT NULL DEFAULT 0,
  brasas INTEGER NOT NULL DEFAULT 0,
  mana INTEGER NOT NULL DEFAULT 0,
  best_piso INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_jid, group_id)
);
CREATE TABLE IF NOT EXISTS arcade_codes (
  code TEXT PRIMARY KEY,
  user_jid TEXT NOT NULL,
  group_id TEXT,
  game TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  redeemed_at TEXT,
  redeemed_by TEXT
);
CREATE TABLE IF NOT EXISTS ciudad_state (
  group_id TEXT PRIMARY KEY,
  treasury INTEGER NOT NULL DEFAULT 0,
  founded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  title TEXT NOT NULL,
  target INTEGER NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  reward INTEGER NOT NULL,
  creator_jid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'activo',
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contract_contribs (
  contract_id INTEGER NOT NULL,
  user_jid TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (contract_id, user_jid)
);
`;

export function ensureLote4Schema(db: Database.Database): void {
  db.exec(LOTE4_SCHEMA);
}

function nowIso(): string {
  return new Date().toISOString();
}

function randomCode(prefix: string, len: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `${prefix}-${out}`;
}

/* ============================== BOTE ============================== */

export const BOLETO_PRICE = 50;
export const BOTE_DRAW_AT = 10;

export interface BoteRow {
  group_id: string;
  code: string;
  pot: number;
  status: string;
  winner_jid: string | null;
  prize: number | null;
  created_at: string;
  drawn_at: string | null;
}

export function getActiveBote(db: Database.Database, groupId: string): BoteRow | null {
  const row = db.prepare('SELECT * FROM bote WHERE group_id = ? AND status = ?').get(groupId, 'activo') as BoteRow | undefined;
  return row ?? null;
}

export function getOrCreateBote(db: Database.Database, groupId: string): BoteRow {
  const existing = getActiveBote(db, groupId);
  if (existing) return existing;
  const code = randomCode('BOTE', 6);
  // El grupo ya puede tener un bote sorteado (misma PK): se reemplaza por uno nuevo.
  db.prepare(
    `INSERT INTO bote (group_id, code, pot, status, winner_jid, prize, created_at, drawn_at) VALUES (?, ?, 0, ?, NULL, NULL, ?, NULL)
     ON CONFLICT(group_id) DO UPDATE SET code = excluded.code, pot = 0, status = 'activo',
       winner_jid = NULL, prize = NULL, created_at = excluded.created_at, drawn_at = NULL`,
  ).run(groupId, code, 'activo', nowIso());
  return getActiveBote(db, groupId) as BoteRow;
}

export function countBoletos(db: Database.Database, groupId: string, code: string): number {
  const row = db.prepare('SELECT COUNT(*) AS c FROM boletos WHERE group_id = ? AND code = ?').get(groupId, code) as { c: number };
  return row.c;
}

export function listBoletos(db: Database.Database, groupId: string, code: string): { user_jid: string }[] {
  return db.prepare('SELECT user_jid FROM boletos WHERE group_id = ? AND code = ? ORDER BY bought_at').all(groupId, code) as { user_jid: string }[];
}

export function findBoteByCode(db: Database.Database, groupId: string | null, code: string): BoteRow | null {
  const upper = code.trim().toUpperCase();
  if (groupId) {
    const row = db.prepare('SELECT * FROM bote WHERE group_id = ? AND code = ?').get(groupId, upper) as BoteRow | undefined;
    if (row) return row;
  }
  const row = db.prepare('SELECT * FROM bote WHERE code = ? ORDER BY created_at DESC LIMIT 1').get(upper) as BoteRow | undefined;
  return row ?? null;
}

export interface BuyBoletoResult {
  ok: boolean;
  error?: 'sin_saldo' | 'sin_bote' | 'codigo_malo';
  bote?: BoteRow;
  boletos?: number;
  draw?: { winnerJid: string; prize: number; code: string } | null;
}

/**
 * Compra un boleto del bote activo del grupo. Cuando se llega a 10 boletos
 * se sortea en el acto: un participante al azar se lleva todo el pote.
 */
export function buyBoleto(db: Database.Database, groupId: string, userJid: string, code: string, nowMs = Date.now()): BuyBoletoResult {
  const bote = findBoteByCode(db, groupId, code);
  if (!bote || bote.status !== 'activo' || bote.group_id !== groupId) {
    return { ok: false, error: 'codigo_malo' };
  }
  if (getCredits(db, userJid) < BOLETO_PRICE) {
    return { ok: false, error: 'sin_saldo' };
  }
  addCredits(db, userJid, -BOLETO_PRICE);
  logTransaction(db, userJid, groupId, 'gasto', -BOLETO_PRICE, `Boleto del bote ${bote.code}`);
  db.prepare('INSERT INTO boletos (group_id, code, user_jid, bought_at) VALUES (?, ?, ?, ?)').run(groupId, bote.code, userJid, nowIso());
  const pot = bote.pot + BOLETO_PRICE;
  db.prepare('UPDATE bote SET pot = ? WHERE group_id = ?').run(pot, groupId);
  const total = countBoletos(db, groupId, bote.code);
  let draw: BuyBoletoResult['draw'] = null;
  if (total >= BOTE_DRAW_AT) {
    const tickets = listBoletos(db, groupId, bote.code);
    const winner = tickets[Math.floor(Math.random() * tickets.length)].user_jid;
    db.prepare("UPDATE bote SET status = 'sorteado', winner_jid = ?, prize = ?, drawn_at = ? WHERE group_id = ? AND code = ?").run(
      winner, pot, nowIso(), groupId, bote.code,
    );
    addCredits(db, winner, pot);
    logTransaction(db, winner, groupId, 'ganancia', pot, `Ganó el bote ${bote.code}`);
    draw = { winnerJid: winner, prize: pot, code: bote.code };
    void nowMs;
  }
  const updated = db.prepare('SELECT * FROM bote WHERE group_id = ? AND code = ?').get(groupId, bote.code) as BoteRow;
  return { ok: true, bote: updated, boletos: total, draw };
}

/* ============================== LA TORRE ============================== */

export interface TorreProgress {
  user_jid: string;
  group_id: string;
  piso: number;
  equipo: number;
  esencia: number;
  brasas: number;
  mana: number;
  best_piso: number;
}

export function getTorreProgress(db: Database.Database, userJid: string, groupId: string): TorreProgress {
  const row = db.prepare('SELECT * FROM torre_progress WHERE user_jid = ? AND group_id = ?').get(userJid, groupId) as TorreProgress | undefined;
  if (row) return row;
  db.prepare(
    'INSERT INTO torre_progress (user_jid, group_id, piso, equipo, esencia, brasas, mana, best_piso, updated_at) VALUES (?, ?, 0, 1, 0, 0, 0, 0, ?)',
  ).run(userJid, groupId, nowIso());
  return db.prepare('SELECT * FROM torre_progress WHERE user_jid = ? AND group_id = ?').get(userJid, groupId) as TorreProgress;
}

export function saveTorreProgress(db: Database.Database, p: TorreProgress): void {
  db.prepare(
    `UPDATE torre_progress SET piso = ?, equipo = ?, esencia = ?, brasas = ?, mana = ?, best_piso = ?, updated_at = ?
     WHERE user_jid = ? AND group_id = ?`,
  ).run(p.piso, p.equipo, p.esencia, p.brasas, p.mana, p.best_piso, nowIso(), p.user_jid, p.group_id);
}

/* ============================== ARCADE (códigos de premio) ============================== */

export interface ArcadeCode {
  code: string;
  user_jid: string;
  group_id: string | null;
  game: string;
  score: number;
  credits: number;
  created_at: string;
  redeemed_at: string | null;
  redeemed_by: string | null;
}

export function issueArcadeCode(
  db: Database.Database,
  userJid: string,
  groupId: string | null,
  game: string,
  score: number,
  credits: number,
): ArcadeCode {
  const code = randomCode('CHAKA', 6);
  db.prepare('INSERT INTO arcade_codes (code, user_jid, group_id, game, score, credits, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    code, userJid, groupId, game, score, credits, nowIso(),
  );
  return db.prepare('SELECT * FROM arcade_codes WHERE code = ?').get(code) as ArcadeCode;
}

export function getArcadeCode(db: Database.Database, code: string): ArcadeCode | null {
  const row = db.prepare('SELECT * FROM arcade_codes WHERE code = ?').get(code.trim().toUpperCase()) as ArcadeCode | undefined;
  return row ?? null;
}

export interface RedeemResult {
  ok: boolean;
  error?: 'no_existe' | 'ya_cobrado' | 'otro_dueno';
  code?: ArcadeCode;
  balance?: number;
}

/** Cobra un código de premio: paga los créditos una sola vez. */
export function redeemArcadeCode(db: Database.Database, code: string, redeemerJid: string, groupId: string | null): RedeemResult {
  const row = getArcadeCode(db, code);
  if (!row) return { ok: false, error: 'no_existe' };
  if (row.redeemed_at) return { ok: false, error: 'ya_cobrado', code: row };
  if (row.user_jid !== redeemerJid) return { ok: false, error: 'otro_dueno', code: row };
  db.prepare('UPDATE arcade_codes SET redeemed_at = ?, redeemed_by = ? WHERE code = ?').run(nowIso(), redeemerJid, row.code);
  const balance = addCredits(db, redeemerJid, row.credits);
  logTransaction(db, redeemerJid, groupId, 'ganancia', row.credits, `Premio arcade ${row.game} (código ${row.code})`);
  return { ok: true, code: row, balance };
}

/* ============================== CIUDAD NEÓN ============================== */

export function getCiudadState(db: Database.Database, groupId: string): { group_id: string; treasury: number } {
  const row = db.prepare('SELECT group_id, treasury FROM ciudad_state WHERE group_id = ?').get(groupId) as { group_id: string; treasury: number } | undefined;
  if (row) return row;
  db.prepare('INSERT INTO ciudad_state (group_id, treasury, founded_at) VALUES (?, 0, ?)').run(groupId, nowIso());
  return { group_id: groupId, treasury: 0 };
}

export function addTreasury(db: Database.Database, groupId: string, amount: number): number {
  getCiudadState(db, groupId);
  db.prepare('UPDATE ciudad_state SET treasury = MAX(0, treasury + ?) WHERE group_id = ?').run(amount, groupId);
  return getCiudadState(db, groupId).treasury;
}

/** Economía del grupo: créditos totales de sus miembros, bote y tesoro. */
export function groupEconomy(db: Database.Database, groupId: string): { totalCredits: number; members: number; botePot: number; treasury: number } {
  const row = db.prepare(
    `SELECT COUNT(*) AS members, COALESCE(SUM(u.credits), 0) AS total FROM users u
     WHERE u.jid IN (SELECT DISTINCT user_jid FROM command_history WHERE group_id = ?)`,
  ).get(groupId) as { members: number; total: number };
  const bote = getActiveBote(db, groupId);
  return {
    totalCredits: row.total,
    members: row.members,
    botePot: bote?.pot ?? 0,
    treasury: getCiudadState(db, groupId).treasury,
  };
}

/* ============================== CONTRATOS ============================== */

export const CONTRACT_TTL_MS = 24 * 60 * 60 * 1000;
export const CONTRACT_TREASURY_FEE = 0.05;

export interface ContractRow {
  id: number;
  group_id: string;
  title: string;
  target: number;
  progress: number;
  reward: number;
  creator_jid: string;
  status: string;
  expires_at: number;
  created_at: string;
}

export function getActiveContract(db: Database.Database, groupId: string, nowMs = Date.now()): ContractRow | null {
  const row = db.prepare("SELECT * FROM contracts WHERE group_id = ? AND status = 'activo' ORDER BY created_at DESC LIMIT 1").get(groupId) as ContractRow | undefined;
  if (!row) return null;
  if (row.expires_at <= nowMs) {
    expireContract(db, row, nowMs);
    return null;
  }
  return row;
}

export function getContract(db: Database.Database, id: number): ContractRow | null {
  const row = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id) as ContractRow | undefined;
  return row ?? null;
}

export function listContribs(db: Database.Database, contractId: number): { user_jid: string; amount: number }[] {
  return db.prepare('SELECT user_jid, amount FROM contract_contribs WHERE contract_id = ? ORDER BY amount DESC').all(contractId) as { user_jid: string; amount: number }[];
}

export interface CreateContractResult {
  ok: boolean;
  error?: 'sin_saldo' | 'ya_hay' | 'datos_malos';
  contract?: ContractRow;
}

/** Crea un contrato: el creador pone la recompensa en custodia (se descuenta). */
export function createContract(
  db: Database.Database,
  groupId: string,
  creatorJid: string,
  title: string,
  target: number,
  reward: number,
  nowMs = Date.now(),
): CreateContractResult {
  if (!title || target <= 0 || reward <= 0) return { ok: false, error: 'datos_malos' };
  if (getActiveContract(db, groupId, nowMs)) return { ok: false, error: 'ya_hay' };
  if (getCredits(db, creatorJid) < reward) return { ok: false, error: 'sin_saldo' };
  addCredits(db, creatorJid, -reward);
  logTransaction(db, creatorJid, groupId, 'gasto', -reward, `Recompensa en custodia: contrato "${title}"`);
  const info = db.prepare(
    'INSERT INTO contracts (group_id, title, target, progress, reward, creator_jid, status, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)',
  ).run(groupId, title, target, reward, creatorJid, 'activo', nowMs + CONTRACT_TTL_MS, nowIso());
  const contract = getContract(db, Number(info.lastInsertRowid)) as ContractRow;
  return { ok: true, contract };
}

export interface ContribResult {
  ok: boolean;
  error?: 'sin_contrato' | 'sin_saldo' | 'datos_malos';
  contract?: ContractRow;
  completed?: boolean;
  payouts?: { user_jid: string; amount: number }[];
  treasuryFee?: number;
}

/** Aporta créditos a la meta. Al llegar a la meta se reparte la recompensa. */
export function contributeContract(
  db: Database.Database,
  groupId: string,
  userJid: string,
  amount: number,
  nowMs = Date.now(),
): ContribResult {
  if (amount <= 0) return { ok: false, error: 'datos_malos' };
  const contract = getActiveContract(db, groupId, nowMs);
  if (!contract) return { ok: false, error: 'sin_contrato' };
  if (getCredits(db, userJid) < amount) return { ok: false, error: 'sin_saldo' };
  addCredits(db, userJid, -amount);
  logTransaction(db, userJid, groupId, 'gasto', -amount, `Aporte al contrato "${contract.title}"`);
  db.prepare(
    `INSERT INTO contract_contribs (contract_id, user_jid, amount) VALUES (?, ?, ?)
     ON CONFLICT(contract_id, user_jid) DO UPDATE SET amount = amount + excluded.amount`,
  ).run(contract.id, userJid, amount);
  const progress = contract.progress + amount;
  db.prepare('UPDATE contracts SET progress = ? WHERE id = ?').run(progress, contract.id);
  const updated = getContract(db, contract.id) as ContractRow;
  if (progress < contract.target) {
    return { ok: true, contract: updated, completed: false };
  }
  // Meta cumplida: repartir la recompensa entre los que aportaron,
  // proporcional a lo aportado. 5% va al tesoro de la ciudad.
  const contribs = listContribs(db, contract.id);
  const totalAportado = contribs.reduce((s, c) => s + c.amount, 0);
  const fee = Math.floor(contract.reward * CONTRACT_TREASURY_FEE);
  const toSplit = contract.reward - fee;
  const payouts: { user_jid: string; amount: number }[] = [];
  let assigned = 0;
  for (const c of contribs) {
    const share = Math.floor((toSplit * c.amount) / totalAportado);
    payouts.push({ user_jid: c.user_jid, amount: share });
    assigned += share;
  }
  // El resto por redondeo va al que más aportó.
  if (payouts.length > 0 && assigned < toSplit) payouts[0].amount += toSplit - assigned;
  for (const p of payouts) {
    addCredits(db, p.user_jid, p.amount);
    logTransaction(db, p.user_jid, groupId, 'ganancia', p.amount, `Recompensa del contrato "${contract.title}"`);
  }
  if (fee > 0) addTreasury(db, groupId, fee);
  db.prepare("UPDATE contracts SET status = 'completado' WHERE id = ?").run(contract.id);
  return { ok: true, contract: getContract(db, contract.id) as ContractRow, completed: true, payouts, treasuryFee: fee };
}

/** Apunta a alguien como participante (sin aportar todavía). */
export function joinContract(db: Database.Database, groupId: string, userJid: string, nowMs = Date.now()): ContractRow | null {
  const contract = getActiveContract(db, groupId, nowMs);
  if (!contract) return null;
  db.prepare('INSERT OR IGNORE INTO contract_contribs (contract_id, user_jid, amount) VALUES (?, ?, 0)').run(contract.id, userJid);
  return contract;
}

/** Vence un contrato: devuelve los aportes y la recompensa al creador. */
export function expireContract(db: Database.Database, contract: ContractRow, nowMs = Date.now()): void {
  void nowMs;
  const contribs = listContribs(db, contract.id);
  for (const c of contribs) {
    if (c.amount > 0) {
      addCredits(db, c.user_jid, c.amount);
      logTransaction(db, c.user_jid, contract.group_id, 'ganancia', c.amount, `Devolución del contrato vencido "${contract.title}"`);
    }
  }
  addCredits(db, contract.creator_jid, contract.reward);
  logTransaction(db, contract.creator_jid, contract.group_id, 'ganancia', contract.reward, `Devolución de recompensa: contrato vencido "${contract.title}"`);
  db.prepare("UPDATE contracts SET status = 'vencido' WHERE id = ?").run(contract.id);
}

export function listRecentContracts(db: Database.Database, groupId: string, limit = 5): ContractRow[] {
  return db.prepare('SELECT * FROM contracts WHERE group_id = ? ORDER BY created_at DESC LIMIT ?').all(groupId, limit) as ContractRow[];
}
