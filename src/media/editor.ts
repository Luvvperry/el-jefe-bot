import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { probeDuration, runFfmpeg, tempFile, safeUnlink } from '../utils/files';

const execFileAsync = promisify(execFile);

/** Límite de salida para videos editados (64 MB). */
export const MAX_EDIT_OUTPUT_BYTES = 64 * 1024 * 1024;

function checkSize(file: string): void {
  const size = fs.statSync(file).size;
  if (size === 0) throw new Error('El archivo editado salió vacío, wey.');
  if (size > MAX_EDIT_OUTPUT_BYTES) throw new Error('El resultado quedó muy pesado para WhatsApp (más de 64 MB).');
}

/** Convertir "0:10", "10" o "1:05" a segundos. null si no se entiende. */
export function parseTime(s: string): number | null {
  const t = s.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const m = t.match(/^(\d+):([0-5]?\d)(\.\d+)?$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + Number(m[3] ?? 0);
  return null;
}

/** Formatear segundos como m:ss. */
export function formatTime(s: number): string {
  const total = Math.max(0, Math.round(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Detectar las franjas negras de un video con cropdetect. Devuelve "ancho:alto:x:y" o null. */
export async function detectCrop(inputPath: string): Promise<string | null> {
  try {
    const { stderr } = await execFileAsync('ffmpeg', [
      '-i', inputPath,
      '-vf', 'cropdetect=limit=24:round=2:reset=0',
      '-frames:v', '2',
      '-f', 'null', '-',
    ]);
    const matches = [...stderr.matchAll(/crop=(\d+:\d+:\d+:\d+)/g)];
    if (matches.length === 0) return null;
    return matches[matches.length - 1][1];
  } catch {
    return null;
  }
}

async function probeDims(inputPath: string): Promise<{ width: number; height: number } | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0',
      inputPath,
    ]);
    const [w, h] = stdout.trim().split(',').map(Number);
    if (Number.isFinite(w) && Number.isFinite(h)) return { width: w, height: h };
    return null;
  } catch {
    return null;
  }
}

/**
 * Quitar las franjas negras (letterbox) de un video o sticker.
 * Devuelve el archivo MP4 recortado, o null si no tenía franjas.
 */
export async function removeLetterbox(inputPath: string, tempDir: string): Promise<string | null> {
  const crop = await detectCrop(inputPath);
  const dims = await probeDims(inputPath);
  if (!crop || !dims) return null;
  const [w, h] = crop.split(':').map(Number);
  if (w === dims.width && h === dims.height) return null; // sin franjas
  const out = tempFile(tempDir, '.mp4');
  await runFfmpeg([
    '-i', inputPath,
    '-vf', `crop=${crop}`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    out,
  ]);
  checkSize(out);
  return out;
}

/** Cambiar el volumen de un audio o video. factor 0.1–5 (ej: 3 = 3x). */
export async function changeVolume(inputPath: string, tempDir: string, factor: number, isVideo: boolean): Promise<string> {
  const out = tempFile(tempDir, isVideo ? '.mp4' : '.mp3');
  if (isVideo) {
    await runFfmpeg([
      '-i', inputPath,
      '-af', `volume=${factor}`,
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      out,
    ]);
  } else {
    await runFfmpeg([
      '-i', inputPath,
      '-af', `volume=${factor}`,
      '-c:a', 'libmp3lame',
      '-q:a', '4',
      out,
    ]);
  }
  checkSize(out);
  return out;
}

/** Recortar un audio o video entre inicio y fin (segundos). */
export async function trimMedia(inputPath: string, tempDir: string, start: number, end: number, isVideo: boolean): Promise<string> {
  const out = tempFile(tempDir, isVideo ? '.mp4' : '.mp3');
  if (isVideo) {
    try {
      await runFfmpeg([
        '-ss', String(start),
        '-to', String(end),
        '-i', inputPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        out,
      ]);
    } catch {
      safeUnlink(out);
      await runFfmpeg([
        '-ss', String(start),
        '-to', String(end),
        '-i', inputPath,
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        out,
      ]);
    }
  } else {
    await runFfmpeg([
      '-ss', String(start),
      '-to', String(end),
      '-i', inputPath,
      '-c:a', 'libmp3lame',
      '-q:a', '4',
      out,
    ]);
  }
  checkSize(out);
  return out;
}

/** Sacar el audio MP3 de un video. */
export async function videoToMp3(inputPath: string, tempDir: string): Promise<string> {
  const out = tempFile(tempDir, '.mp3');
  await runFfmpeg([
    '-i', inputPath,
    '-vn',
    '-c:a', 'libmp3lame',
    '-q:a', '4',
    out,
  ]);
  checkSize(out);
  return out;
}

/**
 * Convertir un sticker (WebP, fijo o animado) o imagen a video MP4.
 * Los stickers fijos se muestran 3 segundos; los animados conservan su duración.
 */
export async function mediaToMp4(inputPath: string, tempDir: string): Promise<string> {
  const out = tempFile(tempDir, '.mp4');
  const duration = await probeDuration(inputPath);
  const isAnimated = duration !== null && duration > 0.2;
  if (isAnimated) {
    await runFfmpeg([
      '-i', inputPath,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-r', '30',
      '-movflags', '+faststart',
      out,
    ]);
  } else {
    await runFfmpeg([
      '-loop', '1',
      '-t', '3',
      '-i', inputPath,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-r', '30',
      '-movflags', '+faststart',
      out,
    ]);
  }
  checkSize(out);
  return out;
}

/**
 * Comprimir un video a ~450 kB (para que pese poco al compartir).
 * Calcula el bitrate de video según la duración.
 */
export async function compressVideo(inputPath: string, tempDir: string, targetKB = 450): Promise<string> {
  const duration = (await probeDuration(inputPath)) ?? 30;
  const totalBits = targetKB * 8 * 1024;
  const audioKbps = 48;
  const videoKbps = Math.max(100, Math.floor((totalBits / duration - audioKbps * 1000) / 1000));
  const out = tempFile(tempDir, '.mp4');
  await runFfmpeg([
    '-i', inputPath,
    '-vf', 'scale=-2:720',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-b:v', `${videoKbps}k`,
    '-maxrate', `${videoKbps}k`,
    '-bufsize', `${videoKbps * 2}k`,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', `${audioKbps}k`,
    '-movflags', '+faststart',
    out,
  ]);
  checkSize(out);
  return out;
}

/**
 * Hacer cuadrado un video (recorte centrado) y ajustar volumen levemente.
 * Usado por /sapro: el video con audio de 30 s.
 */
export async function squareVideo(
  inputPath: string,
  tempDir: string,
  maxSeconds = 30,
  volume = 1.25,
): Promise<{ file: string; duration: number; trimmed: boolean }> {
  const duration = (await probeDuration(inputPath)) ?? 0;
  const trimmed = duration > maxSeconds;
  const useDuration = Math.min(duration, maxSeconds);
  const out = tempFile(tempDir, '.mp4');
  await runFfmpeg([
    '-i', inputPath,
    '-t', String(useDuration),
    // Las comas dentro de min(iw,ih) van escapadas: si no, ffmpeg las lee
    // como separador de filtros y el crop falla.
    '-vf', 'crop=min(iw\\,ih):min(iw\\,ih)',
    '-af', `volume=${volume}`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-r', '30',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    out,
  ]);
  checkSize(out);
  return { file: out, duration: useDuration, trimmed };
}
