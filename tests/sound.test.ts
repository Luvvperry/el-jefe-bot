import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import * as baileys from '@whiskeysockets/baileys';
import type { WASocket } from '@whiskeysockets/baileys';
import {
  buildSoundSticker,
  buildSoundStickerFromImageAndAudio,
  sendBuiltSoundSticker,
} from '../src/stickers/sound';
import { makeAudioCover } from '../src/audio/composer';
import { getLogger } from '../src/utils/logger';
import {
  installSoundStickerCodec,
  scanWireFields,
  parseWebpInfo,
  extractWhatsAppExifMeta,
} from 'wa-sound-sticker';

const execFileAsync = promisify(execFile);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-sound-'));

/** Video de prueba con imagen en movimiento y tono de audio (ffmpeg lavfi). */
function makeVideo(out: string, seconds: number, withAudio: boolean, noisy = false): void {
  const videoSrc = noisy
    ? `testsrc2=size=512x512:rate=15:duration=${seconds},noise=alls=40:allf=t`
    : `testsrc2=size=512x512:rate=15:duration=${seconds}`;
  const args = [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', videoSrc,
    ...(withAudio ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`] : []),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    ...(withAudio ? ['-c:a', 'aac', '-b:a', '128k', '-shortest'] : ['-an']),
    out,
  ];
  execFileSync('ffmpeg', args, { timeout: 60_000 });
}

function makeToneAudio(out: string, seconds: number): void {
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:a', 'libmp3lame', '-b:a', '128k',
    out,
  ], { timeout: 30_000 });
}

async function probeStreams(file: string): Promise<Record<string, string>> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_name,sample_rate,channels',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1',
    file,
  ]);
  const out: Record<string, string> = {};
  for (const line of stdout.trim().split('\n')) {
    const [k, v] = line.split('=');
    if (k && v) out[k.trim()] = v.trim();
  }
  return out;
}

test('video con audio → sound sticker real (WebP 512x512 animado + Opus 48 kHz mono, ≤950 KB)', async () => {
  const video = path.join(TMP, 'con-audio.mp4');
  makeVideo(video, 4, true);

  const built = await buildSoundSticker(video, TMP, 30);

  assert.ok(built.webpBytes <= 950_000, `WebP ${built.webpBytes} bytes > 950 KB`);
  assert.ok(built.audioBytes <= 950_000, `Opus ${built.audioBytes} bytes > 950 KB`);
  assert.equal(built.audioSeconds, 4);

  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const info = parseWebpInfo(built.webpBuffer);
  assert.equal(info.isAnimated, true);
  assert.equal(info.hasExif, true);

  const exif = extractWhatsAppExifMeta(built.webpBuffer);
  assert.ok(exif, 'el WebP no lleva EXIF de WhatsApp');
  assert.equal(exif['sound-sha256'], built.soundSha256);

  assert.equal(built.audioBuffer.subarray(0, 4).toString('latin1'), 'OggS');
  assert.ok(built.audioBuffer.includes(Buffer.from('OpusHead')), 'el audio no es Opus');
  const ogg = path.join(TMP, 'audio.ogg');
  fs.writeFileSync(ogg, built.audioBuffer);
  const streams = await probeStreams(ogg);
  assert.equal(streams.codec_name, 'opus');
  assert.equal(streams.sample_rate, '48000');
  assert.equal(streams.channels, '1');
  const dur = Number.parseFloat(streams.duration ?? '0');
  assert.ok(Math.abs(dur - 4) < 0.6, `duración del Opus ${dur}s, se esperaban ~4s`);
});

test('video ruidoso de 6 s → la escalera de compresión lo mete en 950 KB', async () => {
  const video = path.join(TMP, 'ruidoso.mp4');
  makeVideo(video, 6, true, true);

  const built = await buildSoundSticker(video, TMP, 30);
  assert.ok(built.webpBytes <= 950_000, `WebP ruidoso ${built.webpBytes} bytes > 950 KB`);
  assert.ok(built.audioBytes <= 950_000, `Opus ${built.audioBytes} bytes > 950 KB`);
  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.format, 'webp');
  // La escalera NUNCA baja la resolución: el sticker sale siempre a 512x512,
  // tamaño real de sticker; comprime bajando fps/calidad/duración.
  assert.equal(meta.width, 512, `WebP ruidoso salió a ${meta.width}px, no a 512`);
  assert.equal(meta.height, 512, `WebP ruidoso salió a ${meta.height}px, no a 512`);
  assert.equal(meta.width, meta.height);
});

test('video sin audio → error NO_AUDIO (sin fallback a video)', async () => {
  const video = path.join(TMP, 'sin-audio.mp4');
  makeVideo(video, 3, false);

  await assert.rejects(() => buildSoundSticker(video, TMP, 30), /NO_AUDIO/);
});

test('imagen + audio → sound sticker (pipeline de /audio30)', async () => {
  const cover = await makeAudioCover(TMP);
  const audio = path.join(TMP, 'tono.mp3');
  makeToneAudio(audio, 3);

  const built = await buildSoundStickerFromImageAndAudio(cover, audio, 30);
  assert.ok(built.webpBytes <= 950_000, `WebP ${built.webpBytes} bytes > 950 KB`);
  assert.ok(built.audioBytes <= 950_000, `Opus ${built.audioBytes} bytes > 950 KB`);
  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const exif = extractWhatsAppExifMeta(built.webpBuffer);
  assert.ok(exif, 'el WebP no lleva EXIF de WhatsApp');
  assert.equal(exif['sound-sha256'], built.soundSha256);
  const ogg = path.join(TMP, 'audio30.ogg');
  fs.writeFileSync(ogg, built.audioBuffer);
  const streams = await probeStreams(ogg);
  assert.equal(streams.codec_name, 'opus');
  assert.equal(streams.sample_rate, '48000');
  assert.equal(streams.channels, '1');
});

test('parche del proto: el campo 134 sobrevive encode/decode en el Baileys del bot', () => {
  installSoundStickerCodec(baileys.proto);
  assert.equal(
    (baileys.proto.Message as unknown as Record<symbol, unknown>)[Symbol.for('wa_sound_sticker.wire_installed')],
    true,
  );

  const stk = baileys.proto.Message.StickerMessage.create({
    url: 'https://mmg.whatsapp.net/fake',
    directPath: '/fake',
    fileSha256: Buffer.alloc(32, 1),
    fileEncSha256: Buffer.alloc(32, 2),
    mediaKey: Buffer.alloc(32, 3),
    mimetype: 'image/webp',
    height: 512,
    width: 512,
    isAnimated: true,
    audioMessage: baileys.proto.Message.AudioMessage.create({
      url: 'https://mmg.whatsapp.net/fake2',
      directPath: '/fake2',
      fileSha256: Buffer.alloc(32, 4),
      fileEncSha256: Buffer.alloc(32, 5),
      mediaKey: Buffer.alloc(32, 6),
      mimetype: 'audio/ogg; codecs=opus',
      seconds: 4,
    }),
  });
  const msg = baileys.proto.Message.create({
    audioStickerMessage: { message: { stickerMessage: stk } },
  });
  const bytes = baileys.proto.Message.encode(msg).finish();
  const fields = scanWireFields(Buffer.from(bytes));
  assert.ok(fields.some((f) => f.fieldNum === 134), 'el campo 134 no está en los bytes');

  const decoded = baileys.proto.Message.decode(bytes);
  const audio = decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage;
  assert.ok(audio, 'el audio no sobrevivió al decode del campo 134');
  assert.equal(audio.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(audio.seconds, 4);
});

test('envío por el socket (mock): el mensaje que sale lleva el campo 134 con audio', async () => {
  const video = path.join(TMP, 'envio.mp4');
  makeVideo(video, 4, true);
  const built = await buildSoundSticker(video, TMP, 30);

  const relayed: baileys.proto.Message[] = [];
  const fakeSock = {
    user: { id: '56950413449@s.whatsapp.net' },
    logger: getLogger(),
    waUploadToServer: async (): Promise<{ mediaUrl: string; directPath: string }> => ({
      mediaUrl: 'https://mmg.whatsapp.net/fake',
      directPath: '/fake',
    }),
    relayMessage: async (_jid: string, message: baileys.proto.Message): Promise<void> => {
      relayed.push(message);
    },
  };

  const result = await sendBuiltSoundSticker(
    fakeSock as unknown as WASocket,
    '56950413449@s.whatsapp.net',
    built,
  );
  assert.ok(result.messageId.length > 0, 'sin messageId');
  assert.equal(relayed.length, 1, 'relayMessage no se llamó una vez');

  const bytes = baileys.proto.Message.encode(relayed[0]).finish();
  const fields = scanWireFields(Buffer.from(bytes));
  const f134 = fields.find((f) => f.fieldNum === 134);
  assert.ok(f134, 'el mensaje enviado no lleva el campo 134 (audioStickerMessage)');
  const fp = scanWireFields(f134.val);
  const f1 = fp.find((f) => f.fieldNum === 1);
  assert.ok(f1, 'el 134 no lleva FutureProofMessage (campo 1)');
  const inner = scanWireFields(f1.val);
  const f26 = inner.find((f) => f.fieldNum === 26);
  assert.ok(f26, 'el 134 no lleva stickerMessage (campo 26)');
  const stkFields = scanWireFields(f26.val);
  assert.ok(stkFields.some((f) => f.fieldNum === 26), 'el sticker no lleva el audio (campo 26)');
  assert.ok(stkFields.some((f) => f.fieldNum === 25), 'el sticker no lleva emojis (campo 25)');
  assert.ok(stkFields.some((f) => f.fieldNum === 24), 'el sticker no lleva premium (campo 24)');
});
