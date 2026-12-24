import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { openDatabase } from '../src/database';
import { getStickerSignature, setStickerSignature, clearStickerSignature } from '../src/database/lote7';
import { registerAllCommands, listCommands, parseCommand } from '../src/commands';
import { resizeImageTo512, resizeStickerTo512, resizeVideoTo512 } from '../src/media/resize';
import { imageToPremiumSticker, PREMIUM_PACK_NAME } from '../src/stickers/premium';
import { applySignatureStatic } from '../src/stickers/signature';
import { parseBingRss } from '../src/media/buscapack';
import { parseMangaSearch, parseChapterFeed, parseAtHome } from '../src/media/mangadex';
import { parseTikwmResponse, downloadTikTokNoWatermark } from '../src/media/tikwm';
import { buildPdfFromJpegs } from '../src/media/pdf';
import { pickReaction, makeReactionSticker } from '../src/stickers/reactions';
import { imageToSticker } from '../src/stickers/image';
import { buildSoundSticker } from '../src/stickers/sound';
import { parseWebpInfo, extractWhatsAppExifMeta } from 'wa-sound-sticker';

const execFileAsync = promisify(execFile);
const ROOT = path.join(__dirname, '..', '..');
const SAMPLE = path.join(ROOT, 'assets', 'sample.png');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-lote7-'));

function makeTestVideo(out: string, seconds = 3, withAudio = true): void {
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=15:duration=${seconds}`,
    ...(withAudio ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`] : []),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    ...(withAudio ? ['-c:a', 'aac', '-b:a', '128k', '-shortest'] : ['-an']),
    out,
  ], { timeout: 60_000 });
}

test('registro Lote 7: 7 comandos nuevos, prefijo / apenas (total actualizado por la auditoría enxuta: 309)', () => {
  registerAllCommands();
  const names = listCommands().map((c) => c.name);
  for (const n of ['sp', 'wm', 'buscapack', 'reaccionsticker', 'rezise', 'manga', 'mangadl']) {
    assert.ok(names.includes(n), `falta el comando /${n}`);
  }
  assert.equal(listCommands().length, 309, `se esperaban 309 comandos, hay ${listCommands().length}`);
  assert.ok(parseCommand('/rezise', '/'), '/rezise debe parsear');
  assert.ok(parseCommand('/sp', '/'), '/sp debe parsear');
  assert.equal(parseCommand('.sp', '/'), null, 'el alias .sp NO existe (solo /)');
  assert.equal(parseCommand('.rezise', '/'), null, 'el alias .rezise NO existe (solo /)');
});

