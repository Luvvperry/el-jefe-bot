import type Database from 'better-sqlite3';
import { CHARACTERS, RARITY_META, cardValue, cardStars, normalizeName, CARD_MAX_LEVEL, type CharacterDef, type Rarity } from '../data/characters';

/* Tablas nuevas (Lote 2). Se añaden al SCHEMA de src/database/index.ts. */
export const CARDS_SCHEMA = `
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  search TEXT NOT NULL,
  series TEXT NOT NULL,
  rarity TEXT NOT NULL,
  base_value INTEGER NOT NULL DEFAULT 100
);
CREATE INDEX IF NOT EXISTS idx_characters_search ON characters(search);
CREATE INDEX IF NOT EXISTS idx_characters_rarity ON characters(rarity);
CREATE TABLE IF NOT EXISTS user_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_jid TEXT NOT NULL,
  group_id TEXT NOT NULL,
  character_id TEXT NOT NULL REFERENCES characters(id),
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  stars INTEGER NOT NULL DEFAULT 1,
  favorite INTEGER NOT NULL DEFAULT 0,
  on_sale INTEGER NOT NULL DEFAULT 0,
  acquired_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_cards_user_group ON user_cards(user_jid, group_id);
CREATE INDEX IF NOT EXISTS idx_user_cards_group ON user_cards(group_id);
CREATE TABLE IF NOT EXISTS card_spawns (
  group_id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  spawned_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_by TEXT
);
CREATE TABLE IF NOT EXISTS card_market (
  code TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  seller_jid TEXT NOT NULL,
  card_id INTEGER NOT NULL REFERENCES user_cards(id),
  character_id TEXT NOT NULL,
  price INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_market_group ON card_market(group_id);
CREATE TABLE IF NOT EXISTS card_wishes (
  user_jid TEXT NOT NULL,
  character_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_jid, character_id)
);
CREATE TABLE IF NOT EXISTS card_auctions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  seller_jid TEXT NOT NULL,
  card_id INTEGER NOT NULL REFERENCES user_cards(id),
  character_id TEXT NOT NULL,
  start_price INTEGER NOT NULL,
  current_bid INTEGER NOT NULL DEFAULT 0,
  current_bidder TEXT,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_card_auctions_group ON card_auctions(group_id, status);
CREATE TABLE IF NOT EXISTS card_village (
  user_jid TEXT NOT NULL,
  card_id INTEGER NOT NULL REFERENCES user_cards(id),
  job TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  minutes_today INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  PRIMARY KEY (user_jid, card_id)
);
CREATE TABLE IF NOT EXISTS card_fragments (
  user_jid TEXT PRIMARY KEY,
  fragments INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS card_trades (
  code TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  from_jid TEXT NOT NULL,
  to_jid TEXT NOT NULL,
  from_card_id INTEGER NOT NULL REFERENCES user_cards(id),
  to_card_id INTEGER NOT NULL REFERENCES user_cards(id),
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS card_arena_battles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL,
  winner_jid TEXT NOT NULL,
  loser_jid TEXT NOT NULL,
  winner_power INTEGER NOT NULL,
  loser_power INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_arena_group ON card_arena_battles(group_id, created_at);
`;

export function seedCharacters(db: Database.Database): void {
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO characters (id, name, search, series, rarity, base_value) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const c of CHARACTERS) {
    stmt.run(c.id, c.name, normalizeName(c.name), c.series, c.rarity, c.baseValue);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

export function shortCode(len = 4): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/* ---------------- catálogo ---------------- */

export function getCharacter(db: Database.Database, id: string): CharacterDef | null {
  const row = db.prepare('SELECT id, name, series, rarity, base_value FROM characters WHERE id = ?').get(id) as
    | { id: string; name: string; series: string; rarity: Rarity; base_value: number }
    | undefined;
  return row ? { id: row.id, name: row.name, series: row.series, rarity: row.rarity, baseValue: row.base_value } : null;
}

export function countCharacters(db: Database.Database): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM characters').get() as { c: number }).c;
}

export function listCharacters(db: Database.Database, page = 1, perPage = 20): CharacterDef[] {
  const offset = Math.max(0, page - 1) * perPage;
  const rows = db.prepare(
    'SELECT id, name, series, rarity, base_value FROM characters ORDER BY series, name LIMIT ? OFFSET ?',
  ).all(perPage, offset) as { id: string; name: string; series: string; rarity: Rarity; base_value: number }[];
  return rows.map((r) => ({ id: r.id, name: r.name, series: r.series, rarity: r.rarity, baseValue: r.base_value }));
}

