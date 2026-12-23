import { textToSticker } from './image';

/**
 * LOTE 7 — /reaccionsticker: reage com um sticker à mensagem respondida.
 *
 * FONTE HONESTA: não há catálogo público gratuito de stickers de reação
 * com API sem chave que funcione daqui (o mesmo problema do /buscapack).
 * Os stickers são GERADOS LOCALMENTE com sharp (texto grande estilo meme,
 * em espanhol mexicano) a partir de um catálogo fixo do bot — nada é
 * baixado de fora e nada finge ser um sticker de outro pack.
 * A escolha usa palavras-chave do texto respondido; sem texto, é aleatória.
 */

export interface ReactionOption {
  keywords: string[];
  text: string;
  bg: string;
}

export const REACTION_CATALOG: ReactionOption[] = [
  { keywords: ['jaja', 'jajaja', '😂', '🤣', 'risa', 'chiste'], text: 'JAJAJA', bg: '#b45309' },
  { keywords: ['triste', '😢', '😭', 'llorar', 'depre', 'mal'], text: 'ÁNIMO WEY', bg: '#1d4ed8' },
  { keywords: ['enojo', '😡', '🤬', 'molesto', 'puto', 'chinga'], text: 'TRANQUI WEY', bg: '#b91c1c' },
  { keywords: ['amor', '❤️', '♥', 'quiero', 'beso', 'novia'], text: 'TE QUIERO', bg: '#be185d' },
  { keywords: ['wow', '😮', '😲', 'no mames', 'nmms', 'qué pedo', 'alv'], text: 'NO MAMES', bg: '#6d28d9' },
  { keywords: ['fuego', '🔥', 'chido', 'chingón', 'perro', 'god'], text: 'ESTÁ PERRO', bg: '#c2410c' },
  { keywords: ['si', '👍', 'va', 'órale', 'de acuerdo', 'dale'], text: 'VA QUE VA', bg: '#15803d' },
  { keywords: ['no', 'nel', 'ni modo', '👎'], text: 'NEL WEY', bg: '#334155' },
  { keywords: ['dinero', '💰', 'feria', 'lana', 'rico'], text: 'PURA FERIA', bg: '#a16207' },
  { keywords: ['fiesta', '🎉', '🥳', 'peda', 'antro'], text: 'A LA FIESTA', bg: '#0e7490' },
  { keywords: ['wey', 'qué onda', 'hola', 'buenas'], text: 'QUÉ ONDA WEY', bg: '#111111' },
  { keywords: ['duelo', 'pelea', '🥊', 'vs'], text: 'A DARLE', bg: '#991b1b' },
];

/** Escolhe a reação pelo texto (palavra-chave) ou aleatória se não casar. */
export function pickReaction(text: string): ReactionOption {
  const lowered = (text ?? '').toLowerCase();
  for (const opt of REACTION_CATALOG) {
    if (opt.keywords.some((k) => lowered.includes(k))) return opt;
  }
  return REACTION_CATALOG[Math.floor(Math.random() * REACTION_CATALOG.length)];
}

/** Gera o sticker da reação (WebP 512x512). */
export async function makeReactionSticker(opt: ReactionOption): Promise<Buffer> {
  return textToSticker(opt.text, opt.bg);
}
