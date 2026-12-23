import type Database from 'better-sqlite3';

/**
 * LOTE 7 — Stickers/downloads/tools restantes.
 *
 * Tabelas:
 * - sticker_signatures: firma do usuário para stickers (/wm) — até 2 linhas
 *   de texto por usuário; /sticker e /stickeranimado aplicam a firma
 *   quando definida.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sticker_signatures (
  jid TEXT PRIMARY KEY,
  line1 TEXT NOT NULL,
  line2 TEXT,
  updated_at TEXT NOT NULL
);
`;

export function ensureLote7Schema(db: Database.Database): void {
  db.exec(SCHEMA);
}

export interface StickerSignature {
  line1: string;
  line2: string | null;
}

export function getStickerSignature(db: Database.Database, jid: string): StickerSignature | null {
  const row = db
    .prepare('SELECT line1, line2 FROM sticker_signatures WHERE jid = ?')
    .get(jid) as { line1: string; line2: string | null } | undefined;
  return row ?? null;
}

export function setStickerSignature(
  db: Database.Database,
  jid: string,
  line1: string,
  line2: string | null,
): void {
  db.prepare(
    `INSERT INTO sticker_signatures (jid, line1, line2, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(jid) DO UPDATE SET line1 = excluded.line1, line2 = excluded.line2, updated_at = excluded.updated_at`,
  ).run(jid, line1, line2, new Date().toISOString());
}

export function clearStickerSignature(db: Database.Database, jid: string): boolean {
  const info = db.prepare('DELETE FROM sticker_signatures WHERE jid = ?').run(jid);
  return info.changes > 0;
}
