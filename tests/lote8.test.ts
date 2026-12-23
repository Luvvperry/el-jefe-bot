import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase, addCredits, getCredits, setGroupEnabled, getCounter } from '../src/database';
import {
  addUserCard,
  findUserCardByName,
  findCharacter,
  userCardValue,
  upgradeCard,
  addCardXp,
} from '../src/database/cards';
import { awakenCard, awakenCardCost, setCommandDisabled, isCommandDisabled, listDisabledCommands, cleanTestData } from '../src/database/lote8';
import { CARD_MAX_LEVEL, MAX_AWAKENINGS } from '../src/data/characters';
import { getFragments, addFragments } from '../src/database/cards';
import { registerAllCommands, listCommands, commandCount, getCommand } from '../src/commands';
import { handleDespertar } from '../src/commands/cartas';
import { handleIncomingMessage } from '../src/events/message';
import { createPanel } from '../src/panel/server';
import { loadConfig, type BotConfig } from '../src/config';
import type { CommandContext } from '../src/types';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eljefe-lote8-'));
const USER = '5219998887777@s.whatsapp.net';
const GROUP = '120363999888777@g.us';

function freshDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(TMP, 'db-'));
  return openDatabase(dir);
}

function maxLevelCard(db: ReturnType<typeof openDatabase>): number {
  const ch = findCharacter(db, 'goku');
  assert.ok(ch, 'Goku tiene que estar en el catálogo');
  const id = addUserCard(db, USER, GROUP, ch.id);
  db.prepare('UPDATE user_cards SET level = 50, stars = 5 WHERE id = ?').run(id);
  return id;
}

function fakeCtx(db: ReturnType<typeof openDatabase>, text: string, replies: string[]): CommandContext {
  return {
    db,
    senderJid: USER,
    groupId: GROUP,
    text,
    reply: async (t: string) => {
      replies.push(t);
    },
  } as unknown as CommandContext;
}

test('lote8: /despertar sube una estrella a una carta al tope (Nv 50), cuesta y sube el valor', async () => {
  const db = freshDb();
  const cardId = maxLevelCard(db);
  addCredits(db, USER, 10_000);
  addFragments(db, USER, 500);
  const before = findUserCardByName(db, USER, GROUP, 'goku');
  assert.ok(before);
  assert.equal(before.level, CARD_MAX_LEVEL);
  const valueBefore = userCardValue(before);

  const replies: string[] = [];
  await handleDespertar(fakeCtx(db, 'goku', replies));
  assert.match(replies.join('\n'), /DESPERTÓ/);
  const after = findUserCardByName(db, USER, GROUP, 'goku');
  assert.ok(after);
  assert.equal(after.awakened, 1);
  assert.equal(after.stars, 6);
  assert.equal(after.level, CARD_MAX_LEVEL, 'el despertar no resetea el nivel');
  assert.ok(userCardValue(after) > valueBefore, 'el valor sube 25% por despertar');
  assert.equal(getCredits(db, USER), 10_000 - 500, '1er despertar: 500 créditos');
  assert.equal(getFragments(db, USER), 500 - 15, '1er despertar: 15 fragmentos');

  // El costo sube con cada despertar.
  assert.deepEqual(awakenCardCost(after), { credits: 1000, fragments: 30 });
  db.close();
});

test('lote8: /despertar exige Nv 50 y tiene tope de 3 despertares', async () => {
  const db = freshDb();
  const ch = findCharacter(db, 'goku');
  assert.ok(ch);
  const id = addUserCard(db, USER, GROUP, ch.id);
  addCredits(db, USER, 100_000);
  addFragments(db, USER, 1000);

  // Nv 1: no se puede despertar.
  const replies: string[] = [];
  await handleDespertar(fakeCtx(db, 'goku', replies));
  assert.match(replies.join('\n'), /todavía no está al tope/);

  // Nv 50: 3 despertares seguidos, el 4º se niega.
  db.prepare('UPDATE user_cards SET level = 50, stars = 5 WHERE id = ?').run(id);
  for (let i = 1; i <= MAX_AWAKENINGS; i++) {
    const r = awakenCard(db, id);
    assert.equal(r.ok, true, `despertar ${i} debería funcionar`);
    if (r.ok) assert.equal(r.card.awakened, i);
  }
  const fourth = awakenCard(db, id);
  assert.equal(fourth.ok, false);
  if (!fourth.ok) assert.equal(fourth.reason, 'max_awakened');
  const card = findUserCardByName(db, USER, GROUP, 'goku');
  assert.ok(card);
  assert.equal(card.stars, 8, 'tope de 8 estrellas (5 + 3 despertares)');
  db.close();
});

test('lote8: /mejorar y la aldea respetan el tope Nv 50', () => {
  const db = freshDb();
  const cardId = maxLevelCard(db);
  assert.equal(upgradeCard(db, cardId), null, '/mejorar no sube más allá de Nv 50');
  const res = addCardXp(db, cardId, 100_000);
  assert.equal(res.level, CARD_MAX_LEVEL);
  assert.equal(res.leveledUp, 0, 'la aldea no sube más allá de Nv 50');
  const card = findUserCardByName(db, USER, GROUP, 'goku');
  assert.ok(card);
  assert.equal(card.level, CARD_MAX_LEVEL);
  db.close();
});

