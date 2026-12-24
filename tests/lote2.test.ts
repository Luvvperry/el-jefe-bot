import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  addCredits,
  getCredits,
  listTransactions,
} from '../src/database';
import {
  CHARACTERS,
  randomCharacter,
  cardValue,
  cardStars,
  RARITY_META,
} from '../src/data/characters';
import {
  countCharacters,
  listCharacters,
  findCharacter,
  getCharacter,
  addUserCard,
  getUserCard,
  findUserCardByName,
  countUserCards,
  userCardValue,
  userPower,
  setFavorite,
  clearFavorite,
  getFavorite,
  releaseCard,
  transferCard,
  upgradeCardCost,
  upgradeCard,
  setSpawn,
  getSpawn,
  claimSpawn,
  createOffer,
  getOffer,
  listMarketOffers,
  cancelOffer,
  buyOffer,
  addWish,
  listWishes,
  createAuction,
  getActiveAuction,
  placeBid,
  settleExpiredAuctions,
  assignVillageJob,
  listVillage,
  harvestVillage,
  getFragments,
  addFragments,
  createTrade,
  acceptTrade,
  recordBattle,
  listArenaBattles,
  arenaRanking,
  AUCTION_DURATION_MS,
  SPAWN_DURATION_MS,
} from '../src/database/cards';
import { renderCard, renderUserCard, renderCollectionGrid } from '../src/cards/render';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';
import { loadConfig } from '../src/config';
import type { CommandContext } from '../src/types';

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote2-test-'));
  return openDatabase(dir);
}

const U1 = '5210000000101@s.whatsapp.net';
const U2 = '5210000000102@s.whatsapp.net';
const G1 = '111111@g.us';
const T0 = 3_000_000_000_000;

