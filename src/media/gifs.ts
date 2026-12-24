import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { WASocket } from '@whiskeysockets/baileys';
import type { CommandContext } from '../types';

/**
 * GIFs — módulo dedicado (mega-upgrade).
 *
 * Fuentes GRATUITAS SIN CLAVE, verificadas en vivo desde este servidor
 * el 2026-12-23 (curl real, no asumido):
 * - Primaria: nekos.best — GET https://nekos.best/api/v2/{categoria}
 *   → 200 application/json, { results: [{ url: "...gif" }] }; el GIF
 *   descargado es un GIF 89a real (1,79 MB en la prueba con /kiss).
 * - Respaldo: otakugifs.xyz — GET https://api.otakugifs.xyz/gif?reaction={categoria}
 *   → 200 application/json, { url: "https://cdn.otakugifs.xyz/gifs/..." };
 *   GIF real descargado (608 KB en la prueba con /kiss).
 * - waifu.pics NO se usa: api.waifu.pics devolvió "empty reply" desde
 *   este servidor el 2026-12-23 (y su web tiene reto anti-bot).
 * - Tenor/Giphy necesitan clave: no hay ninguna variable configurada
 *   (.env.example no trae TENOR/GIPHY_*), así que no se usan.
 *
 * Reglas:
 * - Nunca se manda un texto fingiendo que es un GIF. Si en el hay GIF
 *   (APIs caídas y caché vacío), el llamador manda solo el texto.
 * - Caché en disco: data/gif-cache/ (fuera del git, ver .gitignore),
 *   TTL 24 h, máx. 200 archivos. Si la red falla, se usa el GIF
 *   en caché aunque esté vencido antes de rendirse.
 */

export type GifApi = 'nekos' | 'otaku';

export interface GifSource {
  api: GifApi;
  category: string;
}

/** Un par primaria + respaldo para un mismo gesto/evento. */
export interface GifPair {
  primary: GifSource;
  fallback: GifSource;
}

const NEKOS_BASE = 'https://nekos.best/api/v2';
const OTAKU_BASE = 'https://api.otakugifs.xyz/gif?reaction=';
const FETCH_TIMEOUT_MS = 8_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const MIN_GIF_BYTES = 1_000;

export const GIF_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const GIF_CACHE_MAX_FILES = 200;

let cacheDirOverride: string | null = null;

/** Directorio del caché (data/gif-cache por defecto; tests lo cambian). */
export function getGifCacheDir(): string {
  return cacheDirOverride ?? path.join(process.cwd(), 'data', 'gif-cache');
}

/** Solo para tests: apunta el caché a un directorio temporal. */
export function setGifCacheDir(dir: string | null): void {
  cacheDirOverride = dir;
}

export type FetchFn = typeof fetch;

export interface GifOptions {
  fetchImpl?: FetchFn;
  /** Si es false, no se lee ni escribe el caché en disco. */
  useCache?: boolean;
}

function fetchOrDefault(opts?: GifOptions): FetchFn {
  return opts?.fetchImpl ?? fetch;
}

/** Pide la URL de un GIF a una de las APIs. Null si falla. */
export async function fetchGifUrlFromApi(
  api: GifApi,
  category: string,
  fetchImpl: FetchFn = fetch,
): Promise<string | null> {
  const url = api === 'nekos' ? `${NEKOS_BASE}/${category}` : `${OTAKU_BASE}${category}`;
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { url?: unknown; results?: { url?: unknown }[] };
    const gifUrl = api === 'nekos' ? json?.results?.[0]?.url : json?.url;
    if (typeof gifUrl === 'string' && gifUrl.startsWith('https://')) return gifUrl;
    return null;
  } catch {
    return null;
  }
}

/** URL del GIF: primaria primero, respaldo si falla. */
export async function fetchGifUrl(pair: GifPair, fetchImpl: FetchFn = fetch): Promise<string | null> {
  const primary = await fetchGifUrlFromApi(pair.primary.api, pair.primary.category, fetchImpl);
  if (primary) return primary;
  if (pair.fallback.api !== pair.primary.api || pair.fallback.category !== pair.primary.category) {
    return fetchGifUrlFromApi(pair.fallback.api, pair.fallback.category, fetchImpl);
  }
  return null;
}

/**
 * Descarga un GIF y lo valida: tiene que ser una imagen con contenido real.
 * Null si falla o si la respuesta no es una imagen.
 */
export async function downloadGifBuffer(url: string, fetchImpl: FetchFn = fetch): Promise<Buffer | null> {
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('image')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < MIN_GIF_BYTES) return null;
    return buf;
  } catch {
    return null;
  }
}

/* ---------------- Caché en disco ---------------- */

function cacheFileName(source: GifSource, url: string): string {
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);
  return `${source.api}-${source.category}-${hash}.gif`;
}

