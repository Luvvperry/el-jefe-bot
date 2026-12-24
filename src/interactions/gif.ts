import type { GifApi, InteractionAction } from './actions';
import {
  fetchGifUrlFromApi as fetchFromApi,
  getGif,
  type FetchFn,
  type GifPair,
} from '../media/gifs';

/**
 * LOTE 5 — GIFs de interacciones.
 * La lógica vive en src/media/gifs.ts (fetch + caché en disco +
 * respaldo); aquí solo se adapta la acción al par primaria/respaldo.
 * Si ninguna API responde y no hay caché, retorna null y el comando
 * avisa — nunca se manda un texto fingiendo que es un GIF.
 */

function pairOf(action: InteractionAction): GifPair {
  return {
    primary: { api: action.api, category: action.category },
    fallback: { api: action.fallbackApi, category: action.fallbackCategory },
  };
}

/** Pide la URL de un GIF a una de las APIs. Null si falla. */
export async function fetchGifUrlFromApi(
  api: GifApi,
  category: string,
  fetchImpl?: FetchFn,
): Promise<string | null> {
  return fetchFromApi(api, category, fetchImpl ?? fetch);
}

/** URL del GIF para la acción: primaria primero, respaldo si falla. */
export async function fetchGifUrl(action: InteractionAction, fetchImpl?: FetchFn): Promise<string | null> {
  const pair = pairOf(action);
  const primary = await fetchFromApi(pair.primary.api, pair.primary.category, fetchImpl ?? fetch);
  if (primary) return primary;
  if (pair.fallback.api !== pair.primary.api || pair.fallback.category !== pair.primary.category) {
    return fetchFromApi(pair.fallback.api, pair.fallback.category, fetchImpl ?? fetch);
  }
  return null;
}

/**
 * Descarga el GIF de la acción y lo devuelve como Buffer.
 * Usa el caché en disco de src/media/gifs.ts; si la red falla y hay
 * un GIF en caché (aunque esté vencido), lo usa antes de rendirse.
 * Null si no hay GIF por ningún lado.
 */
export async function downloadGif(
  action: InteractionAction,
  opts?: { fetchImpl?: FetchFn; useCache?: boolean },
): Promise<Buffer | null> {
  return getGif(pairOf(action), opts);
}
