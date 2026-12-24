import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { WASocket, WAMessage } from '@whiskeysockets/baileys';
import * as baileys from '@whiskeysockets/baileys';
import { mediaToAnimatedSticker } from './animated';
import { probeDuration, runFfmpeg, tempFile, safeUnlink, withTimeout, FFPROBE_TIMEOUT_MS } from '../utils/files';
import {
  MAX_SOUND_STICKER_WEBP_BYTES,
  transcodeToWhatsAppOpus,
  buildWhatsAppStickerMeta,
  injectWhatsAppExif,
  createSoundSticker,
  sendSoundSticker,
} from 'wa-sound-sticker';

const execFileAsync = promisify(execFile);

/**
 * STICKERS CON SONIDO DE VERDAD (WhatsApp `audioStickerMessage`, campo 134).
 *
 * No es audio dentro del WebP: son DOS archivos en un solo mensaje — un
 * WebP animado 512x512 con EXIF 0x5741 (que lleva el `sound-sha256`) + un
 * Ogg Opus mono 48 kHz. El paquete `wa-sound-sticker` parchea
 * `proto.Message.encode/decode` en runtime para que Baileys 7.x pueda
 * enviar/recibir el campo 134 sin tocar `node_modules`.
 *
 * Límites de WhatsApp: WebP ≤ 950 KB, audio ≤ 950 KB, audio ≤ 30 s.
 */

export const MAX_SOUND_SECONDS = 30;
export const MAX_SOUND_WEBP_BYTES = MAX_SOUND_STICKER_WEBP_BYTES;
export const MAX_SOUND_AUDIO_BYTES = 950_000;
/** Tope interno del WebP: deja margen para el EXIF que se inyecta después. */
const WEBP_TARGET_BYTES = 940_000;

export interface BuiltSoundSticker {
  webpBuffer: Buffer;
  audioBuffer: Buffer;
  audioSeconds: number;
  webpBytes: number;
  audioBytes: number;
  soundSha256: string;
}

/** ¿El archivo tiene pista de audio? (ffprobe, sin bajar nada). Timeout firme. */
async function hasAudioStream(inputPath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      inputPath,
    ], { timeout: FFPROBE_TIMEOUT_MS });
    return stdout
      .trim()
      .split('\n')
      .some((line) => line.trim() === 'audio');
  } catch {
    return false;
  }
}

/**
 * Video → WebP animado 512x512 (máx. 6 s) con los parámetros dados.
 * Mismo filtro que `mediaToAnimatedSticker`, parametrizado para la escalera
 * de compresión.
 */
