/**
 * LOTE 7 — /buscapack: buscar packs de stickers do Sticker.ly.
 *
 * HONESTIDADE VERIFICADA AO VIVO 2026-12-23: o Sticker.ly NÃO tem API
 * pública sem chave que funcione deste servidor:
 * - api.sticker.ly/v1/stickerpack/search, /v1/search, /v1/stickerpack/trending
 *   e /v1/stickerpacks/search → todos devolvem {"error":{"errorCode":"404"}}.
 * - sticker.ly/api/search, /api/stickerpack/search, /api/pack/search → 404.
 * - /api/home/proposal existe mas é POST (405 no GET) e não documentado.
 * - O site sticker.ly/s/<termo> redireciona para a home (SPA sem
 *   resultados no servidor) e a busca do Bing não devolveu links de packs.
 *
 * Por isso a busca usa o RSS do Bing (`site:sticker.ly/s`) e só devolve
 * links REAIS encontrados na resposta — nunca inventa um link de pack.
 * Se não achar nada, o comando diz isso claramente e manda buscar no app.
 */

export interface StickerPackResult {
  title: string;
  url: string;
}

const FETCH_TIMEOUT_MS = 15_000;

/** Parse puro do RSS do Bing: só links https://sticker.ly/s/<código>. */
export function parseBingRss(xml: string): StickerPackResult[] {
  const out: StickerPackResult[] = [];
  const seen = new Set<string>();
  // Cada <item> tem <title> e <link>; o link do pack é sticker.ly/s/XXXX.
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
