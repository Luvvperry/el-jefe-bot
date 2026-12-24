/**
 * Tarjetas visuales del CHAKA BOT (sharp, SVG → PNG, sin dependencias nuevas).
 *
 * Patrón adoptado de los bots de WhatsApp/Discord que hacen lo mismo:
 * - discord-canvas / greetify / discord-card-canvas / canvas-cards:
 *   welcome = fondo + avatar circular + nombre grande + "WELCOME" + nº de miembro;
 *   rank = avatar + barra de XP + nivel + estadísticas.
 * - xorizn-bot (Baileys): bienvenida/despedida con imagen, texto/color/fondo
 *   configurables por grupo, con renderer de respaldo.
 * - kyzz-canvas: avatar redondo con fallback (inicial) cuando no hay foto.
 *
 * Aquí no se instala nada nuevo: se reutiliza sharp, que ya está en el
 * proyecto (src/cards/render.ts, src/media/boards.ts, src/media/roulette.ts),
 * y el avatar se saca con sock.profilePictureUrl (ya usado en lote6.ts).
 *
 * Regla de sharp/SVG: los emojis NO se dibujan en SVG (ver src/cards/render.ts).
 * Dentro de las imágenes solo van texto y formas; los emojis quedan en el
 * pie (caption) del mensaje. Excepción: los glifos de palos ♠♥♦♣ y los
 * símbolos de la tragamonedas, que DejaVu/Noto sí tienen como glifos
 * monocromo y se colorean con fill.
 */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import type { WASocket } from '@whiskeysockets/baileys';
import type { CommandContext } from '../types';
import { cardValue, cardSuit, blackjackValue, HANGMAN_MAX_WRONG, type HangmanState } from '../social/games';

export const VISUAL_SIZES = {
  menuBanner: { w: 800, h: 340 },
  profileCard: { w: 800, h: 450 },
  bankCard: { w: 800, h: 300 },
  resultCard: { w: 800, h: 300 },
  slots: { w: 720, h: 420 },
  blackjack: { w: 800, h: 480 },
  hangman: { w: 520, h: 560 },
  welcome: { w: 960, h: 360 },
  duel: { w: 800, h: 380 },
} as const;

const FONT = 'Montserrat, sans-serif';
const GOLD = '#d4af37';
const GOLD_BRIGHT = '#ffd700';
const WHITE = '#ffffff';
const MUTED = '#b0b7c3';
const DARK_BG_1 = '#23203a';
const DARK_BG_2 = '#14101f';
/* Identidad CHAKA BOT (paleta del panel): violeta + lima + magenta. */
const VIOLET = '#7c3aed';
const VIOLET_DEEP = '#2a1650';
const LIME = '#a3e635';
const MAGENTA = '#ec4899';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Recorta por caracteres (nunca por bytes) y añade … si cortó. */
export function trunc(s: string, max: number): string {
  const t = (s ?? '').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1))}…`;
}

/** Número con separador de miles: 1234 → "1.234" (manual: el Node de aquí no trae ICU de es-ES). */
export function fmtNum(n: number): string {
  const s = String(Math.trunc(Math.abs(n)));
  const grouped = s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 ? `-${grouped}` : grouped;
}

/** Luminancia relativa (0-1) de un hex #RRGGBB. */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const f = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f((n >> 16) & 0xff) + 0.7152 * f((n >> 8) & 0xff) + 0.0722 * f(n & 0xff);
}

/** Tamaño de fuente para que el texto quepa en maxWidth (Montserrat bold ≈ 0.66em por carácter). */
function fitFontSize(text: string, maxWidth: number, baseSize: number, minSize = 24): number {
  const size = Math.floor(maxWidth / (Math.max(1, text.length) * 0.66));
  return Math.max(minSize, Math.min(baseSize, size));
}

async function svgToPng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * Foto real de fundo (Dotonbori, Osaka, à noite — Wikimedia Commons, CC BY-SA,
 * `assets/images/menu-bg.jpg`): rua de neon, a cara da Ciudad Neón. Carregada
 * uma vez e cacheada; se o arquivo não existir (ex.: deploy antigo), volta
 * null e cada render usa o gradiente de antes. Nunca lança.
 */
let menuBgCache: Buffer | null | undefined;
async function menuBackground(w: number, h: number): Promise<Buffer | null> {
  if (menuBgCache === undefined) {
    menuBgCache = null;
    const candidates = [
      path.resolve(process.cwd(), 'assets/images/menu-bg.jpg'),
      path.resolve(__dirname, '../../../assets/images/menu-bg.jpg'),
      path.resolve(__dirname, '../../assets/images/menu-bg.jpg'),
    ];
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          menuBgCache = fs.readFileSync(p);
          break;
        }
      } catch {
        /* probar el siguiente */
      }
    }
  }
  if (!menuBgCache) return null;
  try {
    return await sharp(menuBgCache).resize(w, h, { fit: 'cover', position: 'centre' }).jpeg({ quality: 82 }).toBuffer();
  } catch {
    return null;
  }
}

function linearGradient(id: string, from: string, to: string): string {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${from}"/><stop offset="100%" stop-color="${to}"/></linearGradient></defs>`;
}

/** Gradientes con nombre — los mismos que /setfondo (src/commands/general.ts). */
export const PROFILE_GRADIENTS: Record<string, [string, string]> = {
  atardecer: ['#ff7e5f', '#feb47b'],
  neon: ['#00c9ff', '#92fe9d'],
  'neón': ['#00c9ff', '#92fe9d'],
  mar: ['#1e3c72', '#2a5298'],
  bosque: ['#134e5e', '#71b280'],
  fuego: ['#f83600', '#f9d423'],
  noche: ['#0f2027', '#2c5364'],
  dulce: ['#ff9a9e', '#fecfef'],
  selva: ['#1d976c', '#93f9b9'],
};