/** Búsqueda por nombre (coincidencia parcial, sin acentos ni mayúsculas). */
export function findCharacter(db: Database.Database, query: string): CharacterDef | null {
  const q = normalizeName(query);
  if (!q) return null;
  const exact = db.prepare('SELECT id, name, series, rarity, base_value FROM characters WHERE search = ?').get(q) as
    | { id: string; name: string; series: string; rarity: Rarity; base_value: number }
    | undefined;
  if (exact) return { id: exact.id, name: exact.name, series: exact.series, rarity: exact.rarity, baseValue: exact.base_value };
  const like = db.prepare(
    'SELECT id, name, series, rarity, base_value FROM characters WHERE search LIKE ? ORDER BY length(name) LIMIT 1',
  ).get(`%${q}%`) as { id: string; name: string; series: string; rarity: Rarity; base_value: number } | undefined;
  return like ? { id: like.id, name: like.name, series: like.series, rarity: like.rarity, baseValue: like.base_value } : null;
}

export function rarityEmoji(rarity: Rarity): string {
  return RARITY_META[rarity].emoji;
}

/* ---------------- cartas del usuario ---------------- */

export interface UserCardRow {
  id: number;
  user_jid: string;
  group_id: string;
  character_id: string;
  level: number;
  xp: number;
  stars: number;
  /** Despertares hechos con /despertar (0-3). Cada uno +1 estrella y +25% de valor. */
  awakened: number;
  favorite: number;
  on_sale: number;
  acquired_at: string;
  /** Campos del personaje (join). */
  name: string;
  series: string;
  rarity: Rarity;
  base_value: number;
}

const CARD_SELECT = `SELECT uc.id, uc.user_jid, uc.group_id, uc.character_id, uc.level, uc.xp, uc.stars, uc.awakened, uc.favorite, uc.on_sale, uc.acquired_at,
  ch.name, ch.series, ch.rarity, ch.base_value
  FROM user_cards uc JOIN characters ch ON ch.id = uc.character_id`;

export function addUserCard(db: Database.Database, userJid: string, groupId: string, characterId: string): number {
  const ch = getCharacter(db, characterId);
  const stars = ch ? RARITY_META[ch.rarity].stars : 1;
  const info = db.prepare(
    'INSERT INTO user_cards (user_jid, group_id, character_id, level, xp, stars, favorite, on_sale, acquired_at) VALUES (?, ?, ?, 1, 0, ?, 0, 0, ?)',
  ).run(userJid, groupId, characterId, stars, nowIso());
  return Number(info.lastInsertRowid);
}

export function getUserCard(db: Database.Database, cardId: number): UserCardRow | null {
  const row = db.prepare(`${CARD_SELECT} WHERE uc.id = ?`).get(cardId) as UserCardRow | undefined;
  return row ?? null;
}

/** Carta de un usuario por nombre del personaje (la más antigua si tiene duplicadas). */
export function findUserCardByName(db: Database.Database, userJid: string, groupId: string, name: string): UserCardRow | null {
  const ch = findCharacter(db, name);
  if (!ch) return null;
  const row = db.prepare(
    `${CARD_SELECT} WHERE uc.user_jid = ? AND uc.group_id = ? AND uc.character_id = ? ORDER BY uc.id LIMIT 1`,
  ).get(userJid, groupId, ch.id) as UserCardRow | undefined;
  return row ?? null;
}

export function listUserCards(db: Database.Database, userJid: string, groupId?: string, page = 1, perPage = 9): UserCardRow[] {
  const offset = Math.max(0, page - 1) * perPage;
  if (groupId) {
    return db.prepare(
      `${CARD_SELECT} WHERE uc.user_jid = ? AND uc.group_id = ? ORDER BY ch.rarity DESC, ch.name LIMIT ? OFFSET ?`,
    ).all(userJid, groupId, perPage, offset) as UserCardRow[];
  }
  return db.prepare(
    `${CARD_SELECT} WHERE uc.user_jid = ? ORDER BY ch.rarity DESC, ch.name LIMIT ? OFFSET ?`,
  ).all(userJid, perPage, offset) as UserCardRow[];
}

export function countUserCards(db: Database.Database, userJid: string, groupId?: string): number {
  if (groupId) {
    return (db.prepare('SELECT COUNT(*) AS c FROM user_cards WHERE user_jid = ? AND group_id = ?').get(userJid, groupId) as { c: number }).c;
  }
  return (db.prepare('SELECT COUNT(*) AS c FROM user_cards WHERE user_jid = ?').get(userJid) as { c: number }).c;
}

