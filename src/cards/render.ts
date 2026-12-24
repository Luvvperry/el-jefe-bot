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

/** Arte de la carta: es la protagonista — ocupa casi toda la carta; los datos van en una franja inferior enxuta. */
const ART_X = 8;
const ART_Y = 8;
const ART_W = CARD_W - ART_X * 2;
const ART_H = 460;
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

/** Franja inferior enxuta: nombre, serie, estrellas + valor (y dueño si lo hay). */
function cardBaseSvg(ch: CharacterDef, opts: { level?: number; stars?: number; value?: number; owner?: string }, withArt: boolean): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const stars = opts.stars ?? meta.stars;
  const value = opts.value ?? ch.baseValue;
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars));
  const bandH = CARD_H - BAND_Y;
  const nameY = BAND_Y + 40;
  const seriesY = BAND_Y + 76;
  const starsValueY = BAND_Y + 112;
  const ownerY = BAND_Y + 142;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="${CARD_W}" height="${CARD_H}" rx="28" fill="url(#bg)"/>
  <rect x="0" y="${BAND_Y}" width="${CARD_W}" height="${bandH}" fill="#000000" fill-opacity="0.22"/>
  ${withArt ? '' : `<circle cx="${CARD_W / 2}" cy="238" r="118" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${CARD_W / 2}" y="288" text-anchor="middle" font-family="sans-serif" font-size="150" font-weight="bold" fill="#ffffff">${esc(ch.name.trim().charAt(0).toUpperCase() || '?')}</text>`}
  <text x="${CARD_W / 2}" y="${nameY}" text-anchor="middle" font-family="sans-serif" font-size="36" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 20))}</text>
  <text x="${CARD_W / 2}" y="${seriesY}" text-anchor="middle" font-family="sans-serif" font-size="23" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 26))}</text>
  <text x="${CARD_W / 2}" y="${starsValueY}" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="bold" fill="#ffffff"><tspan fill="#ffd700">${starRow}</tspan><tspan dx="10">${value.toLocaleString('es-ES')} créditos</tspan></text>
  ${opts.owner ? `<text x="${CARD_W / 2}" y="${ownerY}" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#ffffff" fill-opacity="0.7">${esc(fit(opts.owner, 30))}</text>` : ''}
