import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
export const VIDEO_EXTS = ['.mp4', '.mov', '.webm', '.mkv'];
export const AUDIO_EXTS = ['.ogg', '.mp3', '.m4a', '.wav', '.opus'];

/** Crea un archivo temporal único dentro de tempDir. */
export function tempFile(tempDir: string, ext: string): string {
  fs.mkdirSync(tempDir, { recursive: true });
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
  return path.join(tempDir, name);
}

/** Borra un archivo si existe (sin romper si ya no está). */
export function safeUnlink(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    /* ya no existe, no pasa nada */
  }
}

/** Limpia archivos temporales más viejos que maxAgeMs. */
export function cleanupTempDir(tempDir: string, maxAgeMs = 60 * 60 * 1000): number {
  let removed = 0;
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(tempDir)) {
      const full = path.join(tempDir, f);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {
        /* ignorar */
      }
    }
  } catch {
    /* el directorio puede no existir aún */
  }
  return removed;
}

export function fileSizeOk(filePath: string, maxBytes: number): boolean {
  try {
    return fs.statSync(filePath).size <= maxBytes;
  } catch {
    return false;
  }
}

/** Duración en segundos de un audio/video usando ffprobe. null si no se puede leer. */
export async function probeDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const d = Number.parseFloat(stdout.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

/** ¿ffmpeg está instalado en este sistema? */
export async function ffmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return true;
  } catch {
    return false;
  }
}

/** Ejecuta ffmpeg con argumentos. Lanza error con el stderr si falla. */
export async function runFfmpeg(args: string[]): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-y', '-v', 'error', ...args]);
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    throw new Error(`ffmpeg falló: ${(e.stderr || e.message || 'error desconocido').trim().slice(0, 500)}`);
  }
}
