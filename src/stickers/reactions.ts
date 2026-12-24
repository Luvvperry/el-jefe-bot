import { textToSticker } from './image';

/**
 * LOTE 7 — /reaccionsticker: reacciona con un sticker al mensaje respondido.
 *
 * DECISIÓN (auditoría final, 2026-12-23): SE MANTIENE como sticker WebP real.
 * El comando genera un sticker de verdad con sharp (texto estilo meme,
 * 512x512) a partir del catálogo local — no finge ser GIF ni descarga
 * stickers de fuera. Un "GIF" aquí sería mentira (WhatsApp no tiene sticker
 * GIF; sería un video corto disfrazado), y el WebP real es el formato
 * correcto para una reacción. Sin cambio de comportamiento.
 *
 * FUENTE HONESTA: no hay catálogo público gratuito de stickers de reacción
 * con API sin clave que funcione desde aquí (el mismo problema del /buscapack).
 * Los stickers se GENERAN EN LOCAL con sharp (texto grande estilo meme,
 * en español) a partir de un catálogo fijo del bot — nada se descarga
 * de fuera y nada finge ser un sticker de otro pack.
 * La elección usa palabras clave del texto respondido; sin texto, es aleatoria.
 */

export interface ReactionOption {
  keywords: string[];
  text: string;
  bg: string;
}

export const REACTION_CATALOG: ReactionOption[] = [
  { keywords: ['jaja', 'jajaja', '😂', '🤣', 'risa', 'chiste'], text: 'JAJAJA', bg: '#b45309' },
  { keywords: ['triste', '😢', '😭', 'llorar', 'depre', 'mal'], text: '¡ÁNIMO!', bg: '#1d4ed8' },
  { keywords: ['rabia', '😡', '🤬', 'enojado', 'molesto', 'furioso'], text: 'TRANQUILO', bg: '#b91c1c' },
  { keywords: ['amor', '❤️', '♥', 'amo', 'beso', 'novia'], text: 'TE AMO', bg: '#be185d' },
  { keywords: ['guau', '😮', '😲', 'vaya', 'madre mía', 'qué sorpresa', 'increíble'], text: '¡QUÉ LOCURA!', bg: '#6d28d9' },
  { keywords: ['fuego', '🔥', 'brutal', 'genial', 'top', 'god'], text: 'ESTÁ BRUTAL', bg: '#c2410c' },
  { keywords: ['sí', '👍', 'vamos', 'dale', 'vale', 'cerrado'], text: '¡VAMOS!', bg: '#15803d' },
  { keywords: ['no', 'ni', '👎'], text: 'NO', bg: '#334155' },
  { keywords: ['dinero', '💰', 'plata', 'rico'], text: 'SOLO PLATA', bg: '#a16207' },
  { keywords: ['fiesta', '🎉', '🥳', 'salida', 'fiestón'], text: '¡A LA FIESTA!', bg: '#0e7490' },
  { keywords: ['hola', 'qué tal', 'buenos días', 'buenas'], text: '¡HOLA!', bg: '#111111' },
  { keywords: ['duelo', 'pelea', '🥊', 'vs'], text: '¡A POR ELLO!', bg: '#991b1b' },
];

/** Elige la reacción por el texto (palabra clave) o aleatoria si no coincide. */
export function pickReaction(text: string): ReactionOption {
  const lowered = (text ?? '').toLowerCase();
  for (const opt of REACTION_CATALOG) {
    if (opt.keywords.some((k) => lowered.includes(k))) return opt;
  }
  return REACTION_CATALOG[Math.floor(Math.random() * REACTION_CATALOG.length)];
}

/** Genera el sticker de la reacción (WebP 512x512). */
export async function makeReactionSticker(opt: ReactionOption): Promise<Buffer> {
  return textToSticker(opt.text, opt.bg);
}
