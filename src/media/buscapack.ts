/**
 * LOTE 7 — /buscapack: buscar packs de stickers do Sticker.ly.
 *
 * HONESTIDADE VERIFICADA EN VIVO 2026-12-23: el Sticker.ly No tiene API
 * pública sin llave que funcione de este servidor:
 * - api.sticker.ly/v1/stickerpack/search, /v1/search, /v1/stickerpack/trending
 *   e /v1/stickerpacks/search → todos devolvem {"error":{"errorCode":"404"}}.
 * - sticker.ly/api/search, /api/stickerpack/search, /api/pack/search → 404.
 * - /api/home/proposal existe pero es POST (405 en el GET) y no documentado.
 * - El site sticker.ly/s/<termo> redireciona para la home (SPA sin
 *   resultados en el servidor) y la busca del Bing no devolveu links de packs.
 *
 * Por eso la busca usa el RSS del Bing (`site:sticker.ly/s`) y solo devuelve
 * links REAIS encontrados en la respuesta — nunca inventa un link de pack.
 * Se no encontrar nada, el comando dice eso claramente y manda buscar en el app.
 */

export interface StickerPackResult {
  title: string;
  url: string;
}

const FETCH_TIMEOUT_MS = 15_000;

/** Parse puro del RSS del Bing: solo links https://sticker.ly/s/<código>. */
export function parseBingRss(xml: string): StickerPackResult[] {
  const out: StickerPackResult[] = [];
  const seen = new Set<string>();
  // Cada <item> tiene <title> e <link>; el link del pack es sticker.ly/s/XXXX.
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  for (const item of items) {
    const linkMatch = item.match(/<link>([^<]+)<\/link>/i);
    const titleMatch = item.match(/<title>([^<]*)<\/title>/i);
    if (!linkMatch) continue;
    const url = linkMatch[1].trim().replace(/&amp;/g, '&');
    const m = url.match(/^https?:\/\/(www\.)?sticker\.ly\/s\/([A-Za-z0-9_-]+)\/?(\?.*)?$/);
    if (!m) continue;
    const clean = `https://sticker.ly/s/${m[2]}`;
    if (seen.has(clean)) continue;
    seen.add(clean);
    const rawTitle = (titleMatch?.[1] ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
    out.push({ title: rawTitle || 'Pack de stickers', url: clean });
    if (out.length >= 5) break;
  }
  return out;
}

/** Busca packs no Bing RSS. Null se a busca falhar. */
export async function searchStickerPacks(term: string): Promise<StickerPackResult[] | null> {
  const q = encodeURIComponent(`site:sticker.ly/s ${term} sticker pack`);
  const url = `https://www.bing.com/search?q=${q}&format=rss`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
    });
    if (!res.ok) return null;
    return parseBingRss(await res.text());
  } catch {
    return null;
  }
}
