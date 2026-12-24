import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  fetchGifUrlFromApi,
  fetchGifUrl,
  downloadGifBuffer,
  getGif,
  getEventGif,
  replyWithGif,
  sendGifMessage,
  setGifCacheDir,
  getGifCacheDir,
  pruneGifCache,
  EVENT_GIFS,
  GIF_CACHE_MAX_FILES,
  type GifPair,
} from '../src/media/gifs';
import { downloadGif } from '../src/interactions/gif';
import { getAction } from '../src/interactions/actions';
import type { CommandContext } from '../src/types';

/* GIF falso pero con contenido real (>1000 bytes, cabecera GIF89a). */
const FAKE_GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(2000, 0x21)]);
const FAKE_GIF_2 = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(1500, 0x42)]);

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer,
  } as Response;
}

function gifResponse(buf: Buffer, contentType = 'image/gif'): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': contentType }),
    json: async () => ({}),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  } as Response;
}

function failingFetch(): typeof fetch {
  return (async () => {
    throw new Error('red caída');
  }) as typeof fetch;
}


/** Fake fetch que distingue llamada a la API (JSON) de descarga del GIF. */
function apiFetch(jsonBody: (url: string) => unknown): typeof fetch {
  return (async (url: string) => {
    if (url.endsWith('.gif')) return gifResponse(FAKE_GIF);
    return jsonResponse(jsonBody(url));
  }) as typeof fetch;
}

const PAIR: GifPair = {
  primary: { api: 'nekos', category: 'kiss' },
  fallback: { api: 'otaku', category: 'kiss' },
};

let cacheDir: string;

test.before(() => {
  cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-gifs-test-'));
  setGifCacheDir(cacheDir);
});

test.after(() => {
  setGifCacheDir(null);
  fs.rmSync(cacheDir, { recursive: true, force: true });
});

test('nekos.best: parsea results[0].url', async () => {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    return jsonResponse({ results: [{ url: 'https://nekos.best/api/v2/kiss/abc.gif' }] });
  }) as typeof fetch;
  const url = await fetchGifUrlFromApi('nekos', 'kiss', f);
  assert.equal(url, 'https://nekos.best/api/v2/kiss/abc.gif');
  assert.equal(calls[0], 'https://nekos.best/api/v2/kiss');
});

test('otakugifs: parsea url directo', async () => {
  const f = (async () => jsonResponse({ url: 'https://cdn.otakugifs.xyz/gifs/kiss/x.gif' })) as typeof fetch;
  const url = await fetchGifUrlFromApi('otaku', 'kiss', f);
  assert.equal(url, 'https://cdn.otakugifs.xyz/gifs/kiss/x.gif');
});

test('fetchGifUrl: respaldo otakugifs cuando nekos falla', async () => {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    if (url.includes('nekos.best')) return jsonResponse({}, false);
    return jsonResponse({ url: 'https://cdn.otakugifs.xyz/gifs/kiss/y.gif' });
  }) as typeof fetch;
  const url = await fetchGifUrl(PAIR, f);
  assert.equal(url, 'https://cdn.otakugifs.xyz/gifs/kiss/y.gif');
  assert.equal(calls.length, 2);
  assert.equal(await fetchGifUrl(PAIR, failingFetch()), null);
});

test('downloadGifBuffer: solo acepta imagen con contenido real', async () => {
  const ok = (async () => gifResponse(FAKE_GIF)) as typeof fetch;
  const buf = await downloadGifBuffer('https://x/y.gif', ok);
  assert.ok(buf && buf.length > 1000 && buf.subarray(0, 6).toString() === 'GIF89a');

  const html = (async () => gifResponse(Buffer.from('<html>'), 'text/html')) as typeof fetch;
  assert.equal(await downloadGifBuffer('https://x/y.gif', html), null);

  const tiny = (async () => gifResponse(Buffer.from('GIF89a'))) as typeof fetch;
  assert.equal(await downloadGifBuffer('https://x/y.gif', tiny), null);

  assert.equal(await downloadGifBuffer('https://x/y.gif', failingFetch()), null);
});

test('getGif: descarga, guarda en caché y reutiliza sin volver a la red', async () => {
  let calls = 0;
  const f = apiFetch(() => ({ results: [{ url: 'https://nekos.best/api/v2/kiss/k1.gif' }] }));
  const countingF = (async (url: string) => { calls += 1; return f(url); }) as typeof fetch;
  const first = await getGif(PAIR, { fetchImpl: countingF });
  assert.ok(first && first.equals(FAKE_GIF));
  assert.equal(calls, 2, 'una llamada a la API + una descarga');
  assert.equal(fs.readdirSync(getGifCacheDir()).length, 1, 'el GIF quedó en data/gif-cache');

  const second = await getGif(PAIR, { fetchImpl: failingFetch() });
  assert.ok(second && second.equals(FAKE_GIF), 'segunda llamada sale del caché sin red');
  assert.equal(calls, 2, 'no hubo más llamadas a la red');
});

test('getGif: con la red caída usa el caché vencido antes de rendirse', async () => {
  const dir = getGifCacheDir();
  const stale = path.join(dir, 'nekos-sleep-stale1234.gif');
  fs.writeFileSync(stale, FAKE_GIF_2);
  const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
  fs.utimesSync(stale, new Date(old), new Date(old));
  const buf = await getGif(
    { primary: { api: 'nekos', category: 'sleep' }, fallback: { api: 'otaku', category: 'sleep' } },
    { fetchImpl: failingFetch() },
  );
  assert.ok(buf && buf.equals(FAKE_GIF_2), 'GIF vencido en caché salva el comando');
  assert.equal(await getGif(
    { primary: { api: 'nekos', category: 'dance' }, fallback: { api: 'otaku', category: 'dance' } },
    { fetchImpl: failingFetch() },
  ), null, 'sin caché y sin red: null, nunca texto fingiendo GIF');
});