test('lote8: toggles de comandos por grupo (panel) y protección de /activar', () => {
  const db = freshDb();
  assert.equal(isCommandDisabled(db, GROUP, 'dado'), false);
  assert.equal(setCommandDisabled(db, GROUP, 'dado', true), true);
  assert.equal(isCommandDisabled(db, GROUP, 'dado'), true);
  assert.deepEqual(listDisabledCommands(db, GROUP), ['dado']);
  assert.equal(setCommandDisabled(db, GROUP, 'dado', false), true);
  assert.equal(isCommandDisabled(db, GROUP, 'dado'), false);
  // /activar y /desactivar nunca se apagan (el grupo quedaría trabado).
  assert.equal(setCommandDisabled(db, GROUP, 'activar', true), false);
  assert.equal(setCommandDisabled(db, GROUP, 'desactivar', true), false);
  assert.equal(isCommandDisabled(db, GROUP, 'activar'), false);
  db.close();
});

test('lote8: limpieza de datos de prueba del Lote 4 (solo los identificadores exactos)', () => {
  const db = freshDb();
  db.prepare(
    "INSERT INTO arcade_codes (code, user_jid, group_id, game, score, credits, created_at) VALUES ('JEFE-FS3U5N', '521@test', '120363@test', 'carrera', 120, 120, '2026-12-23T21:54:26.386Z')",
  ).run();
  db.prepare(
    "INSERT INTO torre_progress (user_jid, group_id, piso, equipo, esencia, brasas, mana, best_piso, updated_at) VALUES ('521@test', '120363@test', 1, 1, 1, 0, 0, 1, '2026-12-23T21:54:26.397Z')",
  ).run();
  db.prepare("INSERT INTO users (jid, name, xp, level, credits, created_at, updated_at) VALUES ('521@test', NULL, 0, 1, 30, '2026-12-23T21:54:26.398Z', '2026-12-23T21:54:26.398Z')").run();
  // Un usuario real no se toca.
  db.prepare(
    "INSERT INTO arcade_codes (code, user_jid, group_id, game, score, credits, created_at) VALUES ('JEFE-REAL1', '5211112223333@s.whatsapp.net', '120363111@g.us', 'carrera', 50, 50, '2026-12-23T10:00:00.000Z')",
  ).run();

  const cleaned = cleanTestData(db);
  assert.deepEqual(cleaned, { arcadeCodes: 1, torreRows: 1, users: 1 });
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM arcade_codes WHERE code = 'JEFE-FS3U5N'").get() as { c: number }).c, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM torre_progress WHERE user_jid = '521@test'").get() as { c: number }).c, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM users WHERE jid = '521@test'").get() as { c: number }).c, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM arcade_codes WHERE code = 'JEFE-REAL1'").get() as { c: number }).c, 1, 'el código de un usuario real sigue ahí');
  // Idempotente: segunda pasada no borra nada.
  assert.deepEqual(cleanTestData(db), { arcadeCodes: 0, torreRows: 0, users: 0 });
  db.close();
});

test('lote8: registro final — 323 comandos, /despertar cuenta una vez (GIF + carta)', () => {
  registerAllCommands();
  assert.equal(commandCount(), 323, `Se esperaban 323 comandos, hay ${commandCount()}`);
  const names = listCommands().map((c) => c.name);
  assert.equal(names.filter((n) => n === 'despertar').length, 1, '/despertar aparece una sola vez en el registro');
  const despertar = getCommand('despertar');
  assert.ok(despertar);
  assert.match(despertar.description, /carta/, 'la descripción de /despertar menciona el despertar de cartas');
  assert.equal(despertar.category, 'interacciones');
});

test('lote8: /despertar registrado deriva a cartas con nombre y al GIF sin nombre', async () => {
  registerAllCommands();
  const db = freshDb();
  const cardId = maxLevelCard(db);
  void cardId;
  addCredits(db, USER, 10_000);
  addFragments(db, USER, 500);
  const def = getCommand('despertar');
  assert.ok(def);
  const replies: string[] = [];
  const ctx = {
    db,
    senderJid: USER,
    groupId: GROUP,
    isGroup: true,
    text: 'goku',
    args: ['goku'],
    mentionedJids: [],
    quoted: null,
    reply: async (t: string) => {
      replies.push(t);
    },
  } as unknown as CommandContext;
  await def.handler(ctx);
  assert.match(replies.join('\n'), /DESPERTÓ/, 'con nombre de carta, /despertar despierta la carta');
  const card = findUserCardByName(db, USER, GROUP, 'goku');
  assert.ok(card);
  assert.equal(card.awakened, 1);
  db.close();
});

