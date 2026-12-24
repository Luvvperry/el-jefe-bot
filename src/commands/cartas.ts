import type { CommandDef, CommandContext } from '../types';
import {
  addCredits,
  getCredits,
  claimCooldown,
  getCooldownRemaining,
  logTransaction,
  ensureUser,
} from '../database';
import {
  getCharacter,
  findCharacter,
  countCharacters,
  listCharacters,
  addUserCard,
  getUserCard,
  findUserCardByName,
  listUserCards,
  countUserCards,
  listGroupCards,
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
  countMarketOffers,
  cancelOffer,
  buyOffer,
  addWish,
  removeWish,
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
  getTrade,
  acceptTrade,
  recordBattle,
  listArenaBattles,
  arenaRanking,
  VILLAGE_JOBS,
  VILLAGE_MAX_MINUTES_PER_DAY,
  AUCTION_DURATION_MS,
  SPAWN_DURATION_MS,
  type UserCardRow,
} from '../database/cards';
import { awakenCard, awakenCardCost } from '../database/lote8';
import { CARD_MAX_LEVEL, MAX_AWAKENINGS } from '../data/characters';
import { randomCharacter, RARITY_META, normalizeName, type CharacterDef, type Rarity } from '../data/characters';
import { renderCard, renderUserCard, renderCollectionGrid, getCharacterArt, cardStats } from '../cards/render';
import { sanitize, shortJid, extractJidFromMention } from '../utils/text';

const RW_COOLDOWN_MS = 60 * 1000;
const STEAL_COOLDOWN_MS = 60 * 60 * 1000;
const STEAL_CHANCE = 0.35;
const ARENA_COOLDOWN_MS = 10 * 60 * 1000;
const ARENA_PRIZE = 50;

/**
 * Base pública del panel (misma regla que panelBase() en lote4.ts): en
 * Render usa RENDER_EXTERNAL_URL (o PUBLIC_URL); en local,
 * http://localhost:<puerto>. Antes /arena siempre mandaba localhost y
 * el enlace no abría para nadie en el grupo.
 */
export function panelBase(ctx: CommandContext): string {
  const pub = process.env.RENDER_EXTERNAL_URL ?? process.env.PUBLIC_URL;
  if (pub) return pub.replace(/\/$/, '');
  return `http://localhost:${ctx.config.panelPort}`;
}

function displayName(ctx: CommandContext, jid: string): string {
  if (jid === ctx.senderJid) return ctx.senderName;
  return `@${shortJid(jid)}`;
}

function rarityLine(ch: { rarity: Rarity }): string {
  const meta = RARITY_META[ch.rarity];
  return `${meta.emoji} ${meta.label}`;
}

/** Manda una imagen de carta; en testes (sin socket real) cae para texto. */
async function sendCardImage(ctx: CommandContext, buffer: Buffer, caption: string): Promise<void> {
  const send = (ctx.sock as unknown as { sendMessage?: unknown })?.sendMessage;
  if (typeof send === 'function') {
    try {
      await (send as (chatId: string, msg: unknown, opts?: unknown) => Promise<void>).call(ctx.sock, ctx.chatId, { image: buffer, caption }, { quoted: ctx.msg });
      return;
    } catch {
      /* cae para el texto */
    }
  }
  await ctx.reply(caption);
}

/**
 * Leyenda estilo FMA para un personaje suelto: en el bot viejo la foto del
 * /rw es el arte crudo del personaje (a sangre, sin marco ni texto dentro
 * de la imagen) y todos los datos van en el texto, en este orden exacto:
 * ❀ Nombre, ✰ Valor, ♡ Estado, ❖ Fuente (serie) y ✦ ID — el FMA mete
 * ⚥ Género entre Nombre y Valor, pero nuestro catálogo no tiene ese campo
 * y la línea se omite. Nuestra Rareza con estrellas va AL FINAL, para no
 * romper el orden de las 5 líneas del FMA (es nuestro sistema, que el FMA
 * no publica).
 */
export function fmaRollCaption(ch: CharacterDef): string {
  const meta = RARITY_META[ch.rarity];
  const stats = cardStats(ch);
  return [
    `❀ Nombre » *${ch.name}*`,
    `✰ Valor » *${ch.baseValue.toLocaleString('es-ES')}* créditos`,
    `♡ Estado » Libre`,
    `❖ Fuente » *${ch.series}*`,
    `✦ ID: *${ch.id}*`,
    `${meta.emoji} Rareza » *${meta.label}* · ${'★'.repeat(meta.stars)}${'☆'.repeat(Math.max(0, 5 - meta.stars))}`,
    `⚔️ ATK *${stats.atk}* · 🛡️ DEF *${stats.def}* · 💥 PODER *${stats.poder}*`,
  ].join('\n');
}

function cardCaption(card: UserCardRow, ownerName?: string): string {
  const value = userCardValue(card);
  const lines = [
    `❀ Nombre » *${card.name}*`,
    `❖ Fuente » *${card.series}*`,
    `${rarityLine(card)} · ${'★'.repeat(card.stars)}${'☆'.repeat(Math.max(0, 5 - card.stars))}`,
    `🆙 Nivel ${card.level} · XP ${card.xp}/100`,
    `✰ Valor » *${value.toLocaleString('es-ES')}* créditos`,
  ];
  if (card.favorite === 1) lines.push('❤️ Carta favorita (protegida)');
  if (ownerName) lines.push(`♡ Dueño » ${ownerName}`);
  return lines.join('\n');
}

/** Cierra subastas vencidas del grupo y mueve créditos/cartas. Devuelve los avisos. */
async function settleAuctions(ctx: CommandContext): Promise<void> {
  if (!ctx.groupId) return;
  const settled = settleExpiredAuctions(ctx.db, ctx.groupId);
  for (const s of settled) {
    const a = s.auction;
    if (s.winnerJid && s.amount > 0) {
      const balance = getCredits(ctx.db, s.winnerJid);
      if (balance < s.amount) {
        // El ganador ya no tiene los créditos: la carta vuelve al vendedor.
        transferCard(ctx.db, a.card_id, a.seller_jid);
        await ctx.send(
          `⏰ *Subasta cerrada: ${a.name}*\n\nEl ganador @${shortJid(s.winnerJid)} ya no tenía los ${s.amount} créditos, entonces la carta quedó con @${shortJid(a.seller_jid)}.`,
        );
        continue;
      }
      addCredits(ctx.db, s.winnerJid, -s.amount);
      addCredits(ctx.db, a.seller_jid, s.amount);
      logTransaction(ctx.db, s.winnerJid, ctx.groupId, 'compra', -s.amount, `Ganó subasta: ${a.name}`);
      logTransaction(ctx.db, a.seller_jid, ctx.groupId, 'ganancia', s.amount, `Vendió en la subasta: ${a.name}`);
      await ctx.send(
        `⏰ *Subasta cerrada!*\n\n🃏 *${a.name}* (${rarityLine(a)}) fue para @${shortJid(s.winnerJid)} por *${s.amount} créditos*.\n💰 @${shortJid(a.seller_jid)} recibió los créditos. Felicidades, crack!`,
      );
    } else {
      await ctx.send(
        `⏰ *Subasta cerrada: ${a.name}*\n\nNadie pujó. La carta quedó con @${shortJid(a.seller_jid)}.`,
      );
    }
  }
}

