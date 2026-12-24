import fs from 'fs';
import sharp from 'sharp';
import type { CommandDef, CommandContext } from '../types';
import { requireGroupAdmin } from '../middleware/permissions';
import { applyWarning } from '../admin/warnings';
import { muteUser } from '../admin/mute';
import {
  setGroupRules,
  listWarnings,
  logAdminAction,
  getGroupSettings,
  getCredits,
  addCredits,
  hasActiveShield,
  activateShield,
  getInventoryQty,
  logTransaction,
  recentJoins,
} from '../database';
import {
  getGroupFlag,
  setGroupFlag,
  getGroupText,
  setGroupText,
  deleteGroupSetting,
  getGroupLang,
  setGroupLang,
  setAfk,
  getAfk,
  clearAfk,
  registerMember,
  getMember,
  countMembers,
  addFilter,
  removeFilter,
  listFilters,
  createReport,
  listReports,
  countOpenReports,
  resolveReport,
  createGroupEvent,
  listUpcomingEvents,
  parseHHMM,
  shouldBeClosed,
  setGroupSchedule,
  clearGroupSchedule,
  getGroupSchedule,
  allowBot,
  disallowBot,
  isBotAllowed,
  listAllowedBots,
  setRiesgo,
  isRiesgo,
  startPatrol,
  getActivePatrol,
  listActivePatrols,
  resolvePatrol,
  listCases,
  getCase,
  investigateCase,
  claimLoot,
  setBlindaje,
  getBlindajeUntil,
  hasBlindaje,
  BLINDAJE_HOURS,
  BLINDAJE_COST,
  topActive,
  groupMessageStats,
  inactiveSince,
  logMembership,
  membershipStats,
  createAnnouncement,
  latestAnnouncement,
  markAnnouncementRead,
  announcementReadCount,
  logErrorReport,
  requestConfirmation,
  consumeConfirmation,
  hasPendingConfirmation,
  markMessageOk,
  listAllWarnings,
  countAllWarnings,
  makeCode,
} from '../database/lote6';
import { sanitize, shortJid, mentionOf } from '../utils/text';
import { downloadQuotedOrOwnMedia } from './helpers';
import { askAi } from './ia';
import { AI_MISSING_KEY_MESSAGE } from '../ai/gemini';

/** Texto en el idioma del grupo (es por defecto; en = inglés parcial, ver /idioma). */
function L(ctx: CommandContext, es: string, en: string): string {
  if (!ctx.groupId) return es;
  return getGroupLang(ctx.db, ctx.groupId) === 'en' ? en : es;
}

const short = (jid: string): string => shortJid(jid);

/** ¿El que escribe es el dueño del bot? OWNER_JID en .env, o el creador del grupo (superadmin). */
async function isOwner(ctx: CommandContext): Promise<boolean> {
  const envOwner = (process.env.OWNER_JID ?? '').trim();
  if (envOwner && ctx.senderJid === envOwner) return true;
  if (ctx.isGroup && ctx.groupId) {
    try {
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const me = meta.participants.find((p) => p.id === ctx.senderJid);
      return me?.admin === 'superadmin';
    } catch {
      return false;
    }
  }
  return false;
}

async function requireOwner(ctx: CommandContext): Promise<boolean> {
  if (await isOwner(ctx)) return true;
  await ctx.reply(
    L(
      ctx,
      'No. Eso solo el dueño del bot puede hacer. (Si tú es el dueño, coloca tu número en OWNER_JID dentro del .env y reinicia el bot.)',
      'Nope. Only the bot owner can do that. (If you are the owner, set your number in OWNER_JID inside .env and restart the bot.)',
    ),
  );
  return false;
}

/** Expulsar a alguien (lógica compartida por /expulsar; /ban sigue igual en admin.ts). */
async function kickUser(ctx: CommandContext, target: string): Promise<void> {
  if (!ctx.groupId) return;
  if (target === ctx.botJid) {
    await ctx.reply('Jajaja, ni ferrando que yo me tiro.');
    return;
  }
  try {
    await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
    logAdminAction(ctx.db, ctx.groupId, 'expulsar', target, ctx.senderJid);
    await ctx.reply(`👢 @${short(target)} fue tirado del grupo. Hacer el qué.`);
  } catch {
    await ctx.reply('No conseguí sacar. Ve se yo soy admin y se tengo permissão para sacar miembros.');
  }
}

/** Advertir a alguien (lógica compartida por /advertir; /warn sigue igual en admin.ts). */
async function warnUser(ctx: CommandContext, target: string, reason: string): Promise<void> {
  if (!ctx.groupId) return;
  const result = applyWarning(ctx.db, ctx.groupId, target, reason, ctx.senderJid);
  logAdminAction(ctx.db, ctx.groupId, 'warn', target, ctx.senderJid, reason);
  let msg = `⚠️ @${short(target)} está ahora con ${result.total}/${result.maxWarns} avisos.\nMotivo: ${reason}`;
  if (result.actionTaken === 'kick') {
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
      msg += `\nLlegaste al máximo y fuiste tirado del grupo.`;
    } catch {
      msg += `\nLlegaste al máximo, pero no conseguí sacarte (¿soy admin?).`;
    }
  } else if (result.actionTaken === 'mute') {
    muteUser(ctx.db, ctx.groupId, target, 30);
    msg += `\nLlegaste al máximo y te quedaste silenciado por 30 minutos.`;
  }
  await ctx.reply(msg);
}

