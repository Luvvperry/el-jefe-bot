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
        await ctx.reply('Todavía nadie tiene XP, wey. Hablen en el grupo y suban de nivel.');
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = top.map((u, i) => {
        const medal = medals[i] ?? `${i + 1}.`;
        const name = u.name ?? mentionOf(u.jid);
        return `${medal} ${name} — Nivel ${u.level} (${u.xp} XP)`;
      });
      await ctx.reply(`🏆 *Top de actividad*\n\n${lines.join('\n')}\n\nHabla en el grupo para ganar XP y subir de nivel.`);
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
        await ctx.reply('Todavía nadie tiene XP, wey. Hablen en el grupo y suban de nivel.');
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
        `🏆 *Ranking ${scope}*\n\n${lines.join('\n')}\n\n${mine >= 0 ? `Vas en el puesto #${mine + 1}, wey.` : 'Todavía no estás en el top 10, échale ganas.'}\nHabla en el grupo para ganar XP y subir de nivel.`,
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
        `*Tu nivel, ${ctx.senderName}*\n\n• Nivel: ${info.level}\n• XP: ${info.xp}\n• Te faltan ${info.xpForNextLevel - info.xp} XP para el nivel ${info.level + 1}\n\nGanas XP hablando en el grupo.`,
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
        await ctx.reply(
          `Nel, wey, ya cobraste tu diario hoy. 😴\nVuelve en ${formatRemaining(claim.nextAt - Date.now())} para cobrar de nuevo.`,
        );
        return;
      }
      const balance = addCredits(ctx.db, ctx.senderJid, DAILY_CREDITS);
      const { info, leveledUp } = addXp(ctx.db, ctx.senderJid, DAILY_XP);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', DAILY_CREDITS, 'Recompensa diaria');
      await ctx.reply(
        `🎁 *Recompensa diaria de EL JEFE*\n\n` +
          `• +${DAILY_CREDITS} créditos 🪙\n` +
          `• +${DAILY_XP} XP\n` +
          `• Saldo actual: ${balance} créditos\n` +
          `• Nivel: ${info.level} (${info.xp} XP)\n` +
          (leveledUp ? `\n🎉 ¡Subiste al *nivel ${info.level}*, crack!\n` : '') +
          `\nVuelve mañana por otra, wey. ⏰`,
      );
    },
  },
];