/** Resolve el alvo de un comando: mención o @número en el texto. */
function targetJid(ctx: CommandContext): string | null {
  return ctx.mentionedJids[0] ?? extractJidFromMention(ctx.text) ?? null;
}

function parsePrice(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * /despertar <nombre>: sube una estrella en una carta que llegó en el top
 * de nivel (Nv 50). Cuesta créditos y fragmentos, y el valor de la carta
 * sube 25% por despertar (máx. 3 despertares, techo 8 estrellas).
 *
 * Vive aquí y no como comando propio del registro porque el nombre
 * /despertar ya es una de las 96 interacciones con GIF del Lote 5: o
 * handler de esa interacción deriva para esa función cuando pasan o
 * nombre de una carta (sin mención ni respuesta), así las dos conviven.
 */
export async function handleDespertar(ctx: CommandContext): Promise<void> {
  const groupId = ctx.groupId as string;
  const name = sanitize(ctx.text, 100);
  if (!name) {
    await ctx.reply('Cuál carta despiertas? Uso: /despertar <nombre> (ej.: /despertar goku). La carta tiene que estar en el top, Nv 50.');
    return;
  }
  const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
  if (!card) {
    await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
    return;
  }
  if (card.level < CARD_MAX_LEVEL) {
    await ctx.reply(
      `No, *${card.name}* aún no está en el top. Está en el Nv ${card.level} y el despertar pide Nv ${CARD_MAX_LEVEL}. Súbela con /mejorar primero.`,
    );
    return;
  }
  if ((card.awakened ?? 0) >= MAX_AWAKENINGS) {
    await ctx.reply(`*${card.name}* ya despertó ${MAX_AWAKENINGS} veces. Ya está al máximo de estrellas, no se puede más.`);
    return;
  }
  const cost = awakenCardCost(card);
  const balance = getCredits(ctx.db, ctx.senderJid);
  const frags = getFragments(ctx.db, ctx.senderJid);
  if (balance < cost.credits || frags < cost.fragments) {
    await ctx.reply(
      `No se puede. Despertar *${card.name}* (${(card.awakened ?? 0) + 1}/${MAX_AWAKENINGS}) cuesta ${cost.credits} 🪙 y ${cost.fragments} fragmentos. Tienes ${balance} 🪙 y ${frags} fragmentos.`,
    );
    return;
  }
  addCredits(ctx.db, ctx.senderJid, -cost.credits);
  addFragments(ctx.db, ctx.senderJid, -cost.fragments);
  const res = awakenCard(ctx.db, card.id);
  if (!res.ok) {
    // No debía pasar (ya validado encima): devuelve el cobrado.
    addCredits(ctx.db, ctx.senderJid, cost.credits);
    addFragments(ctx.db, ctx.senderJid, cost.fragments);
    await ctx.reply('Uy, salió mal al despertar la carta. No cobré nada, inténtalo de nuevo.');
    return;
  }
  const awakenedCard = res.card;
  logTransaction(ctx.db, ctx.senderJid, groupId, 'gasto', -cost.credits, `Despertó carta: ${awakenedCard.name} para ${awakenedCard.stars} estrellas`);
  const newValue = userCardValue(awakenedCard);
  const img = await renderUserCard(awakenedCard, ctx.senderName);
  await sendCardImage(
    ctx,
    img,
    `🌟 *${awakenedCard.name} DESPERTÓ!* ${'★'.repeat(awakenedCard.stars)} (${awakenedCard.stars}★ · despertar ${awakenedCard.awakened}/${MAX_AWAKENINGS})\n🪙 valor: ${newValue.toLocaleString('es-ES')} 🪙 (+25%) · costó ${cost.credits} 🪙 y ${cost.fragments} fragmentos.`,
  );
}

export const cartasCommands: CommandDef[] = [
  {
    name: 'rw',
    description: 'Saca un personaje aleatorio: queda suelto 2 min para alguien agarrar con /c.',
    usage: '/rw',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const cd = claimCooldown(ctx.db, `rw:${groupId}`, RW_COOLDOWN_MS);
      if (!cd.ok) {
        const s = Math.ceil((cd.nextAt - Date.now()) / 1000);
        await ctx.reply(`Espera. El próximo personaje sale en ${s}s.`);
        return;
      }
      const ch = randomCharacter();
      setSpawn(ctx.db, groupId, ch.id);
      // Carta TCG pedida por el usuario: la foto es la carta renderizada
      // (arte a color + marco de rareza + ATK/DEF/PODER). El arte crudo
      // solo queda como fallback si el render falla.
      const caption =
        `${fmaRollCaption(ch)}\n\n🎲 *Salió un personaje!* El primero que escriba /c queda con él. Tienen 2 minutos ⏳`;
      const img = await renderCard(ch);
      if (img) {
        await sendCardImage(ctx, img, caption);
        return;
      }
      const art = await getCharacterArt(ch.name);
      if (art) {
        await sendCardImage(ctx, art, caption);
        return;
      }
      await ctx.reply(caption);
    },
  },
  {
    name: 'c',
    description: 'Agarra el personaje que salió en el /rw (solo si aún no tiene dueño).',
    usage: '/c',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const res = claimSpawn(ctx.db, groupId, ctx.senderJid);
      if (!res.ok) {
        if (res.reason === 'claimed') {
          await ctx.reply('No, ese personaje ya tiene dueño. Espera el próximo /rw.');
        } else {
          await ctx.reply('No hay ningún personaje suelto ahora. Saca un con /rw.');
        }
        return;
      }
      const ch = getCharacter(ctx.db, res.characterId);
      const cardId = addUserCard(ctx.db, ctx.senderJid, groupId, res.characterId);
      const card = getUserCard(ctx.db, cardId);
      // /c es SOLO texto, sin imagen de carta — pero con los atributos.
      const stats = ch ? cardStats(ch) : null;
      const caption =
        `✦ *${ctx.senderName} reclamó a ${card?.name ?? ch?.name ?? '???'}!*\n\n` +
        (card ? cardCaption(card, ctx.senderName) : `❀ Nombre » *${ch?.name ?? '???'}*`) +
        (stats ? `\n⚔️ ATK *${stats.atk}* · 🛡️ DEF *${stats.def}* · 💥 PODER *${stats.poder}*` : '') +
        `\n\nMira tu colección con /coleccion`;
      await ctx.reply(caption);
    },
  },
  {
    name: 'coleccion',
    description: 'Tu colección de cartas en imagen (9 por página).',
    usage: '/coleccion [página]',
    category: 'cartas',
    handler: async (ctx) => {
      const page = Math.max(1, Number.parseInt(ctx.args[0] ?? '1', 10) || 1);
      const total = countUserCards(ctx.db, ctx.senderJid, ctx.groupId ?? undefined);
      if (total === 0) {
        await ctx.reply('No tienes cartas aún. Saca una con /rw y agarra con /c.');
        return;
      }
      const pages = Math.ceil(total / 9);
      const cards = listUserCards(ctx.db, ctx.senderJid, ctx.groupId ?? undefined, page, 9);
      const grid = await renderCollectionGrid(cards);
      const totalValue = listUserCards(ctx.db, ctx.senderJid, ctx.groupId ?? undefined, 1, 1000).reduce((a, c) => a + userCardValue(c), 0);
      const caption =
        `🃏 *Tu colección* — página ${Math.min(page, pages)}/${pages}\n` +
        `📦 ${total} ${total === 1 ? 'carta' : 'cartas'} · 💰 Valor total: ${totalValue.toLocaleString('es-ES')} créditos\n` +
        (pages > 1 ? `Usa /coleccion ${Math.min(page + 1, pages)} para ver la próxima página.` : '');
      if (grid) await sendCardImage(ctx, grid, caption);
      else await ctx.reply(caption);
    },
  },
  {
    name: 'carta',
    description: 'Ficha de un personaje: imagen, rareza, valor, nivel y dueño.',
    usage: '/carta <nombre>',
    category: 'cartas',
    handler: async (ctx) => {
      const query = sanitize(ctx.text, 100);
      if (!query) {
        await ctx.reply('Cuál carta quieres ver? Uso: /carta <nombre> (ej.: /carta goku).');
        return;
      }
      const ch = findCharacter(ctx.db, query);
      if (!ch) {
        await ctx.reply(`No, no conozco "${query}". Míralos todos con /personajes.`);
        return;
      }
      const mine = ctx.groupId ? findUserCardByName(ctx.db, ctx.senderJid, ctx.groupId, ch.name) : null;
      if (mine) {
        const img = await renderUserCard(mine, ctx.senderName);
        await sendCardImage(ctx, img, cardCaption(mine, ctx.senderName));
        return;
      }
      const img = await renderCard(ch);
      await sendCardImage(
        ctx,
        img,
        `${fmaRollCaption(ch)}\n\nTodavía no la tienes. ¡Consíguela con /rw!`,
      );
    },
  },
  {
    name: 'deseos',
    description: 'Tu lista de deseos: /deseos <nombre> agrega, /deseos quitar <nombre> quita, /deseos muestra los tuyos.',
    usage: '/deseos [nombre | quitar <nombre>]',
    category: 'cartas',
    handler: async (ctx) => {
      const text = sanitize(ctx.text, 100);
      if (!text) {
        const wishes = listWishes(ctx.db, ctx.senderJid);
        if (wishes.length === 0) {
          await ctx.reply('No tienes deseos aún. Adiciona un con /deseos <nombre> (ej.: /deseos gojo).');
          return;
        }
        const lines = wishes.map((w) => `• ${w.name} — ${w.series} · ${rarityLine(w)}`);
        await ctx.reply(`💭 *Tu lista de deseos*\n\n${lines.join('\n')}\n\nPara sacar un: /deseos quitar <nombre>`);
        return;
      }
      const quitar = text.match(/^quitar\s+(.+)$/i);
      const name = quitar ? quitar[1] : text;
      const ch = findCharacter(ctx.db, name);
      if (!ch) {
        await ctx.reply(`No, no conozco "${name}". Míralos todos con /personajes.`);
        return;
      }
      if (quitar) {
        const ok = removeWish(ctx.db, ctx.senderJid, ch.id);
        await ctx.reply(ok ? `Listo. Saqué *${ch.name}* de tu lista de deseos.` : `*${ch.name}* ni estaba en tu lista de deseos.`);
        return;
      }
      const added = addWish(ctx.db, ctx.senderJid, ch.id);
      await ctx.reply(added ? `💭 *${ch.name}* ya está en tu lista de deseos. ¡Ojalá salga en el /rw!` : `*${ch.name}* ya estaba en tu lista de deseos.`);
    },
  },
  {
    name: 'album',
    description: 'Cartas con dueño en ese grupo: quién tiene qué.',
    usage: '/album [página]',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const page = Math.max(1, Number.parseInt(ctx.args[0] ?? '1', 10) || 1);
      const cards = listGroupCards(ctx.db, groupId, page, 30);
      if (cards.length === 0) {
        await ctx.reply('Nadie tiene cartas en ese grupo aún. Saca la primera con /rw!');
        return;
      }
      const byOwner = new Map<string, UserCardRow[]>();
      for (const c of cards) {
        const list = byOwner.get(c.user_jid) ?? [];
        list.push(c);
        byOwner.set(c.user_jid, list);
      }
      const lines: string[] = [`📖 *Álbum del grupo* — página ${page}`, ''];
      for (const [jid, list] of byOwner) {
        lines.push(`👤 ${displayName(ctx, jid)} (${list.length}):`);
        for (const c of list) {
          lines.push(`   • ${c.name} — ${rarityLine(c)} · Nv ${c.level}`);
        }
        lines.push('');
      }
      lines.push('Usa /album 2 para ver más.');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'mercado',
    description: 'Cartas a la venta en ese grupo, con precio y vendedor.',
    usage: '/mercado [página]',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      await settleAuctions(ctx);
      const page = Math.max(1, Number.parseInt(ctx.args[0] ?? '1', 10) || 1);
      const total = countMarketOffers(ctx.db, groupId);
      if (total === 0) {
        await ctx.reply('El mercado está vacío. Vende una carta con /vender <nombre> <precio>.');
        return;
      }
      const offers = listMarketOffers(ctx.db, groupId, page, 10);
      const lines: string[] = [`🛒 *Mercado del grupo* — ${total} ${total === 1 ? 'oferta' : 'ofertas'}`, ''];
      for (const o of offers) {
        lines.push(`• 🃏 *${o.name}* — ${rarityLine(o)} · Nv ${o.level} · ${'★'.repeat(o.stars)}`);
        lines.push(`   💰 ${o.price.toLocaleString('es-ES')} créditos · Vende: ${displayName(ctx, o.seller_jid)} · Código: \`${o.code}\``);
      }
      lines.push('');
      lines.push('Para comprar: /compraroferta <código> · Detalle: /oferta <código>');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'vender',
    description: 'Pon una de tus cartas a la venta en el mercado del grupo.',
    usage: '/vender <nombre> <precio>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const price = parsePrice(ctx.args[ctx.args.length - 1]);
      const name = sanitize(ctx.args.slice(0, -1).join(' '), 100);
      if (!price || !name) {
        await ctx.reply('Uso: /vender <nombre> <precio> (ej.: /vender goku 5000).');
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo. Mira tu colección con /coleccion.`);
        return;
      }
      if (card.favorite === 1) {
        await ctx.reply(`*${card.name}* es tu favorita, está protegida. Usa /favorita ${card.name} de nuevo para quitar la protección y luego véndela.`);
        return;
      }
      const code = createOffer(ctx.db, groupId, ctx.senderJid, card.id, price);
      if (!code) {
        await ctx.reply('No se pudo poner a la venta. Ya está a la venta o en subasta?');
        return;
      }
      const img = await renderUserCard(card, ctx.senderName);
      await sendCardImage(
        ctx,
        img,
        `🛒 *A la venta!* 🃏 *${card.name}* — ${rarityLine(card)} · Nv ${card.level}\n💰 ${price.toLocaleString('es-ES')} 🪙 · 🔑 Código de la oferta: \`${code}\`\n/compraroferta ${code} · /cancelaroferta ${code}`,
      );
    },
  },
  {
    name: 'oferta',
    description: 'Ver el detalle de una oferta del mercado por el código.',
    usage: '/oferta <código>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const code = sanitize(ctx.args[0] ?? '', 20).toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /oferta <código> (ej.: /oferta AB12). Mira el mercado con /mercado.');
        return;
      }
      const offer = getOffer(ctx.db, code);
      if (!offer) {
        await ctx.reply(`No, no hay ninguna oferta con el código \`${code}\`.`);
        return;
      }
      const ch = getCharacter(ctx.db, offer.character_id);
      const img = ch ? await renderCard(ch, { level: offer.level, stars: offer.stars, value: Math.round(offer.base_value * (1 + 0.15 * (offer.level - 1))) }) : null;
      const caption =
        `🛒 *Oferta \`${offer.code}\`*\n\n🃏 *${offer.name}* — ${offer.series}\n${rarityLine(offer)} · ${'★'.repeat(offer.stars)} · Nv ${offer.level}\n` +
        `💰 Precio: ${offer.price.toLocaleString('es-ES')} créditos\n👤 Vende: ${displayName(ctx, offer.seller_jid)}\n\nPara comprar: /compraroferta ${offer.code}`;
      if (img) await sendCardImage(ctx, img, caption);
      else await ctx.reply(caption);
    },
  },
  {
    name: 'compraroferta',
    description: 'Comprar una carta del mercado por el código de la oferta.',
    usage: '/compraroferta <código>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const code = sanitize(ctx.args[0] ?? '', 20).toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /compraroferta <código> (ej.: /compraroferta AB12). Mira el mercado con /mercado.');
        return;
      }
      const offer = getOffer(ctx.db, code);
      if (!offer) {
        await ctx.reply(`No, no hay ninguna oferta con el código \`${code}\`.`);
        return;
      }
      if (offer.seller_jid === ctx.senderJid) {
        await ctx.reply('Esa oferta es tuya. Para sacarla usa /cancelaroferta.');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (balance < offer.price) {
        await ctx.reply(`No se puede. *${offer.name}* cuesta ${offer.price.toLocaleString('es-ES')} créditos y tienes ${balance}. Gana créditos con /trabajar o /pescar.`);
        return;
      }
      const bought = buyOffer(ctx.db, code, ctx.senderJid);
      if (!bought) {
        await ctx.reply('Alguien fue más rápido. Esa oferta ya no existe.');
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -offer.price);
      addCredits(ctx.db, offer.seller_jid, offer.price);
      logTransaction(ctx.db, ctx.senderJid, groupId, 'compra', -offer.price, `Compró carta en el mercado: ${offer.name}`);
      logTransaction(ctx.db, offer.seller_jid, groupId, 'ganancia', offer.price, `Vendió carta en el mercado: ${offer.name}`);
      const boughtCard = getUserCard(ctx.db, offer.card_id);
      const img = boughtCard ? await renderUserCard(boughtCard, ctx.senderName) : null;
      const caption =
        `🎉 *Carta comprada!*\n\n🃏 *${offer.name}* ahora es tuya.\n💰 Pagaste ${offer.price.toLocaleString('es-ES')} créditos para ${displayName(ctx, offer.seller_jid)}.\n\nMírala en tu colección con /coleccion.`;
      if (img) await sendCardImage(ctx, img, caption);
      else await ctx.reply(caption);
    },
  },
  {
    name: 'cancelaroferta',
    description: 'Cancelar una oferta tu del mercado por el código.',
    usage: '/cancelaroferta <código>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const code = sanitize(ctx.args[0] ?? '', 20).toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /cancelaroferta <código> (ex: /cancelaroferta AB12).');
        return;
      }
      const ok = cancelOffer(ctx.db, code, ctx.senderJid);
      await ctx.reply(ok ? `Listo. La oferta \`${code}\` fue cancelada y la carta volvió para tu colección.` : `No, no tiene una oferta \`${code}\` que sea tuya.`);
    },
  },
  {
    name: 'regalar',
    description: 'Dar una de tus cartas a alguien del grupo.',
    usage: '/regalar @persona <nombre>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const to = targetJid(ctx);
      if (!to) {
        await ctx.reply('Para quién vas dar? Uso: /regalar @persona <nombre>.');
        return;
      }
      if (to === ctx.senderJid) {
        await ctx.reply('No, no se puede dar para ti mismo. Sin gracia.');
        return;
      }
      const name = sanitize(ctx.text.replace(/@\d{6,20}/g, '').trim(), 100);
      if (!name) {
        await ctx.reply('Cuál carta vas dar? Uso: /regalar @persona <nombre>.');
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      if (card.favorite === 1) {
        await ctx.reply(`*${card.name}* es tu favorita, está protegida. No se puede dar ni vender.`);
        return;
      }
      if (card.on_sale === 1) {
        await ctx.reply(`*${card.name}* está a la venta o en subasta. Sácala primero.`);
        return;
      }
      ensureUser(ctx.db, to);
      transferCard(ctx.db, card.id, to);
      logTransaction(ctx.db, ctx.senderJid, groupId, 'otro', 0, `Dio ${card.name} para ${to}`);
      const img = await renderUserCard(card, displayName(ctx, to));
      await sendCardImage(
        ctx,
        img,
        `🎁 *Presente entregue, crack!*\n\n${ctx.senderName} dio 🃏 *${card.name}* para ${displayName(ctx, to)}.\nQue gesto!`,
      );
    },
  },
  {
    name: 'secuestrar',
    description: 'Intentar robar una carta de alguien (35% de probabilidad, 1 h de espera; la favorita está protegida).',
    usage: '/secuestrar @persona <nombre>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const victim = targetJid(ctx);
      if (!victim) {
        await ctx.reply('De quién quieres robar la carta? Uso: /secuestrar @persona <nombre>.');
        return;
      }
      if (victim === ctx.senderJid) {
        await ctx.reply('No, no se puede robar de ti mismo.');
        return;
      }
      const name = sanitize(ctx.text.replace(/@\d{6,20}/g, '').trim(), 100);
      if (!name) {
        await ctx.reply('Cuál carta quieres robar? Uso: /secuestrar @persona <nombre>.');
        return;
      }
      const card = findUserCardByName(ctx.db, victim, groupId, name);
      if (!card) {
        await ctx.reply(`${displayName(ctx, victim)} no tiene "${name}" en ese grupo.`);
        return;
      }
      if (card.favorite === 1) {
        await ctx.reply(`No. *${card.name}* es la favorita de ${displayName(ctx, victim)}: está protegida y no se puede robar.`);
        return;
      }
      if (card.on_sale === 1) {
        await ctx.reply(`*${card.name}* está a la venta o en subasta. No se puede robar.`);
        return;
      }
      const cd = claimCooldown(ctx.db, `secuestrar:${ctx.senderJid}`, STEAL_COOLDOWN_MS);
      if (!cd.ok) {
        const mins = Math.ceil((cd.nextAt - Date.now()) / 60000);
        await ctx.reply(`Espera, ladrón. Ya intentaste hace poco: espera ${mins} min para intentar robar de nuevo.`);
        return;
      }
      if (Math.random() < STEAL_CHANCE) {
        transferCard(ctx.db, card.id, ctx.senderJid);
        logTransaction(ctx.db, ctx.senderJid, groupId, 'otro', 0, `Robó ${card.name} de ${victim}`);
        await ctx.reply(
          `🥷 *¡Robo exitoso!*\n\n${ctx.senderName} se llevó 🃏 *${card.name}* de ${displayName(ctx, victim)}.\n¡Qué robo, pero qué crack! La carta ahora es tuya.`,
        );
      } else {
        await ctx.reply(
          `🚨 *Te atraparon!*\n\n${ctx.senderName} intentó robar *${card.name}* y ${displayName(ctx, victim)} lo mandó a pastar.\nLa carta quedó con el dueño. Inténtalo en 1 hora.`,
        );
      }
    },
  },
  {
    name: 'aldea',
    description: 'Aldea AFK: tus cartas trabajan solas (recado, pesca, mina, patrulla, expedición), máx. 8 h por carta por día.',
    usage: '/aldea [nombre] [trabajo]',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const jobs = Object.entries(VILLAGE_JOBS).map(([k, j]) => `${j.emoji} ${k} (${j.creditsPerHour} 🪙/h, ${j.xpPerHour} XP/h)`).join('\n');
      if (ctx.args.length < 2) {
        const rows = listVillage(ctx.db, ctx.senderJid);
        const frags = getFragments(ctx.db, ctx.senderJid);
        const lines: string[] = ['🏡 *Tu aldea*', ''];
        if (rows.length === 0) {
          lines.push('Nadie está trabajando ahora.');
        } else {
          for (const r of rows) {
            const job = VILLAGE_JOBS[r.job];
            const mins = Math.floor((Date.now() - r.started_at) / 60000);
            const doneToday = r.minutes_today >= VILLAGE_MAX_MINUTES_PER_DAY;
            lines.push(
              doneToday
                ? `• 🃏 *${r.name}* (Nv ${r.level}) — ${job?.emoji ?? ''} ${job?.label ?? r.job} · ya hizo las 8 h de hoy 😴`
                : `• 🃏 *${r.name}* (Nv ${r.level}) — ${job?.emoji ?? ''} ${job?.label ?? r.job} · lleva ${mins} min`,
            );
          }
          lines.push('');
          lines.push('Recibe lo que ganó con /cosechar.');
        }
        lines.push('');
        lines.push(`💠 Fragmentos: ${frags}`);
        lines.push(`Trabajos (máx. ${VILLAGE_MAX_MINUTES_PER_DAY / 60} h por carta por día):`);
        lines.push(jobs);
        lines.push('');
        lines.push('Para mandar trabajar: /aldea <nombre> <trabajo> (ej.: /aldea goku mina).');
        await ctx.reply(lines.join('\n'));
        return;
      }
      const job = normalizeName(ctx.args[ctx.args.length - 1]);
      const name = sanitize(ctx.args.slice(0, -1).join(' '), 100);
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      const res = assignVillageJob(ctx.db, ctx.senderJid, card.id, job);
      if (!res.ok) {
        await ctx.reply(`No: ${res.reason}.\n\nTrabajos: ${Object.keys(VILLAGE_JOBS).join(', ')}`);
        return;
      }
      const j = VILLAGE_JOBS[job];
      await ctx.reply(
        `🏡 🃏 *${card.name}* fue ${j.label.toLowerCase()} ${j.emoji}. ${j.creditsPerHour} 🪙 + ${j.xpPerHour} XP/h (máx. 8 h/día). Recibe con /cosechar.`,
      );
    },
  },
  {
    name: 'cosechar',
    description: 'Recibir lo que tus cartas ganaron trabajando en la aldea (créditos, XP de carta y fragmentos).',
    usage: '/cosechar',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const res = harvestVillage(ctx.db, ctx.senderJid);
      if (res.perCard.length === 0) {
        await ctx.reply('No tienes cartas trabajando en la aldea. Manda una con /aldea <nombre> <trabajo>.');
        return;
      }
      const totalMinutes = res.perCard.reduce((a, p) => a + p.minutes, 0);
      if (totalMinutes === 0) {
        await ctx.reply('Tus cartas apenas empezaron. Déjalas trabajar un poco y vuelve con /cosechar.');
        return;
      }
      if (res.credits > 0) {
        addCredits(ctx.db, ctx.senderJid, res.credits);
        logTransaction(ctx.db, ctx.senderJid, groupId, 'ganancia', res.credits, 'Cosecha de la aldea');
      }
      if (res.fragments > 0) addFragments(ctx.db, ctx.senderJid, res.fragments);
      const lines: string[] = ['🌾 *Cosecha lista!*', ''];
      for (const p of res.perCard) {
        if (p.minutes === 0) continue;
        const up = p.leveledUp > 0 ? ` · 🆙 subió ${p.leveledUp} ${p.leveledUp === 1 ? 'nivel' : 'niveles'}!` : '';
        lines.push(`• 🃏 *${p.name}* (${p.job}): ${p.minutes} min → +${p.credits} 🪙, +${p.xp} XP${up}${p.done ? ' · ya hizo las 8 h de hoy' : ''}`);
      }
      lines.push('');
      lines.push(`💰 Total: +${res.credits} créditos${res.fragments > 0 ? ` · 💠 +${res.fragments} fragmentos` : ''}`);
      lines.push(`Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`);
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'arena',
    description: 'Arena del grupo: ranking de poder, batallas y página web. /arena @persona para desafiar.',
    usage: '/arena [@persona]',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const panelUrl = `${panelBase(ctx)}/arena?group=${encodeURIComponent(groupId)}`;
      const rival = targetJid(ctx);
      if (!rival) {
        const ranking = arenaRanking(ctx.db, groupId, 5);
        const battles = listArenaBattles(ctx.db, groupId, 3);
        const lines: string[] = ['⚔️ *Arena del grupo*', ''];
        if (ranking.length === 0) {
          lines.push('Nadie tiene cartas aún. Saca la primera con /rw!');
        } else {
          lines.push('*Top de poder:*');
          ranking.forEach((r, i) => {
            lines.push(`${i + 1}. ${displayName(ctx, r.user_jid)} — ${r.power.toLocaleString('es-ES')} de poder (${r.cards} cartas)`);
          });
          lines.push('');
        }
        if (battles.length > 0) {
          lines.push('*Últimas batallas:*');
          for (const b of battles) {
            lines.push(`• ${displayName(ctx, b.winner_jid)} ganó de ${displayName(ctx, b.loser_jid)} (${b.winner_power} vs ${b.loser_power})`);
          }
          lines.push('');
        }
        lines.push('Para desafiar alguien: /arena @persona (el ganador lleva 50 créditos).');
        lines.push(`🌐 Arena web del grupo: ${panelUrl}`);
        lines.push('(La página vive en el panel del bot; ábrela donde el bot está corriendo.)');
        await ctx.reply(lines.join('\n'));
        return;
      }
      if (rival === ctx.senderJid) {
        await ctx.reply('No, no se puede luchar contra ti mismo.');
        return;
      }
      const myPower = userPower(ctx.db, ctx.senderJid, groupId);
      const rivalPower = userPower(ctx.db, rival, groupId);
      if (myPower === 0) {
        await ctx.reply('No tienes cartas. Saca una con /rw primero.');
        return;
      }
      if (rivalPower === 0) {
        await ctx.reply(`${displayName(ctx, rival)} no tiene cartas. No tiene con lo que luchar.`);
        return;
      }
      const cd = claimCooldown(ctx.db, `arena:${ctx.senderJid}`, ARENA_COOLDOWN_MS);
      if (!cd.ok) {
        const mins = Math.ceil((cd.nextAt - Date.now()) / 60000);
        await ctx.reply(`Espera, guerrero. Tu próxima batalla es en ${mins} min.`);
        return;
      }
      const myRoll = myPower * (0.85 + Math.random() * 0.3);
      const rivalRoll = rivalPower * (0.85 + Math.random() * 0.3);
      const iWin = myRoll >= rivalRoll;
      const winner = iWin ? ctx.senderJid : rival;
      const loser = iWin ? rival : ctx.senderJid;
      const winnerPower = iWin ? myPower : rivalPower;
      const loserPower = iWin ? rivalPower : myPower;
      recordBattle(ctx.db, groupId, winner, loser, winnerPower, loserPower);
      const loserBalance = getCredits(ctx.db, loser);
      const prize = Math.min(ARENA_PRIZE, loserBalance);
      if (prize > 0) {
        addCredits(ctx.db, loser, -prize);
        addCredits(ctx.db, winner, prize);
        logTransaction(ctx.db, winner, groupId, 'ganancia', prize, `Ganó batalla en la arena vs ${loser}`);
        logTransaction(ctx.db, loser, groupId, 'gasto', -prize, `Perdió batalla en la arena vs ${winner}`);
      }
      await ctx.reply(
        `⚔️ *BATALLA EN LA ARENA!*\n\n` +
        `🥊 ${displayName(ctx, ctx.senderJid)} (${myPower.toLocaleString('es-ES')} de poder) vs ${displayName(ctx, rival)} (${rivalPower.toLocaleString('es-ES')} de poder)\n\n` +
        `🏆 *Ganó ${displayName(ctx, winner)}!* (${Math.round(iWin ? myRoll : rivalRoll).toLocaleString('es-ES')} vs ${Math.round(iWin ? rivalRoll : myRoll).toLocaleString('es-ES')})\n` +
        (prize > 0 ? `💰 Se llevó ${prize} créditos de ${displayName(ctx, loser)}.` : `💰 ${displayName(ctx, loser)} no tenía créditos para perder.`) +
        `\n\nMira el ranking con /arena y la página web: ${panelUrl}`,
      );
    },
  },
  {
    name: 'subasta',
    description: 'Subastar una carta por 10 minutos: las pujas son números sueltos en el chat.',
    usage: '/subasta <nombre> <precio inicial>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      await settleAuctions(ctx);
      const price = parsePrice(ctx.args[ctx.args.length - 1]);
      const name = sanitize(ctx.args.slice(0, -1).join(' '), 100);
      if (!price || !name) {
        await ctx.reply('Uso: /subasta <nombre> <precio inicial> (ej.: /subasta goku 1000).');
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      if (card.favorite === 1) {
        await ctx.reply(`*${card.name}* es tu favorita, está protegida. No se puede subastar.`);
        return;
      }
      const auction = createAuction(ctx.db, groupId, ctx.senderJid, card.id, price);
      if (!auction) {
        await ctx.reply('No se pudo crear la subasta. ¿Ya hay una activa en el grupo o la carta está a la venta?');
        return;
      }
      const img = await renderUserCard(card, ctx.senderName);
      await sendCardImage(
        ctx,
        img,
        `🔨 *¡SUBASTA ABIERTA, GENTE!*\n\n🃏 *${card.name}* — ${rarityLine(card)} · Nv ${card.level}\n💰 Precio inicial: ${price.toLocaleString('es-ES')} créditos\n⏰ Dura 10 minutos — termina a las ${new Date(auction.ends_at).toLocaleTimeString('es-ES', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}\n\nPara pujar, escriban un número en el chat (mínimo +10 créditos sobre la puja actual).\nQuién dé más lleva y el vendedor recibe. ¡A pujar!`,
      );
    },
  },
  {
    name: 'mejorar',
    description: 'Subir el nivel de una carta: cuesta créditos y fragmentos, y aumenta el valor de ella.',
    usage: '/mejorar <nombre>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const name = sanitize(ctx.text, 100);
      if (!name) {
        await ctx.reply('Cuál carta mejoras? Uso: /mejorar <nombre> (ej.: /mejorar goku).');
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      if (card.level >= CARD_MAX_LEVEL) {
        await ctx.reply(
          `*${card.name}* ya está en el top (Nv ${CARD_MAX_LEVEL}). No sube más con /mejorar — para subir una estrella usa /despertar ${card.name}.`,
        );
        return;
      }
      const cost = upgradeCardCost(card);
      const balance = getCredits(ctx.db, ctx.senderJid);
      const frags = getFragments(ctx.db, ctx.senderJid);
      if (balance < cost.credits || frags < cost.fragments) {
        await ctx.reply(
          `No se puede. Mejorar *${card.name}* para el Nv ${card.level + 1} cuesta ${cost.credits} 🪙 y ${cost.fragments} fragmentos. Tienes ${balance} 🪙 y ${frags} fragmentos.`,
        );
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -cost.credits);
      addFragments(ctx.db, ctx.senderJid, -cost.fragments);
      const upgraded = upgradeCard(ctx.db, card.id);
      logTransaction(ctx.db, ctx.senderJid, groupId, 'gasto', -cost.credits, `Mejoró carta: ${card.name} para el Nv ${upgraded?.level ?? card.level + 1}`);
      const newValue = upgraded ? userCardValue(upgraded) : 0;
      const caption = `🆙 *${card.name} subió de nivel!* Nv ${upgraded?.level} · ${'★'.repeat(upgraded?.stars ?? card.stars)}\n🪙 valor: ${newValue.toLocaleString('es-ES')} 🪙 · costó ${cost.credits} 🪙 y ${cost.fragments} fragmentos.`;
      if (upgraded) {
        const img = await renderUserCard(upgraded, ctx.senderName);
        await sendCardImage(ctx, img, caption);
      } else {
        await ctx.reply(caption);
      }
    },
  },
  {
    name: 'personajes',
    description: 'Lista de todos los personajes del catálogo (20 por página).',
    usage: '/personajes [página]',
    category: 'cartas',
    handler: async (ctx) => {
      const page = Math.max(1, Number.parseInt(ctx.args[0] ?? '1', 10) || 1);
      const total = countCharacters(ctx.db);
      const pages = Math.ceil(total / 20);
      const chars = listCharacters(ctx.db, Math.min(page, pages), 20);
      const lines: string[] = [`📚 *Personajes* — página ${Math.min(page, pages)}/${pages} (${total} en total)`, ''];
      for (const c of chars) {
        lines.push(`${RARITY_META[c.rarity].emoji} *${c.name}* — ${c.series} · ${c.baseValue.toLocaleString('es-ES')} 🪙`);
      }
      lines.push('');
      lines.push(pages > 1 ? `Usa /personajes ${Math.min(page + 1, pages)} para ver más.` : '');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'favorita',
    description: 'Proteger una carta: tu favorita no se puede robar, vender ni dar.',
    usage: '/favorita <nombre>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const name = sanitize(ctx.text, 100);
      if (!name) {
        const fav = getFavorite(ctx.db, ctx.senderJid, groupId);
        if (!fav) {
          await ctx.reply('No tienes favorita aún. Uso: /favorita <nombre>.');
          return;
        }
        await ctx.reply(`❤️ Tu favorita es *${fav.name}* (Nv ${fav.level}). Está protegida: nadie puede robar ni puedes vender.`);
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      const current = getFavorite(ctx.db, ctx.senderJid, groupId);
      if (current && current.id === card.id) {
        clearFavorite(ctx.db, ctx.senderJid, card.id);
        await ctx.reply(`Listo. *${card.name}* ya no es tu favorita: ahora se puede robar, vender o dar.`);
        return;
      }
      setFavorite(ctx.db, ctx.senderJid, card.id);
      await ctx.reply(`❤️ *${card.name}* ahora es tu carta favorita.\nEstá protegida: no se puede robar con /secuestrar, ni vender, ni dar, ni subastar.`);
    },
  },
  {
    name: 'liberar',
    description: 'Vender una carta para el banco por 50% del valor.',
    usage: '/liberar <nombre>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const name = sanitize(ctx.text, 100);
      if (!name) {
        await ctx.reply('Cuál carta liberas? Uso: /liberar <nombre> (ej.: /liberar yamcha).');
        return;
      }
      const card = findUserCardByName(ctx.db, ctx.senderJid, groupId, name);
      if (!card) {
        await ctx.reply(`No, no tienes "${name}" en ese grupo.`);
        return;
      }
      if (card.favorite === 1) {
        await ctx.reply(`*${card.name}* es tu favorita, está protegida. No se puede liberar.`);
        return;
      }
      if (card.on_sale === 1) {
        await ctx.reply(`*${card.name}* está a la venta o en subasta. Sácala primero.`);
        return;
      }
      const res = releaseCard(ctx.db, card.id);
      if (!res) {
        await ctx.reply('No dio para liberar esa carta.');
        return;
      }
      const balance = addCredits(ctx.db, ctx.senderJid, res.paid);
      logTransaction(ctx.db, ctx.senderJid, groupId, 'ganancia', res.paid, `Liberó carta: ${card.name}`);
      await ctx.reply(
        `💸 *Carta liberada.*\n\n🃏 *${card.name}* valía ${res.value.toLocaleString('es-ES')} créditos y el banco te pagó *${res.paid} créditos* (50%).\n💰 Saldo actual: ${balance} créditos.`,
      );
    },
  },
  {
    name: 'cambio',
    description: 'Proponer un intercambio de cartas: el otro acepta con /aceptarcambio <código>.',
    usage: '/cambio @persona <tu carta> por <carta de él> [créditos que das]',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const to = targetJid(ctx);
      if (!to) {
        await ctx.reply('Con quién cambias? Uso: /cambio @persona <tu carta> por <carta de él> [créditos].');
        return;
      }
      if (to === ctx.senderJid) {
        await ctx.reply('No, no se puede intercambiar contigo mismo.');
        return;
      }
      const rest = sanitize(ctx.text.replace(/@\d{6,20}/g, '').trim(), 200);
      const m = rest.match(/^(.+?)\s+por\s+(.+)$/i);
      if (!m) {
        await ctx.reply('Uso: /cambio @persona <tu carta> por <carta de él> [créditos] (ej.: /cambio @juan goku por vegeta 100).');
        return;
      }
      const myName = m[1].trim();
      let theirPart = m[2].trim();
      let credits = 0;
      const creditMatch = theirPart.match(/^(.*?)\s+(\d+)$/);
      if (creditMatch) {
        theirPart = creditMatch[1].trim();
        credits = Number.parseInt(creditMatch[2], 10);
      }
      const myCard = findUserCardByName(ctx.db, ctx.senderJid, groupId, myName);
      if (!myCard) {
        await ctx.reply(`No, no tienes "${myName}" en ese grupo.`);
        return;
      }
      const theirCard = findUserCardByName(ctx.db, to, groupId, theirPart);
      if (!theirCard) {
        await ctx.reply(`${displayName(ctx, to)} no tiene "${theirPart}" en ese grupo.`);
        return;
      }
      if (credits > 0 && getCredits(ctx.db, ctx.senderJid) < credits) {
        await ctx.reply(`No se puede: quieres dar ${credits} créditos y tienes ${getCredits(ctx.db, ctx.senderJid)}.`);
        return;
      }
      const code = createTrade(ctx.db, groupId, ctx.senderJid, to, myCard.id, theirCard.id, credits);
      if (!code) {
        await ctx.reply('No se pudo crear el intercambio. Una de las cartas es favorita o está a la venta?');
        return;
      }
      await ctx.reply(
        `🔄 *Propuesta de intercambio!*\n\n${ctx.senderName} ofrece 🃏 *${myCard.name}* (Nv ${myCard.level}) por 🃏 *${theirCard.name}* (Nv ${theirCard.level}) de ${displayName(ctx, to)}` +
          (credits > 0 ? ` + ${credits} créditos` : '') +
          `.\n\n🔑 Código: \`${code}\` (vence en 10 min)\n${displayName(ctx, to)}, acepta con /aceptarcambio ${code}`,
      );
    },
  },
  {
    name: 'aceptarcambio',
    description: 'Aceptar un intercambio propuesto con /cambio.',
    usage: '/aceptarcambio <código>',
    category: 'cartas',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const code = sanitize(ctx.args[0] ?? '', 20).toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /aceptarcambio <código> (ex: /aceptarcambio AB12).');
        return;
      }
      const trade = getTrade(ctx.db, code);
      if (!trade) {
        await ctx.reply(`No, no hay ningún intercambio con el código \`${code}\`.`);
        return;
      }
      if (trade.credits > 0 && getCredits(ctx.db, trade.from_jid) < trade.credits) {
        await ctx.reply(`No: ${displayName(ctx, trade.from_jid)} ya no tiene los ${trade.credits} créditos del trato.`);
        return;
      }
      const res = acceptTrade(ctx.db, code, ctx.senderJid);
      if (!res.ok) {
        await ctx.reply(`No: ${res.reason}.`);
        return;
      }
      if (trade.credits > 0) {
        addCredits(ctx.db, trade.from_jid, -trade.credits);
        addCredits(ctx.db, trade.to_jid, trade.credits);
        logTransaction(ctx.db, trade.from_jid, groupId, 'gasto', -trade.credits, `Intercambio ${code}: créditos para el otro`);
        logTransaction(ctx.db, trade.to_jid, groupId, 'ganancia', trade.credits, `Intercambio ${code}: créditos recibidos`);
      }
      const myCard = getUserCard(ctx.db, trade.to_card_id);
      const theirCard = getUserCard(ctx.db, trade.from_card_id);
      await ctx.reply(
        `🔄 *¡Intercambio hecho, gente!*\n\n${displayName(ctx, trade.from_jid)} ahora tiene 🃏 *${myCard?.name ?? '???'}* y ${displayName(ctx, trade.to_jid)} tiene 🃏 *${theirCard?.name ?? '???'}*` +
          (trade.credits > 0 ? ` + ${trade.credits} créditos` : '') +
          `.\nTrato justo, gente!`,
      );
    },
  },
];