/** Menciones en trozos (WhatsApp se atraganta con listas gigantes en un solo mensaje). */
async function sendWithMentions(ctx: CommandContext, text: string, jids: string[]): Promise<void> {
  const CHUNK = 100;
  for (let i = 0; i < jids.length; i += CHUNK) {
    const chunk = jids.slice(i, i + CHUNK);
    const body = i === 0 ? text : `${text} (cont.)`;
    await ctx.sock.sendMessage(ctx.chatId, { text: body, mentions: chunk });
  }
  if (jids.length === 0) await ctx.reply(text);
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const lote6Commands: CommandDef[] = [
  /* ================= GRUPO Y PARTICIPANTES ================= */
  {
    name: 'registrar',
    description: 'Te registra en el grupo (nombre y data de entrada, para rankings y registro).',
    usage: '/registrar',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const ok = registerMember(ctx.db, ctx.groupId, ctx.senderJid, ctx.senderName);
      if (!ok) {
        const m = getMember(ctx.db, ctx.groupId, ctx.senderJid);
        await ctx.reply(
          `Ya estás registrado. Te registraste en ${m ? new Date(m.joined_at).toLocaleDateString('es-ES') : 'otro día'}. Hay ${countMembers(ctx.db, ctx.groupId)} registrados en ese grupo.`,
        );
        return;
      }
      await ctx.reply(
        `✅ Listo, ${ctx.senderName}! Te quedaste registrado en ese grupo (${new Date().toLocaleDateString('es-ES')}). Ya cuenta para los rankings y para el registro. Somos ${countMembers(ctx.db, ctx.groupId)} registrados.`,
      );
    },
  },
  {
    name: 'wallpaper',
    description: 'Gera un fundo de chat con el nombre del grupo, o usa una imagen respondida como fundo.',
    usage: '/wallpaper [texto] | /wallpaper (respondiendo a una imagen)',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (media && media.kind === 'image') {
        // WhatsApp no tiene API para fijar el fondo del grupo: se devuelve la
        // imagen lista para ponerla de fondo la. Se dice tal cual.
        await ctx.sock.sendMessage(
          ctx.chatId,
          {
            image: media.buffer,
            caption:
              '🖼️ Aquí va tu fundo. El WhatsApp no deja un bot colocar el fundo del grupo por API, entonces salva y coloca en la mão: abre la imagen → ⋮ → "Definir como fundo".',
          },
          { quoted: ctx.msg },
        );
        return;
      }
      let groupName = 'CHAKA BOT';
      try {
        const meta = await ctx.sock.groupMetadata(ctx.groupId);
        groupName = meta.subject || groupName;
      } catch { /* seguir con el nombre por defecto */ }
      const label = sanitize(ctx.text, 60) || groupName;
      const svg =
        `<svg width="1080" height="1920" xmlns="http://www.w3.org/2000/svg">` +
        `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="#0f2027"/><stop offset="0.5" stop-color="#203a43"/><stop offset="1" stop-color="#2c5364"/>` +
        `</linearGradient></defs>` +
        `<rect width="1080" height="1920" fill="url(#g)"/>` +
        `<circle cx="540" cy="700" r="420" fill="none" stroke="#F9A825" stroke-width="6" opacity="0.5"/>` +
        `<circle cx="540" cy="700" r="330" fill="none" stroke="#F9A825" stroke-width="2" opacity="0.35"/>` +
        `<text x="540" y="720" font-family="Arial, sans-serif" font-size="110" font-weight="900" fill="#FFFFFF" text-anchor="middle">${escapeXml(label.slice(0, 24))}</text>` +
        `<text x="540" y="820" font-family="Arial, sans-serif" font-size="52" font-weight="700" fill="#F9A825" text-anchor="middle">CHAKA BOT</text>` +
        `<text x="540" y="1800" font-family="Arial, sans-serif" font-size="36" fill="#FFFFFF" opacity="0.7" text-anchor="middle">Fundo do grupo • salva e coloca na mão</text>` +
        `</svg>`;
      try {
        const img = await sharp(Buffer.from(svg)).png().toBuffer();
        await ctx.sock.sendMessage(
          ctx.chatId,
          {
            image: img,
            caption:
              `🖼️ *Fundo de ${groupName}*\n\nEl WhatsApp no deja un bot colocar el fundo del grupo por API, entonces yo gerei para ti: salva y coloca en la mão (imagen → ⋮ → "Definir como fundo"). Si tú responde una foto con /wallpaper, uso esa foto como fundo.`,
          },
          { quoted: ctx.msg },
        );
      } catch {
        await ctx.reply('No conseguí gerar el fundo ahora. Inténtalo de nuevo.');
      }
    },
  },
  {
    name: 'afk',
    description: 'Avisa que estás fuera. Se te marcarem, el bot dice que estás AFK con tu motivo.',
    usage: '/afk [motivo]',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const reason = sanitize(ctx.text, 200) || 'sin motivo';
      setAfk(ctx.db, ctx.groupId, ctx.senderJid, reason);
      await ctx.reply(`🌙 Vamos, @${short(ctx.senderJid)} quedó AFK: ${reason}\nSe alguien te marcar, aviso que estás fuera. Cuando tu volver la escribir, tiro el AFK solo.`);
    },
  },
  {
    name: 'esbot',
    description: 'Verifica si una cuenta parece bot o persona (heurística honesta, no es detección perfecta).',
    usage: '/esbot [@usuario]',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      const signals: string[] = [];
      let botScore = 0;
      if (target === ctx.botJid) {
        await ctx.reply('🤖 Esa cuenta soy yo, el CHAKA BOT. Sí, soy un bot. Y con mucho orgulho.');
        return;
      }
      if (isBotAllowed(ctx.db, ctx.groupId, target)) {
        signals.push('está en la lista de bots de confianza del grupo (/antibots)');
        botScore += 3;
      }
      let hasPic = false;
      try {
        const url = await ctx.sock.profilePictureUrl(target, 'preview');
        hasPic = Boolean(url);
      } catch { hasPic = false; }
      signals.push(hasPic ? 'tiene foto de perfil' : 'no tiene foto de perfil (o no se puede ver)');
      if (!hasPic) botScore += 1;
      const member = getMember(ctx.db, ctx.groupId, target);
      signals.push(member ? `está registrado en el grupo desde ${new Date(member.joined_at).toLocaleDateString('es-ES')}` : 'no está registrado con /registrar');
      const verdict =
        botScore >= 3
          ? '🤖 *Parece un bot* (o por el menos un bot de confianza del grupo).'
          : botScore >= 1
            ? '😐 *No se puede afirmar.* Tiene algún sinal estranho, pero también puede ser una persona.'
            : '🧑 *Parece una persona.* Nada que yo veo cheira la bot.';
      await ctx.reply(
        `${verdict}\n\n@${short(target)}:\n• ${signals.join('\n• ')}\n\n_Isso es una heurística: el WhatsApp no deja ver se una cuenta es bot de verdad. No usa eso como prova para expulsar nadie._`,
      );
    },
  },

  /* ================= ORGANIZACIÓN ================= */
  {
    name: 'notificar',
    description: 'Notifica a todos los miembros con un mensaje destacado (sin lista visible).',
    usage: '/notificar <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('Lo que yo notifico? Uso: /notificar Mañana tiene reunião a las 8');
        return;
      }
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const jids = meta.participants.map((p) => p.id).filter((j) => j !== ctx.botJid);
      await sendWithMentions(ctx, `📢 *AVISO DEL GRUPO*\n\n${text}`, jids);
      logAdminAction(ctx.db, ctx.groupId, 'notificar', null, ctx.senderJid, text.slice(0, 100));
    },
  },
  {
    name: 'todos',
    description: 'Marca a todos los miembros con lista visible.',
    usage: '/todos <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('Lo que yo falo para todos? Uso: /todos Vamos, todo el mundo para reunião');
        return;
      }
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const jids = meta.participants.map((p) => p.id).filter((j) => j !== ctx.botJid);
      const list = jids.map((j) => `@${short(j)}`).join(' ');
      await sendWithMentions(ctx, `📣 ${text}\n\n${list}`, jids);
      logAdminAction(ctx.db, ctx.groupId, 'todos', null, ctx.senderJid, text.slice(0, 100));
    },
  },
  {
    name: 'setnombre',
    description: 'Cambia el nombre del grupo (el bot también tiene que ser admin).',
    usage: '/setnombre <nombre>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const name = sanitize(ctx.text, 100);
      if (!name) {
        await ctx.reply('¿Cómo se va a llamar el grupo? Uso: /setnombre Los Manos');
        return;
      }
      try {
        await ctx.sock.groupUpdateSubject(ctx.groupId, name);
        logAdminAction(ctx.db, ctx.groupId, 'setnombre', null, ctx.senderJid, name);
        await ctx.reply(`✅ El grupo ahora se chama *${name}*.`);
      } catch {
        await ctx.reply('No conseguí cambiar el nombre. Ve se yo soy admin del grupo.');
      }
    },
  },
  {
    name: 'setreglas',
    description: 'Publica las regras del grupo (lee con /reglas). Igual /setrules, sin duplicar lógica.',
    usage: '/setreglas <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rules = sanitize(ctx.text, 2000);
      if (!rules) {
        await ctx.reply('Escribe las regras. Uso: /setreglas 1. Respeito encima de todo. 2. Nada de spam...');
        return;
      }
      setGroupRules(ctx.db, ctx.groupId, rules);
      logAdminAction(ctx.db, ctx.groupId, 'setreglas', null, ctx.senderJid);
      await ctx.reply('Regras del grupo salvas ✅ Los miembros ven con /reglas.');
    },
  },
  {
    name: 'aviso',
    description: 'Publica un aviso en destaque y salva (confirma leitura con /recibido).',
    usage: '/aviso <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('Cuál aviso? Uso: /aviso Mañana no tiene reunião');
        return;
      }
      const id = createAnnouncement(ctx.db, ctx.groupId, text, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'aviso', null, ctx.senderJid, text.slice(0, 100));
      await ctx.reply(`⚠️ *AVISO #${id}*\n\n${text}\n\n_Confirma a leitura com /recibido._`);
    },
  },
  {
    name: 'evento',
    description: 'Crea un evento del grupo (mensaje + lembrete 15 min antes). Sin args lista los próximos.',
    usage: '/evento <título> | <data ISO> | <descripción>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      if (!ctx.text.trim()) {
        const upcoming = listUpcomingEvents(ctx.db, ctx.groupId);
        if (upcoming.length === 0) {
          await ctx.reply('No tiene eventos próximos. Crea un: /evento Reunião | 2026-12-24T20:00 | Nosotros se ve en el grupo');
          return;
        }
        const lines = upcoming.map((e) => {
          const when = new Date(e.starts_at).toLocaleString('es-ES', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
          return `• *${e.title}* — ${when}${e.description ? `\n  ${e.description}` : ''}`;
        });
        await ctx.reply(`📅 *Próximos eventos:*\n\n${lines.join('\n\n')}`);
        return;
      }
      const parts = ctx.text.split('|').map((p) => p.trim());
      if (parts.length < 2) {
        await ctx.reply('Faltou un cosa. Uso: /evento Reunião | 2026-12-24T20:00 | Nosotros se ve en el grupo\nLa data va en formato ISO (AAAA-MM-DDTHH:MM).');
        return;
      }
      const [title, dateRaw, description = ''] = parts;
      const startsAt = Date.parse(dateRaw.replace(' ', 'T'));
      if (!Number.isFinite(startsAt)) {
        await ctx.reply('Esa data no bate. Usa formato ISO: 2026-12-24T20:00 (año-mes-día T hora:minutos).');
        return;
      }
      if (startsAt <= Date.now()) {
        await ctx.reply('Ese evento ya pasaste. Coloca una data en el futuro.');
        return;
      }
      createGroupEvent(ctx.db, ctx.groupId, sanitize(title, 120), startsAt, sanitize(description, 500), ctx.senderJid);
      const when = new Date(startsAt).toLocaleString('es-ES', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      // Nota honesta: Baileys 7.3.0 no expone la API de eventos de WhatsApp,
      // así que el evento vive como mensaje + recordatorio del bot (15 min antes).
      await ctx.reply(
        `📅 *Evento creado: ${title}*\n\n🗓️ ${when} (hora de Brasilia)\n${description ? `📝 ${description}\n` : ''}\nLes recuerdo 15 minutos antes.\n_(El WhatsApp no deja crear eventos nativos por un bot con esa biblioteca, así que el evento es un aviso del bot con recordatorio, no un evento de la app.)_`,
      );
    },
  },
  {
    name: 'setdesc',
    description: 'Cambia la descripción del grupo (el bot también tiene que ser admin).',
    usage: '/setdesc <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const desc = sanitize(ctx.text, 500);
      if (!desc) {
        await ctx.reply('¿Qué descripción pongo? Uso: /setdesc Grupo de los manos, solo charla');
        return;
      }
      try {
        await ctx.sock.groupUpdateDescription(ctx.groupId, desc);
        logAdminAction(ctx.db, ctx.groupId, 'setdesc', null, ctx.senderJid, desc.slice(0, 100));
        await ctx.reply('✅ Descripción del grupo actualizada.');
      } catch {
        await ctx.reply('No conseguí cambiar la descripción. Ve se yo soy admin del grupo.');
      }
    },
  },
  {
    name: 'setfoto',
    description: 'Cambia la foto del grupo respondiendo una imagen (el bot tiene que ser admin).',
    usage: '/setfoto (respondiendo una imagen)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'image') {
        await ctx.reply('Responde una imagen con /setfoto.');
        return;
      }
      try {
        await ctx.sock.updateProfilePicture(ctx.groupId, media.buffer);
        logAdminAction(ctx.db, ctx.groupId, 'setfoto', null, ctx.senderJid);
        await ctx.reply('✅ Foto del grupo actualizada.');
      } catch {
        await ctx.reply('No conseguí cambiar la foto. Ve se yo soy admin y se la imagen no está mucho pesada.');
      }
    },
  },

  /* ================= MODERACIÓN ================= */
  {
    name: 'expulsar',
    description: 'Expulsa a alguien del grupo (con confirmación en dos pasos). /ban hace lo mismo.',
    usage: '/expulsar @usuario | /expulsar @usuario confirmar',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('Quién yo tiro? Uso: /expulsar @usuario');
        return;
      }
      const key = `expulsar:${ctx.groupId}:${ctx.senderJid}:${target}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o tú no lo pediste. Escribe /expulsar @usuario de nuevo y después confirma.');
          return;
        }
        await kickUser(ctx, target);
        return;
      }
      if (hasPendingConfirmation(ctx.db, key)) {
        await ctx.reply(`Ya te pregunté: ¿expulso a @${short(target)}? Escribe /expulsar @${short(target)} confirmar para hacerlo. (La confirmación vence en 2 minutos.)`);
        return;
      }
      requestConfirmation(ctx.db, key, 'expulsar', target, ctx.senderJid, ctx.groupId);
      await ctx.reply(`⚠️ Certeza que tiro @${short(target)} del grupo? Eso no se desfaz solo.\nEscribe /expulsar @${short(target)} confirmar para hacer (tienes 2 minutos).`);
    },
  },
  {
    name: 'cerrar',
    description: 'Cierra el grupo: solo los admins pueden escribir.',
    usage: '/cerrar grupo',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      if (ctx.args[0]?.toLowerCase() !== 'grupo') {
        await ctx.reply('Uso: /cerrar grupo');
        return;
      }
      try {
        await ctx.sock.groupSettingUpdate(ctx.groupId, 'announcement');
        logAdminAction(ctx.db, ctx.groupId, 'cerrar', null, ctx.senderJid);
        await ctx.reply('🔒 Grupo cerrado. Solo los admins pueden escribir ahora. Para abrir: /abrir grupo');
      } catch {
        await ctx.reply('No conseguí cerrar el grupo. Ve se yo soy admin.');
      }
    },
  },
  {
    name: 'abrir',
    description: 'Abre el grupo: todo el mundo puede escribir.',
    usage: '/abrir grupo',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      if (ctx.args[0]?.toLowerCase() !== 'grupo') {
        await ctx.reply('Uso: /abrir grupo');
        return;
      }
      try {
        await ctx.sock.groupSettingUpdate(ctx.groupId, 'not_announcement');
        logAdminAction(ctx.db, ctx.groupId, 'abrir', null, ctx.senderJid);
        await ctx.reply('🔓 Grupo abierto. Ya todo el mundo puede escribir.');
      } catch {
        await ctx.reply('No conseguí abrir el grupo. Ve se yo soy admin.');
      }
    },
  },
  {
    name: 'aprobar',
    description: 'Acepta pedidos de entrada en el grupo, a los pocos.',
    usage: '/aprobar <n>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      let pending: { jid?: string }[] = [];
      try {
        pending = await ctx.sock.groupRequestParticipantsList(ctx.groupId);
      } catch {
        await ctx.reply('No conseguí ver los pedidos. Ve se yo soy admin del grupo.');
        return;
      }
      const jids = pending.map((p) => p.jid).filter((j): j is string => Boolean(j));
      if (jids.length === 0) {
        await ctx.reply('No tiene pedidos pendentes. Nadie está esperando entrar.');
        return;
      }
      const n = ctx.args[0] ? Number.parseInt(ctx.args[0], 10) : 0;
      if (!ctx.args[0] || !Number.isInteger(n) || n <= 0) {
        await ctx.reply(`Tiene ${jids.length} pedidos pendentes. Cuántos yo aprovo? Uso: /aprobar 2`);
        return;
      }
      const toApprove = jids.slice(0, n);
      try {
        await ctx.sock.groupRequestParticipantsUpdate(ctx.groupId, toApprove, 'approve');
        logAdminAction(ctx.db, ctx.groupId, 'aprobar', null, ctx.senderJid, `${toApprove.length} solicitudes`);
        await ctx.reply(`✅ Aprovei ${toApprove.length} de ${jids.length} pedidos. Faltam ${jids.length - toApprove.length} pendentes.`);
      } catch {
        await ctx.reply('No conseguí aprovar. Ve se yo soy admin del grupo.');
      }
    },
  },
  {
    name: 'advertir',
    description: 'Da un aviso para alguien (igual /warn, sin duplicar lógica).',
    usage: '/advertir @usuario <motivo>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('Para quién es el aviso? Uso: /advertir @usuario pasaste del punto');
        return;
      }
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 200) || 'sin motivo';
      await warnUser(ctx, target, reason);
    },
  },
  {
    name: 'horario',
    description: 'Horario del grupo: cierra y abre solo todos los días en la hora marcada.',
    usage: '/horario <fechamento HH:MM> <abertura HH:MM> | /horario off | /horario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      if (!ctx.args[0]) {
        const sched = getGroupSchedule(ctx.db, ctx.groupId);
        if (!sched) {
          await ctx.reply('sin horario. /horario 23:00 08:00 (hora de Brasilia) · /horario off saca.');
          return;
        }
        await ctx.reply(
          `🕐 *Horario* 🔒 cierra ${sched.close_at} · 🔓 abre ${sched.open_at} · ahora: ${sched.last_state === 'cerrado' ? 'cerrado 🔒' : 'abierto 🔓'} (hora de Brasilia)\n/horario off saca.`,
        );
        return;
      }
      if (ctx.args[0].toLowerCase() === 'off') {
        const ok = clearGroupSchedule(ctx.db, ctx.groupId);
        await ctx.reply(ok ? 'Horario tirado. El grupo no cierra más solo.' : 'Ese grupo no tenía horario.');
        return;
      }
      const closeAt = parseHHMM(ctx.args[0]);
      const openAt = parseHHMM(ctx.args[1] ?? '');
      if (!closeAt || !openAt) {
        await ctx.reply('Hora inválida. Uso: /horario 23:00 08:00 (formato HH:MM, 24 h).');
        return;
      }
      if (closeAt === openAt) {
        await ctx.reply('No, la hora de cerrar y de abrir no pueden ser iguais.');
        return;
      }
      setGroupSchedule(ctx.db, ctx.groupId, closeAt, openAt);
      logAdminAction(ctx.db, ctx.groupId, 'horario', null, ctx.senderJid, `${closeAt}→${openAt}`);
      await ctx.reply(
        `🕐 Horario guardado: el grupo cierra a las ${closeAt} y abre a las ${openAt} todos los días (hora de Brasilia). El bot verifica cada minuto; si el bot está apagado a esa hora, el cambio pasa cuando vuelva.`,
      );
    },
  },
  {
    name: 'radar',
    description: 'Estado del radar: entradas/salidas, avisos, antiraid y reportes abiertos.',
    usage: '/radar',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const settings = getGroupSettings(ctx.db, ctx.groupId);
      const now = Date.now();
      const day = now - 24 * 60 * 60_000;
      const stats24 = membershipStats(ctx.db, ctx.groupId, day);
      const recent = recentJoins(ctx.db, ctx.groupId, day);
      const open = countOpenReports(ctx.db, ctx.groupId);
      const warns = countAllWarnings(ctx.db, ctx.groupId);
      const sched = getGroupSchedule(ctx.db, ctx.groupId);
      await ctx.reply(
        `📡 *RADAR DEL GRUPO*\n\n` +
          `👥 Entradas (24 h): ${stats24.joins} | Salidas (24 h): ${stats24.leaves}\n` +
          `🚨 Entradas recentes registradas: ${recent.length}\n` +
          `⚠️ Avisos activos: ${warns}\n` +
          `📝 Reportes abiertos: ${open}\n` +
          `🛡️ Antiraid: ${settings.antiraid ? 'activado ✅' : 'apagado ❌'} | Antispam: ${settings.antispam ? 'sí' : 'no'} | Antilink: ${settings.antilink ? 'sí' : 'no'}\n` +
          `🕐 Horario: ${sched ? `cierra ${sched.close_at}, abre ${sched.open_at}` : 'sin horario'}\n` +
          `🤖 Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'activado ✅' : 'apagado ❌'}`,
      );
    },
  },
  {
    name: 'reportes',
    description: 'Ve los reportes abiertos del grupo (hace con /reportar).',
    usage: '/reportes',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rows = listReports(ctx.db, ctx.groupId, 'abierto');
      if (rows.length === 0) {
        await ctx.reply('No tiene reportes abiertos. Todo tranquilo... por mientras. Reporta con /reportar @usuario <motivo> o respondiendo la mensaje.');
        return;
      }
      const lines = rows.map((r) => {
        const when = new Date(r.created_at).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `• *${r.code}* — ${when}\n  De: @${short(r.reporter_jid)}${r.target_jid ? ` contra @${short(r.target_jid)}` : ''}\n  Motivo: ${r.reason}`;
      });
      await ctx.reply(`📝 *Reportes abiertos (${rows.length}):*\n\n${lines.join('\n\n')}\n\nPara cerrar un: /resolver <código>`);
    },
  },
  {
    name: 'gestion',
    description: 'Panel avançado del grupo: resumo de los ajustes y atalhos.',
    usage: '/gestion',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const settings = getGroupSettings(ctx.db, ctx.groupId);
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin').length;
      const filters = listFilters(ctx.db, ctx.groupId);
      const sched = getGroupSchedule(ctx.db, ctx.groupId);
      await ctx.reply(
        `⚙️ *GESTÃO DE ${meta.subject}*\n\n` +
          `👥 ${meta.participants.length} miembros (${admins} admins) | ${countMembers(ctx.db, ctx.groupId)} registrados\n` +
          `✅ Bot activado: ${settings.enabled ? 'sí' : 'no'} | Buenas-vindas: ${settings.welcome ? 'sí' : 'no'} | Despedida: ${settings.goodbye ? 'sí' : 'no'}\n` +
          `🛡️ Antispam: ${settings.antispam ? 'sí' : 'no'} | Antilink: ${settings.antilink ? 'sí' : 'no'} | Antiraid: ${settings.antiraid ? 'sí' : 'no'} | Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'sí' : 'no'}\n` +
          `🤖 IA: ${settings.aiChat ? 'sí' : 'no'} | XP: ${settings.xpEnabled ? 'sí' : 'no'} | Interacciones: ${settings.interactions ? 'sí' : 'no'}\n` +
          `📝 Regras: ${settings.rules ? 'colocadas' : 'sin regras'} | Filtro: ${filters.length} palabra(s) proibida(s)\n` +
          `🕐 Horario: ${sched ? `${sched.close_at}→${sched.open_at}` : 'sin horario'} | Reportes abiertos: ${countOpenReports(ctx.db, ctx.groupId)}\n\n` +
          `Atalhos: /configurar · /radar · /analiticas · /advertencias · /reportes · /filtro · /horario · /antibots`,
      );
    },
  },
  {
    name: 'resolver',
    description: 'Cierra un reporte abierto por el código.',
    usage: '/resolver <código>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const code = ctx.args[0]?.trim().toUpperCase();
      if (!code) {
        await ctx.reply('Cuál yo resolvo? Uso: /resolver RPT-AB12 (ve los códigos con /reportes).');
        return;
      }
      const ok = resolveReport(ctx.db, ctx.groupId, code, ctx.senderJid);
      if (ok) {
        logAdminAction(ctx.db, ctx.groupId, 'resolver', null, ctx.senderJid, code);
        await ctx.reply(`✅ Reporte ${code} cerrado. Bueno trabajo.`);
      } else {
        await ctx.reply(`No, no tiene reporte abierto con el código ${code}. Verifica /reportes.`);
      }
    },
  },
  {
    name: 'antibots',
    description: 'Marca un bot de confianza (lista de bots permitidos del grupo).',
    usage: '/antibots <@bot> | /antibots quitar <@bot> | /antibots lista',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'lista') {
        const list = listAllowedBots(ctx.db, ctx.groupId);
        if (list.length === 0) {
          await ctx.reply('No tiene bots de confianza en ese grupo. Adiciona con /antibots @bot.');
          return;
        }
        await ctx.reply(`🤖 *Bots de confianza:*\n\n${list.map((j) => `• @${short(j)}`).join('\n')}\n\nPara sacar un: /antibots quitar @bot`);
        return;
      }
      if (sub === 'quitar') {
        const target = ctx.mentionedJids[0];
        if (!target) {
          await ctx.reply('Cuál bot yo tiro de la lista? Uso: /antibots quitar @bot');
          return;
        }
        const ok = disallowBot(ctx.db, ctx.groupId, target);
        await ctx.reply(ok ? `✅ @${short(target)} no es más bot de confianza.` : 'Ese número no estaba en la lista.');
        return;
      }
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('Cuál bot yo marco de confianza? Uso: /antibots @bot (o /antibots lista para ver).');
        return;
      }
      if (target === ctx.botJid) {
        await ctx.reply('Jajaja, yo ya soy de confianza. Soy el CHAKA BOT.');
        return;
      }
      allowBot(ctx.db, ctx.groupId, target, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'antibots', target, ctx.senderJid, 'permitir');
      await ctx.reply(`✅ @${short(target)} quedó marcado como bot de confianza. /esbot ya reconhece como bot permitido.`);
    },
  },
  {
    name: 'reportar',
    description: 'Reporta una mensaje o usuario para los admins del grupo.',
    usage: '/reportar @usuario <motivo> | /reportar <motivo> (respondiendo al mensaje)',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? (ctx.quoted?.key.participant ?? null);
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 300);
      if (!reason) {
        await ctx.reply('Lo que tu reporta? Uso: /reportar @usuario está spammando, o responde la mensaje con /reportar <motivo>.');
        return;
      }
      const messageId = ctx.quoted?.key.id ?? null;
      const code = createReport(ctx.db, ctx.groupId, ctx.senderJid, target, reason, messageId);
      await ctx.reply(
        `📝 Reporte *${code}* enviado para los admins. Gracias por avisar.\nLos admins ven con /reportes y fecham con /resolver ${code}.`,
      );
      try {
        const meta = await ctx.sock.groupMetadata(ctx.groupId);
        const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin').map((p) => p.id);
        if (admins.length > 0) {
          await ctx.sock.sendMessage(ctx.chatId, {
            text: `🚨 *Nuevo reporte ${code}*\nDe: @${short(ctx.senderJid)}${target ? ` contra @${short(target)}` : ''}\nMotivo: ${reason}`,
            mentions: [ctx.senderJid, ...(target ? [target] : []), ...admins],
          });
        }
      } catch { /* el reporte ya quedó guardado */ }
    },
  },
];

/* ================= CONTROL ================= */

lote6Commands.push(
  {
    name: 'configurar',
    description: 'Configuración rápida del grupo: ajustes actuales y cómo cambiar cada uno.',
    usage: '/configurar',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const s = getGroupSettings(ctx.db, ctx.groupId);
      const filters = listFilters(ctx.db, ctx.groupId);
      const sched = getGroupSchedule(ctx.db, ctx.groupId);
      const lang = getGroupLang(ctx.db, ctx.groupId);
      await ctx.reply(
        `⚙️ *Configuración de ese grupo*\n\n` +
          `✅ Activado: ${s.enabled ? 'sí' : 'no'} — /activar | /desactivar\n` +
          `👋 Buenas-vindas: ${s.welcome ? 'sí' : 'no'} — /bienvenida <texto|off>\n` +
          `👋 Despedida: ${s.goodbye ? 'sí' : 'no'} — /despedida <texto|off>\n` +
          `🛡️ Antispam: ${s.antispam ? 'sí' : 'no'} — /antispam on|off\n` +
          `🔗 Antilink: ${s.antilink ? 'sí' : 'no'} — /antilink on|off\n` +
          `🚨 Antiraid: ${s.antiraid ? 'sí' : 'no'} — /antiraid on|off\n` +
          `🤖 Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'sí' : 'no'} — /activar antiporno on|off\n` +
          `💬 IA en el chat: ${s.aiChat ? 'sí' : 'no'} — (activa en el panel)\n` +
          `⭐ XP: ${s.xpEnabled ? 'sí' : 'no'} | 💞 Interacciones: ${s.interactions ? 'sí' : 'no'} — /activar interacciones on|off\n` +
          `⚠️ Máx. avisos: ${s.maxWarns} (ação: ${s.warnAction})\n` +
          `📝 Regras: ${s.rules ? 'colocadas (/reglas)' : 'sin regras — /setreglas <texto>'}\n` +
          `🚫 Filtro: ${filters.length} palabra(s) — /filtro\n` +
          `🕐 Horario: ${sched ? `${sched.close_at}→${sched.open_at}` : 'sin horario — /horario 23:00 08:00'}\n` +
          `🌐 Idioma: ${lang === 'es' ? 'español' : 'inglés (parcial)'} — /idioma es|en\n` +
          `🌍 Grupo público: ${getGroupFlag(ctx.db, ctx.groupId, 'public') ? 'sí (/botpublico)' : 'no'}\n\n` +
          `Ver todo junto: /gestion`,
      );
    },
  },
  {
    name: 'noporn',
    description: 'Corrige un falso positivo del antiporno: marca la mensaje/imagen como OK (solo admins).',
    usage: '/noporn (respondiendo al mensaje)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const messageId = ctx.quoted?.key.id;
      if (!messageId) {
        await ctx.reply('Responde la mensaje con /noporn. Así marco como falso positivo y no marco más.');
        return;
      }
      markMessageOk(ctx.db, ctx.groupId, messageId, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'noporn', null, ctx.senderJid, messageId);
      await ctx.reply('✅ Listo, ese mensaje quedó marcado como OK. El antiporno ya no lo va a marcar como sospechoso.');
    },
  },
  {
    name: 'borrar',
    description: 'Apaga una mensaje para todos, respondiendo ella.',
    usage: '/borrar (respondiendo al mensaje)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      if (!ctx.quoted) {
        await ctx.reply('Responde la mensaje que quieres apagar con /borrar.');
        return;
      }
      try {
        await ctx.sock.sendMessage(ctx.chatId, { delete: ctx.quoted.key });
        logAdminAction(ctx.db, ctx.groupId, 'borrar', ctx.quoted.key.participant ?? null, ctx.senderJid);
      } catch {
        await ctx.reply('No conseguí apagar. A las veces el WhatsApp no deja apagar mensaje vieja o que no es mi.');
      }
    },
  },
  {
    name: 'promover',
    description: 'Da admin para un miembro del grupo.',
    usage: '/promover @usuario',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('Quién yo promovo? Uso: /promover @usuario');
        return;
      }
      try {
        await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'promote');
        logAdminAction(ctx.db, ctx.groupId, 'promover', target, ctx.senderJid);
        await ctx.reply(`👑 @${short(target)} ahora es admin del grupo. Que no suba para cabeza, hein.`);
      } catch {
        await ctx.reply('No conseguí promover. Ve se yo soy admin del grupo.');
      }
    },
  },
  {
    name: 'inactivos',
    description: 'Ve quién no escribe en el grupo há X días.',
    usage: '/inactivos <días>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const days = Number.parseInt(ctx.args[0] ?? '', 10);
      if (!Number.isInteger(days) || days <= 0 || days > 365) {
        await ctx.reply('Cuántos días? Uso: /inactivos 7 (muestra quién no escribe há 7 días o más).');
        return;
      }
      const since = Date.now() - days * 24 * 60 * 60_000;
      const rows = inactiveSince(ctx.db, ctx.groupId, since);
      if (rows.length === 0) {
        await ctx.reply(`Nadie está há ${days} días sin escribir (de los que yo tengo registrados). El grupo está vivo.`);
        return;
      }
      const lines = rows.slice(0, 20).map((r) => {
        const last = new Date(r.last_seen).toLocaleDateString('es-ES');
        return `• @${short(r.user_jid)} — última mensaje: ${last} (${r.messages} mensajes en total)`;
      });
      await ctx.reply(
        `😴 *Inactivos (${days}+ días sin escribir, ${rows.length}):*\n\n${lines.join('\n')}${rows.length > 20 ? `\n...y más ${rows.length - 20}.` : ''}\n\n_(Solo cuento desde que el bot está en el grupo y con el registro activado.)_`,
      );
    },
  },
  {
    name: 'analiticas',
    description: 'Analíticas del grupo: miembros y crecimiento, entradas/salidas, mensajes y quién escribe más.',
    usage: '/analiticas',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const now = Date.now();
      const d7 = membershipStats(ctx.db, ctx.groupId, now - 7 * 24 * 60 * 60_000);
      const d30 = membershipStats(ctx.db, ctx.groupId, now - 30 * 24 * 60 * 60_000);
      const stats = groupMessageStats(ctx.db, ctx.groupId);
      const top = topActive(ctx.db, ctx.groupId, 5);
      const topLines = top.length
        ? top.map((t, i) => `${i + 1}. @${short(t.user_jid)} — ${t.messages} mensajes`).join('\n')
        : 'Aún no tiene dados (el registro empieza cuando el bot está activo).';
      await ctx.reply(
        `📊 *Analíticas del grupo*\n\n` +
          `👥 Miembros ahora: ${meta.participants.length} | Registrados: ${countMembers(ctx.db, ctx.groupId)}\n` +
          `📈 Crecimiento 7 días: +${d7.joins} entradas, −${d7.leaves} salidas\n` +
          `📈 Crecimiento 30 días: +${d30.joins} entradas, −${d30.leaves} salidas\n` +
          `💬 Mensajes registradas: ${stats.total} (de ${stats.users} personas)\n\n` +
          `🏆 *Los que más escriben:*\n${topLines}`,
      );
    },
  },
  {
    name: 'advertencias',
    description: 'Lista de avisos del grupo, por usuario.',
    usage: '/advertencias [@usuario]',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (target) {
        const rows = listWarnings(ctx.db, ctx.groupId, target);
        if (rows.length === 0) {
          await ctx.reply(`@${short(target)} no tiene avisos. Está se comportando... por mientras.`);
          return;
        }
        const lines = rows.map((w, i) => `${i + 1}. ${w.reason ?? 'sin motivo'} (${new Date(w.created_at).toLocaleDateString('es-ES')})`);
        await ctx.reply(`⚠️ Avisos de @${short(target)}: ${rows.length}\n\n${lines.join('\n')}`);
        return;
      }
      const all = listAllWarnings(ctx.db, ctx.groupId);
      if (all.length === 0) {
        await ctx.reply('Nadie tiene avisos en ese grupo. Que grupo tranquilo.');
        return;
      }
      const lines = all.map((w) => `• @${short(w.user_jid)} — ${w.count} aviso(s). Último: ${w.last_reason ?? 'sin motivo'}`);
      await ctx.reply(`⚠️ *Avisos del grupo:*\n\n${lines.join('\n')}\n\nPara ver un por un: /warnings @usuario. Para sacar: /unwarn @usuario.`);
    },
  },
  {
    name: 'filtro',
    description: 'Proíbe una palabra (el bot apaga mensajes con ella). Sin argumento lista las proibidas.',
    usage: '/filtro [añadir <palabra> | quitar <palabra>]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const sub = ctx.args[0]?.toLowerCase();
      if (!sub) {
        const list = listFilters(ctx.db, ctx.groupId);
        if (list.length === 0) {
          await ctx.reply('No hay palabras prohibidas. Añade con /filtro añadir <palabra>. El bot borra los mensajes que las tienen (menos los de admins).');
          return;
        }
        await ctx.reply(`🚫 *Palabras proibidas (${list.length}):*\n\n${list.map((w) => `• ${w}`).join('\n')}\n\nPara sacar una: /filtro quitar <palabra>`);
        return;
      }
      if (sub === 'quitar') {
        const word = ctx.args.slice(1).join(' ').trim();
        if (!word) {
          await ctx.reply('Cuál yo tiro? Uso: /filtro quitar <palabra>');
          return;
        }
        const ok = removeFilter(ctx.db, ctx.groupId, word);
        await ctx.reply(ok ? `✅ "${word.toLowerCase()}" no está más proibida.` : 'Esa palabra no estaba en la lista.');
        return;
      }
      const word = (sub === 'añadir' ? ctx.args.slice(1).join(' ') : ctx.args.join(' ')).trim();
      if (!word || word.length > 40) {
        await ctx.reply('Faltou la palabra. Uso: /filtro añadir <palabra> (máx. 40 caracteres).');
        return;
      }
      const ok = addFilter(ctx.db, ctx.groupId, word, ctx.senderJid);
      if (!ok) {
        await ctx.reply(`"${word.toLowerCase()}" ya estaba proibida.`);
        return;
      }
      logAdminAction(ctx.db, ctx.groupId, 'filtro', null, ctx.senderJid, word);
      await ctx.reply(`🚫 Listo. A partir de ahora borro los mensajes que digan "${word.toLowerCase()}" (los de admins no).`);
    },
  },
  {
    name: 'actividad',
    description: 'Ranking de quién escribe más en el grupo.',
    usage: '/actividad',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const top = topActive(ctx.db, ctx.groupId, 10);
      if (top.length === 0) {
        await ctx.reply('Aún no tengo datos de actividad. Di algo y yo cuento de nuevo.');
        return;
      }
      const lines = top.map((t, i) => {
        const medal = ['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`;
        return `${medal} @${short(t.user_jid)} — ${t.messages} mensajes`;
      });
      await ctx.reply(`🏆 *Los más activos del grupo:*\n\n${lines.join('\n')}\n\n_(Cuento desde que el bot está activo en el grupo.)_`);
    },
  },
  {
    name: 'apagar',
    description: 'Apaga el bot en ese proceso (solo el dueño; con confirmación). El watchdog puede encenderlo de nuevo.',
    usage: '/apagar | /apagar confirmar',
    category: 'admin',
    handler: async (ctx) => {
      if (!(await requireOwner(ctx))) return;
      const key = `apagar:${ctx.senderJid}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o tú no lo pediste. Escribe /apagar y después confirma.');
          return;
        }
        await ctx.reply('😴 CHAKA BOT apagándose... Si el watchdog está activo, me enciende solo en un minuto. Para apagarme de verdad, desactiva el watchdog.');
        setTimeout(() => process.exit(0), 1500);
        return;
      }
      if (hasPendingConfirmation(ctx.db, key)) {
        await ctx.reply('Ya te pregunté: escribe /apagar confirmar para apagarme (tienes 2 minutos).');
        return;
      }
      requestConfirmation(ctx.db, key, 'apagar', null, ctx.senderJid, ctx.groupId);
      await ctx.reply('⚠️ ¿Seguro que me apagas? El watchdog (si está activo) me enciende de nuevo en ~1 minuto. Escribe /apagar confirmar para hacerlo.');
    },
  },
  {
    name: 'encender',
    description: 'Status del bot: si tú está leyendo eso, el bot entiendes.',
    usage: '/encender',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '✅ CHAKA BOT entiendes — se no, no estaba te respondiendo.\n/encender solo serve después de un /apagar (el watchdog activa solo en ~1 min).',
      );
    },
  },
  {
    name: 'mibot',
    description: 'Como vincular otro número como tu propio bot (informativo).',
    usage: '/mibot',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '🤖 *Quiere tu propio bot igual el CHAKA BOT?*\n\n' +
          'El CHAKA BOT no usa la plataforma FMA, entonces no consigo crear un subbot de aquí. Pero puedes ter el tú:\n\n' +
          '1. Agarra un número secundário de WhatsApp (otro chip o eSIM).\n' +
          '2. Clona el proyecto del CHAKA BOT en tu servidor o computadora.\n' +
          '3. Rueda y vincula tu número escaneando el QR o con el código de 8 dígitos.\n' +
          '4. Adiciona el bot en el tu grupo y usa /activar.\n\n' +
          'Cada número es un bot separado, con tu propia sesión. Si quieres, el dueño te pasa el código del proyecto.',
      );
    },
  },
  {
    name: 'botpublico',
    description: 'Coloca ese grupo como público en la lista local del CHAKA BOT.',
    usage: '/botpublico [on|off]',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const arg = ctx.args[0]?.toLowerCase();
      if (!arg) {
        const on = getGroupFlag(ctx.db, ctx.groupId, 'public');
        await ctx.reply(
          on
            ? '🌍 Ese grupo SÍ está listado como público en el CHAKA BOT. Para sacar: /botpublico off'
            : '🌍 Ese grupo No está listado como público. Para colocar: /botpublico on\n(El CHAKA BOT no usa la plaza pública del FMA: la lista es local, y aparece con /subbots.)',
        );
        return;
      }
      if (arg === 'on' || arg === 'si' || arg === 'sí') {
        setGroupFlag(ctx.db, ctx.groupId, 'public', true);
        await ctx.reply('🌍 Listo, ese grupo quedó como público en la lista local del CHAKA BOT. Aparece con /subbots.');
      } else if (arg === 'off' || arg === 'no') {
        setGroupFlag(ctx.db, ctx.groupId, 'public', false);
        await ctx.reply('🌍 Listo, ese grupo no aparece más como público.');
      } else {
        await ctx.reply('Uso: /botpublico on|off');
      }
    },
  },
  {
    name: 'migrupo',
    description: 'Coloca el link de ese grupo en la capa (lista local).',
    usage: '/migrupo <enlace>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const link = ctx.args[0]?.trim();
      if (!link || !link.includes('chat.whatsapp.com/')) {
        await ctx.reply('Me pasa el link de invitación del grupo. Uso: /migrupo https://chat.whatsapp.com/XXXX\n(Tu agarra en el WhatsApp: info del grupo → "Invitar para el grupo por link".)');
        return;
      }
      setGroupText(ctx.db, ctx.groupId, 'publicLink', link);
      setGroupFlag(ctx.db, ctx.groupId, 'public', true);
      await ctx.reply('📌 Listo, el link quedó salvo y el grupo aparece en la capa local. Aparece con /subbots.');
    },
  },
  {
    name: 'subbots',
    description: 'Grupos donde está el CHAKA BOT, con link cuando el admin publicou.',
    usage: '/subbots',
    category: 'general',
    handler: async (ctx) => {
      let groups: Record<string, { subject?: string }> = {};
      try {
        groups = await ctx.sock.groupFetchAllParticipating();
      } catch {
        await ctx.reply('No conseguí listar los grupos ahora. Inténtalo después.');
        return;
      }
      const entries = Object.entries(groups);
      if (entries.length === 0) {
        await ctx.reply('El CHAKA BOT no está en ningún grupo aún. Me adiciona en un y usa /activar.');
        return;
      }
      const lines = entries.slice(0, 20).map(([id, g]) => {
        const link = getGroupText(ctx.db, id, 'publicLink');
        const pub = getGroupFlag(ctx.db, id, 'public');
        return `• ${g.subject ?? id}${pub && link ? `\n  🔗 ${link}` : ''}`;
      });
      await ctx.reply(
        `🤖 *Grupos con el CHAKA BOT (${entries.length}):*\n\n${lines.join('\n')}${entries.length > 20 ? `\n...y más ${entries.length - 20}.` : ''}\n\n_(Los links solo aparecem se el admin del grupo publicou con /migrupo.)_`,
      );
    },
  },
  {
    name: 'premium',
    description: 'Tu plano del CHAKA BOT y lo que inclui.',
    usage: '/premium',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '👑 *Tu plano: CHAKA BOT GRATIS — sin limites* 👑\n\n' +
          '• Comandos ilimitados, sin techo diário\n' +
          '• Stickers, stickers con sonido y audio30 sin límite\n' +
          '• Juegos, cartas anime, economía, casino y La Torre\n' +
          '• IA con Gemini (segundo la llave configurada)\n' +
          '• Moderação completa: antiraid, antilink, antispam, antiporno, filtros\n' +
          '• Roubos e polícia com créditos fictícios\n\n' +
          'No tiene plano pago ni versão premium: el CHAKA BOT es gratis y sin limites para todo el mundo. (El FMA cobra premium; aquí no.)',
      );
    },
  },
  {
    name: 'recibido',
    description: 'Confirma que tu leyó el último aviso del grupo.',
    usage: '/recibido',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const ann = latestAnnouncement(ctx.db, ctx.groupId);
      if (!ann) {
        await ctx.reply('No hay ningún aviso para confirmar. Los avisos publicam con /aviso.');
        return;
      }
      const first = markAnnouncementRead(ctx.db, ann.id, ctx.senderJid);
      const count = announcementReadCount(ctx.db, ann.id);
      await ctx.reply(
        first
          ? `✅ Recibido, @${short(ctx.senderJid)}. Quedó marcado que tu leyó el aviso #${ann.id}. Ya son ${count} que confirmaram.`
          : `Ya tenías confirmado el aviso #${ann.id}. Son ${count} confirmados.`,
      );
    },
  },
  {
    name: 'idioma',
    description: 'Idioma del bot en ese grupo (español completo; inglés parcial).',
    usage: '/idioma <es|en>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const lang = ctx.args[0]?.toLowerCase();
      if (lang !== 'es' && lang !== 'en') {
        const current = getGroupLang(ctx.db, ctx.groupId);
        await ctx.reply(
          `idioma actual: ${current === 'es' ? 'español' : 'inglés (parcial)'} · /idioma es|en\nEl CHAKA BOT habla español; en inglés solo van los mensajes principales del Lote 6.`,
        );
        return;
      }
      setGroupLang(ctx.db, ctx.groupId, lang);
      await ctx.reply(
        lang === 'en'
          ? '🌐 Language set to English (partial). Main messages of the Lote 6 commands will now be in English; the rest stays in Spanish.'
          : '🌐 Idioma en español. Todo vuelve a salir en español.',
      );
    },
  },
  {
    name: 'borrarbot',
    description: 'Cierra la sesión del bot y sale del grupo (solo el dueño; confirmación en dos pasos). PELIGRO: borra las credenciales.',
    usage: '/borrarbot | /borrarbot confirmar',
    category: 'admin',
    handler: async (ctx) => {
      if (!(await requireOwner(ctx))) return;
      const key = `borrarbot:${ctx.senderJid}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o tú no lo pediste. Escribe /borrarbot y después confirma.');
          return;
        }
        await ctx.reply(
          '💀 Vale... cierro la sesión y borro mis credenciales. Para volver a usarme, el dueño va a tener que vincular el número de nuevo con el QR o el código.',
        );
        setTimeout(() => {
          void (async () => {
            try {
              await ctx.sock.logout();
            } catch { /* seguir con el borrado */ }
            try {
              fs.rmSync(ctx.config.authDir, { recursive: true, force: true });
            } catch { /* ya no hay nada que borrar */ }
            process.exit(0);
          })();
        }, 1500);
        return;
      }
      if (hasPendingConfirmation(ctx.db, key)) {
        await ctx.reply('Ya te pregunté: escribe /borrarbot confirmar para cerrar la sesión y borrar las credenciales (tienes 2 minutos).');
        return;
      }
      requestConfirmation(ctx.db, key, 'borrarbot', null, ctx.senderJid, ctx.groupId);
      await ctx.reply(
        '⚠️💀 *¿SEGURO?* Eso cierra la sesión y *borra las credenciales* (auth/). Hay que vincular el número de nuevo y el bot muere en TODOS los grupos.\n/borrarbot confirmar (2 min). Si tienes dudas, no lo hagas.',
      );
    },
  },
  {
    name: 'reportarfallo',
    description: 'Avisa los criadores de un erro interno del bot.',
    usage: '/reportarfallo <qué pasó>',
    category: 'general',
    handler: async (ctx) => {
      const context = sanitize(ctx.text, 500) || 'sin descripción';
      const id = logErrorReport(ctx.db, ctx.senderJid, ctx.groupId, context);
      const { recordError } = await import('../utils/logger');
      recordError(`Reporte de fallo #${id} de @${short(ctx.senderJid)}: ${context}`);
      await ctx.reply(
        `🐛 Listo. Tu reporte quedó salvo como *falha #${id}* y los criadores van revisar.\n"${context}"\nSe el bot caiu, el watchdog levanta solo.`,
      );
    },
  },
  {
    name: 'antiporno',
    description: 'Modera una imagen con visión de IA (Gemini). Sin llave, avisa que no está configurado. Nunca inventa.',
    usage: '/antiporno (respondiendo a una imagen)',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'image') {
        await ctx.reply(
          'Responde una imagen con /antiporno.\n\nSe quiera que revise las imágenes solo: /activar antiporno on (solo admins). Para corrigir un falso positivo: /noporn.',
        );
        return;
      }
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(
          '🔞 El antiporno no está configurado: falta la GEMINI_API_KEY en el .env. Sin la llave no consigo revisar imágenes y no voy inventar una detección. Agarra una gratis en https://aistudio.google.com/app/apikey y reinicia el bot.',
        );
        return;
      }
      const verdict = await ctx.ai.checkExplicit(media.buffer, media.mime);
      if (verdict === 'unknown') {
        await ctx.reply('No conseguí decidir se esa imagen es porno o no. La IA no me dio una respuesta clara. Que un admin revise en el ojo.');
        return;
      }
      if (verdict === 'explicit') {
        if (ctx.isBotAdmin && ctx.quoted) {
          try {
            await ctx.sock.sendMessage(ctx.chatId, { delete: ctx.quoted.key });
          } catch { /* no se pudo borrar */ }
        }
        logAdminAction(ctx.db, ctx.groupId, 'antiporno', ctx.quoted?.key.participant ?? ctx.senderJid, ctx.senderJid, 'explícito');
        await ctx.reply('🔞 No, esa imagen es contenido explícito de verdad. La borré (si se pudo) y quedaste registrada. Nada de porno en el grupo.');
        return;
      }
      await ctx.reply('✅ Esa imagen está de buena. No es porno: la IA revisó y no encontró nada explícito.');
    },
  },
);

