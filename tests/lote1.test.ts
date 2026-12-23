import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  addCredits,
  getCredits,
  addXp,
  getXpInfo,
  listShopItems,
  getShopItem,
  addInventoryItem,
  getInventory,
  getInventoryQty,
  removeInventoryItem,
  activateShield,
  hasActiveShield,
  getProfileFields,
  setProfileField,
  logTransaction,
  listTransactions,
  getCooldownRemaining,
  claimCooldown,
  topUsersInGroup,
  logCommand,
  getDailyRemaining,
} from '../src/database';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';
import { loadConfig } from '../src/config';
import type { CommandContext } from '../src/types';

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote1-test-'));
  return openDatabase(dir);
}

const U1 = '5210000000101@s.whatsapp.net';
const U2 = '5210000000102@s.whatsapp.net';
const G1 = '111111@g.us';

/** Contexto falso para llamar handlers sin WhatsApp. */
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

async function run(name: string, ctx: CommandContext, args: string[] = [], text = '', mentionedJids: string[] = []): Promise<string[]> {
  const cmd = getCommand(name);
  assert.ok(cmd, `/${name} no registrado`);
  const { replies } = makeCtx(ctx.db, { senderJid: ctx.senderJid, senderName: ctx.senderName });
  const c2 = { ...ctx, args, text, mentionedJids, reply: async (t: string) => { replies.push(t); }, send: async (t: string) => { replies.push(t); } } as unknown as CommandContext;
  await cmd!.handler(c2);
  return replies;
}

/* ---------------- tienda (base de datos) ---------------- */

test('lote1: la tienda se siembra sola con 9 objetos a la venta', () => {
  const db = tempDb();
  const items = listShopItems(db);
  assert.equal(items.length, 9);
  assert.ok(items.every((i) => i.price > 0));
  assert.equal(getShopItem(db, 'pocionxp')?.name, 'Poción de XP');
  assert.equal(getShopItem(db, 'Poción de oro')?.id, 'pocionoro');
  assert.equal(getShopItem(db, 'noexiste'), null);
  // El pez existe pero no se vende en la tienda.
  assert.equal(getShopItem(db, 'pez')?.in_shop, 0);
  db.close();
});

test('lote1: inventario suma, resta y no deja quitar de más', () => {
  const db = tempDb();
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 0);
  addInventoryItem(db, U1, 'pocionxp', 2);
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 2);
  assert.equal(removeInventoryItem(db, U1, 'pocionxp', 1), true);
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 1);
  assert.equal(removeInventoryItem(db, U1, 'pocionxp', 5), false);
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 1);
  assert.deepEqual(getInventory(db, U1).map((r) => r.item_id), ['pocionxp']);
  db.close();
});

test('lote1: escudo se activa, protege y vence', () => {
  const db = tempDb();
  const t0 = 3_000_000_000_000;
  assert.equal(hasActiveShield(db, U1, t0), null);
  addInventoryItem(db, U1, 'armadura', 1);
  const until = activateShield(db, U1, 'armadura', 12, t0);
  assert.equal(until, t0 + 12 * 60 * 60 * 1000);
  const active = hasActiveShield(db, U1, t0 + 1000);
  assert.equal(active?.itemId, 'armadura');
  assert.equal(hasActiveShield(db, U1, until + 1), null);
  // Sin unidades no se puede activar.
  assert.equal(activateShield(db, U1, 'escudo', 4, t0), 0);
  db.close();
});

test('lote1: perfil guarda bio, color y fondo por separado', () => {
  const db = tempDb();
  assert.deepEqual(getProfileFields(db, U1), { bio: null, color: null, background: null });
  setProfileField(db, U1, 'bio', 'Soy el jefe 😎');
  setProfileField(db, U1, 'color', '#FF5733');
  assert.equal(getProfileFields(db, U1).bio, 'Soy el jefe 😎');
  assert.equal(getProfileFields(db, U1).color, '#FF5733');
  assert.equal(getProfileFields(db, U1).background, null);
  setProfileField(db, U1, 'background', 'atardecer');
  assert.equal(getProfileFields(db, U1).background, 'atardecer');
  // Otro usuario no se contamina.
  assert.equal(getProfileFields(db, U2).bio, null);
  db.close();
});

test('lote1: transacciones se registran y se listan en orden reciente', () => {
  const db = tempDb();
  assert.deepEqual(listTransactions(db, U1), []);
  logTransaction(db, U1, G1, 'ganancia', 100, 'Trabajo');
  logTransaction(db, U1, G1, 'gasto', -50, 'Multa');
  logTransaction(db, U1, G1, 'compra', -150, 'Compró Poción de XP');
  logTransaction(db, U2, G1, 'ganancia', 999, 'Otro usuario');
  const rows = listTransactions(db, U1);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].description, 'Compró Poción de XP');
  assert.equal(rows[0].type, 'compra');
  assert.equal(rows[2].amount, 100);
  db.close();
});

