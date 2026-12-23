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
      'Nel, wey. Eso solo lo puede hacer el dueño del bot. (Si eres el dueño, pon tu número en OWNER_JID dentro del .env y reinicia el bot.)',
      'Nope. Only the bot owner can do that. (If you are the owner, set your number in OWNER_JID inside .env and restart the bot.)',
    ),
  );
  return false;
}

/** Expulsar a alguien (lógica compartida por /expulsar; /ban sigue igual en admin.ts). */
async function kickUser(ctx: CommandContext, target: string): Promise<void> {
  if (!ctx.groupId) return;
  if (target === ctx.botJid) {
    await ctx.reply('Jajaja, ni de chiste me saco yo mismo.');
    return;
  }
  try {
    await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'remove');
    logAdminAction(ctx.db, ctx.groupId, 'expulsar', target, ctx.senderJid);
    await ctx.reply(`👢 @${short(target)} fue eliminado del grupo. Ni modo, compa.`);
  } catch {
    await ctx.reply('No pude eliminarlo. Revisa que yo sea admin y que tenga permiso para eliminar integrantes.');
  }
}

/** Advertir a alguien (lógica compartida por /advertir; /warn sigue igual en admin.ts). */
async function warnUser(ctx: CommandContext, target: string, reason: string): Promise<void> {
  if (!ctx.groupId) return;
  const result = applyWarning(ctx.db, ctx.groupId, target, reason, ctx.senderJid);
  logAdminAction(ctx.db, ctx.groupId, 'warn', target, ctx.senderJid, reason);
  let msg = `⚠️ @${short(target)} tiene ahora ${result.total}/${result.maxWarns} advertencias.\nMotivo: ${reason}`;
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
    description: 'Registrarte en el grupo (nombre y fecha de entrada, para rankings y registro).',
    usage: '/registrar',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const ok = registerMember(ctx.db, ctx.groupId, ctx.senderJid, ctx.senderName);
      if (!ok) {
        const m = getMember(ctx.db, ctx.groupId, ctx.senderJid);
        await ctx.reply(
          `Ya estás registrado, wey. Te registraste el ${m ? new Date(m.joined_at).toLocaleDateString('es-MX') : 'otro día'}. Hay ${countMembers(ctx.db, ctx.groupId)} registrados en este grupo.`,
        );
        return;
      }
      await ctx.reply(
        `✅ ¡Listo, ${ctx.senderName}! Quedaste registrado en este grupo (${new Date().toLocaleDateString('es-MX')}). Ya cuentas para los rankings y el registro. Somos ${countMembers(ctx.db, ctx.groupId)} registrados.`,
      );
    },
  },
  {
    name: 'wallpaper',
    description: 'Generar un fondo de chat con el nombre del grupo, o usar una imagen respondida como fondo.',
    usage: '/wallpaper [texto] | /wallpaper (respondiendo a una imagen)',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (media && media.kind === 'image') {
        // WhatsApp no tiene API para fijar el fondo del grupo: se devuelve la
        // imagen lista para ponerla de fondo a mano. Se dice tal cual.
        await ctx.sock.sendMessage(
          ctx.chatId,
          {
            image: media.buffer,
            caption:
              '🖼️ Aquí va tu fondo, wey. WhatsApp no deja que un bot ponga el fondo del grupo por API, así que guárdala y ponla a mano: abre la imagen → ⋮ → "Establecer como fondo".',
          },
          { quoted: ctx.msg },
        );
        return;
      }
      let groupName = 'EL JEFE';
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
        `<text x="540" y="820" font-family="Arial, sans-serif" font-size="52" font-weight="700" fill="#F9A825" text-anchor="middle">EL JEFE 🇲🇽</text>` +
        `<text x="540" y="1800" font-family="Arial, sans-serif" font-size="36" fill="#FFFFFF" opacity="0.7" text-anchor="middle">Fondo del grupo • guárdalo y ponlo a mano</text>` +
        `</svg>`;
      try {
        const img = await sharp(Buffer.from(svg)).png().toBuffer();
        await ctx.sock.sendMessage(
          ctx.chatId,
          {
            image: img,
            caption:
              `🖼️ *Fondo de ${groupName}*\n\nWhatsApp no deja que un bot ponga el fondo del grupo por API, así que te lo generé: guárdalo y ponlo a mano (imagen → ⋮ → "Establecer como fondo"). Si respondes a una foto con /wallpaper, uso esa foto como fondo.`,
          },
          { quoted: ctx.msg },
        );
      } catch {
        await ctx.reply('No pude generar el fondo ahorita, wey. Inténtalo de nuevo.');
      }
    },
  },
  {
    name: 'afk',
    description: 'Avisar que estás ausente. Si te mencionan, el bot dice que estás AFK con tu motivo.',
    usage: '/afk [motivo]',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const reason = sanitize(ctx.text, 200) || 'sin motivo';
      setAfk(ctx.db, ctx.groupId, ctx.senderJid, reason);
      await ctx.reply(`🌙 Órale, @${short(ctx.senderJid)} quedó AFK: ${reason}\nSi alguien te menciona, les aviso que andas fuera. Cuando vuelvas a escribir, te quito el AFK solo.`);
    },
  },
  {
    name: 'esbot',
    description: 'Comprobar si una cuenta parece bot o persona (heurística honesta, no detección perfecta).',
    usage: '/esbot [@usuario]',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      const signals: string[] = [];
      let botScore = 0;
      if (target === ctx.botJid) {
        await ctx.reply('🤖 Esa cuenta soy yo, EL JEFE. Sí, soy un bot, wey. Y a mucha honra.');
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
      signals.push(member ? `está registrado en el grupo desde ${new Date(member.joined_at).toLocaleDateString('es-MX')}` : 'no está registrado con /registrar');
      const verdict =
        botScore >= 3
          ? '🤖 *Parece un bot* (o al menos un bot de confianza del grupo).'
          : botScore >= 1
            ? '😐 *No se puede asegurar.* Tiene alguna señal rara, pero también podría ser una persona.'
            : '🧑 *Parece una persona.* Nada en lo que veo huele a bot.';
      await ctx.reply(
        `${verdict}\n\n@${short(target)}:\n• ${signals.join('\n• ')}\n\n_Esto es una heurística, wey: WhatsApp no deja ver si una cuenta es bot de verdad. No tomes esto como prueba para expulsar a nadie._`,
      );
    },
  },

  /* ================= ORGANIZACIÓN ================= */
  {
    name: 'notificar',
    description: 'Notificar a todos los miembros con un mensaje destacado (sin lista visible).',
    usage: '/notificar <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('¿Qué notifico, wey? Uso: /notificar Mañana hay junta a las 8');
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
    description: 'Mencionar a todos los miembros con lista visible.',
    usage: '/todos <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('¿Qué les digo a todos, wey? Uso: /todos Órale, todos a la junta');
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
    description: 'Cambiar el nombre del grupo (el bot también debe ser admin).',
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
        await ctx.reply('¿Cómo se va a llamar el grupo, wey? Uso: /setnombre Los Compas MX');
        return;
      }
      try {
        await ctx.sock.groupUpdateSubject(ctx.groupId, name);
        logAdminAction(ctx.db, ctx.groupId, 'setnombre', null, ctx.senderJid, name);
        await ctx.reply(`✅ El grupo ahora se llama *${name}*.`);
      } catch {
        await ctx.reply('No pude cambiar el nombre. Revisa que yo sea admin del grupo.');
      }
    },
  },
  {
    name: 'setreglas',
    description: 'Publicar las reglas del grupo (las lee /reglas). Igual que /setrules, sin duplicar lógica.',
    usage: '/setreglas <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rules = sanitize(ctx.text, 2000);
      if (!rules) {
        await ctx.reply('Escribe las reglas, wey. Uso: /setreglas 1. Respeto ante todo. 2. Nada de spam...');
        return;
      }
      setGroupRules(ctx.db, ctx.groupId, rules);
      logAdminAction(ctx.db, ctx.groupId, 'setreglas', null, ctx.senderJid);
      await ctx.reply('Reglas del grupo guardadas ✅ Los integrantes pueden verlas con /reglas.');
    },
  },
  {
    name: 'aviso',
    description: 'Publicar un aviso destacado y guardarlo (se confirma lectura con /recibido).',
    usage: '/aviso <texto>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const text = sanitize(ctx.text, 1000);
      if (!text) {
        await ctx.reply('¿Qué aviso, wey? Uso: /aviso Mañana no hay junta');
        return;
      }
      const id = createAnnouncement(ctx.db, ctx.groupId, text, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'aviso', null, ctx.senderJid, text.slice(0, 100));
      await ctx.reply(`⚠️ *AVISO #${id}*\n\n${text}\n\n_Confirmen lectura con /recibido._`);
    },
  },
  {
    name: 'evento',
    description: 'Crear un evento del grupo (mensaje + recordatorio 15 min antes). Sin args lista los próximos.',
    usage: '/evento <título> | <fecha ISO> | <descripción>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      if (!ctx.text.trim()) {
        const upcoming = listUpcomingEvents(ctx.db, ctx.groupId);
        if (upcoming.length === 0) {
          await ctx.reply('No hay eventos próximos. Crea uno: /evento Junta | 2026-12-24T20:00 | Nos vemos en el grupo');
          return;
        }
        const lines = upcoming.map((e) => {
          const when = new Date(e.starts_at).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
          return `• *${e.title}* — ${when}${e.description ? `\n  ${e.description}` : ''}`;
        });
        await ctx.reply(`📅 *Próximos eventos:*\n\n${lines.join('\n\n')}`);
        return;
      }
      const parts = ctx.text.split('|').map((p) => p.trim());
      if (parts.length < 2) {
        await ctx.reply('Te faltó algo, wey. Uso: /evento Junta | 2026-12-24T20:00 | Nos vemos en el grupo\nLa fecha va en formato ISO (AAAA-MM-DDTHH:MM).');
        return;
      }
      const [title, dateRaw, description = ''] = parts;
      const startsAt = Date.parse(dateRaw.replace(' ', 'T'));
      if (!Number.isFinite(startsAt)) {
        await ctx.reply('Esa fecha no me cuadra, wey. Usa formato ISO: 2026-12-24T20:00 (año-mes-día T hora:minutos).');
        return;
      }
      if (startsAt <= Date.now()) {
        await ctx.reply('Ese evento ya pasó, wey. Pon una fecha en el futuro.');
        return;
      }
      createGroupEvent(ctx.db, ctx.groupId, sanitize(title, 120), startsAt, sanitize(description, 500), ctx.senderJid);
      const when = new Date(startsAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      // Nota honesta: Baileys 7.3.0 no expone la API de eventos de WhatsApp,
      // así que el evento vive como mensaje + recordatorio del bot (15 min antes).
      await ctx.reply(
        `📅 *Evento creado: ${title}*\n\n🗓️ ${when} (hora de México)\n${description ? `📝 ${description}\n` : ''}\nLes recuerdo 15 minutos antes.\n_(WhatsApp no deja crear eventos nativos desde un bot con esta librería, así que el evento es un aviso del bot con recordatorio, no un evento de la app.)_`,
      );
    },
  },
  {
    name: 'setdesc',
    description: 'Cambiar la descripción del grupo (el bot también debe ser admin).',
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
        await ctx.reply('¿Qué descripción le pongo, wey? Uso: /setdesc Grupo de compas, puro cotorreo');
        return;
      }
      try {
        await ctx.sock.groupUpdateDescription(ctx.groupId, desc);
        logAdminAction(ctx.db, ctx.groupId, 'setdesc', null, ctx.senderJid, desc.slice(0, 100));
        await ctx.reply('✅ Descripción del grupo actualizada.');
      } catch {
        await ctx.reply('No pude cambiar la descripción. Revisa que yo sea admin del grupo.');
      }
    },
  },
  {
    name: 'setfoto',
    description: 'Cambiar la foto del grupo respondiendo a una imagen (el bot debe ser admin).',
    usage: '/setfoto (respondiendo a una imagen)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'image') {
        await ctx.reply('Responde a una imagen con /setfoto, wey.');
        return;
      }
      try {
        await ctx.sock.updateProfilePicture(ctx.groupId, media.buffer);
        logAdminAction(ctx.db, ctx.groupId, 'setfoto', null, ctx.senderJid);
        await ctx.reply('✅ Foto del grupo actualizada.');
      } catch {
        await ctx.reply('No pude cambiar la foto. Revisa que yo sea admin y que la imagen no pese demasiado.');
      }
    },
  },

  /* ================= MODERACIÓN ================= */
  {
    name: 'expulsar',
    description: 'Expulsar a alguien del grupo (con confirmación en dos pasos). /ban hace lo mismo.',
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
        await ctx.reply('¿A quién saco, wey? Uso: /expulsar @usuario');
        return;
      }
      const key = `expulsar:${ctx.groupId}:${ctx.senderJid}:${target}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o no la pediste, wey. Vuelve a escribir /expulsar @usuario y luego confirma.');
          return;
        }
        await kickUser(ctx, target);
        return;
      }
      if (hasPendingConfirmation(ctx.db, key)) {
        await ctx.reply(`Ya te lo pregunté, wey: ¿de verdad saco a @${short(target)}? Escribe /expulsar @${short(target)} confirmar para hacerlo. (La confirmación vence en 2 minutos.)`);
        return;
      }
      requestConfirmation(ctx.db, key, 'expulsar', target, ctx.senderJid, ctx.groupId);
      await ctx.reply(`⚠️ ¿Seguro que saco a @${short(target)} del grupo? Esto no se deshace solo.\nEscribe /expulsar @${short(target)} confirmar para hacerlo (tienes 2 minutos).`);
    },
  },
  {
    name: 'cerrar',
    description: 'Cerrar el grupo: solo los admins pueden escribir.',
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
        await ctx.reply('🔒 Grupo cerrado, wey. Solo los admins pueden escribir ahora. Para abrirlo: /abrir grupo');
      } catch {
        await ctx.reply('No pude cerrar el grupo. Revisa que yo sea admin.');
      }
    },
  },
  {
    name: 'abrir',
    description: 'Abrir el grupo: todos pueden escribir.',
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
        await ctx.reply('🔓 Grupo abierto, wey. Ya todos pueden escribir.');
      } catch {
        await ctx.reply('No pude abrir el grupo. Revisa que yo sea admin.');
      }
    },
  },
  {
    name: 'aprobar',
    description: 'Aceptar solicitudes de ingreso al grupo, poco a poco.',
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
        await ctx.reply('No pude ver las solicitudes. Revisa que yo sea admin del grupo.');
        return;
      }
      const jids = pending.map((p) => p.jid).filter((j): j is string => Boolean(j));
      if (jids.length === 0) {
        await ctx.reply('No hay solicitudes pendientes, wey. Nadie está esperando entrar.');
        return;
      }
      const n = ctx.args[0] ? Number.parseInt(ctx.args[0], 10) : 0;
      if (!ctx.args[0] || !Number.isInteger(n) || n <= 0) {
        await ctx.reply(`Hay ${jids.length} solicitudes pendientes. ¿Cuántas apruebo? Uso: /aprobar 2`);
        return;
      }
      const toApprove = jids.slice(0, n);
      try {
        await ctx.sock.groupRequestParticipantsUpdate(ctx.groupId, toApprove, 'approve');
        logAdminAction(ctx.db, ctx.groupId, 'aprobar', null, ctx.senderJid, `${toApprove.length} solicitudes`);
        await ctx.reply(`✅ Aprobé a ${toApprove.length} de ${jids.length} solicitudes. Quedan ${jids.length - toApprove.length} pendientes.`);
      } catch {
        await ctx.reply('No pude aprobarlas. Revisa que yo sea admin del grupo.');
      }
    },
  },
  {
    name: 'advertir',
    description: 'Advertir a alguien (igual que /warn, sin duplicar lógica).',
    usage: '/advertir @usuario <motivo>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién advierto? Uso: /advertir @usuario se pasó de lanza');
        return;
      }
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 200) || 'sin motivo';
      await warnUser(ctx, target, reason);
    },
  },
  {
    name: 'horario',
    description: 'Horario del grupo: se cierra y se abre solo todos los días a la hora fijada.',
    usage: '/horario <cierre HH:MM> <apertura HH:MM> | /horario off | /horario',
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
          await ctx.reply('Este grupo no tiene horario. Ponlo así: /horario 23:00 08:00 (cierra a las 23:00, abre a las 08:00, hora de México). Para quitarlo: /horario off');
          return;
        }
        await ctx.reply(
          `🕐 *Horario del grupo*\n\n🔒 Cierra: ${sched.close_at}\n🔓 Abre: ${sched.open_at}\nEstado ahora: ${sched.last_state === 'cerrado' ? 'cerrado 🔒' : 'abierto 🔓'}\n(Hora de México. El bot revisa cada minuto y cambia solo el grupo.)\nPara quitarlo: /horario off`,
        );
        return;
      }
      if (ctx.args[0].toLowerCase() === 'off') {
        const ok = clearGroupSchedule(ctx.db, ctx.groupId);
        await ctx.reply(ok ? 'Horario quitado. El grupo ya no se cierra solo.' : 'Este grupo no tenía horario, wey.');
        return;
      }
      const closeAt = parseHHMM(ctx.args[0]);
      const openAt = parseHHMM(ctx.args[1] ?? '');
      if (!closeAt || !openAt) {
        await ctx.reply('Hora inválida, wey. Uso: /horario 23:00 08:00 (formato HH:MM, 24 h).');
        return;
      }
      if (closeAt === openAt) {
        await ctx.reply('Nel, la hora de cierre y de apertura no pueden ser la misma.');
        return;
      }
      setGroupSchedule(ctx.db, ctx.groupId, closeAt, openAt);
      logAdminAction(ctx.db, ctx.groupId, 'horario', null, ctx.senderJid, `${closeAt}→${openAt}`);
      await ctx.reply(
        `🕐 Horario guardado: el grupo se cierra a las ${closeAt} y se abre a las ${openAt} todos los días (hora de México). El bot revisa cada minuto; si el bot está apagado a esa hora, el cambio se hace cuando vuelva.`,
      );
    },
  },
  {
    name: 'radar',
    description: 'Estado del radar: entradas/salidas, advertencias, antiraid y reportes abiertos.',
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
          `🚨 Entradas recientes registradas: ${recent.length}\n` +
          `⚠️ Advertencias activas: ${warns}\n` +
          `📝 Reportes abiertos: ${open}\n` +
          `🛡️ Antiraid: ${settings.antiraid ? 'activado ✅' : 'desactivado ❌'} | Antispam: ${settings.antispam ? 'sí' : 'no'} | Antilink: ${settings.antilink ? 'sí' : 'no'}\n` +
          `🕐 Horario: ${sched ? `cierra ${sched.close_at}, abre ${sched.open_at}` : 'sin horario'}\n` +
          `🤖 Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'activado ✅' : 'desactivado ❌'}`,
      );
    },
  },
  {
    name: 'reportes',
    description: 'Ver los reportes abiertos del grupo (se hacen con /reportar).',
    usage: '/reportes',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const rows = listReports(ctx.db, ctx.groupId, 'abierto');
      if (rows.length === 0) {
        await ctx.reply('No hay reportes abiertos, wey. Todo tranquilo... por ahora. Se reporta con /reportar @usuario <motivo> o respondiendo al mensaje.');
        return;
      }
      const lines = rows.map((r) => {
        const when = new Date(r.created_at).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `• *${r.code}* — ${when}\n  De: @${short(r.reporter_jid)}${r.target_jid ? ` contra @${short(r.target_jid)}` : ''}\n  Motivo: ${r.reason}`;
      });
      await ctx.reply(`📝 *Reportes abiertos (${rows.length}):*\n\n${lines.join('\n\n')}\n\nPara cerrar uno: /resolver <código>`);
    },
  },
  {
    name: 'gestion',
    description: 'Panel avanzado del grupo: resumen de ajustes y atajos.',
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
        `⚙️ *GESTIÓN DE ${meta.subject}*\n\n` +
          `👥 ${meta.participants.length} miembros (${admins} admins) | ${countMembers(ctx.db, ctx.groupId)} registrados\n` +
          `✅ Bot activado: ${settings.enabled ? 'sí' : 'no'} | Bienvenida: ${settings.welcome ? 'sí' : 'no'} | Despedida: ${settings.goodbye ? 'sí' : 'no'}\n` +
          `🛡️ Antispam: ${settings.antispam ? 'sí' : 'no'} | Antilink: ${settings.antilink ? 'sí' : 'no'} | Antiraid: ${settings.antiraid ? 'sí' : 'no'} | Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'sí' : 'no'}\n` +
          `🤖 IA: ${settings.aiChat ? 'sí' : 'no'} | XP: ${settings.xpEnabled ? 'sí' : 'no'} | Interacciones: ${settings.interactions ? 'sí' : 'no'}\n` +
          `📝 Reglas: ${settings.rules ? 'puestas' : 'sin reglas'} | Filtro: ${filters.length} palabra(s) prohibida(s)\n` +
          `🕐 Horario: ${sched ? `${sched.close_at}→${sched.open_at}` : 'sin horario'} | Reportes abiertos: ${countOpenReports(ctx.db, ctx.groupId)}\n\n` +
          `Atajos: /configurar · /radar · /analiticas · /advertencias · /reportes · /filtro · /horario · /antibots`,
      );
    },
  },
  {
    name: 'resolver',
    description: 'Cerrar un reporte abierto por su código.',
    usage: '/resolver <código>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const code = ctx.args[0]?.trim().toUpperCase();
      if (!code) {
        await ctx.reply('¿Cuál resuelvo, wey? Uso: /resolver RPT-AB12 (mira los códigos con /reportes).');
        return;
      }
      const ok = resolveReport(ctx.db, ctx.groupId, code, ctx.senderJid);
      if (ok) {
        logAdminAction(ctx.db, ctx.groupId, 'resolver', null, ctx.senderJid, code);
        await ctx.reply(`✅ Reporte ${code} cerrado. Buen trabajo, compa.`);
      } else {
        await ctx.reply(`Nel, no hay un reporte abierto con el código ${code}. Revisa /reportes.`);
      }
    },
  },
  {
    name: 'antibots',
    description: 'Marcar un bot de confianza (lista de bots permitidos del grupo).',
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
          await ctx.reply('No hay bots de confianza en este grupo. Agrégalos con /antibots @bot.');
          return;
        }
        await ctx.reply(`🤖 *Bots de confianza:*\n\n${list.map((j) => `• @${short(j)}`).join('\n')}\n\nPara quitar uno: /antibots quitar @bot`);
        return;
      }
      if (sub === 'quitar') {
        const target = ctx.mentionedJids[0];
        if (!target) {
          await ctx.reply('¿A qué bot quito de la lista? Uso: /antibots quitar @bot');
          return;
        }
        const ok = disallowBot(ctx.db, ctx.groupId, target);
        await ctx.reply(ok ? `✅ @${short(target)} ya no es bot de confianza.` : 'Ese número no estaba en la lista, wey.');
        return;
      }
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A qué bot marco de confianza? Uso: /antibots @bot (o /antibots lista para verlos).');
        return;
      }
      if (target === ctx.botJid) {
        await ctx.reply('Jajaja, yo ya soy de confianza, wey. Soy EL JEFE.');
        return;
      }
      allowBot(ctx.db, ctx.groupId, target, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'antibots', target, ctx.senderJid, 'permitir');
      await ctx.reply(`✅ @${short(target)} quedó marcado como bot de confianza. /esbot ya lo reconoce como bot permitido.`);
    },
  },
  {
    name: 'reportar',
    description: 'Reportar un mensaje o usuario a los admins del grupo.',
    usage: '/reportar @usuario <motivo> | /reportar <motivo> (respondiendo al mensaje)',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0] ?? (ctx.quoted?.key.participant ?? null);
      const reason = sanitize(ctx.text.replace(/@\d+/g, '').trim(), 300);
      if (!reason) {
        await ctx.reply('¿Qué reportas, wey? Uso: /reportar @usuario está spameando, o responde al mensaje con /reportar <motivo>.');
        return;
      }
      const messageId = ctx.quoted?.key.id ?? null;
      const code = createReport(ctx.db, ctx.groupId, ctx.senderJid, target, reason, messageId);
      await ctx.reply(
        `📝 Reporte *${code}* enviado a los admins. Gracias por avisar, compa.\nLos admins lo ven con /reportes y lo cierran con /resolver ${code}.`,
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
        `⚙️ *Configuración de este grupo*\n\n` +
          `✅ Activado: ${s.enabled ? 'sí' : 'no'} — /activar | /desactivar\n` +
          `👋 Bienvenida: ${s.welcome ? 'sí' : 'no'} — /bienvenida <texto|off>\n` +
          `👋 Despedida: ${s.goodbye ? 'sí' : 'no'} — /despedida <texto|off>\n` +
          `🛡️ Antispam: ${s.antispam ? 'sí' : 'no'} — /antispam on|off\n` +
          `🔗 Antilink: ${s.antilink ? 'sí' : 'no'} — /antilink on|off\n` +
          `🚨 Antiraid: ${s.antiraid ? 'sí' : 'no'} — /antiraid on|off\n` +
          `🤖 Antiporno: ${getGroupFlag(ctx.db, ctx.groupId, 'antiporno') ? 'sí' : 'no'} — /activar antiporno on|off\n` +
          `💬 IA conversacional: ${s.aiChat ? 'sí' : 'no'} — (se activa en el panel)\n` +
          `⭐ XP: ${s.xpEnabled ? 'sí' : 'no'} | 💞 Interacciones: ${s.interactions ? 'sí' : 'no'} — /activar interacciones on|off\n` +
          `⚠️ Máx. advertencias: ${s.maxWarns} (acción: ${s.warnAction})\n` +
          `📝 Reglas: ${s.rules ? 'puestas (/reglas)' : 'sin reglas — /setreglas <texto>'}\n` +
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
    description: 'Corregir un falso positivo del antiporno: marca el mensaje/imagen como OK (solo admins).',
    usage: '/noporn (respondiendo al mensaje)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const messageId = ctx.quoted?.key.id;
      if (!messageId) {
        await ctx.reply('Responde al mensaje con /noporn, wey. Así lo marco como falso positivo y ya no lo vuelvo a marcar.');
        return;
      }
      markMessageOk(ctx.db, ctx.groupId, messageId, ctx.senderJid);
      logAdminAction(ctx.db, ctx.groupId, 'noporn', null, ctx.senderJid, messageId);
      await ctx.reply('✅ Listo, ese mensaje quedó marcado como OK. El antiporno ya no lo va a marcar como sospechoso.');
    },
  },
  {
    name: 'borrar',
    description: 'Borrar un mensaje para todos, respondiendo a él.',
    usage: '/borrar (respondiendo al mensaje)',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    requiresBotAdmin: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx, true))) return;
      if (!ctx.groupId) return;
      if (!ctx.quoted) {
        await ctx.reply('Responde al mensaje que quieres borrar con /borrar, wey.');
        return;
      }
      try {
        await ctx.sock.sendMessage(ctx.chatId, { delete: ctx.quoted.key });
        logAdminAction(ctx.db, ctx.groupId, 'borrar', ctx.quoted.key.participant ?? null, ctx.senderJid);
      } catch {
        await ctx.reply('No pude borrarlo. A veces WhatsApp no deja borrar mensajes viejos o que no son míos.');
      }
    },
  },
  {
    name: 'promover',
    description: 'Dar admin a un integrante del grupo.',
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
        await ctx.reply('¿A quién promuevo, wey? Uso: /promover @usuario');
        return;
      }
      try {
        await ctx.sock.groupParticipantsUpdate(ctx.groupId, [target], 'promote');
        logAdminAction(ctx.db, ctx.groupId, 'promover', target, ctx.senderJid);
        await ctx.reply(`👑 @${short(target)} ahora es admin del grupo. Que no se le suba, eh.`);
      } catch {
        await ctx.reply('No pude promoverlo. Revisa que yo sea admin del grupo.');
      }
    },
  },
  {
    name: 'inactivos',
    description: 'Ver quién no escribe en el grupo desde hace X días.',
    usage: '/inactivos <días>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const days = Number.parseInt(ctx.args[0] ?? '', 10);
      if (!Number.isInteger(days) || days <= 0 || days > 365) {
        await ctx.reply('¿Cuántos días, wey? Uso: /inactivos 7 (muestra quién no escribe desde hace 7 días o más).');
        return;
      }
      const since = Date.now() - days * 24 * 60 * 60_000;
      const rows = inactiveSince(ctx.db, ctx.groupId, since);
      if (rows.length === 0) {
        await ctx.reply(`Nadie lleva ${days} días sin escribir (de los que tengo registrados). El grupo está vivo, wey.`);
        return;
      }
      const lines = rows.slice(0, 20).map((r) => {
        const last = new Date(r.last_seen).toLocaleDateString('es-MX');
        return `• @${short(r.user_jid)} — último mensaje: ${last} (${r.messages} mensajes en total)`;
      });
      await ctx.reply(
        `😴 *Inactivos (${days}+ días sin escribir, ${rows.length}):*\n\n${lines.join('\n')}${rows.length > 20 ? `\n...y ${rows.length - 20} más.` : ''}\n\n_(Solo cuento desde que el bot está en el grupo y con el registro activado.)_`,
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
        : 'Todavía no hay datos (el registro empieza cuando el bot está activo).';
      await ctx.reply(
        `📊 *Analíticas del grupo*\n\n` +
          `👥 Miembros ahora: ${meta.participants.length} | Registrados: ${countMembers(ctx.db, ctx.groupId)}\n` +
          `📈 Crecimiento 7 días: +${d7.joins} entradas, −${d7.leaves} salidas\n` +
          `📈 Crecimiento 30 días: +${d30.joins} entradas, −${d30.leaves} salidas\n` +
          `💬 Mensajes registrados: ${stats.total} (de ${stats.users} personas)\n\n` +
          `🏆 *Los que más escriben:*\n${topLines}`,
      );
    },
  },
  {
    name: 'advertencias',
    description: 'Lista de advertencias del grupo, por usuario.',
    usage: '/advertencias [@usuario]',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const target = ctx.mentionedJids[0];
      if (target) {
        const rows = listWarnings(ctx.db, ctx.groupId, target);
        if (rows.length === 0) {
          await ctx.reply(`@${short(target)} no tiene advertencias. Se porta bien... por ahora.`);
          return;
        }
        const lines = rows.map((w, i) => `${i + 1}. ${w.reason ?? 'sin motivo'} (${new Date(w.created_at).toLocaleDateString('es-MX')})`);
        await ctx.reply(`⚠️ Advertencias de @${short(target)}: ${rows.length}\n\n${lines.join('\n')}`);
        return;
      }
      const all = listAllWarnings(ctx.db, ctx.groupId);
      if (all.length === 0) {
        await ctx.reply('Nadie tiene advertencias en este grupo. Qué grupo tan tranquilo, wey.');
        return;
      }
      const lines = all.map((w) => `• @${short(w.user_jid)} — ${w.count} advertencia(s). Última: ${w.last_reason ?? 'sin motivo'}`);
      await ctx.reply(`⚠️ *Advertencias del grupo:*\n\n${lines.join('\n')}\n\nPara ver una por una: /warnings @usuario. Para quitar: /unwarn @usuario.`);
    },
  },
  {
    name: 'filtro',
    description: 'Prohibir una palabra (el bot borra mensajes con ella). Sin argumento lista las prohibidas.',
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
          await ctx.reply('No hay palabras prohibidas. Agrégalas con /filtro añadir <palabra>. El bot borra los mensajes que la tengan (menos los de admins).');
          return;
        }
        await ctx.reply(`🚫 *Palabras prohibidas (${list.length}):*\n\n${list.map((w) => `• ${w}`).join('\n')}\n\nPara quitar una: /filtro quitar <palabra>`);
        return;
      }
      if (sub === 'quitar') {
        const word = ctx.args.slice(1).join(' ').trim();
        if (!word) {
          await ctx.reply('¿Cuál quito, wey? Uso: /filtro quitar <palabra>');
          return;
        }
        const ok = removeFilter(ctx.db, ctx.groupId, word);
        await ctx.reply(ok ? `✅ "${word.toLowerCase()}" ya no está prohibida.` : 'Esa palabra no estaba en la lista, wey.');
        return;
      }
      const word = (sub === 'añadir' ? ctx.args.slice(1).join(' ') : ctx.args.join(' ')).trim();
      if (!word || word.length > 40) {
        await ctx.reply('Te faltó la palabra, wey. Uso: /filtro añadir <palabra> (máx. 40 caracteres).');
        return;
      }
      const ok = addFilter(ctx.db, ctx.groupId, word, ctx.senderJid);
      if (!ok) {
        await ctx.reply(`"${word.toLowerCase()}" ya estaba prohibida, wey.`);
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
        await ctx.reply('Todavía no tengo datos de actividad, wey. Hablen algo y vuelvo a contar.');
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
    description: 'Apagar el bot en este proceso (solo el dueño; con confirmación). El watchdog puede volver a encenderlo.',
    usage: '/apagar | /apagar confirmar',
    category: 'admin',
    handler: async (ctx) => {
      if (!(await requireOwner(ctx))) return;
      const key = `apagar:${ctx.senderJid}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o no la pediste. Escribe /apagar y luego confirma, wey.');
          return;
        }
        await ctx.reply('😴 EL JEFE se apaga... Si el watchdog está activo, me vuelve a encender solo en un minuto. Para apagarme de verdad, desactiva el watchdog.');
        setTimeout(() => process.exit(0), 1500);
        return;
      }
      if (hasPendingConfirmation(ctx.db, key)) {
        await ctx.reply('Ya te lo pregunté, wey: escribe /apagar confirmar para apagarme (tienes 2 minutos).');
        return;
      }
      requestConfirmation(ctx.db, key, 'apagar', null, ctx.senderJid, ctx.groupId);
      await ctx.reply('⚠️ ¿Seguro que me apagas? El watchdog (si está activo) me vuelve a encender en ~1 minuto. Escribe /apagar confirmar para hacerlo.');
    },
  },
  {
    name: 'encender',
    description: 'Estado del bot: si estás leyendo esto, el bot está encendido.',
    usage: '/encender',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '✅ EL JEFE está encendido, wey — si no, no te estaría contestando.\n\nEl /encender solo tiene sentido después de un /apagar: si el watchdog está activo, el bot se enciende solo en ~1 minuto. Si no se enciende, hay que arrancar el proceso a mano en el servidor.',
      );
    },
  },
  {
    name: 'mibot',
    description: 'Cómo vincular otro número como tu propio bot (informativo).',
    usage: '/mibot',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '🤖 *¿Quieres tu propio bot como EL JEFE?*\n\n' +
          'EL JEFE no usa la plataforma FMA, así que no puedo crearte un subbot desde aquí. Pero puedes tener el tuyo:\n\n' +
          '1. Consigue un número secundario de WhatsApp (otro chip o eSIM).\n' +
          '2. Clona el proyecto de EL JEFE en tu servidor o computadora.\n' +
          '3. Arráncalo y vincula tu número escaneando el QR o con el código de 8 dígitos.\n' +
          '4. Agrega el bot a tu grupo y usa /activar.\n\n' +
          'Cada número es un bot aparte, con su propia sesión. Si quieres, el dueño te pasa el código del proyecto.',
      );
    },
  },
  {
    name: 'botpublico',
    description: 'Poner este grupo como público en el listado local de EL JEFE.',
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
            ? '🌍 Este grupo SÍ está listado como público en EL JEFE. Para quitarlo: /botpublico off'
            : '🌍 Este grupo NO está listado como público. Para ponerlo: /botpublico on\n(EL JEFE no usa la plaza pública del FMA: el listado es local, y se ve con /subbots.)',
        );
        return;
      }
      if (arg === 'on' || arg === 'si' || arg === 'sí') {
        setGroupFlag(ctx.db, ctx.groupId, 'public', true);
        await ctx.reply('🌍 Listo, este grupo quedó como público en el listado local de EL JEFE. Se ve con /subbots.');
      } else if (arg === 'off' || arg === 'no') {
        setGroupFlag(ctx.db, ctx.groupId, 'public', false);
        await ctx.reply('🌍 Listo, este grupo ya no aparece como público.');
      } else {
        await ctx.reply('Uso: /botpublico on|off');
      }
    },
  },
  {
    name: 'migrupo',
    description: 'Poner el enlace de este grupo en la portada (listado local).',
    usage: '/migrupo <enlace>',
    category: 'admin',
    groupOnly: true,
    adminOnly: true,
    handler: async (ctx) => {
      if (!(await requireGroupAdmin(ctx))) return;
      if (!ctx.groupId) return;
      const link = ctx.args[0]?.trim();
      if (!link || !link.includes('chat.whatsapp.com/')) {
        await ctx.reply('Pásame el enlace de invitación del grupo, wey. Uso: /migrupo https://chat.whatsapp.com/XXXX\n(Lo sacas en WhatsApp: info del grupo → "Invitar al grupo mediante enlace".)');
        return;
      }
      setGroupText(ctx.db, ctx.groupId, 'publicLink', link);
      setGroupFlag(ctx.db, ctx.groupId, 'public', true);
      await ctx.reply('📌 Listo, el enlace quedó guardado y el grupo aparece en la portada local. Se ve con /subbots.');
    },
  },
  {
    name: 'subbots',
    description: 'Grupos donde está EL JEFE, con enlace cuando el admin lo publicó.',
    usage: '/subbots',
    category: 'general',
    handler: async (ctx) => {
      let groups: Record<string, { subject?: string }> = {};
      try {
        groups = await ctx.sock.groupFetchAllParticipating();
      } catch {
        await ctx.reply('No pude listar los grupos ahorita, wey. Inténtalo luego.');
        return;
      }
      const entries = Object.entries(groups);
      if (entries.length === 0) {
        await ctx.reply('EL JEFE no está en ningún grupo todavía, wey. Agrégame a uno y usa /activar.');
        return;
      }
      const lines = entries.slice(0, 20).map(([id, g]) => {
        const link = getGroupText(ctx.db, id, 'publicLink');
        const pub = getGroupFlag(ctx.db, id, 'public');
        return `• ${g.subject ?? id}${pub && link ? `\n  🔗 ${link}` : ''}`;
      });
      await ctx.reply(
        `🤖 *Grupos con EL JEFE (${entries.length}):*\n\n${lines.join('\n')}${entries.length > 20 ? `\n...y ${entries.length - 20} más.` : ''}\n\n_(Los enlaces solo aparecen si el admin del grupo los publicó con /migrupo.)_`,
      );
    },
  },
  {
    name: 'premium',
    description: 'Tu plan de EL JEFE y lo que incluye.',
    usage: '/premium',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(
        '👑 *Tu plan: EL JEFE GRATIS — sin límites* 👑\n\n' +
          '• Comandos ilimitados, sin tope diario\n' +
          '• Stickers, stickers con sonido y audio30 sin límite\n' +
          '• Juegos, cartas anime, economía, casino y La Torre\n' +
          '• IA con Gemini (según la clave configurada)\n' +
          '• Moderación completa: antiraid, antilink, antispam, antiporno, filtros\n' +
          '• Robos y policía con créditos ficticios\n\n' +
          'No hay plan de pago ni versión premium: EL JEFE es gratis y sin límites para todos. (El FMA sí cobra premium; aquí no.)',
      );
    },
  },
  {
    name: 'recibido',
    description: 'Confirmar que leíste el último aviso del grupo.',
    usage: '/recibido',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const ann = latestAnnouncement(ctx.db, ctx.groupId);
      if (!ann) {
        await ctx.reply('No hay ningún aviso que confirmar, wey. Los avisos se publican con /aviso.');
        return;
      }
      const first = markAnnouncementRead(ctx.db, ann.id, ctx.senderJid);
      const count = announcementReadCount(ctx.db, ann.id);
      await ctx.reply(
        first
          ? `✅ Recibido, @${short(ctx.senderJid)}. Quedó marcado que leíste el aviso #${ann.id}. Ya van ${count} que lo confirmaron.`
          : `Ya habías confirmado el aviso #${ann.id}, wey. Van ${count} confirmados.`,
      );
    },
  },
  {
    name: 'idioma',
    description: 'Idioma del bot en este grupo (español completo; inglés parcial).',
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
          `Idioma actual: ${current === 'es' ? 'español' : 'inglés (parcial)'}. Uso: /idioma es|en\n\nEL JEFE habla español de México. En inglés solo se traducen los mensajes principales de los comandos del Lote 6; el resto sigue en español. No finjo una traducción completa que no existe.`,
        );
        return;
      }
      setGroupLang(ctx.db, ctx.groupId, lang);
      await ctx.reply(
        lang === 'en'
          ? '🌐 Language set to English (partial). Main messages of the Lote 6 commands will now be in English; the rest stays in Mexican Spanish. EL JEFE is Spanish-first.'
          : '🌐 Idioma en español, wey. Todo vuelve a salir en español mexicano.',
      );
    },
  },
  {
    name: 'borrarbot',
    description: 'Cerrar la sesión del bot y salir de la plaza (solo el dueño; confirmación en dos pasos). PELIGRO: borra las credenciales.',
    usage: '/borrarbot | /borrarbot confirmar',
    category: 'admin',
    handler: async (ctx) => {
      if (!(await requireOwner(ctx))) return;
      const key = `borrarbot:${ctx.senderJid}`;
      if (ctx.args.some((a) => a.toLowerCase() === 'confirmar')) {
        const conf = consumeConfirmation(ctx.db, key);
        if (!conf) {
          await ctx.reply('Esa confirmación ya venció o no la pediste. Escribe /borrarbot y luego confirma, wey.');
          return;
        }
        await ctx.reply(
          '💀 Está bien... cierro sesión y borro mis credenciales. Para volver a usarme, el dueño tendrá que vincular el número de nuevo con el QR o el código. Nos vemos, wey.',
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
        await ctx.reply('Ya te lo pregunté, wey: escribe /borrarbot confirmar para cerrar la sesión y borrar las credenciales (tienes 2 minutos).');
        return;
      }
      requestConfirmation(ctx.db, key, 'borrarbot', null, ctx.senderJid, ctx.groupId);
      await ctx.reply(
        '⚠️💀 *¿SEGURO?* Esto cierra la sesión de WhatsApp del bot y *borra sus credenciales* (la carpeta auth/). Después de esto hay que vincular el número de nuevo con QR o código, y el bot deja de funcionar en TODOS los grupos.\n\nEscribe /borrarbot confirmar para hacerlo (tienes 2 minutos). Si no estás seguro, no lo hagas.',
      );
    },
  },
  {
    name: 'reportarfallo',
    description: 'Avisar a los creadores de un error interno del bot.',
    usage: '/reportarfallo <qué pasó>',
    category: 'general',
    handler: async (ctx) => {
      const context = sanitize(ctx.text, 500) || 'sin descripción';
      const id = logErrorReport(ctx.db, ctx.senderJid, ctx.groupId, context);
      const { recordError } = await import('../utils/logger');
      recordError(`Reporte de fallo #${id} de @${short(ctx.senderJid)}: ${context}`);
      await ctx.reply(
        `🐛 Listo, wey. Tu reporte quedó guardado como *fallo #${id}* y los creadores lo van a revisar.\n"${context}"\nSi el bot se cayó, el watchdog lo vuelve a levantar solo.`,
      );
    },
  },
  {
    name: 'antiporno',
    description: 'Moderar una imagen con visión de IA (Gemini). Sin clave, avisa que no está configurado. Nunca inventa.',
    usage: '/antiporno (respondiendo a una imagen)',
    category: 'admin',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'image') {
        await ctx.reply(
          'Responde a una imagen con /antiporno, wey.\n\nSi quieres que revise las imágenes solo: /activar antiporno on (solo admins). Para corregir un falso positivo: /noporn.',
        );
        return;
      }
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(
          '🔞 El antiporno no está configurado, wey: falta la GEMINI_API_KEY en el .env. Sin la clave no puedo revisar imágenes y no voy a inventar una detección. Consigue una gratis en https://aistudio.google.com/app/apikey y reinicia el bot.',
        );
        return;
      }
      const verdict = await ctx.ai.checkExplicit(media.buffer, media.mime);
      if (verdict === 'unknown') {
        await ctx.reply('No pude decidir si esa imagen es porno o no, wey. La IA no me dio una respuesta clara. Que un admin la revise a ojo.');
        return;
      }
      if (verdict === 'explicit') {
        if (ctx.isBotAdmin && ctx.quoted) {
          try {
            await ctx.sock.sendMessage(ctx.chatId, { delete: ctx.quoted.key });
          } catch { /* no se pudo borrar */ }
        }
        logAdminAction(ctx.db, ctx.groupId, 'antiporno', ctx.quoted?.key.participant ?? ctx.senderJid, ctx.senderJid, 'explícito');
        await ctx.reply('🔞 Nel, esa imagen sí es contenido explícito, wey. La borré (si pude) y quedó registrada. Nada de porno en el grupo.');
        return;
      }
      await ctx.reply('✅ Esa imagen está bien, wey. No es porno: la IA la revisó y no encontró nada explícito.');
    },
  },
);

