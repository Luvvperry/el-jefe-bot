import fs from 'fs';
import type { CommandDef, CommandContext } from '../types';
import { downloadQuotedOrOwnMedia } from './helpers';
import { tempFile, safeUnlink, fileSizeOk, probeDuration } from '../utils/files';
import { removeLetterbox, changeVolume, trimMedia, videoToMp3, mediaToMp4, compressVideo, parseTime, formatTime, MAX_EDIT_OUTPUT_BYTES } from '../media/editor';
import { getLogger } from '../utils/logger';

const log = getLogger();

function extFromMime(mime: string): string {
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('mov') || mime.includes('quicktime')) return '.mov';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  if (mime.includes('ogg') || mime.includes('opus')) return '.ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return '.mp3';
  if (mime.includes('m4a')) return '.m4a';
  if (mime.includes('wav')) return '.wav';
  return '.bin';
}

type MediaInput = { path: string; kind: 'video' | 'audio' | 'image' | 'sticker'; mime: string };

async function getMediaInput(ctx: CommandContext, kinds: MediaInput['kind'][]): Promise<MediaInput | null> {
  const media = await downloadQuotedOrOwnMedia(ctx);
  if (!media || !kinds.includes(media.kind as MediaInput['kind'])) return null;
  const inputPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
  fs.writeFileSync(inputPath, media.buffer);
  return { path: inputPath, kind: media.kind as MediaInput['kind'], mime: media.mime };
}

async function sendVideo(ctx: CommandContext, file: string, caption: string): Promise<void> {
  if (!fileSizeOk(file, MAX_EDIT_OUTPUT_BYTES)) throw new Error('TOO_BIG');
  await ctx.sock.sendMessage(ctx.chatId, { video: fs.readFileSync(file), caption, mimetype: 'video/mp4' }, { quoted: ctx.msg });
}

async function sendAudio(ctx: CommandContext, file: string): Promise<void> {
  if (!fileSizeOk(file, MAX_EDIT_OUTPUT_BYTES)) throw new Error('TOO_BIG');
  await ctx.sock.sendMessage(ctx.chatId, { audio: fs.readFileSync(file), mimetype: 'audio/mpeg' }, { quoted: ctx.msg });
}

export const edicionCommands: CommandDef[] = [
  {
    name: 'sinfranjas',
    description: 'Quitar las franjas negras (letterbox) de un video o sticker.',
    usage: '/sinfranjas (respondiendo a un video o sticker)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video', 'sticker', 'image']);
      if (!input) {
        await ctx.reply('Responde a un video o sticker con /sinfranjas, wey.');
        return;
      }
      try {
        const out = await removeLetterbox(input.path, ctx.config.tempDir);
        if (!out) {
          await ctx.reply('Ese video no tiene franjas negras, compa. Ya está completo.');
          return;
        }
        await sendVideo(ctx, out, '✂️ Sin franjas, wey. Así se ve completo.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /sinfranjas');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude quitarle las franjas a ese video, wey. Prueba con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'volumen',
    description: 'Cambiar el volumen de un video o audio (ej: 3 = 3 veces más fuerte).',
    usage: '/volumen <número> (respondiendo a un video o audio)',
    category: 'utilidades',
    handler: async (ctx) => {
      const factor = Number.parseFloat(ctx.args[0] ?? '');
      if (!Number.isFinite(factor) || factor < 0.1 || factor > 5) {
        await ctx.reply('Pon un número entre 0.1 y 5, wey. Uso: /volumen 3 (respondiendo a un video o audio)');
        return;
      }
      const input = await getMediaInput(ctx, ['video', 'audio']);
      if (!input) {
        await ctx.reply('Responde a un video o audio con /volumen <número>, wey.');
        return;
      }
      try {
        const out = await changeVolume(input.path, ctx.config.tempDir, factor, input.kind === 'video');
        if (input.kind === 'video') {
          await sendVideo(ctx, out, `🔊 Volumen x${factor}, wey.`);
        } else {
          await sendAudio(ctx, out);
          await ctx.reply(`🔊 Volumen x${factor}, wey.`);
        }
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /volumen');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude cambiarle el volumen a eso, wey.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'cortar',
    description: 'Recortar un audio o video entre dos tiempos (ej: 0:10 0:25).',
    usage: '/cortar <inicio> <fin> (respondiendo a un audio o video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const start = parseTime(ctx.args[0] ?? '');
      const end = parseTime(ctx.args[1] ?? '');
      if (start === null || end === null || end <= start) {
        await ctx.reply('Pon dos tiempos válidos, wey. Uso: /cortar 0:10 0:25 (respondiendo a un audio o video)');
        return;
      }
      if (end - start > 300) {
        await ctx.reply('Nel, el recorte es de máx. 5 minutos, wey.');
        return;
      }
      const input = await getMediaInput(ctx, ['video', 'audio']);
      if (!input) {
        await ctx.reply('Responde a un video o audio con /cortar <inicio> <fin>, wey.');
        return;
      }
      try {
        const out = await trimMedia(input.path, ctx.config.tempDir, start, end, input.kind === 'video');
        if (input.kind === 'video') {
          await sendVideo(ctx, out, `✂️ Recortado de ${formatTime(start)} a ${formatTime(end)}, wey.`);
        } else {
          await sendAudio(ctx, out);
          await ctx.reply(`✂️ Recortado de ${formatTime(start)} a ${formatTime(end)}, wey.`);
        }
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /cortar');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude recortar eso, wey. Prueba con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'tomp3',
    description: 'Sacar el audio MP3 de un video.',
    usage: '/tomp3 (respondiendo a un video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video']);
      if (!input) {
        await ctx.reply('Responde a un video con /tomp3, wey.');
        return;
      }
      try {
        const out = await videoToMp3(input.path, ctx.config.tempDir);
        await sendAudio(ctx, out);
        await ctx.reply('🎵 Aquí está el audio de ese video, wey.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /tomp3');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El audio quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude sacarle el audio a ese video, wey.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'tomp4',
    description: 'Convertir un sticker o imagen a video MP4.',
    usage: '/tomp4 (respondiendo a un sticker o imagen)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['sticker', 'image', 'video']);
      if (!input) {
        await ctx.reply('Responde a un sticker o imagen con /tomp4, wey.');
        return;
      }
      try {
        const out = await mediaToMp4(input.path, ctx.config.tempDir);
        await sendVideo(ctx, out, '🎬 Aquí está tu sticker como video, wey.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /tomp4');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El video quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude convertir eso a video, wey.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'quality',
    description: 'Comprimir un video a ~450 kB para que pese poco.',
    usage: '/quality (respondiendo a un video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video']);
      if (!input) {
        await ctx.reply('Responde a un video con /quality, wey.');
        return;
      }
      try {
        const before = fs.statSync(input.path).size;
        const out = await compressVideo(input.path, ctx.config.tempDir, 450);
        const after = fs.statSync(out).size;
        const duration = await probeDuration(input.path);
        await sendVideo(
          ctx,
          out,
          `🗜️ *Comprimido, wey.*\n\n• Antes: ${(before / 1024).toFixed(0)} kB\n• Ahora: ${(after / 1024).toFixed(0)} kB` +
            (duration ? `\n• Duración: ${formatTime(duration)}` : ''),
        );
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /quality');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El video quedó muy pesado para WhatsApp (más de 64 MB).');
        else await ctx.reply('No pude comprimir ese video, wey. Prueba con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
];
