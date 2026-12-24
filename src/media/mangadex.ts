import fs from 'fs';
import sharp from 'sharp';
import { tempFile } from '../utils/files';
import { buildPdfFromJpegs, type PdfPageImage } from './pdf';

/**
 * LOTE 7 — Mangá / manhwa / manhua veía MangaDex (API pública gratuita,
 * sin llave: https://api.mangadex.org).
 *
 * Fonte verificada en vivo en 2026-12-23: la busca por "naruto" devolveu
 * resultados reais (HTTP 200). La Jikan (api.jikan.moe) NO respondeu
 * de este servidor (timeout, HTTP 000, dos tentativas) — por eso No es
 * usada; se un día volver, puede virar respaldo.
 *
 * /mangadl baja las páginas del capítulo (servidor at-home del MangaDex),
 * converte para JPEG con sharp y monta un PDF con un escritor mínimo
 * propio (src/media/pdf.ts) — sin depender de biblioteca de PDF.
 * Limites honestos: máx. 80 páginas e 40 MB por capítulo.
 */

export const MANGADEX_API = 'https://api.mangadex.org';
const FETCH_TIMEOUT_MS = 20_000;
const PAGE_TIMEOUT_MS = 30_000;
export const MAX_CHAPTER_PAGES = 80;
export const MAX_CHAPTER_BYTES = 40 * 1024 * 1024;

export interface MangaResult {
  id: string;
  title: string;
  description: string;
  status: string;
  year: number | null;
  coverUrl: string | null;
  tags: string[];
}

export interface ChapterResult {
  id: string;
  chapter: string;
  title: string | null;
  language: string;
  pages: number;
}

/** Título preferido: inglés, después cualquier otro disponível. */
function pickTitle(titleObj: unknown): string {
  if (!titleObj || typeof titleObj !== 'object') return 'Sin título';
  const t = titleObj as Record<string, unknown>;
  for (const key of ['en', 'es', 'es-la', 'pt-br', 'ja']) {
    if (typeof t[key] === 'string' && (t[key] as string).trim()) return t[key] as string;
  }
  const first = Object.values(t).find((v) => typeof v === 'string' && (v as string).trim());
  return typeof first === 'string' ? first : 'Sin título';
}

/** Parse puro de la busca de mangás (respuesta /manga). */
export function parseMangaSearch(json: unknown): MangaResult[] {
  if (!json || typeof json !== 'object') return [];
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const out: MangaResult[] = [];
  for (const item of data) {
    const it = item as { id?: unknown; attributes?: Record<string, unknown>; relationships?: unknown[] };
    if (typeof it.id !== 'string' || !it.attributes) continue;
    const a = it.attributes;
    const desc = a.description as Record<string, unknown> | undefined;
    const descText =
      typeof desc?.en === 'string'
        ? (desc.en as string)
        : typeof desc?.es === 'string'
          ? (desc.es as string)
          : '';
    const tagsRaw = Array.isArray(a.tags) ? a.tags : [];
    const tags = tagsRaw
      .map((tg) => {
        const name = (tg as { attributes?: { name?: Record<string, unknown> } })?.attributes?.name;
        return typeof name?.en === 'string' ? (name.en as string) : null;
      })
      .filter((t): t is string => Boolean(t))
      .slice(0, 6);
    let coverUrl: string | null = null;
    if (Array.isArray(it.relationships)) {
      const cover = it.relationships.find(
        (r) => (r as { type?: unknown }).type === 'cover_art',
      ) as { attributes?: { fileName?: unknown } } | undefined;
      const fileName = cover?.attributes?.fileName;
      if (typeof fileName === 'string') {
        coverUrl = `https://uploads.mangadex.org/covers/${it.id}/${fileName}.256.jpg`;
      }
    }
    out.push({
      id: it.id,
      title: pickTitle(a.title),
      description: descText.slice(0, 300),
      status: typeof a.status === 'string' ? a.status : 'unknown',
      year: typeof a.year === 'number' ? a.year : null,
      coverUrl,
      tags,
    });
  }
  return out;
}

/** Parse puro do feed de capítulos (/manga/{id}/feed). */
export function parseChapterFeed(json: unknown): ChapterResult[] {
  if (!json || typeof json !== 'object') return [];
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const out: ChapterResult[] = [];
  for (const item of data) {
    const it = item as { id?: unknown; attributes?: Record<string, unknown> };
    if (typeof it.id !== 'string' || !it.attributes) continue;
    const a = it.attributes;
    out.push({
      id: it.id,
      chapter: typeof a.chapter === 'string' ? a.chapter : '?',
      title: typeof a.title === 'string' ? a.title : null,
      language: typeof a.translatedLanguage === 'string' ? a.translatedLanguage : '?',
      pages: typeof a.pages === 'number' ? a.pages : 0,
    });
  }
  return out;
}