export type CardBackground =
  | { kind: 'default' }
  | { kind: 'gradient'; from: string; to: string }
  | { kind: 'solid'; color: string }
  | { kind: 'image'; buffer: Buffer };

/**
 * Fondo de la tarjeta de perfil a partir de lo que el usuario guardó
 * con /setfondo o /setcolor. `bgImage` es la foto guardada en
 * data/profile-bg/<jid>.jpg cuando background === 'imagen'.
 */
export function resolveProfileBackground(
  background: string | null,
  color: string | null,
  bgImage?: Buffer | null,
): CardBackground {
  if (bgImage && background === 'imagen') return { kind: 'image', buffer: bgImage };
  if (background) {
    const grad = PROFILE_GRADIENTS[background.toLowerCase()];
    if (grad) return { kind: 'gradient', from: grad[0], to: grad[1] };
    if (/^#[0-9a-f]{6}$/i.test(background)) return { kind: 'solid', color: background };
  }
  if (color && /^#[0-9a-f]{6}$/i.test(color)) {
    // El color elegido tiñe el fondo oscuro en vez de ser plano.
    return { kind: 'gradient', from: shade(color, -40), to: shade(color, 40) };
  }
  return { kind: 'default' };
}

/** Aclara (pct > 0) u oscurece (pct < 0) un hex #RRGGBB. */
function shade(hex: string, pct: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const f = (v: number): number => Math.max(0, Math.min(255, Math.round(v + (pct / 100) * 255)));
  const r = f((n >> 16) & 0xff);
  const g = f((n >> 8) & 0xff);
  const b = f(n & 0xff);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** Avatar circular (recorte con máscara). Devuelve PNG con transparencia. */
export async function circleAvatar(img: Buffer, size: number): Promise<Buffer> {
  const resized = await sharp(img).resize(size, size, { fit: 'cover' }).png().toBuffer();
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  return sharp(resized).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

/** Círculo con la inicial del nombre (fallback cuando no hay foto). */
export async function initialAvatar(letter: string, color: string, size: number): Promise<Buffer> {
  const ch = (letter || '?').trim().charAt(0).toUpperCase() || '?';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${color}"/>` +
    `<text x="${size / 2}" y="${size / 2 + size * 0.18}" text-anchor="middle" font-family="${FONT}" font-size="${Math.round(size * 0.45)}" font-weight="bold" fill="#ffffff">${esc(ch)}</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Foto de perfil de WhatsApp (preview) o null si no se puede ver/descargar. */
export async function fetchAvatar(sock: WASocket, jid: string): Promise<Buffer | null> {
  try {
    const url = await sock.profilePictureUrl(jid, 'preview');
    if (!url) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return null;
    return buf;
  } catch {
    return null;
  }
}

/**
 * Envía una imagen con pie. Nunca lanza: si no hay sendMessage (tests) o
 * el envío falla, responde solo el texto (mismo comportamiento que la
 * ruleta en src/media/roulette.ts). Devuelve true si salió la imagen.
 */
export async function replyImage(
  ctx: CommandContext,
  img: Buffer,
  caption: string,
  mentions?: string[],
): Promise<boolean> {
  try {
    if (typeof ctx.sock?.sendMessage === 'function') {
      await ctx.sock.sendMessage(
        ctx.chatId,
        { image: img, caption, ...(mentions ? { mentions } : {}) },
        { quoted: ctx.msg },
      );
      return true;
    }
  } catch {
    /* cae al texto */
  }
  await ctx.reply(caption);
  return false;
}

/** Envía una imagen suelta a un chat (eventos, sin ctx). Nunca lanza. */
export async function sendImage(
  sock: WASocket,
  chatId: string,
  img: Buffer,
  caption: string,
  mentions?: string[],
): Promise<boolean> {
  try {
    await sock.sendMessage(chatId, { image: img, caption, ...(mentions ? { mentions } : {}) });
    return true;
  } catch {
    return false;
  }
}

/* ---------------- 1. banner del /menu ---------------- */

/**
 * Banner de apertura del menú — póster/capa, no lista de texto.
 *
 * El diseño anterior era texto corrido + rejilla de chips sobre un fondo
 * plano y se veía como una captura de pantalla. Este es una portada:
 * marca gigante a la izquierda, número héroe (total de comandos) en un
 * medallón a la derecha y una sola línea de tagline. Las categorías van
 * en el texto del /menu (caption), nunca dibujadas en la imagen.
 */
export async function renderMenuBanner(totalCommands: number, _chips: string[]): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.menuBanner;
  const total = String(Math.max(0, Math.trunc(totalCommands)));
  // Fondo: foto real de neon (Dotonbori) com velo escuro; sem a foto, gradiente.
  const photo = await menuBackground(w, h);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    (photo
      ? `<rect width="${w}" height="${h}" fill="#14101f" fill-opacity="0.62"/>`
      : `${linearGradient('bg', VIOLET_DEEP, DARK_BG_2)}<rect width="${w}" height="${h}" fill="url(#bg)"/>`) +
    // Manchas de color (magenta arriba a la derecha, violeta abajo a la izquierda).
    `<circle cx="720" cy="-30" r="190" fill="${MAGENTA}" fill-opacity="0.35"/>` +
    `<circle cx="60" cy="360" r="150" fill="${VIOLET}" fill-opacity="0.45"/>` +
    `<circle cx="620" cy="300" r="70" fill="${LIME}" fill-opacity="0.12"/>` +
    // Marca de agua gigante.
    `<text x="14" y="322" font-family="${FONT}" font-size="150" font-weight="bold" fill="#ffffff" fill-opacity="0.05" letter-spacing="4">CHAKA</text>` +
    // Píldora superior.
    `<rect x="48" y="38" width="172" height="34" rx="17" fill="${LIME}"/>` +
    `<text x="134" y="61" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="bold" fill="#14101f">MENÚ PRINCIPAL</text>` +
    // Nombre: CHAKA en blanco, BOT en lima.
    `<text x="46" y="168" font-family="${FONT}" font-size="76" font-weight="bold" fill="${WHITE}" letter-spacing="2">CHAKA<tspan fill="${LIME}"> BOT</tspan></text>` +
    `<text x="48" y="214" font-family="${FONT}" font-size="25" fill="#d8d3ea">Juegos, economía, stickers y mucho más</text>` +
    `<text x="48" y="252" font-family="${FONT}" font-size="21" fill="${MUTED}">escribe /menu &lt;categoría&gt; para ver los comandos</text>` +
    // Medallón del total de comandos.
    `<circle cx="660" cy="150" r="96" fill="${MAGENTA}" fill-opacity="0.22"/>` +
    `<circle cx="660" cy="150" r="96" fill="none" stroke="${LIME}" stroke-width="4"/>` +
    `<circle cx="660" cy="150" r="80" fill="#14101f" fill-opacity="0.55"/>` +
    `<text x="660" y="168" text-anchor="middle" font-family="${FONT}" font-size="64" font-weight="bold" fill="${LIME}">${esc(total)}</text>` +
    `<text x="660" y="198" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="bold" fill="${WHITE}">COMANDOS</text>` +
    // Destellos.
    `<circle cx="540" cy="52" r="5" fill="${LIME}"/>` +
    `<circle cx="742" cy="262" r="6" fill="${MAGENTA}"/>` +
    `<circle cx="516" cy="286" r="4" fill="${WHITE}" fill-opacity="0.7"/>` +
    // Barra inferior tricolor.
    `<rect x="0" y="${h - 8}" width="${w}" height="8" fill="${VIOLET}"/>` +
    `<rect x="0" y="${h - 8}" width="${Math.round(w * 0.55)}" height="8" fill="${MAGENTA}"/>` +
    `<rect x="0" y="${h - 8}" width="${Math.round(w * 0.28)}" height="8" fill="${LIME}"/>` +
    `</svg>`;
  if (photo) {
    return sharp(photo).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
  }
  return svgToPng(svg);
}

/* ---------------- 2. tarjeta de perfil ---------------- */

export interface ProfileCardOpts {
  name: string;
  level: number;
  xp: number;
  xpForNextLevel: number;
  xpIntoLevel: number;
  credits: number;
  rank: number | null;
  warns: number;
  achievements: string[];
  bio?: string | null;
  color?: string | null;
  background?: string | null;
  avatar?: Buffer | null;
  bgImage?: Buffer | null;
}

/** Tarjeta de perfil: avatar, nivel, barra de XP, créditos, ranking, logros. */
export async function renderProfileCard(o: ProfileCardOpts): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.profileCard;
  const accent = o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : GOLD_BRIGHT;
  const bg = resolveProfileBackground(o.background ?? null, o.color ?? null, o.bgImage ?? null);
  const name = trunc(o.name, 22);
  const nameSize = fitFontSize(name, 540, 40, 26);
  // Fondos claros (atardecer, dulce, neón...): texto oscuro para que se lea.
  const lightBg =
    bg.kind === 'gradient'
      ? (luminance(bg.from) + luminance(bg.to)) / 2 > 0.45
      : bg.kind === 'solid'
        ? luminance(bg.color) > 0.45
        : false;
  const ink = lightBg ? '#1f2430' : WHITE;
  const mutedInk = lightBg ? '#4a4a55' : MUTED;
  const span = Math.max(1, o.xpForNextLevel - o.xp + o.xpIntoLevel);
  const frac = Math.max(0, Math.min(1, o.xpIntoLevel / span));
  const xpLabel = `XP ${fmtNum(o.xp)} / ${fmtNum(o.xpForNextLevel)} · faltan ${fmtNum(o.xpForNextLevel - o.xp)} para el nivel ${o.level + 1}`;

  // Capa de fondo (gradiente/sólido, foto del usuario o foto real de neon
  // por defecto, siempre con velo oscuro para leer el texto).
  let base: sharp.Sharp;
  let photoBg = false;
  if (bg.kind === 'image') {
    base = sharp(bg.buffer).resize(w, h, { fit: 'cover' });
  } else if (bg.kind === 'default') {
    const photo = await menuBackground(w, h);
    if (photo) {
      base = sharp(photo);
      photoBg = true;
    } else {
      const bgSvg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
        `${linearGradient('bg', DARK_BG_1, DARK_BG_2)}<rect width="${w}" height="${h}" fill="url(#bg)"/></svg>`;
      base = sharp(Buffer.from(bgSvg)).png();
    }
  } else {
    const [c1, c2] =
      bg.kind === 'gradient' ? [bg.from, bg.to] : bg.kind === 'solid' ? [bg.color, shade(bg.color, -50)] : [DARK_BG_1, DARK_BG_2];
    const bgSvg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `${linearGradient('bg', c1, c2)}<rect width="${w}" height="${h}" fill="url(#bg)"/></svg>`;
    base = sharp(Buffer.from(bgSvg)).png();
  }

  const overlay: string[] = [];
  if (bg.kind === 'image' || photoBg) {
    overlay.push(`<rect width="${w}" height="${h}" fill="#000000" fill-opacity="0.55"/>`);
  }
  overlay.push(`<rect x="0" y="0" width="${w}" height="10" fill="${accent}"/>`);
  // Avatar: círculo con anillo blanco.
  const AV = 150;
  const avX = 40;
  const avY = 40;
  overlay.push(`<circle cx="${avX + AV / 2}" cy="${avY + AV / 2}" r="${AV / 2 + 5}" fill="none" stroke="#ffffff" stroke-width="5"/>`);
  if (o.warns > 0) {
    overlay.push(`<text x="${w - 40}" y="52" text-anchor="end" font-family="${FONT}" font-size="20" fill="#ff8a80">advertencias: ${o.warns}</text>`);
  }
  // Nombre + insignia de nivel.
  overlay.push(`<text x="215" y="102" font-family="${FONT}" font-size="${nameSize}" font-weight="bold" fill="${ink}">${esc(name)}</text>`);
  const badgeW = 150;
  overlay.push(
    `<rect x="215" y="122" width="${badgeW}" height="38" rx="19" fill="${accent}"/>`,
    `<text x="${215 + badgeW / 2}" y="148" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="bold" fill="#14101f">NIVEL ${o.level}</text>`,
  );
  // Barra de XP.
  const barX = 40;
  const barY = 222;
  const barW = w - 80;
  overlay.push(
    `<rect x="${barX}" y="${barY}" width="${barW}" height="20" rx="10" fill="#ffffff" fill-opacity="0.18"/>`,
    `<rect x="${barX}" y="${barY}" width="${Math.round(barW * frac)}" height="20" rx="10" fill="${accent}"/>`,
    `<text x="${barX}" y="${barY + 46}" font-family="${FONT}" font-size="21" fill="${mutedInk}">${esc(xpLabel)}</text>`,
  );
  // Tres cajas: créditos / ranking / logros.
  const boxY = 296;
  const boxW = 224;
  const boxH = 92;
  const boxes: { label: string; value: string }[] = [
    { label: 'CRÉDITOS', value: fmtNum(o.credits) },
    { label: 'RANKING', value: o.rank && o.rank > 0 ? `#${o.rank}` : '—' },
    { label: 'LOGROS', value: String(o.achievements.length) },
  ];
  boxes.forEach((b, i) => {
    const bx = 40 + i * (boxW + 24);
    overlay.push(
      `<rect x="${bx}" y="${boxY}" width="${boxW}" height="${boxH}" rx="14" fill="#000000" fill-opacity="0.35"/>`,
      `<text x="${bx + boxW / 2}" y="${boxY + 30}" text-anchor="middle" font-family="${FONT}" font-size="18" fill="${MUTED}">${b.label}</text>`,
      `<text x="${bx + boxW / 2}" y="${boxY + 68}" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="bold" fill="${WHITE}">${esc(b.value)}</text>`,
    );
  });
  if (o.bio) {
    overlay.push(`<text x="40" y="428" font-family="${FONT}" font-size="21" font-style="italic" fill="${mutedInk}">${esc(trunc(o.bio, 62))}</text>`);
  }
  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${overlay.join('')}</svg>`;

  const composites: sharp.OverlayOptions[] = [{ input: Buffer.from(overlaySvg) }];
  const avatarBuf = o.avatar
    ? await circleAvatar(o.avatar, AV)
    : await initialAvatar(name, accent, AV);
  composites.push({ input: avatarBuf, left: avX, top: avY });
  return base.composite(composites).png().toBuffer();
}

/* ---------------- 3. tarjeta del banco ---------------- */

export interface BankCardOpts {
  name: string;
  wallet: number;
  vault: number;
  total: number;
}

/**
 * Tarjeta del banco — parece una tarjeta bancaria de verdad, no una tabla.
 * Cuerpo con gradiente violeta→magenta, chip dorado, marca y los tres
 * saldos como campos de la tarjeta; los círculos lima/magenta de la
 * esquina son el sello de la marca.
 */
export async function renderBankCard(o: BankCardOpts): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.bankCard;
  const parts: string[] = [
    linearGradient('bg', DARK_BG_2, '#1c1033'),
    `<rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    linearGradient('card', VIOLET, MAGENTA),
    // Cuerpo de la tarjeta.
    `<rect x="28" y="22" width="${w - 56}" height="${h - 44}" rx="24" fill="url(#card)"/>`,
    `<rect x="28" y="22" width="${w - 56}" height="${h - 44}" rx="24" fill="none" stroke="#ffffff" stroke-opacity="0.25" stroke-width="1.5"/>`,
    `<circle cx="700" cy="60" r="90" fill="#ffffff" fill-opacity="0.08"/>`,
    `<circle cx="90" cy="250" r="70" fill="#000000" fill-opacity="0.10"/>`,
    // Chip dorado.
    `<rect x="64" y="66" width="66" height="50" rx="10" fill="${GOLD_BRIGHT}" stroke="#b8860b" stroke-width="2"/>`,
    `<line x1="64" y1="91" x2="130" y2="91" stroke="#b8860b" stroke-width="2"/>`,
    `<line x1="97" y1="66" x2="97" y2="116" stroke="#b8860b" stroke-width="2"/>`,
    `<text x="152" y="100" font-family="${FONT}" font-size="30" font-weight="bold" fill="${WHITE}" letter-spacing="3">BANCO CHAKA</text>`,
    `<text x="${w - 64}" y="100" text-anchor="end" font-family="${FONT}" font-size="20" fill="#f3e8ff">${esc(trunc(o.name, 22))}</text>`,
    // Total: número héroe de la tarjeta.
    `<text x="64" y="168" font-family="${FONT}" font-size="19" font-weight="bold" fill="#f3e8ff" letter-spacing="2">TOTAL</text>`,
    `<text x="64" y="222" font-family="${FONT}" font-size="54" font-weight="bold" fill="${WHITE}">${esc(fmtNum(o.total))}</text>`,
    `<text x="64" y="250" font-family="${FONT}" font-size="18" fill="#f3e8ff">créditos</text>`,
    // Cartera y bóveda, a la derecha.
    `<text x="470" y="168" font-family="${FONT}" font-size="19" font-weight="bold" fill="#f3e8ff" letter-spacing="2">CARTERA</text>`,
    `<text x="470" y="206" font-family="${FONT}" font-size="34" font-weight="bold" fill="${WHITE}">${esc(fmtNum(o.wallet))}</text>`,
    `<text x="470" y="232" font-family="${FONT}" font-size="17" fill="#f3e8ff">para gastar</text>`,
    `<text x="620" y="168" font-family="${FONT}" font-size="19" font-weight="bold" fill="#f3e8ff" letter-spacing="2">BÓVEDA</text>`,
    `<text x="620" y="206" font-family="${FONT}" font-size="34" font-weight="bold" fill="${WHITE}">${esc(fmtNum(o.vault))}</text>`,
    `<text x="620" y="232" font-family="${FONT}" font-size="17" fill="#f3e8ff">a salvo</text>`,
    // Sello de marca: dos círculos solapados.
    `<circle cx="712" cy="254" r="22" fill="${LIME}" fill-opacity="0.9"/>`,
    `<circle cx="736" cy="254" r="22" fill="${WHITE}" fill-opacity="0.55"/>`,
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}

/* ---------------- 4. tarjeta de resultado (juegos / economía) ---------------- */

export type ResultOutcome = 'win' | 'lose' | 'draw' | 'info';

export interface ResultCardOpts {
  title: string;
  subtitle?: string;
  amount: number;
  balance: number;
  outcome?: ResultOutcome;
}

/**
 * Tarjeta de resultado — póster centrado con el color del resultado como
 * luz ambiental. Antes era texto alineado a la izquierda con una barra
 * lateral de color: parecía una notificación capturada.
 */
export async function renderResultCard(o: ResultCardOpts): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.resultCard;
  const outcome = o.outcome ?? 'info';
  const color =
    outcome === 'win' ? '#43a047' : outcome === 'lose' ? '#e53935' : outcome === 'draw' ? '#78909c' : GOLD;
  const amountText =
    outcome === 'draw'
      ? 'Empate · sin cambios'
      : `${o.amount >= 0 ? '+' : '−'}${fmtNum(Math.abs(o.amount))} créditos`;
  const parts: string[] = [
    linearGradient('bg', DARK_BG_1, DARK_BG_2),
    `<rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    // Luz ambiental del resultado + anillo decorativo.
    `<circle cx="${w / 2}" cy="150" r="210" fill="${color}" fill-opacity="0.16"/>`,
    `<circle cx="${w / 2}" cy="150" r="132" fill="none" stroke="${color}" stroke-opacity="0.55" stroke-width="3"/>`,
    `<circle cx="80" cy="40" r="5" fill="${color}"/>`,
    `<circle cx="${w - 80}" cy="260" r="5" fill="${color}"/>`,
    `<text x="${w / 2}" y="86" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="bold" fill="${WHITE}" letter-spacing="1">${esc(trunc(o.title, 26))}</text>`,
  ];
  if (o.subtitle) {
    parts.push(`<text x="${w / 2}" y="122" text-anchor="middle" font-family="${FONT}" font-size="22" fill="${MUTED}">${esc(trunc(o.subtitle, 46))}</text>`);
  }
  parts.push(
    `<text x="${w / 2}" y="196" text-anchor="middle" font-family="${FONT}" font-size="56" font-weight="bold" fill="${color}">${esc(amountText)}</text>`,
    `<text x="${w / 2}" y="240" text-anchor="middle" font-family="${FONT}" font-size="22" fill="${MUTED}">Saldo: ${fmtNum(o.balance)} créditos</text>`,
    `<rect x="0" y="${h - 8}" width="${w}" height="8" fill="${color}"/>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}

/* ---------------- 5. tragamonedas ---------------- */

export type SlotResult = 'jackpot' | 'refund' | 'lose';

/**
 * Símbolos dibujados a mano: los glifos emoji en SVG/sharp salen
 * monocromo y a 100px el 💎 se rompe en triángulos. Cada símbolo es
 * una función que devuelve formas SVG centradas en (cx, cy).
 */
function slotShape(symbol: string, cx: number, cy: number): string {
  const f = (n: number): string => n.toFixed(1);
  switch (symbol) {
    case '🍒': {
      // Dos cerezas rojas con tallos verdes.
      return (
        `<line x1="${f(cx - 26)}" y1="${f(cy + 4)}" x2="${f(cx + 8)}" y2="${f(cy - 44)}" stroke="#2e7d32" stroke-width="5" stroke-linecap="round"/>` +
        `<line x1="${f(cx + 28)}" y1="${f(cy + 8)}" x2="${f(cx + 8)}" y2="${f(cy - 44)}" stroke="#2e7d32" stroke-width="5" stroke-linecap="round"/>` +
        `<ellipse cx="${f(cx + 22)}" cy="${f(cy - 44)}" rx="16" ry="8" fill="#43a047" transform="rotate(-25 ${f(cx + 22)} ${f(cy - 44)})"/>` +
        `<circle cx="${f(cx - 26)}" cy="${f(cy + 22)}" r="26" fill="#e53935"/>` +
        `<circle cx="${f(cx + 28)}" cy="${f(cy + 26)}" r="26" fill="#e53935"/>` +
        `<circle cx="${f(cx - 34)}" cy="${f(cy + 14)}" r="7" fill="#ffffff" fill-opacity="0.5"/>` +
        `<circle cx="${f(cx + 20)}" cy="${f(cy + 18)}" r="7" fill="#ffffff" fill-opacity="0.5"/>`
      );
    }
    case '🍋': {
      // Limón amarillo, inclinado.
      return (
        `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="52" ry="34" fill="#fdd835" stroke="#f9a825" stroke-width="3" transform="rotate(-20 ${f(cx)} ${f(cy)})"/>` +
        `<circle cx="${f(cx - 50)}" cy="${f(cy + 18)}" r="8" fill="#f9a825"/>` +
        `<circle cx="${f(cx + 50)}" cy="${f(cy - 18)}" r="8" fill="#f9a825"/>`
      );
    }
    case '🍇': {
      // Racimo de uvas moradas.
      const spots: [number, number][] = [
        [-22, -28], [22, -28], [-34, 2], [0, 2], [34, 2], [-22, 30], [22, 30],
      ];
      return (
        `<line x1="${f(cx)}" y1="${f(cy - 52)}" x2="${f(cx)}" y2="${f(cy - 28)}" stroke="#2e7d32" stroke-width="5" stroke-linecap="round"/>` +
        `<ellipse cx="${f(cx + 18)}" cy="${f(cy - 50)}" rx="15" ry="7" fill="#43a047" transform="rotate(-25 ${f(cx + 18)} ${f(cy - 50)})"/>` +
        spots.map(([dx, dy]) => `<circle cx="${f(cx + dx)}" cy="${f(cy + dy)}" r="19" fill="#8e24aa"/>`).join('')
      );
    }
    case '🔔': {
      // Campana dorada.
      return (
        `<path d="M ${f(cx - 42)} ${f(cy + 28)} L ${f(cx - 42)} ${f(cy - 6)} Q ${f(cx - 42)} ${f(cy - 46)} ${f(cx)} ${f(cy - 46)} Q ${f(cx + 42)} ${f(cy - 46)} ${f(cx + 42)} ${f(cy - 6)} L ${f(cx + 42)} ${f(cy + 28)} Z" fill="#ffb300"/>` +
        `<rect x="${f(cx - 48)}" y="${f(cy + 28)}" width="96" height="12" rx="6" fill="#f57f17"/>` +
        `<circle cx="${f(cx)}" cy="${f(cy + 52)}" r="10" fill="#f57f17"/>`
      );
    }
    case '⭐': {
      // Estrella de 5 puntas.
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 50 : 21;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push(`${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}`);
      }
      return `<polygon points="${pts.join(' ')}" fill="#ffd700" stroke="#f59e0b" stroke-width="3" stroke-linejoin="round"/>`;
    }
    case '💎': {
      // Diamante azul tallado.
      return (
        `<polygon points="${f(cx)},${f(cy - 48)} ${f(cx + 44)},${f(cy - 6)} ${f(cx)},${f(cy + 50)} ${f(cx - 44)},${f(cy - 6)}" fill="#29b6f6" stroke="#0288d1" stroke-width="3" stroke-linejoin="round"/>` +
        `<line x1="${f(cx - 44)}" y1="${f(cy - 6)}" x2="${f(cx + 44)}" y2="${f(cy - 6)}" stroke="#0288d1" stroke-width="2"/>` +
        `<line x1="${f(cx)}" y1="${f(cy - 48)}" x2="${f(cx)}" y2="${f(cy + 50)}" stroke="#ffffff" stroke-width="2" stroke-opacity="0.6"/>`
      );
    }
    case '🍀':
    default: {
      // Trébol de 4 hojas.
      const leaves: [number, number][] = [[-24, -24], [24, -24], [-24, 24], [24, 24]];
      return (
        `<line x1="${f(cx + 10)}" y1="${f(cy + 30)}" x2="${f(cx + 26)}" y2="${f(cy + 52)}" stroke="#2e7d32" stroke-width="5" stroke-linecap="round"/>` +
        leaves.map(([dx, dy]) => `<circle cx="${f(cx + dx)}" cy="${f(cy + dy)}" r="25" fill="#43a047"/>`).join('')
      );
    }
  }
}

/** Máquina tragamonedas con los 3 símbolos y el resultado. */
export async function renderSlots(
  symbols: readonly string[],
  result: SlotResult,
  bet: number,
  payout: number,
  balance: number,
): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.slots;
  const parts: string[] = [
    `<rect width="${w}" height="${h}" fill="#0b3d2e"/>`,
    `<rect x="10" y="10" width="${w - 20}" height="${h - 20}" rx="18" fill="none" stroke="${GOLD}" stroke-width="4"/>`,
    `<text x="${w / 2}" y="66" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="bold" fill="${GOLD_BRIGHT}">TRAGAMONEDAS</text>`,
  ];
  symbols.slice(0, 3).forEach((s, i) => {
    const x = 60 + i * 200;
    parts.push(
      `<rect x="${x}" y="92" width="160" height="180" rx="16" fill="#ffffff"/>`,
      slotShape(s, x + 80, 182),
    );
  });
  const line =
    result === 'jackpot'
      ? { text: `¡JACKPOT! +${fmtNum(payout)} créditos`, color: GOLD_BRIGHT }
      : result === 'refund'
        ? { text: `Dos iguales · recuperas ${fmtNum(bet)} créditos`, color: WHITE }
        : { text: `Nada · perdiste ${fmtNum(bet)} créditos`, color: MUTED };
  parts.push(
    `<text x="${w / 2}" y="330" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="bold" fill="${line.color}">${esc(line.text)}</text>`,
    `<text x="${w / 2}" y="372" text-anchor="middle" font-family="${FONT}" font-size="23" fill="${MUTED}">Saldo: ${fmtNum(balance)} créditos</text>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}

/* ---------------- 6. mesa de blackjack ---------------- */

function blackjackCardSvg(card: number | null, x: number, y: number): string {
  const CW = 92;
  const CH = 130;
  if (card === null) {
    // Carta tapada.
    return (
      `<rect x="${x}" y="${y}" width="${CW}" height="${CH}" rx="10" fill="#1b1b2f" stroke="${GOLD}" stroke-width="3"/>` +
      `<text x="${x + CW / 2}" y="${y + 84}" text-anchor="middle" font-family="${FONT}" font-size="56" font-weight="bold" fill="${GOLD}">?</text>`
    );
  }
  const label = (() => {
    const v = cardValue(card);
    return v === 1 ? 'A' : v === 11 ? 'J' : v === 12 ? 'Q' : v === 13 ? 'K' : String(v);
  })();
  const suit = cardSuit(card);
  const red = suit === '♥' || suit === '♦';
  const ink = red ? '#d32f2f' : '#212121';
  return (
    `<rect x="${x}" y="${y}" width="${CW}" height="${CH}" rx="10" fill="#ffffff" stroke="#bdbdbd" stroke-width="2"/>` +
    `<text x="${x + 12}" y="${y + 36}" font-family="${FONT}" font-size="30" font-weight="bold" fill="${ink}">${label}</text>` +
    `<text x="${x + CW / 2}" y="${y + 96}" text-anchor="middle" font-family="${FONT}" font-size="54" fill="${ink}">${suit}</text>` +
    `<text x="${x + CW - 12}" y="${y + CH - 12}" text-anchor="end" font-family="${FONT}" font-size="22" font-weight="bold" fill="${ink}">${label}</text>`
  );
}

/** Mesa de blackjack: mano del jugador y del crupier (con carta tapada). */
export async function renderBlackjack(o: { player: number[]; dealer: number[]; hideHole: boolean }): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.blackjack;
  const pv = blackjackValue(o.player);
  const dv = o.hideHole ? null : blackjackValue(o.dealer);
  const parts: string[] = [
    linearGradient('bg', '#0d3b2e', '#082a20'),
    `<rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    `<rect x="10" y="10" width="${w - 20}" height="${h - 20}" rx="18" fill="none" stroke="${GOLD}" stroke-width="3" stroke-opacity="0.6"/>`,
    `<text x="${w / 2}" y="54" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="bold" fill="${GOLD_BRIGHT}">BLACKJACK</text>`,
    `<text x="40" y="112" font-family="${FONT}" font-size="26" font-weight="bold" fill="${WHITE}">CHAKA${dv === null ? ' (?)' : ` (${dv})`}</text>`,
  ];
  o.dealer.forEach((c, i) => {
    parts.push(blackjackCardSvg(o.hideHole && i === 1 ? null : c, 40 + i * 104, 126));
  });
  parts.push(`<text x="40" y="306" font-family="${FONT}" font-size="26" font-weight="bold" fill="${WHITE}">TÚ (${pv})</text>`);
  o.player.forEach((c, i) => {
    parts.push(blackjackCardSvg(c, 40 + i * 104, 320));
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}

/* ---------------- 7. ahorcado ---------------- */

/** Dibujo del ahorcado: horca + figura según errores + palabra. */
export async function renderHangman(state: HangmanState): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.hangman;
  const wrong = Math.max(0, Math.min(HANGMAN_MAX_WRONG, state.wrong));
  const parts: string[] = [
    linearGradient('bg', DARK_BG_1, DARK_BG_2),
    `<rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    `<text x="${w / 2}" y="52" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="bold" fill="${WHITE}">AHORCADO</text>`,
    `<text x="${w / 2}" y="88" text-anchor="middle" font-family="${FONT}" font-size="22" fill="${MUTED}">Errores: ${wrong}/${HANGMAN_MAX_WRONG}</text>`,
    // Horca.
    `<line x1="70" y1="430" x2="310" y2="430" stroke="${GOLD}" stroke-width="8" stroke-linecap="round"/>`,
    `<line x1="100" y1="430" x2="100" y2="130" stroke="${GOLD}" stroke-width="8" stroke-linecap="round"/>`,
    `<line x1="100" y1="130" x2="290" y2="130" stroke="${GOLD}" stroke-width="8" stroke-linecap="round"/>`,
    `<line x1="290" y1="130" x2="290" y2="175" stroke="${GOLD}" stroke-width="5" stroke-linecap="round"/>`,
  ];
  const fig = (s: string): void => {
    parts.push(s);
  };
  if (wrong >= 1) fig(`<circle cx="290" cy="205" r="28" fill="none" stroke="${WHITE}" stroke-width="6"/>`);
  if (wrong >= 2) fig(`<line x1="290" y1="233" x2="290" y2="330" stroke="${WHITE}" stroke-width="6" stroke-linecap="round"/>`);
  if (wrong >= 3) fig(`<line x1="290" y1="260" x2="245" y2="300" stroke="${WHITE}" stroke-width="6" stroke-linecap="round"/>`);
  if (wrong >= 4) fig(`<line x1="290" y1="260" x2="335" y2="300" stroke="${WHITE}" stroke-width="6" stroke-linecap="round"/>`);
  if (wrong >= 5) fig(`<line x1="290" y1="330" x2="250" y2="385" stroke="${WHITE}" stroke-width="6" stroke-linecap="round"/>`);
  if (wrong >= 6) fig(`<line x1="290" y1="330" x2="330" y2="385" stroke="${WHITE}" stroke-width="6" stroke-linecap="round"/>`);
  // Palabra con huecos.
  const display = state.word
    .split('')
    .map((ch) => (state.guessed.includes(ch) ? ch.toUpperCase() : '_'))
    .join(' ');
  parts.push(
    `<text x="${w / 2}" y="492" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="bold" letter-spacing="6" fill="${WHITE}">${esc(display)}</text>`,
  );
  if (state.guessed.length > 0) {
    parts.push(
      `<text x="${w / 2}" y="534" text-anchor="middle" font-family="${FONT}" font-size="20" fill="${MUTED}">letras: ${esc(state.guessed.join(', '))}</text>`,
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}

/* ---------------- 8. bienvenida / despedida ---------------- */

export interface WelcomeOpts {
  name: string;
  groupName: string;
  memberCount: number;
  kind: 'welcome' | 'goodbye';
  avatar?: Buffer | null;
}

/** Banner de bienvenida/despedida: avatar, nombre, grupo y nº de miembro. */
export async function renderWelcome(o: WelcomeOpts): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.welcome;
  const isWelcome = o.kind === 'welcome';
  const [c1, c2] = isWelcome ? ['#14532d', '#052e16'] : ['#7f1d1d', '#2d0a0a'];
  const title = isWelcome ? '¡BIENVENIDO!' : 'ADIÓS';
  const name = trunc(o.name.replace(/^@/, ''), 22);
  const group = trunc(o.groupName, 34);

  // Fondo: foto real de neon com velo escuro; sem a foto, gradiente.
  const welcomePhoto = await menuBackground(w, h);
  const overlay: string[] = [
    ...(welcomePhoto
      ? [`<rect width="${w}" height="${h}" fill="#000000" fill-opacity="0.45"/>`]
      : [linearGradient('bg', c1, c2), `<rect width="${w}" height="${h}" fill="url(#bg)"/>`]),
    `<circle cx="880" cy="40" r="120" fill="#ffffff" fill-opacity="0.05"/>`,
    `<circle cx="60" cy="330" r="90" fill="#ffffff" fill-opacity="0.05"/>`,
    `<circle cx="150" cy="180" r="100" fill="none" stroke="#ffffff" stroke-width="6"/>`,
    `<text x="290" y="140" font-family="${FONT}" font-size="54" font-weight="bold" fill="${GOLD_BRIGHT}">${title}</text>`,
    `<text x="290" y="198" font-family="${FONT}" font-size="42" font-weight="bold" fill="${WHITE}">${esc(name)}</text>`,
    `<text x="290" y="244" font-family="${FONT}" font-size="26" fill="${MUTED}">${esc(group)}</text>`,
  ];
  // Miembro nº como píldora (antes era solo una línea de texto).
  const badgeText = isWelcome ? `Miembro #${o.memberCount}` : 'se fue del grupo';
  const badgeW = Math.round(badgeText.length * 13.5) + 36;
  overlay.push(
    `<rect x="290" y="258" width="${badgeW}" height="40" rx="20" fill="${isWelcome ? LIME : '#f87171'}"/>`,
    `<text x="${290 + badgeW / 2}" y="285" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="bold" fill="#14101f">${esc(badgeText)}</text>`,
    `<text x="${w - 32}" y="${h - 22}" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="bold" fill="#ffffff" fill-opacity="0.45" letter-spacing="2">CHAKA BOT</text>`,
  );
  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${overlay.join('')}</svg>`;
  const AV = 190;
  const avatarBuf = o.avatar
    ? await circleAvatar(o.avatar, AV)
    : await initialAvatar(name, isWelcome ? '#16a34a' : '#b91c1c', AV);
  // sharp: un solo .composite() — una segunda llamada reemplaza la primera,
  // por eso overlay y avatar van juntos en el mismo array.
  if (welcomePhoto) {
    return sharp(welcomePhoto)
      .composite([
        { input: Buffer.from(overlaySvg) },
        { input: avatarBuf, left: 55, top: 85 },
      ])
      .png()
      .toBuffer();
  }
  return sharp(Buffer.from(overlaySvg)).png().composite([{ input: avatarBuf, left: 55, top: 85 }]).png().toBuffer();
}

/* ---------------- 9. duelo (barras de HP) ---------------- */

export interface DuelOpts {
  names: [string, string];
  hp: [number, number];
  pot: number;
  turnName?: string;
}

/** Tarjeta del duelo: dos barras de HP y el bote. */
export async function renderDuel(o: DuelOpts): Promise<Buffer> {
  const { w, h } = VISUAL_SIZES.duel;
  const parts: string[] = [
    linearGradient('bg', DARK_BG_1, DARK_BG_2),
    `<rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    `<text x="${w / 2}" y="56" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="bold" fill="${GOLD_BRIGHT}">DUELO</text>`,
    `<text x="${w / 2}" y="94" text-anchor="middle" font-family="${FONT}" font-size="23" fill="${MUTED}">Bote: ${fmtNum(o.pot)} créditos</text>`,
  ];
  const rows: { y: number }[] = [{ y: 140 }, { y: 238 }];
  rows.forEach((row, i) => {
    const hp = Math.max(0, Math.min(100, o.hp[i]));
    const fill = hp > 50 ? '#43a047' : hp > 25 ? '#fb8c00' : '#e53935';
    const name = trunc(o.names[i].replace(/^@/, ''), 22);
    parts.push(
      `<text x="40" y="${row.y}" font-family="${FONT}" font-size="26" font-weight="bold" fill="${WHITE}">${esc(name)}</text>`,
      `<text x="${w - 40}" y="${row.y}" text-anchor="end" font-family="${FONT}" font-size="26" font-weight="bold" fill="${WHITE}">${hp} / 100 HP</text>`,
      `<rect x="40" y="${row.y + 14}" width="${w - 80}" height="28" rx="14" fill="#ffffff" fill-opacity="0.15"/>`,
      `<rect x="40" y="${row.y + 14}" width="${Math.round(((w - 80) * hp) / 100)}" height="28" rx="14" fill="${fill}"/>`,
    );
  });
  if (o.turnName) {
    parts.push(
      `<text x="${w / 2}" y="348" text-anchor="middle" font-family="${FONT}" font-size="22" fill="${MUTED}">Le toca a ${esc(trunc(o.turnName.replace(/^@/, ''), 24))}</text>`,
    );
  }
  // Medallón VS entre las dos barras de HP.
  parts.push(
    `<circle cx="${w / 2}" cy="206" r="30" fill="${MAGENTA}" stroke="${WHITE}" stroke-width="3"/>`,
    `<text x="${w / 2}" y="215" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="bold" fill="${WHITE}">VS</text>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`;
  return svgToPng(svg);
}
