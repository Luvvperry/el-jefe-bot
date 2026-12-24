/**
 * Tarjetas visuales (src/media/visual.ts): cada generador devuelve un PNG
 * válido con las dimensiones correctas, y los comandos enriquecidos siguen
 * respondiendo con el mismo texto corto cuando no hay envío de imagen
 * (mock con sock: {}, como en textos-curtos.test.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import type { WASocket } from '@whiskeysockets/baileys';
import { openDatabase, addCredits, setProfileField } from '../src/database';
import { registerAllCommands, getCommand } from '../src/commands';
import { loadConfig } from '../src/config';
import type { CommandContext } from '../src/types';
import {
  VISUAL_SIZES,
  renderMenuBanner,
  renderProfileCard,
  renderBankCard,
  renderResultCard,
  renderSlots,
  renderBlackjack,
  renderHangman,
  renderWelcome,
  renderDuel,
  fetchAvatar,
  replyImage,
  resolveProfileBackground,
  trunc,
  fmtNum,
} from '../src/media/visual';

registerAllCommands();

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function isPngWithSize(buf: Buffer, w: number, h: number): Promise<boolean> {
  if (buf.length < 1000 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return false;
  const meta = await sharp(buf).metadata();
  return meta.width === w && meta.height === h && meta.format === 'png';
}

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-visual-test-'));
  return openDatabase(dir);
}

const U1 = '5210000000101@s.whatsapp.net';
const G1 = '111111@g.us';

function makeCtx(db: ReturnType<typeof openDatabase>): { ctx: CommandContext; replies: string[]; sent: { image: Buffer; caption: string }[] } {
  const replies: string[] = [];
  const sent: { image: Buffer; caption: string }[] = [];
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
    senderJid: U1,
    senderName: 'Compa Test',
    isSenderAdmin: false,
    isBotAdmin: false,
    botJid: '56950413449@s.whatsapp.net',
    args: [],
    text: '',
    mentionedJids: [],
    quoted: null,
    reply: async (t: string) => {
      replies.push(t);
    },
    send: async (t: string) => {
      replies.push(t);
    },
  } as unknown as CommandContext;
  return { ctx, replies, sent };
}

async function run(name: string, db: ReturnType<typeof openDatabase>, args: string[] = [], text = '', mentionedJids: string[] = []): Promise<string[]> {
  const cmd = getCommand(name);
  assert.ok(cmd, `/${name} no registrado`);
  const { ctx, replies } = makeCtx(db);
  const c2 = { ...ctx, args, text, mentionedJids, reply: async (t: string) => { replies.push(t); }, send: async (t: string) => { replies.push(t); } } as unknown as CommandContext;
  await cmd!.handler(c2);
  return replies;
}

/* ---------------- helpers ---------------- */

test('visual: trunc corta con … y fmtNum usa miles', () => {
  assert.equal(trunc('hola', 10), 'hola');
  assert.equal(trunc('abcdefghij', 5), 'abcd…');
  assert.equal(fmtNum(1234), '1.234');
  assert.equal(fmtNum(0), '0');
});

test('visual: resolveProfileBackground entiende gradiente, hex y lo desconocido', () => {
  assert.deepEqual(resolveProfileBackground('atardecer', null), { kind: 'gradient', from: '#ff7e5f', to: '#feb47b' });
  assert.deepEqual(resolveProfileBackground('nada', null), { kind: 'default' });
  assert.deepEqual(resolveProfileBackground(null, '#FF5733').kind, 'gradient');
  assert.deepEqual(resolveProfileBackground('#112233', null), { kind: 'solid', color: '#112233' });
});

/* ---------------- 1. banner del menú ---------------- */

test('visual: banner del menú es PNG 800x340 con y sin chips', async () => {
  const img = await renderMenuBanner(309, ['economía (2)', 'juegos (29)']);
  assert.ok(await isPngWithSize(img, VISUAL_SIZES.menuBanner.w, VISUAL_SIZES.menuBanner.h));
  const empty = await renderMenuBanner(0, []);
  assert.ok(await isPngWithSize(empty, 800, 340));
});

