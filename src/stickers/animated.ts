import fs from 'fs';
import { probeDuration, runFfmpeg, tempFile, safeUnlink } from '../utils/files';
import { MAX_ANIMATED_SECONDS, STICKER_SIZE } from './image';

export interface AnimatedResult {
  file: string;
  duration: number;
  trimmed: boolean;
}

/**
 * GIF o video corto → sticker animado WebP.
 *
 * LÍMITE REAL DE WHATSAPP: los stickers animados deben ser cortos (aprox. 6 s
 * máximo en la práctica y ligeros). Si el video dura más, se recorta a 6 s
 * y se avisa al usuario. No se promete más de lo que WhatsApp acepta.
 */
export async function mediaToAnimatedSticker(
  inputPath: string,
  tempDir: string,
): Promise<AnimatedResult> {
  const duration = await probeDuration(inputPath);
  const trimmed = duration !== null && duration > MAX_ANIMATED_SECONDS;
  const out = tempFile(tempDir, '.webp');

  await runFfmpeg([
    '-i', inputPath,
    '-t', String(MAX_ANIMATED_SECONDS),
    '-vf',
    `scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease:flags=lanczos,fps=15,pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-quality', '75',
    // Nivel 4 en vez de 6: medido 2026-12-24, ~10 s por pase contra ~49 s
    // con nivel 6 en esta VM, con solo +2% de tamaño. El nivel 6 era el
    // mayor costo del /sapro (un sticker tardaba 20-50 s solo en el WebP).
    '-compression_level', '4',
    '-loop', '0',
    '-pix_fmt', 'yuva420p',
    '-an',
    out,
  ]);

  const st = fs.statSync(out);
  if (st.size === 0) {
    safeUnlink(out);
    throw new Error('El archivo animado salió vacío. Prueba con otro GIF o video.');
  }
  return { file: out, duration: duration ?? 0, trimmed };
}
