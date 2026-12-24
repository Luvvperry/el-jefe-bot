import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { tempFile, downloadUrlToFile, withTimeoutAbort, safeUnlink, DownloadError } from '../utils/files';
import { downloadTikTokNoWatermark, tiktokDownloadHeaders } from './tikwm';
import { getLogger } from '../utils/logger';

const log = getLogger();

/**
 * LOTE 7+ — Cadena de fuentes de TikTok con failover silencioso.
 *
 * DIAGNÓSTICO 2026-12-24 (videos reales, tiempos medidos):
 * - El tikwm falla de forma INTERMITENTE: el mismo video devolvió NULL y
 *   1 minuto después OK. Sin reintento, esa falla caía directo al yt-dlp.
 * - El yt-dlp 2026.12.12 NO expone ningún formato sin marca para TikTok
 *   actual (solo `download`, marcado "Untested, watermarked", y los
 *   `play_addr` con marca). El fallback viejo bajaba CON marca y tardaba
 *   hasta ~13 min (getInfo 60 s + 3 intentos x 240 s) sin ningún aviso.
 * - El encode WebP era el otro cuello: libwebp `compression_level 6`
 *   tarda ~49 s por pase en esta VM contra ~10 s con nivel 4.
 *
 * CADENA (en orden, cada fuente con timeout firme; si una falla, la
 * siguiente asume sin que el usuario lo note):
 *   1. tikwm API (sin marca) — con reintentos, ver tikwm.ts.
 *   2. tikwm directo `https://www.tikwm.com/video/media/play/<id>.mp4`
 *      (sin marca) — mismo proveedor pero sin pasar por la API JSON, que
 *      es la parte que falla de forma intermitente. Verificado en vivo
 *      2026-12-24: 200 + 5.0 MB en ~4 s (sigue el 302 al CDN).
 *   3. yt-dlp directo (CON marca, último recurso; el bot avisa).
 *
 * Drummerduck (`download-tktk-video.drummerduck.com`) se investigó y se
 * DEJÓ FUERA de la cadena por defecto: su /api/extract funciona, pero
 * los enlaces CDN que devuelve (v16-webapp-prime) dan 403 Akamai desde
 * esta IP incluso recién extraídos, y su /api/download proxy da 502. El
 * parser y la función siguen exportados por si en la IP del Render
 * funcionan, pero aquí no descargan bytes. Snaptik/postowl (del repo
 * sbmid/tiktok-dowloder) tampoco responden desde esta IP (20 s sin
 * respuesta cada uno). TiklyDown (api.tiklydown.eu.org) devolvió vacío.
 *
 * PATRÓN ADOPTADO (no copiado): la cadena multi-proveedor con fallback
 * automático de sbmid/tiktok-dowloder (GitHub, MIT) — tikwm → snaptik →
 * postowl.
 *
 * CACHE: el video bajado sin marca se guarda 30 min (máx. 200 MB total,
 * LRU por mtime) para no bajar de nuevo el mismo link en corto plazo.
 */

export type TikTokSourceName = 'tikwm' | 'tikwm-direct' | 'drummerduck' | 'yt-dlp';

export interface TikTokDownload {
  file: string;
  title: string;
  duration: number | null;
  source: TikTokSourceName;
  watermarked: boolean;
}

export type TikTokSourceFn = (
  url: string,
  tempDir: string,
  maxBytes: number,
  /** Aborta el download/encode de la fuente de verdad (con el timeout de la cadena). */
  signal?: AbortSignal,
) => Promise<{ file: string; title: string; duration: number | null }>;

/** Una tentativa da cadeia, para log estruturado e mensagem de falha. */
export interface TikTokAttempt {
  source: TikTokSourceName;
  ok: boolean;
  ms: number;
  bytes: number;
  /** HTTP status do CDN/servidor, quando houve resposta. */
  httpStatus?: number | null;
  /** Causa curta (ex.: 'HTTP_403', 'TIMEOUT', 'TIKWM_FAIL'). */
  error?: string;
}

