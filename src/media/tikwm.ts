import fs from 'fs';
import { tempFile } from '../utils/files';

/**
 * LOTE 7 — TikTok SIN marca de agua, de verdad (API pública tikwm).
 *
 * ACHADO AO VIVO 2026-12-23: o fix anterior ("preferir formatos
 * download_addr" em ytdlp.ts) NÃO funciona — o yt-dlp 2026.12.12 NÃO expõe
 * nenhum formato download_addr para vídeos TikTok atuais (só h264_540p com
 * marca, play 1080p e bytevc1) e o vídeo baixado TEM a marca d'água.
 *
 * Rota nova: API pública gratuita tikwm (https://www.tikwm.com/api/?url=),
 * sem chave e sem login. Ela devolve `play` (vídeo SEM marca d'água),
 * `wmplay` (COM marca) e `hdplay` (SEM marca, em HD, quando existe).
 * Verificado ao vivo em 2026-12-23 com 3 vídeos públicos diferentes:
 * os quadros extraídos com ffmpeg NÃO têm logo do TikTok nem @usuário.
 * (A marca "Smooke Cut" que aparece num dos vídeos é do próprio editor do
 * vídeo, gravada no conteúdo — não é a marca d'água do TikTok.)
 *
 * Se o tikwm falhar, o chamador cai de volta para o yt-dlp (que baixa COM
 * marca d'água — e o bot avisa isso, nunca finge que tirou a marca).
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

/** Parse puro da resposta JSON do tikwm. Null se não for um vídeo válido. */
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

/** Pergunta ao tikwm qual é o vídeo sem marca. Null se a API falhar. */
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
 * Baixa o vídeo do TikTok SEM marca d'água via tikwm.
 * Prefere `hdplay` (HD sem marca) e cai para `play` (sem marca).
 * Lança Error('TIKWM_FAIL') se a API não responder ou o arquivo sair vazio,
 * e Error('TOO_BIG') se passar de maxBytes.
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

/** Nome do arquivo baixado (só para depuração). */
export function tikwmApiUrl(url: string): string {
  return `${TIKWM_API}${encodeURIComponent(url)}`;
}
