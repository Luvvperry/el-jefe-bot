import { tempFile, downloadUrlToFile, withTimeout, tiktokCdnHeaders, BROWSER_USER_AGENT, DownloadError } from '../utils/files';
import { getLogger } from '../utils/logger';

const log = getLogger();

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

/**
 * Última tentativa à API tikwm (para o log estruturado por fonte):
 * code da API (0 = ok), HTTP status e ms. Atualizado por
 * fetchTikwmInfoOnce; null se a API nunca foi chamada neste processo.
 */
export interface TikwmApiAttempt {
  code: number | null;
  httpStatus: number | null;
  ms: number;
}

export let lastTikwmApiAttempt: TikwmApiAttempt | null = null;

/**
 * Cookie `ttwid` do TikTok (porta 1 do 403 de datacenter): o CDN exige
 * Referer + UA de navegador + essa cookie. Warm-up: um GET em
 * https://www.tiktok.com/ e reaproveitar o `set-cookie`. Cache em
 * memória por 1 h; se o warm-up falhar, segue sem cookie (não quebra
 * a cadeia). Nunca lança.
 */
let ttwidCookie: string | null = null;
let ttwidFetchedAt = 0;
const TTWID_TTL_MS = 60 * 60 * 1000;

export async function warmUpTikTokCookie(signal?: AbortSignal): Promise<string | null> {
  if (ttwidCookie && Date.now() - ttwidFetchedAt < TTWID_TTL_MS) return ttwidCookie;
  try {
    const res = await fetch('https://www.tiktok.com/', {
      // 10 s próprios + o signal da cadeia (sem combinar, o warm-up
      // poderia travar até o timeout da fonte inteira).
      signal: signal
        ? AbortSignal.any([AbortSignal.timeout(10_000), signal])
        : AbortSignal.timeout(10_000),
      headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'text/html,*/*' },
    });
    const setCookie = res.headers.get('set-cookie') ?? '';
    const m = setCookie.match(/ttwid=([^;]+)/);
    if (m) {
      ttwidCookie = m[1];
      ttwidFetchedAt = Date.now();
      return ttwidCookie;
    }
  } catch {
    /* sem cookie: a cadeia segue igual, só com mais chance de 403 */
  }
  return ttwidCookie;
}

/** Headers de navegador para baixar do CDN do TikTok (com ttwid se houver). */
export async function tiktokDownloadHeaders(signal?: AbortSignal): Promise<Record<string, string>> {
  const ttwid = await warmUpTikTokCookie(signal);
  return tiktokCdnHeaders(ttwid ? `ttwid=${ttwid}` : null);
}

