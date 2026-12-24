import fs from 'fs';
import path from 'path';
import type { CommandDef } from '../types';
import { imageToSticker, textToSticker, stickerToPng, isSupportedImage } from '../stickers/image';
import { mediaToAnimatedSticker } from '../stickers/animated';
import { applySignatureStatic, applySignatureAnimated } from '../stickers/signature';
import { getStickerSignature } from '../database/lote7';
import { createPack, listPacks, saveStickerToPack, getPackFiles } from '../stickers/packs';
import { makeAudioCover } from '../audio/composer';
import { buildSoundStickerFromImageAndAudio, sendBuiltSoundSticker } from '../stickers/sound';
import { downloadQuotedOrOwnMedia, messageText, reactWorking, reactDone, reactError } from './helpers';
import { tempFile, safeUnlink, fileSizeOk } from '../utils/files';
import { sanitize } from '../utils/text';
import { bump } from '../bot/state';
import { incrementCounter } from '../database';
import { getLogger } from '../utils/logger';

const log = getLogger();

function extFromMime(mime: string): string {
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('ogg') || mime.includes('opus')) return '.ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return '.mp3';
  if (mime.includes('m4a') || mime.includes('mp4a')) return '.m4a';
  if (mime.includes('wav')) return '.wav';
  return '.bin';
}

async function handleSticker(ctx: Parameters<CommandDef['handler']>[0]): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media) {
    await ctx.reply(
      'no. para un sticker necesito una imagen: responde a una con /sticker.',
    );
    return;
  }

  if (media.kind === 'video' || (media.kind === 'document' && media.mime.includes('gif'))) {
    await handleAnimated(ctx, media.buffer, media.mime);
    return;
  }
  if (media.kind !== 'image') {
    await ctx.reply('Eso no serve para sticker. Manda una imagen (JPG, PNG o WEBP).');
    return;
  }
  if (media.buffer.length > ctx.config.maxImageBytes) {
    await ctx.reply('Esa imagen pesa demasiado (máx. 10 MB). Manda una más ligera.');
    return;
  }
  const ok = await isSupportedImage(media.buffer);
  if (!ok) {
    await ctx.reply('No reconocí ese formato de imagen. Intenta JPG, PNG o WEBP.');
    return;
  }
  try {
    let sticker = await imageToSticker(media.buffer);
    // /wm: aplica la firma del usuario en el sticker, se definida.
    const sig = getStickerSignature(ctx.db, ctx.senderJid);
    if (sig) sticker = await applySignatureStatic(sticker, sig);
    await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
  } catch (err) {
    log.error({ err }, 'Error creando sticker');
    await ctx.reply('No conseguí convertir esa imagen en sticker. Intenta otra.');
  }
}

