import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { WASocket, WAMessage } from '@whiskeysockets/baileys';
import * as baileys from '@whiskeysockets/baileys';
import { mediaToAnimatedSticker } from './animated';
import { STICKER_PACK_NAME, STICKER_PACK_PUBLISHER, imageToSticker } from './image';
import { probeDuration, probeVideoDurationSec, runFfmpeg, tempFile, safeUnlink, withTimeout, withTimeoutAbort, FFPROBE_TIMEOUT_MS } from '../utils/files';
import { transcodeStickerOpus, validateStickerOpus } from './opus';
import { getLogger } from '../utils/logger';

const log = getLogger();
import {
  MAX_SOUND_STICKER_WEBP_BYTES,
  buildWhatsAppStickerMeta,
  injectWhatsAppExif,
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
 * LÍMITES (honestos, 2026-12-24 — ver docs en MAX_SOUND_SECONDS):
 * WebP ≤ 950 KB, audio ≤ 950 KB. El visual es siempre un loop de 6 s.
 *
 * Pack EXIF en TODOS los stickers: `@goatxav` (pedido del usuario).
 */
export { STICKER_PACK_NAME, STICKER_PACK_PUBLISHER } from './image';

/**
 * TETO DE ÁUDIO — 70 s, EXPERIMENTAL, DESACOPLADO DEL VISUAL.
 *
 * Evidência medida 2026-12-24 (não é promessa de playback):
 * - O áudio cabe sem problema: 70 s Opus mono 16k ≈ 140 KB (≪ 950 KB).
 * - O visual continua um loop de 6 s — um WebP animado de 70 s a 512x512
 *   NUNCA entraria em 950 KB a nenhuma qualidade usável.
 * - A spec OFICIAL do WhatsApp diz som ≤10 s; o default do WA Web
 *   (`sound_sticker_max_sound_duration_ms`, que o Baileys 7.3.0 espelha
 *   em `readStickerSound`) é 30 s — mas esse check só roda no caminho
 *   NATIVO do Baileys (`{ sticker, sound }`); o `wa-sound-sticker` sobe
 *   o áudio direto com `prepareWAMessageMedia` e NÃO passa por ele, por
 *   isso 70 s sai do nosso lado.
 * - Medido pela comunidade (wa-sticker-formatter, Android real): som de
 *   2 min toca sobre animação de 4 s. Máximo documentado em app nativo:
 *   60 s (oktanom, Android). NINGUÉM documenta 70 s por bot.
 * - NÃO PROVADO: playback de >30 s num grupo real via Baileys, e iOS
 *   (cliente mais estrito; a spec oficial corta em 10 s) pode ignorar
 *   ou cortar o som. O comando avisa isso ao usuário quando passa de 30 s.
 * - Default segue 30 s: só vai a 70 s quando o usuário pede explicitamente.
 */
export const MAX_SOUND_SECONDS = 70;
/** Default quando o usuário não pede segundos: 30 s (limite do WA Web). */
export const DEFAULT_SOUND_SECONDS = 30;
export const MAX_SOUND_WEBP_BYTES = MAX_SOUND_STICKER_WEBP_BYTES;
export const MAX_SOUND_AUDIO_BYTES = 950_000;
/** Tope interno del WebP: deja margen para el EXIF que se inyecta después. */
const WEBP_TARGET_BYTES = 940_000;
/** Presupuesto del armado (antes 180 s; el total del /sapro es 240 s). */
export const BUILD_SOUND_STICKER_TIMEOUT_MS = 150_000;
/** Presupuesto del envío (antes 60 s). */
export const SEND_SOUND_STICKER_TIMEOUT_MS = 30_000;

export interface BuiltSoundSticker {
  webpBuffer: Buffer;
  audioBuffer: Buffer;
  audioSeconds: number;
  webpBytes: number;
  audioBytes: number;
  soundSha256: string;
  /** false = el audio falló la validación: sticker SIN sonido (sin EXIF de sonido). */
  hasSound: boolean;
  /** Segundos pedidos por el usuario (antes de los clamps). */
  requestedSeconds: number;
  /** Duración del stream de video, si se pudo leer. */
  videoSeconds: number | null;
}

/**
 * ¿El archivo tiene pista de audio? (ffprobe, sin bajar nada). Timeout firme.
 * Distingue "sin pista" de "ffprobe falló": un error del probe lanza
 * `PROBE_FAIL` en vez de mentir `NO_AUDIO` (antes cualquier error del
 * ffprobe caía en "ese video no tiene sonido").
 */
async function hasAudioStream(inputPath: string): Promise<boolean> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      inputPath,
    ], { timeout: FFPROBE_TIMEOUT_MS }));
  } catch {
    throw new Error('PROBE_FAIL');
  }
  return stdout
    .trim()
    .split('\n')
    .some((line) => line.trim() === 'audio');
}

