import fs from 'fs';
import type { CommandDef, CommandContext } from '../types';
import { downloadQuotedOrOwnMedia, messageText, reactWorking, reactDone, reactError } from './helpers';
import { tempFile, safeUnlink, fileSizeOk } from '../utils/files';
import { sanitize } from '../utils/text';
import { bump } from '../bot/state';
import { incrementCounter } from '../database';
import { getLogger } from '../utils/logger';
import { isSupportedImage } from '../stickers/image';
import { imageToPremiumSticker, videoToPremiumSticker } from '../stickers/premium';
import { getStickerSignature, setStickerSignature, clearStickerSignature } from '../database/lote7';
import {
  extractPackCode,
  fetchPack,
  searchPackCodes,
  titleMatches,
  downloadPackImage,
  packImageToSticker,
  MAX_STICKERS_PER_SEND,
  type ResolvedPack,
} from '../media/buscapack';
import { pickReaction, makeReactionSticker } from '../stickers/reactions';
import { resizeImageTo512, resizeStickerTo512, resizeVideoTo512 } from '../media/resize';
import { searchManga, downloadChapterPdf } from '../media/mangadex';

const log = getLogger();

/** Pausa entre um sticker e outro para não inundar o chat. */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function extFromMime(mime: string): string {
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  return '.bin';
}

/* ---------------- /sp — sticker premium ---------------- */

async function handleSp(ctx: CommandContext): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media) {
await ctx.reply('Para un sticker premium necesito una imagen o video corto: responde a uno con /sp.');
    return;
  }
  if (media.kind === 'video' || (media.kind === 'document' && media.mime.includes('gif'))) {
    if (media.buffer.length > ctx.config.maxVideoBytes) {
      await ctx.reply('Ese video está demasiado pesado (máx. 16 MB). Manda uno más corto.');
      return;
    }
    const inputPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
    fs.writeFileSync(inputPath, media.buffer);
    try {
      const out = await videoToPremiumSticker(inputPath, ctx.config.tempDir);
      await ctx.sock.sendMessage(ctx.chatId, { sticker: fs.readFileSync(out) }, { quoted: ctx.msg });
      bump('stickersCreated');
      incrementCounter(ctx.db, 'stickers_created');
      safeUnlink(out);
    } catch (err) {
      log.error({ err }, 'Error en /sp animado');
      await ctx.reply('No conseguí hacer el sticker premium animado. Intenta con otro video.');
    } finally {
      safeUnlink(inputPath);
    }
    return;
  }
  if (media.kind !== 'image') {
    await ctx.reply('Eso no sirve para sticker premium. Manda una imagen (JPG, PNG o WEBP) o un video corto.');
    return;
  }
  if (media.buffer.length > ctx.config.maxImageBytes) {
    await ctx.reply('Esa imagen pesa demasiado (máx. 10 MB). Manda una más ligera.');
    return;
  }
  if (!(await isSupportedImage(media.buffer))) {
    await ctx.reply('No reconocí ese formato de imagen. Intenta con JPG, PNG o WEBP.');
    return;
  }
  try {
    const sticker = await imageToPremiumSticker(media.buffer);
    await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
  } catch (err) {
    log.error({ err }, 'Error en /sp');
    await ctx.reply('No conseguí hacer el sticker premium. Intenta con otra imagen.');
  }
}

/* ---------------- /wm — tu assinatura en los stickers ---------------- */

