import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import * as baileys from '@whiskeysockets/baileys';
import type { WASocket } from '@whiskeysockets/baileys';
import {
  buildSoundSticker,
  sendBuiltSoundSticker,
  MAX_SOUND_SECONDS,
} from '../src/stickers/sound';
import { mediaToAnimatedSticker } from '../src/stickers/animated';
import { imageToSticker, textToSticker } from '../src/stickers/image';
import { imageToPremiumSticker, videoToPremiumSticker } from '../src/stickers/premium';
import { transcodeStickerOpus, validateStickerOpus } from '../src/stickers/opus';
import {
  downloadUrlToFile,
  withTimeoutAbort,
  DownloadError,
} from '../src/utils/files';
import {
  downloadTikTokVideo,
  type TikTokSource,
} from '../src/media/tiktok';
import { getLogger } from '../src/utils/logger';
import {
  installSoundStickerCodec,
  scanWireFields,
  parseWebpInfo,
  extractWhatsAppExifMeta,
} from 'wa-sound-sticker';

// Isolamento: o decrypt-diag persiste em SQLite — apontar para um DATA_DIR
// temporário para não tocar no data/el-jefe.db do repo durante os testes.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-correcao-'));
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-correcao-data-'));
process.env.DATA_DIR = TMP_DATA;

const execFileAsync = promisify(execFile);

