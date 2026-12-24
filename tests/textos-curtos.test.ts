import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase, addCredits } from '../src/database';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';
import { loadConfig } from '../src/config';
import type { CommandContext } from '../src/types';

registerAllCommands();

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-textos-curtos-'));
  return openDatabase(dir);
}

const U1 = '5210000000101@s.whatsapp.net';
const U2 = '5210000000102@s.whatsapp.net';
const G1 = '111111@g.us';

function makeCtx(db: ReturnType<typeof openDatabase>, opts: Partial<CommandContext> & { args?: string[]; text?: string; senderJid?: string } = {}): { ctx: CommandContext; replies: string[] } {
  const replies: string[] = [];
  const config = loadConfig();
  const ctx = {
    sock: {},
    db,
    ai: null,
    config,
    msg: { key: { id: 'test', remoteJid: G1 } },
    chatId: G1,
    groupId: G1,
    isGroup: true,
    senderJid: opts.senderJid ?? U1,
    senderName: 'Compa Test',
    isSenderAdmin: false,
    isBotAdmin: false,
    botJid: '56950413449@s.whatsapp.net',
    args: opts.args ?? [],
    text: opts.text ?? '',
    mentionedJids: opts.mentionedJids ?? [],
    quoted: null,
    reply: async (t: string) => {
      replies.push(t);
    },
    send: async (t: string) => {
      replies.push(t);
    },
  } as unknown as CommandContext;
  return { ctx, replies };
}

async function run(name: string, db: ReturnType<typeof openDatabase>, args: string[] = [], text = '', mentionedJids: string[] = []): Promise<string[]> {
  const cmd = getCommand(name);
  assert.ok(cmd, `/${name} no registrado`);
  const { ctx, replies } = makeCtx(db, {});
  const c2 = { ...ctx, args, text, mentionedJids, reply: async (t: string) => { replies.push(t); }, send: async (t: string) => { replies.push(t); } } as unknown as CommandContext;
  await cmd!.handler(c2);
  return replies;
}

/* ---------------- /menu compacto ---------------- */

test('textos-curtos: /menu inicial cabe numa tela (curto, só categorias)', async () => {
  const db = tempDb();
  const [menu] = await run('menu', db);
  assert.ok(menu.length <= 400, `menu inicial com ${menu.length} caracteres (antes: 25425)`);
  assert.ok(menu.split('\n').length <= 20, `menu inicial com ${menu.split('\n').length} linhas`);
  assert.match(menu, /323 comandos/);
  assert.match(menu, /economía \(30\)/);
  assert.match(menu, /interacciones \(98\)/);
  assert.match(menu, /admin \(49\)/);
  assert.ok(!menu.includes('/trabajar'), 'o menu inicial não deve listar comandos');
  assert.ok(!menu.includes('/ahorcado'), 'o menu inicial não deve listar comandos');
  db.close();
});

test('textos-curtos: /menu <categoria> lista só aquela categoria, paginado', async () => {
  const db = tempDb();
  const [eco] = await run('menu', db, ['economia']);
  assert.ok(eco.includes('/apostar'), '/menu economia deve listar /apostar');
  assert.ok(!eco.includes('/ahorcado'), '/menu economia não deve listar comandos de juegos');
  assert.ok(!eco.includes('/beso'), '/menu economia não deve listar comandos de interacciones');
  assert.ok(eco.split('\n').length <= 30, `/menu economia com ${eco.split('\n').length} linhas`);
  // economia tem 30 comandos: /trabajar (alfabeticamente no fim) cai na página 2.
  const [eco2] = await run('menu', db, ['economia', '2']);
  assert.ok(eco2.includes('/trabajar'), '/menu economia 2 deve listar /trabajar');
  // interacciones tem 98 comandos: página 1 e 2 são diferentes.
  const [p1] = await run('menu', db, ['interacciones']);
  const [p2] = await run('menu', db, ['interacciones', '2']);
  assert.notEqual(p1, p2, 'páginas 1 e 2 de interacciones devem diferir');
  assert.match(p1, /pág\. 1\/4/);
  assert.match(p2, /pág\. 2\/4/);
  db.close();
});

