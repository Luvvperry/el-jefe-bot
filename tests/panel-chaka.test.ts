import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase, setGroupEnabled } from '../src/database';
import { redeemArcadeCode } from '../src/database/lote4';
import { ARCADE_GAMES, arcadeGame, creditsForScore } from '../src/social/arcade';
import { createPanel } from '../src/panel/server';
import { loadConfig, type BotConfig } from '../src/config';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chaka-panel-'));
const USER = '5219998887777@s.whatsapp.net';
const GROUP = '120363999888777@g.us';

function freshDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(TMP, 'db-'));
  return openDatabase(dir);
}

function panelConfig(): BotConfig {
  return { ...loadConfig(), panelPassword: 'chaka-test', panelPort: 0, dataDir: TMP };
}

async function startTestPanel(db: ReturnType<typeof openDatabase>): Promise<{ base: string; close: () => Promise<void> }> {
  const app = createPanel(panelConfig(), db, false);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

const AUTH = `Basic ${Buffer.from('admin:chaka-test').toString('base64')}`;
const NEW_GAMES = ['memoria', 'culebrita', 'quiz', 'atrapa'] as const;
const ALL_GAMES = ['carrera', 'aterriza', 'prisma', 'ritmo', 'rebote', ...NEW_GAMES];

test('chaka-panel: rebrand — las páginas del panel dicen CHAKA BOT y ya no EL JEFE', async () => {
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    for (const p of ['/', '/comandos', '/estadisticas']) {
      const r = await fetch(base + p, { headers: { Authorization: AUTH } });
      assert.equal(r.status, 200, `${p} con auth debería ser 200`);
      const html = await r.text();
      assert.ok(html.includes('CHAKA BOT'), `${p} debería mencionar CHAKA BOT`);
      assert.ok(!html.includes('EL JEFE'), `${p} ya no debería mencionar EL JEFE`);
    }
    // Sin auth: 401 en las páginas del panel.
    for (const p of ['/', '/comandos', '/estadisticas', '/api/status', '/api/arcade/games']) {
      assert.equal((await fetch(base + p)).status, 401, `${p} sin auth debería ser 401`);
    }
    // La página inicial trae la sección de juegos web.
    const home = await (await fetch(base + '/', { headers: { Authorization: AUTH } })).text();
    assert.ok(home.includes('Juegos web del Bazar Neón'), 'la página inicial lista los juegos web');
    assert.ok(home.includes('games-grid'), 'la página inicial tiene el grid de juegos');
    // /healthz sigue público.
    assert.equal((await fetch(base + '/healthz')).status, 200);
  } finally {
    await close();
    db.close();
  }
});

test('chaka-panel: /api/arcade/games lista los 9 juegos, incluidos los 4 nuevos', async () => {
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    const games = (await (await fetch(base + '/api/arcade/games', { headers: { Authorization: AUTH } })).json()) as {
      id: string;
      name: string;
      maxCredits: number;
    }[];
    assert.equal(games.length, 9);
    assert.equal(ARCADE_GAMES.length, 9);
    for (const id of ALL_GAMES) {
      assert.ok(games.some((g) => g.id === id), `falta el juego ${id} en /api/arcade/games`);
      assert.ok(arcadeGame(id), `arcadeGame(${id}) debería existir`);
    }
    for (const g of games) {
      assert.ok(g.maxCredits >= 250 && g.maxCredits <= 300, `${g.id}: tope de créditos 250–300`);
    }
  } finally {
    await close();
    db.close();
  }
});

test('chaka-panel: reglas de premio de los juegos nuevos (topes y anti-trampa)', () => {
  for (const id of NEW_GAMES) {
    const g = arcadeGame(id);
    assert.ok(g);
    assert.equal(creditsForScore(g, 0), null, `${id}: puntaje 0 se rechaza`);
    assert.equal(creditsForScore(g, g.maxScore + 1), null, `${id}: puntaje imposible se rechaza`);
    assert.equal(creditsForScore(g, g.maxScore), g.maxCredits, `${id}: puntaje máximo = tope`);
    assert.ok(creditsForScore(g, 1) !== null, `${id}: puntaje mínimo vale créditos`);
  }
});

test('chaka-panel: páginas de los juegos nuevos y viejos responden 200; el hub los lista a todos', async () => {
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    for (const id of ALL_GAMES) {
      const r = await fetch(base + `/arcade/${id}`);
      assert.equal(r.status, 200, `/arcade/${id} debería ser 200`);
      const html = await r.text();
      const game = arcadeGame(id);
      assert.ok(game);
      assert.ok(html.includes(game.title), `/arcade/${id} debería mostrar su título`);
      assert.ok(html.includes('finish('), `/arcade/${id} debería llamar a finish(puntaje)`);
      assert.ok(html.includes('CHAKA BOT'), `/arcade/${id} debería llevar la marca CHAKA BOT`);
      assert.ok(!html.includes('EL JEFE'), `/arcade/${id} ya no debería mencionar EL JEFE`);
    }
    assert.equal((await fetch(base + '/arcade/noexiste')).status, 404);

    // El hub lista los 9 juegos con sus nombres.
    const hub = await (await fetch(base + `/arcade?group=${encodeURIComponent(GROUP)}&user=${encodeURIComponent(USER)}`)).text();
    for (const id of ALL_GAMES) {
      const game = arcadeGame(id);
      assert.ok(game);
      assert.ok(hub.includes(game.name), `el hub debería listar ${game.name}`);
    }

    // La Torre, Ciudad y Arena siguen vivas y con la marca nueva.
    for (const p of [
      `/torre?group=${encodeURIComponent(GROUP)}&user=${encodeURIComponent(USER)}`,
      `/ciudad?group=${encodeURIComponent(GROUP)}`,
      `/arena?group=${encodeURIComponent(GROUP)}`,
    ]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, `${p} debería ser 200`);
      const html = await r.text();
      assert.ok(html.includes('CHAKA BOT'), `${p} debería mencionar CHAKA BOT`);
      assert.ok(!html.includes('EL JEFE'), `${p} ya no debería mencionar EL JEFE`);
    }
    // La Ciudad lista los juegos nuevos en el Bazar.
    const ciudad = await (await fetch(base + `/ciudad?group=${encodeURIComponent(GROUP)}`)).text();
    for (const name of ['Memoria Chaka', 'Culebrita', 'Quiz Chaka', 'Atrapa Tacos']) {
      assert.ok(ciudad.includes(name), `la Ciudad debería listar ${name} en el Bazar`);
    }
  } finally {
    await close();
    db.close();
  }
});

