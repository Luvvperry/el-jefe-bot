import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/**
 * TIEMPOS FIRMES (anti-trava): ningún ffmpeg/ffprobe del bot puede colgar
 * para siempre. Antes `runFfmpeg`/`probeDuration` no tenían `timeout` y un
 * archivo corrupto o un ffmpeg atascado dejaba el comando colgado sin
 * respuesta — el usuario veía el bot "travado". Medido 2026-12-24: un
 * encode libwebp 512x512 6 s tarda ~10 s con compression_level 4 y ~49 s
 * con nivel 6 en esta VM (1.5 CPU); el tope de 120 s por pase es generoso.
 */
export const FFMPEG_TIMEOUT_MS = 120_000;
export const FFPROBE_TIMEOUT_MS = 15_000;

/** Rejects con Error('TIMEOUT:<label>') si `promise` no resuelve en `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`TIMEOUT:${label}`)), ms);
    timer.unref?.();
  });
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    timeout,
  ]);
}

/**
 * Baja una URL a `outPath` por streaming (no carga el archivo entero en
 * memoria) con timeout firme y tope de bytes. Lanza `TIMEOUT:download` si
 * la conexión se atasca a mitad del cuerpo, y `TOO_BIG` si pasa de maxBytes.
 */
export async function downloadUrlToFile(
  url: string,
  outPath: string,
  opts: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> } = {},
): Promise<number> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
  let res: Response;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', ...(opts.headers ?? {}) },
    });
  } catch {
    throw new Error('DOWNLOAD_FAIL');
  }
  if (!res.ok || !res.body) throw new Error('DOWNLOAD_FAIL');
  const writer = fs.createWriteStream(outPath);
  let bytes = 0;
  const pump = (async () => {
    const reader = res.body!.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel();
          throw new Error('TOO_BIG');
        }
        await new Promise<void>((resolve, reject) => {
          writer.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
        });
      }
    } finally {
      await new Promise<void>((resolve) => writer.end(() => resolve()));
    }
  })();
  // El AbortSignal cubre el inicio; este withTimeout cubre también un
  // cuerpo que se atasca a mitad (el reader.read() no siempre rechaza solo).
  try {
    await withTimeout(pump, timeoutMs, 'download');
  } catch (err) {
    safeUnlink(outPath);
    if (err instanceof Error && err.message === 'TOO_BIG') throw err;
    throw new Error('DOWNLOAD_FAIL');
  }
  if (bytes === 0) {
    safeUnlink(outPath);
    throw new Error('DOWNLOAD_FAIL');
  }
  return bytes;
}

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
export async function probeDuration(filePath: string, timeoutMs: number = FFPROBE_TIMEOUT_MS): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { timeout: timeoutMs });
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

/**
 * Ejecuta ffmpeg con argumentos. Lanza error con el stderr si falla.
 * Timeout firme: si el encode se atasca (archivo corrupto, CPU saturada),
 * el proceso se mata y lanza `ffmpeg falló: tiempo agotado`.
 */
export async function runFfmpeg(args: string[], timeoutMs: number = FFMPEG_TIMEOUT_MS): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-y', '-v', 'error', ...args], { timeout: timeoutMs });
  } catch (err) {
    const e = err as { stderr?: string; message?: string; killed?: boolean };
    if (e.killed) {
      throw new Error(`ffmpeg falló: tiempo agotado (${Math.round(timeoutMs / 1000)} s)`);
    }
    throw new Error(`ffmpeg falló: ${(e.stderr || e.message || 'error desconocido').trim().slice(0, 500)}`);
  }
}
