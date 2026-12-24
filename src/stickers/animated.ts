import fs from 'fs';
import { probeDuration, runFfmpeg, tempFile, safeUnlink } from '../utils/files';
import { MAX_ANIMATED_SECONDS, STICKER_SIZE, STICKER_PACK_NAME, STICKER_PACK_PUBLISHER } from './image';
import { buildWhatsAppStickerMeta, injectWhatsAppExif } from 'wa-sound-sticker';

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
  signal?: AbortSignal,
): Promise<AnimatedResult> {
  const duration = await probeDuration(inputPath);
  const trimmed = duration !== null && duration > MAX_ANIMATED_SECONDS;
  const out = tempFile(tempDir, '.webp');

  // CORTE CENTRADO AL CUADRADO (bug 2026-12-24): el filtro viejo
  // (`scale…:decrease + pad black@0`) daba canvas 512x512 con contenido
  // 288x512 en videos 9:16 — el sticker salía como faixa vertical con
  // laterales transparentes. Ahora `scale…:increase,crop=512:512`
  // recorta al cuadrado de verdad, sin estirar y sin barras.
  // Preservación de color BT.709 (sticko): `fps start_time=0:round=near`
  // alinha o PTS do vídeo em t=0 exato com o áudio (`first_pts=0`);
  // `accurate_rnd+full_chroma_int` no scaler + `format=bgra` evitam o
  // shift de cor BT.709→BT.601 que o scale YUV padrão causa.
  await runFfmpeg([
    '-i', inputPath,
    '-t', String(MAX_ANIMATED_SECONDS),
    '-vf',
    `fps=15:start_time=0:round=near,scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd+full_chroma_int,crop=${STICKER_SIZE}:${STICKER_SIZE},format=bgra`,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-quality', '75',
    // Nivel 4 en vez de 6: medido 2026-12-24, ~10 s por pase contra ~49 s
    // con nivel 6 en esta VM, con solo +2% de tamaño. El nivel 6 era el
    // mayor costo del /sapro (un sticker tardaba 20-50 s solo en el WebP).
    '-compression_level', '4',
    '-loop', '0',
    '-an',
    out,
  ], undefined, signal);

  const st = fs.statSync(out);
  if (st.size === 0) {
    safeUnlink(out);
    throw new Error('El archivo animado salió vacío. Prueba con otro GIF o video.');
  }
  // EXIF de pack @goatxav (antes no llevaba ninguno): WhatsApp muestra
  // el nombre del pack al ver el sticker.
  const meta = buildWhatsAppStickerMeta({
    packName: STICKER_PACK_NAME,
    publisher: STICKER_PACK_PUBLISHER,
    emojis: ['✨'],
  });
  const animMs = Math.round(Math.min(duration ?? MAX_ANIMATED_SECONDS, MAX_ANIMATED_SECONDS) * 1000);
  const withExif = injectWhatsAppExif(fs.readFileSync(out), meta, { forceAnimatedDurationMs: animMs });
  fs.writeFileSync(out, withExif);
  return { file: out, duration: duration ?? 0, trimmed };
}
