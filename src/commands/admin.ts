import type { CommandDef } from '../types';
import { requireGroupAdmin } from '../middleware/permissions';
import { applyWarning, getWarningCount } from '../admin/warnings';
import { muteUser, unmuteUser, listMuted } from '../admin/mute';
import {
  setGroupSetting,
  setGroupEnabled,
  setGroupRules,
  getGroupSettings,
  listWarnings,
  removeWarning,
  logAdminAction,
  listAutorespuestas,
  addAutorespuesta,
  deleteAutorespuesta,
  MAX_AUTORESPUESTAS,
} from '../database';
import { isInteractionsEnabled, setInteractionsEnabled } from '../database/lote5';
import { getGroupFlag, setGroupFlag } from '../database/lote6';
import { sanitize, mentionOf } from '../utils/text';

const FEATURES: Record<string, { key: string; label: string }> = {
  bienvenida: { key: 'welcome', label: 'Bienvenida automática' },
  despedida: { key: 'goodbye', label: 'Despedida automática' },
  antispam: { key: 'antispam', label: 'Antispam' },
  antilink: { key: 'antilink', label: 'Antilink' },
  antiraid: { key: 'antiraid', label: 'Antiraid' },
  ia: { key: 'aiChat', label: 'IA en el chat' },
  xp: { key: 'xpEnabled', label: 'XP y niveles' },
};

function parseOnOff(arg: string | undefined): boolean | null {
  if (!arg) return null;
  const v = arg.toLowerCase();
  if (['on', 'si', 'sí', 'activar', '1', 'true'].includes(v)) return true;
  if (['off', 'no', 'desactivar', '0', 'false'].includes(v)) return false;
  return null;
}

async function toggleFeature(ctx: Parameters<CommandDef['handler']>[0], featureKey: string, label: string): Promise<void> {
  if (!(await requireGroupAdmin(ctx))) return;
  if (!ctx.groupId) return;
  const value = parseOnOff(ctx.args[0]);
  if (value === null) {
    const settings = getGroupSettings(ctx.db, ctx.groupId);
    const current = (settings as unknown as Record<string, unknown>)[featureKey];
    await ctx.reply(`uso: /${label.toLowerCase()} on|off · ahora: ${current ? 'activado ✅' : 'apagado ❌'}`);
    return;
  }
  setGroupSetting(ctx.db, ctx.groupId, featureKey, value);
  logAdminAction(ctx.db, ctx.groupId, `toggle:${featureKey}`, null, ctx.senderJid, value ? 'on' : 'off');
  await ctx.reply(`${label} ${value ? 'activado ✅' : 'apagado ❌'}.`);
}

