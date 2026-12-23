import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { safeUnlink } from '../utils/files';
import { downloadTikTokNoWatermark } from './tikwm';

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

async function runYtDlp(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(ytDlpPath(), args, {
      timeout: timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
      env: process.env,
    });
    return { stdout, stderr };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string; killed?: boolean; code?: number };
    if (e.killed) throw new Error('La descarga tardó demasiado, wey. Inténtalo con algo más corto.');
    const detail = (e.stderr || e.stdout || e.message || '').trim().slice(0, 300);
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

/** Buscar en YouTube y devolver el primer resultado (o null). */
export async function searchYouTube(query: string): Promise<YtInfo | null> {
  const target = `ytsearch1:${query}`;
  const { stdout } = await runYtDlpFor(
    ['--no-playlist', '--dump-json', '--no-warnings', target],
    target,
    45_000,
  );
  return parseYtJson(stdout);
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
    if (files.length === 0) throw new Error('No pude sacar el audio de ese enlace, wey.');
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
    // TikTok: primeiro o tikwm (SEM marca d'água). O yt-dlp 2026.12.12 não
    // expõe formato sem marca (verificado ao vivo 2026-12-23) — se o
    // tikwm falhar, cai para o yt-dlp (que baixa COM marca) em vez de falhar.
    if (detectPlatform(url) === 'tiktok') {
      try {
        const noWm = await downloadTikTokNoWatermark(url, tempDir, maxBytes);
        return { file: noWm.file, title: noWm.title, duration: noWm.duration };
      } catch (err) {
        if (err instanceof Error && err.message === 'TOO_BIG') throw err;
        // TIKWM_FAIL: seguir para o yt-dlp abaixo.
      }
    }
    const info = await getInfo(url);
    if (!info) throw new Error('No pude leer ese enlace, wey.');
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
): Promise<{ files: string[]; title: string }> {
  return withDownloadSlot(async () => {
    // TikTok: primeiro o tikwm (SEM marca d'água) — ver downloadVideo.
    // Se falhar, cai para o yt-dlp (COM marca) em vez de falhar.
    const normalizedUrl = url.replace(/^https?:\/\/(www\.)?x\.com\//i, 'https://twitter.com/');
    if (detectPlatform(normalizedUrl) === 'tiktok') {
      try {
        const noWm = await downloadTikTokNoWatermark(normalizedUrl, tempDir, MAX_SEND_VIDEO_BYTES);
        return { files: [noWm.file], title: noWm.title };
      } catch (err) {
        if (err instanceof Error && err.message === 'TOO_BIG') throw err;
        // TIKWM_FAIL: seguir para o yt-dlp abaixo.
      }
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
    if (files.length === 0) throw new Error('No pude bajar nada de ese enlace, wey.');
    for (const f of files) {
      if (fs.statSync(f).size > MAX_SEND_VIDEO_BYTES) throw new Error('TOO_BIG');
    }
    return { files, title: info?.title ?? 'video' };
  });
}
