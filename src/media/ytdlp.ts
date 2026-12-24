import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { safeUnlink, tempFile } from '../utils/files';
import {
  downloadTikTokVideo,
  defaultTikTokSources,
  type TikTokSource,
} from './tiktok';

const execFileAsync = promisify(execFile);

/** Límite práctico para enviar un video por WhatsApp (64 MB). */
export const MAX_SEND_VIDEO_BYTES = 64 * 1024 * 1024;
/** Límite para audio enviado por WhatsApp (32 MB). */
export const MAX_SEND_AUDIO_BYTES = 32 * 1024 * 1024;

/** yt-dlp standalone instalado en bin/ (descargado de GitHub releases). */
export function ytDlpPath(): string {
  const local = path.join(process.cwd(), 'bin', 'yt-dlp');
  return fs.existsSync(local) ? local : 'yt-dlp';
}

/** Guarda de concurrencia: máx. 2 descargas a la vez (infraestructura, no es un límite por usuario). */
export const MAX_CONCURRENT_DL = 2;
let runningDownloads = 0;

export function downloadsRunning(): number {
  return runningDownloads;
}

async function runYtDlp(args: string[], timeoutMs: number, signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(ytDlpPath(), args, {
      timeout: timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
      env: process.env,
      signal,
    });
    return { stdout, stderr };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string; killed?: boolean; code?: number | string; name?: string };
    if (signal?.aborted || e.code === 'ABORT_ERR' || e.name === 'AbortError') {
      throw new Error('TIMEOUT:yt-dlp');
    }
    if (e.killed) throw new Error('La descarga tardó demasiado. Intenta con algo más corto.');
    const fullDetail = (e.stderr || e.stdout || e.message || '').trim();
    // `--impersonate` precisa de curl-cffi no bin: o bin standalone
    // 2026.12.12 NÃO traz (verificado 2026-12-24). O teste tem que ser
    // no texto COMPLETO — o "Impersonate target ... is not available"
    // vem no FIM do traceback, depois do corte de 300 chars.
    if (/impersonat/i.test(fullDetail)) {
      throw new Error('IMPERSONATE_UNAVAILABLE');
    }
    const detail = fullDetail.slice(0, 300);
    throw new Error(detail || 'yt-dlp falló sin decir por qué.');
  }
}

function isYoutubeTarget(target: string): boolean {
  const t = target.toLowerCase();
  return t.includes('youtube.com') || t.includes('youtu.be') || t.startsWith('ytsearch');
}

/**
 * yt-dlp con truco para YouTube: el cliente web a veces devuelve 403 desde
 * IPs compartidas (proxy); el cliente tv_embedded suele pasar. Si falla,
 * se reintenta una vez con el cliente por defecto.
 */
async function runYtDlpFor(args: string[], target: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  if (!isYoutubeTarget(target)) return runYtDlp(args, timeoutMs);
  try {
    return await runYtDlp(['--extractor-args', 'youtube:player_client=tv_embedded', ...args], timeoutMs);
  } catch (err) {
    const msg = (err as Error).message;
    if (/not available|403|Forbidden/i.test(msg)) {
      return runYtDlp(args, timeoutMs);
    }
    throw err;
  }
}

/** Ejecuta fn con un hueco de descarga; si los 2 están ocupados, lanza BUSY. */
export async function withDownloadSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (runningDownloads >= MAX_CONCURRENT_DL) throw new Error('BUSY');
  runningDownloads += 1;
  try {
    return await fn();
  } finally {
    runningDownloads -= 1;
  }
}

export interface YtFormat {
  format_id: string;
  ext?: string;
  height?: number;
  width?: number;
  filesize?: number;
  filesize_approx?: number;
  vcodec?: string;
  acodec?: string;
}

export interface YtInfo {
  id: string;
  title: string;
  duration?: number;
  webpage_url?: string;
  extractor?: string;
  formats?: YtFormat[];
  thumbnail?: string;
  thumbnails?: { url: string; width?: number; height?: number }[];
  uploader?: string;
  channel?: string;
}

/** Tamaño conocido de un formato (o null si yt-dlp no lo sabe). */
export function formatSize(f: YtFormat): number | null {
  if (typeof f.filesize === 'number' && f.filesize > 0) return f.filesize;
  if (typeof f.filesize_approx === 'number' && f.filesize_approx > 0) return f.filesize_approx;
  return null;
}