</svg>`;
  return Buffer.from(svg);
}

/** Barra superior sobre el arte: degradado + píldora de rareza y nivel. */
function cardOverlaySvg(ch: CharacterDef, opts: { level?: number }): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const level = opts.level ?? 1;
  const label = meta.label.toUpperCase();
  const pillW = Math.round(68 + label.length * 12.5);
  const levelText = `Nv ${level}`;
  const levelW = Math.round(30 + levelText.length * 12);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.55"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="${ART_X}" y="${ART_Y}" width="${ART_W}" height="76" rx="20" fill="url(#topfade)"/>
  <rect x="3" y="3" width="${CARD_W - 6}" height="${CARD_H - 6}" rx="25" fill="none" stroke="${RARITY_DOT[ch.rarity as Rarity]}" stroke-opacity="0.95" stroke-width="5"/>
  <rect x="10" y="10" width="${CARD_W - 20}" height="${CARD_H - 20}" rx="20" fill="none" stroke="#ffffff" stroke-opacity="0.25" stroke-width="2"/>
  <rect x="18" y="18" width="${pillW}" height="36" rx="18" fill="#000000" fill-opacity="0.45"/>
  <circle cx="38" cy="36" r="9" fill="${RARITY_DOT[ch.rarity as Rarity]}" stroke="#ffffff" stroke-opacity="0.7" stroke-width="2"/>
  <text x="54" y="45" font-family="sans-serif" font-size="21" font-weight="bold" fill="#ffffff">${esc(label)}</text>
  <rect x="${CARD_W - 18 - levelW}" y="18" width="${levelW}" height="36" rx="18" fill="#000000" fill-opacity="0.45"/>
  <text x="${CARD_W - 18 - levelW / 2}" y="45" text-anchor="middle" font-family="sans-serif" font-size="21" font-weight="bold" fill="#ffd700">${esc(levelText)}</text>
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
      const artPng = await roundedArt(art, ART_W, ART_H, 20);
      return sharp(cardBaseSvg(ch, opts, true))
        .composite([
          { input: artPng, top: ART_Y, left: ART_X },
          { input: cardOverlaySvg(ch, opts) },
        ])
        .removeAlpha()
        .png()
        .toBuffer();
    } catch { /* cae al fallback */ }
  }
  return sharp(cardBaseSvg(ch, opts, false))
    .composite([{ input: cardOverlaySvg(ch, opts) }])
    .removeAlpha()
    .png()
    .toBuffer();
}

/** Imagen de una carta que ya tiene dueño (con su nivel y valor actual). */
export async function renderUserCard(card: UserCardRow, ownerName?: string, opts: CardOpts = {}): Promise<Buffer> {
  const ch: CharacterDef = { id: card.character_id, name: card.name, series: card.series, rarity: card.rarity, baseValue: card.base_value };
  const value = Math.round(card.base_value * (1 + 0.15 * (card.level - 1)));
  return renderCard(ch, { level: card.level, stars: card.stars, value, owner: ownerName, ...opts });
}

const MINI_W = 240;
const MINI_H = 320;
const MINI_ART_X = 4;
const MINI_ART_Y = 4;
const MINI_ART_W = MINI_W - MINI_ART_X * 2;
const MINI_ART_H = 196;
const MINI_BAND_Y = MINI_ART_Y + MINI_ART_H + 4;

/** Mini carta para la cuadrícula de la colección. */
async function renderMiniCard(ch: CharacterDef, level: number, stars: number, value: number, art?: Buffer | null): Promise<Buffer> {
  const meta = RARITY_META[ch.rarity as Rarity];
  const frame = RARITY_DOT[ch.rarity as Rarity];
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars));
  const label = meta.label.toUpperCase();
  const pillW = Math.round(38 + label.length * 7.5);
  const levelText = `Nv ${level}`;
  const levelW = Math.round(18 + levelText.length * 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MINI_W}" height="${MINI_H}">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
  </linearGradient></defs>
  <rect width="${MINI_W}" height="${MINI_H}" rx="16" fill="url(#bg)"/>
  <rect x="0" y="${MINI_BAND_Y}" width="${MINI_W}" height="${MINI_H - MINI_BAND_Y}" fill="#000000" fill-opacity="0.22"/>
  ${art ? '' : `<circle cx="${MINI_W / 2}" cy="104" r="50" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${MINI_W / 2}" y="126" text-anchor="middle" font-family="sans-serif" font-size="62" font-weight="bold" fill="#ffffff">${esc(ch.name.trim().charAt(0).toUpperCase() || '?')}</text>`}
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 28}" text-anchor="middle" font-family="sans-serif" font-size="19" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 18))}</text>
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 52}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 22))}</text>
  <text x="${MINI_W / 2}" y="${MINI_BAND_Y + 78}" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="bold" fill="#ffffff"><tspan fill="#ffd700">${starRow}</tspan><tspan dx="6">${value.toLocaleString('es-ES')}</tspan></text>
</svg>`;
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${MINI_W}" height="${MINI_H}">
  <defs><linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#000000" stop-opacity="0.55"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/>
  </linearGradient></defs>
  <rect x="${MINI_ART_X}" y="${MINI_ART_Y}" width="${MINI_ART_W}" height="40" rx="10" fill="url(#topfade)"/>
  <rect x="2" y="2" width="${MINI_W - 4}" height="${MINI_H - 4}" rx="14" fill="none" stroke="${frame}" stroke-opacity="0.95" stroke-width="3"/>
  <rect x="6" y="6" width="${MINI_W - 12}" height="${MINI_H - 12}" rx="11" fill="none" stroke="#ffffff" stroke-opacity="0.25" stroke-width="1.5"/>
  <rect x="10" y="10" width="${pillW}" height="22" rx="11" fill="#000000" fill-opacity="0.45"/>
  <circle cx="20" cy="21" r="4.5" fill="${frame}" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1"/>
  <text x="28" y="26" font-family="sans-serif" font-size="12" font-weight="bold" fill="#ffffff">${esc(label)}</text>
  <rect x="${MINI_W - 10 - levelW}" y="10" width="${levelW}" height="22" rx="11" fill="#000000" fill-opacity="0.45"/>
  <text x="${MINI_W - 10 - levelW / 2}" y="26" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="bold" fill="#ffd700">${esc(levelText)}</text>
</svg>`;
  const base = sharp(Buffer.from(svg));
  const layers: { input: Buffer; top?: number; left?: number }[] = [{ input: Buffer.from(overlay) }];
  if (art) {
    try {
      const artPng = await roundedArt(art, MINI_ART_W, MINI_ART_H, 10);
      layers.unshift({ input: artPng, top: MINI_ART_Y, left: MINI_ART_X });
    } catch { /* cae al fallback */ }
  }
  return base.composite(layers).removeAlpha().png().toBuffer();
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
    .removeAlpha()
    .png()
    .toBuffer();
}
