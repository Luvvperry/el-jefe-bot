import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { composeAudioVideo, makeAudioCover } from '../src/audio/composer';
import { mediaToAnimatedSticker } from '../src/stickers/animated';
import { ffmpegAvailable, probeDuration } from '../src/utils/files';

const execFileAsync = promisify(execFile);

async function hasFfmpeg(): Promise<boolean> {
  return ffmpegAvailable();
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-ffmpeg-'));
}

/** Genera un tono de audio de N segundos con ffmpeg (para probar sin archivos externos). */
async function makeTone(dir: string, seconds: number, name = 'tone.mp3'): Promise<string> {
  const out = path.join(dir, name);
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:a', 'libmp3lame', '-q:a', '4',
    out,
  ]);
  return out;
}

/** Genera un GIF animado corto con ffmpeg. */
async function makeGif(dir: string, seconds = 2): Promise<string> {
  const out = path.join(dir, 'test.gif');
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=320x240:rate=10`,
    out,
  ]);
  return out;
}

test('ffmpeg disponible (si no, los tests de medios se saltan con aviso)', async (t) => {
  const ok = await hasFfmpeg();
  if (!ok) {
    t.skip('ffmpeg no está instalado en este entorno; en Docker sí está garantizado (ver Dockerfile).');
    return;
  }
  assert.ok(ok);
});

test('audio30: audio de 2s + portada → MP4 (conversión REAL con ffmpeg)', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('sin ffmpeg');
    return;
  }
  const dir = tempDir();
  const audio = await makeTone(dir, 2);
  const result = await composeAudioVideo(audio, null, dir, 30);
  assert.ok(fs.existsSync(result.file), 'No se generó el MP4');
  const size = fs.statSync(result.file).size;
  assert.ok(size > 1000, 'El MP4 salió sospechosamente pequeño');
  assert.equal(result.trimmed, false);
  assert.ok(result.duration <= 30);
  const dur = await probeDuration(result.file);
  assert.ok(dur !== null && dur > 1 && dur <= 3.5, `Duración inesperada: ${dur}`);
});

test('audio30: audio de 35s se recorta a 30s', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('sin ffmpeg');
    return;
  }
  const dir = tempDir();
  const audio = await makeTone(dir, 35);
  const result = await composeAudioVideo(audio, null, dir, 30);
  assert.equal(result.trimmed, true);
  assert.ok(result.duration <= 30.5);
  const dur = await probeDuration(result.file);
  assert.ok(dur !== null && dur <= 31, `Duración inesperada tras recorte: ${dur}`);
});

test('audio30: portada generada es PNG válido', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('sin ffmpeg');
    return;
  }
  const dir = tempDir();
  const cover = await makeAudioCover(dir);
  assert.ok(fs.existsSync(cover));
  assert.ok(fs.statSync(cover).size > 1000);
});

test('GIF → sticker animado WebP (conversión REAL con ffmpeg)', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('sin ffmpeg');
    return;
  }
  const dir = tempDir();
  const gif = await makeGif(dir, 2);
  const result = await mediaToAnimatedSticker(gif, dir);
  assert.ok(fs.existsSync(result.file), 'No se generó el WebP animado');
  const size = fs.statSync(result.file).size;
  assert.ok(size > 500, 'El WebP animado salió sospechosamente pequeño');
  assert.equal(result.trimmed, false);
  // Verificar que es WebP leyendo la cabecera RIFF/WEBP.
  const head = fs.readFileSync(result.file).subarray(0, 12);
  assert.equal(head.toString('ascii', 0, 4), 'RIFF');
  assert.equal(head.toString('ascii', 8, 12), 'WEBP');
});

test('GIF largo se recorta a 6s (límite de sticker animado)', async (t) => {
  if (!(await hasFfmpeg())) {
    t.skip('sin ffmpeg');
    return;
  }
  const dir = tempDir();
  const gif = await makeGif(dir, 8);
  // El GIF de entrada sí dura 8 s (ffprobe lo lee).
  const inputDur = await probeDuration(gif);
  assert.ok(inputDur !== null && inputDur >= 7.5, `Duración de entrada inesperada: ${inputDur}`);
  const result = await mediaToAnimatedSticker(gif, dir);
  assert.equal(result.trimmed, true, 'El video de 8 s debe marcarse como recortado a 6 s');
  assert.ok(fs.existsSync(result.file));
  // ffprobe no reporta duración en WebP animado; se verifica el formato.
  const head = fs.readFileSync(result.file).subarray(0, 12);
  assert.equal(head.toString('ascii', 0, 4), 'RIFF');
  assert.equal(head.toString('ascii', 8, 12), 'WEBP');
});
