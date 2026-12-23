import fs from 'fs';
import sharp from 'sharp';
import { runFfmpeg, tempFile } from '../utils/files';
import { STICKER_SIZE } from '../stickers/image';

/**
 * LOTE 7 — /rezise (o FMA escreve ".rezise"): recorta para 512x512.
 * Imagem/sticker → PNG 512x512 (corte central, sem distorcer).
 * Vídeo/GIF → MP4 512x512 (corte central quadrado, sem distorcer).
 * O nome do comando mantém o erro de digitação do FMA ("rezise").
 */

/** Imagem ou WebP → PNG 512x512 com corte central. */
export async function resizeImageTo512(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOnError: false })
    .resize(STICKER_SIZE, STICKER_SIZE, { fit: 'cover', position: 'centre' })
    .png()
    .toBuffer();
}

/** Sticker WebP (fixo ou animado) → WebP 512x512. Animado: só o 1º quadro. */
export async function resizeStickerTo512(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOnError: false, pages: 1 })
    .resize(STICKER_SIZE, STICKER_SIZE, { fit: 'cover', position: 'centre' })
    .webp({ quality: 85, effort: 4 })
    .toBuffer();
}

/** Vídeo → MP4 512x512 (corte central quadrado, até 30 s). */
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
