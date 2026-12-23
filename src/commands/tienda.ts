import type { CommandDef } from '../types';
import {
  listShopItems,
  getShopItem,
  getInventory,
  getInventoryQty,
  removeInventoryItem,
  addInventoryItem,
  activateShield,
  hasActiveShield,
  getCredits,
  addCredits,
  addXp,
  logTransaction,
  type ShopItem,
} from '../database';
import { sanitize } from '../utils/text';

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function effectText(item: ShopItem): string {
  if (item.effect_kind === 'xp') return `+${item.effect_min} XP al usar`;
  if (item.effect_kind === 'credits') {
    return item.effect_min === item.effect_max
      ? `+${item.effect_min} créditos al usar`
      : `+${item.effect_min}–${item.effect_max} créditos al usar`;
  }
  if (item.effect_kind === 'shield') return `Anti-robo por ${item.effect_hours} h al usar`;
  if (item.effect_kind === 'fish') return `Se vende por ${item.effect_min} créditos al usar`;
  return '';
}

export const tiendaCommands: CommandDef[] = [
  {
    name: 'tienda',
    description: 'Ver la tienda de EL JEFE: objetos con efectos, se compran con créditos.',
    usage: '/tienda',
    category: 'economia',
    handler: async (ctx) => {
      const items = listShopItems(ctx.db);
      const balance = getCredits(ctx.db, ctx.senderJid);
      const lines = items.map(
        (it) => `${it.emoji} *${it.name}* — ${it.price} créditos\n   ${it.description}\n   Efecto: ${effectText(it)}`,
      );
      await ctx.reply(
        `🛒 *Tienda de EL JEFE*\n\nTu saldo: ${balance} créditos 🪙\n\n${lines.join('\n\n')}\n\nPara comprar: /comprar <objeto> (ej: /comprar pocionxp)\nPara ver lo que tienes: /inventario`,
      );
    },
  },
  {
    name: 'comprar',
    description: 'Comprar un objeto de la tienda con créditos.',
    usage: '/comprar <objeto>',
    category: 'economia',
    handler: async (ctx) => {
      const query = sanitize(ctx.text, 100);
      if (!query) {
        await ctx.reply('¿Qué quieres comprar, wey? Uso: /comprar <objeto>\nMira lo que hay con /tienda.');
        return;
      }
      const item = getShopItem(ctx.db, query);
      if (!item || item.in_shop !== 1) {
        await ctx.reply(`Nel, wey, no vendo eso aquí. Escribe /tienda para ver lo que hay.`);
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (balance < item.price) {
        await ctx.reply(`No te alcanza, wey. *${item.name}* cuesta ${item.price} créditos y solo tienes ${balance}. Gana feria con /trabajar o /pescar.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -item.price);
      addInventoryItem(ctx.db, ctx.senderJid, item.id, 1);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'compra', -item.price, `Compró ${item.name}`);
      const newBalance = getCredits(ctx.db, ctx.senderJid);
      await ctx.reply(
        `🛒 *Compra hecha, wey.*\n\nCompraste *${item.name}* ${item.emoji} por ${item.price} créditos.\nEfecto: ${effectText(item)}\n\n💰 Saldo actual: ${newBalance} créditos\n🎒 Ya está en tu inventario — úsalo con /usar ${item.id}`,
      );
    },
  },
  {
    name: 'inventario',
    description: 'Ver tus objetos y tu pesca.',
    usage: '/inventario',
    category: 'economia',
    handler: async (ctx) => {
      const rows = getInventory(ctx.db, ctx.senderJid);
      if (rows.length === 0) {
        await ctx.reply('Tu inventario está vacío, wey. Ve a /tienda a comprar algo o pesca con /pescar.');
        return;
      }
      const fish = rows.filter((r) => r.effect_kind === 'fish');
      const items = rows.filter((r) => r.effect_kind !== 'fish');
      const lines: string[] = ['🎒 *Tu inventario*', ''];
      if (items.length > 0) {
        lines.push('*Tus objetos:*');
        for (const r of items) {
          const shield = r.effect_kind === 'shield' && r.expires_at && r.expires_at > Date.now();
          const shieldNote = shield
            ? ` (activa hasta las ${new Date(r.expires_at as number).toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' })})`
            : '';
          const qtyText = r.qty > 0 ? ` x${r.qty}` : '';
          lines.push(`• ${r.emoji} *${r.name}*${qtyText} — ${effectText({ ...r, id: r.item_id, price: 0, in_shop: 0 } as ShopItem)}${shieldNote}`);
        }
        lines.push('');
      }
      if (fish.length > 0) {
        lines.push('*Tu pesca:*');
        for (const r of fish) {
          lines.push(`• ${r.emoji} *${r.name}* x${r.qty} — véndelo con /usar pez (${r.effect_min} créditos cada uno)`);
        }
        lines.push('');
      }
      const shield = hasActiveShield(ctx.db, ctx.senderJid);
      if (shield) {
        const mins = Math.max(1, Math.ceil((shield.expiresAt - Date.now()) / 60000));
        lines.push(`🛡️ Tienes protección anti-robo activa por ${mins} minutos más.`);
        lines.push('');
      }
      lines.push('Usa un objeto con /usar <objeto> (ej: /usar pocionxp).');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'usar',
    description: 'Usar un objeto de tu inventario y aplicar su efecto.',
    usage: '/usar <objeto>',
    category: 'economia',
    handler: async (ctx) => {
      const query = sanitize(ctx.text, 100);
      if (!query) {
        await ctx.reply('¿Qué quieres usar, wey? Uso: /usar <objeto>\nMira lo que tienes con /inventario.');
        return;
      }
      const item = getShopItem(ctx.db, query);
      if (!item) {
        await ctx.reply('Nel, ese objeto no existe, wey. Mira tu inventario con /inventario.');
        return;
      }
      const qty = getInventoryQty(ctx.db, ctx.senderJid, item.id);
      if (qty < 1) {
        await ctx.reply(`No tienes *${item.name}* en tu inventario, wey. Cómpralo en /tienda${item.id === 'pez' ? ' o pescalo con /pescar' : ''}.`);
        return;
      }
      if (item.effect_kind === 'shield') {
        const expiresAt = activateShield(ctx.db, ctx.senderJid, item.id, item.effect_hours);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'uso', 0, `Activó ${item.name} (${item.effect_hours} h)`);
        const until = new Date(expiresAt).toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' });
        await ctx.reply(`🛡️ *${item.name} activada, wey.*\n\nNadie te puede robar con /robar por ${item.effect_hours} horas (hasta las ${until}). Anda tranquilo con tu feria.`);
        return;
      }
      if (item.effect_kind === 'fish') {
        // Vender todo el pescado de una vez.
        const total = qty * item.effect_min;
        removeInventoryItem(ctx.db, ctx.senderJid, item.id, qty);
        const balance = addCredits(ctx.db, ctx.senderJid, total);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', total, `Vendió ${qty} ${qty === 1 ? 'pez' : 'peces'}`);
        await ctx.reply(`🐟 *Vendiste tu pesca, wey.*\n\n${qty} ${qty === 1 ? 'pez' : 'peces'} por *${total} créditos*.\n\n💰 Saldo actual: ${balance} créditos.`);
        return;
      }
      removeInventoryItem(ctx.db, ctx.senderJid, item.id, 1);
      if (item.effect_kind === 'xp') {
        const amount = randInt(item.effect_min, item.effect_max);
        const { info, leveledUp } = addXp(ctx.db, ctx.senderJid, amount);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'uso', 0, `Usó ${item.name} (+${amount} XP)`);
        await ctx.reply(
          `${item.emoji} *Usaste ${item.name}, wey.*\n\n+${amount} XP. Ahora tienes ${info.xp} XP (nivel ${info.level}).` +
            (leveledUp ? `\n\n🎉 ¡Subiste al *nivel ${info.level}*, crack!` : ''),
        );
        return;
      }
      if (item.effect_kind === 'credits') {
        const amount = randInt(item.effect_min, item.effect_max);
        const balance = addCredits(ctx.db, ctx.senderJid, amount);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', amount, `Usó ${item.name}`);
        await ctx.reply(`${item.emoji} *Usaste ${item.name}, wey.*\n\nGanaste *${amount} créditos*.\n\n💰 Saldo actual: ${balance} créditos.`);
        return;
      }
      await ctx.reply('Ese objeto no tiene efecto todavía, wey. Ya lo reviso.');
    },
  },
];
