import sharp from 'sharp';
import { RARITY_META, type CharacterDef, type Rarity } from '../data/characters';
import type { UserCardRow } from '../database/cards';

const CARD_W = 480;
const CARD_H = 640;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Recorta un texto para que quepa en la carta. */
function fit(s: string, max = 22): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function cardSvg(ch: CharacterDef, opts: { level?: number; stars?: number; value?: number; owner?: string }): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const level = opts.level ?? 1;
  const stars = opts.stars ?? meta.stars;
  const value = opts.value ?? ch.baseValue;
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars));
  const initial = esc(ch.name.trim().charAt(0).toUpperCase() || '?');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="${CARD_W}" height="${CARD_H}" rx="28" fill="url(#bg)"/>
  <rect x="10" y="10" width="${CARD_W - 20}" height="${CARD_H - 20}" rx="20" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="3"/>
  <text x="24" y="58" font-family="sans-serif" font-size="30" font-weight="bold" fill="#ffffff">${meta.emoji} ${esc(meta.label.toUpperCase())}</text>
  <text x="${CARD_W - 24}" y="58" text-anchor="end" font-family="sans-serif" font-size="26" font-weight="bold" fill="#ffd700">Nv ${level}</text>
  <circle cx="${CARD_W / 2}" cy="250" r="120" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${CARD_W / 2}" y="300" text-anchor="middle" font-family="sans-serif" font-size="150" font-weight="bold" fill="#ffffff">${initial}</text>
  <text x="${CARD_W / 2}" y="430" text-anchor="middle" font-family="sans-serif" font-size="40" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 20))}</text>
  <text x="${CARD_W / 2}" y="472" text-anchor="middle" font-family="sans-serif" font-size="26" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 26))}</text>
  <text x="${CARD_W / 2}" y="522" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#ffd700">${starRow}</text>
  <text x="${CARD_W / 2}" y="578" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="bold" fill="#ffffff">🪙 ${value.toLocaleString('es-MX')} créditos</text>
  ${opts.owner ? `<text x="${CARD_W / 2}" y="616" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#ffffff" fill-opacity="0.7">${esc(fit(opts.owner, 30))}</text>` : ''}
</svg>`;
  return Buffer.from(svg);
}

/** Imagen de una sola carta (480x640 PNG). */
export async function renderCard(ch: CharacterDef, opts: { level?: number; stars?: number; value?: number; owner?: string } = {}): Promise<Buffer> {
  return sharp(cardSvg(ch, opts)).png().toBuffer();
}

/** Imagen de una carta que ya tiene dueño (con su nivel y valor actual). */
export async function renderUserCard(card: UserCardRow, ownerName?: string): Promise<Buffer> {
  const ch: CharacterDef = { id: card.character_id, name: card.name, series: card.series, rarity: card.rarity, baseValue: card.base_value };
  const value = Math.round(card.base_value * (1 + 0.15 * (card.level - 1)));
  return renderCard(ch, { level: card.level, stars: card.stars, value, owner: ownerName });
}

const MINI_W = 240;
const MINI_H = 320;

/** Mini carta para la cuadrícula de la colección. */
function miniCardSvg(ch: CharacterDef, level: number, stars: number, value: number): Buffer {
  const meta = RARITY_META[ch.rarity as Rarity];
  const [c1, c2] = meta.bg;
  const starRow = '★'.repeat(stars);
  const initial = esc(ch.name.trim().charAt(0).toUpperCase() || '?');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MINI_W}" height="${MINI_H}">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
  </linearGradient></defs>
  <rect width="${MINI_W}" height="${MINI_H}" rx="16" fill="url(#bg)"/>
  <rect x="5" y="5" width="${MINI_W - 10}" height="${MINI_H - 10}" rx="12" fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="2"/>
  <text x="12" y="30" font-family="sans-serif" font-size="15" font-weight="bold" fill="#ffffff">${meta.emoji} ${esc(meta.label)}</text>
  <text x="${MINI_W - 12}" y="30" text-anchor="end" font-family="sans-serif" font-size="14" font-weight="bold" fill="#ffd700">Nv ${level}</text>
  <circle cx="${MINI_W / 2}" cy="130" r="58" fill="#ffffff" fill-opacity="0.16"/>
  <text x="${MINI_W / 2}" y="155" text-anchor="middle" font-family="sans-serif" font-size="72" font-weight="bold" fill="#ffffff">${initial}</text>
  <text x="${MINI_W / 2}" y="218" text-anchor="middle" font-family="sans-serif" font-size="19" font-weight="bold" fill="#ffffff">${esc(fit(ch.name, 18))}</text>
  <text x="${MINI_W / 2}" y="244" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#ffffff" fill-opacity="0.85">${esc(fit(ch.series, 22))}</text>
  <text x="${MINI_W / 2}" y="272" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#ffd700">${starRow}</text>
  <text x="${MINI_W / 2}" y="300" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="bold" fill="#ffffff">${value.toLocaleString('es-MX')} 🪙</text>
</svg>`;
  return Buffer.from(svg);
}

/**
 * Cuadrícula 3x3 con las cartas de una página de la colección.
 * Devuelve null si la lista está vacía.
 */
export async function renderCollectionGrid(cards: UserCardRow[]): Promise<Buffer | null> {
  if (cards.length === 0) return null;
  const cols = 3;
  const rows = Math.ceil(cards.length / cols);
  const gap = 10;
  const width = cols * MINI_W + (cols + 1) * gap;
  const height = rows * MINI_H + (rows + 1) * gap;
  const minis: { input: Buffer; top: number; left: number }[] = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const ch: CharacterDef = { id: c.character_id, name: c.name, series: c.series, rarity: c.rarity, baseValue: c.base_value };
    const value = Math.round(c.base_value * (1 + 0.15 * (c.level - 1)));
    const png = await sharp(miniCardSvg(ch, c.level, c.stars, value)).png().toBuffer();
    const col = i % cols;
    const row = Math.floor(i / cols);
    minis.push({ input: png, top: gap + row * (MINI_H + gap), left: gap + col * (MINI_W + gap) });
  }
  return sharp({ create: { width, height, channels: 3, background: '#111318' } })
    .composite(minis)
    .png()
    .toBuffer();
}
