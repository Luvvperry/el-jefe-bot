import fs from 'fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CommandDef, CommandContext } from '../types';
import {
  searchYouTubeCascade,
  searchYouTubeMany,
  downloadAudio,
  downloadVideo,
  isUrl,
  getInfo,
  coverUrlFor,
  downloadThumbnail,
  MAX_SEND_VIDEO_BYTES,
  ytDlpPath,
  parseYtJsonLines,
  pickBestSearchResult,
  SEARCH_ATTEMPT_TIMEOUT_MS,
  type YtInfo,
  type SearchManyFn,
} from '../media/ytdlp';
import { safeUnlink, probeDuration } from '../utils/files';
import { sanitize } from '../utils/text';
import { trimMedia, formatTime } from '../media/editor';
import { reactWorking, reactDone, reactError } from './helpers';

const MAX_PLAY_SECONDS = 20 * 60;

const execFileAsync = promisify(execFile);

/**
 * Buscar en YouTube Music (music.youtube.com) con yt-dlp — la fuente
 * que el usuario cree que usaba el FMA para el /play. Verificado
 * 2026-12-24: el prefijo `ytsearchmusic` NO existe en este yt-dlp, pero
 * la URL de búsqueda de music.youtube.com sí se extrae (--flat-playlist)
 * y trae la canción correcta entre los 10 primeros para los 3 temas de
 * prueba (La Incondicional llegó #7 en 2026-12-24 — YTM pone otros temas
 * del artista antes del exacto; Dakiti y Tic Tic Tak arriba), en ~3 s, solo
 * música (sin lyric videos ni mezclas largas arriba). El orden varía entre
 * llamadas como en YouTube, por eso el puntaje elige entre los 5 — y si el
 * top 5 no trae nada parecido, el /play cae para el YouTube normal.
 * YTM no traen duración: el tope de 20 min se aplica igual al bajar
 * (downloadAudio) y la duración de la tarjeta sale de ahí.
 * Si YTM no responde o no trae nada parecido, devuelve [] y el que
 * llama cae para el YouTube normal.
 */
export async function searchYouTubeMusicMany(query: string, count = 5): Promise<YtInfo[]> {
  const url = `https://music.youtube.com/search?q=${encodeURIComponent(query)}`;
  try {
    const { stdout } = await execFileAsync(ytDlpPath(), ['--flat-playlist', '--dump-json', '--no-warnings', url], {
      timeout: SEARCH_ATTEMPT_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
    });
    return parseYtJsonLines(stdout)
      // Solo canciones (URLs /watch): la búsqueda mezcla álbumes, canales
      // y listas, que no se pueden bajar como audio de una canción.
      .filter((r) => (r.title ?? '').trim().length > 0 && (r.webpage_url ?? '').includes('/watch?v='))
      .slice(0, count);
  } catch {
    return [];
  }
}

/**
 * Búsqueda del /play: YouTube Music primero, YouTube normal de respaldo.
 * Solo se queda con YTM si trae algo parecido a lo pedido; si no, cae
 * para el YouTube normal (así una búsqueda que no es música no se pierde).
 */
export async function searchMusicFirst(query: string, count = 5): Promise<YtInfo[]> {
  const music = await searchYouTubeMusicMany(query, count);
  if (music.length > 0 && pickBestSearchResult(music, query)) return music;
  return searchYouTubeMany(query, count);
}

interface ResolvedTarget {
  url: string;
  title: string;
  coverUrl: string | null;
}

async function resolveQuery(query: string, searchMany: SearchManyFn = searchYouTubeMany): Promise<ResolvedTarget | null> {
  if (isUrl(query)) {
    const info = await getInfo(query);
    return { url: query, title: info?.title ?? query, coverUrl: coverUrlFor(info) };
  }
  const found = await searchYouTubeCascade(query, searchMany);
  if (!found) return null;
  return {
    url: found.webpage_url ?? `https://www.youtube.com/watch?v=${found.id}`,
    title: found.title,
    coverUrl: coverUrlFor(found),
  };
}

/** Mensaje cuando la búsqueda falló por bloqueo/red (no es "no existe"). */
async function replySearchFailed(ctx: CommandContext, what: string): Promise<void> {
  await reactError(ctx);
  await ctx.reply(`YouTube no me dejó buscar ${what} ahora. Inténtalo de nuevo en un rato.`);
}

/**
 * Enviar el /play en UNA sola entrega, como el FMA y como hacen los bots
 * de música de WhatsApp (info + audio, nunca imagen aparte + texto
 * repetido): el audio lleva el título, la portada y el enlace dentro
 * (externalAdReply). Antes mandaba 3 mensajes — imagen de portada con el
 * título, el audio y un texto repitiendo título + enlace.
 */
export async function sendPlayResult(
  ctx: CommandContext,
  audio: { file: string; title: string; duration: number | null },
  target: ResolvedTarget,
): Promise<void> {
  const buffer = fs.readFileSync(audio.file);
  let thumbnail: Buffer | undefined;
  if (target.coverUrl) {
    const coverFile = await downloadThumbnail(target.coverUrl, ctx.config.tempDir);
    try {
      if (coverFile) thumbnail = fs.readFileSync(coverFile);
    } finally {
      if (coverFile) safeUnlink(coverFile);
    }
  }
  const body = audio.duration != null ? `⏱ ${formatTime(audio.duration)} · YouTube` : 'YouTube';
  await ctx.sock.sendMessage(
    ctx.chatId,
    {
      audio: buffer,
      mimetype: 'audio/mpeg',
      fileName: `${audio.title}.mp3`,
      contextInfo: {
        externalAdReply: {
          title: audio.title,
          body,
          ...(thumbnail ? { thumbnail } : {}),
          sourceUrl: target.url,
          mediaType: 1,
        },
      },
    },
    { quoted: ctx.msg },
  );
  await sendPlayButtons(ctx, target);
}

