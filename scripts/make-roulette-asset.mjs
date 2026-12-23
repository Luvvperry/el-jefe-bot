/**
 * Genera el asset estático de la ruleta (rueda base sin ganador).
 * Uso: npm run build && node scripts/make-roulette-asset.mjs
 * Escribe assets/roleta.png (rueda europea 0-36, colores oficiales).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { renderRouletteBase } from '../dist/src/media/roulette.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(__dirname, '..', 'assets', 'roleta.png');

const png = await renderRouletteBase();
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log(`OK: ${out} (${png.length} bytes)`);