/**
 * Video → WebP animado 512x512 (máx. 6 s) con los parámetros dados.
 * CORTE CENTRADO AL CUADRADO (bug 2026-12-24): el filtro viejo
 * (`scale…:decrease + pad black@0`) daba canvas 512x512 con contenido
 * 288x512 (9:16) — el sticker salía como faixa vertical. Ahora
 * `scale…:increase,crop=512:512` recorta al cuadrado de verdad, sin
 * estirar y sin barras transparentes. Mismo filtro que
 * `mediaToAnimatedSticker`, parametrizado para la escalera de compresión.
 */
async function encodeAnimatedWebp(
  inputPath: string,
  tempDir: string,
  side: number,
  fps: number,
  quality: number,
  seconds: number = 6,
  signal?: AbortSignal,
): Promise<string> {
  const out = tempFile(tempDir, '.webp');
  await runFfmpeg([
    '-i', inputPath,
    '-t', String(seconds),
    '-vf',
    `fps=${fps}:start_time=0:round=near,scale=${side}:${side}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd+full_chroma_int,crop=${side}:${side},format=bgra`,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-quality', String(quality),
    // Nivel 4: ~5x más rápido que 6 (medido 2026-12-24), +2% de tamaño.
    '-compression_level', '4',
    '-loop', '0',
    '-an',
    out,
  ], 60_000, signal);
  return out;
}

/**
 * Visual del sound sticker: usa el pipeline existente
 * (`mediaToAnimatedSticker`, 512x512, 6 s, calidad 75). Si sale más de
 * 950 KB, baja fps/calidad/duración en escalera — NUNCA la resolución:
 * el sticker tiene que salir siempre a 512x512, tamaño real de sticker.
 */
async function buildSoundWebp(inputPath: string, tempDir: string, signal?: AbortSignal): Promise<string> {
  const first = await mediaToAnimatedSticker(inputPath, tempDir, signal);
  const firstBytes = fs.statSync(first.file).size;
  if (firstBytes <= WEBP_TARGET_BYTES) {
    log.debug({ preset: 'default', side: 512, fps: 15, quality: 75, seconds: 6, bytes: firstBytes }, 'sound sticker: WebP en el primer intento');
    return first.file;
  }
  // N4: una muestra 16:9 salió en 924.392 B, a 15,6 KB del tope interno
  // de 940.000 B — videos con movimiento disparan la escalera con más
  // frecuencia. Se registra qué preset se usó en cada caso.
  log.info({ preset: 'default', side: 512, fps: 15, quality: 75, seconds: 6, bytes: firstBytes }, 'sound sticker: WebP default pasó de 940 KB, bajando por la escalera');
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
  // Pulo na escada (2026-12-24): se o default sai a mais de 2x o teto,
  // nenhum passo pequeno resolve — um preset a menos tira no máximo
  // ~30%. Começar no índice 2 economiza 2 encodes lentos (num vídeo
  // ruidoso medido: default 2,6 MB → preset 5 é o 1º que cabe; o build
  // inteiro passou de 90 s sob carga e estourou o teto antigo).
  // O teto de 150 s + o pulo dão margem; o teste de vídeo ruidoso
  // prova o caso pior (48 s sozinho, ~130 s sob carga da suíte).
  const startIdx = firstBytes > 2 * WEBP_TARGET_BYTES ? 2 : 0;
  if (startIdx > 0) {
    log.info({ firstBytes, startIdx }, 'sound sticker: WebP default >2x do teto, pulando na escada');
  }
  let last: string | null = null;
  for (let i = startIdx; i < presets.length; i++) {
    const [side, fps, quality, seconds] = presets[i];
    const file = await encodeAnimatedWebp(inputPath, tempDir, side, fps, quality, seconds, signal);
    const bytes = fs.statSync(file).size;
    if (bytes <= WEBP_TARGET_BYTES) {
      log.info({ preset: i + 1, side, fps, quality, seconds, bytes }, 'sound sticker: WebP entró en el tope con preset de la escalera');
      return file;
    }
    log.info({ preset: i + 1, side, fps, quality, seconds, bytes }, 'sound sticker: preset de la escalera sigue arriba de 940 KB');
    if (last) safeUnlink(last);
    last = file;
  }
  if (last && fs.statSync(last).size <= MAX_SOUND_WEBP_BYTES) return last;
  if (last) safeUnlink(last);
  throw new Error('TOO_BIG');
}

