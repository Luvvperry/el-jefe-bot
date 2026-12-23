import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { RARITY_META, type CharacterDef, type Rarity } from '../data/characters';
import type { UserCardRow } from '../database/cards';
import imageCache from '../data/character-images.json';

const CARD_W = 480;
const CARD_H = 640;

/** Color del punto de rareza en la carta (los emojis no se dibujan en SVG/sharp). */
const RARITY_DOT: Record<Rarity, string> = {
  comun: '#9ca3af',
  rara: '#3b82f6',
  epica: '#a855f7',
  legendaria: '#f59e0b',
  mitica: '#ef4444',
};

/** Arte de la carta: ocupa casi toda la carta; los datos van en la base. */
const ART_X = 12;
const ART_Y = 56;
const ART_W = CARD_W - ART_X * 2;
const ART_H = 420;
const BAND_Y = ART_Y + ART_H + 8;

export type CharacterImageEntry = { url: string; source: string; title: string } | null;

const IMAGE_MAP: Record<string, CharacterImageEntry> = (
  imageCache as { images?: Record<string, CharacterImageEntry> }
).images ?? {};

/** URL del arte oficial del personaje, o null si no hay (usa fallback). */
export function getCharacterArtUrl(name: string): string | null {
  return IMAGE_MAP[name]?.url ?? null;
}

/** ¿El personaje tiene arte real en el cache de URLs? */
export function hasCharacterArt(name: string): boolean {
  return getCharacterArtUrl(name) !== null;
}

// ---------------------------------------------------------------------------
// Cache en disco del arte descargado (data/card-art-cache/, fuera de git).
// ---------------------------------------------------------------------------

let artCacheDirOverride: string | null = null;

/** Sube desde __dirname hasta encontrar package.json (raíz del repo). */
function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(start, '../../..');
}

/** Directorio del cache de arte. Se puede sobreescribir (tests). */
export function getArtCacheDir(): string {
  if (process.env.EL_JEFE_CARD_ART_DIR) return process.env.EL_JEFE_CARD_ART_DIR;
  if (artCacheDirOverride) return artCacheDirOverride;
  return path.join(findRepoRoot(__dirname), 'data', 'card-art-cache');
}

/** Solo para tests: apunta el cache de arte a un directorio temporal. */
export function setArtCacheDir(dir: string | null): void {
  artCacheDirOverride = dir;
}

/** Ruta del archivo de cache en disco para una URL de arte (exportado para tests). */
export function getArtCachePath(url: string): string {
  return artCachePath(url);
}

function artCachePath(url: string): string {
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
  const ext = url.split('?')[0].match(/\.(png|jpe?g|webp|gif)$/i)?.[1]?.toLowerCase() ?? 'jpg';
  return path.join(getArtCacheDir(), `${hash}.${ext === 'jpeg' ? 'jpg' : ext}`);
}

const MAX_ART_BYTES = 5 * 1024 * 1024;

/**
 * Descarga el arte de una URL con cache en disco. Devuelve el buffer o null
 * si falla (nunca lanza: una carta sin arte usa el fallback visual).
 */
export async function fetchCharacterArt(url: string): Promise<Buffer | null> {
  const file = artCachePath(url);
  try {
    const cached = await fs.promises.readFile(file);
    if (cached.length > 0) return cached;
  } catch { /* no está en cache: descargar */ }
  if (process.env.EL_JEFE_CARD_ART_OFFLINE === '1') return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'EL-JEFE-bot/1.0' } });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_ART_BYTES) return null;
    try {
      await fs.promises.mkdir(getArtCacheDir(), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, file);
    } catch { /* cache opcional: la carta se renderiza igual */ }
    return buf;
  } catch {
    return null;
  }
}

