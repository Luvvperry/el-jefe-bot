import { tempFile, downloadUrlToFile, withTimeout } from '../utils/files';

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
const FETCH_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
/** Reintentos de la consulta de info: el tikwm falla de forma intermitente
 * (verificado en vivo 2026-12-24: un video devolvió NULL y 1 minuto después
 * OK con la misma URL). Sin reintento, esa falla caía directo al yt-dlp
 * lento y con marca — de ahí el "a veces funciona, a veces trava". */
export const TIKWM_INFO_ATTEMPTS = 3;
const TIKWM_INFO_BACKOFF_MS = [600, 1_500];

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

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

/** Un intento de preguntar al tikwm cuál es el video sin marca. Null si falla. */
async function fetchTikwmInfoOnce(url: string): Promise<TikwmVideo | null> {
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
 * Pregunta al tikwm cuál es el video sin marca. Reintenta hasta
 * TIKWM_INFO_ATTEMPTS veces con backoff: la API falla de forma
 * intermitente y un solo intento desperdiciaba la fuente más rápida.
 * Null solo si todos los intentos fallan.
 */
export async function fetchTikwmInfo(url: string): Promise<TikwmVideo | null> {
  for (let attempt = 0; attempt < TIKWM_INFO_ATTEMPTS; attempt++) {
    const info = await fetchTikwmInfoOnce(url);
    if (info) return info;
    if (attempt < TIKWM_INFO_ATTEMPTS - 1) await sleep(TIKWM_INFO_BACKOFF_MS[attempt] ?? 1_500);
  }
  return null;
}

/**
 * Baja el video del TikTok SIN marca d'agua veía tikwm.
 * Prefere `hdplay` (HD sin marca) y cae para `play` (sin marca).
 * Descarga por streaming (antes `arrayBuffer()` cargaba el archivo entero
 * en memoria) con timeout firme de 90 s por intento.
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
  try {
    const bytes = await withTimeout(
      downloadUrlToFile(videoUrl, out, { timeoutMs: DOWNLOAD_TIMEOUT_MS, maxBytes }),
      DOWNLOAD_TIMEOUT_MS + 5_000,
      'download',
    );
    if (bytes === 0) throw new Error('TIKWM_FAIL');
  } catch (err) {
    if (err instanceof Error && err.message === 'TOO_BIG') throw err;
    throw new Error('TIKWM_FAIL');
  }
  return { file: out, title: info.title, duration: info.duration };
}

/** Nombre del archivo baixado (solo para depuração). */
export function tikwmApiUrl(url: string): string {
  return `${TIKWM_API}${encodeURIComponent(url)}`;
}
