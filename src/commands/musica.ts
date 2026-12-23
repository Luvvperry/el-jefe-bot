import fs from 'fs';
import type { CommandDef, CommandContext } from '../types';
import { searchYouTube, downloadAudio, downloadVideo, isUrl, getInfo, MAX_SEND_VIDEO_BYTES } from '../media/ytdlp';
import { safeUnlink, probeDuration } from '../utils/files';
import { sanitize } from '../utils/text';
import { trimMedia } from '../media/editor';

const MAX_PLAY_SECONDS = 20 * 60;

async function resolveQuery(ctx: CommandContext, query: string): Promise<{ url: string; title: string } | null> {
  if (isUrl(query)) {
    const info = await getInfo(query);
    return { url: query, title: info?.title ?? query };
  }
  const found = await searchYouTube(query);
  if (!found) return null;
  return { url: found.webpage_url ?? `https://www.youtube.com/watch?v=${found.id}`, title: found.title };
}

export const musicaCommands: CommandDef[] = [
  {
    name: 'play',
    aliases: ['song', 'cancion', 'ytmp3'],
    description: 'Buscar y tocar una canción de YouTube (audio). Sin límites.',
    usage: '/play [artista - canción o enlace de YouTube]',
    category: 'musica',
    handler: async (ctx) => {
      const query = sanitize(ctx.text, 300);
      if (!query) {
        await ctx.reply('¿Qué rola quieres, wey? Uso: /play Luis Miguel - La Incondicional');
        return;
      }
      await ctx.reply('🎵 Buscando tu rola, wey... dame unos segundos.');
      let target: { url: string; title: string } | null = null;
      try {
        target = await resolveQuery(ctx, query);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Nel, wey, ya estoy bajando otras 2 rolas. Espera tantito y vuelve a pedirla.');
          return;
        }
        await ctx.reply('No encontré esa rola, compa. Prueba con otro nombre o un enlace de YouTube.');
        return;
      }
      if (!target) {
        await ctx.reply('No encontré esa rola, compa. Prueba con otro nombre o un enlace de YouTube.');
        return;
      }
      let audio: { file: string; title: string; duration: number | null } | null = null;
      try {
        audio = await downloadAudio(target.url, ctx.config.tempDir);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Nel, wey, ya estoy bajando otras 2 rolas. Espera tantito y vuelve a pedirla.');
          return;
        }
        if (e.message === 'TOO_LONG') {
          await ctx.reply('Esa rola está muy larga (más de 20 minutos), wey. Pide una más corta.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await ctx.reply('Ese audio quedó muy pesado para WhatsApp, wey.');
          return;
        }
        await ctx.reply('No pude bajar esa rola ahorita. Inténtalo de nuevo en un rato.');
        return;
      }
      try {
        const buffer = fs.readFileSync(audio.file);
        await ctx.sock.sendMessage(
          ctx.chatId,
          { audio: buffer, mimetype: 'audio/mpeg', fileName: `${audio.title}.mp3` },
          { quoted: ctx.msg },
        );
        await ctx.reply(`🎧 *${audio.title}*\n🔗 ${target.url}`);
      } catch {
        await ctx.reply('La bajé pero no pude mandarla, wey. Inténtalo de nuevo.');
      } finally {
        safeUnlink(audio.file);
      }
    },
  },
  {
    name: 'ytvideo',
    aliases: ['video'],
    description: 'Buscar y mandar un video de YouTube (máx. 720p, 50 MB). Sin límites.',
    usage: '/ytvideo [búsqueda o enlace] [segundos]',
    category: 'musica',
    handler: async (ctx) => {
      // Último argumento numérico opcional = recortar a N segundos.
      const args = [...ctx.args];
      let trimSeconds: number | null = null;
      const last = args[args.length - 1];
      if (last && /^\d+$/.test(last) && args.length > 1) {
        trimSeconds = Math.min(Math.max(Number.parseInt(last, 10), 1), 600);
        args.pop();
      }
      const query = sanitize(args.join(' '), 300);
      if (!query) {
        await ctx.reply('¿Qué video quieres, wey? Uso: /ytvideo perritos chistosos');
        return;
      }
      await ctx.reply('🎬 Buscando tu video, wey... dame unos segundos.');
      let target: { url: string; title: string } | null = null;
      try {
        target = await resolveQuery(ctx, query);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Nel, wey, ya estoy bajando otras 2 cosas. Espera tantito y vuelve a pedirlo.');
          return;
        }
        await ctx.reply('No encontré ese video, compa. Prueba con otro nombre o un enlace de YouTube.');
        return;
      }
      if (!target) {
        await ctx.reply('No encontré ese video, compa. Prueba con otro nombre o un enlace de YouTube.');
        return;
      }
      let video: { file: string; title: string; duration: number | null } | null = null;
      try {
        video = await downloadVideo(target.url, ctx.config.tempDir, 720, 50 * 1024 * 1024);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('Nel, wey, ya estoy bajando otras 2 cosas. Espera tantito y vuelve a pedirlo.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await ctx.reply('Ese video está muy pesado para WhatsApp (más de 50 MB), wey. Prueba con uno más corto.');
          return;
        }
        await ctx.reply('No pude bajar ese video ahorita. Inténtalo de nuevo en un rato.');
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
            trimmedNote = ` (recortado a ${trimSeconds} s)`;
          }
        }
        if (fs.statSync(file).size > MAX_SEND_VIDEO_BYTES) {
          await ctx.reply('Ese video quedó muy pesado para WhatsApp, wey. Prueba con uno más corto.');
          return;
        }
        await ctx.sock.sendMessage(
          ctx.chatId,
          { video: fs.readFileSync(file), caption: `🎬 *${video.title}*${trimmedNote}\n🔗 ${target.url}`, mimetype: 'video/mp4' },
          { quoted: ctx.msg },
        );
        if (file !== video.file) safeUnlink(file);
      } catch {
        await ctx.reply('Lo bajé pero no pude mandarlo, wey. Inténtalo de nuevo.');
      } finally {
        safeUnlink(video.file);
      }
    },
  },
];

export { MAX_PLAY_SECONDS };