/**
 * Elegir el formato combinado (video+audio) más grande que quepa en maxBytes
 * y no pase de maxHeight. Devuelve el format_id o null si ninguno cabe.
 * Pura y testeable: recibe el info ya parseado.
 */
export function pickFormat(info: YtInfo, maxBytes: number, maxHeight: number): string | null {
  const formats = (info.formats ?? []).filter(
    (f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none',
  ).filter((f) => !f.height || f.height <= maxHeight);
  const withSize = formats.map((f) => ({ f, size: formatSize(f) }));
  // TikTok: preferir los formatos `download_addr` (SIN marca de agua) a
  // los `play_addr` (con marca de agua). Si ninguno sin marca cabe en el
  // límite, se usa el mejor con marca antes que fallar.
  const isTikTok = (info.extractor ?? '').toLowerCase().includes('tiktok');
  const pools = isTikTok
    ? [
        withSize.filter((c) => c.f.format_id.toLowerCase().includes('download_addr')),
        withSize,
      ]
    : [withSize];
  for (const pool of pools) {
    const fitting = pool
      .filter((c) => c.size !== null && (c.size as number) <= maxBytes)
      .sort((a, b) => (b.f.height ?? 0) - (a.f.height ?? 0) || (b.size as number) - (a.size as number));
    if (fitting.length > 0) return fitting[0].f.format_id;
  }
  // Sin tamaños conocidos: probar con el mejor combinado de la altura pedida
  // (la descarga verifica el tamaño real después).
  const unknown = withSize
    .filter((c) => c.size === null)
    .sort((a, b) => (b.f.height ?? 0) - (a.f.height ?? 0));
  return unknown.length > 0 ? unknown[0].f.format_id : null;
}

export function parseYtJson(stdout: string): YtInfo | null {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      return JSON.parse(trimmed) as YtInfo;
    } catch {
      /* seguir con la siguiente línea */
    }
  }
  return null;
}

/** Todas las líneas JSON de un --dump-json (una por resultado de búsqueda). */
export function parseYtJsonLines(stdout: string): YtInfo[] {
  const out: YtInfo[] = [];
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      out.push(JSON.parse(trimmed) as YtInfo);
    } catch {
      /* línea rota: seguir con la siguiente */
    }
  }
  return out;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Normalizar texto para comparar/buscar: sin acentos, minúsculas, solo
 * letras y números. "Chuyín" y "chuyin" buscan igual.
 */
export function normalizeSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function searchTokens(s: string): string[] {
  return normalizeSearchText(s).split(' ').filter(Boolean);
}

/**
 * Variantes de una búsqueda, en orden: la original, sin acentos, y con
 * artista/título invertidos cuando el usuario escribió "artista - título".
 * Puro y testeable.
 */
export function buildSearchVariants(query: string): string[] {
  const q = query.trim().replace(/\s+/g, ' ');
  const out: string[] = [];
  const push = (v: string): void => {
    const s = v.trim();
    if (s && !out.includes(s)) out.push(s);
  };
  push(q);
  push(normalizeSearchText(q));
  const dash = q.indexOf('-');
  if (dash > 0) {
    const a = q.slice(0, dash).trim();
    const b = q.slice(dash + 1).trim();
    if (a && b) {
      push(`${b} ${a}`);
      push(`${normalizeSearchText(b)} ${normalizeSearchText(a)}`);
    }
  }
  return out.slice(0, 4);
}

/**
 * Qué tanto se parece un resultado a la búsqueda (0–1, más bonus).
 * Coincidencia de palabras del título + artista en el canal/uploader.
 * Penaliza videos de más de 20 min (el /play no los baja).
 * Puro y testeable.
 */
