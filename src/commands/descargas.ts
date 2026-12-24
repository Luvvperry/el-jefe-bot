import fs from 'fs';
import path from 'path';
import type { WASocket } from '@whiskeysockets/baileys';
import type { CommandDef, CommandContext } from '../types';
import { downloadMedia, downloadVideo, detectPlatform, isUrl, MAX_SEND_VIDEO_BYTES, tikTokYtDlpSource, withDownloadSlot } from '../media/ytdlp';
import { downloadTikTokVideo, defaultTikTokSources } from '../media/tiktok';
import { downloadQuotedOrOwnMedia, mediaKindOf, reactWorking, reactDone, reactError } from './helpers';
import { tempFile, safeUnlink, fileSizeOk, withTimeoutAbort } from '../utils/files';
import { buildSoundSticker, sendBuiltSoundSticker, DEFAULT_SOUND_SECONDS, MAX_SOUND_SECONDS } from '../stickers/sound';
import { sanitize } from '../utils/text';
import { getLogger } from '../utils/logger';
import { bump } from '../bot/state';
import { incrementCounter } from '../database';
import type { TikTokAttempt } from '../media/tiktok';

const log = getLogger();

/** Segundos máximos del sticker con sonido (70 s, experimental — ver sound.ts). */
const MAX_SAPRO_SECONDS = MAX_SOUND_SECONDS;
/**
 * Presupuesto total del /sapro (descarga + armado + envío) QUE CANCELA
 * el trabajo: cadena 120 s + build 150 s + envío 30 s = 300 s en el
 * peor caso, pero este total de 240 s es el que manda y aborta antes.
 * Antes 240+180+60 = 480 s contra un total de 240 s, y el timeout era
 * solo un race: el trabajo seguía en background. El build es 150 s
 * (não 90 s) porque um vídeo ruidoso medido precisa de ~48 s sozinho
 * e ~130 s sob carga — 90 s matava um build legítimo.
 */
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
  // Segundos opcionales al final (máx. 70). Si pide más, se deja en 70
  // y se le avisa DESPUÉS con el sticker (un solo mensaje, no spam).
  const args = [...ctx.args];
  let seconds = DEFAULT_SOUND_SECONDS;
  let askedMoreThanMax = false;
  const last = args[args.length - 1];
  if (last && /^\d+$/.test(last)) {
    const asked = Number.parseInt(last, 10);
    if (asked > MAX_SAPRO_SECONDS) askedMoreThanMax = true;
    seconds = Math.min(Math.max(asked, 1), MAX_SAPRO_SECONDS);
    args.pop();
  }
  const link = args.join(' ').trim();

  // Estilo FMA: ⏳ en el mensaje del usuario mientras trabaja, sin textos
  // de estado tagarelas. Solo se habla por texto en error real o aviso real.
  await reactWorking(ctx);
  const typing = startTypingKeepAlive(ctx.sock, ctx.chatId);
  try {
    const ok = await withTimeoutAbort(
      (signal) => handleSaproInner(ctx, link, seconds, askedMoreThanMax, signal),
      SAPRO_OVERALL_TIMEOUT_MS,
      'sapro',
    );
    if (ok) await reactDone(ctx);
    else await reactError(ctx);
  } catch (err) {
    const msg = (err as Error)?.message ?? '';
    await reactError(ctx);
    if (msg.startsWith('TIMEOUT')) {
      // Decir EN QUÉ ETAPA se atascó, no solo "tardó demasiado".
      const phase = msg === 'TIMEOUT:tiktok'
        ? 'la descarga del video'
        : msg === 'TIMEOUT:buildSoundSticker'
          ? 'el armado del sticker'
          : msg === 'TIMEOUT:sendSoundSticker'
            ? 'el envío del sticker'
            : 'el comando';
      await ctx.reply(`${phase} tardó demasiado (más de 4 minutos en total). intenta con otro video o más tarde.`).catch(() => {});
    } else {
      log.error({ err }, 'Error en /sapro');
      await ctx.reply('No conseguí armar tu sticker con sonido. Intenta con otro video.').catch(() => {});
    }
  } finally {
    typing.stop();
  }
}