/**
 * Pujas de subasta: un número suelto en el chat es una puja si hay una
 * subasta activa en el grupo. Devuelve true si el mensaje era una puja.
 */
export async function handleAuctionBid(ctx: CommandContext, text: string): Promise<boolean> {
  if (!ctx.groupId || !/^\d+$/.test(text.trim())) return false;
  const auction = getActiveAuction(ctx.db, ctx.groupId);
  if (!auction) return false;
  // Cierra primero si ya venció (la puja llega tarde).
  await settleAuctions(ctx);
  const active = getActiveAuction(ctx.db, ctx.groupId);
  if (!active || active.id !== auction.id) return true; // cerró con la puja
  const amount = Number.parseInt(text.trim(), 10);
  if (getCredits(ctx.db, ctx.senderJid) < amount) {
    await ctx.reply(`No: quieres pujar ${amount} créditos y no se puede. Gana créditos primero.`);
    return true;
  }
  const res = placeBid(ctx.db, active.id, ctx.senderJid, amount);
  if (!res.ok) {
    await ctx.reply(`No: ${res.reason}.`);
    return true;
  }
  const minsLeft = Math.max(0, Math.ceil((active.ends_at - Date.now()) / 60000));
  await ctx.reply(
    `🔨 *¡Puja registrada!*\n\n${ctx.senderName} pujó *${amount.toLocaleString('es-ES')} créditos* por 🃏 *${active.name}*.\nFaltan ~${minsLeft} min de subasta.`,
  );
  return true;
}

/** ¿Tiene una subasta activa en el grupo? (para el router, antes de llamar el hook). */
export function hasActiveAuction(db: CommandContext['db'], groupId: string): boolean {
  return getActiveAuction(db, groupId) !== null;
}

export { SPAWN_DURATION_MS, AUCTION_DURATION_MS };
