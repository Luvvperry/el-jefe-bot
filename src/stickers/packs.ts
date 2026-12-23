import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { createStickerPack, listStickerPacks, getStickerPack, addStickerToPack, getPackItems } from '../database';

export interface PackInfo {
  id: number;
  name: string;
  ownerJid: string;
  category: string | null;
  items: number;
}

/** Directorio donde se guardan los stickers de los packs. */
export function packsDir(dataDir: string): string {
  const dir = path.join(dataDir, 'packs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function createPack(db: Database.Database, name: string, ownerJid: string, groupId: string | null, category = 'general'): number {
  return createStickerPack(db, name, ownerJid, groupId, category);
}

export function listPacks(db: Database.Database, ownerJid?: string): PackInfo[] {
  return listStickerPacks(db, ownerJid).map((p) => ({
    id: p.id,
    name: p.name,
    ownerJid: p.owner_jid,
    category: p.category,
    items: p.items,
  }));
}

/** Guarda un sticker (buffer WebP) dentro de un pack. Devuelve la ruta guardada. */
export function saveStickerToPack(
  db: Database.Database,
  dataDir: string,
  packId: number,
  sticker: Buffer,
): string {
  const pack = getStickerPack(db, packId);
  if (!pack) throw new Error('Ese pack no existe, wey.');
  const dir = path.join(packsDir(dataDir), String(packId));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`);
  fs.writeFileSync(file, sticker);
  addStickerToPack(db, packId, file);
  return file;
}

export function getPackFiles(db: Database.Database, packId: number): string[] {
  return getPackItems(db, packId);
}