function makeVideo(out: string, seconds: number, w = 512, h = 512, withAudio = true, silentAudio = false): void {
  const args = [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=15:duration=${seconds}`,
    ...(withAudio
      ? silentAudio
        ? ['-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:duration=${seconds}`]
        : ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`]
      : []),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    ...(withAudio ? ['-c:a', 'aac', '-b:a', '128k', '-shortest'] : ['-an']),
    out,
  ];
  execFileSync('ffmpeg', args, { timeout: 120_000 });
}

/** Bbox dos pixels opacos do 1º quadro de um WebP (animado ou não). */
async function opaqueBbox(webpBuffer: Buffer): Promise<{ x0: number; y0: number; x1: number; y1: number }> {
  const { data, info } = await sharp(webpBuffer, { page: 0, pages: 1 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let x0 = info.width;
  let y0 = info.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return { x0, y0, x1, y1 };
}

async function volumedetect(file: string, extraArgs: string[] = []): Promise<{ mean?: number; max?: number }> {
  const { stderr } = await execFileAsync('ffmpeg', [
    '-v', 'info',
    ...extraArgs,
    '-i', file,
    '-af', 'volumedetect',
    '-f', 'null', '-',
  ], { timeout: 60_000 });
  const mean = stderr.match(/mean_volume:\s*(-?[\d.]+|-\s*inf)\s*dB/);
  const max = stderr.match(/max_volume:\s*(-?[\d.]+|-\s*inf)\s*dB/);
  const parse = (m: RegExpMatchArray | null): number | undefined => {
    if (!m) return undefined;
    return m[1].includes('inf') ? -Infinity : Number.parseFloat(m[1]);
  };
  return { mean: parse(mean), max: parse(max) };
}

async function probeOgg(file: string): Promise<{ codec: string; channels: string; rate: string; duration: number; streams: number }> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_name,channels,sample_rate',
    '-show_entries', 'format=duration',
    '-of', 'json',
    file,
  ]);
  const j = JSON.parse(stdout) as {
    streams: Array<{ codec_name: string; channels: number; sample_rate: string }>;
    format: { duration: string };
  };
  return {
    codec: j.streams[0]?.codec_name ?? '',
    channels: String(j.streams[0]?.channels ?? ''),
    rate: j.streams[0]?.sample_rate ?? '',
    duration: Number.parseFloat(j.format.duration ?? '0'),
    streams: j.streams.length,
  };
}

// ---------------------------------------------------------------------------
// P0 — Quadrado 512 exato (crop centralizado, sem faixa 9:16)
// ---------------------------------------------------------------------------

test('crop quadrado: vídeo 9:16 → WebP 512x512 com conteúdo opaco 512x512', async () => {
  const video = path.join(TMP, 'v9x16.mp4');
  makeVideo(video, 5, 720, 1280);
  const built = await buildSoundSticker(video, TMP, 30);
  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const bbox = await opaqueBbox(built.webpBuffer);
  assert.deepEqual(bbox, { x0: 0, y0: 0, x1: 511, y1: 511 }, `bbox opaca ${JSON.stringify(bbox)} — ainda sai faixa 9:16`);
});

test('crop quadrado: vídeo 16:9 → WebP 512x512 com conteúdo opaco 512x512', async () => {
  const video = path.join(TMP, 'v16x9.mp4');
  makeVideo(video, 5, 1280, 720);
  const built = await buildSoundSticker(video, TMP, 30);
  const bbox = await opaqueBbox(built.webpBuffer);
  assert.deepEqual(bbox, { x0: 0, y0: 0, x1: 511, y1: 511 }, `bbox opaca ${JSON.stringify(bbox)}`);
});

test('crop quadrado: /stickeranimado (mediaToAnimatedSticker) 9:16 → 512x512 cheio', async () => {
  const video = path.join(TMP, 'anim9x16.mp4');
  makeVideo(video, 4, 720, 1280);
  const result = await mediaToAnimatedSticker(video, TMP);
  const buf = fs.readFileSync(result.file);
  const meta = await sharp(buf).metadata();
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
  const bbox = await opaqueBbox(buf);
  assert.deepEqual(bbox, { x0: 0, y0: 0, x1: 511, y1: 511 }, `bbox opaca ${JSON.stringify(bbox)}`);
});

// ---------------------------------------------------------------------------
// P0 — Opus 2 passes + loudnorm (N1) + cushioning de silêncio (sticko)
// ---------------------------------------------------------------------------

test('Opus 2 passes: mono 48 kHz, boost loudnorm (média ≥ −18 dB, máx ≤ −1 dB)', async () => {
  const video = path.join(TMP, 'loud.mp4');
  makeVideo(video, 4);
  // Antes do loudnorm o sine saía com média −19 a −24 dB.
  const opus = await transcodeStickerOpus(video, { durationSec: 4, tempDir: TMP });
  assert.ok(opus.oggBuffer.subarray(0, 4).toString('latin1') === 'OggS');
  const ogg = path.join(TMP, 'loud.ogg');
  fs.writeFileSync(ogg, opus.oggBuffer);
  const info = await probeOgg(ogg);
  assert.equal(info.codec, 'opus');
  assert.equal(info.channels, '1');
  assert.equal(info.rate, '48000');
  const vol = await volumedetect(ogg);
  assert.ok(vol.mean !== undefined && vol.mean >= -18, `média ${vol.mean} dB — loudnorm não subiu o volume`);
  assert.ok(vol.max !== undefined && vol.max <= -1, `máx ${vol.max} dB — clipping`);
});

test('cushioning: o Opus termina com 0,25 s de silêncio puro (não corta a última palavra)', async () => {
  const video = path.join(TMP, 'cushion.mp4');
  makeVideo(video, 4);
  const opus = await transcodeStickerOpus(video, { durationSec: 4, tempDir: TMP });
  const ogg = path.join(TMP, 'cushion.ogg');
  fs.writeFileSync(ogg, opus.oggBuffer);
  const info = await probeOgg(ogg);
  // Áudio real 4,0 s + 0,25 s de cushion = ~4,25 s.
  assert.ok(Math.abs(info.duration - 4.25) < 0.3, `duração ${info.duration}s, esperava ~4,25s`);
  // A cauda PURA (4,05–4,25) tem que ser silêncio; medir 3,9–4,15 incluiria
  // 0,1 s de áudio real e daria ~−19 dB (não é bug do cushion).
  const tail = await volumedetect(ogg, ['-ss', '4.05', '-t', '0.2']);
  assert.ok(tail.mean !== undefined && tail.mean < -50, `cauda ${tail.mean} dB — não é silêncio`);
  const body = await volumedetect(ogg);
  assert.ok(body.mean !== undefined && body.mean >= -18, `corpo ${body.mean} dB — o áudio real tem que estar alto`);
});

test('Opus 70 s: entra em 950 KB e declara 70 s', async () => {
  assert.equal(MAX_SOUND_SECONDS, 70);
  const video = path.join(TMP, 'v70.mp4');
  makeVideo(video, 70, 320, 240);
  const opus = await transcodeStickerOpus(video, { durationSec: 70, tempDir: TMP });
  assert.ok(opus.oggBuffer.length < 950_000, `Opus 70 s com ${opus.oggBuffer.length} B`);
  assert.equal(opus.seconds, 70);
  const ogg = path.join(TMP, 'v70.ogg');
  fs.writeFileSync(ogg, opus.oggBuffer);
  const info = await probeOgg(ogg);
  assert.ok(Math.abs(info.duration - 70) < 0.6, `duração ${info.duration}s`);
});

// ---------------------------------------------------------------------------
// P0 — Som real ou sem som (validação pré-envio)
// ---------------------------------------------------------------------------

test('validação pré-envio: áudio silencioso → sticker SEM som, sem sound-sha256 no EXIF', async () => {
  const video = path.join(TMP, 'silencio.mp4');
  makeVideo(video, 3, 512, 512, true, true);
  const built = await buildSoundSticker(video, TMP, 30);
  assert.equal(built.hasSound, false);
  assert.equal(built.audioBytes, 0);
  assert.equal(built.soundSha256, '');
  const exif = extractWhatsAppExifMeta(built.webpBuffer);
  assert.ok(exif, 'o WebP sem som ainda tem que levar EXIF de pack');
  assert.equal(exif['sound-sha256'], undefined, 'EXIF não pode ter sound-sha256 sem áudio');
  assert.equal(exif['sticker-pack-name'], '@goatxav');
});

test('validateStickerOpus rejeita silêncio e aceita tom real', async () => {
  const silent = path.join(TMP, 'silent.ogg');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:duration=2', '-c:a', 'libopus', silent]);
  const v1 = await validateStickerOpus(fs.readFileSync(silent), TMP);
  assert.equal(v1.ok, false);
  assert.equal(v1.reason, 'SILENT');

  const video = path.join(TMP, 'tom.mp4');
  makeVideo(video, 3);
  const opus = await transcodeStickerOpus(video, { durationSec: 3, tempDir: TMP });
  const v2 = await validateStickerOpus(opus.oggBuffer, TMP);
  assert.equal(v2.ok, true, `tom real rejeitado: ${JSON.stringify(v2)}`);
});

// ---------------------------------------------------------------------------
// P0 — Pack @goatxav em TODOS os stickers
// ---------------------------------------------------------------------------

test('pack @goatxav: sound sticker, estático, texto, animado e premium', async () => {
  const video = path.join(TMP, 'pack.mp4');
  makeVideo(video, 4);
  const built = await buildSoundSticker(video, TMP, 30);
  const exifSound = extractWhatsAppExifMeta(built.webpBuffer);
  assert.equal(exifSound?.['sticker-pack-name'], '@goatxav');
  assert.equal(exifSound?.['sticker-pack-publisher'], '@goatxav');
  // EXIF sound-sha256 tem que ser o SHA-256 real do Ogg enviado (T2).
  const crypto = await import('node:crypto');
  assert.equal(exifSound?.['sound-sha256'], crypto.createHash('sha256').update(built.audioBuffer).digest('base64'));

  const img = await sharp({
    create: { width: 200, height: 200, channels: 3, background: { r: 255, g: 0, b: 0 } },
  }).png().toBuffer();
  const staticBuf = await imageToSticker(img);
  assert.equal(extractWhatsAppExifMeta(staticBuf)?.['sticker-pack-name'], '@goatxav');

  const textBuf = await textToSticker('OI');
  assert.equal(extractWhatsAppExifMeta(textBuf)?.['sticker-pack-name'], '@goatxav');

  const anim = await mediaToAnimatedSticker(video, TMP);
  const animExif = extractWhatsAppExifMeta(fs.readFileSync(anim.file));
  assert.ok(animExif, 'o animado tem que levar EXIF');
  assert.equal(animExif?.['sticker-pack-name'], '@goatxav');

  const premium = await imageToPremiumSticker(img);
  assert.equal(extractWhatsAppExifMeta(premium)?.['sticker-pack-name'], '@goatxav');

  const premiumVideo = await videoToPremiumSticker(video, TMP);
  const premiumVideoBuf = fs.readFileSync(premiumVideo);
  assert.equal(extractWhatsAppExifMeta(premiumVideoBuf)?.['sticker-pack-name'], '@goatxav');
  const bbox = await opaqueBbox(premiumVideoBuf);
  assert.deepEqual(bbox, { x0: 0, y0: 0, x1: 511, y1: 511 });
});

// ---------------------------------------------------------------------------
// ACHADO 1 — Nativo Baileys vs patch (70 s)
// ---------------------------------------------------------------------------

test('nativo Baileys 7.3.0: REJEITA som de 70 s (limite 30 s) antes de subir', async () => {
  const video = path.join(TMP, 'nat70.mp4');
  makeVideo(video, 70, 320, 240);
  const opus = await transcodeStickerOpus(video, { durationSec: 70, tempDir: TMP });
  const webpVideo = path.join(TMP, 'nat70v.mp4');
  makeVideo(webpVideo, 4);
  const built = await buildSoundSticker(webpVideo, TMP, 30);
  const fakeUpload = async (): Promise<{ mediaUrl: string; directPath: string }> => ({
    mediaUrl: 'https://mmg.whatsapp.net/fake',
    directPath: '/fake',
  });
  const nativeOpts = { upload: fakeUpload, logger: getLogger(), userJid: '56950413449@s.whatsapp.net' };
  await assert.rejects(
    baileys.generateWAMessage('120363431708236290@g.us', {
      sticker: built.webpBuffer,
      sound: opus.oggBuffer,
    }, nativeOpts),
    /at most 30 seconds/,
  );
});

test('nativo Baileys 7.3.0: ACEITA som de 10 s com mimetype exato', async () => {
  const video = path.join(TMP, 'nat10.mp4');
  makeVideo(video, 10, 320, 240);
  const opus = await transcodeStickerOpus(video, { durationSec: 10, tempDir: TMP });
  const built = await buildSoundSticker(video, TMP, 10);
  const fakeUpload = async (): Promise<{ mediaUrl: string; directPath: string }> => ({
    mediaUrl: 'https://mmg.whatsapp.net/fake',
    directPath: '/fake',
  });
  const msg = await baileys.generateWAMessage('120363431708236290@g.us', {
    sticker: built.webpBuffer,
    sound: opus.oggBuffer,
  }, { upload: fakeUpload, logger: getLogger(), userJid: '56950413449@s.whatsapp.net' });
  const audio = msg.message?.audioStickerMessage?.message?.stickerMessage?.audioMessage;
  assert.ok(audio, 'o nativo não montou o audioStickerMessage');
  assert.equal(audio.mimetype, 'audio/ogg; codecs=opus');
  // 11, não 10: o nativo usa Math.ceil da duração real (10 s + 0,25 s de
  // cushioning = 10,25 s → 11). O patch usa round → 10.
  assert.equal(audio.seconds, 11);
});

test('patch wa-sound-sticker: ENVIA som de 70 s (campo 134, seconds 70, mimetype exato)', async () => {
  const video = path.join(TMP, 'patch70.mp4');
  makeVideo(video, 70, 320, 240);
  const built = await buildSoundSticker(video, TMP, 70);
  assert.equal(built.audioSeconds, 70);
  assert.ok(built.audioBytes < 950_000);

  installSoundStickerCodec(baileys.proto);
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
  await sendBuiltSoundSticker(fakeSock as unknown as WASocket, '120363431708236290@g.us', built);
  assert.equal(relayed.length, 1);
  const bytes = baileys.proto.Message.encode(relayed[0]).finish();
  const fields = scanWireFields(Buffer.from(bytes));
  assert.ok(fields.some((f) => f.fieldNum === 134), 'sem campo 134 no envio do patch');
  const decoded = baileys.proto.Message.decode(bytes);
  const audio = decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage;
  assert.ok(audio, 'o áudio não sobreviveu ao decode do campo 134');
  assert.equal(audio.mimetype, 'audio/ogg; codecs=opus', 'mimetype tem que ser EXATO (audio/ogg puro sai mudo)');
  assert.equal(audio.seconds, 70);
});

// ---------------------------------------------------------------------------
// ACHADO 2c — MP3 com capa embutida não vira vídeo dentro do .ogg
// ---------------------------------------------------------------------------

test('MP3 com capa: o Opus final tem só 1 stream de áudio (nada de vídeo no .ogg)', async () => {
  const cover = await sharp({
    create: { width: 300, height: 300, channels: 3, background: { r: 0, g: 0, b: 255 } },
  }).jpeg().toBuffer();
  const coverPath = path.join(TMP, 'cover.jpg');
  fs.writeFileSync(coverPath, cover);
  const mp3 = path.join(TMP, 'con-capa.mp3');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-i', coverPath,
    '-map', '0:a', '-map', '1:v',
    '-c:a', 'libmp3lame', '-b:a', '128k',
    '-c:v', 'mjpeg',
    '-disposition:v', 'attached_pic',
    mp3,
  ], { timeout: 60_000 });
  const opus = await transcodeStickerOpus(mp3, { durationSec: 3, tempDir: TMP });
  const ogg = path.join(TMP, 'con-capa.ogg');
  fs.writeFileSync(ogg, opus.oggBuffer);
  const info = await probeOgg(ogg);
  assert.equal(info.streams, 1, `o .ogg tem ${info.streams} streams — a capa virou vídeo dentro dele`);
  assert.equal(info.codec, 'opus');
  const v = await validateStickerOpus(opus.oggBuffer, TMP);
  assert.equal(v.ok, true);
});

// ---------------------------------------------------------------------------
// P1 — Timeouts que cancelam de verdade
// ---------------------------------------------------------------------------

test('withTimeoutAbort: rejeita no prazo mesmo se o trabalho ignorar o signal', async () => {
  const t0 = Date.now();
  await assert.rejects(
    withTimeoutAbort(() => new Promise(() => {}), 300, 'prova'),
    /TIMEOUT:prova/,
  );
  assert.ok(Date.now() - t0 < 5_000, 'o timeout tem que cortar, não esperar o trabalho');
});

test('withTimeoutAbort: aborta um ffmpeg de verdade (processo morre, não fica fantasma)', async () => {
  const out = path.join(TMP, 'abort.webp');
  const t0 = Date.now();
  await assert.rejects(
    withTimeoutAbort(
      (signal) => import('../src/utils/files').then(({ runFfmpeg }) =>
        runFfmpeg(
          [
            '-f', 'lavfi', '-i', 'testsrc=duration=3600:size=512x512:rate=30',
            '-t', '3600',
            '-c:v', 'libwebp', '-lossless', '0', '-quality', '75',
            '-compression_level', '4', '-pix_fmt', 'yuva420p', '-an',
            out,
          ],
          120_000,
          signal,
        ),
      ),
      800,
      'ffmpeg-prova',
    ),
    /TIMEOUT:ffmpeg-prova/,
  );
  assert.ok(Date.now() - t0 < 10_000, `o ffmpeg abortado demorou ${Date.now() - t0} ms`);
});

test('cadeia TikTok: o timeout geral aborta a fonte travada (signal dispara)', async () => {
  let aborted = false;
  const hanging: TikTokSource = {
    name: 'tikwm',
    watermarked: false,
    fn: (_url, _tempDir, _maxBytes, signal) =>
      new Promise<never>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        }, { once: true });
      }),
  };
  const t0 = Date.now();
  await assert.rejects(
    downloadTikTokVideo('https://www.tiktok.com/@x/video/123', TMP, 50 * 1024 * 1024, {
      sources: [hanging],
      sourceTimeoutMs: 5_000,
      overallTimeoutMs: 800,
      useCache: false,
    }),
    /TIMEOUT:tiktok/,
  );
  assert.ok(Date.now() - t0 < 5_000, 'o timeout geral tem que cortar em ~800 ms');
  assert.equal(aborted, true, 'a fonte travada NÃO foi abortada — o trabalho seguiria em background');
});

// ---------------------------------------------------------------------------
// P1 — Log estruturado por fonte + erros que não mentem
// ---------------------------------------------------------------------------

test('downloadUrlToFile: 403 vira DownloadError com httpStatus (não DOWNLOAD_FAIL genérico)', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('blocked');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  try {
    const out = path.join(TMP, '403.mp4');
    await assert.rejects(
      downloadUrlToFile(`http://127.0.0.1:${port}/v.mp4`, out, { timeoutMs: 10_000 }),
      (err: unknown) => {
        assert.ok(err instanceof DownloadError, `não é DownloadError: ${err}`);
        assert.equal((err as DownloadError).httpStatus, 403);
        assert.match((err as Error).message, /HTTP_403/);
        return true;
      },
    );
  } finally {
    server.close();
  }
});