test('chaka-panel: /api/arcade/finish genera código cobrable para los juegos nuevos', async () => {
  const db = freshDb();
  setGroupEnabled(db, GROUP, true);
  const { base, close } = await startTestPanel(db);
  try {
    const scores: Record<(typeof NEW_GAMES)[number], number> = { memoria: 60, culebrita: 150, quiz: 80, atrapa: 200 };
    for (const id of NEW_GAMES) {
      const r = await fetch(base + '/api/arcade/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: id, group: GROUP, user: USER, score: scores[id] }),
      });
      assert.equal(r.status, 200, `finish de ${id} debería ser 200`);
      const data = (await r.json()) as { code: string; credits: number; score: number; game: string };
      assert.match(data.code, /^CHAKA-[A-Z0-9]{6}$/);
      assert.equal(data.game, id);
      assert.equal(data.score, scores[id]);
      assert.equal(data.credits, creditsForScore(arcadeGame(id)!, scores[id]));
      // El código se cobra una sola vez y solo por su dueño.
      const ok = redeemArcadeCode(db, data.code, USER, GROUP);
      assert.equal(ok.ok, true, `el código de ${id} debería cobrarse`);
      const twice = redeemArcadeCode(db, data.code, USER, GROUP);
      assert.equal(twice.ok, false, 'el código no se cobra dos veces');
    }
    // Puntaje imposible o cero se rechaza.
    for (const bad of [0, -5, 99999]) {
      const r = await fetch(base + '/api/arcade/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: 'quiz', group: GROUP, user: USER, score: bad }),
      });
      assert.equal(r.status, 400, `puntaje ${bad} debería ser 400`);
    }
    // Juego inexistente se rechaza.
    const r = await fetch(base + '/api/arcade/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: 'noexiste', group: GROUP, user: USER, score: 10 }),
    });
    assert.equal(r.status, 400);
  } finally {
    await close();
    db.close();
  }
});

test('chaka-panel: toggles por grupo siguen funcionando tras el rebrand', async () => {
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    const h = { Authorization: AUTH, 'Content-Type': 'application/json' };
    const gid = '120363777@g.us';
    let r = await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands/dado/toggle`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ disabled: true }),
    });
    assert.equal(r.status, 200);
    const listed = (await (await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands`, { headers: { Authorization: AUTH } })).json()) as {
      disabled: string[];
    };
    assert.deepEqual(listed.disabled, ['dado']);
    // /activar sigue protegido.
    r = await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands/activar/toggle`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ disabled: true }),
    });
    assert.equal(r.status, 400);
    // Volver a prender.
    r = await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands/dado/toggle`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ disabled: false }),
    });
    assert.equal(r.status, 200);
    const listed2 = (await (await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands`, { headers: { Authorization: AUTH } })).json()) as {
      disabled: string[];
    };
    assert.deepEqual(listed2.disabled, []);
  } finally {
    await close();
    db.close();
  }
});

test('chaka-panel: /api/decrypt-diag mostra as falhas de descriptografia por grupo', async () => {
  const { recordDecryptFailure, getDecryptStats } = await import('../src/bot/decrypt-diag');
  const before = getDecryptStats().total;
  recordDecryptFailure('120363431708236290@g.us', 'no sender key record');
  recordDecryptFailure('120363431708236290@g.us', 'no sender key record');
  recordDecryptFailure('120363000000001@g.us', 'NO_SESSION');
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    // Sem auth: 401.
    assert.equal((await fetch(base + '/api/decrypt-diag')).status, 401);
    const r = await fetch(base + '/api/decrypt-diag', { headers: { Authorization: AUTH } });
    assert.equal(r.status, 200);
    const d = (await r.json()) as { total: number; byGroup: { groupId: string; count: number; lastAt: number }[]; lastError: string | null };
    assert.ok(d.total >= before + 3, `total deve incluir as 3 falhas registradas (antes ${before}, agora ${d.total})`);
    const top = d.byGroup.find((g) => g.groupId === '120363431708236290@g.us');
    assert.ok(top && top.count >= 2, 'o grupo 120363431708236290@g.us aparece com ao menos 2 falhas');
    assert.ok(top && top.lastAt > 0, 'última ocorrência registrada');
    assert.ok(d.lastError, 'último erro registrado');
    // O painel traz a seção de descriptografia.
    const home = await (await fetch(base + '/', { headers: { Authorization: AUTH } })).text();
    assert.ok(home.includes('no se desencriptaron'), 'o painel tem a seção de descriptografia');
    assert.ok(home.includes('decrypt-diag'), 'o painel consulta /api/decrypt-diag');
  } finally {
    await close();
    db.close();
  }
});
