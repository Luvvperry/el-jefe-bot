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
        `🛒 *Tienda* · saldo: ${balance} 🪙\n${lines.join('\n\n')}\n/comprar <objeto> · /inventario`,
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
        await ctx.reply('¿qué, wey? /comprar <objeto> · mira /tienda');
        return;
      }
      const item = getShopItem(ctx.db, query);
      if (!item || item.in_shop !== 1) {
        await ctx.reply('nel, wey, eso no lo vendo. /tienda');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (balance < item.price) {
        await ctx.reply(`nel, no te alcanza: *${item.name}* cuesta ${item.price} 🪙 y tienes ${balance}.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -item.price);
      addInventoryItem(ctx.db, ctx.senderJid, item.id, 1);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'compra', -item.price, `Compró ${item.name}`);
      const newBalance = getCredits(ctx.db, ctx.senderJid);
      await ctx.reply(`🛒 *${item.name}* ${item.emoji} comprado por ${item.price} 🪙 · ${effectText(item)} · saldo: ${newBalance}\n/usar ${item.id}`);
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
        await ctx.reply('inventario vacío, wey. /tienda o /pescar.');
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
        lines.push(`🛡️ anti-robo activo ${mins} min más.`);
        lines.push('');
      }
      lines.push('/usar <objeto> para usar uno.');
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
        await ctx.reply('¿qué, wey? /usar <objeto> · mira /inventario');
        return;
      }
      const item = getShopItem(ctx.db, query);
      if (!item) {
        await ctx.reply('nel, ese objeto no existe, wey. /inventario');
        return;
      }
      const qty = getInventoryQty(ctx.db, ctx.senderJid, item.id);
      if (qty < 1) {
        await ctx.reply(`no tienes *${item.name}*, wey. /tienda${item.id === 'pez' ? ' o /pescar' : ''}`);
        return;
      }
      if (item.effect_kind === 'shield') {
        const expiresAt = activateShield(ctx.db, ctx.senderJid, item.id, item.effect_hours);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'uso', 0, `Activó ${item.name} (${item.effect_hours} h)`);
        const until = new Date(expiresAt).toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' });
        await ctx.reply(`🛡️ *${item.name} activada* — anti-robo ${item.effect_hours} h (hasta las ${until}).`);
        return;
      }
      if (item.effect_kind === 'fish') {
        // Vender todo el pescado de una vez.
        const total = qty * item.effect_min;
        removeInventoryItem(ctx.db, ctx.senderJid, item.id, qty);
        const balance = addCredits(ctx.db, ctx.senderJid, total);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', total, `Vendió ${qty} ${qty === 1 ? 'pez' : 'peces'}`);
        await ctx.reply(`🐟 vendiste ${qty} ${qty === 1 ? 'pez' : 'peces'} por *${total} 🪙* · saldo: ${balance}`);
        return;
      }
      removeInventoryItem(ctx.db, ctx.senderJid, item.id, 1);
      if (item.effect_kind === 'xp') {
        const amount = randInt(item.effect_min, item.effect_max);
        const { info, leveledUp } = addXp(ctx.db, ctx.senderJid, amount);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'uso', 0, `Usó ${item.name} (+${amount} XP)`);
        await ctx.reply(
          `${item.emoji} *${item.name} usado* +${amount} XP · ${info.xp} XP (nivel ${info.level})` +
            (leveledUp ? ` · 🎉 ¡nivel ${info.level}!` : ''),
        );
        return;
      }
      if (item.effect_kind === 'credits') {
        const amount = randInt(item.effect_min, item.effect_max);
        const balance = addCredits(ctx.db, ctx.senderJid, amount);
        logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', amount, `Usó ${item.name}`);
        await ctx.reply(`${item.emoji} *${item.name} usado* +${amount} 🪙 · saldo: ${balance}`);
        return;
      }
      await ctx.reply('ese objeto no tiene efecto todavía, wey.');
    },
  },
];