test('pruneGifCache: no deja pasar del máximo de archivos', () => {
  const dir = getGifCacheDir();
  for (let i = 0; i < GIF_CACHE_MAX_FILES + 10; i++) {
    fs.writeFileSync(path.join(dir, `nekos-wave-prune${i}.gif`), FAKE_GIF);
  }
  pruneGifCache();
  const count = fs.readdirSync(dir).filter((f) => f.endsWith('.gif')).length;
  assert.ok(count <= GIF_CACHE_MAX_FILES, `quedaron ${count} archivos, máx. ${GIF_CACHE_MAX_FILES}`);
});

test('interacciones: downloadGif de /beso devuelve GIF real (vía src/media/gifs)', async () => {
  const action = getAction('beso');
  assert.ok(action, 'la acción /beso existe');
  const f = apiFetch(() => ({ results: [{ url: 'https://nekos.best/api/v2/kiss/b1.gif' }] }));
  const buf = await downloadGif(action, { fetchImpl: f, useCache: false });
  assert.ok(buf && buf.length > 1000);
});

test('EVENT_GIFS: victoria, derrota, bienvenida y despedida tienen par válido', () => {
  for (const kind of ['win', 'lose', 'welcome', 'goodbye', 'celebrate', 'sad', 'happy'] as const) {
    const pair = EVENT_GIFS[kind];
    assert.ok(pair.primary.category.length > 0 && pair.fallback.category.length > 0, kind);
    assert.ok(['nekos', 'otaku'].includes(pair.primary.api));
  }
});

/** Contexto falso: captura GIFs enviados y textos. */
function makeCtx() {
  const sent: { video?: Buffer; caption?: string; gifPlayback?: boolean }[] = [];
  const replies: string[] = [];
  const sock = {
    sendMessage: async (_chatId: string, content: { video?: Buffer; caption?: string; gifPlayback?: boolean }) => {
      sent.push(content);
      return {} as never;
    },
  };
  const ctx = {
    sock,
    chatId: '111@g.us',
    msg: {},
    reply: async (text: string) => {
      replies.push(text);
    },
  } as unknown as CommandContext;
  return { ctx, sent, replies };
}

test('replyWithGif: con GIF manda video gifPlayback con el texto de pie', async () => {
  const { ctx, sent, replies } = makeCtx();
  const f = apiFetch(() => ({ results: [{ url: 'https://nekos.best/api/v2/happy/w1.gif' }] }));
  const ok = await replyWithGif(ctx, 'win', 'ganaste +50 🪙', { fetchImpl: f, useCache: false });
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].gifPlayback, true);
  assert.equal(sent[0].caption, 'ganaste +50 🪙');
  assert.ok(sent[0].video && sent[0].video.length > 1000, 'el video es un GIF real');
  assert.equal(replies.length, 0, 'no se manda el texto aparte');
});

test('replyWithGif: sin GIF (red caída, caché vacío) responde solo el texto', async () => {
  const { ctx, sent, replies } = makeCtx();
  const ok = await replyWithGif(ctx, 'lose', 'perdiste -50 🪙', { fetchImpl: failingFetch(), useCache: false });
  assert.equal(ok, false);
  assert.equal(sent.length, 0, 'no se mandó ningún GIF falso');
  assert.deepEqual(replies, ['perdiste -50 🪙']);
});

test('sendGifMessage: manda el GIF de bienvenida y nunca lanza', async () => {
  const sent: { video?: Buffer; gifPlayback?: boolean }[] = [];
  const sock = {
    sendMessage: async (_chatId: string, content: { video?: Buffer; gifPlayback?: boolean }) => {
      sent.push(content);
      return {} as never;
    },
  } as unknown as Parameters<typeof sendGifMessage>[0];
  const f = apiFetch(() => ({ results: [{ url: 'https://nekos.best/api/v2/wave/wv.gif' }] }));
  assert.equal(await sendGifMessage(sock, '111@g.us', 'welcome', { fetchImpl: f, useCache: false }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].gifPlayback, true);
  assert.equal(await sendGifMessage(sock, '111@g.us', 'welcome', { fetchImpl: failingFetch(), useCache: false }), false);
  assert.equal(sent.length, 1, 'sin GIF no se manda nada');
});

test('getEventGif: victoria usa happy/celebrate y derrota usa cry', async () => {
  const seen: string[] = [];
  const f = (async (url: string) => {
    seen.push(url);
    if (url.endsWith('.gif')) return gifResponse(FAKE_GIF);
    const cat = url.split('/').pop() ?? '';
    return jsonResponse({ results: [{ url: `https://nekos.best/api/v2/${cat}/e.gif` }] });
  }) as typeof fetch;
  assert.ok(await getEventGif('win', { fetchImpl: f, useCache: false }));
  assert.ok(seen.some((u) => u.endsWith('/happy')), 'victoria pide happy');
  seen.length = 0;
  assert.ok(await getEventGif('lose', { fetchImpl: f, useCache: false }));
  assert.ok(seen.some((u) => u.endsWith('/cry')), 'derrota pide cry');
});
