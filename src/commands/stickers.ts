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
import { downloadQuotedOrOwnMedia, messageText } from './helpers';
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
      'nel, wey. para un sticker necesito una imagen: respóndela con /sticker.',
    );
    return;
  }

  if (media.kind === 'video' || (media.kind === 'document' && media.mime.includes('gif'))) {
    await handleAnimated(ctx, media.buffer, media.mime);
    return;
  }
  if (media.kind !== 'image') {
    await ctx.reply('Eso no me sirve para sticker, compa. Manda una imagen (JPG, PNG o WEBP).');
    return;
  }
  if (media.buffer.length > ctx.config.maxImageBytes) {
    await ctx.reply('Esa imagen está muy pesada, wey (máx. 10 MB). Manda una más ligera.');
    return;
  }
  const ok = await isSupportedImage(media.buffer);
  if (!ok) {
    await ctx.reply('No reconocí ese formato de imagen. Prueba con JPG, PNG o WEBP.');
    return;
  }
  try {
    let sticker = await imageToSticker(media.buffer);
    // /wm: aplica a firma do usuário no sticker, se definida.
    const sig = getStickerSignature(ctx.db, ctx.senderJid);
    if (sig) sticker = await applySignatureStatic(sticker, sig);
    await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
  } catch (err) {
    log.error({ err }, 'Error creando sticker');
    await ctx.reply('No pude convertir esa imagen a sticker, wey. Prueba con otra.');
  }
}

async function handleAnimated(ctx: Parameters<CommandDef['handler']>[0], buffer?: Buffer, mime?: string): Promise<void> {
  let inputBuffer = buffer;
  let inputMime = mime;
  if (!inputBuffer) {
    const media = await downloadQuotedOrOwnMedia(ctx);
    if (!media || (media.kind !== 'video' && media.kind !== 'document')) {
      await ctx.reply('para un sticker animado necesito un GIF o video corto: /stickeranimado.');
      return;
    }
    inputBuffer = media.buffer;
    inputMime = media.mime;
  }
  if (inputBuffer.length > ctx.config.maxVideoBytes) {
    await ctx.reply('Ese video está muy pesado, wey (máx. 16 MB). Manda uno más corto.');
    return;
  }
  const inputPath = tempFile(ctx.config.tempDir, extFromMime(inputMime ?? 'video/mp4'));
  fs.writeFileSync(inputPath, inputBuffer);
  try {
    const result = await mediaToAnimatedSticker(inputPath, ctx.config.tempDir);
    // /wm: aplica a firma do usuário no sticker animado, se definida.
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
      await ctx.reply('ojo, wey: los animados son de máx. 6 s, recorté tu video.');
    }
  } catch (err) {
    log.error({ err }, 'Error creando sticker animado');
    await ctx.reply('No pude hacer el sticker animado. Prueba con un GIF o video más corto (máx. 6 s).');
  } finally {
    safeUnlink(inputPath);
  }
}

async function handleAudio30(ctx: Parameters<CommandDef['handler']>[0]): Promise<void> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media || media.kind !== 'audio') {
    await ctx.reply(
      'para el audio30 necesito un audio (máx. 30 s): respóndelo con /audio30.',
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
    const built = await buildSoundStickerFromImageAndAudio(cover, audioPath, ctx.config.maxAudioSeconds);
    await sendBuiltSoundSticker(ctx.sock, ctx.chatId, built, ctx.msg);
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
    incrementCounter(ctx.db, 'sound_stickers');
  } catch (err) {
    log.error({ err }, 'Error en audio30');
    await ctx.reply('No pude armar tu sticker con sonido, wey. Manda otro audio (máx. 30 s).');
  } finally {
    safeUnlink(audioPath);
    if (cover) safeUnlink(cover);
  }
}

