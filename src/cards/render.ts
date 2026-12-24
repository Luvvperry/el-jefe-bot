import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { RARITY_META, type CharacterDef, type Rarity } from '../data/characters';
import type { UserCardRow } from '../database/cards';
import imageCache from '../data/character-images.json';

/** Dimensiones de la carta (igual que antes: 480x640). */
export const CARD_WIDTH = 480;
export const CARD_HEIGHT = 640;
export const MINI_CARD_WIDTH = 240;
export const MINI_CARD_HEIGHT = 320;

/** Color del marco de rareza (los emojis no se dibujan en SVG/sharp). */
const RARITY_DOT: Record<Rarity, string> = {
  comun: '#9ca3af',
  rara: '#3b82f6',
  epica: '#a855f7',
  legendaria: '#f59e0b',
  mitica: '#ef4444',
};

// ---------------------------------------------------------------------------
// Atributos de combate (estilo carta TCG / Pokémon): ATK, DEF y PODER.
// Deterministas por personaje (hash de id+nombre): la misma carta siempre
// muestra los mismos números, y los rangos crecen con la rareza para que
// una legendaria siempre pegue más fuerte que una común.
// ---------------------------------------------------------------------------

export interface CardStats {
  atk: number;
  def: number;
  /** Poder total = ATK + DEF (el número grande de la carta). */
  poder: number;
}

const STAT_RANGES: Record<Rarity, { atk: [number, number]; def: [number, number] }> = {
  comun: { atk: [90, 320], def: [90, 320] },
  rara: { atk: [260, 560], def: [260, 560] },
  epica: { atk: [520, 920], def: [500, 900] },
  legendaria: { atk: [880, 1420], def: [820, 1350] },
  mitica: { atk: [1350, 2000], def: [1250, 1900] },
};

export function cardStats(ch: CharacterDef): CardStats {
  const h = crypto.createHash('sha1').update(`${ch.id}|${ch.name}`).digest();
  const range = STAT_RANGES[ch.rarity as Rarity] ?? STAT_RANGES.comun;
  const pick = (off: number, [lo, hi]: [number, number]): number =>
    lo + (h.readUInt16BE(off) % (hi - lo + 1));
  const atk = pick(0, range.atk);
  const def = pick(2, range.def);
  return { atk, def, poder: atk + def };
}

/**
 * Estilo TCG (carta rara coleccionable, tipo Pokémon): el arte a color va
 * a sangre (ocupa TODA la carta, de borde a borde), con un marco grueso
 * del color de la rareza, el nombre arriba sobre el arte y abajo una
 * franja de atributos con ATK / DEF / PODER en números grandes, más las
 * estrellas y el valor. En el /rw el bot manda el arte crudo con la
 * leyenda en el texto (como el FMA); esta imagen es la vista de carta
 * con dueño (/c, /carta, /coleccion, mercado...).
 *
 * El arte NUNCA se desatura: si la imagen de origen es un panel de manga
 * en blanco y negro, el problema está en el arte (ver
 * scripts/audit-art-color.mjs), no en este render — aquí el arte se
 * compone tal cual, a todo color.
 */
interface CardLayout {
  w: number;
  h: number;
  /** Grosor del marco exterior de rareza. */
  frameW: number;
  /** Radio de las esquinas del arte. */
  artRadius: number;
  pillY: number;
  pillH: number;
  pillFont: number;
  /** Ancho base de la píldora de rareza y por carácter (fórmula vieja). */
  pillBase: number;
  pillPerChar: number;
  levelBase: number;
  levelPerChar: number;
  nameY: number;
  nameFont: number;
  seriesY: number;
  seriesFont: number;
  topScrimH: number;
  bottomScrimY: number;
  /** Franja de atributos ATK / DEF / PODER. */
  statsY: number;
  statsH: number;
  statsLabelFont: number;
  statsNumFont: number;
  statsLabelY: number;
  statsNumY: number;
  starsY: number;
  starsFont: number;
  valueY: number;
  valueFont: number;
  ownerY: number;
  ownerFont: number;
  strokeW: number;
  /** Posición de la letra del fallback (sin arte). */
  fallbackCy: number;
  fallbackFont: number;
}