export function listGroupCards(db: Database.Database, groupId: string, page = 1, perPage = 30): UserCardRow[] {
  const offset = Math.max(0, page - 1) * perPage;
  return db.prepare(
    `${CARD_SELECT} WHERE uc.group_id = ? ORDER BY uc.user_jid, ch.name LIMIT ? OFFSET ?`,
  ).all(groupId, perPage, offset) as UserCardRow[];
}

/** Valor actual de una carta (según su nivel y sus despertares: +25% por despertar). */
export function userCardValue(card: { base_value: number; level: number; awakened?: number }): number {
  return Math.round(cardValue(card.base_value, card.level) * (1 + 0.25 * (card.awakened ?? 0)));
}

/** Poder total de un usuario en un grupo: suma del valor de sus 3 mejores cartas. */
export function userPower(db: Database.Database, userJid: string, groupId: string): number {
  const rows = db.prepare(
    `${CARD_SELECT} WHERE uc.user_jid = ? AND uc.group_id = ? ORDER BY ch.base_value DESC LIMIT 3`,
  ).all(userJid, groupId) as UserCardRow[];
  return rows.reduce((acc, r) => acc + userCardValue(r), 0);
}

export function setFavorite(db: Database.Database, userJid: string, cardId: number): boolean {
  const card = getUserCard(db, cardId);
  if (!card || card.user_jid !== userJid) return false;
  db.prepare('UPDATE user_cards SET favorite = 0 WHERE user_jid = ?').run(userJid);
  db.prepare('UPDATE user_cards SET favorite = 1 WHERE id = ?').run(cardId);
  return true;
}

/** Quita la protección de favorita de una carta. */
export function clearFavorite(db: Database.Database, userJid: string, cardId: number): boolean {
  const card = getUserCard(db, cardId);
  if (!card || card.user_jid !== userJid || card.favorite !== 1) return false;
  db.prepare('UPDATE user_cards SET favorite = 0 WHERE id = ?').run(cardId);
  return true;
}

export function getFavorite(db: Database.Database, userJid: string, groupId: string): UserCardRow | null {
  const row = db.prepare(
    `${CARD_SELECT} WHERE uc.user_jid = ? AND uc.group_id = ? AND uc.favorite = 1 LIMIT 1`,
  ).get(userJid, groupId) as UserCardRow | undefined;
  return row ?? null;
}

/** Vende una carta al banco por el 50% de su valor. Devuelve el pago o null si no se puede. */
export function releaseCard(db: Database.Database, cardId: number): { value: number; paid: number } | null {
  const card = getUserCard(db, cardId);
  if (!card || card.favorite === 1 || card.on_sale === 1) return null;
  const value = userCardValue(card);
  const paid = Math.floor(value / 2);
  db.prepare('DELETE FROM user_cards WHERE id = ?').run(cardId);
  return { value, paid };
}

export function transferCard(db: Database.Database, cardId: number, newOwnerJid: string): boolean {
  const card = getUserCard(db, cardId);
  if (!card) return false;
  db.prepare('UPDATE user_cards SET user_jid = ?, favorite = 0, on_sale = 0 WHERE id = ?').run(newOwnerJid, cardId);
  return true;
}

/** Sube de nivel una carta. Devuelve el costo y el nivel nuevo. */
export function upgradeCardCost(card: UserCardRow): { credits: number; fragments: number } {
  return { credits: 100 * card.level, fragments: 5 * card.level };
}

export function upgradeCard(db: Database.Database, cardId: number): UserCardRow | null {
  const card = getUserCard(db, cardId);
  if (!card) return null;
  if (card.level >= CARD_MAX_LEVEL) return null; // al tope: solo /despertar le sube estrellas
  const newLevel = card.level + 1;
  const newStars = cardStars(card.rarity, newLevel);
  db.prepare('UPDATE user_cards SET level = ?, stars = ? WHERE id = ?').run(newLevel, newStars, cardId);
  return getUserCard(db, cardId);
}

