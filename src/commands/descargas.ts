import fs from 'fs';
import path from 'path';
import type { WASocket } from '@whiskeysockets/baileys';
import type { CommandDef, CommandContext } from '../types';
import { downloadMedia, downloadVideo, detectPlatform, isUrl, MAX_SEND_VIDEO_BYTES, tikTokYtDlpSource, withDownloadSlot } from '../media/ytdlp';
import { downloadTikTokVideo, defaultTikTokSources } from '../media/tiktok';
import { downloadQuotedOrOwnMedia } from './helpers';
import { tempFile, safeUnlink, fileSizeOk, withTimeout } from '../utils/files';
import { buildSoundSticker, sendBuiltSoundSticker } from '../stickers/sound';
import { sanitize } from '../utils/text';
import { getLogger } from '../utils/logger';
import { bump } from '../bot/state';
import { incrementCounter } from '../database';

const log = getLogger();

const MAX_SAPRO_SECONDS = 30;
/** Presupuesto total del /sapro (descarga + armado + envío). Antes no
 * había tope: el peor caso (fallback yt-dlp) pasaba de 13 min sin aviso. */
const SAPRO_OVERALL_TIMEOUT_MS = 240_000;

/**
 * "Escribiendo..." continuo: el dispatcher lo manda una vez al inicio y
 * WhatsApp lo apaga a los pocos segundos. Mientras el /sapro trabaja
 * (descarga + encode del WebP, 20-60 s en el buen caso) se refresca cada
 * 8 s para que el usuario no vea el bot "trabado" en silencio.
 */
function startTypingKeepAlive(sock: WASocket, chatId: string): { stop: () => void } {
  const tick = (): void => {
    void sock.sendPresenceUpdate('composing', chatId).catch(() => {});
  };
  tick();
  const timer = setInterval(tick, 8_000);
  timer.unref?.();
  let stopped = false;
  return {
    stop(): void {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      void sock.sendPresenceUpdate('paused', chatId).catch(() => {});
    },
  };
}

function extFromMime(mime: string): string {
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('webm')) return '.webm';
  if (mime.includes('mov') || mime.includes('quicktime')) return '.mov';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('gif')) return '.gif';
  return '.bin';
}

/** Enviar un archivo bajado como video o imagen, según su extensión. */
async function sendDownloaded(ctx: CommandContext, file: string, caption: string): Promise<void> {
  const ext = path.extname(file).toLowerCase();
  const buffer = fs.readFileSync(file);
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    await ctx.sock.sendMessage(ctx.chatId, { image: buffer, caption }, { quoted: ctx.msg });
  } else if (ext === '.gif') {
    await ctx.sock.sendMessage(
      ctx.chatId,
      { video: buffer, caption, mimetype: 'video/mp4', gifPlayback: true },
      { quoted: ctx.msg },
    );
  } else {
    await ctx.sock.sendMessage(ctx.chatId, { video: buffer, caption, mimetype: 'video/mp4' }, { quoted: ctx.msg });
  }
}

async function handleSapro(ctx: CommandContext): Promise<void> {
  // Segundos opcionales al final (máx. 30).
  const args = [...ctx.args];
  let seconds = MAX_SAPRO_SECONDS;
  const last = args[args.length - 1];
  if (last && /^\d+$/.test(last)) {
    seconds = Math.min(Math.max(Number.parseInt(last, 10), 1), MAX_SAPRO_SECONDS);
    args.pop();
  }
  const link = args.join(' ').trim();

  const typing = startTypingKeepAlive(ctx.sock, ctx.chatId);
  try {
    await withTimeout(handleSaproInner(ctx, link, seconds), SAPRO_OVERALL_TIMEOUT_MS, 'sapro');
  } catch (err) {
    const msg = (err as Error)?.message ?? '';
    if (msg.startsWith('TIMEOUT')) {
      await ctx.reply('tardó demasiado (más de 4 minutos). intenta con otro video o más tarde.').catch(() => {});
    } else {
      log.error({ err }, 'Error en /sapro');
      await ctx.reply('No conseguí armar tu sticker con sonido. Intenta con otro video.').catch(() => {});
    }
  } finally {
    typing.stop();
  }
}