/** Qué intentó cada fuente del TikTok, en una línea para el usuario. */
function describeAttempts(attempts: TikTokAttempt[] | undefined): string {
  if (!attempts || attempts.length === 0) return '';
  return attempts
    .map((a) => {
      const detail = a.httpStatus ? `HTTP ${a.httpStatus}` : (a.error ?? '');
      return detail ? `${a.source} (${detail})` : a.source;
    })
    .join(', ');
}

async function handleSaproInner(
  ctx: CommandContext,
  link: string,
  seconds: number,
  askedMoreThanMax: boolean,
  signal: AbortSignal,
): Promise<boolean> {
  let inputPath: string | null = null;
  let ownTemp = false;
  let watermarked = false;
  let attempts: TikTokAttempt[] | undefined;
  const t0 = Date.now();
  let downloadMs = 0;
  let buildMs = 0;

  if (link && isUrl(link)) {
    const platform = detectPlatform(link);
    if (!platform) {
      await ctx.reply('Ese link no es de TikTok, Instagram, X ni YouTube. Manda uno de esas redes.');
      return false;
    }
    try {
      const dlStart = Date.now();
      if (platform === 'tiktok') {
        // Cadena con failover: si la fuente principal falla, la siguiente
        // asume en silencio (el log estructurado guarda qué pasó en cada
        // fuente; el usuario solo ve el resultado o el error real).
        const video = await withDownloadSlot(() =>
          downloadTikTokVideo(link, ctx.config.tempDir, 50 * 1024 * 1024, {
            sources: [...defaultTikTokSources(), tikTokYtDlpSource()],
            signal,
            onAttempt: (a) => {
              (attempts ??= []).push(a);
            },
          }),
        );
        inputPath = video.file;
        watermarked = video.watermarked;
      } else {
        const video = await downloadVideo(link, ctx.config.tempDir, 720, 50 * 1024 * 1024);
        inputPath = video.file;
      }
      downloadMs = Date.now() - dlStart;
      ownTemp = true;
    } catch (err) {
      const e = err as Error & { attempts?: TikTokAttempt[] };
      if (e.message === 'BUSY') {
        await ctx.reply('ya estoy descargando otras 2 cosas. espera un poco.');
        return false;
      }
      if (e.message === 'TOO_BIG') {
        await ctx.reply('Ese video pesa demasiado para WhatsApp (más de 50 MB).');
        return false;
      }
      if (e.message.startsWith('TIMEOUT')) throw e;
      // Mensaje de falla HONESTO: qué fuente falló y por qué, y qué intentar.
      const detail = describeAttempts(e.attempts ?? attempts);
      await ctx.reply(
        detail
          ? `no conseguí bajar ese video. probé: ${detail}. si el link es público, responde el video directo en el grupo.`
          : 'no conseguí bajar ese video. verifica si el link es público.',
      );
      return false;
    }
  } else if (!link) {
    // Respondiendo a un video del grupo.
    // `downloadQuotedOrOwnMedia` devuelve null tanto si no hay medio
    // como si el download falló: distinguir para no mentir el texto de uso.
    const target = ctx.quoted ?? ctx.msg;
    if (mediaKindOf(target) === 'video') {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'video') {
        await ctx.reply('no conseguí bajar ese video (puede haber expirado). manda de nuevo.');
        return false;
      }
      inputPath = tempFile(ctx.config.tempDir, extFromMime(media.mime));
      fs.writeFileSync(inputPath, media.buffer);
      ownTemp = true;
    } else {
      await ctx.reply('para el /sapro manda un link (TikTok, Instagram, X o YouTube) o responde un video. uso: /sapro <link> [segundos, máx. 70]');
      return false;
    }
  } else {
    await ctx.reply(
      'eso no es un link. /sapro <link> [segundos, máx. 70]',
    );
    return false;
  }

  if (!inputPath) return false;
  try {
    // Sticker con sonido DE VERDAD (audioStickerMessage, campo 134): WebP
    // animado + Opus. Sin leyenda, sin texto: solo el sticker, como el FMA.
    const buildStart = Date.now();
    const built = await buildSoundSticker(inputPath, ctx.config.tempDir, seconds, signal);
    buildMs = Date.now() - buildStart;
    const sendStart = Date.now();
    await sendBuiltSoundSticker(ctx.sock, ctx.chatId, built, ctx.msg, signal);
    const sendMs = Date.now() - sendStart;
    bump('stickersCreated');
    incrementCounter(ctx.db, 'stickers_created');
    incrementCounter(ctx.db, 'sound_stickers');
    log.info(
      {
        cmd: 'sapro',
        source: attempts?.find((a) => a.ok)?.source ?? (link ? 'direct' : 'quoted'),
        downloadMs,
        buildMs,
        sendMs,
        totalMs: Date.now() - t0,
        webpBytes: built.webpBytes,
        audioBytes: built.audioBytes,
        audioSeconds: built.audioSeconds,
        hasSound: built.hasSound,
        attempts,
      },
      '/sapro OK',
    );
    // Avisos REALES, en un solo mensaje corto después del sticker.
    const warnings: string[] = [];
    if (askedMoreThanMax) {
      warnings.push(`pediste más de 70 s: el máximo del sticker con sonido es 70 s, quedó en ${built.audioSeconds} s.`);
    }
    if (built.videoSeconds !== null && built.videoSeconds > built.audioSeconds + 0.5) {
      warnings.push(`el video dura ~${Math.round(built.videoSeconds)} s y el sonido quedó en ${built.audioSeconds} s.`);
    }
    if (built.hasSound && built.audioSeconds > 30) {
      warnings.push('sonido de más de 30 s: en Android suele sonar; en iPhone puede cortarse (límite oficial 10 s).');
    }
    if (!built.hasSound) {
      warnings.push('el audio de ese video no se pudo usar: te mando el sticker sin sonido.');
    }
    if (watermarked) {
      warnings.push('⚠️ este video salió con la marca de agua de TikTok: las fuentes sin marca fallaron.');
    }
    if (warnings.length > 0) {
      await ctx.reply(warnings.join('\n')).catch(() => {});
    }
    return true;
  } catch (err) {
    const msg = (err as Error)?.message ?? '';
    if (msg.startsWith('TIMEOUT')) throw err;
    log.error({ err }, 'Error en /sapro');
    if (msg === 'NO_AUDIO') {
      await ctx.reply('ese video no tiene sonido. manda otro con audio.');
    } else if (msg === 'PROBE_FAIL') {
      await ctx.reply('no pude leer el audio de ese video. manda otro.');
    } else if (msg === 'TOO_BIG') {
      await ctx.reply('ese video pesa demasiado hasta comprimido. intenta uno más corto.');
    } else {
      await ctx.reply('No conseguí armar tu sticker con sonido. Intenta con otro video.');
    }
    return false;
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
      // Estilo FMA: ⏳ mientras baja, sin texto de estado.
      await reactWorking(ctx);
      let downloaded: { files: string[]; title: string; watermarked?: boolean } | null = null;
      try {
        downloaded = await downloadMedia(link, ctx.config.tempDir);
      } catch (err) {
        const e = err as Error;
        await reactError(ctx);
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
        await reactDone(ctx);
        if (downloaded.files.length > 10) {
          await ctx.reply(`...y más ${downloaded.files.length - 10} archivos. El post es grande.`);
        }
        if (downloaded.watermarked) {
          await ctx.reply('⚠️ este video salió con la marca de agua de TikTok: las fuentes sin marca fallaron.');
        }
      } catch {
        await reactError(ctx);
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
    description: 'Sticker con sonido de verdad (hasta 70 s; el visual es un loop de 6 s) de un link (TikTok, IG, X, YouTube) o un video.',
    usage: '/sapro <link> [segundos, máx. 70] o /sapro (respondiendo un video)',
    category: 'descargas',
    handler: handleSapro,
  },
  downloadCommand('tt', 'tiktok', 'TikTok', '/tt <enlace de TikTok>'),
  downloadCommand('ig', 'instagram', 'Instagram', '/ig <enlace de Instagram>'),
  downloadCommand('tw', 'twitter', 'X/Twitter', '/tw <enlace de X/Twitter>'),
  downloadCommand('yt', 'youtube', 'YouTube', '/yt <enlace de YouTube>'),
];
