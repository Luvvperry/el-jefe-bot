import fs from 'fs';
import sharp from 'sharp';
import { runFfmpeg, tempFile } from '../utils/files';
import { STICKER_SIZE } from './image';
import { buildWhatsAppStickerMeta, injectWhatsAppExif } from 'wa-sound-sticker';

/**
 * LOTE 7 — /sp: sticker PREMIUM.
 * O FMA tem ".sp sticker premium": mesmo sticker, com acabamento melhor.
 * Aqui: borda branca de 8 px + sombra suave + metadados EXIF de pack
 * "CHAKA BOT PREMIUM" (o WhatsApp mostra o nome do pack ao ver o sticker).
 * Estático via sharp; animado via ffmpeg (borda branca) + EXIF.
 */

export const PREMIUM_PACK_NAME = 'CHAKA BOT PREMIUM';
const BORDER = 8;

/** Imagem → sticker premium WebP 512x512 (borda branca + sombra + EXIF). */
export async function imageToPremiumSticker(input: Buffer): Promise<Buffer> {
  const inner = STICKER_SIZE - 2 * BORDER;
  // Sombra: retângulo arredondado preto desfocado atrás da imagem.
  const shadowSvg = `<svg width="${STICKER_SIZE}" height="${STICKER_SIZE}" xmlns="http://www.w3.org/2000/svg">
    <defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6"/></filter></defs>
    <rect x="${BORDER + 4}" y="${BORDER + 6}" width="${inner}" height="${inner}" rx="24" fill="#000000" opacity="0.35" filter="url(#b)"/>
  </svg>`;
  const shadow = await sharp(Buffer.from(shadowSvg)).png().toBuffer();
  const innerImg = await sharp(input, { failOnError: false })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const composed = await sharp({
    create: { width: STICKER_SIZE, height: STICKER_SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      { input: shadow, top: 0, left: 0 },
      { input: innerImg, top: BORDER, left: BORDER },
    ])
    .webp({ quality: 88, effort: 4 })
    .toBuffer();

  // Borda branca ao redor da imagem interna (desenhada por cima, fina).
  const borderSvg = `<svg width="${STICKER_SIZE}" height="${STICKER_SIZE}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${BORDER}" y="${BORDER}" width="${inner}" height="${inner}" rx="20" fill="none" stroke="#FFFFFF" stroke-width="6"/>
  </svg>`;
  const border = await sharp(Buffer.from(borderSvg)).png().toBuffer();
  const withBorder = await sharp(composed)
    .composite([{ input: border, top: 0, left: 0 }])
    .webp({ quality: 88, effort: 4 })
    .toBuffer();

  const meta = buildWhatsAppStickerMeta({
    packName: PREMIUM_PACK_NAME,
    publisher: 'CHAKA BOT',
    emojis: ['👑'],
  });
  return injectWhatsAppExif(withBorder, meta);
}

/** Vídeo/GIF → sticker animado premium WebP 512x512 (borda branca + EXIF). */
export async function videoToPremiumSticker(inputPath: string, tempDir: string): Promise<string> {
  const inner = STICKER_SIZE - 2 * BORDER;
  const out = tempFile(tempDir, '.webp');
  await runFfmpeg([
    '-i', inputPath,
    '-t', '6',
    '-vf',
    `scale=${inner}:${inner}:force_original_aspect_ratio=decrease:flags=lanczos,fps=15,pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=white`,
    '-c:v', 'libwebp',
    '-lossless', '0',
    '-quality', '75',
    '-compression_level', '6',
    '-loop', '0',
    '-pix_fmt', 'yuva420p',
    '-an',
    out,
  ]);
  if (fs.statSync(out).size === 0) {
    fs.unlinkSync(out);
    throw new Error('El sticker premium salió vacío.');
  }
  const meta = buildWhatsAppStickerMeta({
    packName: PREMIUM_PACK_NAME,
    publisher: 'CHAKA BOT',
    emojis: ['👑'],
  });
  const withExif = injectWhatsAppExif(fs.readFileSync(out), meta);
  fs.writeFileSync(out, withExif);
  return out;
}