export const adminCommands: CommandDef[] = [
  {
    name: 'activar',
    description: 'Activa el CHAKA BOT en ese grupo. /activar interacciones on|off activa las interacciones con GIF. /activar antiporno on|off activa la revisión de imágenes.',
    usage: '/activar | /activar interacciones on|off | /activar antiporno on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      // Subcomando: /activar antiporno on|off (Lote 6).
      if (ctx.args[0]?.toLowerCase() === 'antiporno') {
        const value = parseOnOff(ctx.args[1]);
        if (value === null) {
          const on = getGroupFlag(ctx.db, ctx.groupId, 'antiporno');
          await ctx.reply(
            `🔞 antiporno: ${on ? 'activado ✅' : 'apagado ❌'} · /activar antiporno on|off\nreviso imágenes con Gemini y elimino las explícitas. sin clave de IA no reviso nada. falso positivo: /noporn.`,
          );
          return;
        }
        setGroupFlag(ctx.db, ctx.groupId, 'antiporno', value);
        logAdminAction(ctx.db, ctx.groupId, 'activar:antiporno', null, ctx.senderJid, value ? 'on' : 'off');
        await ctx.reply(
          value
            ? '🔞 antiporno activado. reviso imágenes con Gemini; sin llave de IA no reviso nada.'
            : '🔞 antiporno apagado.',
        );
        return;
      }
      // Subcomando: /activar interacciones on|off (Lote 5).
      if (ctx.args[0]?.toLowerCase() === 'interacciones') {
        const value = parseOnOff(ctx.args[1]);
        if (value === null) {
          const on = isInteractionsEnabled(ctx.db, ctx.groupId);
          await ctx.reply(
            `💞 interacciones: ${on ? 'activadas ✅' : 'desactivadas ❌'} · /activar interacciones on|off\n/beso, /abrazo, /bonk y más 93 (ver /interacciones).`,
          );
          return;
        }
        setInteractionsEnabled(ctx.db, ctx.groupId, value);
        logAdminAction(ctx.db, ctx.groupId, 'activar:interacciones', null, ctx.senderJid, value ? 'on' : 'off');
        await ctx.reply(
          value
            ? '💞 interacciones activadas. /interacciones para ver las 96.'
            : '💞 interacciones desactivadas.',
        );
        return;
      }
      setGroupEnabled(ctx.db, ctx.groupId, true);
      logAdminAction(ctx.db, ctx.groupId, 'activar', null, ctx.senderJid);
      await ctx.reply('¡Listo! CHAKA BOT activado en este grupo. /menu para ver lo que hago.');
    },
  },
  {
    name: 'desactivar',
    description: 'Desactiva el CHAKA BOT en ese grupo.',
    usage: '/desactivar',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      setGroupEnabled(ctx.db, ctx.groupId, false);
      logAdminAction(ctx.db, ctx.groupId, 'desactivar', null, ctx.senderJid);
      await ctx.reply('CHAKA BOT desactivado aquí. Un admin me activa con /activar.');
    },
  },
  {
    name: 'bienvenida',
    description: 'Configura el mensaje de bienvenida.',
    usage: '/bienvenida [texto] | /bienvenida off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const raw = ctx.text.trim();
      if (raw.toLowerCase() === 'off') {
        setGroupSetting(ctx.db, ctx.groupId, 'welcome', false);
        await ctx.reply('Bienvenida desactivada.');
        return;
      }
      if (!raw) {
        await ctx.reply('uso: /bienvenida ¡Hola {nombre}! Bienvenido a {grupo} · {nombre} y {grupo} funcionan. /bienvenida off para quitarla.');
        return;
      }
      setGroupSetting(ctx.db, ctx.groupId, 'welcome', true);
      setGroupSetting(ctx.db, ctx.groupId, 'welcomeText', sanitize(raw, 500));
      await ctx.reply('Mensaje de bienvenida guardado ✅');
    },
  },
  {
    name: 'despedida',
    description: 'Configura el mensaje de despedida.',
    usage: '/despedida [texto] | /despedida off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const raw = ctx.text.trim();
      if (raw.toLowerCase() === 'off') {
        setGroupSetting(ctx.db, ctx.groupId, 'goodbye', false);
        await ctx.reply('Despedida desactivada.');
        return;
      }
      if (!raw) {
        await ctx.reply('uso: /despedida {nombre} se fue... · /despedida off para quitarla.');
        return;
      }
      setGroupSetting(ctx.db, ctx.groupId, 'goodbye', true);
      setGroupSetting(ctx.db, ctx.groupId, 'goodbyeText', sanitize(raw, 500));
      await ctx.reply('Mensaje de despedida guardado ✅');
    },
  },
  {
    name: 'antispam',
    description: 'Activa o desactiva la protección antispam.',
    usage: '/antispam on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => toggleFeature(ctx, 'antispam', 'Antispam'),
  },
  {
    name: 'antilink',
    description: 'Activa o desactiva el control de enlaces.',
    usage: '/antilink on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => toggleFeature(ctx, 'antilink', 'Antilink'),
  },
  {
    name: 'antiraid',
    description: 'Activa o desactiva la protección antiraid (expulsa oleadas de recién llegados).',
    usage: '/antiraid on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => toggleFeature(ctx, 'antiraid', 'Antiraid'),
  },
  {
    name: 'autoresp',
    description: 'Autorespuestas del grupo: responde solo cuando alguien escribe la palabra.',
    usage: '/autoresp add <palabra> <respuesta> | /autoresp del <palabra> | /autoresp lista',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'lista') {
        const list = listAutorespuestas(ctx.db, ctx.groupId);
        if (list.length === 0) {
          await ctx.reply('sin autorespuestas. /autoresp add <palabra> <respuesta>.');
          return;
        }
        const lines = list.map((a) => `• "${a.keyword}" → ${a.response}`);
        await ctx.reply(`🤖 *Autorespuestas (${list.length}/${MAX_AUTORESPUESTAS}):*\n\n${lines.join('\n')}`);
        return;
      }
      if (sub === 'del') {
        const keyword = ctx.args[1];
        if (!keyword) {
          await ctx.reply('¿Cuál elimino? Uso: /autoresp del <palabra>');
          return;
        }
        const ok = deleteAutorespuesta(ctx.db, ctx.groupId, keyword);
        await ctx.reply(ok ? `✅ Autorespuesta "${keyword.toLowerCase()}" apagada.` : `No, no existe autorespuesta con la palabra "${keyword.toLowerCase()}".`);
        return;
      }
      if (sub === 'add') {
        const keyword = ctx.args[1];
        if (!keyword) {
          await ctx.reply('Falta la palabra y la respuesta. Uso: /autoresp add hola Hola, todo bien');
          return;
        }
        // La respuesta es todo lo que viene después de la palabra clave.
        const response = sanitize(ctx.args.slice(2).join(' '), 500);
        if (!response) {
          await ctx.reply('Falta la respuesta. Uso: /autoresp add hola Hola, todo bien');
          return;
        }
        if (keyword.length > 40) {
          await ctx.reply('Esa palabra es demasiado larga. Máx. 40 caracteres.');
          return;
        }
        const result = addAutorespuesta(ctx.db, ctx.groupId, keyword, response, ctx.senderJid);
        if (result === 'limit') {
          await ctx.reply(`no, ya llegaste al límite de ${MAX_AUTORESPUESTAS} autorespuestas. /autoresp del <palabra>.`);
          return;
        }
        await ctx.reply(
          result === 'updated'
            ? `✅ Autorespuesta "${keyword.toLowerCase()}" actualizada.`
            : `✅ autorespuesta guardada: "${keyword.toLowerCase()}" → "${response}".`,
        );
        return;
      }
      await ctx.reply(
        'Uso:\n• /autoresp add <palabra> <respuesta>\n• /autoresp del <palabra>\n• /autoresp lista',
      );
    },
  },
  {
    name: 'mute',
    description: 'Silencia a un usuario (sus mensajes desaparecen mientras dure).',
    usage: '/mute @usuario [minutos]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién silencio? Uso: /mute @usuario 10');
        return;
      }
      const minutes = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '', 10) || 10, 1), 1440);
      const until = muteUser(ctx.db, ctx.groupId, target, minutes);
      logAdminAction(ctx.db, ctx.groupId, 'mute', target, ctx.senderJid, `${minutes} min`);
      await ctx.reply(`🔇 @${target.split('@')[0]} silenciado ${minutes} min (hasta las ${until.toLocaleTimeString('es-ES')}).`);
    },
  },
  {
    name: 'unmute',
    description: 'Quita el silencio a un usuario.',
    usage: '/unmute @usuario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién le quito el silencio? Uso: /unmute @usuario');
        return;
      }
      const ok = unmuteUser(ctx.db, ctx.groupId, target);
      await ctx.reply(ok ? `🔊 @${target.split('@')[0]} ya puede hablar de nuevo.` : 'Ese usuario no estaba silenciado.');
    },
  },
  {
    name: 'ban',
    description: 'Saca un usuario del grupo.',
    usage: '/ban @usuario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién expulso? Uso: /ban @usuario');
        return;
      }
      if (target === ctx.botJid) {
        await ctx.reply('Jajaja, ni de broma me expulso.');
        return;
      }
      try {
        await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
        logAdminAction(ctx.db, ctx.groupId, 'ban', target, ctx.senderJid);
        await ctx.reply(`👢 @${target.split('@')[0]} fue expulsado del grupo.`);
      } catch {
        await ctx.reply('No pude expulsarlo. Revisa si soy admin y si tengo permiso para expulsar miembros.');
      }
    },
  },
  {
    name: 'warn',
    description: 'Da un aviso a un usuario (al llegar al máximo aplica la acción configurada).',
    usage: '/warn @usuario [motivo]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿Para quién es el aviso? Uso: /warn @usuario se pasó de la raya');
        return;
      }
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 200) || 'sin motivo';
      const result = applyWarning(ctx.db, ctx.groupId, target, reason, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'warn', target, ctx.senderJid, reason);
      let msg = `⚠️ @${target.split('@')[0]} está ahora con ${result.total}/${result.maxWarns} avisos.\nMotivo: ${reason}`;
      if (result.actionTaken === 'kick') {
        try {
          await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
          msg += `\nLlegaste al máximo y fuiste expulsado del grupo.`;
        } catch {
          msg += `\nLlegaste al máximo, pero no pude expulsarte (¿soy admin?).`;
        }
      } else if (result.actionTaken === 'mute') {
        muteUser(ctx.db, ctx.groupId, target, 30);
        msg += `\nLlegaste al máximo y te quedaste silenciado por 30 minutos.`;
      }
      await ctx.reply(msg);
    },
  },
  {
    name: 'warnings',
    description: 'Ve los avisos de un usuario.',
    usage: '/warnings [@usuario]',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      const count = getWarningCount(ctx.db, ctx.groupId, target);
      if (count === 0) {
        await ctx.reply(`@${target.split('@')[0]} no tiene avisos. Se está portando bien... por ahora.`);
        return;
      }
      const list = listWarnings(ctx.db, ctx.groupId, target);
      const lines = list.map((w, i) => `${i + 1}. ${w.reason ?? 'sin motivo'} (${new Date(w.created_at).toLocaleDateString('es-ES')})`);
      await ctx.reply(`⚠️ Avisos de @${target.split('@')[0]}: ${count}\n\n${lines.join('\n')}`);
    },
  },
  {
    name: 'unwarn',
    description: 'Saca el último aviso de un usuario.',
    usage: '/unwarn @usuario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién le quito el aviso? Uso: /unwarn @usuario');
        return;
      }
      const ok = removeWarning(ctx.db, ctx.groupId, target);
      if (ok) {
        logAdminAction(ctx.db, ctx.groupId, 'unwarn', target, ctx.senderJid);
        await ctx.reply(`✅ Saqué un aviso de @${target.split('@')[0]}.`);
      } else {
        await ctx.reply('Ese usuario no tenía avisos.');
      }
    },
  },
  {
    name: 'setrules',
    description: 'Configura las reglas del grupo.',
    usage: '/setrules [reglas]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rules = sanitize(ctx.text, 2000);
      if (!rules) {
        await ctx.reply('Escribe las reglas. Uso: /setrules 1. Respeto ante todo. 2. Nada de spam...');
        return;
      }
      setGroupRules(ctx.db, ctx.groupId, rules);
      logAdminAction(ctx.db, ctx.groupId, 'setrules', null, ctx.senderJid);
      await ctx.reply('Reglas del grupo guardadas ✅ Los miembros las ven con /reglas.');
    },
  },
  {
    name: 'mutados',
    description: 'Ve quién está silenciado en el grupo.',
    usage: '/mutados',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const muted = listMuted(ctx.db, ctx.groupId);
      if (muted.length === 0) {
        await ctx.reply('Nadie está silenciado en ese grupo.');
        return;
      }
      const lines = muted.map((m) => `• @${m.jid.split('@')[0]} hasta ${new Date(m.until).toLocaleTimeString('es-ES')}`);
      await ctx.reply(`🔇 *Silenciados:*\n\n${lines.join('\n')}`);
    },
  },
];

export { FEATURES };
export type { CommandDef };
export { mentionOf };
