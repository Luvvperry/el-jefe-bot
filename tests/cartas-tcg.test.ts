/**
 * Cartas TCG (2026-12-24): la carta es una carta rara coleccionable de
 * verdad — arte a color a sangre, marco de rareza y franja de atributos
 * ATK / DEF / PODER con números visibles, como una carta Pokémon rara.
 * Los atributos son deterministas por personaje (hash de id+nombre) y
 * crecen con la rareza: una legendaria siempre pega más que una común.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { CHARACTERS, RARITY_META } from '../src/data/characters';
import { renderCard, renderUserCard, renderCollectionGrid, cardStats } from '../src/cards/render';
import { openDatabase } from '../src/database';
import { addUserCard, getUserCard, findCharacter } from '../src/database/cards';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Imagen de prueba (300x400, roja con una franja azul) como arte local. */
async function testArt(): Promise<Buffer> {
  return sharp({
    create: { width: 300, height: 400, channels: 3, background: { r: 200, g: 30, b: 30 } },
  })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect x="0" y="150" width="300" height="100" fill="#2040c0"/></svg>') }])
    .png()
    .toBuffer();
}

async function pixels(buf: Buffer) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number): [number, number, number] => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { px, info };
}

test('cartas-tcg: ATK/DEF/PODER son deterministas y crecen con la rareza', () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const naruto = CHARACTERS.find((c) => c.name === 'Naruto Uzumaki')!;
  const comun = CHARACTERS.find((c) => c.rarity === 'comun')!;
  // Determinista: mismo personaje, mismos números.
  assert.deepEqual(cardStats(goku), cardStats(goku));
  assert.deepEqual(cardStats(naruto), cardStats(naruto));
  // PODER es el total: ATK + DEF.
  for (const ch of [goku, naruto, comun]) {
    const s = cardStats(ch);
    assert.equal(s.poder, s.atk + s.def, `${ch.name}: PODER debe ser ATK + DEF`);
    assert.ok(s.atk > 0 && s.def > 0, `${ch.name}: atributos positivos`);
  }
  // Rangos por rareza (mítica > legendaria > común).
  const mitica = cardStats(goku); // Goku es mítica
  const legendaria = cardStats(naruto); // Naruto es legendaria
  const comunStats = cardStats(comun);
  assert.ok(mitica.atk >= 1350 && mitica.atk <= 2000, `ATK mítico en rango, ${mitica.atk}`);
  assert.ok(legendaria.atk >= 880 && legendaria.atk <= 1420, `ATK legendario en rango, ${legendaria.atk}`);
  assert.ok(comunStats.atk >= 90 && comunStats.atk <= 320, `ATK común en rango, ${comunStats.atk}`);
  assert.ok(legendaria.poder > comunStats.poder, 'una legendaria tiene más PODER que una común');
  assert.ok(mitica.poder > legendaria.poder, 'una mítica tiene más PODER que una legendaria');
  // Todos los personajes del catálogo tienen atributos en rango.
  for (const ch of CHARACTERS) {
    const s = cardStats(ch);
    assert.ok(s.atk > 0 && s.def > 0 && s.poder === s.atk + s.def, `${ch.name}: atributos coherentes`);
  }
});

test('cartas-tcg: la franja de atributos se ve en la carta y no tapa el arte', async () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const art = await testArt();
  const png = await renderCard(goku, { art });
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 480);
  assert.equal(meta.height, 640);
  const { px } = await pixels(png);
  // El arte sigue a sangre arriba y en el medio (no lo tapa la franja).
  const [r, g, b] = px(240, 180);
  assert.ok(r > 150 && g < 90 && b < 90, `arte visible arriba, pixel ${r},${g},${b}`);
  const [r2, g2, b2] = px(240, 440);
  assert.ok(r2 > 150 && g2 < 90 && b2 < 90, `arte visible sobre la franja, pixel ${r2},${g2},${b2}`);
  // La franja de atributos (y≈468..548) es una banda oscura sobre el arte:
  // el rojo queda oscurecido, no puro.
  const [r3, g3, b3] = px(240, 510);
  assert.ok(!(r3 > 150 && g3 < 90 && b3 < 90), `la franja debe oscurecer el arte, pixel ${r3},${g3},${b3}`);
  assert.ok(r3 < 120, `la franja es oscura, pixel ${r3},${g3},${b3}`);
  // El marco de rareza sigue (mítica = rojo).
  const [fr, fg, fb] = px(2, 320);
  assert.ok(fr > 150 && fg < 130 && fb < 130, `marco mítico rojo, pixel ${fr},${fg},${fb}`);
});