test('textos-curtos: /menu aceita categoria com acento e rejeita categoria inexistente em 1 linha', async () => {
  const db = tempDb();
  const [eco] = await run('menu', db, ['economía', '2']);
  assert.ok(eco.includes('/trabajar'), '/menu economía (com acento) deve funcionar');
  const [bad] = await run('menu', db, ['noexiste']);
  assert.equal(bad.split('\n').length, 1, 'erro de categoria deve ter 1 linha');
  assert.match(bad, /no existe/);
  db.close();
});

test('textos-curtos: os 323 comandos continuam registrados', () => {
  assert.equal(commandCount(), 323);
});

/* ---------------- respostas curtas: economia ---------------- */

test('textos-curtos: /trabajar responde em 1 linha com valor e saldo', async () => {
  const db = tempDb();
  const [r] = await run('trabajar', db);
  assert.equal(r.split('\n').length, 1, `trabajar com ${r.split('\n').length} linhas: ${r}`);
  assert.ok(r.length <= 120, `trabajar com ${r.length} caracteres`);
  assert.match(r, /\+\d+ 🪙/);
  assert.match(r, /saldo: \d+/);
  db.close();
});

test('textos-curtos: /economia mantém o formato /trabajar — listo e fica curto', async () => {
  const db = tempDb();
  const [r] = await run('economia', db);
  assert.match(r, /\/trabajar — pronto/);
  assert.ok(r.length <= 500, `/economia com ${r.length} caracteres`);
  assert.ok(!r.includes('Usa /registro para ver'), 'sem parágrafo de explicação no /economia');
  db.close();
});

test('textos-curtos: /apostar, /banco e /blackjack curtos', async () => {
  const db = tempDb();
  addCredits(db, U1, 500);
  const [uso] = await run('apostar', db, []);
  assert.equal(uso.split('\n').length, 1, `uso de /apostar com ${uso.split('\n').length} linhas`);
  const [banco] = await run('banco', db);
  assert.ok(banco.split('\n').length <= 3, `/banco com ${banco.split('\n').length} linhas`);
  assert.match(banco, /cartera: 500/);
  const [bj] = await run('blackjack', db, ['50'], '50');
  assert.ok(bj.split('\n').length <= 2, `/blackjack com ${bj.split('\n').length} linhas`);
  assert.match(bj, /🪙/); // aposta ou prêmio (21 natural paga 2.5x, sem o valor da aposta)
  db.close();
});

test('textos-curtos: /transferir e /diario curtos, com valores', async () => {
  const db = tempDb();
  addCredits(db, U1, 500);
  const [uso] = await run('transferir', db, []);
  assert.equal(uso.split('\n').length, 1, `uso de /transferir com ${uso.split('\n').length} linhas`);
  const [ok] = await run('transferir', db, ['50'], '50', [U2]);
  assert.ok(ok.split('\n').length <= 2, `/transferir ok com ${ok.split('\n').length} linhas`);
  assert.match(ok, /50 🪙/);
  const [diario] = await run('diario', db);
  assert.ok(diario.split('\n').length <= 2, `/diario com ${diario.split('\n').length} linhas`);
  assert.match(diario, /saldo:/);
  db.close();
});

/* ---------------- respostas curtas: general ---------------- */

test('textos-curtos: /ayuda, /ping e /info curtos', async () => {
  const db = tempDb();
  const [ayuda] = await run('ayuda', db);
  assert.ok(ayuda.split('\n').length <= 3, `/ayuda com ${ayuda.split('\n').length} linhas`);
  const [ping] = await run('ping', db);
  assert.equal(ping.split('\n').length, 1, `/ping com ${ping.split('\n').length} linhas`);
  const [info] = await run('info', db);
  assert.ok(info.split('\n').length <= 4, `/info com ${info.split('\n').length} linhas`);
  db.close();
});
