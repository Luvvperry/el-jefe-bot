import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  downloadTikTokVideo,
  downloadTikTokViaTikwmDirect,
  parseDrummerduckResponse,
  tiktokVideoId,
  type TikTokSource,
} from '../src/media/tiktok';
import { fetchTikwmInfo } from '../src/media/tikwm';
import { runFfmpeg, withTimeout } from '../src/utils/files';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-sapro-'));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function makeFile(name: string): string {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, Buffer.alloc(1024, 7));
  return file;
}

/** Fuente mock que devuelve un archivo válido tras `delayMs`. */
function goodSource(delayMs = 0): TikTokSource & { calls: number } {
  const src = {
    name: 'tikwm' as const,
    watermarked: false,
    calls: 0,
    fn: async (_url: string, tempDir: string) => {
      src.calls += 1;
      if (delayMs > 0) await sleep(delayMs);
      return { file: makeFile(`good-${src.calls}.mp4`), title: 'video mock', duration: 12 };
    },
  };
  return src;
}

function failingSource(name: TikTokSource['name'], message: string): TikTokSource & { calls: number } {
  const src = {
    name,
    watermarked: false,
    calls: 0,
    fn: async () => {
      src.calls += 1;
      throw new Error(message);
    },
  };
  return src;
}

const URL = 'https://www.tiktok.com/@alguien/video/1234567890123456789';

test('tiktokVideoId extrae el id numérico', () => {
  assert.equal(tiktokVideoId(URL), '1234567890123456789');
  assert.equal(tiktokVideoId('https://www.tiktok.com/@x/video/1'), '1');
  assert.equal(tiktokVideoId('https://vm.tiktok.com/abc/'), null);
});