test('cartas-tcg: la carta de una legendaria y una común se distinguen por marco y atributos', async () => {
  const art = await testArt();
  const naruto = CHARACTERS.find((c) => c.name === 'Naruto Uzumaki')!; // legendaria
  const comun = CHARACTERS.find((c) => c.rarity === 'comun')!;
  const pngLeg = await renderCard(naruto, { art });
  const pngCom = await renderCard(comun, { art });
  assert.notDeepEqual(pngLeg, pngCom, 'legendaria y común no pueden renderizar igual');
  const { px: pxLeg } = await pixels(pngLeg);
  const [fr, fg, fb] = pxLeg(2, 320);
  assert.ok(fg > 120 && fr > 180, `marco legendario dorado, pixel ${fr},${fg},${fb}`);
  assert.ok(cardStats(naruto).poder > cardStats(comun).poder * 3, 'la legendaria tiene mucho más PODER');
});

test('cartas-tcg: fallback sin arte también lleva la franja de atributos', async () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const fallback = await renderCard(goku, { art: null });
  assert.deepEqual([...fallback.subarray(0, 8)], PNG_MAGIC);
  const { px } = await pixels(fallback);
  const [r, g, b] = px(240, 510);
  assert.ok(r < 120 && g < 120 && b < 120, `la franja del fallback es oscura, pixel ${r},${g},${b}`);
  const withArt = await renderCard(goku, { art: await testArt() });
  assert.notDeepEqual(withArt, fallback);
});

test('cartas-tcg: renderUserCard y cuadrícula llevan atributos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-tcg-'));
  const db = openDatabase(dir);
  try {
    const ch = findCharacter(db, 'goku')!;
    const cardId = addUserCard(db, '5210000000101@s.whatsapp.net', '111111@g.us', ch.id);
    const card = getUserCard(db, cardId)!;
    const art = await testArt();
    const userPng = await renderUserCard(card, 'Compa Test', { art });
    assert.deepEqual([...userPng.subarray(0, 8)], PNG_MAGIC);
    const { px } = await pixels(userPng);
    const [r, g, b] = px(240, 510);
    assert.ok(r < 120, `la carta del dueño lleva la franja, pixel ${r},${g},${b}`);
    const grid = await renderCollectionGrid([card, card, card], {
      artByName: new Map([['Goku', art]]),
    });
    assert.ok(grid);
    assert.deepEqual([...grid!.subarray(0, 8)], PNG_MAGIC);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cartas-tcg: catálogo con las nuevas legendarias y sorteo intacto', () => {
  const legs = CHARACTERS.filter((c) => c.rarity === 'legendaria');
  assert.ok(legs.length >= 300, `debe haber 300+ legendarias, hay ${legs.length}`);
  assert.ok(CHARACTERS.length >= 1371, `catálogo con las nuevas, hay ${CHARACTERS.length}`);
  // 20 series nuevas con legendarias.
  const newSeries = ['Berserk', 'Tokyo Ghoul', 'Soul Eater', 'Kill la Kill', 'Gurren Lagann', 'Noragami', 'Black Butler', 'Parasyte', 'Steins;Gate', 'Trigun', 'Hellsing', 'Claymore', 'Inuyasha', 'Yu Yu Hakusho', 'Saint Seiya', 'Slam Dunk', 'Kuroko no Basket', 'Rurouni Kenshin', 'Samurai Champloo', 'Captain Tsubasa'];
  for (const s of newSeries) {
    const n = CHARACTERS.filter((c) => c.series === s && c.rarity === 'legendaria').length;
    assert.ok(n >= 3, `${s} debe tener 3+ legendarias, tiene ${n}`);
  }
  // Sin nombres duplicados (el mapa de arte y las búsquedas usan el nombre).
  const names = CHARACTERS.map((c) => c.name);
  assert.equal(new Set(names).size, names.length, 'sin personajes duplicados');
  // Probabilidades de sorteo intactas (55/25/12/6/2).
  assert.deepEqual(
    [RARITY_META.comun.weight, RARITY_META.rara.weight, RARITY_META.epica.weight, RARITY_META.legendaria.weight, RARITY_META.mitica.weight],
    [55, 25, 12, 6, 2],
  );
});
