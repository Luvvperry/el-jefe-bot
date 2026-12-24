import fs from 'fs';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { runFfmpeg, tempFile, safeUnlink, probeVideoDurationSec, FFPROBE_TIMEOUT_MS } from '../utils/files';

const execFileAsync = promisify(execFile);

/**
 * OPUS PARA SOUND STICKERS — ENCODE EN 2 PASES.
 *
 * POR QUÉ 2 PASES (investigación GitHub 2026-12-24, repo
 * raditted/whatsapp-sound-sticker, único que documenta el bug exacto):
 * el encode directo de 1 pase `video → Opus mono 32k` (el que hacía
 * `wa-sound-sticker` 1.0.1: `-vn -map 0:a:0 -ar 48000 -ac 1 -b:a 32k
 * -vbr on` + `afade` de 8 ms) dispara "Couldn't play sticker sound" en
 * el cliente: llega el ícono 🔊 pero el sonido no toca. El fix probado
 * es: paso 1 vídeo → Opus ESTÉREO 64k, paso 2 Ogg → Opus MONO 32k.
 * Sin `-vbr on`, sin `afade` (ningún repo que suena los usa).
 *
 * Se mantiene `wa-sound-sticker` para EXIF + envío + parche del proto:
 * este módulo solo sustituye el transcode de audio.
 *
 * BOOST DE VOLUMEN (N1, 2026-12-24 — investigação da fonte FMA):
 * o FMA anuncia que o /sapro "raises the volume" e o Instagram deles
 * confirma stickers com som até 70 s. Medido aqui: nossos Opus saíam
 * com média −19 a −24 dB, sem nenhum boost — nenhum filtro de volume
 * existia no caminho do sticker. O passe 1 aplica `loudnorm`
 * (EBU R128, true-peak): alvo integrado −16 LUFS, true peak −1,5 dB,
 * LRA 11 — média final ≥ −18 dB e máx ≤ −1 dB, sem clipping. É
 * normalização dinâmica com limitador, NÃO ganho plano: um vídeo
 * baixo sobe, um vídeo já alto não estoura. Alvo a recalibrar quando
 * chegar o .webp do FMA (medir a média em dB dele e ajustar o `I=`).
 *
 * Margen de duración (misma fuente): el audio queda 0,1 s MÁS CORTO que
 * el video, para absorber el padding del último frame Opus. La duración
 * que manda es la del STREAM DE VIDEO, no la del container (los mp4 de
 * TikTok traen audio mucho más largo que el video).
 */

export const MAX_OPUS_BYTES = 950_000;
/** Timeout por pase de ffmpeg (igual que la lib que sustituye). */
export const OPUS_PASS_TIMEOUT_MS = 30_000;
/** Un Opus con volumen medio por debajo de esto es silencio para el usuario. */
export const OPUS_SILENCE_MEAN_DB = -50;
/**
 * Alvo do loudnorm (EBU R128): integrado −16 LUFS, true peak −1,5 dB,
 * LRA 11. Média final esperada ≥ −18 dB, máx ≤ −1 dB, sem clipping.
 * A recalibrar com a média em dB do .webp do FMA quando ele chegar.
 */
export const LOUDNORM_TARGET_I = -16;
export const LOUDNORM_TRUE_PEAK_DB = -1.5;
export const LOUDNORM_LRA = 11;

export interface StickerOpus {
  oggBuffer: Buffer;
  /** Duración real del Ogg final (ffprobe), en segundos. */
  durationSec: number;
  /** Entero que va al campo `seconds` del AudioMessage. */
  seconds: number;
  /** base64(SHA-256 del Ogg final) — va al EXIF `sound-sha256`. */
  soundSha256: string;
  /** Bitrate que entró en el tope (32k/24k/16k/12k). */
  bitrate: string;
}

export interface TranscodeStickerOpusOptions {
  /** Segundos pedidos (ya limitados por quien llama). */
  durationSec: number;
  /** Directorio temporal para los pasos intermedios. */
  tempDir: string;
  /** Aborta los pases de ffmpeg de verdad. */
  signal?: AbortSignal;
}

function opusLadder(durationSec: number): string[] {
  // Audio largo (>30 s): empezar en 16k — 70 s a 16k son ~140 KB y a
  // 32k serían ~280 KB; no hay motivo para gastar bitrate en un sticker.
  return durationSec > 30 ? ['16k', '12k'] : ['32k', '24k', '16k', '12k'];
}

/**
 * Video (o audio) → Ogg Opus mono 48 kHz en 2 pases.
 * Paso 1: fuente → Opus estéreo 64k. Paso 2: Ogg → Opus mono, con
 * escalera de bitrate hasta entrar en 950 KB. Lanza si ni a 12k entra.
 */
