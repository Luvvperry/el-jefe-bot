import type { CommandDef, CommandContext } from '../types';
import {
  addCredits,
  getCredits,
  getVault,
  addVault,
  claimCooldown,
  getCooldownRemaining,
  saveBlackjack,
  getBlackjack,
  clearBlackjack,
  addXp,
  logTransaction,
  addInventoryItem,
  hasActiveShield,
  getDailyRemaining,
} from '../database';
import { pick, mentionOf, sanitize } from '../utils/text';
import { evaluateRoulette, rouletteColor, type RouletteColor, newDeck, blackjackValue, formatHand, dealerPlay, resolveBlackjack, cardLabel } from '../social/games';
import { renderRoulette, rouletteResultCaption } from '../media/roulette';
import { getLogger } from '../utils/logger';

const log = getLogger();

function formatRemaining(ms: number): string {
  const totalMin = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m} minutos`;
  return `${h}h ${m}m`;
}

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

async function cooldownReply(ctx: CommandContext, key: string, cooldownMs: number): Promise<boolean> {
  const claim = claimCooldown(ctx.db, key, cooldownMs);
  if (!claim.ok) {
    await ctx.reply(`⏰ nel, wey, en ${formatRemaining(claim.nextAt - Date.now())}.`);
    return false;
  }
  return true;
}

async function giveCredits(ctx: CommandContext, amount: number, lines: string[], desc = 'Ganancia'): Promise<void> {
  const balance = addCredits(ctx.db, ctx.senderJid, amount);
  logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', amount, desc);
  await ctx.reply(`${lines.join(' ')} +${amount} 🪙 · saldo: ${balance}`);
}

interface MoneyAction {
  name: string;
  aliases?: string[];
  cooldownMs: number;
  description: string;
  usage: string;
  run: (ctx: CommandContext) => Promise<void>;
}

function moneyCommand(action: MoneyAction): CommandDef {
  return {
    name: action.name,
    aliases: action.aliases,
    description: action.description,
    usage: action.usage,
    category: 'economia',
    handler: async (ctx) => {
      const key = `${action.name}:${ctx.senderJid}`;
      if (!(await cooldownReply(ctx, key, action.cooldownMs))) return;
      try {
        await action.run(ctx);
      } catch (err) {
        log.error({ err }, `Error en /${action.name}`);
        await ctx.reply('alv, se atoró. inténtalo de nuevo.');
      }
    },
  };
}

const JOB_LINES = [
  'Limpiaste el taller del Don y te pagó',
  'Repartiste tacos en la moto y te dieron propina',
  'Ayudaste a cargar cajas en el mercado',
  'Lavaste coches en la esquina',
  'Vendiste limonada en el parque',
  'Cuidaste al perro del vecino',
];

const CRIME_LINES = [
  'Te metiste a la tienda y saliste con la bolsa llena',
  'Le quitaste la cartera al turista distraído',
  'Hackeaste el cajero de la esquina',
  'Vendiste unos tenis "caídos del camión"',
];

const ADVENTURE_LINES = [
  'Te fuiste de aventura al cerro y encontraste una mochila con feria',
  'Exploraste una casa abandonada y hallaste monedas viejas',
  'Seguiste un mapa del tesoro y cavaste donde decía la X',
  'Te perdiste en el bosque y un duende te dio unas monedas',
];

const STREAM_LINES = [
  'Hiciste un stream jugando y te llovieron donaciones',
  'Te pusiste a cantar en vivo y te mandaron rosas (que valen feria)',
  'Streameaste un torneo y te patrocinaron',
];

const HUNT_LINES = [
  'Cazaste un conejo gordo en el monte',
  'Atrapaste un venado (con todo y suerte)',
  'Cazaste patos en el lago',
];

const FISH_LINES = [
  'Pescaste un pez gordo en el río',
  'Sacaste una bota vieja... y dentro había monedas',
  'Pescaste un bagre enorme',
];

const MINE_LINES = [
  'Picaste en la mina y sacaste oro',
  'Encontraste una veta de plata',
  'Minaste criptomonedas con la compu prestada',
];

const BEG_LINES = [
  'Te pusiste en la esquina con tu cartelito y te dieron unas monedas',
  'Pediste limosna afuera del Oxxo y te fue bien',
  'Contaste tu historia triste en el metro y te dieron feria',
];

const BJ_EXPIRY_MS = 5 * 60 * 1000;

interface BjState {
  bet: number;
  player: number[];
  dealer: number[];
  deck: number[];
}

function bjStateFromDb(raw: string): BjState {
  return JSON.parse(raw) as BjState;
}

export const economiaCommands: CommandDef[] = [
  moneyCommand({
    name: 'trabajar',
    cooldownMs: 20 * 60 * 1000,
    description: 'Trabajar y ganar créditos (cada 20 min).',
    usage: '/trabajar',
    run: async (ctx) => {
      const amount = randInt(30, 80);
      await giveCredits(ctx, amount, [`💼 ${pick(JOB_LINES)}`], 'Trabajo');
    },
  }),
  moneyCommand({
    name: 'crimen',
    cooldownMs: 30 * 60 * 1000,
    description: 'Cometer un crimen: ganas o te atrapan (cada 30 min).',
    usage: '/crimen',
    run: async (ctx) => {
      if (Math.random() < 0.6) {
        const amount = randInt(50, 150);
        await giveCredits(ctx, amount, [`😈 ${pick(CRIME_LINES)}`], 'Crimen');
      } else {
        const loss = randInt(10, 30);
        const balance = addCredits(ctx.db, ctx.senderJid, -loss);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -loss, 'Multa por crimen');
        await ctx.reply(`🚔 te cacharon, wey. multa -${loss} 🪙 · saldo: ${balance}`);
      }
    },
  }),
  moneyCommand({
    name: 'mendigar',
    aliases: ['pedir'],
    cooldownMs: 5 * 60 * 1000,
    description: 'Pedir limosna y ganar unas monedas (cada 5 min).',
    usage: '/mendigar',
    run: async (ctx) => {
      const amount = randInt(5, 25);
      await giveCredits(ctx, amount, [`🥺 ${pick(BEG_LINES)}`], 'Limosna');
    },
  }),
  moneyCommand({
    name: 'cazar',
    cooldownMs: 10 * 60 * 1000,
    description: 'Ir de cacería y ganar créditos (cada 10 min).',
    usage: '/cazar',
    run: async (ctx) => {
      const amount = randInt(20, 60);
      await giveCredits(ctx, amount, [`🏹 ${pick(HUNT_LINES)}`], 'Cacería');
    },
  }),
  moneyCommand({
    name: 'minar',
    cooldownMs: 15 * 60 * 1000,
    description: 'Minar y ganar créditos (cada 15 min).',
    usage: '/minar',
    run: async (ctx) => {
      const amount = randInt(25, 70);
      await giveCredits(ctx, amount, [`⛏️ ${pick(MINE_LINES)}`], 'Minería');
    },
  }),
  moneyCommand({
    name: 'hackear',
    aliases: ['hack'],
    cooldownMs: 40 * 60 * 1000,
    description: 'Hackear: todo o nada (cada 40 min).',
    usage: '/hackear',
    run: async (ctx) => {
      if (Math.random() < 0.45) {
        const amount = randInt(100, 300);
        await giveCredits(ctx, amount, [`💻 hackeo limpio, ni te vieron`], 'Hackeo');
      } else {
        const loss = 50;
        const balance = addCredits(ctx.db, ctx.senderJid, -loss);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -loss, 'Multa por hackeo detectado');
        await ctx.reply(`💻 te detectaron, wey. multa -${loss} 🪙 · saldo: ${balance}`);
      }
    },
  }),
  moneyCommand({
    name: 'streamear',
    aliases: ['stream'],
    cooldownMs: 15 * 60 * 1000,
    description: 'Hacer stream y ganar donaciones (cada 15 min).',
    usage: '/streamear',
    run: async (ctx) => {
      const amount = randInt(20, 80);
      await giveCredits(ctx, amount, [`📺 ${pick(STREAM_LINES)}`], 'Stream');
    },
  }),
  moneyCommand({
    name: 'pescar',
    cooldownMs: 4 * 60 * 1000,
    description: 'Ir a pescar y ganar créditos (cada 4 min).',
    usage: '/pescar',
    run: async (ctx) => {
      const amount = randInt(10, 40);
      const balance = addCredits(ctx.db, ctx.senderJid, amount);
      addInventoryItem(ctx.db, ctx.senderJid, 'pez', 1);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', amount, 'Pesca');
      await ctx.reply(`🎣 ${pick(FISH_LINES)} +${amount} 🪙 · 🐟 +1 pez (/inventario) · saldo: ${balance}`);
    },
  }),
  moneyCommand({
    name: 'aventura',
    cooldownMs: 90 * 1000,
    description: 'Ir de aventura y encontrar tesoros (cada 90 segundos).',
    usage: '/aventura',
    run: async (ctx) => {
      const amount = randInt(15, 60);
      await giveCredits(ctx, amount, [`🗺️ ${pick(ADVENTURE_LINES)}`], 'Aventura');
    },
  }),
  moneyCommand({
    name: 'prostituirse',
    cooldownMs: 25 * 60 * 1000,
    description: 'Salir a la calle a ganarse la vida (cada 25 min).',
    usage: '/prostituirse',
    run: async (ctx) => {
      if (Math.random() < 0.7) {
        const amount = randInt(40, 120);
        await giveCredits(
          ctx,
          amount,
          [`💋 saliste, la armaste y te pagaron`],
          'Prostitución',
        );
      } else {
        const loss = randInt(10, 25);
        const balance = addCredits(ctx.db, ctx.senderJid, -loss);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -loss, 'Te dejaron plantado (taxi)');
        await ctx.reply(`💋 te dejaron plantado, wey. perdiste -${loss} 🪙 (taxi) · saldo: ${balance}`);
      }
    },
  }),
  {
    name: 'economia',
    description: 'Ver qué comandos de dinero están listos y tu cartera/bóveda.',
    usage: '/economia',
    category: 'economia',
    handler: async (ctx) => {
      const money: { name: string; cooldownMs: number; label: string }[] = [
        { name: 'trabajar', cooldownMs: 20 * 60 * 1000, label: 'Trabajar' },
        { name: 'crimen', cooldownMs: 30 * 60 * 1000, label: 'Crimen' },
        { name: 'mendigar', cooldownMs: 5 * 60 * 1000, label: 'Mendigar' },
        { name: 'cazar', cooldownMs: 10 * 60 * 1000, label: 'Cazar' },
        { name: 'minar', cooldownMs: 15 * 60 * 1000, label: 'Minar' },
        { name: 'hackear', cooldownMs: 40 * 60 * 1000, label: 'Hackear' },
        { name: 'streamear', cooldownMs: 15 * 60 * 1000, label: 'Streamear' },
        { name: 'pescar', cooldownMs: 4 * 60 * 1000, label: 'Pescar' },
        { name: 'aventura', cooldownMs: 90 * 1000, label: 'Aventura' },
        { name: 'prostituirse', cooldownMs: 25 * 60 * 1000, label: 'Prostituirse' },
        { name: 'robar', cooldownMs: 20 * 60 * 1000, label: 'Robar' },
      ];
      const lines = money.map((m) => {
        const remaining = getCooldownRemaining(ctx.db, `${m.name}:${ctx.senderJid}`, m.cooldownMs);
        return remaining <= 0 ? `✅ /${m.name} — listo` : `⏰ /${m.name} — en ${formatRemaining(remaining)}`;
      });
      const dailyRemaining = ctx.groupId ? getDailyRemaining(ctx.db, ctx.senderJid, ctx.groupId) : 0;
      const dailyLine = dailyRemaining <= 0 ? '✅ /diario — listo para cobrar' : `⏰ /diario — en ${formatRemaining(dailyRemaining)}`;
      const wallet = getCredits(ctx.db, ctx.senderJid);
      const vault = getVault(ctx.db, ctx.senderJid);
      await ctx.reply(
        `💰 *Economía*\n${lines.join('\n')}\n${dailyLine}\n🪙 cartera: ${wallet} · 🔒 bóveda: ${vault} · 💵 total: ${wallet + vault}\n/registro · /tienda`,
      );
    },
  },
  {
    name: 'registro',
    description: 'Ver tus últimos movimientos: ganancias, gastos, transferencias y apuestas.',
    usage: '/registro',
    category: 'economia',
    handler: async (ctx) => {
      const { listTransactions } = await import('../database');
      const rows = listTransactions(ctx.db, ctx.senderJid, 15);
      if (rows.length === 0) {
        await ctx.reply('sin movimientos todavía, wey. /trabajar o /pescar y vuelve.');
        return;
      }
      const emoji: Record<string, string> = {
        ganancia: '🟢',
        gasto: '🔴',
        transferencia: '💸',
        apuesta: '🎰',
        compra: '🛒',
        uso: '✨',
        otro: '⚪',
      };
      const lines = rows.map((r) => {
        const date = new Date(r.created_at);
        const when = date.toLocaleString('es-MX', { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const sign = r.amount >= 0 ? '+' : '';
        return `${emoji[r.type] ?? '⚪'} ${when} — ${r.description}: ${sign}${r.amount} créditos`;
      });
      await ctx.reply(`🧾 *Registro*\n${lines.join('\n')}`);
    },
  },
  {
    name: 'robar',
    description: 'Robarle créditos a alguien del grupo (cada 20 min). La bóveda no se puede robar.',
    usage: '/robar @usuario',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿a quién, wey? /robar @usuario');
        return;
      }
      if (target === ctx.senderJid) {
        await ctx.reply('nel, a ti mismo no, wey 😅');
        return;
      }
      if (target === ctx.botJid) {
        await ctx.reply('¿robarme a mí? ni lo intentes, wey 😎');
        return;
      }
      const shield = hasActiveShield(ctx.db, target);
      if (shield) {
        const mins = Math.max(1, Math.ceil((shield.expiresAt - Date.now()) / 60000));
        await ctx.reply(`🛡️ nel, @${target.split('@')[0]} trae armadura ${mins} min más.`);
        return;
      }
      // Blindaje del Lote 6 (/blindaje, 12 h): también protege contra /robar.
      const { hasBlindaje } = await import('../database/lote6');
      if (hasBlindaje(ctx.db, target)) {
        await ctx.reply(`🛡️ nel, @${target.split('@')[0]} trae blindaje (12 h).`);
        return;
      }
      if (!(await cooldownReply(ctx, `robar:${ctx.senderJid}`, 20 * 60 * 1000))) return;
      const victimBalance = getCredits(ctx.db, target);
      if (victimBalance < 10) {
        await ctx.reply('ese compa ni 10 🪙 tiene, wey.');
        return;
      }
      if (Math.random() < 0.7) {
        const stolen = Math.min(randInt(10, 200), Math.floor(victimBalance * 0.15), victimBalance);
        addCredits(ctx.db, target, -stolen);
        const balance = addCredits(ctx.db, ctx.senderJid, stolen);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', stolen, `Robo a @${target.split('@')[0]}`);
        logTransaction(ctx.db, target, ctx.groupId, 'gasto', -stolen, 'Te robaron');
        await ctx.reply(`🥷 le quitaste ${stolen} 🪙 a @${target.split('@')[0]} · tu saldo: ${balance}`);
      } else {
        const fine = 50;
        const balance = addCredits(ctx.db, ctx.senderJid, -fine);
        addCredits(ctx.db, target, fine);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -fine, 'Multa por robo fallido');
        await ctx.reply(`🚔 te cacharon, wey. @${target.split('@')[0]} te cobró ${fine} 🪙 · tu saldo: ${balance}`);
      }
    },
  },
  {
    name: 'apostar',
    description: 'Apostar créditos a cara o cruz.',
    usage: '/apostar <cantidad> <cara|cruz>',
    category: 'economia',
    handler: async (ctx) => {
      const bet = Number.parseInt(ctx.args[0] ?? '', 10);
      const choice = ctx.args[1]?.toLowerCase();
      if (!Number.isInteger(bet) || bet <= 0 || (choice !== 'cara' && choice !== 'cruz')) {
        await ctx.reply('uso: /apostar 50 cara · saldo: ' + getCredits(ctx.db, ctx.senderJid) + ' 🪙');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (bet > balance) {
        await ctx.reply(`nel, no te alcanza: ${bet} vs ${balance} 🪙`);
        return;
      }
      const result = Math.random() < 0.5 ? 'cara' : 'cruz';
      if (result === choice) {
        const newBalance = addCredits(ctx.db, ctx.senderJid, bet);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', bet, `Apuesta ganada (${choice})`);
        await ctx.reply(`🪙 ${result} · ganaste +${bet} 🪙 · saldo: ${newBalance}`);
      } else {
        const newBalance = addCredits(ctx.db, ctx.senderJid, -bet);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', -bet, `Apuesta perdida (${choice})`);
        await ctx.reply(`🪙 ${result} · perdiste -${bet} 🪙 · saldo: ${newBalance}`);
      }
    },
  },
  {
    name: 'transferir',
    aliases: ['transfer', 'dar'],
    description: 'Enviarle créditos a otro integrante.',
    usage: '/transferir @usuario <cantidad>',
    category: 'economia',
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0] ?? null;
      const amountArg = ctx.args.find((a) => /^\d+$/.test(a));
      const amount = amountArg ? Number.parseInt(amountArg, 10) : NaN;
      if (!target || !Number.isInteger(amount) || amount < 10) {
        await ctx.reply('uso: /transferir @usuario 50 (mín. 10 🪙)');
        return;
      }
      if (target === ctx.senderJid) {
        await ctx.reply('nel, a ti mismo no, wey 😅');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (amount > balance) {
        await ctx.reply(`nel, no te alcanza: tienes ${balance} 🪙 y quieres mandar ${amount}.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -amount);
      const targetBalance = addCredits(ctx.db, target, amount);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'transferencia', -amount, `Transferencia a @${target.split('@')[0]}`);
      logTransaction(ctx.db, target, ctx.groupId, 'transferencia', amount, `Transferencia de @${ctx.senderJid.split('@')[0]}`);
      await ctx.reply(`💸 ${amount} 🪙 a @${target.split('@')[0]} · tu saldo: ${balance - amount} · saldo de @${target.split('@')[0]}: ${targetBalance}`);
    },
  },
  {
    name: 'banco',
    description: 'Ver tu cartera y tu bóveda (la bóveda no se puede robar).',
    usage: '/banco',
    category: 'economia',
    handler: async (ctx) => {
      const wallet = getCredits(ctx.db, ctx.senderJid);
      const vault = getVault(ctx.db, ctx.senderJid);
      await ctx.reply(`🏦 *Banco*\n🪙 cartera: ${wallet} · 🔒 bóveda: ${vault} · 💵 total: ${wallet + vault}\n/depositar <cantidad|todo> · /retirar <cantidad>`);
    },
  },
  {
    name: 'depositar',
    aliases: ['deposit'],
    description: 'Guardar créditos en la bóveda (protegidos de /robar).',
    usage: '/depositar <cantidad|todo>',
    category: 'economia',
    handler: async (ctx) => {
      const arg = (ctx.args[0] ?? '').toLowerCase();
      const wallet = getCredits(ctx.db, ctx.senderJid);
      let amount: number;
      if (arg === 'todo' || arg === 'all') {
        amount = wallet;
      } else {
        amount = Number.parseInt(arg, 10);
        if (!Number.isInteger(amount) || amount <= 0) {
          await ctx.reply('uso: /depositar 100 o /depositar todo');
          return;
        }
      }
      if (amount <= 0) {
        await ctx.reply('nel, no tienes nada que depositar, wey. /diario o /trabajar.');
        return;
      }
      if (amount > wallet) {
        await ctx.reply(`nel, solo tienes ${wallet} 🪙 en cartera.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -amount);
      const vault = addVault(ctx.db, ctx.senderJid, amount);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'otro', 0, `Depósito en bóveda (${amount})`);
      await ctx.reply(`🔒 +${amount} 🪙 a la bóveda · cartera: ${wallet - amount} · bóveda: ${vault}`);
    },
  },
  {
    name: 'retirar',
    aliases: ['withdraw'],
    description: 'Sacar créditos de la bóveda a la cartera.',
    usage: '/retirar <cantidad|todo>',
    category: 'economia',
    handler: async (ctx) => {
      const arg = (ctx.args[0] ?? '').toLowerCase();
      const vault = getVault(ctx.db, ctx.senderJid);
      let amount: number;
      if (arg === 'todo' || arg === 'all') {
        amount = vault;
      } else {
        amount = Number.parseInt(arg, 10);
        if (!Number.isInteger(amount) || amount <= 0) {
          await ctx.reply('uso: /retirar 100 o /retirar todo');
          return;
        }
      }
      if (amount <= 0) {
        await ctx.reply('nel, tu bóveda está vacía, wey. /depositar.');
        return;
      }
      if (amount > vault) {
        await ctx.reply(`nel, en la bóveda solo tienes ${vault} 🪙.`);
        return;
      }
      addVault(ctx.db, ctx.senderJid, -amount);
      const wallet = addCredits(ctx.db, ctx.senderJid, amount);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'otro', 0, `Retiro de bóveda (${amount})`);
      await ctx.reply(`💰 -${amount} 🪙 de la bóveda · cartera: ${wallet} · bóveda: ${vault - amount}`);
    },
  },
  {
    name: 'ruleta',
    description: 'Apostar en la ruleta: rojo o negro paga 2x, verde paga 14x.',
    usage: '/ruleta <rojo|negro|verde> <cantidad>',
    category: 'economia',
    handler: async (ctx) => {
      const choiceRaw = ctx.args[0]?.toLowerCase();
      const bet = Number.parseInt(ctx.args[1] ?? '', 10);
      const choice = choiceRaw === 'rojo' || choiceRaw === 'negro' || choiceRaw === 'verde' ? (choiceRaw as RouletteColor) : null;
      if (!choice || !Number.isInteger(bet) || bet <= 0) {
        await ctx.reply('Uso: /ruleta rojo 50 — rojo/negro pagan 2x, verde 14x.\nTu saldo: ' + getCredits(ctx.db, ctx.senderJid) + ' créditos.');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (bet > balance) {
        await ctx.reply(`Nel, wey, no te alcanza. Apostaste ${bet} pero solo tienes ${balance} créditos.`);
        return;
      }
      const spin = Math.floor(Math.random() * 37);
      const { win, payout, color } = evaluateRoulette(spin, choice, bet);
      let newBalance = addCredits(ctx.db, ctx.senderJid, -bet);
      if (payout > 0) newBalance = addCredits(ctx.db, ctx.senderJid, payout);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', payout - bet, `Ruleta (${choice}, salió ${spin})`);
      const caption = rouletteResultCaption(spin, color, win, payout, bet, newBalance);
      try {
        const img = await renderRoulette(spin);
        await ctx.sock.sendMessage(ctx.chatId, { image: img, caption }, { quoted: ctx.msg });
      } catch {
        await ctx.reply(caption);
      }
    },
  },
  {
    name: 'blackjack',
    aliases: ['bj21'],
    description: 'Jugar blackjack contra EL JEFE (21). Usa /bj pedir o /bj plantarse.',
    usage: '/blackjack <cantidad>',
    category: 'economia',
    handler: async (ctx) => {
      const bet = Number.parseInt(ctx.args[0] ?? '', 10);
      if (!Number.isInteger(bet) || bet <= 0) {
        await ctx.reply('¿cuánto, wey? /blackjack 50');
        return;
      }
      const existing = getBlackjack(ctx.db, ctx.senderJid);
      if (existing && existing.expiresAt > Date.now()) {
        await ctx.reply('ya tienes partida en curso, wey. /bj pedir o /bj plantarse.');
        return;
      }
      if (existing) clearBlackjack(ctx.db, ctx.senderJid);
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (bet > balance) {
        await ctx.reply(`nel, no te alcanza: ${bet} vs ${balance} 🪙`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -bet);
      const deck = newDeck();
      const player = [deck.pop() as number, deck.pop() as number];
      const dealer = [deck.pop() as number, deck.pop() as number];
      const state: BjState = { bet, player, dealer, deck };
      saveBlackjack(ctx.db, ctx.senderJid, JSON.stringify(state), Date.now() + BJ_EXPIRY_MS);
      const pv = blackjackValue(player);
      const dv = blackjackValue([dealer[0]]);
      if (pv === 21) {
        // Blackjack natural: paga 3:2.
        clearBlackjack(ctx.db, ctx.senderJid);
        const payout = Math.floor(bet * 2.5);
        const newBalance = addCredits(ctx.db, ctx.senderJid, payout);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', payout - bet, 'Blackjack natural');
        await ctx.reply(`🃏 *¡BLACKJACK!* tú: ${formatHand(player)} (${pv}) · yo: ${formatHand(dealer)} (${blackjackValue(dealer)})\n¡21 de una! +${payout} 🪙 · saldo: ${newBalance}`);
        return;
      }
      await ctx.reply(`🃏 tú: ${formatHand(player)} (${pv}) · yo: ${cardLabel(dealer[0])} + ❓\napuesta: ${bet} 🪙 (5 min) · /bj pedir · /bj plantarse`);
      void dv;
    },
  },
  {
    name: 'bj',
    description: 'Seguir tu partida de blackjack: pedir carta o plantarse.',
    usage: '/bj pedir | /bj plantarse',
    category: 'economia',
    handler: async (ctx) => {
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const saved = getBlackjack(ctx.db, ctx.senderJid);
      if (!saved) {
        await ctx.reply('sin partida, wey. /blackjack <cantidad>.');
        return;
      }
      if (saved.expiresAt <= Date.now()) {
        // Partida vencida: se devuelve la apuesta.
        const state = bjStateFromDb(saved.state);
        clearBlackjack(ctx.db, ctx.senderJid);
        const balance = addCredits(ctx.db, ctx.senderJid, state.bet);
        await ctx.reply(`tu partida venció (5 min), wey. te devolví ${state.bet} 🪙 · saldo: ${balance}`);
        return;
      }
      if (sub !== 'pedir' && sub !== 'plantarse') {
        await ctx.reply('uso: /bj pedir o /bj plantarse');
        return;
      }
      const state = bjStateFromDb(saved.state);
      if (sub === 'pedir') {
        const card = state.deck.pop() as number;
        state.player.push(card);
        const pv = blackjackValue(state.player);
        if (pv > 21) {
          clearBlackjack(ctx.db, ctx.senderJid);
          logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', -state.bet, 'Blackjack: te pasaste de 21');
          const balance = getCredits(ctx.db, ctx.senderJid);
          await ctx.reply(`🃏 te pasaste, wey. tú: ${formatHand(state.player)} (${pv}) · yo: ${formatHand(state.dealer)} (${blackjackValue(state.dealer)})\nperdiste -${state.bet} 🪙 · saldo: ${balance}`);
          return;
        }
        if (pv === 21) {
          // Automático: plantarse con 21.
          await finishBlackjack(ctx, state);
          return;
        }
        saveBlackjack(ctx.db, ctx.senderJid, JSON.stringify(state), saved.expiresAt);
        await ctx.reply(`🃏 tú: ${formatHand(state.player)} (${pv}) · yo: ${cardLabel(state.dealer[0])} + ❓\n/bj pedir · /bj plantarse`);
        return;
      }
      await finishBlackjack(ctx, state);
    },
  },
];

async function finishBlackjack(ctx: CommandContext, state: BjState): Promise<void> {
  clearBlackjack(ctx.db, ctx.senderJid);
  const { hand: dealerHand } = dealerPlay(state.dealer, state.deck);
  const outcome = resolveBlackjack(state.player, dealerHand);
  const pv = blackjackValue(state.player);
  const dv = blackjackValue(dealerHand);
  const base = `🃏 tú: ${formatHand(state.player)} (${pv}) · yo: ${formatHand(dealerHand)} (${dv})\n`;
  if (outcome === 'blackjack') {
    const payout = Math.floor(state.bet * 2.5);
    const balance = addCredits(ctx.db, ctx.senderJid, payout);
    logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', payout - state.bet, 'Blackjack ganado');
    await ctx.reply(`${base}¡BLACKJACK! +${payout} 🪙 · saldo: ${balance}`);
  } else if (outcome === 'win') {
    const payout = state.bet * 2;
    const balance = addCredits(ctx.db, ctx.senderJid, payout);
    logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', state.bet, 'Blackjack ganado');
    await ctx.reply(`${base}ganaste +${payout} 🪙 · saldo: ${balance}`);
  } else if (outcome === 'push') {
    const balance = addCredits(ctx.db, ctx.senderJid, state.bet);
    await ctx.reply(`${base}empate, te devuelvo ${state.bet} 🪙 · saldo: ${balance}`);
  } else {
    const balance = getCredits(ctx.db, ctx.senderJid);
    logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'apuesta', -state.bet, 'Blackjack perdido');
    await ctx.reply(`${base}perdiste -${state.bet} 🪙 😅 · saldo: ${balance}`);
  }
}
