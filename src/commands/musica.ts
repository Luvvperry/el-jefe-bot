import fs from 'fs';
import type { CommandDef, CommandContext } from '../types';
import {
  searchYouTubeCascade,
  downloadAudio,
  downloadVideo,
  isUrl,
  getInfo,
  coverUrlFor,
  downloadThumbnail,
  MAX_SEND_VIDEO_BYTES,
} from '../media/ytdlp';
import { safeUnlink, probeDuration } from '../utils/files';
import { sanitize } from '../utils/text';
import { trimMedia } from '../media/editor';

const MAX_PLAY_SECONDS = 20 * 60;

interface ResolvedTarget {
  url: string;
  title: string;
  coverUrl: string | null;
}

async function resolveQuery(query: string): Promise<ResolvedTarget | null> {
  if (isUrl(query)) {
    const info = await getInfo(query);
    return { url: query, title: info?.title ?? query, coverUrl: coverUrlFor(info) };
  }
  const found = await searchYouTubeCascade(query);
  if (!found) return null;
  return {
    url: found.webpage_url ?? `https://www.youtube.com/watch?v=${found.id}`,
    title: found.title,
    coverUrl: coverUrlFor(found),
  };
}

/** Mensaje cuando la búsqueda falló por bloqueo/red (no es "no existe"). */
async function replySearchFailed(ctx: CommandContext, what: string): Promise<void> {
  await ctx.reply(`YouTube no me dejó buscar ${what} ahora. Inténtalo de nuevo en un rato.`);
}

/** Enviar el audio del /play con su portada como imagen (cuando se pudo bajar). */
export async function sendPlayResult(
  ctx: CommandContext,
  audio: { file: string; title: string },
  target: ResolvedTarget,
): Promise<void> {
  const buffer = fs.readFileSync(audio.file);
  let coverFile: string | null = null;
  if (target.coverUrl) {
    coverFile = await downloadThumbnail(target.coverUrl, ctx.config.tempDir);
  }
  try {
    if (coverFile) {
      await ctx.sock.sendMessage(
        ctx.chatId,
        { image: fs.readFileSync(coverFile), caption: `🎧 *${audio.title}*` },
        { quoted: ctx.msg },
      );
    }
    await ctx.sock.sendMessage(
      ctx.chatId,
      { audio: buffer, mimetype: 'audio/mpeg', fileName: `${audio.title}.mp3` },
      { quoted: ctx.msg },
    );
    await ctx.reply(`🎧 *${audio.title}*\n🔗 ${target.url}`);
  } finally {
    if (coverFile) safeUnlink(coverFile);
  }
}

