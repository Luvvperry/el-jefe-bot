/**
 * Cartas estilo FMA: arte a sangre, marco de rareza, leyenda del /rw con
 * los símbolos del bot viejo (❀ Nombre, ✰ Valor, ♡ Estado, ❖ Fuente,
 * ✦ ID) y descarga de arte con Referer (Fandom bloquea sin él).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { CHARACTERS, RARITY_META, type Rarity } from '../src/data/characters';
import {
  renderCard,
  renderUserCard,
  renderCollectionGrid,
  getArtReferer,
  CARD_WIDTH,
  CARD_HEIGHT,
  MINI_CARD_WIDTH,
  MINI_CARD_HEIGHT,
} from '../src/cards/render';
import { fmaRollCaption } from '../src/commands/cartas';
import { openDatabase } from '../src/database';
import { addUserCard, getUserCard } from '../src/database/cards';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const BY_RARITY: Record<Rarity, string> = {
  comun: 'Meowth',
  rara: 'Sakura Haruno',
  epica: 'Kakashi Hatake',
  legendaria: 'Pikachu',
  mitica: 'Itachi Uchiha',
};

/** Color RGB esperado del marco de cada rareza. */
const FRAME_RGB: Record<Rarity, [number, number, number]> = {
  comun: [156, 163, 175],
  rara: [59, 130, 246],
  epica: [168, 85, 247],
  legendaria: [245, 158, 11],
  mitica: [239, 68, 68],
};

/** Imagen de prueba (300x400, roja con una franja azul) como arte local. */
async function testArt(): Promise<Buffer> {
  return sharp({
    create: { width: 300, height: 400, channels: 3, background: { r: 200, g: 30, b: 30 } },
  })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect x="0" y="150" width="300" height="100" fill="#2040c0"/></svg>') }])
    .png()
    .toBuffer();
}

type Pixels = { data: Buffer; info: { width: number; channels: number } };

async function pixelsOf(png: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return { data, info };
}

function px(p: Pixels, x: number, y: number): [number, number, number] {
  const i = (y * p.info.width + x) * p.info.channels;
  return [p.data[i], p.data[i + 1], p.data[i + 2]];
}

function closeTo(actual: [number, number, number], expected: [number, number, number], tol = 15): boolean {
  return actual.every((v, i) => Math.abs(v - expected[i]) <= tol);
}

test('cartas-fma: dimensiones de la carta y de la mini carta', () => {
  assert.equal(CARD_WIDTH, 480);
  assert.equal(CARD_HEIGHT, 640);
  assert.equal(MINI_CARD_WIDTH, 240);
  assert.equal(MINI_CARD_HEIGHT, 320);
});

test('cartas-fma: todas las rarezas renderizan 480x640 con su marco', async () => {
  const art = await testArt();
  for (const rarity of Object.keys(BY_RARITY) as Rarity[]) {
    const ch = CHARACTERS.find((c) => c.name === BY_RARITY[rarity])!;
    assert.equal(ch.rarity, rarity, `${ch.name} debe ser ${rarity}`);
    const png = await renderCard(ch, { art });
    assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC, `${rarity}: debe ser PNG`);
    const meta = await sharp(png).metadata();
    assert.deepEqual({ width: meta.width, height: meta.height }, { width: 480, height: 640 }, `${rarity}: dimensiones`);
    const p = await pixelsOf(png);
    // Marco exterior grueso del color de la rareza (x=2 está dentro del trazo).
    const frame = px(p, 2, 320);
    assert.ok(closeTo(frame, FRAME_RGB[rarity]), `${rarity}: marco debe ser ${FRAME_RGB[rarity]}, salió ${frame}`);
    // El arte va a sangre: rojo del arte cerca de arriba y de abajo.
    const top = px(p, 240, 180);
    assert.ok(top[0] > 150 && top[1] < 90 && top[2] < 90, `${rarity}: arte arriba ${top}`);
    const bottom = px(p, 240, 440);
    assert.ok(bottom[0] > 150 && bottom[1] < 90 && bottom[2] < 90, `${rarity}: arte abajo ${bottom}`);
    // La sombra inferior oscurece el arte (para leer estrellas/valor).
    const shaded = px(p, 240, 600);
    assert.ok(!(shaded[0] > 150 && shaded[1] < 90 && shaded[2] < 90), `${rarity}: sombra inferior ${shaded}`);
    // Las estrellas de la rareza coinciden con el meta.
    assert.equal(RARITY_META[rarity].stars, { comun: 1, rara: 2, epica: 3, legendaria: 4, mitica: 5 }[rarity]);
  }
});