/** Un intento de preguntar al tikwm cuál es el video sin marca. Null si falla. */
async function fetchTikwmInfoOnce(url: string, signal?: AbortSignal): Promise<TikwmVideo | null> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${TIKWM_API}${encodeURIComponent(url)}`, {
      signal: signal
        ? AbortSignal.any([AbortSignal.timeout(FETCH_TIMEOUT_MS), signal])
        : AbortSignal.timeout(FETCH_TIMEOUT_MS),
      // O UA da chamada à API NÃO muda (EL-JEFE-Bot/1.0 funciona nela;
      // a API é permissiva e um UA de navegador não aporta nada).
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', Accept: 'application/json' },
    });
    if (!res.ok) {
      lastTikwmApiAttempt = { code: null, httpStatus: res.status, ms: Date.now() - t0 };
      return null;
    }
    const json = (await res.json()) as { code?: unknown };
    lastTikwmApiAttempt = {
      code: typeof json.code === 'number' ? json.code : null,
      httpStatus: res.status,
      ms: Date.now() - t0,
    };
    return parseTikwmResponse(json);
  } catch {
    lastTikwmApiAttempt = { code: null, httpStatus: null, ms: Date.now() - t0 };
    return null;
  }
}

/**
 * Pregunta al tikwm cuál es el video sin marca. Reintenta hasta
 * TIKWM_INFO_ATTEMPTS veces con backoff: la API falla de forma
 * intermitente y un solo intento desperdiciaba la fuente más rápida.
 * Null solo si todos los intentos fallan.
 */
export async function fetchTikwmInfo(url: string, signal?: AbortSignal): Promise<TikwmVideo | null> {
  for (let attempt = 0; attempt < TIKWM_INFO_ATTEMPTS; attempt++) {
    const info = await fetchTikwmInfoOnce(url, signal);
    if (info) return info;
    if (signal?.aborted) return null;
    if (attempt < TIKWM_INFO_ATTEMPTS - 1) await sleep(TIKWM_INFO_BACKOFF_MS[attempt] ?? 1_500);
  }
  return null;
}

/**
 * Baja el video del TikTok SIN marca d'agua veía tikwm.
 * Prefere `hdplay` (HD sin marca) y cae para `play` (sin marca).
 * Descarga por streaming (antes `arrayBuffer()` cargaba el archivo entero
 * en memoria) con timeout firme de 90 s por intento.
 * El MP4 baja con headers de navegador (UA Chrome + Referer tiktok.com +
 * cookie `ttwid` com warm-up): el CDN bloquea UAs de bot con 403,
 * sobre todo desde IP de datacenter (Render).
 * Lança Error('TIKWM_FAIL') se la API no responder o el archivo salir vacío,
 * y Error('TOO_BIG') se pasar de maxBytes. Cada tentativa registra
 * fuente / code da API / HTTP status / ms / bytes en el log estructurado.
 */
export async function downloadTikTokNoWatermark(
  url: string,
  tempDir: string,
  maxBytes: number = 64 * 1024 * 1024,
  signal?: AbortSignal,
): Promise<{ file: string; title: string; duration: number | null }> {
  const t0 = Date.now();
  const info = await fetchTikwmInfo(url, signal);
  if (!info) {
    const a = lastTikwmApiAttempt;
    log.warn(
      { source: 'tikwm', apiCode: a?.code ?? null, httpStatus: a?.httpStatus ?? null, ms: Date.now() - t0, bytes: 0 },
      'TikTok: fuente tikwm falló (API sin respuesta válida)',
    );
    throw new Error('TIKWM_FAIL');
  }
  const videoUrl = info.hdplay ?? info.play;
  const out = tempFile(tempDir, '.mp4');
  try {
    const headers = await tiktokDownloadHeaders(signal);
    const bytes = await withTimeout(
      downloadUrlToFile(videoUrl, out, { timeoutMs: DOWNLOAD_TIMEOUT_MS, maxBytes, headers, signal }),
      DOWNLOAD_TIMEOUT_MS + 5_000,
      'download',
    );
    if (bytes === 0) throw new Error('TIKWM_FAIL');
    const a = lastTikwmApiAttempt;
    log.info(
      { source: 'tikwm', apiCode: a?.code ?? null, httpStatus: a?.httpStatus ?? null, ms: Date.now() - t0, bytes },
      'TikTok: fuente tikwm OK',
    );
    return { file: out, title: info.title, duration: info.duration };
  } catch (err) {
    if (err instanceof Error && err.message === 'TOO_BIG') throw err;
    const a = lastTikwmApiAttempt;
    const detail = err instanceof DownloadError
      ? { httpStatus: err.httpStatus ?? null, code: err.code }
      : { httpStatus: null, code: err instanceof Error ? err.message : 'UNKNOWN' };
    log.warn(
      { source: 'tikwm', apiCode: a?.code ?? null, ...detail, ms: Date.now() - t0, bytes: 0 },
      'TikTok: fuente tikwm falló (download del CDN)',
    );
    throw new Error('TIKWM_FAIL');
  }
}

/** Nombre del archivo baixado (solo para depuração). */
export function tikwmApiUrl(url: string): string {
  return `${TIKWM_API}${encodeURIComponent(url)}`;
}