function listCachedFiles(source: GifSource): { file: string; mtimeMs: number }[] {
  try {
    const dir = getGifCacheDir();
    if (!fs.existsSync(dir)) return [];
    const prefix = `${source.api}-${source.category}-`;
    return fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.gif'))
      .map((f) => {
        const full = path.join(dir, f);
        try {
          return { file: full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { file: string; mtimeMs: number } => x !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return [];
  }
}

/** GIF fresco en caché (dentro del TTL), elegido al azar entre los guardados. */
export function readFreshCachedGif(source: GifSource): Buffer | null {
  const fresh = listCachedFiles(source).filter((f) => Date.now() - f.mtimeMs < GIF_CACHE_TTL_MS);
  if (fresh.length === 0) return null;
  const pick = fresh[Math.floor(Math.random() * fresh.length)];
  try {
    const buf = fs.readFileSync(pick.file);
    return buf.length >= MIN_GIF_BYTES ? buf : null;
  } catch {
    return null;
  }
}

/** GIF en caché aunque esté vencido (último recurso cuando la red falla). */
export function readStaleCachedGif(source: GifSource): Buffer | null {
  const files = listCachedFiles(source);
  if (files.length === 0) return null;
  try {
    const buf = fs.readFileSync(files[0].file);
    return buf.length >= MIN_GIF_BYTES ? buf : null;
  } catch {
    return null;
  }
}

function storeCachedGif(source: GifSource, url: string, buf: Buffer): void {
  try {
    const dir = getGifCacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, cacheFileName(source, url)), buf);
    pruneGifCache();
  } catch {
    /* el caché nunca debe romper el comando */
  }
}

/** Borra los archivos más viejos si el caché pasa del máximo. */
export function pruneGifCache(): void {
  try {
    const dir = getGifCacheDir();
    if (!fs.existsSync(dir)) return;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.gif'))
      .map((f) => {
        const full = path.join(dir, f);
        try {
          return { file: full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { file: string; mtimeMs: number } => x !== null)
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const old of files.slice(0, Math.max(0, files.length - GIF_CACHE_MAX_FILES))) {
      try {
        fs.unlinkSync(old.file);
      } catch {
        /* seguir */
      }
    }
  } catch {
    /* el caché nunca debe romper el comando */
  }
}

/* ---------------- Entrada principal ---------------- */

/**
 * Consigue un GIF (Buffer) para un par primaria/respaldo.
 * Orden: caché fresco → API primaria → API respaldo → caché vencido.
 * Null solo si no hay GIF por ningún lado.
 */
export async function getGif(pair: GifPair, opts?: GifOptions): Promise<Buffer | null> {
  const useCache = opts?.useCache !== false;
  const fetchImpl = fetchOrDefault(opts);
  if (useCache) {
    const cached = readFreshCachedGif(pair.primary) ?? readFreshCachedGif(pair.fallback);
    if (cached) return cached;
  }
  const sources = [pair.primary, pair.fallback].filter(
    (s, i, arr) => arr.findIndex((x) => x.api === s.api && x.category === s.category) === i,
  );
  for (const source of sources) {
    const url = await fetchGifUrlFromApi(source.api, source.category, fetchImpl);
    if (!url) continue;
    const buf = await downloadGifBuffer(url, fetchImpl);
    if (buf) {
      if (useCache) storeCachedGif(source, url, buf);
      return buf;
    }
    // La URL vino pero la descarga falló: probar la otra API antes de rendirse.
  }
  if (useCache) {
    return readStaleCachedGif(pair.primary) ?? readStaleCachedGif(pair.fallback);
  }
  return null;
}

/* ---------------- GIFs de eventos del bot ---------------- */

export type GifKind = 'win' | 'lose' | 'welcome' | 'goodbye' | 'celebrate' | 'sad' | 'happy';

const N = 'nekos' as const;
const O = 'otaku' as const;

/** Categoría por evento: 1 GIF por evento, nunca spam. */
export const EVENT_GIFS: Record<GifKind, GifPair> = {
  win: { primary: { api: N, category: 'happy' }, fallback: { api: O, category: 'celebrate' } },
  lose: { primary: { api: N, category: 'cry' }, fallback: { api: O, category: 'cry' } },
  welcome: { primary: { api: N, category: 'wave' }, fallback: { api: O, category: 'wave' } },
  goodbye: { primary: { api: N, category: 'cry' }, fallback: { api: O, category: 'wave' } },
  celebrate: { primary: { api: N, category: 'happy' }, fallback: { api: O, category: 'celebrate' } },
  sad: { primary: { api: N, category: 'cry' }, fallback: { api: O, category: 'cry' } },
  happy: { primary: { api: N, category: 'happy' }, fallback: { api: O, category: 'happy' } },
};

/** GIF para un evento del bot (victoria, derrota, bienvenida, despedida...). */
export async function getEventGif(kind: GifKind, opts?: GifOptions): Promise<Buffer | null> {
  return getGif(EVENT_GIFS[kind], opts);
}

/**
 * Responde con el texto como pie de un GIF real cuando hay GIF;
 * si no hay GIF, responde solo el texto (nunca finge un GIF).
 * Devuelve true si mandó el GIF, false si mandó solo texto.
 */
export async function replyWithGif(
  ctx: CommandContext,
  kind: GifKind,
  caption: string,
  opts?: GifOptions & { mentions?: string[] },
): Promise<boolean> {
  try {
    const gif = await getEventGif(kind, opts);
    if (!gif) {
      await ctx.reply(caption);
      return false;
    }
    await ctx.sock.sendMessage(
      ctx.chatId,
      {
        video: gif,
        caption,
        mimetype: 'video/mp4',
        gifPlayback: true,
        ...(opts?.mentions ? { mentions: opts.mentions } : {}),
      },
      { quoted: ctx.msg },
    );
    return true;
  } catch {
    try {
      await ctx.reply(caption);
    } catch {
      /* no romper el comando por el GIF */
    }
    return false;
  }
}

/**
 * Manda un GIF suelto (sin texto) a un chat — para bienvenidas/despedidas
 * y otros eventos fuera de comandos. Nunca lanza: devuelve false si no
 * hay GIF o si el envío falla.
 */
export async function sendGifMessage(
  sock: WASocket,
  chatId: string,
  kind: GifKind,
  opts?: GifOptions & { mentions?: string[] },
): Promise<boolean> {
  try {
    const gif = await getEventGif(kind, opts);
    if (!gif) return false;
    await sock.sendMessage(chatId, {
      video: gif,
      mimetype: 'video/mp4',
      gifPlayback: true,
      ...(opts?.mentions ? { mentions: opts.mentions } : {}),
    });
    return true;
  } catch {
    return false;
  }
}