/** Contexto falso para llamar handlers sin WhatsApp (captura imágenes y texto). */
function makeCtx(db: ReturnType<typeof openDatabase>, opts: Partial<CommandContext> & { senderJid?: string } = {}): { ctx: CommandContext; replies: string[]; sent: { caption?: string; hasImage: boolean }[] } {
  const replies: string[] = [];
  const sent: { caption?: string; hasImage: boolean }[] = [];
  const config = loadConfig();
  const ctx = {
    sock: {
      sendMessage: async (_chatId: string, msg: { image?: Buffer; caption?: string; text?: string }) => {
        sent.push({ caption: msg.caption ?? msg.text, hasImage: Boolean(msg.image) });
      },
    },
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
  return { ctx, replies, sent };
}

async function run(name: string, ctx: CommandContext, args: string[] = [], text = '', mentionedJids: string[] = []): Promise<{ replies: string[]; sent: { caption?: string; hasImage: boolean }[] }> {
  const cmd = getCommand(name);
  assert.ok(cmd, `/${name} no registrado`);
  const { replies, sent } = makeCtx(ctx.db, { senderJid: ctx.senderJid, senderName: ctx.senderName });
  const c2 = {
    ...ctx,
    args,
    text,
    mentionedJids,
    reply: async (t: string) => {
      replies.push(t);
    },
    send: async (t: string) => {
      replies.push(t);
    },
    sock: {
      sendMessage: async (_chatId: string, msg: { image?: Buffer; caption?: string; text?: string }) => {
        sent.push({ caption: msg.caption ?? msg.text, hasImage: Boolean(msg.image) });
      },
    },
  } as unknown as CommandContext;
  await cmd!.handler(c2);
  return { replies, sent };
}

function giveCard(db: ReturnType<typeof openDatabase>, user: string, name: string): number {
  const ch = findCharacter(db, name);
  assert.ok(ch, `personaje ${name} no existe`);
  return addUserCard(db, user, G1, ch!.id);
}

/* ---------------- catálogo ---------------- */

test('lote2: catálogo local con 500+ personajes, 5 rarezas y valores por rareza', () => {
  const db = tempDb();
  const total = CHARACTERS.length;
  assert.ok(total >= 500, `catálogo debe tener 500+ personajes, hay ${total}`);
  assert.equal(countCharacters(db), total);
  assert.equal(new Set(CHARACTERS.map((c) => c.id)).size, total);
  for (const c of CHARACTERS) {
    assert.ok(RARITY_META[c.rarity], `${c.name} sin rareza válida`);
    assert.ok(c.baseValue > 0, `${c.name} sin valor`);
  }
  // Las míticas valen más que las comunes.
  const mythicMin = Math.min(...CHARACTERS.filter((c) => c.rarity === 'mitica').map((c) => c.baseValue));
  const commonMax = Math.max(...CHARACTERS.filter((c) => c.rarity === 'comun').map((c) => c.baseValue));
  assert.ok(mythicMin > commonMax);
  // Cada rareza tiene representantes y la mítica es la más escasa.
  const byRarity = new Map<string, number>();
  for (const c of CHARACTERS) byRarity.set(c.rarity, (byRarity.get(c.rarity) ?? 0) + 1);
  for (const r of ['comun', 'rara', 'epica', 'legendaria', 'mitica']) {
    assert.ok((byRarity.get(r) ?? 0) > 0, `sin personajes de rareza ${r}`);
  }
  assert.ok((byRarity.get('mitica') ?? 0) < (byRarity.get('comun') ?? 0), 'las míticas deben ser menos que las comunes');
  assert.equal(findCharacter(db, 'goku')?.name, 'Goku');
  assert.equal(findCharacter(db, 'GOJO')?.name, 'Satoru Gojo');
  assert.equal(findCharacter(db, 'satoru gojo')?.id, findCharacter(db, 'gojo')?.id);
  assert.equal(findCharacter(db, 'personajeinventado'), null);
  assert.equal(findCharacter(db, 'pikachu')?.name, 'Pikachu');
  assert.equal(findCharacter(db, 'lelouch')?.name, 'Lelouch Lamperouge');
  const lastPage = Math.ceil(total / 20);
  assert.equal(listCharacters(db, 1, 20).length, 20);
  assert.equal(listCharacters(db, lastPage, 20).length, total % 20 || 20);
  assert.equal(listCharacters(db, lastPage + 1, 20).length, 0);
  db.close();
});

test('lote2: sorteo ponderado — las comunes salen mucho más que las míticas', () => {
  let seed = 42;
  const rng = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const counts: Record<string, number> = {};
  for (let i = 0; i < 2000; i++) {
    const c = randomCharacter(rng);
    counts[c.rarity] = (counts[c.rarity] ?? 0) + 1;
  }
  assert.ok((counts.comun ?? 0) > 900, `comunes: ${counts.comun}`);
  assert.ok((counts.mitica ?? 0) < 120, `míticas: ${counts.mitica}`);
  assert.ok((counts.rara ?? 0) > 300 && (counts.rara ?? 0) < 700);
});

test('lote2: valor y estrellas crecen con el nivel', () => {
  assert.equal(cardValue(1000, 1), 1000);
  assert.equal(cardValue(1000, 2), 1150);
  assert.equal(cardValue(1000, 11), 2500);
  assert.equal(cardStars('comun', 1), 1);
  assert.equal(cardStars('comun', 5), 2);
  assert.equal(cardStars('mitica', 1), 5);
  assert.equal(cardStars('legendaria', 20), 5);
});

/* ---------------- spawn y reclamo ---------------- */

test('lote2: /rw deja un personaje suelto 2 min y /c lo reclama una sola vez', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  const rw = await run('rw', ctx);
  assert.equal(rw.sent.length, 1);
  assert.equal(rw.sent[0].hasImage, true);
  assert.match(rw.sent[0].caption ?? '', /Salió un personaje/);
  // Leyenda estilo FMA: nombre, valor, estado, fuente e ID en el texto.
  assert.match(rw.sent[0].caption ?? '', /❀ Nombre » /);
  assert.match(rw.sent[0].caption ?? '', /✰ Valor » /);
  assert.match(rw.sent[0].caption ?? '', /♡ Estado » Libre/);
  assert.match(rw.sent[0].caption ?? '', /✦ ID: \*/);
  const spawn = getSpawn(db, G1);
  assert.ok(spawn);
  assert.equal(spawn?.expires_at - spawn!.spawned_at, SPAWN_DURATION_MS);

  // Segundo /rw inmediato: cooldown del grupo.
  const rw2 = await run('rw', ctx);
  assert.match(rw2.replies.join('\n'), /próximo personaje sale en/);

  // Reclamo: una sola vez. Estilo FMA: /c es SOLO texto, sin imagen.
  const { ctx: ctx2 } = makeCtx(db, { senderJid: U2 });
  const claimed = await run('c', ctx2);
  assert.equal(claimed.sent.length, 0, '/c no debe mandar imagen, solo texto como el FMA');
  assert.match(claimed.replies.join('\n'), /reclamó a /);
  assert.equal(countUserCards(db, U2, G1), 1);
  const again = await run('c', ctx);
  assert.match(again.replies.join('\n'), /ya tiene dueño/);
  assert.equal(countUserCards(db, U1, G1), 0);
  db.close();
});

