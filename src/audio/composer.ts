import fs from 'fs';
import sharp from 'sharp';
import { probeDuration, runFfmpeg, tempFile, safeUnlink } from '../utils/files';

export interface AudioVideoResult {
  file: string;
  duration: number;
  trimmed: boolean;
}

/**
 * Genera una portada para el video cuando el usuario no manda imagen:
 * fondo oscuro con el nombre del bot y "AUDIO 30".
 */
export async function makeAudioCover(tempDir: string, label = 'CHAKA BOT • AUDIO'): Promise<string> {
  const svg = `<svg width="720" height="720" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#0f2027"/><stop offset="0.5" stop-color="#203a43"/><stop offset="1" stop-color="#2c5364"/>
      </linearGradient>
    </defs>
    <rect width="720" height="720" fill="url(#g)"/>
    <circle cx="360" cy="300" r="110" fill="none" stroke="#25D366" stroke-width="10"/>
    <text x="360" y="330" font-family="Montserrat, Arial, sans-serif" font-size="90" font-weight="900" fill="#FFFFFF" text-anchor="middle">♪</text>
    <text x="360" y="500" font-family="Montserrat, Arial, sans-serif" font-size="54" font-weight="900" fill="#FFFFFF" text-anchor="middle">CHAKA BOT</text>
    <text x="360" y="560" font-family="Montserrat, Arial, sans-serif" font-size="30" fill="#25D366" text-anchor="middle">${label}</text>
  </svg>`;
  const out = tempFile(tempDir, '.png');
  await sharp(Buffer.from(svg)).png().toFile(out);
  return out;
}

/**
 * AUDIO30 — compone un VIDEO MP4 corto (imagen + audio, máx. 30 s).
 *
 * HONESTIDAD: WhatsApp NO admite audio dentro de un sticker WebP. Por eso esto
 * se envía como VIDEO, no como sticker. El usuario lo puede compartir como
 * video en el grupo. Si el audio dura más de 30 s, se recorta a 30 s y se avisa.
 */
export async function composeAudioVideo(
  audioPath: string,
  imagePath: string | null,
  tempDir: string,
  maxSeconds = 30,
): Promise<AudioVideoResult> {
  const duration = await probeDuration(audioPath);
  if (duration === null) throw new Error('No pude leer ese audio. Manda otro.');
  const trimmed = duration > maxSeconds;
  const useDuration = Math.min(duration, maxSeconds);

  let cover = imagePath;
  let generatedCover: string | null = null;
  if (!cover) {
    generatedCover = await makeAudioCover(tempDir);
    cover = generatedCover;
  }

  const out = tempFile(tempDir, '.mp4');
  try {
    await runFfmpeg([
      '-loop', '1',
      '-i', cover,
      '-i', audioPath,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-r', '30',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-t', String(useDuration),
      '-shortest',
      '-movflags', '+faststart',
      out,
    ]);
  } catch (err) {
    safeUnlink(out);
    if (generatedCover) safeUnlink(generatedCover);
    throw err;
  }
  if (generatedCover) safeUnlink(generatedCover);
  const st = fs.statSync(out);
  if (st.size === 0) {
    safeUnlink(out);
    throw new Error('El video salió vacío. Prueba con otro audio.');
  }
  return { file: out, duration: useDuration, trimmed };
}