test('Drummerduck: parser elige variante sin marca, la más chica en ≤720p', () => {
  const parsed = parseDrummerduckResponse({
    ok: true,
    data: {
      text: 'video de prueba',
      media: [
        {
          type: 'video',
          durationMs: 15000,
          variants: [
            { quality: '1920p', width: 1080, height: 1920, size: '4292529', url: 'https://cdn/x-1080.mp4' },
            { quality: '1280p', width: 720, height: 1280, size: '2808951', url: 'https://cdn/x-720.mp4' },
            { quality: '1024p', width: 576, height: 1024, size: '2176872', url: 'https://cdn/x-576.mp4' },
            { quality: 'download', url: 'https://cdn/x-wm.mp4' },
          ],
        },
      ],
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.playUrl, 'https://cdn/x-576.mp4');
  assert.equal(parsed.title, 'video de prueba');
  assert.equal(parsed.duration, 15);
  assert.equal(parseDrummerduckResponse({ ok: false, error: { code: 'EXTRACTION_FAILED' } }), null);
  assert.equal(parseDrummerduckResponse({ ok: true, data: { media: [{ type: 'video', variants: [{ quality: 'download', url: 'https://cdn/x-wm.mp4' }] }] } }), null);
});

test('tikwm-direct: sin id numérico en la URL falla rápido, sin colgar', async () => {
  await assert.rejects(
    downloadTikTokViaTikwmDirect('https://vm.tiktok.com/abc/', TMP),
    /TIKWM_DIRECT_FAIL/,
  );
});

test('/sapro: fuente principal lenta (delay > timeout) → usa el fallback', async () => {
  const slow = goodSource(5_000);
  slow.name = 'tikwm';
  const fallback = goodSource(0);
  fallback.name = 'drummerduck';
  let notified: Array<[string, string]> = [];
  const t0 = Date.now();
  const dl = await downloadTikTokVideo(URL, TMP, 50 * 1024 * 1024, {
    sources: [slow, fallback],
    sourceTimeoutMs: 200,
    overallTimeoutMs: 10_000,
    useCache: false,
    onFallback: (from, to) => {
      notified.push([from, to]);
    },
  });
  const elapsed = Date.now() - t0;
  assert.equal(dl.source, 'drummerduck');
  assert.equal(dl.watermarked, false);
  assert.ok(fs.existsSync(dl.file));
  assert.deepEqual(notified, [['tikwm', 'drummerduck']]);
  assert.ok(elapsed < 4_000, `debió cortar la fuente lenta en ~200 ms, tardó ${elapsed} ms`);
});

test('/sapro: fuente principal con error → fallback sin que falle el comando', async () => {
  const primary = failingSource('tikwm', 'TIKWM_FAIL');
  const fallback = goodSource(0);
  fallback.name = 'drummerduck';
  const dl = await downloadTikTokVideo(URL, TMP, 50 * 1024 * 1024, {
    sources: [primary, fallback],
    sourceTimeoutMs: 5_000,
    overallTimeoutMs: 10_000,
    useCache: false,
  });
  assert.equal(primary.calls, 1);
  assert.equal(fallback.calls, 1);
  assert.equal(dl.source, 'drummerduck');
  assert.ok(fs.existsSync(dl.file));
});

test('/sapro: todas las fuentes colgadas → rechaza en el timeout firme, nunca cuelga', async () => {
  const hanging: TikTokSource = {
    name: 'tikwm',
    watermarked: false,
    fn: () => new Promise(() => {
      /* nunca resuelve */
    }),
  };
  const t0 = Date.now();
  await assert.rejects(
    downloadTikTokVideo(URL, TMP, 50 * 1024 * 1024, {
      sources: [hanging],
      sourceTimeoutMs: 5_000,
      overallTimeoutMs: 800,
      useCache: false,
    }),
    /TIMEOUT:tiktok/,
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 5_000, `el timeout firme debió cortar en ~800 ms, tardó ${elapsed} ms`);
});

test('/sapro: cache — el mismo link no se baja dos veces en corto plazo', async () => {
  const src = goodSource(0);
  const url = 'https://www.tiktok.com/@alguien/video/9999999999999999999';
  const opts = {
    sources: [src],
    sourceTimeoutMs: 5_000,
    overallTimeoutMs: 10_000,
    useCache: true,
    cacheTtlMs: 30 * 60 * 1000,
  };
  const first = await downloadTikTokVideo(url, TMP, 50 * 1024 * 1024, opts);
  const second = await downloadTikTokVideo(url, TMP, 50 * 1024 * 1024, opts);
  assert.equal(src.calls, 1, 'la segunda llamada debió usar el cache, no bajar de nuevo');
  assert.ok(fs.existsSync(first.file));
  assert.ok(fs.existsSync(second.file));
  assert.notEqual(first.file, second.file, 'el cache devuelve una copia, no el mismo archivo');
  assert.equal(second.source, first.source);
});

test('tikwm: reintenta la info cuando la API falla de forma intermitente', async () => {
  const origFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls < 3) throw new Error('fetch failed');
      return {
        ok: true,
        json: async () => ({
          code: 0,
          data: { play: 'https://cdn/play.mp4', title: 'reintentado', duration: 9 },
        }),
      };
    }) as unknown as typeof fetch;
    const info = await fetchTikwmInfo(URL);
    assert.ok(info, 'tras 2 fallos, el 3er intento debía funcionar');
    assert.equal(info?.title, 'reintentado');
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('runFfmpeg: encode atascado se mata en el timeout firme', async () => {
  const out = path.join(TMP, 'timeout.webp');
  const t0 = Date.now();
  await assert.rejects(
    runFfmpeg(
      [
        '-f', 'lavfi', '-i', 'testsrc=duration=3600:size=512x512:rate=30',
        '-t', '3600',
        '-c:v', 'libwebp', '-lossless', '0', '-quality', '75',
        '-compression_level', '4', '-pix_fmt', 'yuva420p', '-an',
        out,
      ],
      500,
    ),
    /tiempo agotado/,
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 10_000, `el ffmpeg debió morir en ~500 ms, tardó ${elapsed} ms`);
});

test('withTimeout: rechaza en el plazo y no cuelga', async () => {
  const t0 = Date.now();
  await assert.rejects(withTimeout(new Promise(() => {}), 300, 'prueba'), /TIMEOUT:prueba/);
  assert.ok(Date.now() - t0 < 5_000);
  assert.equal(await withTimeout(Promise.resolve(42), 300, 'prueba'), 42);
});