async function handleWm(ctx: CommandContext): Promise<void> {
  const raw = sanitize(ctx.text, 80);
  const current = getStickerSignature(ctx.db, ctx.senderJid);
  if (!raw) {
    if (current) {
      await ctx.reply(
        `tu assinatura:\n*${current.line1}*${current.line2 ? `\n*${current.line2}*` : ''}\nvale en el /sticker e /stickeranimado · /wm texto1|texto2 · /wm off`,
      );
    } else {
await ctx.reply('sin assinatura aún. /wm tu texto|lunes linha');
    }
    return;
  }
  const lowered = raw.toLowerCase();
  if (lowered === 'off' || lowered === 'quitar' || lowered === 'borrar' || lowered === 'ninguna') {
    const had = clearStickerSignature(ctx.db, ctx.senderJid);
    await ctx.reply(had ? 'Assinatura tirada. Tus stickers ya saem limpos.' : 'Tu no tenía assinatura.');
    return;
  }
  const parts = raw.split('|').map((p) => p.trim()).filter(Boolean);
  const line1 = parts[0]?.slice(0, 30) ?? '';
  const line2 = parts[1]?.slice(0, 30) ?? null;
  if (!line1) {
    await ctx.reply('Pon un texto. Uso: /wm tu texto|lunes linha');
    return;
  }
  setStickerSignature(ctx.db, ctx.senderJid, line1, line2);
  await ctx.reply(
    `Firma guardada ✍️\n*${line1}*${line2 ? `\n*${line2}*` : ''}\n\nAhora sale en tus stickers de /sticker y /stickeranimado. Para quitar: /wm off`,
  );
}

/* ---------------- /buscapack — packs de stickers (Sticker.ly) ----------------
 * Estilo FMA: busca o pack e JÁ MANDA os stickers direto no WhatsApp, para
 * salvar com um toque. Sem texto de status: só a reação ⏳ enquanto busca
 * e uma linha no resultado (ou no erro). Aceita nome, link ou código:
 * /buscapack naruto · /buscapack https://sticker.ly/s/ABC123 · /buscapack ABC123
 * A página do pack só mostra 9 stickers (prévia) — são esses que dá para mandar.
 */

async function handleBuscapack(ctx: CommandContext): Promise<void> {
  const term = sanitize(ctx.text, 100);
  if (!term) {
    await ctx.reply(
      'Dime el nombre del pack o pega su enlace.\nEj.: /buscapack naruto\nO pega el enlace: /buscapack https://sticker.ly/s/ABC123',
    );
    return;
  }
  const code = extractPackCode(term);
  const isLink = /sticker\.ly\/s\//i.test(term);
  await reactWorking(ctx);
  let pack: ResolvedPack | null = null;
  let searchFailed = false;
  if (code) {
    pack = await fetchPack(code);
    // Código puro que não abriu pode ser só um nome: tenta a busca por nome.
    // Link colado não tem esse fallback (o usuário quis aquele pack).
    if (!pack && !isLink) {
      const codes = await searchPackCodes(term);
      if (codes === null) {
        searchFailed = true;
      } else {
        for (const candidate of codes.slice(0, 3)) {
          const found = await fetchPack(candidate);
          if (found && titleMatches(term, found.title)) {
            pack = found;
            break;
          }
        }
      }
    }
  } else {
    const codes = await searchPackCodes(term);
    if (codes === null) {
      searchFailed = true;
    } else {
      for (const candidate of codes.slice(0, 3)) {
        const found = await fetchPack(candidate);
        if (found && titleMatches(term, found.title)) {
          pack = found;
          break;
        }
      }
    }
  }
  if (searchFailed) {
    await reactError(ctx);
    await ctx.reply('No conseguí buscar ahora. Inténtalo de nuevo en un rato o pega el enlace del pack de Sticker.ly.');
    return;
  }
  if (!pack) {
    await reactError(ctx);
    await ctx.reply(
      isLink
        ? 'No conseguí abrir ese pack. Revisa el enlace e inténtalo de nuevo.'
        : `No encontré packs de *${term}* en Sticker.ly. Pega el enlace del pack y yo mando los stickers directo.`,
    );
    return;
  }
  const toSend = pack.imageUrls.slice(0, MAX_STICKERS_PER_SEND);
  let sent = 0;
  for (const url of toSend) {
    const img = await downloadPackImage(url, pack.url);
    if (!img) continue;
    try {
      const sticker = await packImageToSticker(img, pack.title);
      await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
      sent++;
      bump('stickersCreated');
      incrementCounter(ctx.db, 'stickers_created');
    } catch (err) {
      log.warn({ err }, 'buscapack: no se pudo convertir un sticker del pack');
    }
    await sleep(400);
  }
  await reactDone(ctx);
  if (sent === 0) {
    await ctx.reply('No conseguí bajar los stickers de ese pack. Inténtalo de nuevo en un rato.');
    return;
  }
  const totalNote =
    pack.total !== null && pack.total > sent ? ` — ${sent} de ${pack.total} (vista previa del pack)` : '';
  await ctx.reply(`📦 *${pack.title}*${totalNote}\nToca un sticker para guardarlo.`);
}