/** Suma XP de carta; sube de nivel cada 100*level XP, hasta el tope (Nv 50). Devuelve niveles subidos. */
export function addCardXp(db: Database.Database, cardId: number, xp: number): { level: number; leveledUp: number } {
  const card = getUserCard(db, cardId);
  if (!card) return { level: 0, leveledUp: 0 };
  if (card.level >= CARD_MAX_LEVEL) return { level: card.level, leveledUp: 0 }; // al tope no gana más nivel
  let level = card.level;
  let totalXp = card.xp + xp;
  let leveledUp = 0;
  while (totalXp >= 100 * level && level < CARD_MAX_LEVEL) {
    totalXp -= 100 * level;
    level += 1;
    leveledUp += 1;
  }
  if (level >= CARD_MAX_LEVEL) totalXp = 0;
  const stars = cardStars(card.rarity, level);
  db.prepare('UPDATE user_cards SET xp = ?, level = ?, stars = ? WHERE id = ?').run(totalXp, level, stars, cardId);
  return { level, leveledUp };
}

/* ---------------- spawns (/rw y /c) ---------------- */

export const SPAWN_DURATION_MS = 2 * 60 * 1000;

export interface SpawnRow {
  group_id: string;
  character_id: string;
  spawned_at: number;
  expires_at: number;
  claimed_by: string | null;
}

export function setSpawn(db: Database.Database, groupId: string, characterId: string, nowMs = Date.now()): void {
  db.prepare(
    `INSERT INTO card_spawns (group_id, character_id, spawned_at, expires_at, claimed_by) VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(group_id) DO UPDATE SET character_id = excluded.character_id, spawned_at = excluded.spawned_at, expires_at = excluded.expires_at, claimed_by = NULL`,
  ).run(groupId, characterId, nowMs, nowMs + SPAWN_DURATION_MS);
}

export function getSpawn(db: Database.Database, groupId: string, nowMs = Date.now()): SpawnRow | null {
  const row = db.prepare('SELECT group_id, character_id, spawned_at, expires_at, claimed_by FROM card_spawns WHERE group_id = ?').get(groupId) as SpawnRow | undefined;
  if (!row) return null;
  if (row.expires_at <= nowMs) {
    db.prepare('DELETE FROM card_spawns WHERE group_id = ?').run(groupId);
    return null;
  }
  return row;
}

export function claimSpawn(db: Database.Database, groupId: string, userJid: string, nowMs = Date.now()): { ok: true; characterId: string } | { ok: false; reason: 'none' | 'claimed' | 'expired' } {
  const spawn = getSpawn(db, groupId, nowMs);
  if (!spawn) return { ok: false, reason: 'none' };
  if (spawn.claimed_by) return { ok: false, reason: 'claimed' };
  db.prepare('UPDATE card_spawns SET claimed_by = ? WHERE group_id = ?').run(userJid, groupId);
  return { ok: true, characterId: spawn.character_id };
}

/* ---------------- mercado ---------------- */

export interface MarketOffer {
  code: string;
  group_id: string;
  seller_jid: string;
  card_id: number;
  character_id: string;
  price: number;
  created_at: string;
  name: string;
  series: string;
  rarity: Rarity;
  base_value: number;
  level: number;
  stars: number;
}

const OFFER_SELECT = `SELECT m.code, m.group_id, m.seller_jid, m.card_id, m.character_id, m.price, m.created_at,
  ch.name, ch.series, ch.rarity, ch.base_value, uc.level, uc.stars
  FROM card_market m JOIN characters ch ON ch.id = m.character_id JOIN user_cards uc ON uc.id = m.card_id`;

export function createOffer(db: Database.Database, groupId: string, sellerJid: string, cardId: number, price: number): string | null {
  const card = getUserCard(db, cardId);
  if (!card || card.user_jid !== sellerJid || card.favorite === 1 || card.on_sale === 1) return null;
  let code = shortCode();
  for (let i = 0; i < 5 && db.prepare('SELECT 1 AS x FROM card_market WHERE code = ?').get(code); i++) code = shortCode();
  db.prepare('INSERT INTO card_market (code, group_id, seller_jid, card_id, character_id, price, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    code, groupId, sellerJid, cardId, card.character_id, price, nowIso(),
  );
  db.prepare('UPDATE user_cards SET on_sale = 1 WHERE id = ?').run(cardId);
  return code;
}

export function getOffer(db: Database.Database, code: string): MarketOffer | null {
  const row = db.prepare(`${OFFER_SELECT} WHERE m.code = ?`).get(code.toUpperCase()) as MarketOffer | undefined;
  return row ?? null;
}

