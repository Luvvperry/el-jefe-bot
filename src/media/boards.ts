/**
 * Tableros de minijuegos renderizados con sharp (SVG → PNG).
 * Sin dependencias externas: todo se dibuja localmente.
 */
import sharp from 'sharp';
import type { TttBoard, C4Cell, DamasBoard, DamasPiece } from '../social/minigames';
import { C4_ROWS, C4_COLS } from '../social/minigames';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ---------------- 3 en raya ---------------- */

export async function renderTtt(board: TttBoard): Promise<Buffer> {
  const S = 480;
  const cell = S / 3;
  const lines = [
    `<rect width="${S}" height="${S}" fill="#1b1b2f"/>`,
    `<line x1="${cell}" y1="0" x2="${cell}" y2="${S}" stroke="#f5f5f5" stroke-width="6"/>`,
    `<line x1="${2 * cell}" y1="0" x2="${2 * cell}" y2="${S}" stroke="#f5f5f5" stroke-width="6"/>`,
    `<line x1="0" y1="${cell}" x2="${S}" y2="${cell}" stroke="#f5f5f5" stroke-width="6"/>`,
    `<line x1="0" y1="${2 * cell}" x2="${S}" y2="${2 * cell}" stroke="#f5f5f5" stroke-width="6"/>`,
  ];
  board.forEach((mark, i) => {
    const cx = (i % 3) * cell + cell / 2;
    const cy = Math.floor(i / 3) * cell + cell / 2;
    if (mark === 'X') {
      const o = cell * 0.28;
      lines.push(`<line x1="${cx - o}" y1="${cy - o}" x2="${cx + o}" y2="${cy + o}" stroke="#ff5252" stroke-width="14" stroke-linecap="round"/>`);
      lines.push(`<line x1="${cx + o}" y1="${cy - o}" x2="${cx - o}" y2="${cy + o}" stroke="#ff5252" stroke-width="14" stroke-linecap="round"/>`);
    } else if (mark === 'O') {
      lines.push(`<circle cx="${cx}" cy="${cy}" r="${cell * 0.3}" fill="none" stroke="#40c4ff" stroke-width="14"/>`);
    } else {
      lines.push(`<text x="${cx}" y="${cy + 18}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="42" fill="#ffffff" fill-opacity="0.35">${i + 1}</text>`);
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">${lines.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ---------------- conecta 4 ---------------- */

export async function renderC4(board: C4Cell[][]): Promise<Buffer> {
  const cell = 80;
  const W = C4_COLS * cell;
  const H = C4_ROWS * cell;
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#1565c0"/>`];
  for (let r = 0; r < C4_ROWS; r++) {
    for (let c = 0; c < C4_COLS; c++) {
      const cx = c * cell + cell / 2;
      const cy = r * cell + cell / 2;
      const v = board[r][c];
      const fill = v === 'R' ? '#ef5350' : v === 'Y' ? '#ffeb3b' : '#0d47a1';
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${cell * 0.38}" fill="${fill}" stroke="#ffffff" stroke-opacity="0.25" stroke-width="2"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ---------------- damas (tablero de madera) ---------------- */

const WOOD_LIGHT = '#e8c07a';
const WOOD_DARK = '#8b5a2b';

function damasGlyph(p: DamasPiece): { fill: string; label: string } {
  if (p === 'b') return { fill: '#f5f5f5', label: '' };
  if (p === 'B') return { fill: '#f5f5f5', label: '♛' };
  if (p === 'r') return { fill: '#263238', label: '' };
  return { fill: '#263238', label: '♛' };
}

export async function renderDamas(board: DamasBoard): Promise<Buffer> {
  const cell = 72;
  const W = 8 * cell;
  const H = 8 * cell;
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#5d4037"/>`];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const fill = (r + c) % 2 === 0 ? WOOD_LIGHT : WOOD_DARK;
      parts.push(`<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" fill="${fill}"/>`);
    }
  }
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const cx = c * cell + cell / 2;
      const cy = r * cell + cell / 2;
      const g = damasGlyph(p);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${cell * 0.36}" fill="${g.fill}" stroke="#000000" stroke-opacity="0.35" stroke-width="2"/>`);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${cell * 0.24}" fill="none" stroke="#000000" stroke-opacity="0.25" stroke-width="2"/>`);
      if (g.label) {
        parts.push(`<text x="${cx}" y="${cy + 12}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="30" fill="#ffd700">${g.label}</text>`);
      }
    }
  }
  // Coordenadas.
  for (let c = 0; c < 8; c++) {
    parts.push(`<text x="${c * cell + cell / 2}" y="${H - 6}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="16" fill="#ffffff">${String.fromCharCode(97 + c)}</text>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ---------------- batalla naval (dos tableros) ---------------- */

export async function renderNaval(
  ownShips: boolean[][],
  ownShots: ('hit' | 'miss')[][],
  enemyShots: ('hit' | 'miss')[][],
): Promise<Buffer> {
  const cell = 42;
  const S = 10 * cell;
  const GAP = 60;
  const W = S * 2 + GAP;
  const H = S + 50;
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#0d1b2a"/>`];
  parts.push(`<text x="${S / 2}" y="30" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="24" font-weight="bold" fill="#ffffff">TU FLOTA</text>`);
  parts.push(`<text x="${S + GAP + S / 2}" y="30" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="24" font-weight="bold" fill="#ffffff">ENEMIGO</text>`);
  const drawBoard = (ox: number, oy: number, showShips: boolean, shots: ('hit' | 'miss')[][]) => {
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        const x = ox + c * cell;
        const y = oy + r * cell;
        const isShip = showShips && ownShips[r][c];
        const shot = shots[r][c];
        const fill = shot === 'hit' ? '#e53935' : shot === 'miss' ? '#546e7a' : isShip ? '#43a047' : '#1e3a5f';
        parts.push(`<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" fill="${fill}" stroke="#ffffff" stroke-opacity="0.2"/>`);
        if (shot === 'hit') {
          parts.push(`<text x="${x + cell / 2}" y="${y + cell / 2 + 8}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="24" fill="#ffffff">✕</text>`);
        }
      }
    }
  };
  drawBoard(0, 44, true, enemyShots);
  drawBoard(S + GAP, 44, false, ownShots);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ---------------- distinto (cuadrícula 5x5, una casilla diferente) ---------------- */

export async function renderDistinto(target: { row: number; col: number }, differentShape: boolean): Promise<Buffer> {
  const cell = 96;
  const S = 5 * cell;
  const parts: string[] = [`<rect width="${S}" height="${S}" fill="#eceff1"/>`];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const cx = c * cell + cell / 2;
      const cy = r * cell + cell / 2;
      const isTarget = r === target.row && c === target.col;
      if (differentShape) {
        if (isTarget) {
          parts.push(`<rect x="${cx - 26}" y="${cy - 26}" width="52" height="52" rx="8" fill="#ff7043"/>`);
        } else {
          parts.push(`<circle cx="${cx}" cy="${cy}" r="28" fill="#42a5f5"/>`);
        }
      } else {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="28" fill="${isTarget ? '#ff7043' : '#42a5f5'}"/>`);
      }
      parts.push(`<text x="${cx}" y="${cy + 44}" text-anchor="middle" font-family="Montserrat, sans-serif" font-size="14" fill="#37474f">${String.fromCharCode(65 + c)}${r + 1}</text>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">${parts.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ---------------- adivina el personaje (pixelado) ---------------- */

/** Pixeliza una imagen: la baja a pocos píxeles y la vuelve a subir con vecino más cercano. */
export async function pixelateImage(input: Buffer, small = 14): Promise<Buffer> {
  const tiny = await sharp(input).resize(small, small, { fit: 'inside' }).png().toBuffer();
  const meta = await sharp(input).metadata();
  const w = meta.width ?? 480;
  const h = meta.height ?? 640;
  return sharp(tiny).resize(w, h, { kernel: 'nearest' }).png().toBuffer();
}

export function escText(s: string): string {
  return esc(s);
}
