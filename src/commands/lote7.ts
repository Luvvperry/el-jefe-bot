import fs from 'fs';
import type { CommandDef, CommandContext } from '../types';
import { downloadQuotedOrOwnMedia, messageText } from './helpers';
import { tempFile, safeUnlink, fileSizeOk } from '../utils/files';
import { sanitize } from '../utils/text';
import { bump } from '../bot/state';
import { incrementCounter } from '../database';
import { getLogger } from '../utils/logger';
import { isSupportedImage } from '../stickers/image';
import { imageToPremiumSticker, videoToPremiumSticker } from '../stickers/premium';
import { getStickerSignature, setStickerSignature, clearStickerSignature } from '../database/lote7';
import { searchStickerPacks } from '../media/buscapack';
import { pickReaction, makeReactionSticker } from '../stickers/reactions';
import { resizeImageTo512, resizeStickerTo512, resizeVideoTo512 } from '../media/resize';
import { searchManga, downloadChapterPdf } from '../media/mangadex';

const log = getLogger();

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
await ctx.reply('para un sticker premium necesito una imagen o video corto: respóndelo con /sp, wey.');
    return;
  }
  if (media.kind === 'video' || (media.kind === 'document' && media.mime.includes('gif'))) {
    if (media.buffer.length > ctx.config.maxVideoBytes) {
      await ctx.reply('Ese video está muy pesado, wey (máx. 16 MB). Manda uno más corto.');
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
      await ctx.reply('No pude hacer el sticker premium animado, wey. Prueba con otro video.');
    } finally {
      safeUnlink(inputPath);
    }
    return;
  }
  if (media.kind !== 'image') {
    await ctx.reply('Eso no me sirve para sticker premium, compa. Manda una imagen (JPG, PNG o WEBP) o un video corto.');
    return;
  }
  if (media.buffer.length > ctx.config.maxImageBytes) {
    await ctx.reply('Esa imagen está muy pesada, wey (máx. 10 MB). Manda una más ligera.');
    return;
  }
  if (!(await isSupportedImage(media.buffer))) {
    await ctx.reply('No reconocí ese formato de imagen. Prueba con JPG, PNG o WEBP.');
    return;
  }
  try {
    const sticker = await imageToPremiumSticker(media.buffer);
    await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
  } catch (err) {
    log.error({ err }, 'Error en /sp');
    await ctx.reply('No pude hacer el sticker premium, wey. Prueba con otra imagen.');
  }
}

/* ---------------- /wm — tu firma en los stickers ---------------- */

async function handleWm(ctx: CommandContext): Promise<void> {
  const raw = sanitize(ctx.text, 80);
  const current = getStickerSignature(ctx.db, ctx.senderJid);
  if (!raw) {
    if (current) {
      await ctx.reply(
        `tu firma:\n*${current.line1}*${current.line2 ? `\n*${current.line2}*` : ''}\nse aplica en /sticker y /stickeranimado · /wm texto1|texto2 · /wm off`,
      );
    } else {
await ctx.reply('sin firma todavía, wey. /wm tu texto|segunda línea');
    }
    return;
  }
  const lowered = raw.toLowerCase();
  if (lowered === 'off' || lowered === 'quitar' || lowered === 'borrar' || lowered === 'ninguna') {
    const had = clearStickerSignature(ctx.db, ctx.senderJid);
    await ctx.reply(had ? 'Firma quitada, wey. Tus stickers ya salen limpios.' : 'No tenías firma, compa.');
    return;
  }
  const parts = raw.split('|').map((p) => p.trim()).filter(Boolean);
  const line1 = parts[0]?.slice(0, 30) ?? '';
  const line2 = parts[1]?.slice(0, 30) ?? null;
  if (!line1) {
    await ctx.reply('Pon un texto, wey. Uso: /wm tu texto|segunda línea');
    return;
  }
  setStickerSignature(ctx.db, ctx.senderJid, line1, line2);
  await ctx.reply(
    `Firma guardada ✍️\n*${line1}*${line2 ? `\n*${line2}*` : ''}\n\nAhora sale en tus stickers de /sticker y /stickeranimado. Para quitarla: /wm off`,
  );
}

/* ---------------- /buscapack — packs de stickers (Sticker.ly) ---------------- */

async function handleBuscapack(ctx: CommandContext): Promise<void> {
  const term = sanitize(ctx.text, 60);
  if (!term) {
    await ctx.reply('Dime qué pack buscas, wey. Uso: /buscapack gatos chidos');
    return;
  }
  await ctx.reply(`🔍 Buscando packs de *${term}* en Sticker.ly, wey...`);
  const results = await searchStickerPacks(term);
  if (results === null) {
await ctx.reply('no pude buscar ahorita, compa. inténtalo luego o busca en la app Sticker.ly.');
    return;
  }
  if (results.length === 0) {
await ctx.reply(`nel, wey, no encontré packs de *${term}* en Sticker.ly. prueba otra palabra.`);
    return;
  }
  const lines = results
    .map((r, i) => `${i + 1}. *${r.title}*\n   ${r.url}`)
    .join('\n\n');
await ctx.reply(`*Packs de "${term}" en Sticker.ly:*\n${lines}`);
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
    await ctx.reply('No pude hacer el sticker de reacción, wey.');
  }
}

/* ---------------- /rezise — recortar a 512x512 ---------------- */

