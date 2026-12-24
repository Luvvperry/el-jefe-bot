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
 * Como `withTimeout`, pero CANCELA el trabajo de verdad: cuando vence el
 * plazo, aborta el AbortSignal que recibe la función. Antes `withTimeout`
 * era solo un `Promise.race` — el download/encode seguía corriendo en
 * background, segurando slots y CPU después de que el usuario ya había
 * recibido "tardó demasiado". Quien recibe el signal tiene que respetarlo
 * (fetch, execFile y los loops de lectura lo hacen en este archivo).
 * Rechaza con Error('TIMEOUT:<label>') cuando el aborto vino del plazo.
 */
export async function withTimeoutAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
  label: string,
  externalSignal?: AbortSignal,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  timer.unref?.();
  // El aborto externo (p. ej. el timeout geral da cadeia) cancela este
  // nível também: sem isso, uma fonte lenta seguiria rodando até o seu
  // próprio timeout depois que a cadeia já tinha desistido dela.
  const onExternalAbort = (): void => ctrl.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  // O race é obrigatório: abortar o signal sozinho NÃO rejeita o `await`
  // de um trabalho que ignora o signal (p. ex. uma fonte travada) — sem
  // ele, o timeout não limitaria nada e o comando colgaria igual que antes.
  const aborted = new Promise<never>((_, reject) => {
    ctrl.signal.addEventListener('abort', () => reject(new Error(`TIMEOUT:${label}`)), { once: true });
  });
  aborted.catch(() => {});
  try {
    return await Promise.race([fn(ctrl.signal), aborted]);
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error(`TIMEOUT:${label}`);
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/** ¿El signal ya está abortado? (atajo para no repetir la comprobación). */
export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

/** Error de download con causa estructurada (para log y mensaje al usuario). */
export class DownloadError extends Error {
  /** HTTP status cuando el servidor respondió (403, 404, 503...). */
  readonly httpStatus?: number;
  /** Causa corta: 'HTTP_403' | 'DNS' | 'TIMEOUT' | 'EMPTY' | 'NETWORK'. */
  readonly code: string;
  constructor(code: string, httpStatus?: number) {
    super(httpStatus ? `DOWNLOAD_FAIL:HTTP_${httpStatus}` : `DOWNLOAD_FAIL:${code}`);
    this.name = 'DownloadError';
    this.code = code;
    if (httpStatus !== undefined) this.httpStatus = httpStatus;
  }
}

/** UA de navegador real: el CDN de TikTok bloquea UAs de bot (403). */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
/** Headers de navegador para bajar del CDN de TikTok (puertas 1-2 del 403). */
export function tiktokCdnHeaders(cookie?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    Referer: 'https://www.tiktok.com/',
    Accept: '*/*',
  };
  if (cookie) headers.Cookie = cookie;
  return headers;
}

/**
 * Baja una URL a `outPath` por streaming (no carga el archivo entero en
 * memoria) con timeout firme y tope de bytes. Lanza `TIMEOUT:download` si
 * la conexión se atasca a mitad del cuerpo, y `TOO_BIG` si pasa de maxBytes.
 * Los demás fallos son `DownloadError` con causa (`HTTP_403`, `DNS`,
 * `TIMEOUT`, `EMPTY`, `NETWORK`) en vez del `DOWNLOAD_FAIL` genérico de
 * antes, que apagaba la distinción entre 403, DNS y timeout.
 * `signal` (opcional): aborta el fetch Y la lectura del cuerpo de verdad.
 */
export async function downloadUrlToFile(
  url: string,
  outPath: string,
  opts: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<number> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const maxBytes = opts.maxBytes ?? 64 * 1024 * 1024;
  // El signal externo (del withTimeoutAbort de la cadena) + el timeout
  // propio: cualquiera de los dos aborta el fetch.
  const signal = opts.signal
    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), opts.signal])
    : AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      signal,
      headers: { 'User-Agent': 'EL-JEFE-Bot/1.0', ...(opts.headers ?? {}) },
    });
  } catch (err) {
    if (isAborted(opts.signal)) throw new Error('TIMEOUT:download');
    const e = err as { name?: string; cause?: { code?: string } };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new DownloadError('TIMEOUT');
    const code = e.cause?.code ?? '';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      throw new DownloadError('DNS');
    }
    throw new DownloadError('NETWORK');
  }
  if (!res.ok || !res.body) {
    if (!res.ok) throw new DownloadError(`HTTP_${res.status}`, res.status);
    throw new DownloadError('EMPTY');
  }
  const writer = fs.createWriteStream(outPath);
  let bytes = 0;
  const pump = (async () => {
    const reader = res.body!.getReader();
    try {
      for (;;) {
        if (isAborted(opts.signal)) {
          await reader.cancel();
          throw new Error('TIMEOUT:download');
        }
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
    if (err instanceof Error && err.message === 'TIMEOUT:download') throw err;
    if (err instanceof DownloadError) throw err;
    // El aborto externo (cadena cancelada) no es un fallo de red.
    if (isAborted(opts.signal)) throw new Error('TIMEOUT:download');
    throw new DownloadError('NETWORK');
  }
  if (bytes === 0) {
    safeUnlink(outPath);
    throw new DownloadError('EMPTY');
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

/**
 * Duración del STREAM DE VIDEO (no del container). Los mp4 de TikTok
 * traen la pista de audio mucho más larga que el video (diagnóstico
 * 2026-12-24: container 46–62 s para videos de 5–7 s): usar la duración
 * del container para cortar el audio dejaba hasta 30 s de sonido sobre
 * 6 s de animación. Cae al `probeDuration` del container si el stream
 * no trae duración propia.
 */
export async function probeVideoDurationSec(filePath: string, timeoutMs: number = FFPROBE_TIMEOUT_MS): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { timeout: timeoutMs });
    const d = Number.parseFloat(stdout.trim());
    if (Number.isFinite(d) && d > 0) return d;
  } catch {
    /* caer al container */
  }
  return probeDuration(filePath, timeoutMs);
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
 * `signal` (opcional): aborta el proceso de verdad (el timeout de la
 * cadena ya no deja un ffmpeg fantasma corriendo en background).
 */
export async function runFfmpeg(args: string[], timeoutMs: number = FFMPEG_TIMEOUT_MS, signal?: AbortSignal): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-y', '-v', 'error', ...args], { timeout: timeoutMs, signal });
  } catch (err) {
    const e = err as { stderr?: string; message?: string; killed?: boolean; code?: string; name?: string };
    if (signal?.aborted || e.code === 'ABORT_ERR' || e.name === 'AbortError') {
      throw new Error('TIMEOUT:ffmpeg');
    }
    if (e.killed) {
      throw new Error(`ffmpeg falló: tiempo agotado (${Math.round(timeoutMs / 1000)} s)`);
    }
    throw new Error(`ffmpeg falló: ${(e.stderr || e.message || 'error desconocido').trim().slice(0, 500)}`);
  }
}