export function listMarketOffers(db: Database.Database, groupId: string, page = 1, perPage = 10): MarketOffer[] {
  const offset = Math.max(0, page - 1) * perPage;
  return db.prepare(`${OFFER_SELECT} WHERE m.group_id = ? ORDER BY m.created_at DESC LIMIT ? OFFSET ?`).all(groupId, perPage, offset) as MarketOffer[];
}

export function countMarketOffers(db: Database.Database, groupId: string): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM card_market WHERE group_id = ?').get(groupId) as { c: number }).c;
}

export function cancelOffer(db: Database.Database, code: string, sellerJid: string): boolean {
  const offer = getOffer(db, code);
  if (!offer || offer.seller_jid !== sellerJid) return false;
  db.prepare('DELETE FROM card_market WHERE code = ?').run(offer.code);
  db.prepare('UPDATE user_cards SET on_sale = 0 WHERE id = ?').run(offer.card_id);
  return true;
}

/** Compra una oferta: transfiere la carta y cobra al comprador. Devuelve la oferta o null. */
export function buyOffer(db: Database.Database, code: string, buyerJid: string): MarketOffer | null {
  const offer = getOffer(db, code);
  if (!offer || offer.seller_jid === buyerJid) return null;
  db.prepare('DELETE FROM card_market WHERE code = ?').run(offer.code);
  transferCard(db, offer.card_id, buyerJid);
  return offer;
}

/* ---------------- deseos (wishlist) ---------------- */

export function addWish(db: Database.Database, userJid: string, characterId: string): boolean {
  try {
    db.prepare('INSERT INTO card_wishes (user_jid, character_id, created_at) VALUES (?, ?, ?)').run(userJid, characterId, nowIso());
    return true;
  } catch {
    return false; // ya estaba en la lista
  }
}

export function removeWish(db: Database.Database, userJid: string, characterId: string): boolean {
  return db.prepare('DELETE FROM card_wishes WHERE user_jid = ? AND character_id = ?').run(userJid, characterId).changes > 0;
}

export function listWishes(db: Database.Database, userJid: string): CharacterDef[] {
  const rows = db.prepare(
    `SELECT ch.id, ch.name, ch.series, ch.rarity, ch.base_value FROM card_wishes w
     JOIN characters ch ON ch.id = w.character_id WHERE w.user_jid = ? ORDER BY ch.name`,
  ).all(userJid) as { id: string; name: string; series: string; rarity: Rarity; base_value: number }[];
  return rows.map((r) => ({ id: r.id, name: r.name, series: r.series, rarity: r.rarity, baseValue: r.base_value }));
}

/* ---------------- subastas ---------------- */

export const AUCTION_DURATION_MS = 10 * 60 * 1000;
export const MIN_BID_STEP = 10;

export interface AuctionRow {
  id: number;
  group_id: string;
  seller_jid: string;
  card_id: number;
  character_id: string;
  start_price: number;
  current_bid: number;
  current_bidder: string | null;
  ends_at: number;
  status: string;
  name: string;
  series: string;
  rarity: Rarity;
  base_value: number;
  level: number;
  stars: number;
}

const AUCTION_SELECT = `SELECT a.id, a.group_id, a.seller_jid, a.card_id, a.character_id, a.start_price, a.current_bid, a.current_bidder, a.ends_at, a.status,
  ch.name, ch.series, ch.rarity, ch.base_value, uc.level, uc.stars
  FROM card_auctions a JOIN characters ch ON ch.id = a.character_id JOIN user_cards uc ON uc.id = a.card_id`;

export function createAuction(db: Database.Database, groupId: string, sellerJid: string, cardId: number, startPrice: number, nowMs = Date.now()): AuctionRow | null {
  const card = getUserCard(db, cardId);
  if (!card || card.user_jid !== sellerJid || card.favorite === 1 || card.on_sale === 1) return null;
  const existing = db.prepare("SELECT 1 AS x FROM card_auctions WHERE group_id = ? AND status = 'active'").get(groupId) as { x: number } | undefined;
  if (existing) return null; // una subasta activa por grupo
  const info = db.prepare(
    'INSERT INTO card_auctions (group_id, seller_jid, card_id, character_id, start_price, current_bid, current_bidder, ends_at, status) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)',
  ).run(groupId, sellerJid, cardId, card.character_id, startPrice, nowMs + AUCTION_DURATION_MS, 'active');
  db.prepare('UPDATE user_cards SET on_sale = 1 WHERE id = ?').run(cardId);
  const row = db.prepare(`${AUCTION_SELECT} WHERE a.id = ?`).get(Number(info.lastInsertRowid)) as AuctionRow | undefined;
  return row ?? null;
}