test('cartas-fma: fallback sin arte para todas las rarezas (gradiente + inicial)', async () => {
  for (const rarity of Object.keys(BY_RARITY) as Rarity[]) {
    const ch = CHARACTERS.find((c) => c.name === BY_RARITY[rarity])!;
    const png = await renderCard(ch, { art: null });
    assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC, `${rarity}: fallback debe ser PNG`);
    const meta = await sharp(png).metadata();
    assert.deepEqual({ width: meta.width, height: meta.height }, { width: 480, height: 640 });
    const p = await pixelsOf(png);
    const frame = px(p, 2, 320);
    assert.ok(closeTo(frame, FRAME_RGB[rarity]), `${rarity}: marco del fallback ${frame}`);
    const withArt = await renderCard(ch, { art: await testArt() });
    assert.notDeepEqual(png, withArt, `${rarity}: con arte y sin arte deben diferir`);
  }
});

test('cartas-fma: cuadrícula de colección con las 5 rarezas', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-cartas-fma-'));
  const db = openDatabase(dir);
  try {
    const art = await testArt();
    const rows = [];
    for (const rarity of Object.keys(BY_RARITY) as Rarity[]) {
      const ch = CHARACTERS.find((c) => c.name === BY_RARITY[rarity])!;
      const id = addUserCard(db, '5210000000101@s.whatsapp.net', '111111@g.us', ch.id);
      rows.push(getUserCard(db, id)!);
    }
    const artByName = new Map(rows.map((r) => [r.name, art as Buffer | null]));
    const grid = await renderCollectionGrid(rows, { artByName });
    assert.ok(grid);
    assert.deepEqual([...grid!.subarray(0, 8)], PNG_MAGIC);
    const meta = await sharp(grid!).metadata();
    // 3 columnas x 2 filas (5 cartas: 3+2): 3*240 + 4*10 = 760 x 2*320 + 3*10 = 670.
    assert.deepEqual({ width: meta.width, height: meta.height }, { width: 760, height: 670 });
    // La mini carta de Goku con dueño renderiza igual (480x640).
    const userPng = await renderUserCard(rows[0], 'Compa Test', { art });
    assert.deepEqual(await sharp(userPng).metadata().then((m) => ({ width: m.width, height: m.height })), { width: 480, height: 640 });
  } finally {
    db.close();
  }
});

test('cartas-fma: leyenda del /rw estilo FMA (❀ Nombre, ✰ Valor, ♡ Estado, ❖ Fuente, ✦ ID)', () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const caption = fmaRollCaption(goku);
  assert.match(caption, /❀ Nombre » \*Goku\*/);
  assert.match(caption, /Rareza » \*Mítica\* · ★★★★★/);
  assert.match(caption, /✰ Valor » \*[\d.]+?\* créditos/);
  assert.match(caption, /♡ Estado » Libre/);
  assert.match(caption, /❖ Fuente » \*Dragon Ball\*/);
  assert.match(caption, /✦ ID: \*ch\d+\*/);
  // Orden exacto del FMA: Nombre, Valor, Estado, Fuente, ID — la Rareza
  // (nuestro sistema) va al final para no romper el orden del FMA.
  const idx = (s: string): number => caption.indexOf(s);
  assert.ok(idx('❀ Nombre') < idx('✰ Valor'), 'Nombre antes que Valor');
  assert.ok(idx('✰ Valor') < idx('♡ Estado'), 'Valor antes que Estado');
  assert.ok(idx('♡ Estado') < idx('❖ Fuente'), 'Estado antes que Fuente');
  assert.ok(idx('❖ Fuente') < idx('✦ ID:'), 'Fuente antes que ID');
  assert.ok(idx('✦ ID:') < idx('Rareza'), 'Rareza al final, después del ID');
  // Español neutro: sin "wey", "órale" ni "chido".
  assert.ok(!/wey|órale|chido/i.test(caption), 'la leyenda debe ser español neutro');
  // Una común lleva 1 estrella y su valor base.
  const meowth = CHARACTERS.find((c) => c.name === 'Meowth')!;
  const captionComun = fmaRollCaption(meowth);
  assert.match(captionComun, /Rareza » \*Común\* · ★☆☆☆☆/);
  assert.match(captionComun, /✰ Valor » \*120\* créditos/);
});

test('cartas-fma: Referer de Fandom para descargar el arte (sin él, 403)', () => {
  assert.equal(getArtReferer('Pikachu'), 'https://pokemon.fandom.com/');
  assert.equal(getArtReferer('Goku'), 'https://dragonball.fandom.com/');
  assert.equal(getArtReferer('Naruto Uzumaki'), 'https://naruto.fandom.com/');
  assert.equal(getArtReferer('Personaje Inventado'), undefined);
});
