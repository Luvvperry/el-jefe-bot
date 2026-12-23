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
  ia: { key: 'aiChat', label: 'IA conversacional' },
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
    await ctx.reply(`Uso: /${label.toLowerCase()} on|off\nEstado actual de ${label}: ${current ? 'activado ✅' : 'desactivado ❌'}`);
    return;
  }
  setGroupSetting(ctx.db, ctx.groupId, featureKey, value);
  logAdminAction(ctx.db, ctx.groupId, `toggle:${featureKey}`, null, ctx.senderJid, value ? 'on' : 'off');
  await ctx.reply(`${label} ${value ? 'activado ✅' : 'desactivado ❌'}, wey.`);
}

export const adminCommands: CommandDef[] = [
  {
    name: 'activar',
    description: 'Activar EL JEFE en este grupo. /activar interacciones on|off activa las interacciones con GIF. /activar antiporno on|off activa la revisión de imágenes.',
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
            `🔞 Antiporno: ${on ? 'activado ✅' : 'desactivado ❌'}\nUso: /activar antiporno on|off\nCuando está activado, reviso las imágenes del grupo con la visión de Gemini y borro las explícitas. Sin GEMINI_API_KEY no reviso nada (y lo digo, no invento). Falsos positivos se corrigen con /noporn.`,
          );
          return;
        }
        setGroupFlag(ctx.db, ctx.groupId, 'antiporno', value);
        logAdminAction(ctx.db, ctx.groupId, 'activar:antiporno', null, ctx.senderJid, value ? 'on' : 'off');
        await ctx.reply(
          value
            ? '🔞 Antiporno activado. Reviso las imágenes con Gemini y borro las explícitas. Si no hay clave de IA configurada, no reviso nada y lo aviso.'
            : '🔞 Antiporno desactivado. Ya no reviso las imágenes del grupo.',
        );
        return;
      }
      // Subcomando: /activar interacciones on|off (Lote 5).
      if (ctx.args[0]?.toLowerCase() === 'interacciones') {
        const value = parseOnOff(ctx.args[1]);
        if (value === null) {
          const on = isInteractionsEnabled(ctx.db, ctx.groupId);
          await ctx.reply(
            `💞 Interacciones: ${on ? 'activadas ✅' : 'desactivadas ❌'}\nUso: /activar interacciones on|off\nCuando están activadas, el grupo puede usar /beso, /abrazo, /bonk y las otras 93 acciones (ver /interacciones).`,
          );
          return;
        }
        setInteractionsEnabled(ctx.db, ctx.groupId, value);
        logAdminAction(ctx.db, ctx.groupId, 'activar:interacciones', null, ctx.senderJid, value ? 'on' : 'off');
        await ctx.reply(
          value
            ? '💞 ¡Interacciones activadas! Ya pueden tirarse besos, abrazos y bonks: /interacciones para ver las 96 acciones.'
            : '💞 Interacciones desactivadas. Los comandos de cariño y pique quedan en pausa.',
        );
        return;
      }
      setGroupEnabled(ctx.db, ctx.groupId, true);
      logAdminAction(ctx.db, ctx.groupId, 'activar', null, ctx.senderJid);
      await ctx.reply('¡Órale! EL JEFE ya está activado en este grupo 🇲🇽 Escribe /menu para ver todo lo que puedo hacer.');
    },
  },
  {
    name: 'desactivar',
    description: 'Desactivar EL JEFE en este grupo.',
    usage: '/desactivar',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      setGroupEnabled(ctx.db, ctx.groupId, false);
      logAdminAction(ctx.db, ctx.groupId, 'desactivar', null, ctx.senderJid);
      await ctx.reply('Nel, pues... EL JEFE se apaga en este grupo. Un admin puede volver a activarme con /activar.');
    },
  },
  {
    name: 'bienvenida',
    description: 'Configurar el mensaje de bienvenida.',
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
        await ctx.reply('Uso: /bienvenida ¡Órale {nombre}! Bienvenido a {grupo}\nPuedes usar {nombre} y {grupo} en el texto. O /bienvenida off para quitarla.');
        return;
      }
      setGroupSetting(ctx.db, ctx.groupId, 'welcome', true);
      setGroupSetting(ctx.db, ctx.groupId, 'welcomeText', sanitize(raw, 500));
      await ctx.reply('Mensaje de bienvenida guardado ✅');
    },
  },
  {
    name: 'despedida',
    description: 'Configurar el mensaje de despedida.',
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
        await ctx.reply('Uso: /despedida Se nos fue {nombre}... Puedes usar {nombre} y {grupo}. O /despedida off para quitarla.');
        return;
      }
      setGroupSetting(ctx.db, ctx.groupId, 'goodbye', true);
      setGroupSetting(ctx.db, ctx.groupId, 'goodbyeText', sanitize(raw, 500));
      await ctx.reply('Mensaje de despedida guardado ✅');
    },
  },
  {
    name: 'antispam',
    description: 'Activar o desactivar la protección antispam.',
    usage: '/antispam on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => toggleFeature(ctx, 'antispam', 'Antispam'),
  },
  {
    name: 'antilink',
    description: 'Activar o desactivar el control de enlaces.',
    usage: '/antilink on|off',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => toggleFeature(ctx, 'antilink', 'Antilink'),
  },
  {
    name: 'antiraid',
    description: 'Activar o desactivar la protección antiraid (expulsa oleadas de recién llegados).',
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
          await ctx.reply('No hay autorespuestas en este grupo. Agrégalas con /autoresp add <palabra> <respuesta>.');
          return;
        }
        const lines = list.map((a) => `• "${a.keyword}" → ${a.response}`);
        await ctx.reply(`🤖 *Autorespuestas (${list.length}/${MAX_AUTORESPUESTAS}):*\n\n${lines.join('\n')}`);
        return;
      }
      if (sub === 'del') {
        const keyword = ctx.args[1];
        if (!keyword) {
          await ctx.reply('¿Cuál borro? Uso: /autoresp del <palabra>');
          return;
        }
        const ok = deleteAutorespuesta(ctx.db, ctx.groupId, keyword);
        await ctx.reply(ok ? `✅ Autorespuesta "${keyword.toLowerCase()}" borrada.` : `Nel, no existe una autorespuesta con la palabra "${keyword.toLowerCase()}".`);
        return;
      }
      if (sub === 'add') {
        const keyword = ctx.args[1];
        if (!keyword) {
          await ctx.reply('Te faltó la palabra y la respuesta, wey. Uso: /autoresp add hola Hola, qué tal, compa');
          return;
        }
        // La respuesta es todo lo que viene después de la palabra clave.
        const response = sanitize(ctx.args.slice(2).join(' '), 500);
        if (!response) {
          await ctx.reply('Te faltó la respuesta, wey. Uso: /autoresp add hola Hola, qué tal, compa');
          return;
        }
        if (keyword.length > 40) {
          await ctx.reply('Esa palabra está muy larga, wey. Máx. 40 caracteres.');
          return;
        }
        const result = addAutorespuesta(ctx.db, ctx.groupId, keyword, response, ctx.senderJid);
        if (result === 'limit') {
          await ctx.reply(`Nel, ya llegaste al límite de ${MAX_AUTORESPUESTAS} autorespuestas en este grupo. Borra una con /autoresp del <palabra>.`);
          return;
        }
        await ctx.reply(
          result === 'updated'
            ? `✅ Autorespuesta "${keyword.toLowerCase()}" actualizada.`
            : `✅ Autorespuesta guardada: cuando alguien escriba "${keyword.toLowerCase()}", respondo "${response}".`,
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
    description: 'Silenciar a un usuario (se borran sus mensajes mientras dure).',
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
        await ctx.reply('¿A quién silencio, wey? Uso: /mute @usuario 10');
        return;
      }
      const minutes = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '', 10) || 10, 1), 1440);
      const until = muteUser(ctx.db, ctx.groupId, target, minutes);
      logAdminAction(ctx.db, ctx.groupId, 'mute', target, ctx.senderJid, `${minutes} min`);
      await ctx.reply(`🔇 @${target.split('@')[0]} quedó silenciado por ${minutes} minutos (hasta las ${until.toLocaleTimeString('es-MX')}). Sus mensajes se borrarán mientras dure.`);
    },
  },
  {
    name: 'unmute',
    description: 'Quitar el silencio a un usuario.',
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
    description: 'Eliminar a un usuario del grupo.',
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
        await ctx.reply('¿A quién saco, wey? Uso: /ban @usuario');
        return;
      }
      if (target === ctx.botJid) {
        await ctx.reply('Jajaja, ni de chiste me saco yo mismo.');
        return;
      }
      try {
        await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
        logAdminAction(ctx.db, ctx.groupId, 'ban', target, ctx.senderJid);
        await ctx.reply(`👢 @${target.split('@')[0]} fue eliminado del grupo. Ni modo, compa.`);
      } catch {
        await ctx.reply('No pude eliminarlo. Revisa que yo sea admin y que tenga permiso para eliminar integrantes.');
      }
    },
  },
  {
    name: 'warn',
    description: 'Advertir a un usuario (al llegar al máximo se aplica la acción configurada).',
    usage: '/warn @usuario [motivo]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién advierto? Uso: /warn @usuario se pasó de lanza');
        return;
      }
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 200) || 'sin motivo';
      const result = applyWarning(ctx.db, ctx.groupId, target, reason, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'warn', target, ctx.senderJid, reason);
      let msg = `⚠️ @${target.split('@')[0]} tiene ahora ${result.total}/${result.maxWarns} advertencias.\nMotivo: ${reason}`;
      if (result.actionTaken === 'kick') {
        try {
          await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
          msg += `\nLlegó al máximo y fue eliminado del grupo.`;
        } catch {
          msg += `\nLlegó al máximo, pero no pude eliminarlo (¿soy admin?).`;
        }
      } else if (result.actionTaken === 'mute') {
        muteUser(ctx.db, ctx.groupId, target, 30);
        msg += `\nLlegó al máximo y quedó silenciado 30 minutos.`;
      }
      await ctx.reply(msg);
    },
  },
  {
    name: 'warnings',
    description: 'Ver las advertencias de un usuario.',
    usage: '/warnings [@usuario]',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      const count = getWarningCount(ctx.db, ctx.groupId, target);
      if (count === 0) {
        await ctx.reply(`@${target.split('@')[0]} no tiene advertencias. Se porta bien... por ahora.`);
        return;
      }
      const list = listWarnings(ctx.db, ctx.groupId, target);
      const lines = list.map((w, i) => `${i + 1}. ${w.reason ?? 'sin motivo'} (${new Date(w.created_at).toLocaleDateString('es-MX')})`);
      await ctx.reply(`⚠️ Advertencias de @${target.split('@')[0]}: ${count}\n\n${lines.join('\n')}`);
    },
  },
  {
    name: 'unwarn',
    description: 'Quitar la última advertencia de un usuario.',
    usage: '/unwarn @usuario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién le quito la advertencia? Uso: /unwarn @usuario');
        return;
      }
      const ok = removeWarning(ctx.db, ctx.groupId, target);
      if (ok) {
        logAdminAction(ctx.db, ctx.groupId, 'unwarn', target, ctx.senderJid);
        await ctx.reply(`✅ Le quité una advertencia a @${target.split('@')[0]}.`);
      } else {
        await ctx.reply('Ese usuario no tenía advertencias, wey.');
      }
    },
  },
  {
    name: 'setrules',
    description: 'Configurar las reglas del grupo.',
    usage: '/setrules [reglas]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rules = sanitize(ctx.text, 2000);
      if (!rules) {
        await ctx.reply('Escribe las reglas, wey. Uso: /setrules 1. Respeto ante todo. 2. Nada de spam...');
        return;
      }
      setGroupRules(ctx.db, ctx.groupId, rules);
      logAdminAction(ctx.db, ctx.groupId, 'setrules', null, ctx.senderJid);
      await ctx.reply('Reglas del grupo guardadas ✅ Los integrantes pueden verlas con /reglas.');
    },
  },
  {
    name: 'mutados',
    description: 'Ver quiénes están silenciados en el grupo.',
    usage: '/mutados',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const muted = listMuted(ctx.db, ctx.groupId);
      if (muted.length === 0) {
        await ctx.reply('Nadie está silenciado en este grupo.');
        return;
      }
      const lines = muted.map((m) => `• @${m.jid.split('@')[0]} hasta ${new Date(m.until).toLocaleTimeString('es-MX')}`);
      await ctx.reply(`🔇 *Silenciados:*\n\n${lines.join('\n')}`);
    },
  },
];

export { FEATURES };
export type { CommandDef };
export { mentionOf };
