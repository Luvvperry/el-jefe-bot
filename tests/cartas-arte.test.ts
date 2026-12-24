import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { CHARACTERS } from '../src/data/characters';
import imageCache from '../src/data/character-images.json';
import {
  renderCard,
  renderUserCard,
  renderCollectionGrid,
  getCharacterArtUrl,
  hasCharacterArt,
  getArtCachePath,
  setArtCacheDir,
  fetchCharacterArt,
} from '../src/cards/render';
import { openDatabase } from '../src/database';
import { addUserCard, getUserCard, findCharacter } from '../src/database/cards';
import type { UserCardRow } from '../src/database/cards';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-cartas-arte-'));
  return openDatabase(dir);
}

/** Imagen de prueba (300x400, roja con una franja azul) como arte local. */
async function testArt(): Promise<Buffer> {
  return sharp({
    create: { width: 300, height: 400, channels: 3, background: { r: 200, g: 30, b: 30 } },
  })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect x="0" y="150" width="300" height="100" fill="#2040c0"/></svg>') }])
    .png()
    .toBuffer();
}

async function pngSize(buf: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(buf).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

test('cartas-arte: el cache de URLs cubre todo el catálogo (500+) y todo tiene arte', () => {
  const images = (imageCache as { images: Record<string, { url: string } | null> }).images;
  assert.ok(images, 'character-images.json debe tener el mapa images');
  assert.ok(CHARACTERS.length >= 500, `catálogo debe tener 500+ personajes, hay ${CHARACTERS.length}`);
  const missing = CHARACTERS.filter((c) => !(c.name in images));
  assert.deepEqual(missing.map((c) => c.name), [], 'todos los personajes deben tener entrada en el cache');
  const withArt = CHARACTERS.filter((c) => images[c.name]?.url).length;
  const withoutArt = CHARACTERS.filter((c) => !images[c.name]?.url).map((c) => c.name);
  // Todo el catálogo tiene arte real: sin arte no entra en el catálogo.
  assert.equal(withArt, CHARACTERS.length, `todos deben tener arte real (sin arte: ${withoutArt.join(', ')})`);
  for (const c of CHARACTERS) {
    assert.equal(getCharacterArtUrl(c.name), images[c.name]?.url ?? null);
    assert.equal(hasCharacterArt(c.name), Boolean(images[c.name]?.url));
    assert.match(images[c.name]!.url, /^https:\/\//, `${c.name}: URL de arte inválida`);
  }
});

test('cartas-arte: render con arte compone la imagen del personaje (480x640)', async () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const art = await testArt();
  const png = await renderCard(goku, { art });
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
  assert.deepEqual(await pngSize(png), { width: 480, height: 640 });
  // La zona del arte debe contener el rojo del arte de prueba (no solo gradiente).
  // OJO: el PNG sale con canal alfa (4 canales) por el overlay superior.
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number): [number, number, number] => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  // (240,440) es arte rojo seguro: el recorte "cover" a 480x640 es exacto
  // (escala 1.6) y la franja azul del arte de prueba queda en y=240..400.
  const [r, g, b] = px(240, 440);
  assert.ok(r > 150 && g < 90 && b < 90, `el arte debe verse en la carta, pixel central ${r},${g},${b}`);
  // El arte va a sangre: llega hasta arriba y hasta abajo de la carta.
  const [r2, g2, b2] = px(240, 180);
  assert.ok(r2 > 150 && g2 < 90 && b2 < 90, `el arte debe llegar casi hasta arriba, pixel ${r2},${g2},${b2}`);
  // La franja azul del arte de prueba se ve en el medio (y=300).
  const [rB, gB, bB] = px(240, 300);
  assert.ok(bB > 120 && rB < 90, `el arte debe cubrir el medio de la carta, pixel ${rB},${gB},${bB}`);
  // Abajo hay sombra sobre el arte (para leer estrellas/valor): a y=600 el
  // rojo del arte queda oscurecido, no puro.
  const [r3, g3, b3] = px(240, 600);
  assert.ok(!(r3 > 150 && g3 < 90 && b3 < 90), `la sombra inferior debe oscurecer el arte, pixel ${r3},${g3},${b3}`);
});