/** Arte del personaje (descarga con cache) o null si no hay URL o falla. */
export async function getCharacterArt(name: string): Promise<Buffer | null> {
  const url = getCharacterArtUrl(name);
  if (!url) return null;
  return fetchCharacterArt(url);
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Recorta un texto para que quepa en la carta. */
function fit(s: string, max = 22): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Recorta el arte a un rectángulo con esquinas redondeadas. */
async function roundedArt(art: Buffer, w: number, h: number, radius: number): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${radius}" fill="#ffffff"/></svg>`,
  );
  return sharp(art)
    .resize(w, h, { fit: 'cover', position: 'attention' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

interface CardOpts {
  level?: number;
  stars?: number;
  value?: number;
  owner?: string;
  /**
   * Arte a usar: buffer para forzar una imagen concreta (tests), null para
   * forzar el fallback, undefined para resolverlo desde el cache de URLs.
   */
  art?: Buffer | null;
}

/** Franja inferior con nombre/serie/estrellas/valor + marco por rareza. */
function cardChromeSvg(ch: CharacterDef, opts: { level?: number; stars?: number; value?: number; owner?: string }, withArt: boolean): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const level = opts.level ?? 1;
  const stars = opts.stars ?? meta.stars;
  const value = opts.value ?? ch.baseValue;
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars));
  const bandH = CARD_H - BAND_Y;
  const nameY = BAND_Y + 42;
  const seriesY = BAND_Y + 76;
  const starsY = BAND_Y + 108;
  const valueY = BAND_Y + 142;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="band" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.55"/><stop offset="100%" stop-color="#000000" stop-opacity="0.75"/>
    </linearGradient>
  </defs>
  <rect width="${CARD_W}" height="${CARD_H}" rx="28" fill="url(#bg)"/>
  ${withArt ? `<rect x="0" y="${BAND_Y}" width="${CARD_W}" height="${bandH}" fill="url(#band)"/>` : ''}
  <rect x="10" y="10" width="${CARD_W - 20}" height="${CARD_H - 20}" rx="20" fill="none" stroke="#ffffff" stroke-opacity="0.4" stroke-width="3"/>
  <circle cx="36" cy="34" r="11" fill="${RARITY_DOT[ch.rarity as Rarity]}" stroke="#ffffff" stroke-opacity="0.6" stroke-width="2"/>
  <text x="54" y="44" font-family="sans-serif" font-size="28" font-weight="bold" fill="#ffffff">${esc(meta.label.toUpperCase())}</text>
  <text x="${CARD_W - 24}" y="44" text-anchor="end" font-family="sans-serif" font-size="26" font-weight="bold" fill="#ffd700">Nv ${level}</text>
  ${withArt ? '' : `<circle cx="${CARD_W / 2}" cy="250" r="120" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${CARD_W / 2}" y="300" text-anchor="middle" font-family="sans-serif" font-size="150" font-weight="bold" fill="#ffffff">${esc(ch.name.trim().charAt(0).toUpperCase() || '?')}</text>
  <text x="${CARD_W / 2}" y="430" text-anchor="middle" font-family="sans-serif" font-size="40" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 20))}</text>
  <text x="${CARD_W / 2}" y="472" text-anchor="middle" font-family="sans-serif" font-size="26" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 26))}</text>
  <text x="${CARD_W / 2}" y="522" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#ffd700">${starRow}</text>
  <text x="${CARD_W / 2}" y="578" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="bold" fill="#ffffff">${value.toLocaleString('es-MX')} créditos</text>
  ${opts.owner ? `<text x="${CARD_W / 2}" y="616" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#ffffff" fill-opacity="0.7">${esc(fit(opts.owner, 30))}</text>` : ''}`}
  ${withArt ? `<text x="${CARD_W / 2}" y="${nameY}" text-anchor="middle" font-family="sans-serif" font-size="38" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 20))}</text>
  <text x="${CARD_W / 2}" y="${seriesY}" text-anchor="middle" font-family="sans-serif" font-size="24" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 26))}</text>
  <text x="${CARD_W / 2}" y="${starsY}" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#ffd700">${starRow}</text>
  <text x="${CARD_W / 2}" y="${valueY}" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="bold" fill="#ffffff">${value.toLocaleString('es-MX')} créditos</text>` : ''}
</svg>`;
  return Buffer.from(svg);
}

/**
 * Imagen de una sola carta (480x640 PNG) con el arte oficial del personaje.
 * Si no hay arte (sin URL o descarga fallida), usa un fallback visual con
 * gradiente por rareza — nunca una carta vacía y nunca lanza por falta de arte.
 */
export async function renderCard(ch: CharacterDef, opts: CardOpts = {}): Promise<Buffer> {
  const art = opts.art !== undefined ? opts.art : await getCharacterArt(ch.name);
  if (art) {
    try {
      const artPng = await roundedArt(art, ART_W, ART_H, 18);
      return sharp(cardChromeSvg(ch, opts, true))
        .composite([{ input: artPng, top: ART_Y, left: ART_X }])
        .png()
        .toBuffer();
    } catch { /* cae al fallback */ }
  }
  return sharp(cardChromeSvg(ch, opts, false)).png().toBuffer();
}

/** Imagen de una carta que ya tiene dueño (con su nivel y valor actual). */
export async function renderUserCard(card: UserCardRow, ownerName?: string, opts: CardOpts = {}): Promise<Buffer> {
  const ch: CharacterDef = { id: card.character_id, name: card.name, series: card.series, rarity: card.rarity, baseValue: card.base_value };
  const value = Math.round(card.base_value * (1 + 0.15 * (card.level - 1)));
  return renderCard(ch, { level: card.level, stars: card.stars, value, owner: ownerName, ...opts });
}

const MINI_W = 240;
const MINI_H = 320;
const MINI_ART_X = 6;
const MINI_ART_Y = 40;
const MINI_ART_W = MINI_W - MINI_ART_X * 2;
const MINI_ART_H = 168;
const MINI_BAND_Y = MINI_ART_Y + MINI_ART_H + 4;

/** Mini carta para la cuadrícula de la colección. */
async function renderMiniCard(ch: CharacterDef, level: number, stars: number, value: number, art?: Buffer | null): Promise<Buffer> {
  const meta = RARITY_META[ch.rarity as Rarity];
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MINI_W}" height="${MINI_H}">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
  </linearGradient>
  <linearGradient id="band" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#000000" stop-opacity="0.5"/><stop offset="100%" stop-color="#000000" stop-opacity="0.7"/>
  </linearGradient></defs>
  <rect width="${MINI_W}" height="${MINI_H}" rx="16" fill="url(#bg)"/>
  ${art ? `<rect x="0" y="${MINI_BAND_Y}" width="${MINI_W}" height="${MINI_H - MINI_BAND_Y}" fill="url(#band)"/>` : ''}
  <rect x="5" y="5" width="${MINI_W - 10}" height="${MINI_H - 10}" rx="12" fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="2"/>
  <circle cx="19" cy="24" r="6" fill="${RARITY_DOT[ch.rarity as Rarity]}" stroke="#ffffff" stroke-opacity="0.6" stroke-width="1"/>
  <text x="30" y="30" font-family="sans-serif" font-size="15" font-weight="bold" fill="#ffffff">${esc(meta.label)}</text>
  <text x="${MINI_W - 12}" y="30" text-anchor="end" font-family="sans-serif" font-size="14" font-weight="bold" fill="#ffd700">Nv ${level}</text>
  ${art ? '' : `<circle cx="${MINI_W / 2}" cy="120" r="52" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${MINI_W / 2}" y="144" text-anchor="middle" font-family="sans-serif" font-size="64" font-weight="bold" fill="#ffffff">${esc(ch.name.trim().charAt(0).toUpperCase() || '?')}</text>`}
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 28}" text-anchor="middle" font-family="sans-serif" font-size="19" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 18))}</text>
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 52}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 22))}</text>
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 80}" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#ffd700">${starRow}</text>
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 104}" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="bold" fill="#ffffff">${value.toLocaleString('es-MX')} créditos</text>
</svg>`;
  const base = sharp(Buffer.from(svg));
  if (art) {
    try {
      const artPng = await roundedArt(art, MINI_ART_W, MINI_ART_H, 10);
      return base.composite([{ input: artPng, top: MINI_ART_Y, left: MINI_ART_X }]).png().toBuffer();
    } catch { /* cae al fallback */ }
  }
  return base.png().toBuffer();
}

/**
 * Cuadrícula 3x3 con las cartas de una página de la colección.
 * Devuelve null si la lista está vacía.
 */
export async function renderCollectionGrid(cards: UserCardRow[], opts: { artByName?: Map<string, Buffer | null> } = {}): Promise<Buffer | null> {
  if (cards.length === 0) return null;
  const cols = 3;
  const rows = Math.ceil(cards.length / cols);
  const gap = 10;
  const width = cols * MINI_W + (cols + 1) * gap;
  const height = rows * MINI_H + (rows + 1) * gap;
  const minis: { input: Buffer; top: number; left: number }[] = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const ch: CharacterDef = { id: c.character_id, name: c.name, series: c.series, rarity: c.rarity, baseValue: c.base_value };
    const value = Math.round(c.base_value * (1 + 0.15 * (c.level - 1)));
    const art = opts.artByName?.has(c.name) ? opts.artByName.get(c.name)! : await getCharacterArt(c.name);
    const png = await renderMiniCard(ch, c.level, c.stars, value, art ?? null);
    const col = i % cols;
    const row = Math.floor(i / cols);
    minis.push({ input: png, top: gap + row * (MINI_H + gap), left: gap + col * (MINI_W + gap) });
  }
  return sharp({ create: { width, height, channels: 3, background: '#111318' } })
    .composite(minis)
    .png()
    .toBuffer();
}