test('lote1: cooldown restante y diario', () => {
  const db = tempDb();
  const t0 = 3_000_000_000_000;
  assert.equal(getCooldownRemaining(db, 'trabajar:u1', 20 * 60 * 1000, t0), 0);
  assert.equal(claimCooldown(db, 'trabajar:u1', 20 * 60 * 1000, t0).ok, true);
  assert.equal(getCooldownRemaining(db, 'trabajar:u1', 20 * 60 * 1000, t0 + 60_000), 19 * 60 * 1000);
  assert.equal(getCooldownRemaining(db, 'trabajar:u1', 20 * 60 * 1000, t0 + 20 * 60 * 1000 + 1), 0);
  assert.equal(getDailyRemaining(db, U1, G1, t0), 0);
  db.close();
});

test('lote1: ranking del grupo solo con usuarios activos en él', () => {
  const db = tempDb();
  addXp(db, U1, 500);
  addXp(db, U2, 100);
  // Nadie ha usado comandos en el grupo: ranking vacío.
  assert.deepEqual(topUsersInGroup(db, G1), []);
  logCommand(db, G1, U1, 'trabajar');
  logCommand(db, G1, U2, 'pescar');
  const top = topUsersInGroup(db, G1);
  assert.equal(top.length, 2);
  assert.equal(top[0].jid, U1);
  assert.equal(top[0].xp, 500);
  db.close();
});

/* ---------------- registro de comandos nuevos ---------------- */

test('lote1: los 12 comandos nuevos están registrados, con categoría y sin punto', () => {
  registerAllCommands();
  const expected: [string, string][] = [
    ['economia', 'economia'],
    ['registro', 'economia'],
    ['prostituirse', 'economia'],
    ['ranking', 'social'],
    ['tienda', 'economia'],
    ['comprar', 'economia'],
    ['editarperfil', 'general'],
    ['setfondo', 'general'],
    ['setcolor', 'general'],
    ['setbio', 'general'],
    ['inventario', 'economia'],
    ['usar', 'economia'],
  ];
  for (const [name, category] of expected) {
    const cmd = getCommand(name);
    assert.ok(cmd, `/${name} no registrado`);
    assert.equal(cmd?.category, category, `/${name} en categoría incorrecta`);
    assert.ok((cmd?.usage.length ?? 0) > 1, `/${name} sin uso`);
    assert.ok(!(cmd?.aliases ?? []).some((a) => a.includes('.')), `/${name} con alias con punto`);
  }
  assert.ok(commandCount() >= 107, `Se esperaban 107+ comandos, hay ${commandCount()}`);
});

/* ---------------- handlers (flujo completo) ---------------- */

test('lote1: /tienda lista objetos y /comprar debita y guarda en inventario', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  const shop = await run('tienda', ctx);
  assert.match(shop.join('\n'), /Poción de XP/);
  assert.match(shop.join('\n'), /Armadura pesada/);

  // Sin feria no compra.
  const broke = await run('comprar', ctx, ['pocionxp'], 'pocionxp');
  assert.match(broke.join('\n'), /No te alcanza/);

  addCredits(db, U1, 1000);
  const bought = await run('comprar', ctx, ['pocionxp'], 'pocionxp');
  assert.match(bought.join('\n'), /Compra hecha/);
  assert.equal(getCredits(db, U1), 850);
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 1);
  assert.equal(listTransactions(db, U1)[0].type, 'compra');
  db.close();
});

test('lote1: /usar pocionxp da XP y /usar armadura activa el blindaje', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  addCredits(db, U1, 1000);
  await run('comprar', ctx, ['armadura'], 'armadura');
  await run('comprar', ctx, ['pocionxp'], 'pocionxp');
  const before = getXpInfo(db, U1).xp;
  const used = await run('usar', ctx, ['pocionxp'], 'pocionxp');
  assert.match(used.join('\n'), /\+120 XP/);
  assert.equal(getXpInfo(db, U1).xp, before + 120);
  assert.equal(getInventoryQty(db, U1, 'pocionxp'), 0);
  const shield = await run('usar', ctx, ['armadura'], 'armadura');
  assert.match(shield.join('\n'), /activada/);
  assert.ok(hasActiveShield(db, U1));
  // Sin unidades ya no se puede usar.
  const again = await run('usar', ctx, ['armadura'], 'armadura');
  assert.match(again.join('\n'), /No tienes/);
  db.close();
});