/* ---------------- /reaccionsticker ---------------- */

async function handleReaccion(ctx: CommandContext): Promise<void> {
  const quotedText = ctx.quoted ? messageText(ctx.quoted) : '';
  const topic = quotedText || sanitize(ctx.text, 120);
  const opt = pickReaction(topic);
  try {
    const sticker = await makeReactionSticker(opt);
    await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
  } catch {
    await ctx.reply('No pude hacer el sticker de reacción.');
  }
}

/* ---------------- /rezise — cortar para 512x512 ---------------- */

async function handleRezise(ctx: CommandContext): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media) {
    await ctx.reply('Responde a una imagen, sticker o video con /rezise y te lo devuelvo en 512x512.');
    return;
  }
  try {
    if (media.kind === 'image') {
      const out = await resizeImageTo512(media.buffer);
      await ctx.sock.sendMessage(ctx.chatId, { image: out, caption: '✂️ Cortado para 512x512.' }, { quoted: ctx.msg });
      return;
    }
    if (media.kind === 'sticker') {
      const out = await resizeStickerTo512(media.buffer);
      await ctx.sock.sendMessage(ctx.chatId, { sticker: out }, { quoted: ctx.msg });
      return;
    }
    if (media.kind === 'video' || media.kind === 'document') {
      const inputPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
      fs.writeFileSync(inputPath, media.buffer);
      try {
        const out = await resizeVideoTo512(inputPath, ctx.config.tempDir);
        if (!fileSizeOk(out, 64 * 1024 * 1024)) {
          await ctx.reply('El video cortado quedó demasiado pesado para el WhatsApp (más de 64 MB).');
          safeUnlink(out);
          return;
        }
        await ctx.sock.sendMessage(ctx.chatId, { video: fs.readFileSync(out), caption: '✂️ Cortado para 512x512.', mimetype: 'video/mp4' }, { quoted: ctx.msg });
        safeUnlink(out);
      } finally {
        safeUnlink(inputPath);
      }
      return;
    }
    await ctx.reply('Eso no se puede cortar. Manda una imagen, sticker o video.');
  } catch (err) {
    log.error({ err }, 'Error en /rezise');
    await ctx.reply('No conseguí cortar eso para 512x512. Intenta con otro archivo.');
  }
}

/* ---------------- /manga — buscar mangá/manhwa/manhua ---------------- */

async function handleManga(ctx: CommandContext): Promise<void> {
  const term = sanitize(ctx.text, 100);
  if (!term) {
    await ctx.reply('Me dice el nombre. Uso: /manga naruto\nPara bajar un capítulo: /mangadl naruto 1');
    return;
  }
  await ctx.reply(`📚 Buscando *${term}* en el MangaDex...`);
  const results = await searchManga(term, 5);
  if (results === null) {
    await ctx.reply('MangaDex no respondió ahora. Inténtalo de nuevo en un rato.');
    return;
  }
  if (results.length === 0) {
    await ctx.reply(`No, no encontré nada de *${term}*. Verifica como escribe el nombre.`);
    return;
  }
  const lines = results
    .map((r, i) => {
      const year = r.year ? ` (${r.year})` : '';
      const tags = r.tags.length > 0 ? `\n   🏷️ ${r.tags.join(', ')}` : '';
      const desc = r.description ? `\n   ${r.description.slice(0, 120)}...` : '';
      return `${i + 1}. *${r.title}*${year} — ${r.status}${tags}${desc}`;
    })
    .join('\n\n');
  const text =
    `*Mangás achados para "${term}":*\n\n${lines}\n\n` +
    `Para bajar un capítulo en PDF: /mangadl <nombre> <capítulo>\nEj.: /mangadl ${results[0].title} 1`;
  const cover = results[0].coverUrl;
  if (cover) {
    try {
      const res = await fetch(cover, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'EL-JEFE-Bot/1.0' } });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) {
          await ctx.sock.sendMessage(ctx.chatId, { image: buf, caption: text }, { quoted: ctx.msg });
          return;
        }
      }
    } catch {
      /* sin capa: manda solo el texto */
    }
  }
  await ctx.reply(text);
}