const FULL_LAYOUT: CardLayout = {
  w: 480, h: 640, frameW: 10, artRadius: 28,
  pillY: 16, pillH: 36, pillFont: 21, pillBase: 68, pillPerChar: 12.5,
  levelBase: 30, levelPerChar: 12,
  nameY: 108, nameFont: 36, seriesY: 142, seriesFont: 22,
  topScrimH: 170, bottomScrimY: 430,
  statsY: 468, statsH: 80, statsLabelFont: 16, statsNumFont: 32,
  statsLabelY: 492, statsNumY: 530,
  starsY: 580, starsFont: 28, valueY: 614, valueFont: 24,
  ownerY: 636, ownerFont: 13, strokeW: 5,
  fallbackCy: 250, fallbackFont: 150,
};

const MINI_LAYOUT: CardLayout = {
  w: 240, h: 320, frameW: 5, artRadius: 16,
  pillY: 8, pillH: 22, pillFont: 12, pillBase: 38, pillPerChar: 7.5,
  levelBase: 18, levelPerChar: 7,
  nameY: 56, nameFont: 19, seriesY: 78, seriesFont: 13,
  topScrimH: 88, bottomScrimY: 215,
  statsY: 234, statsH: 40, statsLabelFont: 8, statsNumFont: 16,
  statsLabelY: 246, statsNumY: 265,
  starsY: 292, starsFont: 15, valueY: 312, valueFont: 14,
  ownerY: 318, ownerFont: 8, strokeW: 2.5,
  fallbackCy: 150, fallbackFont: 64,
};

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

/** Referer que acepta FMA (anti-hotlink): la wiki de origen del arte. Exportado para tests. */
export function getArtReferer(name: string): string | undefined {
  const source = IMAGE_MAP[name]?.source;
  const m = source?.match(/^fandom:([a-z0-9-]+)$/i);
  if (m) return `https://${m[1]}.fandom.com/`;
  return undefined;
}

/** Referer que acepta Fandom (anti-hotlink): la wiki de origen del arte. */
function artReferer(name: string): string | undefined {
  return getArtReferer(name);
}

/**
 * Descarga el arte de una URL con cache en disco. Devuelve el buffer o null
 * si falla (nunca lanza: una carta sin arte usa el fallback visual).
 *
 * Fandom (static.wikia.nocookie.net, origen de casi todo el arte) bloquea
 * con 403 si no viene Referer de su wiki: por eso se manda el Referer de
 * la wiki de origen + un User-Agent de navegador.
 */
export async function fetchCharacterArt(url: string, referer?: string): Promise<Buffer | null> {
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
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
      };
      if (referer) headers.Referer = referer;
      res = await fetch(url, { signal: ctrl.signal, headers });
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
  return fetchCharacterArt(url, artReferer(name));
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

/**
 * Capa de la carta sobre el arte: sombras superior/inferior para que el
 * texto se lea, marco grueso de rareza + filete interior, píldoras de
 * rareza y nivel, nombre/serie arriba y abajo la franja de atributos
 * ATK / DEF / PODER con números grandes, estrellas + valor (+ dueño).
 * Sin arte, pinta el gradiente de rareza y la inicial de fondo.
 */
