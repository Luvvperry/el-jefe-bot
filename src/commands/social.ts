import type { CommandDef } from '../types';
import { topUsers, topUsersInGroup, getXpInfo, claimDaily, addCredits, addXp, DAILY_CREDITS, DAILY_XP, logTransaction } from '../database';
import { mentionOf } from '../utils/text';

function formatRemaining(ms: number): string {
  const totalMin = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m} minutos`;
  return `${h}h ${m}m`;
}

export const socialCommands: CommandDef[] = [
  {
    name: 'top',
    aliases: ['rank'],
    description: 'Mostrar el ranking de actividad (XP) del grupo.',
    usage: '/top',
    category: 'social',
    handler: async (ctx) => {
      const top = topUsers(ctx.db, 10);
      if (top.length === 0) {
        await ctx.reply('nadie tiene XP todavía, wey. hablen en el grupo.');
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = top.map((u, i) => {
        const medal = medals[i] ?? `${i + 1}.`;
        const name = u.name ?? mentionOf(u.jid);
        return `${medal} ${name} — Nivel ${u.level} (${u.xp} XP)`;
      });
      await ctx.reply(`🏆 *Top de actividad*\n${lines.join('\n')}`);
    },
  },
  {
    name: 'ranking',
    description: 'Ranking de XP del grupo (o global con /ranking global).',
    usage: '/ranking [global]',
    category: 'social',
    handler: async (ctx) => {
      const global = (ctx.args[0] ?? '').toLowerCase() === 'global';
      const top = global || !ctx.groupId ? topUsers(ctx.db, 10) : topUsersInGroup(ctx.db, ctx.groupId, 10);
      if (top.length === 0) {
        await ctx.reply('nadie tiene XP todavía, wey. hablen en el grupo.');
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = top.map((u, i) => {
        const medal = medals[i] ?? `${i + 1}.`;
        const name = u.name ?? mentionOf(u.jid);
        const you = u.jid === ctx.senderJid ? ' ← tú' : '';
        return `${medal} ${name} — Nivel ${u.level} (${u.xp} XP)${you}`;
      });
      const scope = global || !ctx.groupId ? 'global' : 'del grupo';
      const mine = top.findIndex((u) => u.jid === ctx.senderJid);
      await ctx.reply(
        `🏆 *Ranking ${scope}*\n${lines.join('\n')}\n${mine >= 0 ? `vas #${mine + 1}, wey.` : 'no estás en el top 10 todavía.'}`,
      );
    },
  },
  {
    name: 'nivel',
    description: 'Ver tu nivel y XP (alias de /perfil).',
    usage: '/nivel',
    category: 'social',
    handler: async (ctx) => {
      const info = getXpInfo(ctx.db, ctx.senderJid);
      await ctx.reply(
        `*Tu nivel, ${ctx.senderName}* — nivel ${info.level} · XP ${info.xp} · faltan ${info.xpForNextLevel - info.xp} XP para el ${info.level + 1}`,
      );
    },
  },
  {
    name: 'diario',
    description: 'Cobrar tu recompensa diaria: créditos y XP (una vez cada 24 h).',
    usage: '/diario',
    category: 'social',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      // Sin excepciones: ni los admins se saltan el cooldown de 24 h.
      const claim = claimDaily(ctx.db, ctx.senderJid, ctx.groupId);
      if (!claim.ok) {
        await ctx.reply(`nel, wey, ya cobraste tu diario hoy 😴 · vuelve en ${formatRemaining(claim.nextAt - Date.now())}.`);
        return;
      }
      const balance = addCredits(ctx.db, ctx.senderJid, DAILY_CREDITS);
      const { info, leveledUp } = addXp(ctx.db, ctx.senderJid, DAILY_XP);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', DAILY_CREDITS, 'Recompensa diaria');
      await ctx.reply(
        `🎁 *Diario* +${DAILY_CREDITS} 🪙 · +${DAILY_XP} XP · saldo: ${balance} · nivel ${info.level} (${info.xp} XP)` +
          (leveledUp ? ` · 🎉 ¡nivel ${info.level}!` : '') +
          `\nvuelve mañana, wey ⏰`,
      );
    },
  },
];