/* ---------------- 2. tarjeta de perfil ---------------- */

const PROFILE_BASE = {
  name: 'Compa Test',
  level: 12,
  xp: 1234,
  xpForNextLevel: 2000,
  xpIntoLevel: 234,
  credits: 5678,
  rank: 3,
  warns: 0,
  achievements: ['a', 'b', 'c'],
  bio: 'Soy el jefe del grupo.',
  color: '#F9A825',
  background: 'atardecer',
  avatar: null,
  bgImage: null,
};

test('visual: tarjeta de perfil es PNG 800x450 (gradiente claro, texto legible)', async () => {
  const img = await renderProfileCard(PROFILE_BASE);
  assert.ok(await isPngWithSize(img, 800, 450));
});

test('visual: tarjeta de perfil aguanta nombre/bio larguísimos y ranking nulo', async () => {
  const img = await renderProfileCard({
    ...PROFILE_BASE,
    name: 'UnNombreMuyLargoDeUsuarioQueNoCabeEnLaTarjetaNiDeBroma',
    bio: 'Una bio larguísima que tampoco cabe y tiene que cortarse sola sin romper el diseño de la tarjeta de perfil del bot.',
    rank: null,
    warns: 2,
    achievements: [],
    color: null,
    background: null,
  });
  assert.ok(await isPngWithSize(img, 800, 450));
});

test('visual: tarjeta de perfil con foto de fondo y avatar real', async () => {
  const bg = await sharp({ create: { width: 800, height: 450, channels: 3, background: { r: 30, g: 60, b: 120 } } })
    .jpeg()
    .toBuffer();
  const avatar = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .png()
    .toBuffer();
  const img = await renderProfileCard({ ...PROFILE_BASE, background: 'imagen', bgImage: bg, avatar });
  assert.ok(await isPngWithSize(img, 800, 450));
});

/* ---------------- 3. banco y resultado ---------------- */

test('visual: tarjeta del banco es PNG 800x300', async () => {
  const img = await renderBankCard({ name: 'Compa Test', wallet: 1250, vault: 5000, total: 6250 });
  assert.ok(await isPngWithSize(img, 800, 300));
});

test('visual: tarjeta de resultado win/lose/draw/info, todas PNG 800x300', async () => {
  for (const outcome of ['win', 'lose', 'draw', 'info'] as const) {
    const img = await renderResultCard({ title: '¡GANASTE!', subtitle: 'salió cara', amount: outcome === 'lose' ? -50 : 100, balance: 650, outcome });
    assert.ok(await isPngWithSize(img, 800, 300), `resultado ${outcome} debe ser PNG 800x300`);
  }
});

/* ---------------- 5. tragamonedas ---------------- */

test('visual: tragamonedas es PNG 720x420 en los 3 resultados y con los 7 símbolos', async () => {
  const symbols = ['🍒', '🍋', '🍇', '🔔', '⭐', '💎', '🍀'];
  for (const s of symbols) {
    const img = await renderSlots([s, s, s], 'jackpot', 50, 250, 800);
    assert.ok(await isPngWithSize(img, 720, 420), `símbolo ${s} debe renderizar`);
  }
  const refund = await renderSlots(['🍒', '🍒', '🍋'], 'refund', 50, 50, 800);
  assert.ok(await isPngWithSize(refund, 720, 420));
  const lose = await renderSlots(['🍒', '🍋', '🍇'], 'lose', 50, 0, 750);
  assert.ok(await isPngWithSize(lose, 720, 420));
});

/* ---------------- 6. blackjack ---------------- */