test('downloadUrlToFile: corpo vazio vira DOWNLOAD_FAIL:EMPTY', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  try {
    await assert.rejects(
      downloadUrlToFile(`http://127.0.0.1:${port}/v.mp4`, path.join(TMP, 'empty.mp4'), { timeoutMs: 10_000 }),
      /DOWNLOAD_FAIL:EMPTY/,
    );
  } finally {
    server.close();
  }
});

test('cadeia TikTok: erro final carrega as tentativas (fonte / erro de cada uma)', async () => {
  const failing = (name: TikTokSource['name'], message: string): TikTokSource => ({
    name,
    watermarked: false,
    fn: async () => {
      throw new Error(message);
    },
  });
  let caught: (Error & { attempts?: Array<{ source: string; ok: boolean; error?: string }> }) | null = null;
  try {
    await downloadTikTokVideo('https://www.tiktok.com/@x/video/123', TMP, 50 * 1024 * 1024, {
      sources: [failing('tikwm', 'TIKWM_FAIL'), failing('tikwm-direct', 'TIKWM_DIRECT_FAIL')],
      sourceTimeoutMs: 5_000,
      overallTimeoutMs: 10_000,
      useCache: false,
    });
    assert.fail('a cadeia devia falhar com as duas fontes quebradas');
  } catch (e) {
    caught = e as Error & { attempts?: Array<{ source: string; ok: boolean; error?: string }> };
  }
  assert.ok(caught, 'sem erro capturado');
  const attempts = caught.attempts ?? [];
  assert.equal(attempts.length, 2, 'sem tentativas anexadas o erro mente sobre a causa');
  assert.equal(attempts[0].source, 'tikwm');
  assert.equal(attempts[0].ok, false);
  assert.equal(attempts[1].source, 'tikwm-direct');
});

