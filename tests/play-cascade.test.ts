import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import {
  buildSearchVariants,
  normalizeSearchText,
  scoreSearchResult,
  pickBestSearchResult,
  parseYtJsonLines,
  searchYouTubeCascade,
  searchYouTubeMany,
  coverUrlFor,
  downloadThumbnail,
  type YtInfo,
  type SearchManyFn,
} from '../src/media/ytdlp';
import { sendPlayResult } from '../src/commands/musica';
import type { CommandContext } from '../src/types';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-play-'));

/** PNG 1x1 para servir como portada falsa en el servidor local. */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function fakeInfo(partial: Partial<YtInfo> & { id: string; title: string }): YtInfo {
  return partial as YtInfo;
}

test('normalizeSearchText: quita acentos y minúsculas', () => {
  assert.equal(normalizeSearchText('Chuyín - Tic Tic Tak'), 'chuyin tic tic tak');
  assert.equal(normalizeSearchText('DÁKITI'), 'dakiti');
  assert.equal(normalizeSearchText('El Rey del Perico'), 'el rey del perico');
});

test('buildSearchVariants: original, sin acentos e invertida', () => {
  const v = buildSearchVariants('Luis Miguel - La Incondicional');
  assert.equal(v[0], 'Luis Miguel - La Incondicional');
  assert.ok(v.includes('luis miguel la incondicional'));
  assert.ok(v.includes('La Incondicional Luis Miguel'));
  assert.ok(v.length <= 4);

  const v2 = buildSearchVariants('Dakiti');
  assert.deepEqual(v2, ['Dakiti', 'dakiti']);

  const v3 = buildSearchVariants('Chuyín - Tic Tic Tak');
  assert.ok(v3.includes('chuyin tic tic tak'));
  assert.ok(v3.includes('Tic Tic Tak Chuyín'));
});

test('scoreSearchResult: el oficial gana a la versión con letra', () => {
  const q = 'Luis Miguel - La Incondicional';
  const official = fakeInfo({
    id: 'wOjzo02Tmck',
    title: 'Luis Miguel - La Incondicional (Video Oficial)',
    uploader: 'Warner Music México',
    duration: 260,
  });
  const lyrics = fakeInfo({
    id: 'xxxx',
    title: 'Luis Miguel ; La Incondicional || Letra',
    uploader: 'letras random',
    duration: 260,
  });
  assert.ok(scoreSearchResult(official, q) > scoreSearchResult(lyrics, q));
  assert.equal(pickBestSearchResult([lyrics, official], q)?.id, 'wOjzo02Tmck');
});

test('scoreSearchResult: penaliza videos de más de 20 minutos', () => {
  const q = 'Dakiti';
  const short = fakeInfo({ id: 'a', title: 'BAD BUNNY - DAKITI', duration: 200 });
  const long = fakeInfo({ id: 'b', title: 'BAD BUNNY - DAKITI', duration: 3600 });
  assert.ok(scoreSearchResult(short, q) > scoreSearchResult(long, q));
});

test('pickBestSearchResult: null cuando nada se parece a la búsqueda', () => {
  const results = [
    fakeInfo({ id: 'a', title: 'Cocina italiana: pasta alfredo', duration: 300 }),
    fakeInfo({ id: 'b', title: 'Documental de pingüinos', duration: 300 }),
  ];
  assert.equal(pickBestSearchResult(results, 'Luis Miguel La Incondicional'), null);
  assert.equal(pickBestSearchResult([], 'Dakiti'), null);
});

test('parseYtJsonLines: varias líneas JSON, ignora basura', () => {
  const stdout = [
    'WARNING: algo',
    JSON.stringify({ id: 'a', title: 'Uno' }),
    'no json',
    JSON.stringify({ id: 'b', title: 'Dos' }),
    '',
  ].join('\n');
  const out = parseYtJsonLines(stdout);
  assert.deepEqual(out.map((r) => r.id), ['a', 'b']);
});

test('cascata: si la primera variante falla, prueba la siguiente', async () => {
  const calls: string[] = [];
  const fake: SearchManyFn = async (q) => {
    calls.push(q);
    if (q === 'Luis Miguel - La Incondicional') throw new Error('boom');
    return [fakeInfo({ id: 'wOjzo02Tmck', title: 'Luis Miguel - La Incondicional (Video Oficial)', duration: 260 })];
  };
  const found = await searchYouTubeCascade('Luis Miguel - La Incondicional', fake);
  assert.equal(found?.id, 'wOjzo02Tmck');
  assert.ok(calls.length >= 2);
});

test('cascata: si TODAS las variantes fallan, lanza SEARCH_FAILED (no "no existe")', async () => {
  const fake: SearchManyFn = async () => {
    throw new Error('403 Forbidden');
  };
  await assert.rejects(
    () => searchYouTubeCascade('Bad Bunny - Dakiti', fake),
    (err: Error) => err.message === 'SEARCH_FAILED',
  );
});

test('cascata: si YouTube responde vacío en todo, devuelve null', async () => {
  const fake: SearchManyFn = async () => [];
  const found = await searchYouTubeCascade('asdkfjhasdkjfhaskdjf', fake);
  assert.equal(found, null);
});

test('coverUrlFor: portada hqdefault.jpg del video', () => {
  assert.equal(coverUrlFor({ id: 'wOjzo02Tmck', title: 'x' }), 'https://i.ytimg.com/vi/wOjzo02Tmck/hqdefault.jpg');
  assert.equal(coverUrlFor(null), null);
  assert.equal(coverUrlFor({ id: '', title: 'x' }), null);
});