async function handleRezise(ctx: CommandContext): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media) {
    await ctx.reply('Responde a una imagen, sticker o video con /rezise y te lo devuelvo en 512x512, wey.');
    return;
  }
  try {
    if (media.kind === 'image') {
      const out = await resizeImageTo512(media.buffer);
      await ctx.sock.sendMessage(ctx.chatId, { image: out, caption: '✂️ Recortado a 512x512, wey.' }, { quoted: ctx.msg });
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
          await ctx.reply('El video recortado quedó muy pesado para WhatsApp (más de 64 MB).');
          safeUnlink(out);
          return;
        }
        await ctx.sock.sendMessage(ctx.chatId, { video: fs.readFileSync(out), caption: '✂️ Recortado a 512x512, wey.', mimetype: 'video/mp4' }, { quoted: ctx.msg });
        safeUnlink(out);
      } finally {
        safeUnlink(inputPath);
      }
      return;
    }
    await ctx.reply('Eso no se puede recortar, compa. Manda una imagen, sticker o video.');
  } catch (err) {
    log.error({ err }, 'Error en /rezise');
    await ctx.reply('No pude recortar eso a 512x512, wey. Prueba con otro archivo.');
  }
}

/* ---------------- /manga — buscar mangá/manhwa/manhua ---------------- */

async function handleManga(ctx: CommandContext): Promise<void> {
  const term = sanitize(ctx.text, 100);
  if (!term) {
    await ctx.reply('Dime el nombre, wey. Uso: /manga naruto\nPara bajar un capítulo: /mangadl naruto 1');
    return;
  }
  await ctx.reply(`📚 Buscando *${term}* en MangaDex, wey...`);
  const results = await searchManga(term, 5);
  if (results === null) {
    await ctx.reply('MangaDex no respondió ahorita, compa. Inténtalo de nuevo en un rato.');
    return;
  }
  if (results.length === 0) {
    await ctx.reply(`Nel, no encontré nada de *${term}*, wey. Revisa cómo se escribe el nombre.`);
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
    `*Mangás encontrados para "${term}":*\n\n${lines}\n\n` +
    `Para bajar un capítulo en PDF: /mangadl <nombre> <capítulo>\nEj: /mangadl ${results[0].title} 1`;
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
      /* sin portada: manda solo el texto */
    }
  }
  await ctx.reply(text);
}

/* ---------------- /mangadl — bajar capítulo em PDF ---------------- */

async function handleMangadl(ctx: CommandContext): Promise<void> {
  const args = [...ctx.args];
  const chapter = args.pop() ?? '';
  const name = args.join(' ').trim();
  if (!name || !/^\d+(\.\d+)?$/.test(chapter)) {
    await ctx.reply('Uso: /mangadl <nombre> <capítulo>\nEj: /mangadl naruto 1');
    return;
  }
  await ctx.reply(`📥 Bajando *${name}* cap. ${chapter} en PDF, wey... dame unos segundos, son varias páginas.`);
  try {
    const pdf = await downloadChapterPdf(name, chapter, ctx.config.tempDir);
    if (!fileSizeOk(pdf.file, 64 * 1024 * 1024)) {
      safeUnlink(pdf.file);
      await ctx.reply('El PDF salió muy pesado para WhatsApp (más de 64 MB), wey. Prueba con otro capítulo.');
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
      await ctx.reply(`nel, wey, no encontré *${name}* cap. ${chapter} en MangaDex.`);
    } else if (msg === 'NO_PAGES') {
      await ctx.reply('Ese capítulo no tiene páginas para bajar, compa. Prueba con otro.');
    } else if (msg === 'TOO_BIG') {
      await ctx.reply('Ese capítulo es muy grande (más de 40 MB), wey. Prueba con otro.');
    } else {
      await ctx.reply('MangaDex no respondió ahorita, compa. Inténtalo de nuevo en un rato.');
    }
  }
}

export const lote7Commands: CommandDef[] = [
  {
    name: 'sp',
    description: 'Sticker premium: borda blanca, sombra y pack "EL JEFE PREMIUM".',
    usage: '/sp (respondiendo a una imagen o video corto)',
    category: 'stickers',
    handler: handleSp,
  },
  {
    name: 'wm',
    description: 'Tu firma en los stickers: /wm texto1|texto2 (o /wm off para quitarla).',
    usage: '/wm <texto1|texto2> | /wm | /wm off',
    category: 'stickers',
    handler: handleWm,
  },
  {
    name: 'buscapack',
    description: 'Buscar packs de stickers en Sticker.ly (solo enlaces reales).',
    usage: '/buscapack <término>',
    category: 'stickers',
    handler: handleBuscapack,
  },
  {
    name: 'reaccionsticker',
    description: 'Reacciona con un sticker al mensaje respondido.',
    usage: '/reaccionsticker (respondiendo a un mensaje)',
    category: 'stickers',
    handler: handleReaccion,
  },
  {
    name: 'rezise',
    description: 'Recortar una imagen, sticker o video a 512x512.',
    usage: '/rezise (respondiendo a una imagen, sticker o video)',
    category: 'utilidades',
    handler: handleRezise,
  },
  {
    name: 'manga',
    description: 'Buscar un mangá, manhwa o manhua en MangaDex.',
    usage: '/manga <nombre>',
    category: 'descargas',
    handler: handleManga,
  },
  {
    name: 'mangadl',
    description: 'Bajar un capítulo de mangá en PDF (vía MangaDex).',
    usage: '/mangadl <nombre> <capítulo>',
    category: 'descargas',
    handler: handleMangadl,
  },
];