/** Parse puro do servidor at-home (/at-home/server/{chapterId}). */
export function parseAtHome(json: unknown): { baseUrl: string; hash: string; files: string[] } | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as { baseUrl?: unknown; chapter?: { hash?: unknown; data?: unknown } };
  if (typeof j.baseUrl !== 'string' || !j.chapter || typeof j.chapter !== 'object') return null;
  const hash = j.chapter.hash;
  const files = j.chapter.data;
  if (typeof hash !== 'string' || !Array.isArray(files)) return null;
  const names = files.filter((f): f is string => typeof f === 'string');
  if (names.length === 0) return null;
  return { baseUrl: j.baseUrl, hash, files: names };
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Busca mangás por nombre en el MangaDex (máx. 5). Null se la API falhar. */
export async function searchManga(term: string, limit = 5): Promise<MangaResult[] | null> {
  const url = `${MANGADEX_API}/manga?title=${encodeURIComponent(term)}&limit=${limit}&includes[]=cover_art&order[relevance]=desc`;
  const json = await fetchJson(url);
  if (!json) return null;
  return parseMangaSearch(json);
}

/**
 * Busca un capítulo exato de un mangá. Idiomas tentados, en esta ordem:
 * espanhol, inglés, español. Null se no encontrar o la API falhar.
 */
export async function findChapter(
  mangaId: string,
  chapterNum: string,
  limit = 100,
): Promise<ChapterResult | null> {
  for (const lang of ['es', 'en', 'pt-br']) {
    const url =
      `${MANGADEX_API}/manga/${mangaId}/feed?translatedLanguage[]=${lang}` +
      `&chapter=${encodeURIComponent(chapterNum)}&order[chapter]=asc&limit=${limit}`;
    const json = await fetchJson(url);
    if (!json) continue;
    const chapters = parseChapterFeed(json);
    const exact = chapters.find((c) => c.chapter === chapterNum);
    if (exact) return exact;
    if (chapters.length > 0) return chapters[0];
  }
  return null;
}

/** URLs de las páginas de un capítulo (servidor at-home). Null se falhar. */
export async function getChapterPageUrls(chapterId: string): Promise<string[] | null> {
  const json = await fetchJson(`${MANGADEX_API}/at-home/server/${chapterId}`);
  if (!json) return null;
  const parsed = parseAtHome(json);
  if (!parsed) return null;
  return parsed.files.map((f) => `${parsed.baseUrl}/data/${parsed.hash}/${f}`);
}

/**
 * Baja un capítulo inteiro y monta el PDF.
 * Lança Error('NOT_FOUND') se no encontrar el mangá/capítulo, 'NO_PAGES' se o
 * capítulo vier vacío, 'TOO_BIG' se pasar de los limites, 'MANGADEX_FAIL'
 * se la API caer en el medio del caminho.
 */
export async function downloadChapterPdf(
  mangaTitle: string,
  chapterNum: string,
  tempDir: string,
): Promise<{ file: string; manga: string; chapter: string; pages: number }> {
  const results = await searchManga(mangaTitle, 5);
  if (!results) throw new Error('MANGADEX_FAIL');
  const manga = results[0];
  if (!manga) throw new Error('NOT_FOUND');
  const chapter = await findChapter(manga.id, chapterNum);
  if (!chapter) throw new Error('NOT_FOUND');
  const urls = await getChapterPageUrls(chapter.id);
  if (!urls || urls.length === 0) throw new Error('NO_PAGES');
  const useUrls = urls.slice(0, MAX_CHAPTER_PAGES);

  const pages: PdfPageImage[] = [];
  let totalBytes = 0;
  for (const pageUrl of useUrls) {
    try {
      const res = await fetch(pageUrl, {
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
        headers: { 'User-Agent': 'EL-JEFE-Bot/1.0' },
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) continue;
      totalBytes += buf.length;
      if (totalBytes > MAX_CHAPTER_BYTES) throw new Error('TOO_BIG');
      // Normalizar para JPEG (las páginas pueden venir en PNG/WebP).
      const jpeg = await sharp(buf, { failOnError: false }).jpeg({ quality: 85 }).toBuffer();
      const meta = await sharp(jpeg).metadata();
      pages.push({ buffer: jpeg, width: meta.width ?? 800, height: meta.height ?? 1200 });
    } catch (err) {
      if (err instanceof Error && err.message === 'TOO_BIG') throw err;
      continue; // página falhou: sigue con las otras
    }
  }
  if (pages.length === 0) throw new Error('NO_PAGES');
  const pdf = buildPdfFromJpegs(pages);
  const out = tempFile(tempDir, '.pdf');
  fs.writeFileSync(out, pdf);
  return { file: out, manga: manga.title, chapter: chapter.chapter, pages: pages.length };
}