test('lote2: spawn vencido ya no se puede reclamar', () => {
  const db = tempDb();
  const ch = findCharacter(db, 'goku')!;
  setSpawn(db, G1, ch.id, T0);
  assert.ok(getSpawn(db, G1, T0 + 60_000));
  assert.equal(getSpawn(db, G1, T0 + SPAWN_DURATION_MS + 1), null);
  assert.equal(claimSpawn(db, G1, U1, T0 + SPAWN_DURATION_MS + 1).ok, false);
  db.close();
});

/* ---------------- cartas: favorita, liberar, mejorar ---------------- */

test('lote2: favorita protege y se puede quitar; liberar paga el 50%', () => {
  const db = tempDb();
  const cardId = giveCard(db, U1, 'Goku');
  const card = getUserCard(db, cardId)!;
  assert.equal(userCardValue(card), 12000);
  assert.equal(setFavorite(db, U1, cardId), true);
  assert.equal(getFavorite(db, U1, G1)?.id, cardId);
  assert.equal(releaseCard(db, cardId), null, 'la favorita no se libera');
  assert.equal(clearFavorite(db, U1, cardId), true);
  assert.equal(getFavorite(db, U1, G1), null);
  const res = releaseCard(db, cardId);
  assert.equal(res?.paid, 6000);
  assert.equal(getUserCard(db, cardId), null);
  db.close();
});

test('lote2: mejorar cuesta créditos y fragmentos y sube nivel y valor', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Naruto Uzumaki');
  const card = getUserCard(db, cardId)!;
  assert.deepEqual(upgradeCardCost(card), { credits: 100, fragments: 5 });
  const { ctx } = makeCtx(db);
  // Sin feria ni fragmentos no mejora.
  const broke = await run('mejorar', ctx, [], 'naruto');
  assert.match(broke.replies.join('\n'), /No se puede/);
  addCredits(db, U1, 1000);
  addFragments(db, U1, 20);
  const up = await run('mejorar', ctx, [], 'naruto');
  assert.match(up.sent[0]?.caption ?? up.replies.join('\n'), /subió de nivel/);
  assert.equal(getCredits(db, U1), 900);
  assert.equal(getFragments(db, U1), 15);
  const after = getUserCard(db, cardId)!;
  assert.equal(after.level, 2);
  assert.equal(userCardValue(after), Math.round(3500 * 1.15));
  assert.equal(listTransactions(db, U1)[0].type, 'gasto');
  // Segunda mejora cuesta más.
  assert.deepEqual(upgradeCardCost(after), { credits: 200, fragments: 10 });
  db.close();
});

/* ---------------- mercado ---------------- */