/* ---------------- /mangadl — bajar capítulo en PDF ---------------- */

async function handleMangadl(ctx: CommandContext): Promise<void> {
  const args = [...ctx.args];
  const chapter = args.pop() ?? '';
  const name = args.join(' ').trim();
  if (!name || !/^\d+(\.\d+)?$/.test(chapter)) {
    await ctx.reply('Uso: /mangadl <nombre> <capítulo>\nEj.: /mangadl naruto 1');
    return;
  }
  await ctx.reply(`📥 Baixando *${name}* cap. ${chapter} en PDF... me da unos segundos, son varias páginas.`);
  try {
    const pdf = await downloadChapterPdf(name, chapter, ctx.config.tempDir);
    if (!fileSizeOk(pdf.file, 64 * 1024 * 1024)) {
      safeUnlink(pdf.file);
      await ctx.reply('El PDF salió demasiado pesado para el WhatsApp (más de 64 MB). Intenta con otro capítulo.');
      return;
    }
    const fileName = `${pdf.manga.replace(/[^\w\- ]/g, '').trim() || 'manga'}-cap-${pdf.chapter}.pdf`;
    await ctx.sock.sendMessage(
      ctx.chatId,
      {
        document: fs.readFileSync(pdf.file),
        fileName,
        mimetype: 'application/pdf',
        caption: `📚 *${pdf.manga}* — capítulo ${pdf.chapter} (${pdf.pages} páginas)`,
      },
      { quoted: ctx.msg },
    );
    safeUnlink(pdf.file);
  } catch (err) {
    log.error({ err }, 'Error en /mangadl');
    const msg = (err as Error)?.message ?? '';
    if (msg === 'NOT_FOUND') {
      await ctx.reply(`no, no encontré *${name}* cap. ${chapter} en el MangaDex.`);
    } else if (msg === 'NO_PAGES') {
      await ctx.reply('Ese capítulo no tiene páginas para bajar. Intenta con otro.');
    } else if (msg === 'TOO_BIG') {
      await ctx.reply('Ese capítulo es demasiado grande (más de 40 MB). Intenta con otro.');
    } else {
      await ctx.reply('MangaDex no respondió ahora. Inténtalo de nuevo en un rato.');
    }
  }
}

export const lote7Commands: CommandDef[] = [
  {
    name: 'sp',
    description: 'Sticker premium: borda branca, sombra e pack "CHAKA BOT PREMIUM".',
    usage: '/sp (respondiendo una imagen o video corto)',
    category: 'stickers',
    handler: handleSp,
  },
  {
    name: 'wm',
    description: 'Tu firma en los stickers: /wm texto1|texto2 (o /wm off para quitar).',
    usage: '/wm <texto1|texto2> | /wm | /wm off',
    category: 'stickers',
    handler: handleWm,
  },
  {
    name: 'buscapack',
    description: 'Buscar un pack en Sticker.ly y mandar sus stickers directo al chat.',
    usage: '/buscapack <nombre | enlace | código>',
    category: 'stickers',
    handler: handleBuscapack,
  },
  {
    name: 'reaccionsticker',
    description: 'Reage con un sticker en la mensaje respondida.',
    usage: '/reaccionsticker (respondiendo una mensaje)',
    category: 'stickers',
    handler: handleReaccion,
  },
  {
    name: 'rezise',
    description: 'Cortar una imagen, sticker o video para 512x512.',
    usage: '/rezise (respondiendo una imagen, sticker o video)',
    category: 'utilidades',
    handler: handleRezise,
  },
  {
    name: 'manga',
    description: 'Buscar un mangá, manhwa o manhua en el MangaDex.',
    usage: '/manga <nombre>',
    category: 'descargas',
    handler: handleManga,
  },
  {
    name: 'mangadl',
    description: 'Bajar un capítulo de mangá en PDF (veía MangaDex).',
    usage: '/mangadl <nombre> <capítulo>',
    category: 'descargas',
    handler: handleMangadl,
  },
];