export function getActiveAuction(db: Database.Database, groupId: string): AuctionRow | null {
  const row = db.prepare(`${AUCTION_SELECT} WHERE a.group_id = ? AND a.status = 'active' ORDER BY a.id DESC LIMIT 1`).get(groupId) as AuctionRow | undefined;
  return row ?? null;
}

/** Una puja debe superar la puja actual (o el precio inicial) por al menos 10 créditos. */
export function placeBid(db: Database.Database, auctionId: number, bidderJid: string, amount: number): { ok: true } | { ok: false; reason: string } {
  const row = db.prepare('SELECT * FROM card_auctions WHERE id = ? AND status = \'active\'').get(auctionId) as { current_bid: number; start_price: number; seller_jid: string } | undefined;
  if (!row) return { ok: false, reason: 'no hay subasta activa' };
  if (row.seller_jid === bidderJid) return { ok: false, reason: 'el vendedor no puede pujar por su propia carta' };
  const min = Math.max(row.start_price, row.current_bid + MIN_BID_STEP);
  if (amount < min) return { ok: false, reason: `la puja mínima es ${min} créditos` };
  db.prepare('UPDATE card_auctions SET current_bid = ?, current_bidder = ? WHERE id = ?').run(amount, bidderJid, auctionId);
  return { ok: true };
}

export interface SettledAuction {
  auction: AuctionRow;
  winnerJid: string | null;
  amount: number;
}

/** Cierra las subastas vencidas del grupo. Devuelve las que se cerraron (para avisar en el chat). */
export function settleExpiredAuctions(db: Database.Database, groupId: string, nowMs = Date.now()): SettledAuction[] {
  const expired = db.prepare(
    `${AUCTION_SELECT} WHERE a.group_id = ? AND a.status = 'active' AND a.ends_at <= ?`,
  ).all(groupId, nowMs) as AuctionRow[];
  const out: SettledAuction[] = [];
  for (const a of expired) {
    db.prepare("UPDATE card_auctions SET status = 'closed' WHERE id = ?").run(a.id);
    db.prepare('UPDATE user_cards SET on_sale = 0 WHERE id = ?').run(a.card_id);
    if (a.current_bidder) {
      transferCard(db, a.card_id, a.current_bidder);
    }
    out.push({ auction: a, winnerJid: a.current_bidder, amount: a.current_bid });
  }
  return out;
}

/* ---------------- aldea AFK ---------------- */

export const VILLAGE_MAX_MINUTES_PER_DAY = 8 * 60;

export const VILLAGE_JOBS: Record<string, { label: string; emoji: string; creditsPerHour: number; xpPerHour: number }> = {
  mandado: { label: 'Mandado', emoji: '📦', creditsPerHour: 8, xpPerHour: 2 },
  pesca: { label: 'Pesca', emoji: '🎣', creditsPerHour: 12, xpPerHour: 3 },
  mina: { label: 'Mina', emoji: '⛏️', creditsPerHour: 15, xpPerHour: 4 },
  patrulla: { label: 'Patrulla', emoji: '🛡️', creditsPerHour: 10, xpPerHour: 5 },
  expedicion: { label: 'Expedición', emoji: '🗺️', creditsPerHour: 20, xpPerHour: 6 },
};