test('lote2: mercado — vender, ver oferta, comprar y cancelar', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Luffy');
  addCredits(db, U2, 5000);
  const { ctx: seller } = makeCtx(db, { senderJid: U1 });
  const sold = await run('vender', seller, ['luffy', '3000'], 'luffy 3000');
  const soldText = sold.sent[0]?.caption ?? sold.replies.join('\n');
  assert.match(soldText, /Código de la oferta: `([A-Z0-9]{4})`/);
  const code = (soldText.match(/Código de la oferta: `([A-Z0-9]{4})`/) as RegExpMatchArray)[1];
  assert.equal(listMarketOffers(db, G1).length, 1);
  assert.equal(getOffer(db, code)?.price, 3000);
  assert.equal(getUserCard(db, cardId)?.on_sale, 1);

  // El vendedor no puede comprar su propia oferta.
  const own = await run('compraroferta', seller, [code], code);
  assert.match(own.replies.join('\n'), /es tu/);

  // Detalle de la oferta con imagen.
  const { ctx: buyer } = makeCtx(db, { senderJid: U2 });
  const detail = await run('oferta', buyer, [code], code);
  assert.equal(detail.sent.length, 1);
  assert.match(detail.sent[0].caption ?? '', /Luffy/);

  // Compra: se mueve la carta y los créditos.
  const bought = await run('compraroferta', buyer, [code], code);
  assert.match(bought.sent[0]?.caption ?? bought.replies.join('\n'), /Carta comprada/);
  assert.equal(bought.sent.length, 1, 'la compra muestra la carta con su arte');
  assert.equal(getCredits(db, U2), 2000);
  assert.equal(getCredits(db, U1), 3000);
  assert.equal(getUserCard(db, cardId)?.user_jid, U2);
  assert.equal(listMarketOffers(db, G1).length, 0);

  // Cancelar una oferta inexistente o ajena falla.
  const cancel = await run('cancelaroferta', buyer, [code], code);
  assert.match(cancel.replies.join('\n'), /no tiene una oferta/);
  db.close();
});

test('lote2: /vender rechaza favorita y carta ajena; /mercado lista ofertas', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Goku');
  setFavorite(db, U1, cardId);
  const { ctx } = makeCtx(db);
  const fav = await run('vender', ctx, ['goku', '100'], 'goku 100');
  assert.match(fav.replies.join('\n'), /favorita/);
  clearFavorite(db, U1, cardId);
  const ok = await run('vender', ctx, ['goku', '100'], 'goku 100');
  assert.match(ok.sent[0]?.caption ?? ok.replies.join('\n'), /A la venta/);
  const market = await run('mercado', ctx);
  assert.match(market.replies.join('\n'), /Goku/);
  assert.match(market.replies.join('\n'), /100 créditos/);
  const { ctx: ctx2 } = makeCtx(db, { senderJid: U2 });
  const notMine = await run('vender', ctx2, ['goku', '100'], 'goku 100');
  assert.match(notMine.replies.join('\n'), /no tienes/);
  db.close();
});

/* ---------------- deseos, colección, álbum, personajes ---------------- */

test('lote2: /deseos agrega, lista y quita; /coleccion y /carta con imagen', async () => {
  const db = tempDb();
  registerAllCommands();
  const { ctx } = makeCtx(db);
  const empty = await run('deseos', ctx);
  assert.match(empty.replies.join('\n'), /No tienes deseos/);
  const added = await run('deseos', ctx, [], 'gojo');
  assert.match(added.replies.join('\n'), /lista de deseos/);
  assert.equal(listWishes(db, U1).length, 1);
  assert.equal(listWishes(db, U1)[0].name, 'Satoru Gojo');
  const dup = await run('deseos', ctx, [], 'gojo');
  assert.match(dup.replies.join('\n'), /ya estaba/);
  const removed = await run('deseos', ctx, [], 'quitar gojo');
  assert.match(removed.replies.join('\n'), /Saqué/);
  assert.equal(listWishes(db, U1).length, 0);

  // Colección vacía y con cartas.
  const noCards = await run('coleccion', ctx);
  assert.match(noCards.replies.join('\n'), /No tienes cartas/);
  giveCard(db, U1, 'Goku');
  giveCard(db, U1, 'Naruto Uzumaki');
  const coll = await run('coleccion', ctx);
  assert.equal(coll.sent.length, 1);
  assert.equal(coll.sent[0].hasImage, true);
  assert.match(coll.sent[0].caption ?? '', /2 cartas/);
  const carta = await run('carta', ctx, [], 'goku');
  assert.equal(carta.sent.length, 1);
  assert.match(carta.sent[0].caption ?? '', /Goku/);
  assert.match(carta.sent[0].caption ?? '', /Nivel 1/);
  const unknown = await run('carta', ctx, [], 'personajeinventado');
  assert.match(unknown.replies.join('\n'), /no conozco/);
  const chars = await run('personajes', ctx);
  assert.match(chars.replies.join('\n'), new RegExp(`${CHARACTERS.length} en total`));
  db.close();
});