function panelConfig(): BotConfig {
  return { ...loadConfig(), panelPassword: 'lote8-test', panelPort: 0, dataDir: TMP };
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

const AUTH = `Basic ${Buffer.from('admin:lote8-test').toString('base64')}`;

test('lote8: panel — rutas con auth 200, sin auth 401, toggle por grupo por API', async () => {
  const db = freshDb();
  const { base, close } = await startTestPanel(db);
  try {
    // Sin auth: 401.
    for (const p of ['/', '/comandos', '/estadisticas', '/api/status', '/api/commands']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 401, `${p} sin auth debería ser 401`);
    }
    const h = { Authorization: AUTH };
    for (const p of ['/', '/comandos', '/estadisticas']) {
      const r = await fetch(base + p, { headers: h });
      assert.equal(r.status, 200, `${p} con auth debería ser 200`);
      const html = await r.text();
      assert.ok(html.includes('EL JEFE'), `${p} debería mencionar EL JEFE`);
    }
    const cmds = (await (await fetch(base + '/api/commands', { headers: h })).json()) as { name: string }[];
    assert.equal(cmds.length, 323);
    assert.ok(cmds.some((c) => c.name === 'despertar'));

    // Toggle por API: apaga /dado en un grupo y lo vuelve a prender.
    const gid = '120363777@g.us';
    let r = await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands/dado/toggle`, {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabled: true }),
    });
    assert.equal(r.status, 200);
    const listed = (await (await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands`, { headers: h })).json()) as {
      disabled: string[];
    };
    assert.deepEqual(listed.disabled, ['dado']);
    // /activar está protegido por API también.
    r = await fetch(base + `/api/groups/${encodeURIComponent(gid)}/commands/activar/toggle`, {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabled: true }),
    });
    assert.equal(r.status, 400);

    // Páginas públicas de juegos (sin auth): piden parámetros, no contraseña.
    assert.equal((await fetch(base + '/arena?group=' + encodeURIComponent(gid))).status, 200);
    assert.equal((await fetch(base + '/arena')).status, 400);
    assert.equal((await fetch(base + '/ciudad?group=' + encodeURIComponent(gid))).status, 200);
    assert.equal((await fetch(base + '/ciudad')).status, 400);
    assert.equal((await fetch(base + '/torre')).status, 400);
    assert.equal((await fetch(base + '/arcade/carrera')).status, 200);
    assert.equal((await fetch(base + '/arcade/noexiste')).status, 404);

    // /api/status trae contadores persistentes, top XP y el JID del bot.
    const status = (await (await fetch(base + '/api/status', { headers: h })).json()) as {
      persistent: { messagesProcessed: number; commandsExecuted: number; stickersCreated: number; soundStickers: number };
      topXpUsers: unknown[];
      botJid: string | null;
      totalCommands: number;
    };
    assert.equal(status.totalCommands, 323);
    assert.ok('messagesProcessed' in status.persistent);
    assert.ok(Array.isArray(status.topXpUsers));
    assert.ok('botJid' in status);
  } finally {
    await close();
    db.close();
  }
});

test('lote8: router — comando apagado en el grupo responde que está desactivado; al prenderlo funciona', async () => {
  registerAllCommands();
  const db = freshDb();
  setGroupEnabled(db, GROUP, true);
  setCommandDisabled(db, GROUP, 'dado', true);

  const sent: string[] = [];
  const sock = {
    groupMetadata: async () => ({
      id: GROUP,
      subject: 'Grupo de prueba',
      participants: [{ id: USER, admin: 'admin' as const }],
    }),
    sendMessage: async (_chatId: string, content: { text?: string }) => {
      if (content.text) sent.push(content.text);
    },
  };
  const config: BotConfig = { ...loadConfig(), dataDir: TMP, tempDir: TMP };
  const botJid = '56950413449@s.whatsapp.net';
  const makeMsg = (id: string, text: string): Record<string, unknown> => ({
    key: { remoteJid: GROUP, participant: USER, id, fromMe: false },
    pushName: 'Tester',
    message: { conversation: text },
  });

  await handleIncomingMessage(
    { sock: sock as never, db, ai: null, config, botJid },
    makeMsg('lote8-m1', '/dado') as never,
  );
  assert.ok(sent.some((t) => /desactivado/.test(t)), `el bot debería avisar que /dado está desactivado, dijo: ${sent.join(' | ')}`);
  assert.equal(getCounter(db, 'commands_executed'), 0, 'el comando bloqueado no cuenta como ejecutado');

  // Al prenderlo, el mismo comando funciona.
  setCommandDisabled(db, GROUP, 'dado', false);
  sent.length = 0;
  await handleIncomingMessage(
    { sock: sock as never, db, ai: null, config, botJid },
    makeMsg('lote8-m2', '/dado') as never,
  );
  assert.ok(sent.length > 0, 'el bot debería responder al /dado prendido');
  assert.ok(!sent.some((t) => /desactivado/.test(t)));
  assert.equal(getCounter(db, 'commands_executed'), 1, 'el comando ejecutado cuenta en el contador persistente');
  assert.ok(getCounter(db, 'messages_processed') >= 2, 'los mensajes procesados cuentan en el contador persistente');
  db.close();
});
