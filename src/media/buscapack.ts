/**
 * LOTE 7 — /buscapack: buscar packs de stickers do Sticker.ly E MANDAR
 * os stickers direto no WhatsApp (estilo FMA: toca para salvar).
 *
 * INVESTIGAÇÃO 2026-12-24, feita da rede deste sandbox (IP de datacenter
 * Cloudflare, mesmo perfil de rede do Render):
 *
 * PACK (funciona, testado de verdade):
 * - A página do pack (https://sticker.ly/s/<CÓDIGO>) é HTML no servidor e
 *   traz as imagens do pack em <ul id="content_images">: a página só mostra
 *   9 stickers (prévia — o número no caminho da imagem é o total do pack,
 *   ex. /31/). O .webp listado na página dá 404; o .png do mesmo arquivo
 *   baixa normal (512x512) — o próprio <img> tem onerror para o .png.
 * - O download de stickerly.pstatic.net funciona deste IP com User-Agent
 *   de navegador, sem login.
 *
 * BUSCA POR NOME (parcial — ler com atenção):
 * - Naver (search.naver.com) é o único buscador que responde deste IP e
 *   devolve links sticker.ly/s/. Google/Brave dão 429, DuckDuckGo vem
 *   vazio, Yahoo falha, Ecosia/Mojeek/Qwant dão 403, SearXNG cai no
 *   antibot, Yandex pede captcha, Bing (HTML e RSS, EN e pt-BR) não devolve
 *   NENHUM link sticker.ly, sticker.fan é bloqueado pelo Cloudflare, e a
 *   API do app (POST api.sticker.ly/v3.1/sticker/search) dá 500 em qualquer
 *   keyword. A API pública do Sticker.ly não existe (tudo 404).
 * - O Naver devolve poucos resultados e às vezes errados (ex.: "Vecinos"
 *   para "Cristiano Ronaldo") — por isso o TÍTULO do pack é verificado
 *   contra o termo antes de mandar qualquer sticker. Se nenhum título
 *   bater, o comando diz que não achou e pede o link do pack. Nunca
 *   inventa pack nem manda pack errado.
 * - Jeito garantido de achar qualquer pack: colar o link ou o código
 *   (/buscapack https://sticker.ly/s/4B9HDU ou /buscapack 4B9HDU).
 */

import sharp from 'sharp';
import { buildWhatsAppStickerMeta, injectWhatsAppExif, MAX_PLAIN_STATIC_WEBP_BYTES } from 'wa-sound-sticker';
import { imageToSticker } from '../stickers/image';

export interface StickerPackResult {
  title: string;
  url: string;
}

export interface ResolvedPack {
  code: string;
  title: string;
  author: string | null;
  /** Total de stickers do pack (número no caminho da imagem), se der para ler. */
  total: number | null;
  url: string;
  /** URLs PNG diretas dos stickers visíveis na página (máx. 9). */
  imageUrls: string[];
}

/** Nome do pack no EXIF: o Instagram do usuário. */
export const BUSCAPACK_PACK_NAME = '@goatxav';
/** Quantos stickers mandar por vez (a página do pack só mostra 9). */
export const MAX_STICKERS_PER_SEND = 10;

const FETCH_TIMEOUT_MS = 15_000;
const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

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

/**
 * Busca packs no Bing RSS. Null se a busca falhar.
 * @deprecated O Bing não devolve links sticker.ly deste servidor (verificado
 * 2026-12-24 em EN e pt-BR, HTML e RSS). Mantido só para compatibilidade com
 * os testes; o comando usa a busca do Naver (searchPackCodes).
 */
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

/**
 * Extrai o código do pack de um link sticker.ly/s/<CÓDIGO> ou do código puro.
 * O código puro só vale se tiver dígito ou maiúscula: uma palavra de 6
 * letras minúsculas ("naruto") é nome de busca, não código.
 */