export const musicaCommands: CommandDef[] = [
  {
    name: 'play',
    aliases: ['song', 'cancion', 'ytmp3'],
    description: 'Buscar y tocar una música de YouTube (audio). Sin limites.',
    usage: '/play [artista - música o link de YouTube]',
    category: 'musica',
    handler: async (ctx) => {
      const query = sanitize(ctx.text, 300);
      if (!query) {
        await ctx.reply('Qué música quieres? Uso: /play Luis Miguel - La Incondicional');
        return;
      }
      await ctx.reply('🎵 Buscando tu música... dame unos segundos.');
      let target: ResolvedTarget | null = null;
      try {
        target = await resolveQuery(query);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Ya estoy descargando otras 2 músicas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'SEARCH_FAILED') {
          await replySearchFailed(ctx, 'esa música');
          return;
        }
        if (isUrl(query)) {
          await ctx.reply('No conseguí leer ese link ahora. Inténtalo de nuevo en un rato.');
          return;
        }
        await ctx.reply('No encontré esa música ni buscando de varias formas. Prueba con otro nombre, con el artista y el título, o pega el link de YouTube.');
        return;
      }
      if (!target) {
        await ctx.reply('No encontré esa música ni buscando de varias formas. Prueba con otro nombre, con el artista y el título, o pega el link de YouTube.');
        return;
      }
      let audio: { file: string; title: string; duration: number | null } | null = null;
      try {
        audio = await downloadAudio(target.url, ctx.config.tempDir);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Ya estoy descargando otras 2 músicas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'TOO_LONG') {
          await ctx.reply('Esa música es demasiado larga (más de 20 minutos). Pide una más corta.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await ctx.reply('Ese audio quedó demasiado pesado para el WhatsApp.');
          return;
        }
        await ctx.reply('No conseguí bajar esa música ahora. Inténtalo de nuevo en un rato.');
        return;
      }
      try {
        await sendPlayResult(ctx, audio, target);
      } catch {
        await ctx.reply('La descargué pero no pude enviarla. Inténtalo de nuevo.');
      } finally {
        safeUnlink(audio.file);
      }
    },
  },
  {
    name: 'ytvideo',
    aliases: ['video'],
    description: 'Buscar y mandar un video de YouTube (máx. 720p, 50 MB). Sin limites.',
    usage: '/ytvideo [búsqueda o link] [segundos]',
    category: 'musica',
    handler: async (ctx) => {
      // Último argumento numérico opcional = cortar para N segundos.
      const args = [...ctx.args];
      let trimSeconds: number | null = null;
      const last = args[args.length - 1];
      if (last && /^\d+$/.test(last) && args.length > 1) {
        trimSeconds = Math.min(Math.max(Number.parseInt(last, 10), 1), 600);
        args.pop();
      }
      const query = sanitize(args.join(' '), 300);
      if (!query) {
        await ctx.reply('Qué video quieres? Uso: /ytvideo perritos graciosos');
        return;
      }
      await ctx.reply('🎬 Buscando tu video... dame unos segundos.');
      let target: ResolvedTarget | null = null;
      try {
        target = await resolveQuery(query);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Ya estoy descargando otras 2 cosas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'SEARCH_FAILED') {
          await replySearchFailed(ctx, 'ese video');
          return;
        }
        if (isUrl(query)) {
          await ctx.reply('No conseguí leer ese link ahora. Inténtalo de nuevo en un rato.');
          return;
        }
        await ctx.reply('No encontré ese video ni buscando de varias formas. Intenta con otro nombre o un link de YouTube.');
        return;
      }
      if (!target) {
        await ctx.reply('No encontré ese video ni buscando de varias formas. Intenta con otro nombre o un link de YouTube.');
        return;
      }
      let video: { file: string; title: string; duration: number | null } | null = null;
      try {
        video = await downloadVideo(target.url, ctx.config.tempDir, 720, 50 * 1024 * 1024);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Ya estoy descargando otras 2 cosas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await ctx.reply('Ese video está demasiado pesado para el WhatsApp (más de 50 MB). Intenta con uno más corto.');
          return;
        }
        await ctx.reply('No conseguí bajar ese video ahora. Inténtalo de nuevo en un rato.');
        return;
      }
      try {
        let file = video.file;
        let trimmedNote = '';
        if (trimSeconds !== null) {
          const duration = await probeDuration(file);
          if (duration !== null && duration > trimSeconds) {
            const trimmed = await trimMedia(file, ctx.config.tempDir, 0, trimSeconds, true);
            safeUnlink(file);
            file = trimmed;
            trimmedNote = ` (cortado para ${trimSeconds} s)`;
          }
        }
        if (fs.statSync(file).size > MAX_SEND_VIDEO_BYTES) {
          await ctx.reply('Ese video quedó demasiado pesado para el WhatsApp. Intenta con uno más corto.');
          return;
        }
        await ctx.sock.sendMessage(
          ctx.chatId,
          { video: fs.readFileSync(file), caption: `🎬 *${video.title}*${trimmedNote}\n🔗 ${target.url}`, mimetype: 'video/mp4' },
          { quoted: ctx.msg },
        );
        if (file !== video.file) safeUnlink(file);
      } catch {
        await ctx.reply('La descargué pero no pude enviarla. Inténtalo de nuevo.');
      } finally {
        safeUnlink(video.file);
      }
    },
  },
];

export { MAX_PLAY_SECONDS };