export function scoreSearchResult(info: YtInfo, query: string): number {
  const q = searchTokens(query);
  if (q.length === 0) return 0;
  const titleSet = new Set(searchTokens(info.title ?? ''));
  let matched = 0;
  for (const t of q) if (titleSet.has(t)) matched += 1;
  let score = matched / q.length;
  const artistPart = query.split('-')[0] ?? query;
  const artistTokens = searchTokens(artistPart);
  const whoSet = new Set(searchTokens(`${info.uploader ?? ''} ${info.channel ?? ''}`));
  if (artistTokens.length > 0 && artistTokens.some((t) => whoSet.has(t))) score += 0.15;
  // Preferir el video oficial al video con letra (el audio es el mismo,
  // pero el oficial es el que el usuario espera cuando pide la canción).
  const titleNorm = normalizeSearchText(info.title ?? '');
  if (/\b(oficial|official)\b/.test(titleNorm)) score += 0.1;
  if (/\b(letra|lyric|lyrics)\b/.test(titleNorm)) score -= 0.15;
  if (info.duration && info.duration > 20 * 60) score -= 0.2;
  return score;
}

/**
 * Mejor resultado de una lista para la búsqueda, o null si ninguno tiene
 * nada que ver con lo pedido (evita mandar un video al azar).
 */
export function pickBestSearchResult(results: YtInfo[], query: string): YtInfo | null {
  if (results.length === 0) return null;
  let best: YtInfo | null = null;
  let bestScore = -1;
  for (const r of results) {
    const s = scoreSearchResult(r, query);
    if (s > bestScore) {
      bestScore = s;
      best = r;
    }
  }
  if (searchTokens(query).length >= 2 && bestScore <= 0) return null;
  return best;
}

/**
 * Clientes de YouTube que yt-dlp puede usar para buscar. El web falla
 * con 403 desde IPs de datacenter (Render); tv_embedded y android
 * suelen pasar. Se prueban en orden.
 */
export const SEARCH_CLIENTS = ['tv_embedded', 'android', 'web'] as const;
/** Timeout por intento de búsqueda (la cascata reintenta con otro cliente). */
export const SEARCH_ATTEMPT_TIMEOUT_MS = 30_000;

/**
 * Buscar en YouTube y devolver hasta `count` resultados.
 * Usa --flat-playlist: solo metadatos (id, título, duración, portada),
 * sin extraer formatos. Sin eso, el --dump-json completo tarda ~18 s
 * por búsqueda y los clientes android/web fallan con "Requested format
 * is not available" (verificado en vivo 2026-12-24), dejando stdout
 * vacío y haciendo que el bot diga que la música "no existe".
 * - Si un cliente devuelve stdout vacío dos veces, YouTube respondió sin
 *   resultados: se devuelve [] (no es error).
 * - Si todos los clientes fallan (timeout, 403, red), lanza el último error.
 */
export async function searchYouTubeMany(query: string, count = 5): Promise<YtInfo[]> {
  const target = `ytsearch${count}:${query}`;
  let lastError: Error | null = null;
  let emptyHits = 0;
  for (let i = 0; i < SEARCH_CLIENTS.length; i++) {
    const client = SEARCH_CLIENTS[i];
    try {
      const { stdout } = await runYtDlp(
        [
          '--extractor-args', `youtube:player_client=${client}`,
          '--no-playlist', '--flat-playlist', '--dump-json', '--no-warnings', target,
        ],
        SEARCH_ATTEMPT_TIMEOUT_MS,
      );
      const results = parseYtJsonLines(stdout);
      // La búsqueda plana no trae `thumbnail`, solo `thumbnails`: rellenar
      // con la mejor para que la portada del /play funcione igual.
      for (const r of results) {
        if (!r.thumbnail && r.thumbnails && r.thumbnails.length > 0) {
          r.thumbnail = r.thumbnails[r.thumbnails.length - 1].url;
        }
      }
      if (results.length > 0) return results;
      // stdout vacío con exit 0: YouTube respondió sin resultados (o con
      // página de verificación). Dos vacíos seguidos = no hay nada.
      emptyHits += 1;
      if (emptyHits >= 2) return [];
    } catch (err) {
      lastError = err as Error;
    }
    if (i < SEARCH_CLIENTS.length - 1) await sleep(700 * (i + 1));
  }
  if (lastError) throw lastError;
  return [];
}

export type SearchManyFn = (query: string, count: number) => Promise<YtInfo[]>;