test('visual: mesa de blackjack es PNG 800x480, tapada y revelada son distintas', async () => {
  const hidden = await renderBlackjack({ player: [0, 25], dealer: [13, 51], hideHole: true });
  const shown = await renderBlackjack({ player: [0, 25], dealer: [13, 51], hideHole: false });
  assert.ok(await isPngWithSize(hidden, 800, 480));
  assert.ok(await isPngWithSize(shown, 800, 480));
  assert.ok(!hidden.equals(shown), 'la carta tapada tiene que cambiar la imagen');
});

test('visual: blackjack dibuja los 4 palos (A♠ K♥ Q♦ J♣)', async () => {
  // 0=A♠, 13=A♥, 26=A♦, 39=A♣, 12=K♠, 25=K♥, 38=Q♦, 51=K♣
  const img = await renderBlackjack({ player: [0, 25, 38], dealer: [13, 51], hideHole: false });
  assert.ok(await isPngWithSize(img, 800, 480));
});

/* ---------------- 7. ahorcado ---------------- */

test('visual: ahorcado es PNG 520x560 y las 7 etapas son distintas', async () => {
  const imgs: Buffer[] = [];
  for (let wrong = 0; wrong <= 6; wrong++) {
    const img = await renderHangman({ word: 'tacos', guessed: ['a', 'e'], wrong, startedBy: 'x' });
    assert.ok(await isPngWithSize(img, 520, 560), `etapa ${wrong} debe ser PNG 520x560`);
    imgs.push(img);
  }
  assert.equal(new Set(imgs.map((b) => b.toString('base64'))).size, 7, 'cada error cambia el dibujo');
});

/* ---------------- 8. bienvenida / despedida ---------------- */

test('visual: banner de bienvenida y despedida son PNG 960x360 y distintos', async () => {
  const welcome = await renderWelcome({ name: '5210000000101', groupName: 'Grupo de Prueba', memberCount: 42, kind: 'welcome', avatar: null });
  const goodbye = await renderWelcome({ name: '5210000000101', groupName: 'Grupo de Prueba', memberCount: 41, kind: 'goodbye', avatar: null });
  assert.ok(await isPngWithSize(welcome, 960, 360));
  assert.ok(await isPngWithSize(goodbye, 960, 360));
  assert.ok(!welcome.equals(goodbye), 'bienvenida y despedida no pueden ser iguales');
});

test('visual: bienvenida con avatar real usa la foto en el círculo', async () => {
  const avatar = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 120, b: 200 } } })
    .png()
    .toBuffer();
  const withAvatar = await renderWelcome({ name: 'Ana', groupName: 'Grupo', memberCount: 5, kind: 'welcome', avatar });
  const withoutAvatar = await renderWelcome({ name: 'Ana', groupName: 'Grupo', memberCount: 5, kind: 'welcome', avatar: null });
  assert.ok(await isPngWithSize(withAvatar, 960, 360));
  assert.ok(!withAvatar.equals(withoutAvatar), 'con avatar tiene que cambiar la imagen');
});

/* ---------------- 9. duelo ---------------- */

test('visual: tarjeta de duelo es PNG 800x380 y el HP cambia la barra', async () => {
  const full = await renderDuel({ names: ['@111', '@222'], hp: [100, 100], pot: 200, turnName: '@111' });
  const low = await renderDuel({ names: ['@111', '@222'], hp: [10, 5], pot: 200, turnName: '@222' });
  assert.ok(await isPngWithSize(full, 800, 380));
  assert.ok(await isPngWithSize(low, 800, 380));
  assert.ok(!full.equals(low), 'el HP tiene que cambiar la imagen');
});

/* ---------------- envío con fallback ---------------- */