function todayStr(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface VillageRow {
  user_jid: string;
  card_id: number;
  job: string;
  started_at: number;
  minutes_today: number;
  day: string;
  name: string;
  rarity: Rarity;
  level: number;
}

export function assignVillageJob(db: Database.Database, userJid: string, cardId: number, job: string, nowMs = Date.now()): { ok: true } | { ok: false; reason: string } {
  if (!VILLAGE_JOBS[job]) return { ok: false, reason: `trabajo desconocido. Usa: ${Object.keys(VILLAGE_JOBS).join(', ')}` };
  const card = getUserCard(db, cardId);
  if (!card || card.user_jid !== userJid) return { ok: false, reason: 'esa carta no es tuya' };
  if (card.on_sale === 1) return { ok: false, reason: 'esa carta está en venta o en subasta' };
  const today = todayStr(nowMs);
  const existing = db.prepare('SELECT minutes_today, day FROM card_village WHERE user_jid = ? AND card_id = ?').get(userJid, cardId) as { minutes_today: number; day: string } | undefined;
  const usedToday = existing && existing.day === today ? existing.minutes_today : 0;
  if (usedToday >= VILLAGE_MAX_MINUTES_PER_DAY) return { ok: false, reason: 'esa carta ya trabajó sus 8 horas de hoy' };
  db.prepare(
    `INSERT INTO card_village (user_jid, card_id, job, started_at, minutes_today, day) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_jid, card_id) DO UPDATE SET job = excluded.job, started_at = excluded.started_at, minutes_today = ?, day = excluded.day`,
  ).run(userJid, cardId, job, nowMs, usedToday, today, usedToday);
  return { ok: true };
}

export function listVillage(db: Database.Database, userJid: string): VillageRow[] {
  return db.prepare(
    `SELECT v.user_jid, v.card_id, v.job, v.started_at, v.minutes_today, v.day, ch.name, ch.rarity, uc.level
     FROM card_village v JOIN user_cards uc ON uc.id = v.card_id JOIN characters ch ON ch.id = uc.character_id
     WHERE v.user_jid = ? ORDER BY v.started_at`,
  ).all(userJid) as VillageRow[];
}

/**
 * Cobra lo ganado por todas las cartas trabajando. Respeta el tope de 8 h/día
 * por carta. Devuelve créditos, XP por carta y fragmentos ganados.
 */
export function harvestVillage(db: Database.Database, userJid: string, nowMs = Date.now()): {
  credits: number;
  fragments: number;
  perCard: { name: string; job: string; minutes: number; credits: number; xp: number; leveledUp: number; done: boolean }[];
} {
  const today = todayStr(nowMs);
  const rows = listVillage(db, userJid);
  let credits = 0;
  let fragments = 0;
  const perCard: { name: string; job: string; minutes: number; credits: number; xp: number; leveledUp: number; done: boolean }[] = [];
  for (const r of rows) {
    const job = VILLAGE_JOBS[r.job];
    if (!job) continue;
    const usedToday = r.day === today ? r.minutes_today : 0;
    const remaining = Math.max(0, VILLAGE_MAX_MINUTES_PER_DAY - usedToday);
    const elapsedMin = Math.min(Math.floor((nowMs - r.started_at) / 60_000), remaining);
    if (elapsedMin <= 0) {
      perCard.push({ name: r.name, job: r.job, minutes: 0, credits: 0, xp: 0, leveledUp: 0, done: remaining <= 0 });
      continue;
    }
    const hours = elapsedMin / 60;
    const earned = Math.floor(hours * job.creditsPerHour);
    const xp = Math.floor(hours * job.xpPerHour);
    const { leveledUp } = addCardXp(db, r.card_id, xp);
    const frags = Math.floor(elapsedMin / 120); // 1 fragmento cada 2 h
    credits += earned;
    fragments += frags;
    const newUsed = usedToday + elapsedMin;
    const done = newUsed >= VILLAGE_MAX_MINUTES_PER_DAY;
    // La fila se conserva (con 480 min) para que el tope diario no se olvide;
    // /aldea la muestra como terminada y no deja reasignarla hoy.
    db.prepare('UPDATE card_village SET started_at = ?, minutes_today = ?, day = ? WHERE user_jid = ? AND card_id = ?').run(nowMs, newUsed, today, userJid, r.card_id);
    perCard.push({ name: r.name, job: r.job, minutes: elapsedMin, credits: earned, xp, leveledUp, done });
  }
  return { credits, fragments, perCard };
}

/* ---------------- fragmentos ---------------- */

export function getFragments(db: Database.Database, userJid: string): number {
  const row = db.prepare('SELECT fragments FROM card_fragments WHERE user_jid = ?').get(userJid) as { fragments: number } | undefined;
  return row?.fragments ?? 0;
}

export function addFragments(db: Database.Database, userJid: string, amount: number): number {
  const current = getFragments(db, userJid);
  const next = Math.max(0, current + amount);
  db.prepare(
    'INSERT INTO card_fragments (user_jid, fragments) VALUES (?, ?) ON CONFLICT(user_jid) DO UPDATE SET fragments = excluded.fragments',
  ).run(userJid, next);
  return next;
}

/* ---------------- intercambios (/cambio) ---------------- */

export const TRADE_DURATION_MS = 10 * 60 * 1000;

export interface TradeRow {
  code: string;
  group_id: string;
  from_jid: string;
  to_jid: string;
  from_card_id: number;
  to_card_id: number;
  credits: number;
  created_at: string;
  expires_at: number;
  status: string;
}

export function createTrade(
  db: Database.Database,
  groupId: string,
  fromJid: string,
  toJid: string,
  fromCardId: number,
  toCardId: number,
  credits: number,
  nowMs = Date.now(),
): string | null {
  const fromCard = getUserCard(db, fromCardId);
  const toCard = getUserCard(db, toCardId);
  if (!fromCard || !toCard) return null;
  if (fromCard.user_jid !== fromJid || toCard.user_jid !== toJid) return null;
  if (fromCard.favorite === 1 || toCard.favorite === 1) return null;
  if (fromCard.on_sale === 1 || toCard.on_sale === 1) return null;
  let code = shortCode();
  for (let i = 0; i < 5 && db.prepare('SELECT 1 AS x FROM card_trades WHERE code = ?').get(code); i++) code = shortCode();
  db.prepare(
    'INSERT INTO card_trades (code, group_id, from_jid, to_jid, from_card_id, to_card_id, credits, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(code, groupId, fromJid, toJid, fromCardId, toCardId, credits, nowIso(), nowMs + TRADE_DURATION_MS, 'pending');
  return code;
}

export function getTrade(db: Database.Database, code: string): TradeRow | null {
  const row = db.prepare('SELECT * FROM card_trades WHERE code = ?').get(code.toUpperCase()) as TradeRow | undefined;
  return row ?? null;
}

/** Acepta un intercambio pendiente (solo el destinatario). Intercambia las cartas y los créditos. */
export function acceptTrade(db: Database.Database, code: string, byJid: string, nowMs = Date.now()): { ok: true; trade: TradeRow } | { ok: false; reason: string } {
  const trade = getTrade(db, code);
  if (!trade) return { ok: false, reason: 'no existe ese código de cambio' };
  if (trade.status !== 'pending') return { ok: false, reason: 'ese cambio ya no está pendiente' };
  if (trade.expires_at <= nowMs) {
    db.prepare("UPDATE card_trades SET status = 'expired' WHERE code = ?").run(trade.code);
    return { ok: false, reason: 'ese cambio ya venció' };
  }
  if (trade.to_jid !== byJid) return { ok: false, reason: 'ese cambio no es para ti, wey' };
  const fromCard = getUserCard(db, trade.from_card_id);
  const toCard = getUserCard(db, trade.to_card_id);
  if (!fromCard || !toCard || fromCard.user_jid !== trade.from_jid || toCard.user_jid !== trade.to_jid) {
    db.prepare("UPDATE card_trades SET status = 'cancelled' WHERE code = ?").run(trade.code);
    return { ok: false, reason: 'una de las cartas ya no está disponible' };
  }
  transferCard(db, trade.from_card_id, trade.to_jid);
  transferCard(db, trade.to_card_id, trade.from_jid);
  db.prepare("UPDATE card_trades SET status = 'accepted' WHERE code = ?").run(trade.code);
  return { ok: true, trade };
}

/* ---------------- arena ---------------- */

export interface ArenaBattle {
  id: number;
  group_id: string;
  winner_jid: string;
  loser_jid: string;
  winner_power: number;
  loser_power: number;
  created_at: string;
}

export function recordBattle(db: Database.Database, groupId: string, winnerJid: string, loserJid: string, winnerPower: number, loserPower: number): void {
  db.prepare('INSERT INTO card_arena_battles (group_id, winner_jid, loser_jid, winner_power, loser_power, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    groupId, winnerJid, loserJid, winnerPower, loserPower, nowIso(),
  );
}

export function listArenaBattles(db: Database.Database, groupId: string, limit = 10): ArenaBattle[] {
  return db.prepare('SELECT * FROM card_arena_battles WHERE group_id = ? ORDER BY id DESC LIMIT ?').all(groupId, limit) as ArenaBattle[];
}

/** Ranking de poder del grupo (top por valor de sus 3 mejores cartas). */
export function arenaRanking(db: Database.Database, groupId: string, limit = 10): { user_jid: string; name: string | null; power: number; cards: number }[] {
  const users = db.prepare(
    `SELECT DISTINCT uc.user_jid, u.name FROM user_cards uc LEFT JOIN users u ON u.jid = uc.user_jid WHERE uc.group_id = ?`,
  ).all(groupId) as { user_jid: string; name: string | null }[];
  const rows = users
    .map((u) => ({
      user_jid: u.user_jid,
      name: u.name,
      power: userPower(db, u.user_jid, groupId),
      cards: countUserCards(db, u.user_jid, groupId),
    }))
    .filter((r) => r.power > 0)
    .sort((a, b) => b.power - a.power)
    .slice(0, limit);
  return rows;
}