export async function transcodeStickerOpus(
  inputPath: string,
  opts: TranscodeStickerOpusOptions,
): Promise<StickerOpus> {
  const targetDur = Math.max(0.2, opts.durationSec);
  const step1 = tempFile(opts.tempDir, '.ogg');
  const out = tempFile(opts.tempDir, '.ogg');
  try {
    // Paso 1: vídeo → Opus estéreo 64k (48 kHz por defecto de libopus).
    // `-map_metadata -1`: que ningún metadato/cover entre al Ogg.
    // `loudnorm`: boost de volumen (N1) — ver cabecera del módulo.
    // `aresample=async=1:first_pts=0` + `atrim` + `asetpts`: alinha a
    // timeline do áudio em t=0 exato (sincronia A/V travada, sticko).
    // `apad=pad_dur=0.25`: 250 ms de silêncio PURO no fim (trailing
    // silence cushioning, sticko) — o teardown do Opus no WhatsApp
    // nunca corta a última palavra/beat. O `seconds` declarado é o
    // arredondado da duração real (áudio + cushion).
    const tailPadSec = 0.25;
    const encodeLimitSec = targetDur + tailPadSec;
    await runFfmpeg(
      [
        '-i', inputPath,
        '-t', encodeLimitSec.toFixed(3),
        '-vn', '-map', '0:a:0',
        '-map_metadata', '-1',
        '-af', `aresample=async=1:first_pts=0,atrim=0:${targetDur.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=${LOUDNORM_TARGET_I}:TP=${LOUDNORM_TRUE_PEAK_DB}:LRA=${LOUDNORM_LRA},apad=pad_dur=${tailPadSec}`,
        '-c:a', 'libopus', '-b:a', '64k',
        '-f', 'ogg', step1,
      ],
      OPUS_PASS_TIMEOUT_MS,
      opts.signal,
    );

    // Paso 2: Ogg estéreo → Opus mono, bajando bitrate hasta entrar.
    const ladder = opusLadder(targetDur);
    let lastError: Error | null = null;
    for (let i = 0; i < ladder.length; i++) {
      const bitrate = ladder[i];
      try {
        await runFfmpeg(
          ['-i', step1, '-ac', '1', '-c:a', 'libopus', '-b:a', bitrate, '-f', 'ogg', out],
          OPUS_PASS_TIMEOUT_MS,
          opts.signal,
        );
      } catch (err) {
        lastError = err as Error;
        if (i === ladder.length - 1) throw lastError;
        continue;
      }
      const oggBuffer = fs.readFileSync(out);
      if (oggBuffer.length <= MAX_OPUS_BYTES || i === ladder.length - 1) {
        if (oggBuffer.length > MAX_OPUS_BYTES) {
          throw new Error(`Encoded Ogg Opus (${oggBuffer.length} bytes) exceeds 950 KB limit`);
        }
        const durationSec = (await probeOpusDurationSec(out)) || targetDur;
        const seconds = Math.max(1, Math.round(durationSec));
        return {
          oggBuffer,
          durationSec,
          seconds,
          soundSha256: crypto.createHash('sha256').update(oggBuffer).digest('base64'),
          bitrate,
        };
      }
    }
    throw lastError ?? new Error('Failed to transcode audio to Opus');
  } finally {
    safeUnlink(step1);
    safeUnlink(out);
  }
}

/** Duración de un Ogg con ffprobe (0 si no se puede leer). */
export async function probeOpusDurationSec(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { timeout: FFPROBE_TIMEOUT_MS });
    const d = Number.parseFloat(stdout.trim());
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch {
    return 0;
  }
}

export interface OpusValidation {
  ok: boolean;
  /** Por qué falló ('NO_OPUS' | 'EMPTY' | 'SILENT' | 'PROBE_FAIL'). */
  reason?: string;
  /** Volumen medio en dB (volumedetect), si se pudo medir. */
  meanDb?: number;
  durationSec?: number;
}

/**
 * Validación PRÉ-ENVÍO del Opus final (regla "som real ou sem som"):
 * ffprobe tiene que ver codec opus + duración > 0, y `volumedetect`
 * tiene que medir volumen real. Un Opus silencioso o vacío se rechaza
 * ANTES de enviar: quien llama manda el sticker SIN sonido (sin campo
 * de audio y sin `sound-sha256` en el EXIF) en vez de un ícono 🔊 mudo.
 * Nunca lanza: un fallo de la validación es `ok: false`.
 */
export async function validateStickerOpus(
  oggBuffer: Buffer,
  tempDir: string,
): Promise<OpusValidation> {
  if (!oggBuffer || oggBuffer.length === 0) return { ok: false, reason: 'EMPTY' };
  if (oggBuffer.subarray(0, 4).toString('latin1') !== 'OggS') return { ok: false, reason: 'NO_OPUS' };
  const file = tempFile(tempDir, '.ogg');
  try {
    fs.writeFileSync(file, oggBuffer);
    let codec = '';
    let durationSec = 0;
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-select_streams', 'a:0',
        '-show_entries', 'stream=codec_name',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1',
        file,
      ], { timeout: FFPROBE_TIMEOUT_MS });
      for (const line of stdout.trim().split('\n')) {
        const [k, v] = line.split('=');
        if (k?.trim() === 'codec_name') codec = (v ?? '').trim();
        if (k?.trim() === 'duration') durationSec = Number.parseFloat(v ?? '0') || 0;
      }
    } catch {
      return { ok: false, reason: 'PROBE_FAIL' };
    }
    if (codec !== 'opus') return { ok: false, reason: 'NO_OPUS' };
    if (durationSec <= 0) return { ok: false, reason: 'EMPTY', durationSec };
    // Volumen medio: un tono real mide ~-20 dB; silencio digital -inf.
    let meanDb: number | undefined;
    try {
      const { stderr } = await execFileAsync('ffmpeg', [
        '-v', 'info',
        '-i', file,
        '-af', 'volumedetect',
        '-f', 'null', '-',
      ], { timeout: FFPROBE_TIMEOUT_MS * 2 });
      const m = stderr.match(/mean_volume:\s*(-?[\d.]+|-\s*inf)\s*dB/);
      if (m) meanDb = m[1].includes('inf') ? -Infinity : Number.parseFloat(m[1]);
    } catch {
      return { ok: false, reason: 'PROBE_FAIL', durationSec };
    }
    if (meanDb === undefined || meanDb === -Infinity || meanDb < OPUS_SILENCE_MEAN_DB) {
      return { ok: false, reason: 'SILENT', meanDb, durationSec };
    }
    return { ok: true, meanDb, durationSec };
  } finally {
    safeUnlink(file);
  }
}

/** Re-export útil para quien llama: duración del video, no del container. */
export { probeVideoDurationSec };