export interface TikTokSource {
  name: TikTokSourceName;
  watermarked: boolean;
  fn: TikTokSourceFn;
}

export interface TikTokChainOptions {
  /** Fuentes a probar, en orden. Por defecto tikwm → drummerduck. */
  sources?: TikTokSource[];
  /** Timeout firme por fuente (por defecto 60 s). */
  sourceTimeoutMs?: number;
  /** Timeout firme de toda la cadena (por defecto 120 s). */
  overallTimeoutMs?: number;
  /** Avisado cuando una fuente falla y se prueba la siguiente. */
  onFallback?: (from: TikTokSourceName, to: TikTokSourceName) => void;
  /** Cache en disco del video sin marca (por defecto sí). */
  useCache?: boolean;
  /** TTL del cache (por defecto 30 min). */
  cacheTtlMs?: number;
  /** Tope total del cache (por defecto 200 MB). */
  cacheMaxBytes?: number;
  /** Cada tentativa (fuente / ms / bytes / status / error) para log/mensaje. */
  onAttempt?: (attempt: TikTokAttempt) => void;
  /** Aborta a cadeia de verdade (vem do withTimeoutAbort do comando). */
  signal?: AbortSignal;
}

export const TIKTOK_CHAIN_SOURCE_TIMEOUT_MS = 60_000;
/**
 * Presupuesto de la cadena: 120 s. Antes 240 s — con build (90 s) +
 * envío (30 s) el peor caso era 480 s contra el total del /sapro de
 * 240 s. Ahora: cadena 120 + build 90 + envío 30 = 240 s exactos.
 */
export const TIKTOK_CHAIN_OVERALL_TIMEOUT_MS = 120_000;
export const TIKTOK_CACHE_TTL_MS = 30 * 60 * 1000;
export const TIKTOK_CACHE_MAX_BYTES = 200 * 1024 * 1024;

/** ID numérico del video (`/video/<id>`), o null si la URL no lo trae. */
export function tiktokVideoId(url: string): string | null {
  const m = url.match(/\/video\/(\d+)/);
  return m ? m[1] : null;
}

function cacheKey(url: string): string {
  const id = tiktokVideoId(url);
  if (id) return `tt-${id}`;
  return `tt-${crypto.createHash('sha1').update(url.split('?')[0]).digest('hex').slice(0, 16)}`;
}

