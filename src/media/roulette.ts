/**
 * Ruleta europea visual (Lote B): rueda dibujada con sharp (SVG → PNG).
 *
 * Orden europeo (sentido horario desde el 0) y colores oficiales:
 * rojo / negro / verde (solo el 0). Cuando hay un número ganador, la rueda
 * gira para dejarlo arriba, bajo el marcador dorado, y el centro muestra
 * el número y su color en grande.
 */
import sharp from 'sharp';
import { rouletteColor, type RouletteColor } from '../social/games';

/** Orden de la ruleta europea, en sentido horario a partir del 0. */
export const ROULETTE_WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
  5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const S = 720;
const CX = S / 2;
const CY = S / 2;
const R_OUT = 322;
const R_IN = 150;
const STEP = 360 / 37;

const COLOR_FILL: Record<RouletteColor, string> = {
  rojo: '#c0392b',
  negro: '#1a1a1a',
  verde: '#27ae60',
};
const COLOR_NAME: Record<RouletteColor, string> = {
  rojo: 'rojo',
  negro: 'negro',
  verde: 'verde',
};
const COLOR_EMOJI: Record<RouletteColor, string> = {
  rojo: '🔴',
  negro: '⚫',
  verde: '🟢',
};

function polar(r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [CX + r * Math.cos(rad), CY + r * Math.sin(rad)];
}

function fmt(n: number): string {
  return n.toFixed(1);
}

/** Sector anular entre dos ángulos (grados, 0 = este, sentido horario). */
function sectorPath(a0: number, a1: number, rIn: number, rOut: number): string {
  const [x0o, y0o] = polar(rOut, a0);
  const [x1o, y1o] = polar(rOut, a1);
  const [x1i, y1i] = polar(rIn, a1);
  const [x0i, y0i] = polar(rIn, a0);
  return (
    `M ${fmt(x0o)} ${fmt(y0o)} ` +
    `A ${rOut} ${rOut} 0 0 1 ${fmt(x1o)} ${fmt(y1o)} ` +
    `L ${fmt(x1i)} ${fmt(y1i)} ` +
    `A ${rIn} ${rIn} 0 0 0 ${fmt(x0i)} ${fmt(y0i)} Z`
  );
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildRouletteSvg(spin: number | null): string {
  const winnerIdx = spin === null ? -1 : ROULETTE_WHEEL_ORDER.indexOf(spin);
  // Gira la rueda para que el número ganador quede arriba (a las 12).
  const rot = winnerIdx < 0 ? 0 : -90 - (winnerIdx + 0.5) * STEP;
  const parts: string[] = [
    `<rect width="${S}" height="${S}" fill="#0b3d2e"/>`,
    `<circle cx="${CX}" cy="${CY}" r="352" fill="#2e1f16"/>`,
    `<circle cx="${CX}" cy="${CY}" r="352" fill="none" stroke="#d4af37" stroke-width="6"/>`,
    `<circle cx="${CX}" cy="${CY}" r="330" fill="none" stroke="#d4af37" stroke-width="2" stroke-opacity="0.7"/>`,
  ];

  const pockets: string[] = [];
  for (let i = 0; i < 37; i++) {
    const n = ROULETTE_WHEEL_ORDER[i];
    const color = rouletteColor(n);
    const a0 = i * STEP;
    const a1 = (i + 1) * STEP;
    pockets.push(
      `<path d="${sectorPath(a0, a1, R_IN, R_OUT)}" fill="${COLOR_FILL[color]}" stroke="#d4af37" stroke-width="1.5"/>`,
    );
    const am = (i + 0.5) * STEP;
    const [tx, ty] = polar(238, am);
    pockets.push(
      `<text x="${fmt(tx)}" y="${fmt(ty)}" text-anchor="middle" dominant-baseline="central" font-family="Montserrat, sans-serif" font-size="30" font-weight="bold" fill="#ffffff" transform="rotate(${fmt(am + 90)} ${fmt(tx)} ${fmt(ty)})">${n}</text>`,
    );
  }
  parts.push(`<g transform="rotate(${fmt(rot)} ${CX} ${CY})">${pockets.join('')}</g>`);

  // Centro.
  parts.push(`<circle cx="${CX}" cy="${CY}" r="148" fill="#0d3b2e" stroke="#d4af37" stroke-width="4"/>`);
  parts.push(`<circle cx="${CX}" cy="${CY}" r="118" fill="none" stroke="#d4af37" stroke-width="1" stroke-opacity="0.5"/>`);
  if (spin === null) {
    parts.push(`<text x="${CX}" y="${CY - 8}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="36" font-weight="bold" fill="#d4af37">CHAKA BOT</text>`);
    parts.push(`<text x="${CX}" y="${CY + 34}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="22" fill="#ffffff">RULETA</text>`);
  } else {
    const color = rouletteColor(spin);
    parts.push(`<text x="${CX}" y="${CY - 14}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="20" fill="#d4af37">CHAKA BOT</text>`);
    parts.push(`<text x="${CX}" y="${CY + 52}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="72" font-weight="bold" fill="#ffffff">${spin}</text>`);
    parts.push(`<text x="${CX}" y="${CY + 96}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="26" font-weight="bold" fill="#d4af37">${esc(COLOR_NAME[color].toUpperCase())}</text>`);
  }

  if (winnerIdx >= 0) {
    // Resalta la casilla ganadora (ahora arriba) y marca la bola.
    parts.push(
      `<path d="${sectorPath(-90 - STEP / 2, -90 + STEP / 2, R_IN, R_OUT)}" fill="none" stroke="#ffd700" stroke-width="6"/>`,
    );
    parts.push(`<polygon points="${CX},6 ${CX - 18},46 ${CX + 18},46" fill="#ffd700" stroke="#7a5c00" stroke-width="2"/>`);
    const [bx, by] = polar(296, -90);
    parts.push(`<circle cx="${fmt(bx)}" cy="${fmt(by)}" r="14" fill="#ffffff" stroke="#999999" stroke-width="2"/>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">${parts.join('')}</svg>`;
}

/** Rueda con el número ganador destacado arriba. */
export async function renderRoulette(spin: number): Promise<Buffer> {
  if (!Number.isInteger(spin) || spin < 0 || spin > 36) {
    throw new Error(`Número de ruleta inválido: ${spin}`);
  }
  return sharp(Buffer.from(buildRouletteSvg(spin))).png().toBuffer();
}

/** Rueda base sin ganador (para el asset estático `assets/ruleta.png`). */
export async function renderRouletteBase(): Promise<Buffer> {
  return sharp(Buffer.from(buildRouletteSvg(null))).png().toBuffer();
}

/** Resultado en 2 líneas como máximo: número, color y créditos. */
export function rouletteResultCaption(
  spin: number,
  color: RouletteColor,
  win: boolean,
  payout: number,
  bet: number,
  balance: number,
): string {
  const first = win
    ? `🎡 *${spin}* ${COLOR_EMOJI[color]} ${color} — ganaste *${payout} créditos*`
    : `🎡 *${spin}* ${COLOR_EMOJI[color]} ${color} — perdiste *${bet} créditos*`;
  return `${first}\n💰 Saldo: ${balance} créditos`;
}
