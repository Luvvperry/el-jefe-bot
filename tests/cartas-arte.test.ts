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

test('cartas-arte: el cache de URLs cubre los 200 personajes', () => {
  const images = (imageCache as { images: Record<string, { url: string } | null> }).images;
  assert.ok(images, 'character-images.json debe tener el mapa images');
  const missing = CHARACTERS.filter((c) => !(c.name in images));
  assert.deepEqual(missing.map((c) => c.name), [], 'todos los personajes deben tener entrada en el cache');
  const withArt = CHARACTERS.filter((c) => images[c.name]?.url).length;
  const withoutArt = CHARACTERS.filter((c) => !images[c.name]?.url).map((c) => c.name);
  // La mayoría debe tener arte real; el resto cae en fallback visual (nunca rompe).
  assert.ok(withArt >= 150, `se esperaban al menos 150 personajes con arte real, hay ${withArt} (sin arte: ${withoutArt.join(', ')})`);
  for (const c of CHARACTERS) {
    assert.equal(getCharacterArtUrl(c.name), images[c.name]?.url ?? null);
    assert.equal(hasCharacterArt(c.name), Boolean(images[c.name]?.url));
  }
});

test('cartas-arte: render con arte compone la imagen del personaje (480x640)', async () => {
  const goku = CHARACTERS.find((c) => c.name === 'Goku')!;
  const art = await testArt();
  const png = await renderCard(goku, { art });
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC);
  assert.deepEqual(await pngSize(png), { width: 480, height: 640 });
  // La zona del arte debe contener el rojo del arte de prueba (no solo gradiente).
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number): [number, number, number] => {
    const i = (y * 480 + x) * 3;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const [r, g, b] = px(240, 150);
  assert.ok(r > 150 && g < 90 && b < 90, `el arte debe verse en la carta, pixel central ${r},${g},${b}`);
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
