import type { GifApi, InteractionAction } from './actions';

/**
 * LOTE 5 — GIFs de interacciones.
 * Primaria: nekos.best (sin clave, verificada en vivo).
 * Respaldo: otakugifs.xyz (sin clave, https://api.otakugifs.xyz/gif?reaction={categoria}).
 * Si ninguna API responde, se devuelve null y el comando avisa — nunca se
 * manda un texto fingiendo que es un GIF.
 * (waifu.pics no se usa: su web tiene reto anti-bot y api.waifu.pics
 * devolvió "empty reply" desde este servidor el 2026-12-23.)
 */

const NEKOS_BASE = 'https://nekos.best/api/v2';
const OTAKU_BASE = 'https://api.otakugifs.xyz/gif?reaction=';
const FETCH_TIMEOUT_MS = 8_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;

/** Pide la URL de un GIF a una de las APIs. Null si falla. */
export async function fetchGifUrlFromApi(api: GifApi, category: string): Promise<string | null> {
  const url = api === 'nekos' ? `${NEKOS_BASE}/${category}` : `${OTAKU_BASE}${category}`;
  try {
    const res = await fetch(url, {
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

/** URL del GIF para la acción: primaria primero, respaldo si falla. */
export async function fetchGifUrl(action: InteractionAction): Promise<string | null> {
  const primary = await fetchGifUrlFromApi(action.api, action.category);
  if (primary) return primary;
  if (action.fallbackApi !== action.api || action.fallbackCategory !== action.category) {
    return fetchGifUrlFromApi(action.fallbackApi, action.fallbackCategory);
  }
  return null;
}

/**
 * Descarga el GIF de la acción y lo devuelve como Buffer.
 * Verifica que la respuesta sea una imagen (GIF) y tenga contenido real.
 * Null si ninguna API responde o la descarga falla.
 */
export async function downloadGif(action: InteractionAction): Promise<Buffer | null> {
  const url = await fetchGifUrl(action);
  if (!url) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('image')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1_000) return null;
    return buf;
  } catch {
    return null;
  }
}