/**
 * Búsqueda robusta en cascata para el /play:
 *  1. variantes de la búsqueda (original, sin acentos, artista/título
 *     invertidos), cada una con varios resultados y elección por puntaje;
 *  2. si una variante falla de forma transitoria (timeout, 403, red),
 *     se pasa a la siguiente con backoff;
 *  3. solo se devuelve null cuando todas las variantes se agotaron sin
 *     ningún resultado que se parezca a lo pedido.
 * Lanza Error('SEARCH_FAILED') cuando TODAS las variantes fallaron por
 * error transitorio (el bot debe decir que YouTube no dejó buscar, no
 * que la música "no existe").
 */
export async function searchYouTubeCascade(
  query: string,
  searchMany: SearchManyFn = searchYouTubeMany,
): Promise<YtInfo | null> {
  const variants = buildSearchVariants(query);
  const deadline = Date.now() + 60_000;
  let sawTransientFailure = false;
  let sawAnyList = false;
  for (const variant of variants) {
    if (Date.now() > deadline) break;
    let results: YtInfo[];
    try {
      results = await searchMany(variant, 5);
    } catch {
      sawTransientFailure = true;
      await sleep(800);
      continue;
    }
    sawAnyList = true;
    const best = pickBestSearchResult(results, query);
    if (best) return best;
    // Sin resultados para esta variante: probar la siguiente.
  }
  // Si al menos una variante devolvió lista (aunque vacía), YouTube está
  // respondiendo y de verdad no hay nada parecido: null. Si TODAS las
  // variantes tiraron error, es fallo transitorio (bloqueo/red).
  if (sawTransientFailure && !sawAnyList) {
    throw new Error('SEARCH_FAILED');
  }
  return null;
}

/** URL de la portada (JPG, 480x360, siempre existe) de un video. */
export function coverUrlFor(info: YtInfo | null | undefined): string | null {
  if (!info?.id) return null;
  return `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg`;
}

export interface ThumbnailFetcher {
  (url: string, init?: { signal?: AbortSignal }): Promise<{
    ok: boolean;
    headers: { get(name: string): string | null };
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
}

/**
 * Bajar la portada de un video a un archivo temporal. Nunca lanza:
 * devuelve null si no se pudo (el audio se manda igual, sin portada).
 */
export async function downloadThumbnail(
  url: string,
  tempDir: string,
  fetchFn: ThumbnailFetcher = fetch as unknown as ThumbnailFetcher,
  timeoutMs = 10_000,
): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Awaited<ReturnType<ThumbnailFetcher>>;
    try {
      res = await fetchFn(url, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) return null;
    const ext = (res.headers.get('content-type') ?? '').includes('png') ? '.png' : '.jpg';
    const file = tempFile(tempDir, ext);
    fs.writeFileSync(file, buf);
    return file;
  } catch {
    return null;
  }
}

/** ¿Es una URL? */
export function isUrl(s: string): boolean {
  return /^https?:\/\/\S+$/i.test(s.trim());
}

export type Platform = 'youtube' | 'tiktok' | 'instagram' | 'twitter';

/** Detectar de qué red es un enlace (o null si no es de las soportadas). */
export function detectPlatform(url: string): Platform | null {
  const u = url.trim().toLowerCase();
  if (/(youtube\.com|youtu\.be|music\.youtube\.com)/.test(u)) return 'youtube';
  if (/tiktok\.com/.test(u)) return 'tiktok';
  if (/instagram\.com/.test(u)) return 'instagram';
  if (/(twitter\.com|x\.com)/.test(u)) return 'twitter';
  return null;
}

/** Buscar en YouTube y devolver el mejor resultado (o null). Usa la cascata. */
export async function searchYouTube(query: string): Promise<YtInfo | null> {
  return searchYouTubeCascade(query);
}

/** Información (sin descargar) de cualquier enlace soportado por yt-dlp. */
export async function getInfo(url: string): Promise<YtInfo | null> {
  const { stdout } = await runYtDlpFor(
    ['--no-playlist', '--dump-json', '--no-warnings', url],
    url,
    60_000,
  );
  return parseYtJson(stdout);
}