/**
 * Video → sound sticker completo (WebP animado + Opus con EXIF).
 * Lanza `NO_AUDIO` si el video no tiene pista de sonido, `PROBE_FAIL`
 * si ffprobe no pudo leerlo, y `TOO_BIG` si ni comprimido al mínimo
 * entra en los límites de WhatsApp.
 * Timeout firme total de 150 s QUE CANCELA o trabalho (AbortSignal a
 * ffmpeg): antes o `withTimeout` era solo un race y el encode seguía
 * en background segurando CPU/slot. 150 s (não 90 s): um vídeo ruidoso
 * medido precisa de ~48 s sozinho e ~130 s sob carga da suíte — 90 s
 * matava um build legítimo. O teto real do /sapro continua 240 s.
 */
export async function buildSoundSticker(
  inputPath: string,
  tempDir: string,
  audioSeconds: number = DEFAULT_SOUND_SECONDS,
  signal?: AbortSignal,
): Promise<BuiltSoundSticker> {
  return withTimeoutAbort(
    (s) => buildSoundStickerInner(inputPath, tempDir, audioSeconds, s),
    BUILD_SOUND_STICKER_TIMEOUT_MS,
    'buildSoundSticker',
    signal,
  );
}

async function buildSoundStickerInner(
  inputPath: string,
  tempDir: string,
  audioSeconds: number,
  signal?: AbortSignal,
): Promise<BuiltSoundSticker> {
  if (!(await hasAudioStream(inputPath))) {
    throw new Error('NO_AUDIO');
  }
  const requestedSeconds = Math.max(1, Math.round(audioSeconds) || DEFAULT_SOUND_SECONDS);
  const clampedSeconds = Math.min(requestedSeconds, MAX_SOUND_SECONDS);

  // Duración del STREAM DE VIDEO (no del container): los mp4 de TikTok
  // traen audio mucho más largo que el video y el Opus salía con hasta
  // 30 s de sonido sobre 6 s de animación. El audio es
  // min(pedido, duración del video − 0,1 s).
  const videoSeconds = await probeVideoDurationSec(inputPath);
  const audioTarget = videoSeconds !== null
    ? Math.max(0.2, Math.min(clampedSeconds, videoSeconds - 0.1))
    : clampedSeconds;

  const webpFile = await buildSoundWebp(inputPath, tempDir, signal);
  let webpBuffer: Buffer;
  try {
    webpBuffer = fs.readFileSync(webpFile);
  } finally {
    safeUnlink(webpFile);
  }

  // Audio del propio video: Ogg Opus mono 48 kHz en 2 PASES (ver opus.ts):
  // paso 1 vídeo → estéreo 64k, paso 2 Ogg → mono (32k→12k, o 16k→12k
  // si pasa de 30 s). El pase único de antes es la causa probable del
  // sonido mudo con ícono 🔊 ("Couldn't play sticker sound").
  const audio = await transcodeStickerOpus(inputPath, {
    durationSec: audioTarget,
    tempDir,
    signal,
  });

  // Validación PRÉ-ENVÍO (regla "som real ou sem som"): si el Opus está
  // vacío, no es Opus o es silencio, el sticker sale SIN sonido (sin
  // campo de audio y sin `sound-sha256` en el EXIF) — nunca con ícono 🔊 mudo.
  const validation = await validateStickerOpus(audio.oggBuffer, tempDir);
  const totalDuration = videoSeconds ?? (await probeDuration(inputPath));
  const animMs = Math.round(Math.min(totalDuration ?? 6, 6) * 1000);

  if (!validation.ok) {
    const meta = buildWhatsAppStickerMeta({
      packName: STICKER_PACK_NAME,
      publisher: STICKER_PACK_PUBLISHER,
      emojis: ['✨'],
    });
    const withExif = injectWhatsAppExif(webpBuffer, meta, { forceAnimatedDurationMs: animMs });
    if (withExif.length > MAX_SOUND_WEBP_BYTES) {
      throw new Error('TOO_BIG');
    }
    return {
      webpBuffer: withExif,
      audioBuffer: Buffer.alloc(0),
      audioSeconds: 0,
      webpBytes: withExif.length,
      audioBytes: 0,
      soundSha256: '',
      hasSound: false,
      requestedSeconds,
      videoSeconds,
    };
  }

  // Defensa extra (test T2): el hash del EXIF se calcula sobre el buffer
  // final que de verdad se envía, no sobre un valor intermediario.
  const soundSha256 = crypto.createHash('sha256').update(audio.oggBuffer).digest('base64');
  const meta = buildWhatsAppStickerMeta({
    packName: STICKER_PACK_NAME,
    publisher: STICKER_PACK_PUBLISHER,
    emojis: ['🔊'],
    soundSha256,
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
    soundSha256,
    hasSound: true,
    requestedSeconds,
    videoSeconds,
  };
}

/**
 * Imagen estática + archivo de audio → sound sticker (para /audio30).
 * Timeout firme de 180 s (antes no tenía ninguno: un audio problemático
 * podía travar la cadena de ese chat por minutos). La lib hace el encode
 * con execFileSync, así que el timeout es un race — el trabajo interno
 * no se puede abortar, pero el comando sí responde en 180 s.
 * Si el Opus sale inválido/silencioso, el sticker sale SIN sonido
 * (EXIF limpio, sin `sound-sha256`) en vez de con ícono 🔊 mudo.
 */
export async function buildSoundStickerFromImageAndAudio(
  imagePath: string,
  audioPath: string,
  audioSeconds: number = DEFAULT_SOUND_SECONDS,
): Promise<BuiltSoundSticker> {
  return withTimeout(
    buildSoundStickerFromImageAndAudioInner(imagePath, audioPath, audioSeconds),
    180_000,
    'buildSoundStickerFromImageAndAudio',
  );
}

async function buildSoundStickerFromImageAndAudioInner(
  imagePath: string,
  audioPath: string,
  audioSeconds: number,
): Promise<BuiltSoundSticker> {
  const requestedSeconds = Math.max(1, Math.min(Math.round(audioSeconds) || DEFAULT_SOUND_SECONDS, MAX_SOUND_SECONDS));
  const tempDir = path.dirname(imagePath);
  // Portada → WebP 512x512 con EXIF @goatxav (imageToSticker).
  const webpBuffer = await imageToSticker(fs.readFileSync(imagePath));
  // Audio en 2 PASES (opus.ts), igual que el /sapro: el pase único de la
  // lib es la causa probable del sonido mudo con ícono 🔊 ("Couldn't play
  // sticker sound"). transcodeStickerOpus acepta audio como entrada.
  const audioDur = await probeDuration(audioPath);
  const audioTarget = audioDur !== null
    ? Math.max(0.2, Math.min(requestedSeconds, audioDur - 0.1))
    : requestedSeconds;
  const audio = await transcodeStickerOpus(audioPath, { durationSec: audioTarget, tempDir });
  const videoSeconds: number | null = null;
  // Validación pre-envío igual que en el /sapro: sin sonido válido, sin EXIF de sonido.
  const validation = await validateStickerOpus(audio.oggBuffer, tempDir);
  if (!validation.ok) {
    const meta = buildWhatsAppStickerMeta({
      packName: STICKER_PACK_NAME,
      publisher: STICKER_PACK_PUBLISHER,
      emojis: ['✨'],
    });
    const cleanWebp = injectWhatsAppExif(webpBuffer, meta);
    return {
      webpBuffer: cleanWebp,
      audioBuffer: Buffer.alloc(0),
      audioSeconds: 0,
      webpBytes: cleanWebp.length,
      audioBytes: 0,
      soundSha256: '',
      hasSound: false,
      requestedSeconds,
      videoSeconds,
    };
  }
  const meta = buildWhatsAppStickerMeta({
    packName: STICKER_PACK_NAME,
    publisher: STICKER_PACK_PUBLISHER,
    emojis: ['🔊'],
    soundSha256: audio.soundSha256,
  });
  const withExif = injectWhatsAppExif(webpBuffer, meta);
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
    hasSound: true,
    requestedSeconds,
    videoSeconds,
  };
}

