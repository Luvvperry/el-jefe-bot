import sharp from 'sharp';

/** Límites de WhatsApp para stickers. */
export const STICKER_SIZE = 512;
export const MAX_ANIMATED_SECONDS = 6;

export interface StickerOptions {
  /** Borde blanco alrededor (px). 0 = sin borde. */
  border?: number;
}

/**
 * Imagen (JPG/PNG/WEBP) → sticker WebP 512x512 con transparencia.
 *
 * NOTA HONESTA SOBRE EL FONDO: este bot NO hace eliminación de fondo con IA.
 * Si la imagen ya tiene transparencia (PNG/WEBP), se conserva. Si es un JPG,
 * el fondo queda tal cual. No se promete algo que no se hace.
 */
export async function imageToSticker(input: Buffer, opts: StickerOptions = {}): Promise<Buffer> {
  let pipeline = sharp(input, { failOnError: false });

  if (opts.border && opts.border > 0) {
    const b = Math.min(opts.border, 20);
    const inner = STICKER_SIZE - 2 * b;
    pipeline = pipeline
      .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({ top: b, bottom: b, left: b, right: b, background: { r: 255, g: 255, b: 255, alpha: 1 } });
  } else {
    pipeline = pipeline.resize(STICKER_SIZE, STICKER_SIZE, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
  }

  return pipeline.webp({ quality: 85, effort: 4 }).toBuffer();
}

/** ¿El buffer es una imagen soportada para sticker? */
export async function isSupportedImage(input: Buffer): Promise<boolean> {
  try {
    const meta = await sharp(input).metadata();
    return ['jpeg', 'png', 'webp'].includes(meta.format ?? '');
  } catch {
    return false;
  }
}

/** Divide un texto en líneas que quepan en el ancho dado (aprox. por caracteres). */
export function wrapText(text: string, maxCharsPerLine = 12, maxLines = 5): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (next.length > maxCharsPerLine && current) {
      lines.push(current);
      current = w;
    } else {
      current = next;
    }
    if (lines.length >= maxLines) break;
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * Texto → sticker WebP 512x512 con letras grandes y contorno negro (estilo meme).
 * El texto va centrado, en mayúsculas.
 */
export async function textToSticker(text: string, bgColor = '#111111'): Promise<Buffer> {
  const lines = wrapText(text.toUpperCase(), 10, 5);
  const fontSize = lines.length <= 2 ? 72 : lines.length === 3 ? 60 : 48;
  const lineHeight = fontSize * 1.15;
  const totalHeight = lineHeight * lines.length;
  const startY = 256 - totalHeight / 2 + fontSize * 0.35;

  const tspans = lines
    .map((line, i) => {
      const y = startY + i * lineHeight;
      const safe = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<text x="256" y="${y.toFixed(0)}" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#000000" stroke-width="6" paint-order="stroke" text-anchor="middle">${safe}</text>`;
    })
    .join('');

  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <rect width="512" height="512" fill="${bgColor}" rx="40"/>
    ${tspans}
  </svg>`;

  return sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
}

/** WebP de sticker → PNG (para /toimg). */
export async function stickerToPng(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOnError: false }).png().toBuffer();
}