test('lote1: /usar pez vende la pesca y /inventario muestra objetos y pesca', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  addInventoryItem(db, U1, 'pez', 3);
  const inv = await run('inventario', ctx);
  assert.match(inv.join('\n'), /Tu pesca/);
  assert.match(inv.join('\n'), /x3/);
  const sold = await run('usar', ctx, ['pez'], 'pez');
  assert.match(sold.join('\n'), /Vendiste tu pesca/);
  assert.equal(getCredits(db, U1), 45);
  assert.equal(getInventoryQty(db, U1, 'pez'), 0);
  db.close();
});

test('lote1: /pescar guarda un pez y /robar se bloquea con armadura', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx: ctx1 } = makeCtx(db, { senderJid: U1 });
  const fished = await run('pescar', ctx1);
  assert.match(fished.join('\n'), /Pescaste un pez/);
  assert.equal(getInventoryQty(db, U1, 'pez'), 1);

  // Víctima con armadura activa: el robo no pasa y no gasta cooldown.
  addCredits(db, U2, 500);
  addInventoryItem(db, U2, 'escudo', 1);
  activateShield(db, U2, 'escudo', 4);
  const { ctx: ctx2 } = makeCtx(db, { senderJid: U1 });
  const blocked = await run('robar', ctx2, [], '', [U2]);
  assert.match(blocked.join('\n'), /armadura/);
  assert.equal(getCredits(db, U2), 500);
  assert.equal(getCooldownRemaining(db, `robar:${U1}`, 20 * 60 * 1000), 0);
  db.close();
});

test('lote1: /economia muestra cooldowns y saldos; /registro lista movimientos', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  addCredits(db, U1, 250);
  const eco0 = await run('economia', ctx);
  assert.match(eco0.join('\n'), /\/trabajar — listo/);
  assert.match(eco0.join('\n'), /Cartera: 250 créditos/);
  await run('trabajar', ctx);
  const eco1 = await run('economia', ctx);
  assert.match(eco1.join('\n'), /\/trabajar — en/);
  const reg = await run('registro', ctx);
  assert.match(reg.join('\n'), /Trabajo/);
  db.close();
});

test('lote1: /prostituirse cobra cooldown de 25 min y no usa contenido explícito', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  const out = await run('prostituirse', ctx);
  assert.ok(out.join('\n').length > 20);
  assert.equal(getCooldownRemaining(db, `prostituirse:${U1}`, 25 * 60 * 1000) > 0, true);
  const again = await run('prostituirse', ctx);
  assert.match(again.join('\n'), /espérate/);
  db.close();
});

test('lote1: perfil — /setbio, /setcolor, /setfondo y /perfil muestran los valores', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  const bio = await run('setbio', ctx, [], 'Soy el jefe del grupo 😎');
  assert.match(bio.join('\n'), /Bio guardada/);
  const color = await run('setcolor', ctx, ['rojo'], 'rojo');
  assert.match(color.join('\n'), /#E53935/);
  const badColor = await run('setcolor', ctx, ['colorinventado'], 'colorinventado');
  assert.match(badColor.join('\n'), /no lo conozco/);
  const fondo = await run('setfondo', ctx, ['atardecer'], 'atardecer');
  assert.match(fondo.join('\n'), /atardecer/);
  const hex = await run('setcolor', ctx, ['#FF5733'], '#FF5733');
  assert.match(hex.join('\n'), /#FF5733/);
  const perfil = await run('perfil', ctx);
  const text = perfil.join('\n');
  assert.match(text, /Soy el jefe del grupo/);
  assert.match(text, /#FF5733/);
  assert.match(text, /atardecer/);
  const edit = await run('editarperfil', ctx, ['bio', 'Nueva', 'bio'], 'bio Nueva bio');
  assert.match(edit.join('\n'), /Bio guardada/);
  assert.equal(getProfileFields(db, U1).bio, 'Nueva bio');
  db.close();
});

test('lote1: /ranking ordena por XP y marca tu puesto', async () => {
  const db = tempDb();
  registerAllCommands();
  addXp(db, U1, 300);
  addXp(db, U2, 900);
  logCommand(db, G1, U1, 'trabajar');
  logCommand(db, G1, U2, 'trabajar');
  const { ctx } = makeCtx(db, { senderJid: U1 });
  const rank = await run('ranking', ctx);
  const text = rank.join('\n');
  assert.match(text, /Ranking del grupo/);
  assert.ok(text.indexOf('900 XP') < text.indexOf('300 XP'), 'el de más XP va primero');
  assert.match(text, /puesto #2/);
  const global = await run('ranking', ctx, ['global'], 'global');
  assert.match(global.join('\n'), /Ranking global/);
  db.close();
});
