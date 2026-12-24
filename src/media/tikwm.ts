import fs from 'fs';
import { tempFile } from '../utils/files';

/**
 * LOTE 7 — TikTok SIN marca de agua, de verdad (API pública tikwm).
 *
 * ACHADO EN VIVO 2026-12-23: el fix anterior ("preferir formatos
 * download_addr" en ytdlp.ts) NO funciona — el yt-dlp 2026.12.12 NO expõe
 * ningún formato download_addr para videos TikTok actuales (solo h264_540p con
 * marca, play 1080p y bytevc1) y el video baixado TIENE la marca d'agua.
 *
 * Rota nueva: API pública gratuita tikwm (https://www.tikwm.com/api/?url=),
 * sin llave y sin login. Ella devuelve `play` (video SIN marca d'agua),
 * `wmplay` (CON marca) e `hdplay` (SIN marca, en HD, cuando existe).
 * Verificado en vivo en 2026-12-23 con 3 videos públicos diferentes:
 * los quadros extraídos con ffmpeg NO tienen logo del TikTok ni @usuario.
 * (La marca "Smooke Cut" que aparece en un de los videos es del propio editor del
 * video, gravada en el conteúdo — no es la marca d'agua del TikTok.)
 *
 * Se el tikwm falhar, el chamador cae de vuelve para el yt-dlp (que baja CON
 * marca d'agua — y el bot avisa eso, nunca finge que sacó la marca).
 */

export const TIKWM_API = 'https://www.tikwm.com/api/?url=';
const FETCH_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

export interface TikwmVideo {
  play: string;
  wmplay: string | null;
  hdplay: string | null;
  title: string;
  duration: number | null;
  author: string | null;
}

/** Parse puro de la respuesta JSON del tikwm. Null se no for un video válido. */
export function parseTikwmResponse(json: unknown): TikwmVideo | null {
  if (!json || typeof json !== 'object') return null;
  const root = json as { code?: unknown; data?: unknown };
  if (root.code !== 0) return null;
  const d = root.data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object') return null;
  const play = d.play;
  if (typeof play !== 'string' || !play.startsWith('https://')) return null;
  const hdplay = typeof d.hdplay === 'string' && d.hdplay.startsWith('https://') ? d.hdplay : null;
  const wmplay = typeof d.wmplay === 'string' && d.wmplay.startsWith('https://') ? d.wmplay : null;
  const author = d.author as { nickname?: unknown; unique_id?: unknown } | undefined;
  const authorName =
    typeof author?.unique_id === 'string'
      ? author.unique_id
      : typeof author?.nickname === 'string'
        ? author.nickname
        : null;
  return {
    play,
    wmplay,
    hdplay,
    title: typeof d.title === 'string' ? d.title : 'video de TikTok',
    duration: typeof d.duration === 'number' ? d.duration : null,
    author: authorName,
  };
}

/** Pregunta al tikwm cuál es el video sin marca. Null se la API falhar. */
export async function fetchTikwmInfo(url: string): Promise<TikwmVideo | null> {
  try {
    const res = await fetch(`${TIKWM_API}${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return parseTikwmResponse(await res.json());
  } catch {
    return null;
  }
}

/**
 * Baja el video del TikTok SIN marca d'agua veía tikwm.
 * Prefere `hdplay` (HD sin marca) y cae para `play` (sin marca).
 * Lança Error('TIKWM_FAIL') se la API no responder o el archivo salir vacío,
 * y Error('TOO_BIG') se pasar de maxBytes.
 */
export async function downloadTikTokNoWatermark(
  url: string,
  tempDir: string,
  maxBytes: number = 64 * 1024 * 1024,
): Promise<{ file: string; title: string; duration: number | null }> {
  const info = await fetchTikwmInfo(url);
  if (!info) throw new Error('TIKWM_FAIL');
  const videoUrl = info.hdplay ?? info.play;
  const out = tempFile(tempDir, '.mp4');
  let res: Response;
  try {
    res = await fetch(videoUrl, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0' },
    });
  } catch {
    throw new Error('TIKWM_FAIL');
  }
  if (!res.ok || !res.body) {
    throw new Error('TIKWM_FAIL');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) throw new Error('TIKWM_FAIL');
  if (buf.length > maxBytes) throw new Error('TOO_BIG');
  fs.writeFileSync(out, buf);
  return { file: out, title: info.title, duration: info.duration };
}

/** Nombre del archivo baixado (solo para depuração). */
export function tikwmApiUrl(url: string): string {
  return `${TIKWM_API}${encodeURIComponent(url)}`;
}