/**
 * Envía un sound sticker ya construido. SIN leyenda ni texto: solo el sticker.
 * Usa el `sendSoundSticker` de `wa-sound-sticker` con el módulo Baileys del
 * bot, para que el parche del campo 134 se aplique sobre la misma instancia
 * de proto que usa el socket.
 * Si el sticker salió SIN sonido (audio inválido), se envía como sticker
 * animado normal — nunca con ícono 🔊 mudo.
 */
export async function sendBuiltSoundSticker(
  sock: WASocket,
  chatId: string,
  built: BuiltSoundSticker,
  quoted?: WAMessage,
  signal?: AbortSignal,
): Promise<{ messageId: string }> {
  // Timeout firme: un envío atascado no puede colgar el comando para
  // siempre. OJO: el envío de la lib no acepta AbortSignal, así que el
  // timeout aquí es un race (el relay puede seguir en background unos
  // segundos); el comando sí responde en 30 s y no se queda colgado.
  return withTimeoutAbort(async (_signal) => {
    if (!built.hasSound) {
      const sent = await sock.sendMessage(
        chatId,
        { sticker: built.webpBuffer, isAnimated: true },
        { quoted },
      );
      return { messageId: sent?.key?.id ?? '' };
    }
    const result = await sendSoundSticker(sock, chatId, {
      webpBuffer: built.webpBuffer,
      audioBuffer: built.audioBuffer,
      audioSeconds: built.audioSeconds,
      audioMimetype: 'audio/ogg; codecs=opus',
      isAnimated: true,
      emojis: '🔊',
      quoted,
      baileys,
    });
    return { messageId: result.messageId };
  }, SEND_SOUND_STICKER_TIMEOUT_MS, 'sendSoundSticker', signal);
}
