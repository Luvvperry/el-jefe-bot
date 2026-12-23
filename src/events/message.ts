import type Database from 'better-sqlite3';
import type { WASocket, WAMessage, GroupMetadata } from '@whiskeysockets/baileys';
import type { BotConfig } from '../config';
import type { AiClient } from '../ai/gemini';
import type { CommandContext } from '../types';
import { parseCommand, getCommand, messageText, quotedMessage, mentionsBot, isReplyToBot, handleHangmanGuess, handleAuctionBid, handleFreeTextGameAnswer, downloadQuotedOrOwnMedia } from '../commands';
import { mediaKindOf } from '../commands/helpers';
import { handleAiTrigger } from '../commands/ia';
import {
  ensureUser,
  ensureGroup,
  isGroupEnabled,
  getGroupSettings,
  logCommand,
  isMessageProcessed,
  markMessageProcessed,
  findAutorespuesta,
  incrementCounter,
} from '../database';
import { isCommandDisabled } from '../database/lote8';
import { getAfk, clearAfk, recordActivity, matchesFilter, getGroupFlag, isMessageOk } from '../database/lote6';
import { grantMessageXp } from '../social/xp';
import { checkFlood, checkRepeatedMessage, containsLink, logModeration } from '../admin/antispam';
import { isMuted } from '../admin/mute';
import { commandRateLimiter } from '../middleware/rateLimit';
import { getLogger, recordError } from '../utils/logger';
import { bump } from '../bot/state';

const log = getLogger();

export interface RouterDeps {
  sock: WASocket;
  db: Database.Database;
  ai: AiClient | null;
  config: BotConfig;
  botJid: string;
}

/** Caché de metadatos de grupo (60 s) para no pedirlos en cada mensaje. */
const metaCache = new Map<string, { meta: GroupMetadata; at: number }>();

export async function getGroupMeta(sock: WASocket, groupId: string): Promise<GroupMetadata | null> {
  const cached = metaCache.get(groupId);
  if (cached && Date.now() - cached.at < 60_000) return cached.meta;
  try {
    const meta = await sock.groupMetadata(groupId);
    metaCache.set(groupId, { meta, at: Date.now() });
    return meta;
  } catch {
    return null;
  }
}

function isParticipantAdmin(meta: GroupMetadata | null, jid: string): boolean {
  if (!meta) return false;
  const p = meta.participants.find((x) => x.id === jid);
  return p?.admin === 'admin' || p?.admin === 'superadmin';
}

