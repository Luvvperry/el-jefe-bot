import type Database from 'better-sqlite3';
import { CARD_MAX_LEVEL, CARD_MAX_STARS, MAX_AWAKENINGS, cardStars } from '../data/characters';
import type { UserCardRow } from './cards';

/* Tablas nuevas (Lote 8): toggles de comandos por grupo. */

export const LOTE8_SCHEMA = `
CREATE TABLE IF NOT EXISTS group_command_toggles (
  group_id TEXT NOT NULL,
  command TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, command)
);
`;

export function ensureLote8Schema(db: Database.Database): void {
  db.exec(LOTE8_SCHEMA);
  // Migración: bases existentes no tienen la columna de despertares.
  const cols = db.prepare('PRAGMA table_info(user_cards)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'awakened')) {
    db.exec('ALTER TABLE user_cards ADD COLUMN awakened INTEGER NOT NULL DEFAULT 0');
  }
}

/* ---------------- toggles de comandos por grupo (panel) ---------------- */

/** Comandos que el panel NUNCA puede apagar: si se apaga /activar el grupo queda trabado. */
export const PROTECTED_COMMANDS = new Set(['activar', 'desactivar']);

export function isCommandDisabled(db: Database.Database, groupId: string, command: string): boolean {
  const row = db.prepare('SELECT disabled FROM group_command_toggles WHERE group_id = ? AND command = ?').get(groupId, command.toLowerCase()) as
    | { disabled: number }
    | undefined;
  return Boolean(row?.disabled);
}

/** Apaga o enciende un comando en un grupo. Devuelve false si el comando está protegido. */
export function setCommandDisabled(db: Database.Database, groupId: string, command: string, disabled: boolean): boolean {
  const name = command.toLowerCase();
  if (PROTECTED_COMMANDS.has(name)) return false;
  if (!disabled) {
    db.prepare('DELETE FROM group_command_toggles WHERE group_id = ? AND command = ?').run(groupId, name);
    return true;
  }
  db.prepare(
    `INSERT INTO group_command_toggles (group_id, command, disabled, updated_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(group_id, command) DO UPDATE SET disabled = 1, updated_at = excluded.updated_at`,
  ).run(groupId, name, new Date().toISOString());
  return true;
}

export function listDisabledCommands(db: Database.Database, groupId: string): string[] {
  return (
    db.prepare('SELECT command FROM group_command_toggles WHERE group_id = ? AND disabled = 1 ORDER BY command').all(groupId) as {
      command: string;
    }[]
  ).map((r) => r.command);
}

/** Miembros registrados del grupo (tabla group_members del Lote 6). */
export function groupMemberCount(db: Database.Database, groupId: string): number {
  try {
    return (db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?').get(groupId) as { c: number }).c;
  } catch {
    return 0;
  }
}

/* ---------------- limpieza de datos de prueba (Lote 4, 2026-12-23) ---------------- */

/**
 * Borra los registros de prueba que el Lote 4 dejó en el banco de producción:
 * el código de premio no resgatado CHAKA-FS3U5N, el progreso de la torre y la
 * fila de usuario del usuario ficticio "521@test" (grupo ficticio 120363@test).
 * Solo toca esos identificadores exactos: nunca borra datos de usuarios reales.
 */
export function cleanTestData(db: Database.Database): { arcadeCodes: number; torreRows: number; users: number } {
  const arcadeCodes = db.prepare("DELETE FROM arcade_codes WHERE code = 'CHAKA-FS3U5N'").run().changes;
  const torreRows = db.prepare("DELETE FROM torre_progress WHERE user_jid = '521@test'").run().changes;
  const users = db.prepare("DELETE FROM users WHERE jid = '521@test'").run().changes;
  return { arcadeCodes, torreRows, users };
}

/* ---------------- despertar de cartas (/despertar) ---------------- */

/** Costo de un despertar: sube con cada despertar ya hecho (1º, 2º, 3º). */
export function awakenCardCost(card: Pick<UserCardRow, 'awakened'>): { credits: number; fragments: number } {
  const n = (card.awakened ?? 0) + 1;
  return { credits: 500 * n, fragments: 15 * n };
}

/** Estrellas efectivas de una carta (las de nivel + los despertares), tope 8. */
export function awakenedStars(card: Pick<UserCardRow, 'rarity' | 'level' | 'awakened'>): number {
  return Math.min(CARD_MAX_STARS, cardStars(card.rarity, card.level) + (card.awakened ?? 0));
}

export type AwakenResult =
  | { ok: true; card: UserCardRow }
  | { ok: false; reason: 'not_found' | 'not_max_level' | 'max_awakened' };

/**
 * Despierta una carta: +1 estrella. Solo si llegó al tope de nivel
 * (Nv 50) y todavía no llegó a los 3 despertares. No resetea el nivel.
 */
export function awakenCard(db: Database.Database, cardId: number): AwakenResult {
  const card = db.prepare(
    `SELECT uc.*, ch.name, ch.series, ch.rarity, ch.base_value FROM user_cards uc
     JOIN characters ch ON ch.id = uc.character_id WHERE uc.id = ?`,
  ).get(cardId) as UserCardRow | undefined;
  if (!card) return { ok: false, reason: 'not_found' };
  if (card.level < CARD_MAX_LEVEL) return { ok: false, reason: 'not_max_level' };
  if ((card.awakened ?? 0) >= MAX_AWAKENINGS) return { ok: false, reason: 'max_awakened' };
  const awakened = (card.awakened ?? 0) + 1;
  const stars = Math.min(CARD_MAX_STARS, (card.stars ?? 0) + 1);
  db.prepare('UPDATE user_cards SET awakened = ?, stars = ? WHERE id = ?').run(awakened, stars, cardId);
  const updated = db.prepare(
    `SELECT uc.*, ch.name, ch.series, ch.rarity, ch.base_value FROM user_cards uc
     JOIN characters ch ON ch.id = uc.character_id WHERE uc.id = ?`,
  ).get(cardId) as UserCardRow;
  return { ok: true, card: updated };
}
