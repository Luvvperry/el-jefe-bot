import type Database from 'better-sqlite3';
import type { WASocket } from '@whiskeysockets/baileys';
import { getGroupSettings, ensureGroup, recordGroupJoin, recentJoins, pruneGroupJoins } from '../database';
import { logMembership } from '../database/lote6';
import { getLogger } from '../utils/logger';
import { sendGifMessage } from '../media/gifs';
import { renderWelcome, fetchAvatar, sendImage } from '../media/visual';

const log = getLogger();

/** Ventana de raid: 10 minutos. Umbral: 4 entradas (7 en grupos de 50+). */
const RAID_WINDOW_MS = 10 * 60 * 1000;
const RAID_THRESHOLD_SMALL = 4;
const RAID_THRESHOLD_BIG = 7;
const RAID_BIG_GROUP_SIZE = 50;

function fill(template: string, name: string, group: string): string {
  return template.replaceAll('{nombre}', name).replaceAll('{grupo}', group);
}

function normalizeJid(raw: string | undefined): string {
  if (!raw) return '';
  const [user] = raw.split(':');
  return user.includes('@') ? user : `${user}@s.whatsapp.net`;
}

/**
 * Bienvenida / despedida automática cuando alguien entra o sale del grupo.
 * action: 'add' | 'remove' | 'leave' | 'promote' | 'demote'
 */
export async function handleGroupParticipants(
  sock: WASocket,
  db: Database.Database,
  groupId: string,
  participants: string[],
  action: string,
): Promise<void> {
  try {
    if (action !== 'add' && action !== 'remove' && action !== 'leave') return;
    const settings = getGroupSettings(db, groupId);
    if (!settings.enabled) return;

    let metaName = groupId;
    let memberCount = 0;
    let adminJids = new Set<string>();
    try {
      const meta = await sock.groupMetadata(groupId);
      metaName = meta.subject;
      memberCount = meta.participants.length;
      adminJids = new Set(
        meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin').map((p) => normalizeJid(p.id)),
      );
      ensureGroup(db, groupId, meta.subject);
    } catch {
      /* seguir con el id */
    }

    // ---- Antiraid: oleada de entradas en pocos minutos ----
    if (action === 'add' && settings.antiraid) {
      const now = Date.now();
      for (const jid of participants) recordGroupJoin(db, groupId, jid, now);
      pruneGroupJoins(db, groupId, now - RAID_WINDOW_MS);
      const recent = recentJoins(db, groupId, now - RAID_WINDOW_MS);
      const threshold = memberCount >= RAID_BIG_GROUP_SIZE ? RAID_THRESHOLD_BIG : RAID_THRESHOLD_SMALL;
      if (recent.length >= threshold) {
        const botJid = normalizeJid(sock.user?.id);
        const toKick = [...new Set(recent)].filter((jid) => !adminJids.has(normalizeJid(jid)) && normalizeJid(jid) !== botJid);
        if (toKick.length > 0) {
          try {
            await sock.groupParticipantsUpdate(groupId, toKick, 'remove');
            await sock.sendMessage(groupId, {
              text: `🚨 Uy, posible raid! Entraron ${recent.length} personas en menos de 10 minutos. Saqué los recién llegados para proteger el grupo. Los admins pueden agregar de nuevo si es de confianza.`,
            });
            log.warn({ groupId, kicked: toKick.length }, 'Antiraid: oleada de entradas, recién llegados expulsados');
          } catch (err) {
            log.warn({ err }, 'Antiraid: no pude expulsar a los recién llegados (¿soy admin?)');
          }
        }
        return; // no darles la bienvenida a los de la oleada
      }
    }

    for (const jid of participants) {
      const name = `@${jid.split('@')[0]}`;
      // Registro de entradas/salidas (Lote 6: /radar, /analiticas).
      if (action === 'add') logMembership(db, groupId, jid, 'join');
      else logMembership(db, groupId, jid, 'leave');
      if (action === 'add' && settings.welcome) {
        const text = fill(settings.welcomeText, name, metaName);
        // Banner con el nombre del miembro (foto de perfil si se puede ver).
        let sentBanner = false;
        try {
          const avatar = await fetchAvatar(sock, jid);
          const img = await renderWelcome({
            name: jid.split('@')[0],
            groupName: metaName,
            memberCount,
            kind: 'welcome',
            avatar,
          });
          sentBanner = await sendImage(sock, groupId, img, text, [jid]);
        } catch {
          sentBanner = false;
        }
        if (!sentBanner) {
          await sock.sendMessage(groupId, { text, mentions: [jid] });
        }
        // 1 GIF de bienvenida por entrada (si hay GIF; si no, solo el texto).
        await sendGifMessage(sock, groupId, 'welcome');
      } else if ((action === 'remove' || action === 'leave') && settings.goodbye) {
        const text = fill(settings.goodbyeText, name, metaName);
        let sentBanner = false;
        try {
          const avatar = await fetchAvatar(sock, jid);
          const img = await renderWelcome({
            name: jid.split('@')[0],
            groupName: metaName,
            memberCount,
            kind: 'goodbye',
            avatar,
          });
          sentBanner = await sendImage(sock, groupId, img, text, [jid]);
        } catch {
          sentBanner = false;
        }
        if (!sentBanner) {
          await sock.sendMessage(groupId, { text, mentions: [jid] });
        }
        // 1 GIF de despedida por salida (si hay GIF; si no, solo el texto).
        await sendGifMessage(sock, groupId, 'goodbye');
      }
    }
  } catch (err) {
    log.warn({ err }, 'Error en bienvenida/despedida');
  }
}