export async function handleIncomingMessage(deps: RouterDeps, msg: WAMessage): Promise<void> {
  const { sock, db, ai, config } = deps;
  try {
    // Ignorar mensajes propios, de estado y sin contenido.
    if (msg.key.fromMe) return;
    if (msg.key.remoteJid === 'status@broadcast') return;
    const chatId = msg.key.remoteJid ?? '';
    if (!chatId) return;

    const messageId = msg.key.id ?? '';
    if (messageId) {
      if (isMessageProcessed(db, messageId)) return; // anti-duplicados
      markMessageProcessed(db, messageId);
    }
    bump('messagesProcessed');
    incrementCounter(db, 'messages_processed'); // persistente: sobrevive al reinicio

    const isGroup = chatId.endsWith('@g.us');
    const groupId = isGroup ? chatId : null;
    const senderJid = isGroup ? (msg.key.participant ?? chatId) : chatId;
    const senderName = msg.pushName ?? senderJid.split('@')[0];
    const text = messageText(msg);

    // El otro bot del grupo (FMA) usa el prefijo '.'. EL JEFE solo usa '/':
    // ignorar por completo los mensajes que empiezan con '.' para que los dos
    // bots no disparen juntos (ni comandos, ni IA, ni autorespuestas, ni moderación).
    if (text.trim().startsWith('.')) return;

    ensureUser(db, senderJid, senderName);
    if (groupId) {
      const meta = await getGroupMeta(sock, groupId);
      ensureGroup(db, groupId, meta?.subject);
    }

    const meta = groupId ? await getGroupMeta(sock, groupId) : null;
    const isSenderAdmin = groupId ? isParticipantAdmin(meta, senderJid) : false;
    const isBotAdmin = groupId ? isParticipantAdmin(meta, deps.botJid) : false;

    const ctx: CommandContext = {
      sock,
      db,
      ai,
      config,
      msg,
      chatId,
      groupId,
      isGroup,
      senderJid,
      senderName,
      isSenderAdmin,
      isBotAdmin,
      botJid: deps.botJid,
      args: [],
      text: '',
      mentionedJids: extractMentions(msg),
      quoted: quotedMessage(msg),
      reply: async (t: string) => {
        await sock.sendMessage(chatId, { text: t }, { quoted: msg });
      },
      send: async (t: string) => {
        await sock.sendMessage(chatId, { text: t });
      },
    };

    // ---- Actividad y AFK (Lote 6, solo grupos) ----
    if (groupId) {
      recordActivity(db, groupId, senderJid);
      const afkRow = getAfk(db, groupId, senderJid);
      const isAfkCmd = text.trim().toLowerCase().startsWith('/afk');
      if (afkRow && !isAfkCmd) {
        clearAfk(db, groupId, senderJid);
        await sock.sendMessage(chatId, {
          text: `👋 ¡Órale, @${senderJid.split('@')[0]} volvió! Ya no está AFK${afkRow.reason && afkRow.reason !== 'sin motivo' ? ` (estaba: ${afkRow.reason})` : ''}.`,
          mentions: [senderJid],
        });
      }
      if (ctx.mentionedJids.length > 0) {
        const afkMentioned = ctx.mentionedJids
          .map((jid) => ({ jid, row: getAfk(db, groupId, jid) }))
          .filter((x) => x.row && x.jid !== senderJid);
        if (afkMentioned.length > 0) {
          await sock.sendMessage(chatId, {
            text: afkMentioned.map((x) => `🌙 @${x.jid.split('@')[0]} está AFK: ${x.row?.reason ?? 'sin motivo'}`).join('\n'),
            mentions: afkMentioned.map((x) => x.jid),
          });
        }
      }
    }

    // ---- Moderación (solo grupos activados) ----
    if (groupId) {
      const settings = getGroupSettings(db, groupId);

      // Silenciado: borrar sus mensajes (si el bot es admin).
      if (isMuted(db, groupId, senderJid) && !isSenderAdmin) {
        if (isBotAdmin) {
          try {
            await sock.sendMessage(chatId, { delete: msg.key });
          } catch { /* sin permiso, no pasa nada */ }
        }
        return;
      }

      if (settings.enabled) {
        // Antispam: flood o mensajes repetidos.
        if (settings.antispam && !isSenderAdmin && text) {
          const flood = checkFlood(groupId, senderJid);
          const repeated = checkRepeatedMessage(groupId, senderJid, text);
          if (flood.isSpam || repeated) {
            logModeration(db, groupId, 'antispam', senderJid, flood.reason ?? 'mensajes repetidos');
            if (isBotAdmin) {
              try {
                await sock.sendMessage(chatId, { delete: msg.key });
              } catch { /* no se pudo borrar */ }
            }
            await ctx.reply(`Órale @${senderJid.split('@')[0]}, bájale al spam, wey. Aquí no se vale inundar el grupo.`);
            return;
          }
        }

        // Antilink: borrar enlaces de no-admins.
        if (settings.antilink && !isSenderAdmin && containsLink(text)) {
          logModeration(db, groupId, 'antilink', senderJid, text.slice(0, 100));
          if (isBotAdmin) {
            try {
              await sock.sendMessage(chatId, { delete: msg.key });
            } catch { /* no se pudo borrar */ }
          }
          await ctx.reply(`Nel, @${senderJid.split('@')[0]}. En este grupo no se permiten enlaces, wey.`);
          return;
        }

        // Filtro de palabras (Lote 6): borrar mensajes con palabras prohibidas (no-admins, no comandos).
        if (!isSenderAdmin && text && !text.trim().startsWith('/')) {
          const banned = matchesFilter(db, groupId, text);
          if (banned) {
            logModeration(db, groupId, 'filtro', senderJid, banned);
            if (isBotAdmin) {
              try {
                await sock.sendMessage(chatId, { delete: msg.key });
              } catch { /* no se pudo borrar */ }
            }
            await ctx.reply(`Nel, @${senderJid.split('@')[0]}. La palabra "${banned}" está prohibida en este grupo, wey.`);
            return;
          }
        }

        // XP por participar.
        if (settings.xpEnabled) {
          const gained = grantMessageXp(db, senderJid, senderName);
          if (gained?.leveledUp) {
            await ctx.send(`🎉 ¡Órale, @${senderJid.split('@')[0]}! Subiste al *nivel ${gained.level}*. ¡Sigue así, crack!`);
          }
        }
      }
    }

    // ---- Antiporno automático (Lote 6) ----
    // Solo si un admin lo activó (/activar antiporno on) y hay clave de IA.
    // Sin clave no se revisa nada (y nunca se inventa una detección).
    if (
      groupId &&
      isGroupEnabled(db, groupId) &&
      getGroupFlag(db, groupId, 'antiporno') &&
      ai?.available &&
      !isSenderAdmin &&
      !text.trim().startsWith(config.commandPrefix) &&
      mediaKindOf(msg) === 'image' &&
      messageId &&
      !isMessageOk(db, groupId, messageId)
    ) {
      try {
        const media = await downloadQuotedOrOwnMedia(ctx);
        if (media && media.kind === 'image') {
          const verdict = await ai.checkExplicit(media.buffer, media.mime);
          if (verdict === 'explicit') {
            logModeration(db, groupId, 'antiporno', senderJid, 'imagen explícita (Gemini vision)');
            if (isBotAdmin) {
              try {
                await sock.sendMessage(chatId, { delete: msg.key });
              } catch { /* no se pudo borrar */ }
            }
            await ctx.reply(`🔞 Nel, @${senderJid.split('@')[0]}. Esa imagen es contenido explícito y no va en este grupo, wey. La borré. Si fue un error, un admin puede marcarla con /noporn.`);
            return;
          }
        }
      } catch {
        /* la revisión nunca debe romper el router */
      }
    }

    // ---- Comandos ----
    const parsed = parseCommand(text, config.commandPrefix);
    if (parsed) {
      const def = getCommand(parsed.name);
      if (!def) {
        await ctx.reply(`Nel, ese comando no existe, wey. Escribe ${config.commandPrefix}menu para ver los que sí hay.`);
        return;
      }

      // En grupos no activados, solo /activar funciona.
      if (groupId && !isGroupEnabled(db, groupId) && def.name !== 'activar') {
        return; // silencio: el bot no está activado aquí.
      }

      // Comando apagado en este grupo desde el panel (Lote 8). /activar y
      // /desactivar nunca se pueden apagar (el panel los protege).
      if (groupId && isCommandDisabled(db, groupId, def.name)) {
        await ctx.reply('Nel, wey. Ese comando está desactivado en este grupo por un admin. Se vuelve a prender desde el panel de EL JEFE.');
        return;
      }

      if (def.groupOnly && !isGroup) {
        await ctx.reply('Ese comando solo funciona en grupos, wey.');
        return;
      }
      if (def.adminOnly && isGroup && !isSenderAdmin) {
        await ctx.reply('Nel, compa. Ese comando es solo para administradores del grupo.');
        return;
      }
      if (def.requiresBotAdmin && isGroup && !isBotAdmin) {
        await ctx.reply('No puedo hacer eso porque no soy admin del grupo. Háganme admin primero.');
        return;
      }

      if (!commandRateLimiter.allow(`${senderJid}:${def.name}`)) {
        await ctx.reply('Tranquilo, wey, me estás spameando comandos. Espera un minuto.');
        return;
      }

      ctx.args = parsed.args;
      ctx.text = parsed.text;
      logCommand(db, groupId, senderJid, def.name);
      bump('commandsExecuted');
      incrementCounter(db, 'commands_executed'); // persistente: sobrevive al reinicio
      try {
        await def.handler(ctx);
      } catch (err) {
        const e = err as Error;
        log.error({ err, command: def.name }, 'Error ejecutando comando');
        recordError(`Comando /${def.name}: ${e.message}`);
        await ctx.reply('Alv, algo se me atoró con ese comando. Inténtalo de nuevo.');
      }
      return;
    }

    // ---- IA por mención, respuesta o modo conversacional ----
    if (!text) return;
    const settings = groupId ? getGroupSettings(db, groupId) : null;
    const groupEnabled = groupId ? isGroupEnabled(db, groupId) : true;
    if (!groupEnabled) return;

    // ---- Autorespuestas (solo grupos activados, no comandos) ----
    if (groupId) {
      const resp = findAutorespuesta(db, groupId, text);
      if (resp) {
        await ctx.reply(resp);
        return;
      }
    }

    // ---- Minijuegos rápidos: la respuesta directa en el chat gana ----
    // (trivia, anagrama, completa, mates, adivina el personaje). Solo actúa
    // cuando hay un juego activo y el texto es la respuesta correcta.
    if (groupId && text.trim()) {
      const handledGame = await handleFreeTextGameAnswer(ctx, text.trim());
      if (handledGame) return;
    }

    // ---- Ahorcado: una letra suelta en el chat es una jugada ----
    if (groupId && /^[a-zA-Z]$/.test(text.trim())) {
      const { getHangman } = await import('../database');
      if (getHangman(db, groupId)) {
        const handled = await handleHangmanGuess(ctx, text.trim().toLowerCase());
        if (handled) return;
      }
    }

    // ---- Subasta: un número suelto en el chat es una puja ----
    if (groupId && /^\d+$/.test(text.trim())) {
      const handled = await handleAuctionBid(ctx, text.trim());
      if (handled) return;
    }

    const mentioned = mentionsBot(ctx);
    const replyToBot = isReplyToBot(ctx);
    const chatMode = groupId ? (settings?.aiChat ?? config.aiChatEnabled) : true;

    if (mentioned || replyToBot || chatMode) {
      const prompt = text.replace(new RegExp(`@${deps.botJid.split('@')[0]}`, 'g'), '').trim() || text;
      await handleAiTrigger(ctx, prompt);
    }
  } catch (err) {
    const e = err as Error;
    log.error({ err }, 'Error en el router de mensajes');
    recordError(`Router: ${e.message}`);
  }
}

function extractMentions(msg: WAMessage): string[] {
  const m = msg.message as Record<string, unknown> | undefined;
  const ext = m?.extendedTextMessage as { contextInfo?: { mentionedJid?: string[] } } | undefined;
  const img = m?.imageMessage as { contextInfo?: { mentionedJid?: string[] } } | undefined;
  const vid = m?.videoMessage as { contextInfo?: { mentionedJid?: string[] } } | undefined;
  return ext?.contextInfo?.mentionedJid ?? img?.contextInfo?.mentionedJid ?? vid?.contextInfo?.mentionedJid ?? [];
}