test('lote2: render de carta y de cuadrícula son PNG válidos', async () => {
  const db = tempDb();
  const ch = getCharacter(db, findCharacter(db, 'goku')!.id)!;
  const png = await renderCard(ch);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(png.length > 1000);
  const cardId = giveCard(db, U1, 'Goku');
  const card = getUserCard(db, cardId)!;
  const userPng = await renderUserCard(card, 'Compa Test');
  assert.ok(userPng.length > 1000);
  const grid = await renderCollectionGrid([card, card, card]);
  assert.ok(grid);
  assert.deepEqual([...grid!.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(await renderCollectionGrid([]), null);
  db.close();
});

/* ---------------- regalar y secuestrar ---------------- */

test('lote2: /regalar transfiere la carta; /secuestrar respeta favorita y cooldown', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Luffy');
  const { ctx } = makeCtx(db);
  const gift = await run('regalar', ctx, [], '@5210000000102 luffy', [U2]);
  assert.match(gift.sent[0]?.caption ?? gift.replies.join('\n'), /Presente entregue/);
  assert.equal(gift.sent.length, 1, 'el regalo muestra la carta con su arte');
  assert.equal(getUserCard(db, cardId)?.user_jid, U2);

  // Robo a favorita: bloqueado sin gastar cooldown.
  const favId = giveCard(db, U2, 'Goku');
  setFavorite(db, U2, favId);
  const blocked = await run('secuestrar', ctx, [], '@5210000000102 goku', [U2]);
  assert.match(blocked.replies.join('\n'), /protegida/);
  clearFavorite(db, U2, favId);
  // Robo: éxito o fallo, pero el intento gasta el cooldown de 1 h.
  const attempt = await run('secuestrar', ctx, [], '@5210000000102 goku', [U2]);
  assert.match(attempt.replies.join('\n'), /Robo exitoso|Te atraparon/);
  // Si el robo tuvo éxito, U2 ya no tiene a Goku: se lo devolvemos para que
  // el segundo intento llegue al cooldown y no al "no tiene la carta".
  // (El secuestro es 35% éxito: sin esto el test es flaky.)
  if (!findUserCardByName(db, U2, G1, 'goku')) giveCard(db, U2, 'Goku');
  const again = await run('secuestrar', ctx, [], '@5210000000102 goku', [U2]);
  assert.match(again.replies.join('\n'), /Espera|espera/);
  db.close();
});

/* ---------------- aldea y cosecha ---------------- */

test('lote2: aldea — asignar trabajo, cosechar con tope de 8 h y fragmentos', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Goku');
  const { ctx } = makeCtx(db);
  const badJob = await run('aldea', ctx, ['goku', 'dormir'], 'goku dormir');
  assert.match(badJob.replies.join('\n'), /trabajo desconocido/);
  const assigned = assignVillageJob(db, U1, cardId, 'mina', T0);
  assert.equal(assigned.ok, true);
  assert.equal(listVillage(db, U1).length, 1);
  // 3 h de mina: 45 créditos, 12 XP, 1 fragmento.
  const h1 = harvestVillage(db, U1, T0 + 3 * 60 * 60 * 1000);
  assert.equal(h1.credits, 45);
  assert.equal(h1.fragments, 1);
  assert.equal(h1.perCard[0].minutes, 180);
  assert.equal(h1.perCard[0].xp, 12);
  assert.equal(listVillage(db, U1).length, 1, 'sigue trabajando (no llegó a 8 h)');
  // Otras 6 h: solo 5 h cuentan (tope 8 h/día); la carta queda marcada como terminada.
  const h2 = harvestVillage(db, U1, T0 + 9 * 60 * 60 * 1000);
  assert.equal(h2.perCard[0].minutes, 300);
  assert.equal(h2.credits, 75);
  assert.equal(h2.perCard[0].done, true);
  assert.equal(listVillage(db, U1).length, 1, 'la fila se conserva para recordar el tope diario');
  assert.equal(listVillage(db, U1)[0].minutes_today, 480);
  // Ya no se puede asignar hoy.
  const again = assignVillageJob(db, U1, cardId, 'mina', T0 + 9 * 60 * 60 * 1000);
  assert.equal(again.ok, false);
  assert.match(again.reason, /8 horas/);

  // /cosechar por handler suma créditos y fragmentos.
  const card2 = giveCard(db, U1, 'Luffy');
  assignVillageJob(db, U1, card2, 'pesca', Date.now() - 2 * 60 * 60 * 1000);
  const before = getCredits(db, U1);
  const out = await run('cosechar', ctx);
  assert.match(out.replies.join('\n'), /Cosecha lista/);
  assert.equal(getCredits(db, U1), before + 24, '2 h de pesca a 12/h');
  assert.equal(getFragments(db, U1), 1, '2 h = 1 fragmento');
  db.close();
});

