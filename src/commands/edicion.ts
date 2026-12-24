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
    description: 'Sacar las franjas pretas (letterbox) de un video o sticker.',
    usage: '/sinfranjas (respondiendo un video o sticker)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video', 'sticker', 'image']);
      if (!input) {
        await ctx.reply('Responde un video o sticker con /sinfranjas.');
        return;
      }
      try {
        const out = await removeLetterbox(input.path, ctx.config.tempDir);
        if (!out) {
          await ctx.reply('Ese video no tiene franjas pretas. Ya está completo.');
          return;
        }
        await sendVideo(ctx, out, '✂️ Sin franjas. Así queda completo.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /sinfranjas');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí sacar las franjas de ese video. Intenta con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'volumen',
    description: 'Cambiar el volume de un video o audio (ej.: 3 = 3 veces más alto).',
    usage: '/volumen <número> (respondiendo un video o audio)',
    category: 'utilidades',
    handler: async (ctx) => {
      const factor = Number.parseFloat(ctx.args[0] ?? '');
      if (!Number.isFinite(factor) || factor < 0.1 || factor > 5) {
        await ctx.reply('Pon un número entre 0.1 y 5. Uso: /volumen 3 (respondiendo un video o audio)');
        return;
      }
      const input = await getMediaInput(ctx, ['video', 'audio']);
      if (!input) {
        await ctx.reply('Responde un video o audio con /volumen <número>.');
        return;
      }
      try {
        const out = await changeVolume(input.path, ctx.config.tempDir, factor, input.kind === 'video');
        if (input.kind === 'video') {
          await sendVideo(ctx, out, `🔊 Volume x${factor}.`);
        } else {
          await sendAudio(ctx, out);
          await ctx.reply(`🔊 Volume x${factor}.`);
        }
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /volumen');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí cambiar el volume de esto.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'cortar',
    description: 'Cortar un audio o video entre dos tempos (ej.: 0:10 0:25).',
    usage: '/cortar <início> <fin> (respondiendo un audio o video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const start = parseTime(ctx.args[0] ?? '');
      const end = parseTime(ctx.args[1] ?? '');
      if (start === null || end === null || end <= start) {
        await ctx.reply('Pon dos tempos válidos. Uso: /cortar 0:10 0:25 (respondiendo un audio o video)');
        return;
      }
      if (end - start > 300) {
        await ctx.reply('No, el corte es de 5 minutos como máx.');
        return;
      }
      const input = await getMediaInput(ctx, ['video', 'audio']);
      if (!input) {
        await ctx.reply('Responde un video o audio con /cortar <início> <fin>.');
        return;
      }
      try {
        const out = await trimMedia(input.path, ctx.config.tempDir, start, end, input.kind === 'video');
        if (input.kind === 'video') {
          await sendVideo(ctx, out, `✂️ Cortado de ${formatTime(start)} hasta ${formatTime(end)}.`);
        } else {
          await sendAudio(ctx, out);
          await ctx.reply(`✂️ Cortado de ${formatTime(start)} hasta ${formatTime(end)}.`);
        }
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /cortar');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El resultado quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí cortar eso. Intenta con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'tomp3',
    description: 'Sacar el audio MP3 de un video.',
    usage: '/tomp3 (respondiendo un video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video']);
      if (!input) {
        await ctx.reply('Responde un video con /tomp3.');
        return;
      }
      try {
        const out = await videoToMp3(input.path, ctx.config.tempDir);
        await sendAudio(ctx, out);
        await ctx.reply('🎵 Aquí está el audio de ese video.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /tomp3');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El audio quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí sacar el audio de ese video.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'tomp4',
    description: 'Converter un sticker o imagen para video MP4.',
    usage: '/tomp4 (respondiendo un sticker o imagen)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['sticker', 'image', 'video']);
      if (!input) {
        await ctx.reply('Responde un sticker o imagen con /tomp4.');
        return;
      }
      try {
        const out = await mediaToMp4(input.path, ctx.config.tempDir);
        await sendVideo(ctx, out, '🎬 Aquí está tu sticker como video.');
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /tomp4');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El video quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí converter eso para video.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
  {
    name: 'quality',
    description: 'Comprimir un video para ~450 kB para pesar poco.',
    usage: '/quality (respondiendo un video)',
    category: 'utilidades',
    handler: async (ctx) => {
      const input = await getMediaInput(ctx, ['video']);
      if (!input) {
        await ctx.reply('Responde un video con /quality.');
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
          `🗜️ *Comprimido.*\n\n• Antes: ${(before / 1024).toFixed(0)} kB\n• Ahora: ${(after / 1024).toFixed(0)} kB` +
            (duration ? `\n• Duração: ${formatTime(duration)}` : ''),
        );
        safeUnlink(out);
      } catch (err) {
        log.error({ err }, 'Error en /quality');
        const e = err as Error;
        if (e.message === 'TOO_BIG') await ctx.reply('El video quedó mucho pesado para el WhatsApp (más de 64 MB).');
        else await ctx.reply('No conseguí comprimir ese video. Intenta con otro.');
      } finally {
        safeUnlink(input.path);
      }
    },
  },
];