/* ================= ROBOS Y POLICÍA ================= */

lote6Commands.push(
  {
    name: 'riesgo',
    description: 'Entra o sale de los roubos y de la polícia (solo quién activa /riesgo on participa).',
    usage: '/riesgo on|off',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const arg = ctx.args[0]?.toLowerCase();
      if (arg !== 'on' && arg !== 'off') {
        const on = isRiesgo(ctx.db, ctx.groupId, ctx.senderJid);
        await ctx.reply(
          `🚔 risco: ${on ? 'activado ✅' : 'apagado ❌'} · /riesgo on|off\nactivado: /patrullar, /botin, /investigar. créditos fictícios.`,
        );
        return;
      }
      setRiesgo(ctx.db, ctx.groupId, ctx.senderJid, arg === 'on');
      await ctx.reply(
        arg === 'on'
          ? '🚔 vamos! entraste en los roubos y en la polícia. /patrullar para cazar ladrón (créditos fictícios, eso sí).'
          : '🚔 Saliste de los roubos y de la polícia. Nadie más puede te agarrar en una patrulha.',
      );
    },
  },
  {
    name: 'patrullar',
    description: 'Patrulha 20 minutos: se agarrar un ladrón, gana recompensa y abre un caso.',
    usage: '/patrullar',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!isRiesgo(ctx.db, ctx.groupId, ctx.senderJid)) {
        await ctx.reply('No. Primero activa el risco con /riesgo on. Solo quién está en los roubos puede patrulhar.');
        return;
      }
      const res = startPatrol(ctx.db, ctx.groupId, ctx.senderJid);
      if (!res.ok) {
        await ctx.reply(res.reason);
        return;
      }
      await ctx.reply(
        `🚓 *Vamos patrulhar!* ronda de 20 min (termina ${new Date(res.endsAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}).\nse agarrar un ladrón abre un caso (POL-XXXX): /botin después de investigar. /policia para el resultado.`,
      );
    },
  },
  {
    name: 'policia',
    description: 'Patrulhas y vigilância: tu patrulha activa, las del grupo y casos abiertos.',
    usage: '/policia',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const now = Date.now();
      // Resolver patrullas vencidas al consultar (el scheduler también lo hace cada minuto).
      for (const p of listActivePatrols(ctx.db, ctx.groupId, now)) {
        if (p.ends_at <= now) resolvePatrol(ctx.db, p.id, now);
      }
      const mine = getActivePatrol(ctx.db, ctx.groupId, ctx.senderJid, now);
      const active = listActivePatrols(ctx.db, ctx.groupId, now);
      const openCases = listCases(ctx.db, ctx.groupId, 'abierto');
      const shieldUntil = getBlindajeUntil(ctx.db, ctx.senderJid, now);
      const shield = hasActiveShield(ctx.db, ctx.senderJid, now);
      const lines: string[] = ['🚔 *Policía del grupo*', ''];
      lines.push(mine ? `🚓 Tu patrulha: activa hasta las ${new Date(mine.ends_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : '🚓 Tu patrulha: no estás patrulhando (/patrullar)');
      lines.push(`👮 Patrulhas ativas no grupo: ${active.length}`);
      if (active.length > 0) lines.push(active.map((p) => `• @${short(p.user_jid)} hasta las ${new Date(p.ends_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`).join('\n'));
      lines.push(`📂 Casos abiertos: ${openCases.length}`);
      if (openCases.length > 0) lines.push(openCases.map((c) => `• ${c.code} — ${c.title} (${c.loot} créditos)`).join('\n'));
      lines.push(`🛡️ Tu blindaje: ${shieldUntil ? `activa hasta las ${new Date(shieldUntil).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : shield ? `armadura/escudo activo hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : 'sin protección — /blindaje te cubre 12 h'}`);
      lines.push('');
      lines.push('Comandos: /riesgo on|off · /patrullar · /botin · /casos · /investigar <código> · /blindaje · /defensa');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'botin',
    description: 'Agarra el butim recuperado de los tus casos resolvidos.',
    usage: '/botin',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!isRiesgo(ctx.db, ctx.groupId, ctx.senderJid)) {
        await ctx.reply('No. Primero activa el risco con /riesgo on.');
        return;
      }
      const { total, count } = claimLoot(ctx.db, ctx.groupId, ctx.senderJid);
      if (count === 0) {
        await ctx.reply('No tienes butim para agarrar. Patrulha con /patrullar, agarra un ladrón, investiga el caso con /investigar <código> y después agarra aquí.');
        return;
      }
      const balance = addCredits(ctx.db, ctx.senderJid, total);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', total, 'Butim recuperado (polícia)');
      await ctx.reply(`💰 *Butim atrapado!* Tu recuperou *${total} créditos* de ${count} caso(s) resolvido(s).\n\n💰 Tu saldo: ${balance} créditos.`);
    },
  },
  {
    name: 'casos',
    description: 'Ve las investigações abiertas del grupo.',
    usage: '/casos',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const rows = listCases(ctx.db, ctx.groupId, 'abierto');
      if (rows.length === 0) {
        await ctx.reply('No tiene investigações abiertas. Todo tranquilo... o nadie patrulhou aún. (/patrullar)');
        return;
      }
      const lines = rows.map((c) => {
        const when = new Date(c.created_at).toLocaleDateString('es-ES');
        return `• *${c.code}* — ${c.title}\n  De: @${short(c.owner_jid)} · Butim: ${c.loot} créditos · ${when}`;
      });
      await ctx.reply(`📂 *Investigações abiertas (${rows.length}):*\n\n${lines.join('\n\n')}\n\nInvestiga una con /investigar <código>.`);
    },
  },
  {
    name: 'blindaje',
    description: 'Te protege 12 h contra roubos (150 créditos, o usa tu armadura/escudo se tiene).',
    usage: '/blindaje',
    category: 'policia',
    handler: async (ctx) => {
      const now = Date.now();
      const existing = getBlindajeUntil(ctx.db, ctx.senderJid, now);
      if (existing) {
        await ctx.reply(`🛡️ Ya estás blindado. Te protege hasta las ${new Date(existing).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}.`);
        return;
      }
      const shield = hasActiveShield(ctx.db, ctx.senderJid, now);
      if (shield) {
        await ctx.reply(`🛡️ Ya estás con ${shield.itemId === 'armadura' ? 'armadura' : 'escudo'}. Te protege hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}. O /blindaje es para cuando no estás con nada.`);
        return;
      }
      // Si tiene armadura o escudo en el inventario, lo usa (integra con la tienda del Lote 1).
      if (getInventoryQty(ctx.db, ctx.senderJid, 'armadura') > 0) {
        const until = activateShield(ctx.db, ctx.senderJid, 'armadura', BLINDAJE_HOURS, now);
        await ctx.reply(`🛡️ Blindaje ligada con tu armadura. Nadie puede te robar por 12 h (hasta las ${new Date(until).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}).`);
        return;
      }
      if (getInventoryQty(ctx.db, ctx.senderJid, 'escudo') > 0) {
        const until = activateShield(ctx.db, ctx.senderJid, 'escudo', 4, now);
        await ctx.reply(`🛡️ Blindaje ligada con tu escudo. Nadie puede te robar por 4 h (hasta las ${new Date(until).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}).`);
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (balance < BLINDAJE_COST) {
        await ctx.reply(`No. El blindaje cuesta ${BLINDAJE_COST} créditos y solo tienes ${balance}. Gana algo con /trabajar o compra una armadura en la /tienda.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -BLINDAJE_COST);
      const until = now + BLINDAJE_HOURS * 60 * 60_000;
      setBlindaje(ctx.db, ctx.senderJid, until);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -BLINDAJE_COST, 'Blindaje 12 h');
      await ctx.reply(`🛡️ *Blindaje ligada.* Nadie puede te robar por 12 h (hasta las ${new Date(until).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}).\nCustou ${BLINDAJE_COST} créditos. Saldo: ${balance - BLINDAJE_COST}.`);
    },
  },
  {
    name: 'defensa',
    description: 'Ve tu blindaje y imunidade contra roubos.',
    usage: '/defensa',
    category: 'policia',
    handler: async (ctx) => {
      const now = Date.now();
      const blindaje = getBlindajeUntil(ctx.db, ctx.senderJid, now);
      const shield = hasActiveShield(ctx.db, ctx.senderJid, now);
      const lines = ['🛡️ *Tu defensa*', ''];
      if (blindaje) {
        lines.push(`• Blindaje: activa hasta las ${new Date(blindaje).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} (${Math.max(1, Math.ceil((blindaje - now) / 3_600_000))} h restantes)`);
      } else {
        lines.push('• Blindaje: no tienes. Activa con /blindaje (12 h, 150 créditos o con tu armadura).');
      }
      if (shield) {
        lines.push(`• ${shield.itemId === 'armadura' ? 'Armadura' : 'Escudo'}: activo hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`);
      } else {
        lines.push('• Armadura/escudo de la tienda: no tienes activo.');
      }
      lines.push('');
      lines.push(blindaje || shield ? 'Nadie puede te robar mientras durar la protección. 😎' : 'Ahora cualquier un puede te robar con /robar. Se cuida.');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'investigar',
    description: 'Investiga un caso abierto por el código.',
    usage: '/investigar <código>',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const code = ctx.args[0]?.trim().toUpperCase();
      if (!code) {
        await ctx.reply('Cuál caso yo investigo? Uso: /investigar POL-AB12 (ve los códigos con /casos).');
        return;
      }
      const c = getCase(ctx.db, ctx.groupId, code);
      if (!c) {
        await ctx.reply('Ese código no existe. Verifica /casos.');
        return;
      }
      const res = investigateCase(ctx.db, ctx.groupId, code);
      if (!res.ok) {
        await ctx.reply(res.reason ?? 'No pude investigar ese caso.');
        return;
      }
      if (!res.resolved) {
        await ctx.reply(`🔍 Tu investigou el caso *${code}* pero no encontró nada aún. Las pistas esfriaram... inténtalo de nuevo en un rato.`);
        return;
      }
      await ctx.reply(
        `🔍 *Caso ${code} resolvido, detetive!* Encontraste las provas: el ladrón quedó fichado y el butim (${c.loot} créditos) está listo.\nAgarra con /botin.`,
      );
    },
  },
);

/* ================= CHAT CON EL BOT ================= */

lote6Commands.push({
  name: 'bot',
  description: 'Intercambio idea con el CHAKA BOT (IA con la personalidad del CHAKA). Igual /ia.',
  usage: '/bot <mensaje>',
  category: 'ia',
  handler: async (ctx) => {
    const prompt = sanitize(ctx.text, 1000);
    if (!prompt) {
      await ctx.reply('Vamos, lo que quieres? Me escribe un cosa: /bot lo que encuentras de coxinha?');
      return;
    }
    if (!ctx.ai || !ctx.ai.available) {
      await ctx.reply(AI_MISSING_KEY_MESSAGE);
      return;
    }
    await askAi(ctx, prompt);
  },
});

// Re-export para que los tests y el router puedan usarlo.
export { makeCode };