export function extractPackCode(input: string): string | null {
  const m = input.match(/sticker\.ly\/s\/([A-Za-z0-9]{6})\b/i);
  if (m) return m[1];
  const bare = input.trim();
  if (/^[A-Za-z0-9]{6}$/.test(bare) && /[0-9A-Z]/.test(bare)) return bare;
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

/**
 * Parse puro da página do pack: título (og:title), autor e as imagens do
 * pack. Só entram as imagens cujo caminho tem /<CÓDIGO>/ — as do "TOP
 * STICKERS" (packs relacionados) ficam fora. O .webp da página dá 404, por
 * isso a URL guardada é o .png do mesmo arquivo (o fallback do onerror).
 */
export function parsePackPage(html: string, code: string): ResolvedPack | null {
  const ogTitle = html.match(/property="og:title"\s+content="([^"]*)"/i);
  let title = ogTitle ? decodeEntities(ogTitle[1]) : '';
  if (!title) {
    const t = html.match(/<title>([^<]*)<\/title>/i);
    title = t ? decodeEntities(t[1]).replace(/\s*-\s*Sticker\.ly\s*$/i, '') : '';
  }
  if (!title) return null;

  const authorMatch = html.match(/class="sticker_author">([^<]*)</i);
  const author = authorMatch ? decodeEntities(authorMatch[1]) || null : null;

  const seen = new Set<string>();
  const imageUrls: string[] = [];
  let total: number | null = null;
  const re = /https:\/\/stickerly\.pstatic\.net\/sticker_pack\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+)\/(\d+)\/[A-Za-z0-9_.\-]+\.webp/gi;
  for (const m of html.matchAll(re)) {
    if (m[1] !== code) continue;
    if (total === null) {
      const n = Number(m[2]);
      if (Number.isFinite(n) && n > 0) total = n;
    }
    const png = m[0].replace(/\.webp$/i, '.png');
    if (!seen.has(png)) {
      seen.add(png);
      imageUrls.push(png);
    }
  }
  if (imageUrls.length === 0) return null;
  return { code, title, author, total, url: `https://sticker.ly/s/${code}`, imageUrls };
}

/** Parse puro dos resultados do Naver: códigos de pack em ordem, sem repetir. */
export function parseNaverResults(html: string, max = 5): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/sticker\.ly\/s\/([A-Za-z0-9]{6})\b/gi)) {
    const code = m[1];
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Busca códigos de pack no Naver. Null se a busca falhar (rede/HTTP).
 * O Naver é o único buscador que devolve links sticker.ly deste IP.
 */
export async function searchPackCodes(term: string): Promise<string[] | null> {
  const q = encodeURIComponent(`sticker.ly ${term}`);
  const url = `https://search.naver.com/search.naver?query=${q}`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) return null;
    return parseNaverResults(await res.text());
  } catch {
    return null;
  }
}

function normalizeWords(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3);
}

/**
 * O título do pack tem que conter todas as palavras relevantes do termo.
 * Evita mandar pack errado (o Naver devolve packs cujo texto relacionado
 * bate com o termo, mas o título não).
 */
export function titleMatches(term: string, title: string): boolean {
  const termWords = normalizeWords(term);
  const titleNorm = ` ${normalizeWords(title).join(' ')} `;
  if (termWords.length === 0) {
    const t = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    return t.length > 0 && titleNorm.includes(` ${t} `);
  }
  return termWords.every((w) => titleNorm.includes(` ${w} `));
}

/** Baixa a página do pack e resolve título + imagens. Null se falhar ou se não tiver stickers. */
export async function fetchPack(code: string): Promise<ResolvedPack | null> {
  const url = `https://sticker.ly/s/${code}`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) return null;
    return parsePackPage(await res.text(), code);
  } catch {
    return null;
  }
}

/**
 * Busca por nome: Naver → candidatos → primeiro cujo título bate com o
 * termo. Null se nada bater (nunca devolve pack com título diferente).
 * Lança só se a busca em si falhar (rede) — o handler distingue.
 */
export async function findPackByName(term: string): Promise<ResolvedPack | null> {
  const codes = await searchPackCodes(term);
  if (codes === null) throw new Error('SEARCH_FAILED');
  for (const code of codes.slice(0, 3)) {
    const pack = await fetchPack(code);
    if (pack && titleMatches(term, pack.title)) return pack;
  }
  return null;
}

/**
 * Baixa a imagem de um sticker do pack (PNG; cai para o .webp se o PNG
 * falhar). Null se não for imagem ou se passar do tamanho.
 */
export async function downloadPackImage(pngUrl: string, packUrl: string): Promise<Buffer | null> {
  const candidates = [pngUrl, pngUrl.replace(/\.png$/i, '.webp')];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': BROWSER_UA, Referer: packUrl, Accept: 'image/*' },
      });
      if (!res.ok) continue;
      const type = res.headers.get('content-type') ?? '';
      if (!type.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024 || buf.length > MAX_IMAGE_BYTES) continue;
      return buf;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Imagem do pack → sticker WebP 512x512 de verdade, com EXIF de pack
 * "@goatxav" (o WhatsApp mostra esse nome no pack do sticker).
 * Recomprime se passar do teto do WhatsApp para sticker estático (98 KB).
 */
export async function packImageToSticker(png: Buffer, packTitle: string): Promise<Buffer> {
  let webp = await imageToSticker(png);
  if (webp.length > MAX_PLAIN_STATIC_WEBP_BYTES) {
    webp = await sharp(png, { failOnError: false })
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 60, effort: 4 })
      .toBuffer();
  }
  const meta = buildWhatsAppStickerMeta({
    packName: BUSCAPACK_PACK_NAME,
    publisher: packTitle.slice(0, 60) || 'Sticker.ly',
    emojis: ['⭐'],
  });
  return injectWhatsAppExif(webp, meta);
}
