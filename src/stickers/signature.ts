import fs from 'fs';
import sharp from 'sharp';
import { runFfmpeg, tempFile, safeUnlink } from '../utils/files';

/**
 * LOTE 7 — /wm: a firma do usuário nos stickers.
 * Guarda até 2 linhas por usuário (SQLite, tabela sticker_signatures) e
 * /sticker e /stickeranimado passam a aplicar a firma como texto no
 * sticker quando definida.
 *
 * Estático: overlay SVG com sharp (texto branco, contorno preto, embaixo).
 * Animado: ffmpeg drawtext com DejaVu Sans Bold (presente no servidor).
 * Se a fonte não existir, o animado sai sem firma em vez de falhar.
 */

export interface Signature {
  line1: string;
  line2: string | null;
}

const FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeDrawtext(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** Firma como overlay SVG embaixo do sticker estático (512x512). */
export async function applySignatureStatic(sticker: Buffer, sig: Signature): Promise<Buffer> {
  const lines = [sig.line1, sig.line2].filter((l): l is string => Boolean(l && l.trim()));
  if (lines.length === 0) return sticker;
  const fontSize = lines.length === 1 ? 44 : 38;
  const lineHeight = fontSize * 1.1;
  const totalHeight = lineHeight * lines.length;
  const startY = 512 - 18 - totalHeight + fontSize * 0.35;
  const tspans = lines
    .map((line, i) => {
      const y = startY + i * lineHeight;
      return `<text x="256" y="${y.toFixed(0)}" font-family="Montserrat, Arial, sans-serif" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#000000" stroke-width="7" paint-order="stroke" text-anchor="middle">${escapeXml(line.toUpperCase())}</text>`;
    })
    .join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${tspans}</svg>`;
  const overlay = await sharp(Buffer.from(svg)).png().toBuffer();
  return sharp(sticker).composite([{ input: overlay, top: 0, left: 0 }]).webp({ quality: 85, effort: 4 }).toBuffer();
}

/** Firma no sticker animado (ffmpeg drawtext, embaixo, com contorno). */
export async function applySignatureAnimated(
  webpPath: string,
  tempDir: string,
  sig: Signature,
): Promise<string> {
  const lines = [sig.line1, sig.line2].filter((l): l is string => Boolean(l && l.trim()));
  if (lines.length === 0) return webpPath;
  if (!fs.existsSync(FONT_PATH)) return webpPath; // sem fonte: sai sem firma, sem falhar
  const out = tempFile(tempDir, '.webp');
  const filters = lines
    .map((line, i) => {
      const fromBottom = 30 + (lines.length - 1 - i) * 44;
      return (
        `drawtext=fontfile=${FONT_PATH}:text='${escapeDrawtext(line.toUpperCase())}':` +
        `fontsize=36:fontcolor=white:borderw=3:bordercolor=black:` +
        `x=(w-text_w)/2:y=h-${fromBottom}-text_h`
      );
    })
    .join(',');
  try {
    await runFfmpeg(['-i', webpPath, '-vf', filters, '-c:v', 'libwebp', '-lossless', '0', '-quality', '75', '-compression_level', '6', '-loop', '0', '-pix_fmt', 'yuva420p', '-an', out]);
  } catch {
    safeUnlink(out);
    return webpPath;
  }
  if (fs.statSync(out).size === 0) {
    safeUnlink(out);
    return webpPath;
  }
  return out;
}