async function handleSaproInner(ctx: CommandContext, link: string, seconds: number): Promise<void> {
  let inputPath: string | null = null;
  let ownTemp = false;
  let watermarked = false;

  if (link && isUrl(link)) {
    const platform = detectPlatform(link);
    if (!platform) {
      await ctx.reply('Ese link no es de TikTok, Instagram, X ni YouTube. Manda uno de esas redes.');
      return;
    }
    await ctx.reply('🎵 Descargando tu video para el sticker con audio... dame unos segundos.');
    try {
      if (platform === 'tiktok') {
        // Cadena con failover: si la fuente principal falla, la siguiente
        // asume sin que el usuario lo note (se le avisa con una línea).
        // Dentro del slot de descargas (máx. 2 a la vez), como antes.
        const video = await withDownloadSlot(() =>
          downloadTikTokVideo(link, ctx.config.tempDir, 50 * 1024 * 1024, {
            sources: [...defaultTikTokSources(), tikTokYtDlpSource()],
            onFallback: () => {
              void ctx.reply('la primera fuente falló, probando otra forma…').catch(() => {});
            },
          }),
        );
        inputPath = video.file;
        watermarked = video.watermarked;
      } else {
        const video = await downloadVideo(link, ctx.config.tempDir, 720, 50 * 1024 * 1024);
        inputPath = video.file;
      }
      ownTemp = true;
    } catch (err) {
      const e = err as Error;
      if (e.message === 'BUSY') {
        await ctx.reply('ya estoy descargando otras 2 cosas. espera un poco.');
        return;
      }
      if (e.message === 'TOO_BIG') {
        await ctx.reply('Ese video pesa demasiado para WhatsApp (más de 50 MB).');
        return;
      }
      if (e.message.startsWith('TIMEOUT')) throw e;
      await ctx.reply('no conseguí bajar ese video. verifica si el link es público.');
      return;
    }
  } else if (!link) {
    // Respondiendo a un video del grupo.
    const media = await downloadQuotedOrOwnMedia(ctx);
    if (!media || media.kind !== 'video') {
await ctx.reply('para el /sapro manda un link (TikTok, Instagram, X o YouTube) o responde un video. uso: /sapro <link> [segundos, máx. 30]');
      return;
    }
    inputPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
    fs.writeFileSync(inputPath, media.buffer);
    ownTemp = true;
  } else {
    await ctx.reply(
      'eso no es un link. /sapro <link> [segundos, máx. 30]',
    );
    return;
  }

  if (!inputPath) return;
  try {
    // Sticker con sonido DE VERDAD (audioStickerMessage, campo 134): WebP
    // animado + Opus. Sin leyenda, sin texto: solo el sticker, como el FMA.
    const built = await buildSoundSticker(inputPath, ctx.config.tempDir, seconds);
    await sendBuiltSoundSticker(ctx.sock, ctx.chatId, built, ctx.msg);
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
    incrementCounter(ctx.db, 'sound_stickers');
    if (watermarked) {
      await ctx.reply('⚠️ este video salió con la marca de agua de TikTok: las fuentes sin marca fallaron.');
    }
  } catch (err) {
    const msg = (err as Error)?.message ?? '';
    if (msg.startsWith('TIMEOUT')) throw err;
    log.error({ err }, 'Error en /sapro');
    if (msg === 'NO_AUDIO') {
      await ctx.reply('ese video no tiene sonido. manda otro con audio.');
    } else if (msg === 'TOO_BIG') {
      await ctx.reply('ese video pesa demasiado hasta comprimido. intenta uno más corto.');
    } else {
      await ctx.reply('No conseguí armar tu sticker con sonido. Intenta con otro video.');
    }
  } finally {
    if (ownTemp) safeUnlink(inputPath);
  }
}

function downloadCommand(
  name: string,
  platform: 'tiktok' | 'instagram' | 'twitter' | 'youtube',
  label: string,
  usage: string,
): CommandDef {
  return {
    name,
    aliases:
      platform === 'tiktok'
        ? ['tiktok', 'tiktokdl']
        : platform === 'instagram'
          ? ['instagram', 'reel']
          : platform === 'twitter'
            ? ['twitter', 'tweet']
            : ['youtube', 'ytmp4'],
    description:
      platform === 'tiktok'
        ? 'Bajar TikTok SIN marca d\'agua (veía tikwm, verificado en vivo). Sin limites.'
        : `Bajar ${label} (sin marca d'agua cuando da). Sin limites.`,
    usage,
    category: 'descargas',
    handler: async (ctx) => {
      const link = sanitize(ctx.text, 500);
      if (!link || !isUrl(link)) {
        await ctx.reply(`Manda el link. Uso: ${usage}`);
        return;
      }
      const detected = detectPlatform(link);
      if (detected !== platform) {
        await ctx.reply(`Ese link no es de ${label}. Uso: ${usage}`);
        return;
      }
      await ctx.reply(`⬇️ Baixando eso de ${label}... me da unos segundos.`);
      let downloaded: { files: string[]; title: string; watermarked?: boolean } | null = null;
      try {
        downloaded = await downloadMedia(link, ctx.config.tempDir);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'BUSY') {
          await ctx.reply('no, ya estoy descargando otras 2 cosas. espera un poco.');
          return;
        }
        if (e.message === 'TOO_BIG') {
          await ctx.reply('ese video pesa más de 64 MB. intenta uno más corto.');
          return;
        }
        if (platform === 'instagram') {
await ctx.reply('no conseguí bajar eso del Instagram. solo contas públicas.');
          return;
        }
        await ctx.reply('no conseguí bajar ese link. verifica si es público.');
        return;
      }
      const files = downloaded.files.slice(0, 10);
      try {
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          if (!fileSizeOk(f, MAX_SEND_VIDEO_BYTES)) continue;
          const caption = files.length > 1 ? `⬇️ ${downloaded.title} (${i + 1}/${files.length})` : `⬇️ ${downloaded.title}`;
          await sendDownloaded(ctx, f, caption);
        }
        if (downloaded.files.length > 10) {
          await ctx.reply(`...y más ${downloaded.files.length - 10} archivos. El post es grande.`);
        }
        if (downloaded.watermarked) {
          await ctx.reply('⚠️ este video salió con la marca de agua de TikTok: las fuentes sin marca fallaron.');
        }
      } catch {
        await ctx.reply('La descargué pero no pude enviarla. Inténtalo de nuevo.');
      } finally {
        for (const f of downloaded.files) safeUnlink(f);
      }
    },
  };
}

export const descargasCommands: CommandDef[] = [
  {
    name: 'sapro',
    aliases: ['stickerpro', 'sa'],
    description: 'Sticker con sonido de verdad (30 s) de un link (TikTok, IG, X, YouTube) o un video.',
    usage: '/sapro <link> [segundos, máx. 30] o /sapro (respondiendo un video)',
    category: 'descargas',
    handler: handleSapro,
  },
  downloadCommand('tt', 'tiktok', 'TikTok', '/tt <enlace de TikTok>'),
  downloadCommand('ig', 'instagram', 'Instagram', '/ig <enlace de Instagram>'),
  downloadCommand('tw', 'twitter', 'X/Twitter', '/tw <enlace de X/Twitter>'),
  downloadCommand('yt', 'youtube', 'YouTube', '/yt <enlace de YouTube>'),
];