test('downloadThumbnail: baja la imagen y devuelve null con 404', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/cover.jpg') {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      // Repetir el PNG hasta pasar de 1 KB (el mínimo que exige el helper).
      res.end(Buffer.concat(Array.from({ length: 40 }, () => TINY_PNG)));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const file = await downloadThumbnail(`http://127.0.0.1:${port}/cover.jpg`, TMP);
    assert.ok(file && fs.existsSync(file) && fs.statSync(file).size > 1024);
    const missing = await downloadThumbnail(`http://127.0.0.1:${port}/nope.jpg`, TMP);
    assert.equal(missing, null);
  } finally {
    server.close();
  }
});

/** Contexto falso mínimo para probar el envío del /play. */
function fakeCtx(sent: unknown[]): CommandContext {
  return {
    sock: {
      sendMessage: async (_chatId: string, msg: unknown) => {
        sent.push(msg);
        return {} as never;
      },
    } as unknown as CommandContext['sock'],
    db: null as unknown as CommandContext['db'],
    ai: null,
    config: { tempDir: TMP } as unknown as CommandContext['config'],
    msg: {} as unknown as CommandContext['msg'],
    chatId: '123@test',
    groupId: null,
    isGroup: false,
    senderJid: '1@test',
    senderName: 'Test',
    isSenderAdmin: false,
    isBotAdmin: false,
    botJid: 'bot@test',
    args: [],
    text: '',
    mentionedJids: [],
    quoted: null,
    reply: async (text: string) => {
      sent.push({ reply: text });
    },
    send: async () => {},
  };
}

test('sendPlayResult: manda la portada como imagen ANTES del audio', async () => {
  // Audio falso (mp3 mínimo válido para el test de envío).
  const audioFile = path.join(TMP, 'fake.mp3');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:a', 'libmp3lame', '-b:a', '128k', audioFile,
  ], { timeout: 30_000 });

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    res.end(Buffer.concat(Array.from({ length: 40 }, () => TINY_PNG)));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const sent: unknown[] = [];
    const ctx = fakeCtx(sent);
    await sendPlayResult(
      ctx,
      { file: audioFile, title: 'Luis Miguel - La Incondicional' },
      {
        url: 'https://www.youtube.com/watch?v=wOjzo02Tmck',
        title: 'Luis Miguel - La Incondicional',
        coverUrl: `http://127.0.0.1:${port}/cover.jpg`,
      },
    );
    const kinds = sent.map((m) => {
      const o = m as Record<string, unknown>;
      if ('image' in o) return 'image';
      if ('audio' in o) return 'audio';
      if ('reply' in o) return 'reply';
      return 'other';
    });
    assert.deepEqual(kinds, ['image', 'audio', 'reply']);
    const img = sent[0] as { image: Buffer; caption: string };
    assert.ok(Buffer.isBuffer(img.image) && img.image.length > 1024);
    assert.ok(img.caption.includes('La Incondicional'));
  } finally {
    server.close();
  }
});

test('sendPlayResult: sin portada, manda solo el audio', async () => {
  const audioFile = path.join(TMP, 'fake2.mp3');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:a', 'libmp3lame', '-b:a', '128k', audioFile,
  ], { timeout: 30_000 });
  const sent: unknown[] = [];
  const ctx = fakeCtx(sent);
  await sendPlayResult(
    ctx,
    { file: audioFile, title: 'Dakiti' },
    { url: 'https://www.youtube.com/watch?v=TmKh7lAwnBI', title: 'Dakiti', coverUrl: null },
  );
  const kinds = sent.map((m) => {
    const o = m as Record<string, unknown>;
    if ('image' in o) return 'image';
    if ('audio' in o) return 'audio';
    if ('reply' in o) return 'reply';
    return 'other';
  });
  assert.deepEqual(kinds, ['audio', 'reply']);
});

// --- Búsquedas reales (red): las que fallaban en el reporte del usuario. ---
// Se afirma sobre título/canal, no sobre un video id exacto: YouTube
// reordena los resultados entre llamadas y hay varias subidas del mismo tema.
const REAL_QUERIES: [query: string, titleNeedle: string, whoNeedle: string][] = [
  ['Luis Miguel - La Incondicional', 'incondicional', 'luis miguel'],
  ['Bad Bunny - Dakiti', 'dakiti', 'bad bunny'],
  ['Chuyín - Tic Tic Tak', 'tic tic tak', 'chuyin'],
];

for (const [query, titleNeedle, whoNeedle] of REAL_QUERIES) {
  test(`búsqueda real: /play ${query}`, { timeout: 120_000 }, async () => {
    const found = await searchYouTubeCascade(query);
    assert.ok(found, `la cascata no encontró nada para "${query}"`);
    assert.ok(found?.id, 'sin id de video');
    assert.ok(
      normalizeSearchText(found?.title ?? '').includes(titleNeedle),
      `título "${found?.title}" no contiene "${titleNeedle}"`,
    );
    const who = normalizeSearchText(`${found?.uploader ?? ''} ${found?.channel ?? ''} ${found?.title ?? ''}`);
    assert.ok(who.includes(whoNeedle), `ni canal ni título mencionan "${whoNeedle}" en "${found?.title}"`);
    assert.ok(coverUrlFor(found)?.includes(found.id));
  });
}

test('búsqueda real: variante sin acentos también encuentra', { timeout: 120_000 }, async () => {
  const found = await searchYouTubeMany('Chuyin Tic Tic Tak', 3);
  assert.ok(found.length > 0);
  assert.ok(found.some((r) => r.id === '1ZVHDPqs1tg'));
});

test('búsqueda real: portada hqdefault descarga de i.ytimg.com', { timeout: 60_000 }, async () => {
  const file = await downloadThumbnail('https://i.ytimg.com/vi/wOjzo02Tmck/hqdefault.jpg', TMP);
  assert.ok(file && fs.existsSync(file) && fs.statSync(file).size > 1024);
});