/* ================= ROBOS Y POLICÍA ================= */

lote6Commands.push(
  {
    name: 'riesgo',
    description: 'Entrar o salir de los robos y la policía (solo los que activan /riesgo on participan).',
    usage: '/riesgo on|off',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const arg = ctx.args[0]?.toLowerCase();
      if (arg !== 'on' && arg !== 'off') {
        const on = isRiesgo(ctx.db, ctx.groupId, ctx.senderJid);
        await ctx.reply(
          `🚔 Riesgo: ${on ? 'activado ✅ (ya estás en los robos y la policía)' : 'desactivado ❌ (no participas)'}\nUso: /riesgo on|off\nCon el riesgo prendido puedes patrullar (/patrullar), cobrar botines (/botin) e investigar casos (/investigar). Créditos ficticios, wey.`,
        );
        return;
      }
      setRiesgo(ctx.db, ctx.groupId, ctx.senderJid, arg === 'on');
      await ctx.reply(
        arg === 'on'
          ? '🚔 ¡Órale! Entraste a los robos y la policía. Ahora puedes patrullar con /patrullar y cazar ladrones. Cuídate, que aquí se roba en serio (con créditos ficticios, eso sí).'
          : '🚔 Saliste de los robos y la policía. Ya nadie te puede agarrar en una patrulla.',
      );
    },
  },
  {
    name: 'patrullar',
    description: 'Patrullar 20 minutos: si agarras a un ladrón, ganas recompensa y se abre un caso.',
    usage: '/patrullar',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!isRiesgo(ctx.db, ctx.groupId, ctx.senderJid)) {
        await ctx.reply('Nel, wey. Primero prende el riesgo con /riesgo on. Solo los que están en los robos pueden patrullar.');
        return;
      }
      const res = startPatrol(ctx.db, ctx.groupId, ctx.senderJid);
      if (!res.ok) {
        await ctx.reply(res.reason);
        return;
      }
      await ctx.reply(
        `🚓 *¡A patrullar, compa!* Tu ronda dura 20 minutos (termina a las ${new Date(res.endsAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}).\nSi agarras a un ladrón, se abre un caso (código POL-XXXX) y podrás cobrar el botín con /botin después de investigarlo. Revisa el resultado con /policia.`,
      );
    },
  },
  {
    name: 'policia',
    description: 'Patrullas y vigilancia: tu patrulla activa, las del grupo y casos abiertos.',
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
      lines.push(mine ? `🚓 Tu patrulla: activa hasta las ${new Date(mine.ends_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : '🚓 Tu patrulla: no estás patrullando (/patrullar)');
      lines.push(`👮 Patrullas activas en el grupo: ${active.length}`);
      if (active.length > 0) lines.push(active.map((p) => `• @${short(p.user_jid)} hasta las ${new Date(p.ends_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`).join('\n'));
      lines.push(`📂 Casos abiertos: ${openCases.length}`);
      if (openCases.length > 0) lines.push(openCases.map((c) => `• ${c.code} — ${c.title} (${c.loot} créditos)`).join('\n'));
      lines.push(`🛡️ Tu blindaje: ${shieldUntil ? `activo hasta las ${new Date(shieldUntil).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : shield ? `armadura/escudo activo hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : 'sin protección — /blindaje te cubre 12 h'}`);
      lines.push('');
      lines.push('Comandos: /riesgo on|off · /patrullar · /botin · /casos · /investigar <código> · /blindaje · /defensa');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'botin',
    description: 'Cobrar el botín recuperado de tus casos resueltos.',
    usage: '/botin',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!isRiesgo(ctx.db, ctx.groupId, ctx.senderJid)) {
        await ctx.reply('Nel, wey. Primero prende el riesgo con /riesgo on.');
        return;
      }
      const { total, count } = claimLoot(ctx.db, ctx.groupId, ctx.senderJid);
      if (count === 0) {
        await ctx.reply('No tienes botín para cobrar, wey. Patrulla con /patrullar, atrapa a un ladrón, investiga el caso con /investigar <código> y luego cobra aquí.');
        return;
      }
      const balance = addCredits(ctx.db, ctx.senderJid, total);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'ganancia', total, 'Botín recuperado (policía)');
      await ctx.reply(`💰 *¡Botín cobrado, compa!* Recuperaste *${total} créditos* de ${count} caso(s) resuelto(s).\n\n💰 Tu saldo: ${balance} créditos.`);
    },
  },
  {
    name: 'casos',
    description: 'Ver las investigaciones abiertas del grupo.',
    usage: '/casos',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const rows = listCases(ctx.db, ctx.groupId, 'abierto');
      if (rows.length === 0) {
        await ctx.reply('No hay investigaciones abiertas, wey. Todo tranquilo... o nadie ha patrullado todavía. (/patrullar)');
        return;
      }
      const lines = rows.map((c) => {
        const when = new Date(c.created_at).toLocaleDateString('es-MX');
        return `• *${c.code}* — ${c.title}\n  De: @${short(c.owner_jid)} · Botín: ${c.loot} créditos · ${when}`;
      });
      await ctx.reply(`📂 *Investigaciones abiertas (${rows.length}):*\n\n${lines.join('\n\n')}\n\nInvestiga una con /investigar <código>.`);
    },
  },
  {
    name: 'blindaje',
    description: 'Protegerte 12 h contra robos (150 créditos, o usa tu armadura/escudo si tienes).',
    usage: '/blindaje',
    category: 'policia',
    handler: async (ctx) => {
      const now = Date.now();
      const existing = getBlindajeUntil(ctx.db, ctx.senderJid, now);
      if (existing) {
        await ctx.reply(`🛡️ Ya traes blindaje, wey. Te protege hasta las ${new Date(existing).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}.`);
        return;
      }
      const shield = hasActiveShield(ctx.db, ctx.senderJid, now);
      if (shield) {
        await ctx.reply(`🛡️ Ya traes ${shield.itemId === 'armadura' ? 'armadura' : 'escudo'} puesto, wey. Te protege hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}. El /blindaje es para cuando no traes nada.`);
        return;
      }
      // Si tiene armadura o escudo en el inventario, lo usa (integra con la tienda del Lote 1).
      if (getInventoryQty(ctx.db, ctx.senderJid, 'armadura') > 0) {
        const until = activateShield(ctx.db, ctx.senderJid, 'armadura', BLINDAJE_HOURS, now);
        await ctx.reply(`🛡️ Blindaje activado con tu armadura, wey. Nadie te puede robar por 12 h (hasta las ${new Date(until).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}).`);
        return;
      }
      if (getInventoryQty(ctx.db, ctx.senderJid, 'escudo') > 0) {
        const until = activateShield(ctx.db, ctx.senderJid, 'escudo', 4, now);
        await ctx.reply(`🛡️ Blindaje activado con tu escudo, wey. Nadie te puede robar por 4 h (hasta las ${new Date(until).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}).`);
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (balance < BLINDAJE_COST) {
        await ctx.reply(`Nel, wey. El blindaje cuesta ${BLINDAJE_COST} créditos y solo tienes ${balance}. Gana algo con /trabajar o cómprate una armadura en /tienda.`);
        return;
      }
      addCredits(ctx.db, ctx.senderJid, -BLINDAJE_COST);
      const until = now + BLINDAJE_HOURS * 60 * 60_000;
      setBlindaje(ctx.db, ctx.senderJid, until);
      logTransaction(ctx.db, ctx.senderJid, ctx.groupId, 'gasto', -BLINDAJE_COST, 'Blindaje 12 h');
      await ctx.reply(`🛡️ *Blindaje activado, compa.* Nadie te puede robar por 12 h (hasta las ${new Date(until).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}).\nTe costó ${BLINDAJE_COST} créditos. Saldo: ${balance - BLINDAJE_COST}.`);
    },
  },
  {
    name: 'defensa',
    description: 'Ver tu blindaje e inmunidad contra robos.',
    usage: '/defensa',
    category: 'policia',
    handler: async (ctx) => {
      const now = Date.now();
      const blindaje = getBlindajeUntil(ctx.db, ctx.senderJid, now);
      const shield = hasActiveShield(ctx.db, ctx.senderJid, now);
      const lines = ['🛡️ *Tu defensa*', ''];
      if (blindaje) {
        lines.push(`• Blindaje: activo hasta las ${new Date(blindaje).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} (${Math.max(1, Math.ceil((blindaje - now) / 3_600_000))} h restantes)`);
      } else {
        lines.push('• Blindaje: no tienes. Actívalo con /blindaje (12 h, 150 créditos o con tu armadura).');
      }
      if (shield) {
        lines.push(`• ${shield.itemId === 'armadura' ? 'Armadura' : 'Escudo'}: activo hasta las ${new Date(shield.expiresAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`);
      } else {
        lines.push('• Armadura/escudo de la tienda: no tienes activo.');
      }
      lines.push('');
      lines.push(blindaje || shield ? 'Nadie te puede robar mientras dure la protección. 😎' : 'Ahorita cualquiera te puede robar con /robar. Cuídate, wey.');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'investigar',
    description: 'Investigar un caso abierto por su código.',
    usage: '/investigar <código>',
    category: 'policia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const code = ctx.args[0]?.trim().toUpperCase();
      if (!code) {
        await ctx.reply('¿Qué caso investigo, wey? Uso: /investigar POL-AB12 (mira los códigos con /casos).');
        return;
      }
      const c = getCase(ctx.db, ctx.groupId, code);
      if (!c) {
        await ctx.reply('Ese código no existe, wey. Revisa /casos.');
        return;
      }
      const res = investigateCase(ctx.db, ctx.groupId, code);
      if (!res.ok) {
        await ctx.reply(res.reason ?? 'No pude investigar ese caso.');
        return;
      }
      if (!res.resolved) {
        await ctx.reply(`🔍 Investigaste el caso *${code}* pero no encontraste nada todavía, wey. Las pistas se enfriaron... inténtalo de nuevo en un rato.`);
        return;
      }
      await ctx.reply(
        `🔍 *¡Caso ${code} resuelto, detective!* Encontraste las pruebas: el ladrón quedó fichado y el botín (${c.loot} créditos) está listo.\nCobra con /botin.`,
      );
    },
  },
);

/* ================= CHAT CON EL BOT ================= */

lote6Commands.push({
  name: 'bot',
  description: 'Platicar con EL JEFE (IA con la personalidad del JEFE). Igual que /ia.',
  usage: '/bot <mensaje>',
  category: 'ia',
  handler: async (ctx) => {
    const prompt = sanitize(ctx.text, 1000);
    if (!prompt) {
      await ctx.reply('Órale, wey, ¿qué quieres? Escríbeme algo: /bot ¿qué opinas de los tacos?');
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
