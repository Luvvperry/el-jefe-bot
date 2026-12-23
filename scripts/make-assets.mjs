/**
 * Genera los assets del bot: imagen de muestra para tests y 3 plantillas de memes.
 * Uso: node scripts/make-assets.mjs (requiere sharp instalado).
 */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const memesDir = path.join(root, 'assets', 'memes');
fs.mkdirSync(memesDir, { recursive: true });

function svgTemplate(bg1, bg2, label, sub) {
  return `<svg width="720" height="720" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/>
    </linearGradient></defs>
    <rect width="720" height="720" fill="url(#g)"/>
    <rect x="20" y="20" width="680" height="680" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-opacity="0.35" rx="24"/>
    <text x="360" y="340" font-family="Arial, sans-serif" font-size="72" font-weight="900" fill="#FFFFFF" text-anchor="middle">${label}</text>
    <text x="360" y="410" font-family="Arial, sans-serif" font-size="30" fill="#FFFFFF" fill-opacity="0.85" text-anchor="middle">${sub}</text>
  </svg>`;
}

async function main() {
  // Imagen de muestra para los tests de stickers (PNG 800x600 con degradado).
  const sampleSvg = `<svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#25D366"/><stop offset="1" stop-color="#128C7E"/>
    </linearGradient></defs>
    <rect width="800" height="600" fill="url(#g)"/>
    <circle cx="400" cy="280" r="120" fill="#FFFFFF" fill-opacity="0.9"/>
    <text x="400" y="300" font-family="Arial, sans-serif" font-size="64" font-weight="900" fill="#128C7E" text-anchor="middle">JEFE</text>
    <text x="400" y="500" font-family="Arial, sans-serif" font-size="32" fill="#FFFFFF" text-anchor="middle">imagen de prueba</text>
  </svg>`;
  await sharp(Buffer.from(sampleSvg)).png().toFile(path.join(root, 'assets', 'sample.png'));
  console.log('assets/sample.png OK');

  const templates = [
    ['jefe', '#0f2027', '#2c5364', 'EL JEFE', 'el bot que manda'],
    ['tacos', '#7b2d0e', '#c2410c', 'TACOS', 'siempre tacos'],
    ['fiesta', '#4c1d95', '#db2777', 'FIESTA', 'puro cotorreo'],
  ];
  for (const [id, bg1, bg2, label, sub] of templates) {
    await sharp(Buffer.from(svgTemplate(bg1, bg2, label, sub)))
      .png()
      .toFile(path.join(memesDir, `${id}.png`));
    console.log(`assets/memes/${id}.png OK`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