test('cartas-arte: marco por rareza y render de personajes nuevos', async () => {
  const art = await testArt();
  // El marco de una mítica (Goku) es rojo; el de una común es gris.
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const pngMitica = await renderCard(goku, { art });
  const { data: dMitica, info: iMitica } = await sharp(pngMitica).raw().toBuffer({ resolveWithObject: true });
  const pxM = (x: number, y: number): [number, number, number] => {
    const i = (y * iMitica.width + x) * iMitica.channels;
    return [dMitica[i], dMitica[i + 1], dMitica[i + 2]];
  };
  const [fr, fg, fb] = pxM(2, 320);
  assert.ok(fr > 150 && fg < 130 && fb < 130, `el marco mítico debe ser rojo, pixel ${fr},${fg},${fb}`);
  // Personajes nuevos de series nuevas renderizan igual (arte + marco).
  for (const name of ['Pikachu', 'Lelouch Lamperouge', 'Asta', 'Loid Forger', 'Thorfinn']) {
    const ch = CHARACTERS.find((c) => c.name === name);
    assert.ok(ch, `personaje nuevo ${name} debe estar en el catálogo`);
    assert.ok(hasCharacterArt(name), `${name} debe tener arte real`);
    const png = await renderCard(ch!, { art });
    assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
    assert.deepEqual(await pngSize(png), { width: 480, height: 640 });
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const i = (440 * info.width + 240) * info.channels;
    assert.ok(data[i] > 150 && data[i + 1] < 90 && data[i + 2] < 90, `${name}: el arte debe verse en la carta`);
  }
});

test('cartas-arte: fallback sin imagen sigue siendo un PNG válido y distinto', async () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const fallback = await renderCard(goku, { art: null });
  assert.deepEqual([...fallback.subarray(0, 8)], PNG_MAGIC);
  assert.deepEqual(await pngSize(fallback), { width: 480, height: 640 });
  assert.ok(fallback.length > 1000);
  const withArt = await renderCard(goku, { art: await testArt() });
  assert.notDeepEqual(withArt, fallback, 'con arte y sin arte deben renderizar distinto');
  // Personaje sin entrada de arte en el cache: tampoco rompe.
  const inventado = { id: 'ch999', name: 'Personaje Inventado', series: 'Ninguna', rarity: 'comun' as const, baseValue: 100 };
  const png = await renderCard(inventado);
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
});

test('cartas-arte: cache en disco evita descargar dos veces (offline)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-art-cache-'));
  const prevEnv = process.env.EL_JEFE_CARD_ART_OFFLINE;
  const prevDir = process.env.EL_JEFE_CARD_ART_DIR;
  process.env.EL_JEFE_CARD_ART_OFFLINE = '1';
  setArtCacheDir(dir);
  try {
    const url = getCharacterArtUrl('Goku');
    assert.ok(url, 'Goku debe tener URL de arte');
    // Sin archivo en cache y offline: no hay arte.
    assert.equal(await fetchCharacterArt(url!), null);
    // Siembra el archivo que corresponde a esa URL: debe usarse sin red.
    const art = await testArt();
    fs.writeFileSync(getArtCachePath(url!), art);
    const fromCache = await fetchCharacterArt(url!);
    assert.ok(fromCache);
    assert.deepEqual(fromCache, art);
    const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
    const png = await renderCard(goku);
    assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
    const fallback = await renderCard(goku, { art: null });
    assert.notDeepEqual(png, fallback, 'con arte en cache el render debe diferir del fallback');
  } finally {
    setArtCacheDir(null);
    if (prevEnv === undefined) delete process.env.EL_JEFE_CARD_ART_OFFLINE;
    else process.env.EL_JEFE_CARD_ART_OFFLINE = prevEnv;
    if (prevDir === undefined) delete process.env.EL_JEFE_CARD_ART_DIR;
    else process.env.EL_JEFE_CARD_ART_DIR = prevDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cartas-arte: renderUserCard y cuadrícula con arte', async () => {
  const db = tempDb();
  try {
    const ch = findCharacter(db, 'goku')!;
    const cardId = addUserCard(db, '5210000000101@s.whatsapp.net', '111111@g.us', ch.id);
    const card = getUserCard(db, cardId)!;
    const art = await testArt();
    const userPng = await renderUserCard(card, 'Compa Test', { art });
    assert.deepEqual([...userPng.subarray(0, 8)], PNG_MAGIC);
    assert.deepEqual(await pngSize(userPng), { width: 480, height: 640 });
    const grid = await renderCollectionGrid([card, card, card], {
      artByName: new Map([['Goku', art]]),
    });
    assert.ok(grid);
    assert.deepEqual([...grid!.subarray(0, 8)], PNG_MAGIC);
    const gridFallback = await renderCollectionGrid([card], {
      artByName: new Map([['Goku', null]]),
    });
    assert.ok(gridFallback);
    assert.notDeepEqual(grid, gridFallback);
    assert.equal(await renderCollectionGrid([]), null);
    // Sin artByName y sin red (offline): la cuadrícula usa fallback, no rompe.
    process.env.EL_JEFE_CARD_ART_OFFLINE = '1';
    try {
      const gridOffline = await renderCollectionGrid([card as UserCardRow]);
      assert.ok(gridOffline);
    } finally {
      delete process.env.EL_JEFE_CARD_ART_OFFLINE;
    }
  } finally {
    db.close();
  }
});