/* ---------------- subasta ---------------- */

test('lote2: subasta — crear, pujar con número, cerrar y pagar al vendedor', async () => {
  const db = tempDb();
  registerAllCommands();
  const cardId = giveCard(db, U1, 'Goku');
  addCredits(db, U2, 5000);
  const { ctx: seller } = makeCtx(db, { senderJid: U1 });
  const created = await run('subasta', seller, ['goku', '1000'], 'goku 1000');
  assert.equal(created.sent.length, 1);
  assert.match(created.sent[0].caption ?? '', /SUBASTA ABIERT[OA]/);
  const auction = getActiveAuction(db, G1);
  assert.ok(auction);
  assert.equal(auction?.start_price, 1000);
  assert.equal(auction?.ends_at - (auction ? Date.now() : 0) <= AUCTION_DURATION_MS, true);

  // Puja baja: rechazada (mínimo = precio inicial en la primera puja).
  const low = placeBid(db, auction!.id, U2, 999);
  assert.equal(low.ok, false);
  assert.match((low as { reason: string }).reason, /mínima es 1000/);
  // Puja válida.
  assert.equal(placeBid(db, auction!.id, U2, 1500).ok, true);
  assert.equal(getActiveAuction(db, G1)?.current_bid, 1500);
  assert.equal(getActiveAuction(db, G1)?.current_bidder, U2);
  // El vendedor no puede pujar.
  assert.equal(placeBid(db, auction!.id, U1, 2000).ok, false);

  // Cierre sin vencer: nada.
  assert.deepEqual(settleExpiredAuctions(db, G1, auction!.ends_at - 1000), []);
  // Cierre vencido: el ganador se lleva la carta.
  const settled = settleExpiredAuctions(db, G1, auction!.ends_at + 1000);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].winnerJid, U2);
  assert.equal(settled[0].amount, 1500);
  assert.equal(getUserCard(db, cardId)?.user_jid, U2);
  assert.equal(getActiveAuction(db, G1), null);
  db.close();
});

test('lote2: subasta sin pujas devuelve la carta al vendedor', () => {
  const db = tempDb();
  const cardId = giveCard(db, U1, 'Goku');
  const auction = createAuction(db, G1, U1, cardId, 500, T0);
  assert.ok(auction);
  const settled = settleExpiredAuctions(db, G1, T0 + AUCTION_DURATION_MS + 1);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].winnerJid, null);
  assert.equal(getUserCard(db, cardId)?.user_jid, U1);
  db.close();
});

/* ---------------- cambio y arena ---------------- */

