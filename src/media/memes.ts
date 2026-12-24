import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

export interface MemeTemplate {
  id: string;
  name: string;
  file: string;
}

/** Plantillas disponibles en assets/memes. */
export function listMemeTemplates(assetsDir: string): MemeTemplate[] {
  const dir = path.join(assetsDir, 'memes');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => ({
      id: path.basename(f, '.png'),
      name: path.basename(f, '.png').replace(/[-_]/g, ' '),
      file: path.join(dir, f),
    }));
}

function wrapMemeText(text: string, maxChars = 22): string[] {
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}

function svgText(lines: string[], yStart: number, fontSize: number): string {
  return lines
    .map((line, i) => {
      const y = yStart + i * (fontSize * 1.15);
      const safe = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<text x="360" y="${y.toFixed(0)}" font-family="Montserrat, Arial, sans-serif" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#000000" stroke-width="7" paint-order="stroke" text-anchor="middle">${safe}</text>`;
    })
    .join('');
}

/**
 * Genera un meme: plantilla + texto arriba y abajo (estilo clásico).
 * Uso: /meme plantilla | texto de arriba | texto de abajo
 */
export async function makeMeme(
  templateFile: string,
  topText: string,
  bottomText: string,
): Promise<Buffer> {
  const base = sharp(templateFile).resize(720, 720, { fit: 'cover' });
  const meta = await base.metadata();
  const width = meta.width ?? 720;
  const height = meta.height ?? 720;

  const topLines = wrapMemeText(topText);
  const bottomLines = wrapMemeText(bottomText);
  const fontSize = 56;

  const bottomStart = height - 40 - (bottomLines.length - 1) * (fontSize * 1.15);

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    ${svgText(topLines, 70, fontSize)}
    ${svgText(bottomLines, bottomStart, fontSize)}
  </svg>`;

  return base.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png().toBuffer();
}