/**
 * Botones del resultado del /play, estilo FMA: Audio (reenvía el audio)
 * y Video (manda la versión en vídeo de la misma música). El id de cada
 * botón ES el comando — al tocarlo, el router lo ejecuta como si el
 * usuario lo hubiera escrito (ver messageText en helpers.ts). Best
 * effort: si los botones no salen, el audio ya llegó.
 */
export async function sendPlayButtons(ctx: CommandContext, target: ResolvedTarget): Promise<void> {
  try {
    await ctx.sock.sendMessage(
      ctx.chatId,
      {
        replyButtons: {
          body: `🎧 *${target.title}*`,
          buttons: [
            { id: `/play ${target.url}`, text: '🎧 Audio' },
            { id: `/ytvideo ${target.url}`, text: '🎬 Video' },
          ],
        },
      },
      { quoted: ctx.msg },
    );
  } catch {
    /* los botones son un extra */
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
      // Estilo FMA: sin texto de estado — solo la reacción ⏳ en el
      // mensaje del usuario mientras busca y baja. ❌ si falla de verdad.
      const fail = async (text: string): Promise<void> => {
        await reactError(ctx);
        await ctx.reply(text);
      };
      await reactWorking(ctx);
      let target: ResolvedTarget | null = null;
      try {
        // /play busca en YouTube Music primero (fuente del FMA), con
        // YouTube normal de respaldo dentro de searchMusicFirst.
        target = await resolveQuery(query, searchMusicFirst);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await fail('Ya estoy descargando otras 2 músicas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'SEARCH_FAILED') {
          await replySearchFailed(ctx, 'esa música');
          return;
        }
        if (isUrl(query)) {
          await fail('No conseguí leer ese link ahora. Inténtalo de nuevo en un rato.');
          return;
        }
        await fail('No encontré esa música ni buscando de varias formas. Prueba con otro nombre, con el artista y el título, o pega el link de YouTube.');
        return;
      }
      if (!target) {
        await fail('No encontré esa música ni buscando de varias formas. Prueba con otro nombre, con el artista y el título, o pega el link de YouTube.');
        return;
      }
      let audio: { file: string; title: string; duration: number | null } | null = null;
      try {
        audio = await downloadAudio(target.url, ctx.config.tempDir);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await fail('Ya estoy descargando otras 2 músicas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'TOO_LONG') {
          await fail('Esa música es demasiado larga (más de 20 minutos). Pide una más corta.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await fail('Ese audio quedó demasiado pesado para el WhatsApp.');
          return;
        }
        await fail('No conseguí bajar esa música ahora. Inténtalo de nuevo en un rato.');
        return;
      }
      try {
        await sendPlayResult(ctx, audio, target);
        await reactDone(ctx);
      } catch {
        await fail('La descargué pero no pude enviarla. Inténtalo de nuevo.');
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
      // Estilo FMA: sin texto de estado — solo la reacción ⏳ en el
      // mensaje del usuario mientras busca y baja. ❌ si falla de verdad.
      const fail = async (text: string): Promise<void> => {
        await reactError(ctx);
        await ctx.reply(text);
      };
      await reactWorking(ctx);
      let target: ResolvedTarget | null = null;
      try {
        target = await resolveQuery(query);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await fail('Ya estoy descargando otras 2 cosas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'SEARCH_FAILED') {
          await replySearchFailed(ctx, 'ese video');
          return;
        }
        if (isUrl(query)) {
          await fail('No conseguí leer ese link ahora. Inténtalo de nuevo en un rato.');
          return;
        }
        await fail('No encontré ese video ni buscando de varias formas. Intenta con otro nombre o un link de YouTube.');
        return;
      }
      if (!target) {
        await fail('No encontré ese video ni buscando de varias formas. Intenta con otro nombre o un link de YouTube.');
        return;
      }
      let video: { file: string; title: string; duration: number | null } | null = null;
      try {
        video = await downloadVideo(target.url, ctx.config.tempDir, 720, 50 * 1024 * 1024);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await fail('Ya estoy descargando otras 2 cosas. Espera un poco y pide de nuevo.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await fail('Ese video está demasiado pesado para el WhatsApp (más de 50 MB). Intenta con uno más corto.');
          return;
        }
        await fail('No conseguí bajar ese video ahora. Inténtalo de nuevo en un rato.');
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
          await fail('Ese video quedó demasiado pesado para el WhatsApp. Intenta con uno más corto.');
          return;
        }
        await ctx.sock.sendMessage(
          ctx.chatId,
          { video: fs.readFileSync(file), caption: `🎬 *${video.title}*${trimmedNote}\n🔗 ${target.url}`, mimetype: 'video/mp4' },
          { quoted: ctx.msg },
        );
        await reactDone(ctx);
        if (file !== video.file) safeUnlink(file);
      } catch {
        await fail('La descargué pero no pude enviarla. Inténtalo de nuevo.');
      } finally {
        safeUnlink(video.file);
      }
    },
  },
];

export { MAX_PLAY_SECONDS };