// ---------------------------------------------------------------------------
// P0 — Descriptografia: persistência + alerta
// ---------------------------------------------------------------------------

test('decrypt-diag: persiste em SQLite e dispara alerta com 5 falhas em 10 min', async () => {
  const { recordDecryptFailure, getDecryptStats, decryptAlertPending, sendDecryptAlert } =
    await import('../src/bot/decrypt-diag');
  const group = `diag-persist-${Date.now()}@g.us`;
  for (let i = 0; i < 5; i++) recordDecryptFailure(group, 'no sender key record');
  const stats = getDecryptStats();
  assert.equal(stats.persisted, true, 'sem persistência o contador morre no restart');
  const row = stats.byGroup.find((g) => g.groupId === group);
  assert.ok(row, 'grupo não aparece nas estatísticas');
  assert.equal(row.count, 5);
  assert.equal(row.alertPending, true);
  assert.ok(stats.alertsPending.includes(group));
  assert.equal(decryptAlertPending(group), true);

  // A linha está no disco (sobrevive ao restart): ler direto do SQLite.
  const db = new Database(path.join(TMP_DATA, 'el-jefe.db'), { readonly: true });
  try {
    const saved = db.prepare('SELECT count FROM decrypt_failures WHERE group_id = ?').get(group) as { count: number };
    assert.equal(saved.count, 5, 'a contagem não está no SQLite');
  } finally {
    db.close();
  }

  const sent: string[] = [];
  const fakeSock = {
    sendMessage: async (jid: string, content: { text: string }): Promise<void> => {
      sent.push(`${jid}:${content.text}`);
    },
  };
  assert.equal(await sendDecryptAlert(fakeSock as unknown as WASocket, group), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /sacarme del grupo/);
  assert.equal(decryptAlertPending(group), false, 'o aviso não pode repetir na mesma janela');
  assert.equal(await sendDecryptAlert(fakeSock as unknown as WASocket, group), false);
});