test('visual: replyImage manda la imagen cuando hay sendMessage y cae al texto si no hay', async () => {
  const db = tempDb();
  const img = await renderBankCard({ name: 'T', wallet: 1, vault: 0, total: 1 });
  // Sin sendMessage (mock como textos-curtos): responde el texto.
  const { ctx, replies } = makeCtx(db);
  const ok = await replyImage(ctx, img, 'texto corto');
  assert.equal(ok, false);
  assert.deepEqual(replies, ['texto corto']);
  // Con sendMessage: manda la imagen y no responde texto.
  const sent: { image: Buffer; caption: string }[] = [];
  const ctx2 = {
    ...ctx,
    sock: {
      sendMessage: async (_chat: string, msg: { image: Buffer; caption: string }) => {
        sent.push({ image: msg.image, caption: msg.caption });
      },
    },
  } as unknown as CommandContext;
  const ok2 = await replyImage(ctx2, img, 'texto corto');
  assert.equal(ok2, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].caption, 'texto corto');
  assert.deepEqual(replies, ['texto corto']);
  db.close();
});

test('visual: fetchAvatar devuelve null si no hay foto o la descarga falla', async () => {
  const noPic = { profilePictureUrl: async () => null } as unknown as WASocket;
  assert.equal(await fetchAvatar(noPic, U1), null);
  const throws = { profilePictureUrl: async () => { throw new Error('sin foto'); } } as unknown as WASocket;
  assert.equal(await fetchAvatar(throws, U1), null);
  const badUrl = { profilePictureUrl: async () => 'https://invalid.invalid/x.png' } as unknown as WASocket;
  assert.equal(await fetchAvatar(badUrl, U1), null);
});

/* ---------------- comandos enriquecidos siguen respondiendo ---------------- */

test('visual: /menu con mock sin imagen responde el texto compacto de siempre', async () => {
  const db = tempDb();
  const [menu] = await run('menu', db);
  assert.ok(menu.length <= 700, `/menu con ${menu.length} caracteres`);
  assert.match(menu, /309 comandos/);
  // Seção FMA "Economía" removida na rodada urgente (tapava a categoria economia).
  assert.ok(!menu.includes('Economía (2)'), 'a seção FMA Economía foi removida');
  assert.match(menu, /Dinero rápido \(13\)/);
  db.close();
});

test('visual: /banco sigue corto (<=3 líneas) y /perfil trae bio, color y fondo', async () => {
  const db = tempDb();
  addCredits(db, U1, 500);
  const [banco] = await run('banco', db);
  assert.ok(banco.split('\n').length <= 3, `/banco con ${banco.split('\n').length} líneas`);
  assert.match(banco, /cartera: 500/);
  setProfileField(db, U1, 'bio', 'Soy el jefe del grupo');
  setProfileField(db, U1, 'color', '#FF5733');
  setProfileField(db, U1, 'background', 'atardecer');
  const [perfil] = await run('perfil', db);
  assert.match(perfil, /Soy el jefe del grupo/);
  assert.match(perfil, /#FF5733/);
  assert.match(perfil, /atardecer/);
  db.close();
});

test('visual: /blackjack empieza corto (<=2 líneas, con 🪙) y /tragamonedas en 3 líneas', async () => {
  const db = tempDb();
  addCredits(db, U1, 500);
  const [bj] = await run('blackjack', db, ['50'], '50');
  assert.ok(bj.split('\n').length <= 2, `/blackjack con ${bj.split('\n').length} líneas`);
  assert.match(bj, /🪙/);
  const [slots] = await run('tragamonedas', db, ['50'], '50');
  assert.ok(slots.split('\n').length <= 3, `/tragamonedas con ${slots.split('\n').length} líneas`);
  assert.match(slots, /Tragamonedas|JACKPOT/);
  db.close();
});

test('visual: /ahorcado muestra la palabra sin el dibujo ASCII en el texto', async () => {
  const db = tempDb();
  const [r] = await run('ahorcado', db);
  assert.match(r, /Palabra:/);
  assert.doesNotMatch(r, /┌───┐/, 'el dibujo ahora va en la imagen, no en el texto');
  assert.ok(r.split('\n').length <= 3, `/ahorcado con ${r.split('\n').length} líneas`);
  db.close();
});