function cacheDir(tempDir: string): string {
  const dir = path.join(tempDir, 'tt-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

interface CacheMeta {
  title: string;
  duration: number | null;
  source: TikTokSourceName;
  savedAt: number;
}

function readCache(tempDir: string, url: string, ttlMs: number): TikTokDownload | null {
  try {
    const dir = cacheDir(tempDir);
    const key = cacheKey(url);
    const metaPath = path.join(dir, `${key}.json`);
    const filePath = path.join(dir, `${key}.mp4`);
    if (!fs.existsSync(metaPath) || !fs.existsSync(filePath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CacheMeta;
    if (Date.now() - meta.savedAt > ttlMs) return null;
    const st = fs.statSync(filePath);
    if (st.size === 0) return null;
    const out = tempFile(tempDir, '.mp4');
    fs.copyFileSync(filePath, out);
    return { file: out, title: meta.title, duration: meta.duration, source: meta.source, watermarked: false };
  } catch {
    return null;
  }
}

function writeCache(tempDir: string, url: string, dl: TikTokDownload, maxBytes: number): void {
  try {
    if (dl.watermarked) return; // nunca cachear un video con marca como "bueno"
    const dir = cacheDir(tempDir);
    const key = cacheKey(url);
    const filePath = path.join(dir, `${key}.mp4`);
    const metaPath = path.join(dir, `${key}.json`);
    fs.copyFileSync(dl.file, filePath);
    const meta: CacheMeta = { title: dl.title, duration: dl.duration, source: dl.source, savedAt: Date.now() };
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    // LRU por mtime: borrar los más viejos hasta entrar en el tope.
    const entries = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.mp4'))
      .map((f) => {
        const full = path.join(dir, f);
        try {
          return { full, meta: path.join(dir, f.replace(/\.mp4$/, '.json')), mtime: fs.statSync(full).mtimeMs, size: fs.statSync(full).size };
        } catch {
          return null;
        }
      })
      .filter((e): e is NonNullable<typeof e> => e !== null)
      .sort((a, b) => a.mtime - b.mtime);
    let total = entries.reduce((s, e) => s + e.size, 0);
    for (const e of entries) {
      if (total <= maxBytes) break;
      safeUnlink(e.full);
      safeUnlink(e.meta);
      total -= e.size;
    }
  } catch {
    /* el cache nunca debe romper la descarga */
  }
}

// ---------------------------------------------------------------------------
// Drummerduck extract (API pública gratuita, tier anónimo) — FUERA de la
// cadena por defecto (ver cabecera): su extract funciona pero los enlaces
// CDN que devuelve dan 403 Akamai desde esta IP. Se deja el parser y la
// descarga exportados para re-activarla si en otra IP funciona.
// ---------------------------------------------------------------------------

export const DRUMMERDUCK_API = 'https://download-tktk-video.drummerduck.com/api/extract?url=';
const DRUMMERDUCK_TIMEOUT_MS = 15_000;
const DRUMMERDUCK_DOWNLOAD_TIMEOUT_MS = 90_000;

export interface DrummerduckVideo {
  playUrl: string;
  title: string;
  duration: number | null;
}

/** Parse puro de la respuesta JSON de Drummerduck. Null si no es un video válido. */
export function parseDrummerduckResponse(json: unknown): DrummerduckVideo | null {
  if (!json || typeof json !== 'object') return null;
  const root = json as { ok?: unknown; data?: unknown };
  if (root.ok !== true) return null;
  const d = root.data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object') return null;
  const media = Array.isArray(d.media) ? d.media[0] : null;
  if (!media || typeof media !== 'object') return null;
  const m = media as { type?: unknown; durationMs?: unknown; variants?: unknown };
  if (m.type !== 'video' || !Array.isArray(m.variants)) return null;
  const variants = (m.variants as Array<Record<string, unknown>>)
    .filter((v) => typeof v.url === 'string' && (v.url as string).startsWith('https://'))
    // quality 'download' = video CON marca de agua: fuera.
    .filter((v) => v.quality !== 'download');
  if (variants.length === 0) return null;
  const sizeOf = (v: Record<string, unknown>): number => {
    const s = v.size;
    return typeof s === 'number' ? s : typeof s === 'string' && /^\d+$/.test(s) ? Number(s) : Number.MAX_SAFE_INTEGER;
  };
  const heightOf = (v: Record<string, unknown>): number => (typeof v.height === 'number' ? v.height : 0);
  // Para un sticker basta 720p: la variante más chica que quepa en 720p
  // (menos bytes = descarga más rápida); si ninguna cabe, la más chica.
  const fitting = variants.filter((v) => heightOf(v) > 0 && heightOf(v) <= 720);
  const pool = fitting.length > 0 ? fitting : variants;
  pool.sort((a, b) => sizeOf(a) - sizeOf(b));
  const best = pool[0];
  const duration =
    typeof m.durationMs === 'number' ? Math.round(m.durationMs / 1000) : null;
  return {
    playUrl: best.url as string,
    title: typeof d.text === 'string' && d.text.length > 0 ? d.text : 'video de TikTok',
    duration,
  };
}

async function fetchDrummerduckInfo(url: string): Promise<DrummerduckVideo | null> {
  try {
    const res = await fetch(`${DRUMMERDUCK_API}${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(DRUMMERDUCK_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return parseDrummerduckResponse(await res.json());
  } catch {
    return null;
  }
}

/** Baja el video SIN marca vía Drummerduck. Lanza Error('DRUMMERDUCK_FAIL'). */
export async function downloadTikTokViaDrummerduck(
  url: string,
  tempDir: string,
  maxBytes: number = 64 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<{ file: string; title: string; duration: number | null }> {
  const info = await fetchDrummerduckInfo(url);
  if (!info) throw new Error('DRUMMERDUCK_FAIL');
  const out = tempFile(tempDir, '.mp4');
  try {
    await withTimeoutAbort(
      (s) => downloadUrlToFile(info.playUrl, out, { timeoutMs: DRUMMERDUCK_DOWNLOAD_TIMEOUT_MS, maxBytes, signal: s }),
      DRUMMERDUCK_DOWNLOAD_TIMEOUT_MS + 5_000,
      'download',
    );
  } catch (err) {
    if (err instanceof Error && err.message === 'TOO_BIG') throw err;
    throw new Error('DRUMMERDUCK_FAIL');
  }
  return { file: out, title: info.title, duration: info.duration };
}

/** Fuentes sin marca por defecto, en orden. */
export function defaultTikTokSources(): TikTokSource[] {
  return [
    { name: 'tikwm', watermarked: false, fn: downloadTikTokNoWatermark },
    { name: 'tikwm-direct', watermarked: false, fn: downloadTikTokViaTikwmDirect },
  ];
}

// ---------------------------------------------------------------------------
// Fuente 2: tikwm directo — el mismo CDN sin pasar por la API JSON.
// GET https://www.tikwm.com/video/media/play/<id>.mp4 (302 → CDN).
// Solo necesita el id numérico del video; es el rescate cuando la API
// JSON devuelve NULL o tarda 10 s en fallar ("Url parsing is failed").
// ---------------------------------------------------------------------------

export const TIKWM_DIRECT_URL = 'https://www.tikwm.com/video/media/play/';
const TIKWM_DIRECT_TIMEOUT_MS = 90_000;

/** Baja el video SIN marca vía la URL directa de medios del tikwm. */
export async function downloadTikTokViaTikwmDirect(
  url: string,
  tempDir: string,
  maxBytes: number = 64 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<{ file: string; title: string; duration: number | null }> {
  const id = tiktokVideoId(url);
  if (!id) throw new Error('TIKWM_DIRECT_FAIL');
  const out = tempFile(tempDir, '.mp4');
  try {
    // Headers de navegador (UA Chrome + Referer + ttwid): el CDN del
    // tikwm/TikTok bloquea UAs de bot con 403 desde IP de datacenter.
    const headers = await tiktokDownloadHeaders(signal);
    const bytes = await withTimeoutAbort(
      (s) => downloadUrlToFile(`${TIKWM_DIRECT_URL}${id}.mp4`, out, { timeoutMs: TIKWM_DIRECT_TIMEOUT_MS, maxBytes, headers, signal: s }),
      TIKWM_DIRECT_TIMEOUT_MS + 5_000,
      'download',
    );
    if (bytes === 0) throw new Error('TIKWM_DIRECT_FAIL');
  } catch (err) {
    if (err instanceof Error && err.message === 'TOO_BIG') throw err;
    // Guardar la causa real en el error para el log de la cadena.
    if (err instanceof DownloadError) {
      const wrapped = new Error('TIKWM_DIRECT_FAIL');
      (wrapped as Error & { httpStatus?: number; code?: string }).httpStatus = err.httpStatus;
      (wrapped as Error & { httpStatus?: number; code?: string }).code = err.code;
      throw wrapped;
    }
    throw new Error('TIKWM_DIRECT_FAIL');
  }
  return { file: out, title: 'video de TikTok', duration: null };
}

/**
 * Baja un video de TikTok probando las fuentes en orden, cada una con
 * timeout firme QUE CANCELA el trabajo (AbortSignal: el download/encode
 * de una fuente lenta muere de verdad, no sigue en background segurando
 * slot). Si una fuente falla o se atasca, la siguiente asume sin
 * que el usuario lo note (onFallback avisa al comando para un mensaje
 * corto). Lanza `TOO_BIG` si el video pasa de maxBytes en todas las
 * fuentes, o el último error si todas fallan (con `attempts` adjunto:
 * fuente / ms / bytes / HTTP status / error de cada intento, para el
 * log estructurado y el mensaje de falla). Nunca cuelga: el peor caso
 * está acotado por overallTimeoutMs (120 s).
 */
export async function downloadTikTokVideo(
  url: string,
  tempDir: string,
  maxBytes: number = 50 * 1024 * 1024,
  opts: TikTokChainOptions = {},
): Promise<TikTokDownload> {
  const sources = opts.sources ?? defaultTikTokSources();
  const sourceTimeoutMs = opts.sourceTimeoutMs ?? TIKTOK_CHAIN_SOURCE_TIMEOUT_MS;
  const overallTimeoutMs = opts.overallTimeoutMs ?? TIKTOK_CHAIN_OVERALL_TIMEOUT_MS;
  const ttlMs = opts.cacheTtlMs ?? TIKTOK_CACHE_TTL_MS;
  const cacheMaxBytes = opts.cacheMaxBytes ?? TIKTOK_CACHE_MAX_BYTES;

  if (opts.useCache !== false) {
    const hit = readCache(tempDir, url, ttlMs);
    if (hit) return hit;
  }

  const attempts: TikTokAttempt[] = [];
  const run = async (chainSignal: AbortSignal): Promise<TikTokDownload> => {
    let lastError: Error = new Error('TIKTOK_FAIL');
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      if (i > 0) opts.onFallback?.(sources[i - 1].name, src.name);
      const t0 = Date.now();
      try {
        const dl = await withTimeoutAbort(
          (s) => src.fn(url, tempDir, maxBytes, s),
          sourceTimeoutMs,
          `tiktok:${src.name}`,
          chainSignal,
        );
        const bytes = fileSizeOf(dl.file);
        const attempt: TikTokAttempt = { source: src.name, ok: true, ms: Date.now() - t0, bytes };
        attempts.push(attempt);
        opts.onAttempt?.(attempt);
        log.info(
          { source: src.name, ms: attempt.ms, bytes, url: url.slice(0, 80) },
          'TikTok: fuente OK',
        );
        const result: TikTokDownload = {
          file: dl.file,
          title: dl.title,
          duration: dl.duration,
          source: src.name,
          watermarked: src.watermarked,
        };
        if (opts.useCache !== false && !src.watermarked) writeCache(tempDir, url, result, cacheMaxBytes);
        return result;
      } catch (err) {
        lastError = err as Error;
        if (lastError.message === 'TOO_BIG') throw lastError;
        const e = lastError as Error & { httpStatus?: number; code?: string };
        const attempt: TikTokAttempt = {
          source: src.name,
          ok: false,
          ms: Date.now() - t0,
          bytes: 0,
          httpStatus: e.httpStatus ?? null,
          error: e.code ?? lastError.message,
        };
        attempts.push(attempt);
        opts.onAttempt?.(attempt);
        log.warn(
          { source: src.name, ms: attempt.ms, httpStatus: attempt.httpStatus, error: attempt.error },
          'TikTok: fuente falló, probando la siguiente',
        );
        // seguir con la siguiente fuente
      }
    }
    const wrapped = lastError;
    (wrapped as Error & { attempts?: TikTokAttempt[] }).attempts = attempts;
    throw wrapped;
  };

  try {
    return await withTimeoutAbort(
      (chainSignal) => run(chainSignal),
      overallTimeoutMs,
      'tiktok',
      opts.signal,
    );
  } catch (err) {
    // El timeout geral já carrega as tentativas se alguma fonte rodou.
    if (err instanceof Error && !(err as Error & { attempts?: TikTokAttempt[] }).attempts) {
      (err as Error & { attempts?: TikTokAttempt[] }).attempts = attempts;
    }
    throw err;
  }
}

function fileSizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}