/**
 * yt-dlp directo en un link de TikTok, UN solo intento y sin el getInfo
 * previo de 60 s. CON marca de agua: el yt-dlp 2026.12.12 no expone
 * ningún formato sin marca para TikTok actual (verificado en vivo
 * 2026-12-24: solo `download`, "Untested, watermarked", y play_addr con
 * marca). Último recurso de la cadena — el comando avisa al usuario.
 * Con `--impersonate chrome` (curl-cffi): la huella TLS de navegador es
 * la vía contra el 403 de datacenter (Render). Si el bin no trae
 * impersonation, se reintenta una vez sin ella y se registra en el log.
 * Timeout firme de 120 s (antes 240 s por intento x 3 alturas).
 */
export async function downloadTikTokViaYtDlp(
  url: string,
  tempDir: string,
  maxBytes: number = 50 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<{ file: string; title: string; duration: number | null }> {
  const token = runToken();
  const outTemplate = path.join(tempDir, `dl-${token}.%(ext)s`);
  const baseArgs = [
    '--no-playlist',
    '-f', 'bestvideo[height<=720]+bestaudio/best',
    '--merge-output-format', 'mp4',
    '--no-warnings',
    '-o', outTemplate,
    url,
  ];
  try {
    await runYtDlp(['--impersonate', 'chrome', ...baseArgs], 120_000, signal);
  } catch (err) {
    const msg = (err as Error).message;
    // El bin no trae curl-cffi: reintentar una vez sin impersonate.
    if (msg === 'IMPERSONATE_UNAVAILABLE' || /impersonat/i.test(msg)) {
      try {
        await runYtDlp(baseArgs, 120_000, signal);
      } catch (err2) {
        throw new Error(`YTDLP_FAIL: ${(err2 as Error).message.slice(0, 200)}`);
      }
    } else if (msg.startsWith('TIMEOUT')) {
      throw err;
    } else {
      throw new Error(`YTDLP_FAIL: ${msg.slice(0, 200)}`);
    }
  }
  const files = collectRunFiles(tempDir, token);
  if (files.length === 0) throw new Error('YTDLP_FAIL: sin archivo');
  const file = files[0];
  if (fs.statSync(file).size > maxBytes) {
    safeUnlink(file);
    throw new Error('TOO_BIG');
  }
  return { file, title: 'video de TikTok', duration: null };
}

export function tikTokYtDlpSource(): TikTokSource {
  return { name: 'yt-dlp', watermarked: true, fn: downloadTikTokViaYtDlp };
}

/** Cadena completa de TikTok: tikwm → Drummerduck (sin marca) → yt-dlp (con marca). */
export function tikTokChainSources(): TikTokSource[] {
  return [...defaultTikTokSources(), tikTokYtDlpSource()];
}

function runToken(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function collectRunFiles(tempDir: string, token: string): string[] {
  return fs
    .readdirSync(tempDir)
    .filter((f) => f.startsWith(`dl-${token}`))
    .map((f) => path.join(tempDir, f))
    .filter((f) => {
      try {
        return fs.statSync(f).isFile() && fs.statSync(f).size > 0;
      } catch {
        return false;
      }
    })
    .sort();
}

/**
 * Descargar solo el audio de un enlace (YouTube, etc.) como MP3.
 * Rechaza audios de más de 20 minutos para no bajar discos enteros.
 */
export async function downloadAudio(
  url: string,
  tempDir: string,
): Promise<{ file: string; title: string; duration: number | null }> {
  return withDownloadSlot(async () => {
    const info = await getInfo(url);
    if (info?.duration && info.duration > 20 * 60) {
      throw new Error('TOO_LONG');
    }
    const token = runToken();
    const outTemplate = path.join(tempDir, `dl-${token}.%(ext)s`);
    await runYtDlpFor(
      [
        '--no-playlist',
        '-f', 'bestaudio/best',
        '--extract-audio',
        '--audio-format', 'mp3',
        '--audio-quality', '0',
        '--no-warnings',
        '-o', outTemplate,
        url,
      ],
      url,
      180_000,
    );
    const files = collectRunFiles(tempDir, token).filter((f) => f.endsWith('.mp3'));
    if (files.length === 0) throw new Error('No conseguí sacar el audio de ese link.');
    const file = files[0];
    if (fs.statSync(file).size > MAX_SEND_AUDIO_BYTES) throw new Error('TOO_BIG');
    return { file, title: info?.title ?? 'audio', duration: info?.duration ?? null };
  });
}

export interface DownloadedVideo {
  file: string;
  title: string;
  duration: number | null;
}

/**
 * Descargar el video de un enlace, con altura máxima y tamaño máximo.
 * Si el mejor formato no cabe, prueba con alturas menores.
 */
export async function downloadVideo(
  url: string,
  tempDir: string,
  maxHeight = 720,
  maxBytes: number = 50 * 1024 * 1024,
): Promise<DownloadedVideo> {
  return withDownloadSlot(async () => {
    // TikTok: cadena con failover (tikwm → Drummerduck → yt-dlp) y cache.
    // Antes: un intento de tikwm y caída al yt-dlp con getInfo 60 s + 3
    // intentos x 240 s (~13 min en el peor caso, sin aviso).
    if (detectPlatform(url) === 'tiktok') {
      const dl = await downloadTikTokVideo(url, tempDir, maxBytes, {
        sources: tikTokChainSources(),
      });
      return { file: dl.file, title: dl.title, duration: dl.duration };
    }
    const info = await getInfo(url);
    if (!info) throw new Error('No conseguí leer ese link.');
    // Probar alturas de mayor a menor: si el archivo sale más grande que
    // maxBytes, se borra y se reintenta con menos calidad.
    // Si hay un formato combinado que quepa, se usa directo; si no, se baja
    // video+audio por separado y se mezclan (DASH).
    let lastError: Error | null = null;
    for (const h of [maxHeight, 480, 360]) {
      const formatId = pickFormat(info, maxBytes, h);
      const selector = formatId ?? `bestvideo[height<=${h}]+bestaudio/best`;
      const token = runToken();
      const outTemplate = path.join(tempDir, `dl-${token}.%(ext)s`);
      try {
        await runYtDlpFor(
          [
            '--no-playlist',
            '-f', selector,
            '--merge-output-format', 'mp4',
            '--no-warnings',
            '-o', outTemplate,
            url,
          ],
          url,
          240_000,
        );
      } catch (err) {
        lastError = err as Error;
        continue;
      }
      const files = collectRunFiles(tempDir, token);
      if (files.length === 0) continue;
      const file = files[0];
      if (fs.statSync(file).size > maxBytes) {
        safeUnlink(file);
        continue;
      }
      return { file, title: info.title, duration: info.duration ?? null };
    }
    if (lastError && !/TOO_BIG/.test(lastError.message)) throw lastError;
    throw new Error('TOO_BIG');
  });
}

/**
 * Descargar un medio genérico (TikTok, Instagram, X): video o fotos.
 * Devuelve todos los archivos bajados (un post de fotos de TikTok/IG trae varias imágenes).
 */
export async function downloadMedia(
  url: string,
  tempDir: string,
): Promise<{ files: string[]; title: string; watermarked?: boolean }> {
  return withDownloadSlot(async () => {
    // TikTok: cadena con failover (tikwm → Drummerduck → yt-dlp) y cache.
    const normalizedUrl = url.replace(/^https?:\/\/(www\.)?x\.com\//i, 'https://twitter.com/');
    if (detectPlatform(normalizedUrl) === 'tiktok') {
      const dl = await downloadTikTokVideo(normalizedUrl, tempDir, MAX_SEND_VIDEO_BYTES, {
        sources: tikTokChainSources(),
      });
      return { files: [dl.file], title: dl.title, watermarked: dl.watermarked };
    }
    // x.com se atasca en este proxy; twitter.com funciona: normalizar.
    const info = await getInfo(normalizedUrl);
    const token = runToken();
    const outTemplate = path.join(tempDir, `dl-${token}-%(autonumber)03d.%(ext)s`);
    await runYtDlpFor(
      [
        '--no-playlist',
        '-f', 'bestvideo+bestaudio/best',
        '--merge-output-format', 'mp4',
        '--no-warnings',
        '-o', outTemplate,
        normalizedUrl,
      ],
      normalizedUrl,
      240_000,
    );
    const files = collectRunFiles(tempDir, token);
    if (files.length === 0) throw new Error('No conseguí bajar nada de ese link.');
    for (const f of files) {
      if (fs.statSync(f).size > MAX_SEND_VIDEO_BYTES) throw new Error('TOO_BIG');
    }
    return { files, title: info?.title ?? 'video' };
  });
}