async function handleAnimated(ctx: Parameters<CommandDef['handler']>[0], buffer?: Buffer, mime?: string): Promise<void> {
  let inputBuffer = buffer;
  let inputMime = mime;
  if (!inputBuffer) {
    const media = await downloadQuotedOrOwnMedia(ctx);
    if (!media || (media.kind !== 'video' && media.kind !== 'document')) {
      await ctx.reply('para un sticker animado necesito de un GIF o video corto: /stickeranimado.');
      return;
    }
    inputBuffer = media.buffer;
    inputMime = media.mime;
  }
  if (inputBuffer.length > ctx.config.maxVideoBytes) {
    await ctx.reply('Ese video está demasiado pesado (máx. 16 MB). Manda uno más corto.');
    return;
  }
  const inputPath = tempFile(ctx.config.tempDir, extFromMime(inputMime ?? 'video/mp4'));
  fs.writeFileSync(inputPath, inputBuffer);
  try {
    const result = await mediaToAnimatedSticker(inputPath, ctx.config.tempDir);
    // /wm: aplica la firma del usuario en el sticker animado, se definida.
    const sig = getStickerSignature(ctx.db, ctx.senderJid);
    let outFile = result.file;
    if (sig) {
      const signed = await applySignatureAnimated(result.file, ctx.config.tempDir, sig);
      if (signed !== result.file) {
        safeUnlink(result.file);
        outFile = signed;
      }
    }
    const outBuffer = fs.readFileSync(outFile);
    if (outFile !== result.file) safeUnlink(outFile);
    await ctx.sock.sendMessage(ctx.chatId, { sticker: outBuffer }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
    if (result.trimmed) {
      await ctx.reply('ó: los animados son de 6 s como máx., corté tu video.');
    }
  } catch (err) {
    log.error({ err }, 'Error creando sticker animado');
    await ctx.reply('No conseguí hacer el sticker animado. Intenta un GIF o video más corto (máx. 6 s).');
  } finally {
    safeUnlink(inputPath);
  }
}

async function handleAudio30(ctx: Parameters<CommandDef['handler']>[0]): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media || media.kind !== 'audio') {
    await ctx.reply(
      'para el audio30 necesito un audio (máx. 30 s): responde a uno con /audio30.',
    );
    return;
  }
  const audioPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
  fs.writeFileSync(audioPath, media.buffer);
  let cover: string | null = null;
  try {
    // ¿Hay una imagen citada además del audio? El audio viene citado; la imagen
    // tendría que venir en el mismo mensaje, así que si no hay, usamos portada.
    cover = await makeAudioCover(ctx.config.tempDir);
    await reactWorking(ctx);
    const built = await buildSoundStickerFromImageAndAudio(cover, audioPath, ctx.config.maxAudioSeconds);
    await sendBuiltSoundSticker(ctx.sock, ctx.chatId, built, ctx.msg);
    await reactDone(ctx);
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
    incrementCounter(ctx.db, 'sound_stickers');
  } catch (err) {
    log.error({ err }, 'Error en audio30');
    await reactError(ctx);
    await ctx.reply('No conseguí montar tu sticker con sonido. Manda otro audio (máx. 30 s).');
  } finally {
    safeUnlink(audioPath);
    if (cover) safeUnlink(cover);
  }
}