export const stickerCommands: CommandDef[] = [
  {
    name: 'sticker',
    aliases: ['s'],
    description: 'Convertir una imagen en sticker (responde a la imagen).',
    usage: '/sticker (respondiendo a una imagen)',
    category: 'stickers',
    handler: handleSticker,
  },
  {
    name: 'toimg',
    description: 'Convertir un sticker en imagen.',
    usage: '/toimg (respondiendo a un sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'sticker') {
        await ctx.reply('Responde a un sticker con /toimg para convertirlo en imagen, wey.');
        return;
      }
      try {
        const png = await stickerToPng(media.buffer);
        await ctx.sock.sendMessage(ctx.chatId, { image: png, caption: 'Aquí está tu sticker como imagen 🖼️' }, { quoted: ctx.msg });
      } catch {
        await ctx.reply('No pude convertir ese sticker a imagen.');
      }
    },
  },
  {
    name: 'tomedia',
    description: 'Descargar el medio citado y reenviarlo como archivo.',
    usage: '/tomedia (respondiendo a una foto, video, audio o sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media) {
        await ctx.reply('Responde a una foto, video, audio o sticker con /tomedia, wey.');
        return;
      }
      const ext = extFromMime(media.mime);
      const fileName = media.fileName ?? `el-jefe-media${ext}`;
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
        await ctx.reply('No pude reenviar ese archivo, wey.');
      }
    },
  },
  {
    name: 'stickertexto',
    description: 'Crear un sticker con texto.',
    usage: '/stickertexto [texto]',
    category: 'stickers',
    handler: async (ctx) => {
      const text = sanitize(ctx.text, 120);
      if (!text) {
        await ctx.reply('Escribe el texto, wey. Uso: /stickertexto HOLA GRUPO');
        return;
      }
      try {
        const sticker = await textToSticker(text);
        await ctx.sock.sendMessage(ctx.chatId, { sticker }, { quoted: ctx.msg });
        bump('stickersCreated');
        incrementCounter(ctx.db, 'stickers_created');
      } catch {
        await ctx.reply('No pude hacer ese sticker de texto.');
      }
    },
  },
  {
    name: 'stickeranimado',
    description: 'Convertir un GIF o video corto en sticker animado (máx. 6 s).',
    usage: '/stickeranimado (respondiendo a un GIF o video)',
    category: 'stickers',
    handler: async (ctx) => handleAnimated(ctx),
  },
  {
    name: 'audio30',
    aliases: ['stickerconaudio'],
    description: 'Audio de hasta 30 s + imagen = sticker con sonido de verdad.',
    usage: '/audio30 (respondiendo a un audio o nota de voz)',
    category: 'stickers',
    handler: handleAudio30,
  },
  {
    name: 'pack',
    description: 'Crear y gestionar packs de stickers.',
    usage: '/pack crear <nombre> | /pack listar | /pack ver <id> | /pack agregar <id> (respondiendo a un sticker)',
    category: 'stickers',
    handler: async (ctx) => {
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'crear') {
        const name = sanitize(ctx.args.slice(1).join(' '), 60);
        if (!name) {
          await ctx.reply('Ponle nombre al pack, wey. Uso: /pack crear Los chidos');
          return;
        }
        const id = createPack(ctx.db, name, ctx.senderJid, ctx.groupId);
        await ctx.reply(`pack *${name}* creado (ID ${id}) 🎨 · agrega stickers con /pack agregar ${id}`);
        return;
      }
      if (sub === 'listar' || sub === 'lista' || !sub) {
        const packs = listPacks(ctx.db, ctx.senderJid);
        if (packs.length === 0) {
          await ctx.reply('No tienes packs todavía. Crea uno con: /pack crear <nombre>');
          return;
        }
        const lines = packs.map((p) => `• #${p.id} *${p.name}* — ${p.items} stickers (${p.category ?? 'general'})`);
        await ctx.reply(`*Tus packs de stickers:*\n\n${lines.join('\n')}\n\nPara ver uno: /pack ver <id>`);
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
          await ctx.reply('Responde a un sticker o imagen con /pack agregar <id>, wey.');
          return;
        }
        try {
          let sticker = media.buffer;
          if (media.kind === 'image') sticker = await imageToSticker(media.buffer);
          const saved = saveStickerToPack(ctx.db, ctx.config.dataDir, packId, sticker);
          await ctx.reply(`Sticker guardado en el pack #${packId} ✅`);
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
          await ctx.reply('Ese pack no existe o está vacío, wey.');
          return;
        }
        await ctx.reply(`Mando los ${files.length} stickers del pack #${packId}:`);
        for (const f of files.slice(0, 10)) {
          try {
            await ctx.sock.sendMessage(ctx.chatId, { sticker: fs.readFileSync(f) });
          } catch {
            /* seguir con el siguiente */
          }
        }
        if (files.length > 10) {
          await ctx.reply(`...y ${files.length - 10} más. El pack es grande, wey.`);
        }
        return;
      }
      await ctx.reply('Uso: /pack crear <nombre> | /pack listar | /pack ver <id> | /pack agregar <id>');
    },
  },
];
