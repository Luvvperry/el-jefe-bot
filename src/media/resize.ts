import fs from 'fs';
import sharp from 'sharp';
import { runFfmpeg, tempFile } from '../utils/files';
import { STICKER_SIZE } from '../stickers/image';

/**
 * LOTE 7 — /rezise (el FMA escribe ".rezise"): recorta para 512x512.
 * Imagen/sticker → PNG 512x512 (corte central, sin distorsionar).
 * Video/GIF → MP4 512x512 (corte central quadrado, sin distorsionar).
 * El nombre del comando mantiene el error de tipeo del FMA ("rezise").
 */

/** Imagen o WebP → PNG 512x512 con corte central. */
export async function resizeImageTo512(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOnError: false })
    .resize(STICKER_SIZE, STICKER_SIZE, { fit: 'cover', position: 'centre' })
    .png()
    .toBuffer();
}

/** Sticker WebP (fijo o animado) → WebP 512x512. Animado: solo el 1º cuadro. */
export async function resizeStickerTo512(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOnError: false, pages: 1 })
    .resize(STICKER_SIZE, STICKER_SIZE, { fit: 'cover', position: 'centre' })
    .webp({ quality: 85, effort: 4 })
    .toBuffer();
}

/** Video → MP4 512x512 (corte central quadrado, hasta 30 s). */
export async function resizeVideoTo512(inputPath: string, tempDir: string): Promise<string> {
  const out = tempFile(tempDir, '.mp4');
  await runFfmpeg([
    '-i', inputPath,
    '-t', '30',
    '-vf', 'crop=min(iw\\,ih):min(iw\\,ih),scale=512:512:flags=lanczos',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-r', '30',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    out,
  ]);
  if (fs.statSync(out).size === 0) {
    fs.unlinkSync(out);
    throw new Error('El video recortado salió vacío.');
  }
  return out;
}