test('BT.709: vermelho saturado sobrevive ao scale (filtro novo ≥ 245, velho dava 230)', async () => {
  // Medido 2026-12-24 com quadro sólido BT.709: filtro velho (scale YUV
  // padrão) devolvia centro (230,0,0); o novo (accurate_rnd +
  // full_chroma_int + format=bgra, do sticko) devolve (252,0,0).
  const red = path.join(TMP, 'red-bt709.mp4');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=720x1280:r=15:d=2',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    red,
  ], { timeout: 60_000 });
  const result = await mediaToAnimatedSticker(red, TMP);
  const png = path.join(TMP, 'red-frame.png');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', result.file, '-frames:v', '1', png]);
  const { data } = await sharp(png)
    .extract({ left: 250, top: 250, width: 12, height: 12 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < 144; i++) {
    r += data[i * 4];
    g += data[i * 4 + 1];
    b += data[i * 4 + 2];
  }
  const center = { r: Math.round(r / 144), g: Math.round(g / 144), b: Math.round(b / 144) };
  assert.ok(center.r >= 245, `vermelho BT.709 saiu apagado: ${JSON.stringify(center)}`);
  assert.ok(center.g <= 5 && center.b <= 5, `vazamento de cor no vermelho: ${JSON.stringify(center)}`);
});

test('parseWebpInfo: o WebP do sound sticker continua animado e com EXIF', async () => {
  const video = path.join(TMP, 'info.mp4');
  makeVideo(video, 4);
  const built = await buildSoundSticker(video, TMP, 30);
  const info = parseWebpInfo(built.webpBuffer);
  assert.equal(info.isAnimated, true);
  assert.equal(info.hasExif, true);
  const meta = await sharp(built.webpBuffer).metadata();
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});