async function encodeAnimatedWebp(
  inputPath: string,
  tempDir: string,
  side: number,
  fps: number,
  quality: number,
  seconds: number = 6,
): Promise<string> {
  const out = tempFile(tempDir, '.webp');
  await runFfmpeg([
    '-i', inputPath,
    '-t', String(seconds),
    '-vf',
    `scale=${side}:${side}:force_original_aspect_ratio=decrease:flags=lanczos,fps=${fps},pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-quality', String(quality),
    // Nivel 4: ~5x más rápido que 6 (medido 2026-12-24), +2% de tamaño.
    '-compression_level', '4',
    '-loop', '0',
    '-pix_fmt', 'yuva420p',
    '-an',
    out,
  ], 60_000);
  return out;
}

/**
 * Visual del sound sticker: usa el pipeline existente
 * (`mediaToAnimatedSticker`, 512x512, 6 s, calidad 75). Si sale más de
 * 950 KB, baja fps/calidad/duración en escalera — NUNCA la resolución:
 * el sticker tiene que salir siempre a 512x512, tamaño real de sticker.
 */
async function buildSoundWebp(inputPath: string, tempDir: string): Promise<string> {
  const first = await mediaToAnimatedSticker(inputPath, tempDir);
  if (fs.statSync(first.file).size <= WEBP_TARGET_BYTES) return first.file;
  safeUnlink(first.file);

  // [lado, fps, calidad, segundos]: el lado es siempre 512.
  const presets: Array<[number, number, number, number]> = [
    [512, 12, 60, 6],
    [512, 10, 50, 6],
    [512, 8, 40, 5],
    [512, 8, 35, 4],
    [512, 6, 30, 3],
    [512, 5, 25, 2],
    [512, 5, 20, 2],
  ];
  let last: string | null = null;
  for (const [side, fps, quality, seconds] of presets) {
    const file = await encodeAnimatedWebp(inputPath, tempDir, side, fps, quality, seconds);
    if (fs.statSync(file).size <= WEBP_TARGET_BYTES) return file;
    if (last) safeUnlink(last);
    last = file;
  }
  if (last && fs.statSync(last).size <= MAX_SOUND_WEBP_BYTES) return last;
  if (last) safeUnlink(last);
  throw new Error('TOO_BIG');
}

/**
 * Video → sound sticker completo (WebP animado + Opus con EXIF).
 * Lanza `NO_AUDIO` si el video no tiene pista de sonido y `TOO_BIG` si ni
 * comprimido al mínimo entra en los límites de WhatsApp.
 * Timeout firme total de 180 s: la escalera de compresión puede hacer hasta
 * 8 pases de ffmpeg y antes no tenía ningún tope (otro punto de "trava").
 */
export async function buildSoundSticker(
  inputPath: string,
  tempDir: string,
  audioSeconds: number = MAX_SOUND_SECONDS,
): Promise<BuiltSoundSticker> {
  return withTimeout(buildSoundStickerInner(inputPath, tempDir, audioSeconds), 180_000, 'buildSoundSticker');
}

async function buildSoundStickerInner(
  inputPath: string,
  tempDir: string,
  audioSeconds: number = MAX_SOUND_SECONDS,
): Promise<BuiltSoundSticker> {
  if (!(await hasAudioStream(inputPath))) {
    throw new Error('NO_AUDIO');
  }
  const seconds = Math.max(1, Math.min(Math.round(audioSeconds) || MAX_SOUND_SECONDS, MAX_SOUND_SECONDS));

  const webpFile = await buildSoundWebp(inputPath, tempDir);
  let webpBuffer: Buffer;
  try {
    webpBuffer = fs.readFileSync(webpFile);
  } finally {
    safeUnlink(webpFile);
  }

  // Audio del propio video: Ogg Opus mono 48 kHz, hasta 30 s, con escalera
  // de bitrate (32k → 12k) hasta entrar en 950 KB.
  const audio = transcodeToWhatsAppOpus(inputPath, { durationSec: seconds, maxDurationSec: seconds });

  const totalDuration = await probeDuration(inputPath);
  const animMs = Math.round(Math.min(totalDuration ?? 6, 6) * 1000);
  const meta = buildWhatsAppStickerMeta({
    packName: 'CHAKA BOT',
    publisher: 'CHAKA BOT',
    emojis: ['🔊'],
    soundSha256: audio.soundSha256,
  });
  const withExif = injectWhatsAppExif(webpBuffer, meta, { forceAnimatedDurationMs: animMs });
  if (withExif.length > MAX_SOUND_WEBP_BYTES) {
    throw new Error('TOO_BIG');
  }

  return {
    webpBuffer: withExif,
    audioBuffer: audio.oggBuffer,
    audioSeconds: audio.seconds,
    webpBytes: withExif.length,
    audioBytes: audio.oggBuffer.length,
    soundSha256: audio.soundSha256,
  };
}

/**
 * Imagen estática + archivo de audio → sound sticker (para /audio30).
 * La imagen se envuelve como WebP animado de 1 cuadro, como hace WhatsApp.
 */
export async function buildSoundStickerFromImageAndAudio(
  imagePath: string,
  audioPath: string,
  audioSeconds: number = MAX_SOUND_SECONDS,
): Promise<BuiltSoundSticker> {
  const seconds = Math.max(1, Math.min(Math.round(audioSeconds) || MAX_SOUND_SECONDS, MAX_SOUND_SECONDS));
  const result = await createSoundSticker({
    filePath: imagePath,
    audioPath,
    maxDurationSec: seconds,
    packName: 'CHAKA BOT',
    publisher: 'CHAKA BOT',
    emojis: ['🔊'],
  });
  if (!result.audioBuffer || !result.soundSha256) {
    throw new Error('NO_AUDIO');
  }
  return {
    webpBuffer: result.webpBuffer,
    audioBuffer: result.audioBuffer,
    audioSeconds: result.audioSeconds ?? 1,
    webpBytes: result.webpBuffer.length,
    audioBytes: result.audioBuffer.length,
    soundSha256: result.soundSha256,
  };
}

/**
 * Envía un sound sticker ya construido. SIN leyenda ni texto: solo el sticker.
 * Usa el `sendSoundSticker` de `wa-sound-sticker` con el módulo Baileys del
 * bot, para que el parche del campo 134 se aplique sobre la misma instancia
 * de proto que usa el socket.
 */
export async function sendBuiltSoundSticker(
  sock: WASocket,
  chatId: string,
  built: BuiltSoundSticker,
  quoted?: WAMessage,
): Promise<{ messageId: string }> {
  // Timeout firme: un envío atascado no puede colgar el comando para siempre.
  const result = await withTimeout(
    sendSoundSticker(sock, chatId, {
      webpBuffer: built.webpBuffer,
      audioBuffer: built.audioBuffer,
      audioSeconds: built.audioSeconds,
      audioMimetype: 'audio/ogg; codecs=opus',
      isAnimated: true,
      emojis: '🔊',
      quoted,
      baileys,
    }),
    60_000,
    'sendSoundSticker',
  );
  return { messageId: result.messageId };
}
