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
import { sendPlayResult, searchYouTubeMusicMany, searchMusicFirst } from '../src/commands/musica';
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

test('sendPlayResult: UNA sola entrega — el audio lleva título, portada y enlace (nada de imagen aparte ni texto repetido)', async () => {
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
      { file: audioFile, title: 'Luis Miguel - La Incondicional', duration: 266 },
      {
        url: 'https://www.youtube.com/watch?v=wOjzo02Tmck',
        title: 'Luis Miguel - La Incondicional',
        coverUrl: `http://127.0.0.1:${port}/cover.jpg`,
      },
    );
    // Dos mensajes: el audio (con título, portada y enlace dentro) y los
    // botones Audio/Video del resultado, estilo FMA. Nada de imagen de
    // portada aparte ni texto repetido.
    assert.equal(sent.length, 2, `se esperaban 2 mensajes (audio + botones), llegaron ${sent.length}`);
    const msg = sent[0] as { audio: Buffer; fileName: string; contextInfo: { externalAdReply: { title: string; body: string; thumbnail?: Buffer; sourceUrl: string } } };
    assert.ok(Buffer.isBuffer(msg.audio));
    assert.equal(msg.fileName, 'Luis Miguel - La Incondicional.mp3');
    assert.ok(msg.contextInfo.externalAdReply.title.includes('La Incondicional'));
    assert.ok(msg.contextInfo.externalAdReply.body.includes('4:26'), `body: ${msg.contextInfo.externalAdReply.body}`);
    assert.equal(msg.contextInfo.externalAdReply.sourceUrl, 'https://www.youtube.com/watch?v=wOjzo02Tmck');
    assert.ok(Buffer.isBuffer(msg.contextInfo.externalAdReply.thumbnail));
    assert.ok((msg.contextInfo.externalAdReply.thumbnail?.length ?? 0) > 1024);
    const btns = sent[1] as { replyButtons: { body: string; buttons: { id: string; text: string }[] } };
    assert.ok(btns.replyButtons.body.includes('La Incondicional'));
    assert.deepEqual(
      btns.replyButtons.buttons.map((b) => b.text),
      ['🎧 Audio', '🎬 Video'],
    );
    assert.deepEqual(
      btns.replyButtons.buttons.map((b) => b.id),
      ['/play https://www.youtube.com/watch?v=wOjzo02Tmck', '/ytvideo https://www.youtube.com/watch?v=wOjzo02Tmck'],
    );
  } finally {
    server.close();
  }
});

test('sendPlayResult: sin portada, manda solo el audio (con título y enlace, sin miniatura)', async () => {
  const audioFile = path.join(TMP, 'fake2.mp3');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:a', 'libmp3lame', '-b:a', '128k', audioFile,
  ], { timeout: 30_000 });
  const sent: unknown[] = [];
  const ctx = fakeCtx(sent);
  await sendPlayResult(
    ctx,
    { file: audioFile, title: 'Dakiti', duration: null },
    { url: 'https://www.youtube.com/watch?v=TmKh7lAwnBI', title: 'Dakiti', coverUrl: null },
  );
  assert.equal(sent.length, 2, 'audio + botones');
  const msg = sent[0] as { audio: Buffer; contextInfo: { externalAdReply: { title: string; body: string; thumbnail?: Buffer; sourceUrl: string } } };
  assert.ok(Buffer.isBuffer(msg.audio));
  assert.equal(msg.contextInfo.externalAdReply.title, 'Dakiti');
  assert.equal(msg.contextInfo.externalAdReply.body, 'YouTube');
  assert.equal(msg.contextInfo.externalAdReply.thumbnail, undefined);
  assert.equal(msg.contextInfo.externalAdReply.sourceUrl, 'https://www.youtube.com/watch?v=TmKh7lAwnBI');
  const btns = sent[1] as { replyButtons: { buttons: { id: string; text: string }[] } };
  assert.deepEqual(
    btns.replyButtons.buttons.map((b) => b.id),
    ['/play https://www.youtube.com/watch?v=TmKh7lAwnBI', '/ytvideo https://www.youtube.com/watch?v=TmKh7lAwnBI'],
  );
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

// --- YouTube Music: fuente del /play (la que el usuario cree que usaba el FMA). ---
// El prefijo ytsearchmusic NO existe en este yt-dlp; la búsqueda pasa por
// la URL de music.youtube.com. Verificado 2026-12-24: los 3 temas salen
// en primer lugar, solo música, en ~3 s.

test('búsqueda real YTM: music.youtube.com trae la canción entre los 10 primeros', { timeout: 60_000 }, async () => {
  for (const [query, needle] of [
    ['Luis Miguel - La Incondicional', 'incondicional'],
    ['Bad Bunny - Dakiti', 'dakiti'],
    ['Chuyín - Tic Tic Tak', 'tic tic tak'],
  ] as const) {
    const results = await searchYouTubeMusicMany(query, 10);
    assert.ok(results.length > 0, `YTM sin resultados para "${query}"`);
    // YTM reordena entre llamadas como YouTube y a veces pone otros temas
    // del artista antes del exacto (La Incondicional llegó #7 en 2026-12-24):
    // basta que esté entre los 10 primeros. El /play además cae para el
    // YouTube normal si el top 5 no trae nada parecido (searchMusicFirst).
    assert.ok(
      results.some((r) => normalizeSearchText(r.title ?? '').includes(needle)),
      `YTM top 10 sin "${query}": ${results.map((r) => r.title).join(' | ')}`,
    );
    assert.ok(results.some((r) => (r.webpage_url ?? '').includes('music.youtube.com')));
  }
});

test('búsqueda real YTM: searchMusicFirst prefiere YTM y cae para YouTube si no hay nada parecido', { timeout: 120_000 }, async () => {
  const music = await searchMusicFirst('Chuyín - Tic Tic Tak', 5);
  assert.ok(music.length > 0);
  assert.ok((music[0]?.webpage_url ?? '').includes('music.youtube.com'), `se esperaba YTM primero, salió ${music[0]?.webpage_url}`);
  // Una búsqueda que no es música no se pierde: cae para el YouTube normal.
  const notMusic = await searchMusicFirst('perritos graciosos', 5);
  assert.ok(notMusic.length > 0);
});