function cardOverlaySvg(
  ch: CharacterDef,
  opts: { level?: number; stars?: number; value?: number; owner?: string },
  L: CardLayout,
  withArt: boolean,
): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const frame = RARITY_DOT[ch.rarity as Rarity];
  const stars = opts.stars ?? meta.stars;
  const value = opts.value ?? ch.baseValue;
  const level = opts.level ?? 1;
  const stats = cardStats(ch);
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars));
  const label = meta.label.toUpperCase();
  const pillW = Math.round(L.pillBase + label.length * L.pillPerChar);
  const levelText = `Nv ${level}`;
  const levelW = Math.round(L.levelBase + levelText.length * L.levelPerChar);
  const stroke = `stroke="#000000" stroke-opacity="0.45" stroke-width="${L.strokeW}" paint-order="stroke"`;
  const fmt = (n: number): string => n.toLocaleString('es-ES');
  // Franja de atributos: tres celdas (ATK / DEF / PODER) con divisores.
  const statsX = L.frameW + 10;
  const statsW = L.w - (L.frameW + 10) * 2;
  const cellW = statsW / 3;
  const statCells: { label: string; num: string }[] = [
    { label: 'ATK', num: fmt(stats.atk) },
    { label: 'DEF', num: fmt(stats.def) },
    { label: 'PODER', num: fmt(stats.poder) },
  ];
  const cellsSvg = statCells
    .map((c, i) => {
      const cx = statsX + cellW * (i + 0.5);
      const divider =
        i > 0
          ? `<line x1="${statsX + cellW * i}" y1="${L.statsY + 10}" x2="${statsX + cellW * i}" y2="${L.statsY + L.statsH - 10}" stroke="#ffffff" stroke-opacity="0.25" stroke-width="1.5"/>`
          : '';
      return `${divider}<text x="${cx}" y="${L.statsLabelY}" text-anchor="middle" font-family="sans-serif" font-size="${L.statsLabelFont}" font-weight="bold" fill="#ffd700" letter-spacing="2">${c.label}</text>
  <text x="${cx}" y="${L.statsNumY}" text-anchor="middle" font-family="sans-serif" font-size="${L.statsNumFont}" font-weight="bold" fill="#ffffff" ${stroke}>${c.num}</text>`;
    })
    .join('\n  ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${L.w}" height="${L.h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.72"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="botfade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0"/><stop offset="100%" stop-color="#000000" stop-opacity="0.9"/>
    </linearGradient>
  </defs>
  ${withArt ? '' : `<rect width="${L.w}" height="${L.h}" rx="${L.artRadius}" fill="url(#bg)"/>
  <circle cx="${L.w / 2}" cy="${L.fallbackCy}" r="${Math.round(L.fallbackFont * 0.8)}" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${L.w / 2}" y="${L.fallbackCy + Math.round(L.fallbackFont * 0.36)}" text-anchor="middle" font-family="sans-serif" font-size="${L.fallbackFont}" font-weight="bold" fill="#ffffff">${esc(ch.name.trim().charAt(0).toUpperCase() || '?')}</text>`}
  <rect x="0" y="0" width="${L.w}" height="${L.topScrimH}" fill="url(#topfade)"/>
  <rect x="0" y="${L.bottomScrimY}" width="${L.w}" height="${L.h - L.bottomScrimY}" fill="url(#botfade)"/>
  <rect x="${L.frameW / 2}" y="${L.frameW / 2}" width="${L.w - L.frameW}" height="${L.h - L.frameW}" rx="${L.artRadius - 4}" fill="none" stroke="${frame}" stroke-opacity="0.95" stroke-width="${L.frameW}"/>
  <rect x="${L.frameW + 6}" y="${L.frameW + 6}" width="${L.w - (L.frameW + 6) * 2}" height="${L.h - (L.frameW + 6) * 2}" rx="${L.artRadius - 8}" fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="2"/>
  <rect x="${L.frameW + 8}" y="${L.pillY}" width="${pillW}" height="${L.pillH}" rx="${L.pillH / 2}" fill="#000000" fill-opacity="0.5" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1.5"/>
  <circle cx="${L.frameW + 8 + L.pillH / 2}" cy="${L.pillY + L.pillH / 2}" r="${Math.round(L.pillH / 4)}" fill="${frame}" stroke="#ffffff" stroke-opacity="0.7" stroke-width="2"/>
  <text x="${L.frameW + 8 + L.pillH / 2 + Math.round(L.pillH * 0.55)}" y="${L.pillY + L.pillH / 2 + Math.round(L.pillFont * 0.36)}" font-family="sans-serif" font-size="${L.pillFont}" font-weight="bold" fill="#ffffff">${esc(label)}</text>
  <rect x="${L.w - L.frameW - 8 - levelW}" y="${L.pillY}" width="${levelW}" height="${L.pillH}" rx="${L.pillH / 2}" fill="#000000" fill-opacity="0.5" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1.5"/>
  <text x="${L.w - L.frameW - 8 - levelW / 2}" y="${L.pillY + L.pillH / 2 + Math.round(L.pillFont * 0.36)}" text-anchor="middle" font-family="sans-serif" font-size="${L.pillFont}" font-weight="bold" fill="#ffd700">${esc(levelText)}</text>
  <text x="${L.w / 2}" y="${L.nameY}" text-anchor="middle" font-family="sans-serif" font-size="${L.nameFont}" font-weight="bold" fill="#ffffff" ${stroke}>${esc(fit(ch.name, L.w >= 480 ? 20 : 18))}</text>
  <text x="${L.w / 2}" y="${L.seriesY}" text-anchor="middle" font-family="sans-serif" font-size="${L.seriesFont}" fill="#ffffff" fill-opacity="0.9" ${stroke}>${esc(fit(ch.series, L.w >= 480 ? 26 : 22))}</text>
  <rect x="${statsX}" y="${L.statsY}" width="${statsW}" height="${L.statsH}" rx="12" fill="#000000" fill-opacity="0.55" stroke="${frame}" stroke-opacity="0.9" stroke-width="2"/>
  ${cellsSvg}
  <text x="${L.w / 2}" y="${L.starsY}" text-anchor="middle" font-family="sans-serif" font-size="${L.starsFont}" font-weight="bold" fill="#ffd700" ${stroke}>${starRow}</text>
  <text x="${L.w / 2}" y="${L.valueY}" text-anchor="middle" font-family="sans-serif" font-size="${L.valueFont}" font-weight="bold" fill="#ffffff" ${stroke}>${value.toLocaleString('es-ES')} créditos</text>
  ${opts.owner ? `<text x="${L.w / 2}" y="${L.ownerY}" text-anchor="middle" font-family="sans-serif" font-size="${L.ownerFont}" fill="#ffffff" fill-opacity="0.75">${esc(fit(opts.owner, 30))}</text>` : ''}
</svg>`;
  return Buffer.from(svg);
}

/**
 * Imagen de una sola carta (480x640 PNG) con el arte oficial del personaje
 * a sangre. Si no hay arte (sin URL o descarga fallida), usa un fallback
 * visual con gradiente por rareza — nunca una carta vacía y nunca lanza
 * por falta de arte.
 */
export async function renderCard(ch: CharacterDef, opts: CardOpts = {}): Promise<Buffer> {
  const art = opts.art !== undefined ? opts.art : await getCharacterArt(ch.name);
  if (art) {
    try {
      const artPng = await roundedArt(art, CARD_WIDTH, CARD_HEIGHT, FULL_LAYOUT.artRadius);
      return sharp(artPng)
        .composite([{ input: cardOverlaySvg(ch, opts, FULL_LAYOUT, true) }])
        .removeAlpha()
        .png()
        .toBuffer();
    } catch { /* cae al fallback */ }
  }
  return sharp(cardOverlaySvg(ch, opts, FULL_LAYOUT, false))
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

/** Mini carta para la cuadrícula de la colección (mismo estilo a sangre). */
async function renderMiniCard(ch: CharacterDef, level: number, stars: number, value: number, art?: Buffer | null): Promise<Buffer> {
  if (art) {
    try {
      const artPng = await roundedArt(art, MINI_CARD_WIDTH, MINI_CARD_HEIGHT, MINI_LAYOUT.artRadius);
      return sharp(artPng)
        .composite([{ input: cardOverlaySvg(ch, { level, stars, value }, MINI_LAYOUT, true) }])
        .removeAlpha()
        .png()
        .toBuffer();
    } catch { /* cae al fallback */ }
  }
  return sharp(cardOverlaySvg(ch, { level, stars, value }, MINI_LAYOUT, false))
    .removeAlpha()
    .png()
    .toBuffer();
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
  const width = cols * MINI_CARD_WIDTH + (cols + 1) * gap;
  const height = rows * MINI_CARD_HEIGHT + (rows + 1) * gap;
  const minis: { input: Buffer; top: number; left: number }[] = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const ch: CharacterDef = { id: c.character_id, name: c.name, series: c.series, rarity: c.rarity, baseValue: c.base_value };
    const value = Math.round(c.base_value * (1 + 0.15 * (c.level - 1)));
    const art = opts.artByName?.has(c.name) ? opts.artByName.get(c.name)! : await getCharacterArt(c.name);
    const png = await renderMiniCard(ch, c.level, c.stars, value, art ?? null);
    const col = i % cols;
    const row = Math.floor(i / cols);
    minis.push({ input: png, top: gap + row * (MINI_CARD_HEIGHT + gap), left: gap + col * (MINI_CARD_WIDTH + gap) });
  }
  return sharp({ create: { width, height, channels: 3, background: '#111318' } })
    .composite(minis)
    .removeAlpha()
    .png()
    .toBuffer();
}