test('lote2: /cambio y /aceptarcambio intercambian las cartas y los créditos', async () => {
  const db = tempDb();
  registerAllCommands();
  const myCard = giveCard(db, U1, 'Goku');
  const theirCard = giveCard(db, U2, 'Luffy');
  addCredits(db, U1, 500);
  const { ctx } = makeCtx(db);
  const proposed = await run('cambio', ctx, [], '@5210000000102 goku por luffy 100', [U2]);
  assert.match(proposed.replies.join('\n'), /Propuesta de intercambio/);
  const code = (proposed.replies.join('\n').match(/Código: `([A-Z0-9]{4})`/) as RegExpMatchArray)[1];
  // Otro usuario no puede aceptar un cambio que no es para él.
  const { ctx: ctx1 } = makeCtx(db, { senderJid: U1 });
  const notYours = await run('aceptarcambio', ctx1, [code], code);
  assert.match(notYours.replies.join('\n'), /no es para ti/);
  // El destinatario acepta.
  const { ctx: ctx2 } = makeCtx(db, { senderJid: U2 });
  const accepted = await run('aceptarcambio', ctx2, [code], code);
  assert.match(accepted.replies.join('\n'), /Intercambio hech[oa]/);
  assert.equal(getUserCard(db, myCard)?.user_jid, U2);
  assert.equal(getUserCard(db, theirCard)?.user_jid, U1);
  assert.equal(getCredits(db, U1), 400);
  assert.equal(getCredits(db, U2), 100);
  db.close();
});

test('lote2: arena — poder, ranking y batalla con premio', async () => {
  const db = tempDb();
  registerAllCommands();
  giveCard(db, U1, 'Goku'); // 12000
  giveCard(db, U1, 'Naruto Uzumaki'); // 3500
  giveCard(db, U2, 'Yamcha'); // 90
  assert.equal(userPower(db, U1, G1), 15500);
  assert.equal(userPower(db, U2, G1), 90);
  const ranking = arenaRanking(db, G1);
  assert.equal(ranking[0].user_jid, U1);
  assert.equal(ranking[0].power, 15500);
  addCredits(db, U2, 100);
  const { ctx } = makeCtx(db);
  const battle = await run('arena', ctx, [], '@5210000000102', [U2]);
  const text = battle.replies.join('\n');
  assert.match(text, /BATALLA EN LA ARENA/);
  assert.match(text, /Ganó/);
  // U1 tiene 170x más poder: gana casi seguro (el azar es ±15%).
  assert.match(text, /Ganó Compa Test/);
  assert.equal(getCredits(db, U1), 50);
  assert.equal(getCredits(db, U2), 50);
  const battles = listArenaBattles(db, G1);
  assert.equal(battles.length, 1);
  assert.equal(battles[0].winner_jid, U1);
  db.close();
});

/* ---------------- registro de comandos ---------------- */

test('lote2: los 23 comandos nuevos están registrados, sin alias con punto (total actualizado por la auditoría enxuta: 309)', () => {
  registerAllCommands();
  const expected: [string, string][] = [
    ['rw', 'cartas'],
    ['c', 'cartas'],
    ['coleccion', 'cartas'],
    ['carta', 'cartas'],
    ['deseos', 'cartas'],
    ['album', 'cartas'],
    ['mercado', 'cartas'],
    ['vender', 'cartas'],
    ['compraroferta', 'cartas'],
    ['oferta', 'cartas'],
    ['cancelaroferta', 'cartas'],
    ['regalar', 'cartas'],
    ['secuestrar', 'cartas'],
    ['cosechar', 'cartas'],
    ['aldea', 'cartas'],
    ['arena', 'cartas'],
    ['subasta', 'cartas'],
    ['mejorar', 'cartas'],
    ['personajes', 'cartas'],
    ['favorita', 'cartas'],
    ['liberar', 'cartas'],
    ['cambio', 'cartas'],
    ['aceptarcambio', 'cartas'],
  ];
  for (const [name, category] of expected) {
    const cmd = getCommand(name);
    assert.ok(cmd, `/${name} no registrado`);
    assert.equal(cmd?.category, category, `/${name} en categoría incorrecta`);
    assert.ok((cmd?.usage.length ?? 0) > 1, `/${name} sin uso`);
    assert.ok(!(cmd?.aliases ?? []).some((a) => a.includes('.')), `/${name} con alias con punto`);
  }
  assert.equal(commandCount(), 309, `Se esperaban 309 comandos, hay ${commandCount()}`);
});