test('/rezise imagen → PNG 512x512 (corte central)', async () => {
  const input = fs.readFileSync(SAMPLE);
  const out = await resizeImageTo512(input);
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('/rezise sticker → WebP 512x512', async () => {
  const sticker = await imageToSticker(fs.readFileSync(SAMPLE));
  const out = await resizeStickerTo512(sticker);
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('/rezise video → MP4 512x512', async () => {
  const video = path.join(TMP, 'rezise-in.mp4');
  makeTestVideo(video, 2, false);
  const out = await resizeVideoTo512(video, TMP);
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out,
  ]);
  const [w, h] = stdout.trim().split(',').map(Number);
  assert.equal(w, 512);
  assert.equal(h, 512);
});

test('/wm: guardar, leer y quitar firma en SQLite', () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-lote7-db-'));
  const db = openDatabase(dbDir);
  const jid = '5215500000000@s.whatsapp.net';
  assert.equal(getStickerSignature(db, jid), null);
  setStickerSignature(db, jid, 'CHAKA BOT', 'OFICIAL');
  assert.deepEqual(getStickerSignature(db, jid), { line1: 'CHAKA BOT', line2: 'OFICIAL' });
  setStickerSignature(db, jid, 'SOLO JEFE', null);
  assert.deepEqual(getStickerSignature(db, jid), { line1: 'SOLO JEFE', line2: null });
  assert.equal(clearStickerSignature(db, jid), true);
  assert.equal(getStickerSignature(db, jid), null);
  assert.equal(clearStickerSignature(db, jid), false);
  db.close();
});

test('/wm: firma aplicada no sticker estático → WebP 512x512', async () => {
  const sticker = await imageToSticker(fs.readFileSync(SAMPLE));
  const signed = await applySignatureStatic(sticker, { line1: 'CHAKA BOT', line2: 'OFICIAL' });
  const meta = await sharp(signed).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  assert.ok(signed.length > sticker.length * 0.5, 'el sticker firmado salió sospechosamente pequeño');
});

test('/sp: sticker premium → WebP 512x512 com EXIF pack CHAKA BOT PREMIUM', async () => {
  const out = await imageToPremiumSticker(fs.readFileSync(SAMPLE));
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const info = parseWebpInfo(out);
  assert.equal(info.hasExif, true, 'el sticker premium debe llevar EXIF');
  const exif = extractWhatsAppExifMeta(out) as Record<string, unknown> | null;
  assert.ok(exif, 'sin metadatos EXIF de WhatsApp');
  const packName = exif['sticker-pack-name'] ?? exif['pack-name'] ?? exif['packName'];
  assert.equal(packName, PREMIUM_PACK_NAME, `pack EXIF = ${JSON.stringify(exif)}`);
});

test('/buscapack: parser do RSS só aceita links reais sticker.ly/s/', () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title>Pack gatos chidos</title><link>https://sticker.ly/s/ABC123</link></item>
    <item><title>Pack perros</title><link>https://sticker.ly/s/XYZ789?x=1</link></item>
    <item><title>Outro site</title><link>https://example.com/pack</link></item>
    <item><title>Home do sticker.ly</title><link>https://sticker.ly/</link></item>
    <item><title>Duplicado</title><link>https://sticker.ly/s/ABC123</link></item>
  </channel></rss>`;
  const results = parseBingRss(xml);
  assert.equal(results.length, 2, `se esperaban 2 packs reales, hay ${results.length}`);
  assert.equal(results[0].url, 'https://sticker.ly/s/ABC123');
  assert.equal(results[0].title, 'Pack gatos chidos');
  assert.equal(results[1].url, 'https://sticker.ly/s/XYZ789');
  assert.deepEqual(parseBingRss('<rss><channel></channel></rss>'), []);
});

test('/manga: parsers do MangaDex (busca, feed, at-home)', () => {
  const search = parseMangaSearch({
    data: [{
      id: 'abc-123',
      attributes: {
        title: { en: 'Naruto' },
        description: { en: 'A ninja story...' },
        status: 'completed',
        year: 1999,
        tags: [{ attributes: { name: { en: 'Action' } } }],
      },
      relationships: [{ type: 'cover_art', attributes: { fileName: 'cover-1.jpg' } }],
    }],
  });
  assert.equal(search.length, 1);
  assert.equal(search[0].title, 'Naruto');
  assert.equal(search[0].coverUrl, 'https://uploads.mangadex.org/covers/abc-123/cover-1.jpg.256.jpg');
  assert.deepEqual(search[0].tags, ['Action']);

  const feed = parseChapterFeed({
    data: [
      { id: 'ch-1', attributes: { chapter: '1', title: 'Uzumaki Naruto', translatedLanguage: 'es', pages: 55 } },
      { id: 'ch-2', attributes: { chapter: '2', title: null, translatedLanguage: 'es', pages: 20 } },
    ],
  });
  assert.equal(feed.length, 2);
  assert.equal(feed[0].chapter, '1');
  assert.equal(feed[0].pages, 55);

  const home = parseAtHome({
    baseUrl: 'https://uploads.mangadex.org',
    chapter: { hash: 'deadbeef', data: ['p1.jpg', 'p2.jpg'] },
  });
  assert.deepEqual(home, { baseUrl: 'https://uploads.mangadex.org', hash: 'deadbeef', files: ['p1.jpg', 'p2.jpg'] });
  assert.equal(parseAtHome({}), null);
});

test('PDF mínimo: 2 JPEGs → PDF válido com 2 páginas', async () => {
  const jpeg1 = await sharp({ create: { width: 400, height: 600, channels: 3, background: { r: 200, g: 30, b: 30 } } }).jpeg().toBuffer();
  const jpeg2 = await sharp({ create: { width: 400, height: 600, channels: 3, background: { r: 30, g: 30, b: 200 } } }).jpeg().toBuffer();
  const pdf = buildPdfFromJpegs([
    { buffer: jpeg1, width: 400, height: 600 },
    { buffer: jpeg2, width: 400, height: 600 },
  ]);
  assert.equal(pdf.subarray(0, 8).toString('latin1'), '%PDF-1.4');
  const text = pdf.toString('latin1');
  assert.ok(text.includes('/Count 2'), 'o PDF deve declarar 2 páginas');
  assert.ok(text.includes('/DCTDecode'), 'as imagens devem ir como JPEG (DCTDecode)');
  assert.ok(text.includes('%%EOF'), 'o PDF deve terminar com %%EOF');
  assert.throws(() => buildPdfFromJpegs([]), /Sin páginas/);
});

test('tikwm: parser da resposta (play sem marca, hdplay preferido)', () => {
  const parsed = parseTikwmResponse({
    code: 0,
    msg: 'success',
    data: {
      id: '7711581371893927175',
      title: 'Harry Potter edit',
      duration: 18,
      play: 'https://v16m.tiktokcdn-us.com/video/play.mp4',
      wmplay: 'https://api16-normal-useast5.tiktokv.us/aweme/v1/play/?watermark=1',
      hdplay: 'https://v16m.tiktokcdn-us.com/video/hd.mp4',
      author: { unique_id: 'smooke.cut', nickname: 'Smooke' },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.play, 'https://v16m.tiktokcdn-us.com/video/play.mp4');
  assert.equal(parsed.hdplay, 'https://v16m.tiktokcdn-us.com/video/hd.mp4');
  assert.equal(parsed.title, 'Harry Potter edit');
  assert.equal(parsed.duration, 18);
  assert.equal(parsed.author, 'smooke.cut');
  assert.equal(parseTikwmResponse({ code: -1, msg: 'fail' }), null);
  assert.equal(parseTikwmResponse({ code: 0, data: { play: 'http://no-https/x.mp4' } }), null);
});

test('TikTok SEM marca AO VIVO (tikwm): baixa o vídeo do pipeline do bot', async (t) => {
  // Vídeo público testado ao vivo em 2026-12-23: Harry Potter edit.
  // Se a rede/API cair, o teste é pulado (não falha o suite por causa externa).
  let result: { file: string; title: string; duration: number | null };
  try {
    result = await downloadTikTokNoWatermark('https://vm.tiktok.com/ZN8uu79AJ/', TMP, 64 * 1024 * 1024);
  } catch (err) {
    t.skip(`tikwm fora do ar ou sem rede: ${(err as Error).message}`);
    return;
  }
  assert.ok(fs.existsSync(result.file), 'o arquivo baixado deve existir');
  const size = fs.statSync(result.file).size;
  assert.ok(size > 500_000, `o vídeo saiu muito pequeno (${size} bytes) — pode ser erro`);
  assert.ok(result.title.length > 0);
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1', result.file,
  ]);
  const dims = stdout.match(/width=(\d+)/);
  const dur = stdout.match(/duration=([\d.]+)/);
  assert.ok(dims && Number(dims[1]) >= 720, `largura inesperada: ${stdout}`);
  assert.ok(dur && Math.abs(Number(dur[1]) - 18.8) < 1, `duração inesperada: ${stdout}`);
  // Quadros para conferência visual manual (sem marca d'água do TikTok).
  const frame = path.join(TMP, 'tiktok-nowm-frame.jpg');
  await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-ss', '9', '-i', result.file, '-frames:v', '1', '-q:v', '3', frame]);
  assert.ok(fs.existsSync(frame), 'o quadro de conferência deve existir');
  fs.unlinkSync(result.file);
});

test('/reaccionsticker: escolha por palavra-chave + sticker 512x512', async () => {
  assert.equal(pickReaction('jajaja qué risa 😂').text, 'JAJAJA');
  assert.equal(pickReaction('estoy triste 😢').text, '¡ÁNIMO!');
  assert.equal(pickReaction('guau, qué sorpresa').text, '¡QUÉ LOCURA!');
  const random = pickReaction('texto sem palavras-chave xyz');
  assert.ok(random.text.length > 0);
  const sticker = await makeReactionSticker(pickReaction('kkkk'));
  const meta = await sharp(sticker).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test('sound sticker AO VIVO: WebP 512x512 + Opus + EXIF sound-sha256, quadro sem texto', async () => {
  const video = path.join(TMP, 'sound-check.mp4');
  makeTestVideo(video, 4, true);
  const built = await buildSoundSticker(video, TMP, 30);
  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512, 'o WebP do sound sticker tem que ser 512x512');
  assert.equal(meta.height, 512);
  assert.equal(built.audioBuffer.subarray(0, 4).toString('latin1'), 'OggS');
  assert.ok(built.audioBuffer.includes(Buffer.from('OpusHead')), 'o áudio deve ser Opus');
  assert.match(built.soundSha256, /^[A-Za-z0-9+/]{43}=$/, 'sound-sha256 deve ser base64 de 32 bytes');
  const exif = extractWhatsAppExifMeta(built.webpBuffer) as Record<string, unknown> | null;
  assert.ok(exif, 'o WebP deve levar EXIF de WhatsApp');
  assert.equal(exif['sound-sha256'], built.soundSha256);
  // Quadro do WebP animado para conferência visual (sem marca/texto).
  const webpFile = path.join(TMP, 'sound-check.webp');
  fs.writeFileSync(webpFile, built.webpBuffer);
  const frame = path.join(TMP, 'sound-check-frame.png');
  await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', webpFile, '-frames:v', '1', frame]);
  const frameMeta = await sharp(frame).metadata();
  assert.equal(frameMeta.width, 512);
  assert.equal(frameMeta.height, 512);
});
