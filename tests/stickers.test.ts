import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { imageToSticker, textToSticker, stickerToPng, isSupportedImage } from '../src/stickers/image';
import { makeMeme, listMemeTemplates } from '../src/media/memes';

const ROOT = path.join(__dirname, '..', '..');
const SAMPLE = path.join(ROOT, 'assets', 'sample.png');

test('assets de prueba existen', () => {
  assert.ok(fs.existsSync(SAMPLE), 'Falta assets/sample.png — corre: node scripts/make-assets.mjs');
  const templates = listMemeTemplates(path.join(ROOT, 'assets'));
  assert.ok(templates.length >= 3, `Se esperaban al menos 3 plantillas de memes, hay ${templates.length}`);
});

test('imagen PNG → sticker WebP 512x512 (conversión REAL con sharp)', async () => {
  const input = fs.readFileSync(SAMPLE);
  assert.equal(await isSupportedImage(input), true);
  const out = await imageToSticker(input);
  assert.ok(out.length > 1000, 'El sticker salió sospechosamente pequeño');
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('imagen con borde → sticker WebP 512x512', async () => {
  const input = fs.readFileSync(SAMPLE);
  const out = await imageToSticker(input, { border: 8 });
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('texto → sticker WebP 512x512', async () => {
  const out = await textToSticker('HOLA GRUPO');
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('sticker WebP → PNG (toimg)', async () => {
  const input = fs.readFileSync(SAMPLE);
  const sticker = await imageToSticker(input);
  const png = await stickerToPng(sticker);
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.width, 512);
});

test('meme: plantilla + texto → PNG 720x720', async () => {
  const templates = listMemeTemplates(path.join(ROOT, 'assets'));
  assert.ok(templates.length > 0);
  const meme = await makeMeme(templates[0].file, 'CUANDO EL JEFE', 'LLEGA AL GRUPO');
  const meta = await sharp(meme).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.width, 720);
  assert.equal(meta.height, 720);
});

test('imagen corrupta no se acepta como sticker', async () => {
  const bad = Buffer.from('esto no es una imagen');
  assert.equal(await isSupportedImage(bad), false);
  await assert.rejects(() => imageToSticker(bad));
});
