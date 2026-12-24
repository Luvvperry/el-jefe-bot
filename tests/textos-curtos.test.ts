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
  assert.ok(menu.length <= 700, `menu inicial com ${menu.length} caracteres`);
  assert.ok(menu.split('\n').length <= 30, `menu inicial com ${menu.split('\n').length} linhas`);
  assert.match(menu, /309 comandos/);
  // Seção FMA "Economía" removida na rodada urgente (tapava a categoria
  // economia de 29 comandos): economia agora é "Dinero rápido" + "Banco y mercado".
  assert.ok(!menu.includes('Economía (2)'), 'a seção FMA Economía foi removida');
  assert.match(menu, /Dinero rápido \(13\)/);
  assert.match(menu, /Banco y mercado \(4\)/);
  assert.match(menu, /Interacciones \(98\)/);
  assert.match(menu, /Juegos en el chat \(28\)/);
  assert.ok(!menu.includes('/trabajar'), 'o menu inicial não deve listar comandos');
  assert.ok(!menu.includes('/ahorcado'), 'o menu inicial não deve listar comandos');
  db.close();
});

test('textos-curtos: /menu <categoria> lista só aquela categoria, paginado', async () => {
  const db = tempDb();
  // /menu admin usa a vista de categoria (não há seção FMA chamada "admin").
  const [adm] = await run('menu', db, ['admin']);
  assert.ok(adm.includes('/ban'), '/menu admin deve listar /ban');
  assert.ok(!adm.includes('/ahorcado'), '/menu admin não deve listar comandos de juegos');
  assert.ok(!adm.includes('/beso'), '/menu admin não deve listar comandos de interacciones');
  assert.ok(adm.split('\n').length <= 30, `/menu admin com ${adm.split('\n').length} linhas`);
  // admin tem 45 comandos: /warn (alfabeticamente no fim) cai na página 2.
  const [adm2] = await run('menu', db, ['admin', '2']);
  assert.ok(adm2.includes('/warn'), '/menu admin 2 deve listar /warn');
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
  // NOTA: /menu economía cai na seção FMA "Economía" (não na categoria):
  // a seção só tem /registro — a categoria economia (29 comandos) fica
  // escondida atrás da seção. O acento funciona (acha a seção), mas o
  // dono de general.ts precisa resolver essa sombra. Ver relatório enxuto.
  const [eco] = await run('menu', db, ['economía']);
  assert.ok(eco.includes('/registro'), '/menu economía (com acento) deve achar a seção Economía');
  const [bad] = await run('menu', db, ['noexiste']);
  assert.equal(bad.split('\n').length, 1, 'erro de categoria deve ter 1 linha');
  assert.match(bad, /no existe/);
  db.close();
});

test('textos-curtos: os 309 comandos continuam registrados', () => {
  assert.equal(commandCount(), 309);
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

test('textos-curtos: /economia foi removido na auditoria enxuta (duplicado de /banco)', async () => {
  assert.equal(getCommand('economia'), undefined);
  assert.ok(getCommand('banco'), '/banco segue como o comando da carteira/bóveda');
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