export const stickerCommands: CommandDef[] = [
  {
    name: 'sticker',
    aliases: ['s'],
    description: 'Convierte una imagen en sticker (responde la imagen).',
    usage: '/sticker (respondiendo una imagen)',
    category: 'stickers',
    handler: handleSticker,
  },
  {
    name: 'toimg',
    description: 'Convierte un sticker en imagen.',
    usage: '/toimg (respondiendo un sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'sticker') {
        await ctx.reply('Responde un sticker con /toimg para convertirlo en imagen.');
        return;
      }
      try {
        const png = await stickerToPng(media.buffer);
        await ctx.sock.sendMessage(ctx.chatId, { image: png, caption: 'Aquí está tu sticker como imagen 🖼️' }, { quoted: ctx.msg });
      } catch {
        await ctx.reply('No pude convertir ese sticker en imagen.');
      }
    },
  },
  {
    name: 'tomedia',
    description: 'Baja la mídia citada y reenvia como archivo.',
    usage: '/tomedia (respondiendo una foto, video, audio o sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media) {
        await ctx.reply('Responde una foto, video, audio o sticker con /tomedia.');
        return;
      }
      const ext = extFromMime(media.mime);
      const fileName = media.fileName ?? `chaka-media${ext}`;
      try {
        if (media.kind === 'image') {
          await ctx.sock.sendMessage(ctx.chatId, { document: media.buffer, fileName, mimetype: media.mime }, { quoted: ctx.msg });
        } else if (media.kind === 'video') {
          await ctx.sock.sendMessage(ctx.chatId, { document: media.buffer, fileName, mimetype: media.mime }, { quoted: ctx.msg });
        } else if (media.kind === 'audio') {
          await ctx.sock.sendMessage(ctx.chatId, { document: media.buffer, fileName, mimetype: media.mime }, { quoted: ctx.msg });
        } else {
          const png = await stickerToPng(media.buffer);
          await ctx.sock.sendMessage(ctx.chatId, { document: png, fileName: 'sticker.png', mimetype: 'image/png' }, { quoted: ctx.msg });
        }
      } catch {
        await ctx.reply('No conseguí reenviar ese archivo.');
      }
    },
  },
  {
    name: 'stickertexto',
    description: 'Crea un sticker con texto.',
    usage: '/stickertexto [texto]',
    category: 'stickers',
    handler: async (ctx) => {
      const text = sanitize(ctx.text, 120);
      if (!text) {
        await ctx.reply('Escribe el texto. Uso: /stickertexto HOLA GRUPO');
        return;
      }
      try {
        const sticker = await textToSticker(text);
        await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
        bump('stickersCreated');
        incrementCounter(ctx.db, 'stickers_created');
      } catch {
        await ctx.reply('No conseguí hacer ese sticker de texto.');
      }
    },
  },
  {
    name: 'stickeranimado',
    description: 'Convierte un GIF o video corto en sticker animado (máx. 6 s).',
    usage: '/stickeranimado (respondiendo un GIF o video)',
    category: 'stickers',
    handler: async (ctx) => handleAnimated(ctx),
  },
  {
    name: 'audio30',
    aliases: ['stickerconaudio'],
    description: 'Audio de hasta 30 s + imagen = sticker con sonido de verdad.',
    usage: '/audio30 (respondiendo un audio o nota de voz)',
    category: 'stickers',
    handler: handleAudio30,
  },
  {
    name: 'pack',
    description: 'Crea y gestiona packs de stickers.',
    usage: '/pack crear <nombre> | /pack listar | /pack ver <id> | /pack agregar <id> (respondiendo un sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'crear') {
        const name = sanitize(ctx.args.slice(1).join(' '), 60);
        if (!name) {
          await ctx.reply('Dale un nombre al pack. Uso: /pack crear Los bravos');
          return;
        }
        const id = createPack(ctx.db, name, ctx.senderJid, ctx.groupId);
        await ctx.reply(`pack *${name}* creado (ID ${id}) 🎨 · añade stickers con /pack agregar ${id}`);
        return;
      }
      if (sub === 'listar' || sub === 'lista' || !sub) {
        const packs = listPacks(ctx.db, ctx.senderJid);
        if (packs.length === 0) {
          await ctx.reply('No tienes packs aún. Crea uno con: /pack crear <nombre>');
          return;
        }
        const lines = packs.map((p) => `• #${p.id} *${p.name}* — ${p.items} stickers (${p.category ?? 'general'})`);
        await ctx.reply(`*Tus packs de stickers:*\n\n${lines.join('\n')}\n\nPara ver un: /pack ver <id>`);
        return;
      }
      if (sub === 'agregar') {
        const packId = Number.parseInt(ctx.args[1] ?? '', 10);
        if (!packId) {
          await ctx.reply('Uso: /pack agregar <id> respondiendo a un sticker.');
          return;
        }
        const media = await downloadQuotedOrOwnMedia(ctx);
        if (!media || (media.kind !== 'sticker' && media.kind !== 'image')) {
          await ctx.reply('Responde un sticker o imagen con /pack agregar <id>.');
          return;
        }
        try {
          let sticker = media.buffer;
          if (media.kind === 'image') sticker = await imageToSticker(media.buffer);
          const saved = saveStickerToPack(ctx.db, ctx.config.dataDir, packId, sticker);
          await ctx.reply(`Sticker salvo no pack #${packId} ✅`);
          void saved;
        } catch (err) {
          await ctx.reply(err instanceof Error ? err.message : 'No pude guardar el sticker en ese pack.');
        }
        return;
      }
      if (sub === 'ver') {
        const packId = Number.parseInt(ctx.args[1] ?? '', 10);
        if (!packId) {
          await ctx.reply('Uso: /pack ver <id>');
          return;
        }
        const files = getPackFiles(ctx.db, packId);
        if (files.length === 0) {
          await ctx.reply('Ese pack no existe o está vacío.');
          return;
        }
        await ctx.reply(`Mandando os ${files.length} stickers do pack #${packId}:`);
        for (const f of files.slice(0, 10)) {
          try {
            await ctx.sock.sendMessage(ctx.chatId, { sticker: fs.readFileSync(f) });
          } catch {
            /* seguir con el siguiente */
          }
        }
        if (files.length > 10) {
          await ctx.reply(`...y más ${files.length - 10}. El pack es grande.`);
        }
        return;
      }
      await ctx.reply('Uso: /pack crear <nombre> | /pack listar | /pack ver <id> | /pack agregar <id>');
    },
  },
];
