import type Database from 'better-sqlite3';
import type { WASocket } from '@whiskeysockets/baileys';
import {
  listGroupSchedules,
  setScheduleState,
  shouldBeClosed,
  dueEventReminders,
  markEventReminded,
  duePatrols,
  resolvePatrol,
} from '../database/lote6';
import { getLogger } from '../utils/logger';

const log = getLogger();

/** Hora atual "HH:MM" em Brasília (os horários do /horario usam hora de Brasília). */
function hhmmInBrasilia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
}

/**
 * Revisión periódica del Lote 6 (cada minuto, desde src/index.ts):
 * - /horario: cierra/abre cada grupo con horario cuando llega su hora.
 * - /evento: recordatorio 15 min antes de que empiece.
 * - /patrullar: resuelve las patrullas vencidas (¿agarró al ladrón?).
 *
 * Todo va en try/catch por grupo: un grupo que falle no tumba los demás.
 */
export async function checkLote6Schedules(db: Database.Database, sock: WASocket): Promise<void> {
  const now = Date.now();
  const hhmm = hhmmInBrasilia();

  for (const sched of listGroupSchedules(db)) {
    try {
      const wantClosed = shouldBeClosed(sched.close_at, sched.open_at, hhmm);
      const wantState = wantClosed ? 'cerrado' : 'abierto';
      if (wantState === sched.last_state) continue;
      await sock.groupSettingUpdate(sched.group_id, wantClosed ? 'announcement' : 'not_announcement');
      setScheduleState(db, sched.group_id, wantState);
      await sock.sendMessage(
        sched.group_id,
        {
          text: wantClosed
            ? `🔒 Ya son las ${sched.close_at}. El grupo se cierra solo hasta las ${sched.open_at} (horario de /horario). Solo los admins pueden escribir ahora.`
            : `🔓 Ya son las ${sched.open_at}. El grupo se abre solo (horario de /horario). ¡Vamos a hablar!`,
        },
      );
    } catch (err) {
      log.warn({ err, groupId: sched.group_id }, 'Lote 6: no pude aplicar el horario del grupo');
    }
  }

  for (const ev of dueEventReminders(db, now)) {
    try {
      const when = new Date(ev.starts_at).toLocaleTimeString('es-ES', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
      });
      await sock.sendMessage(ev.group_id, {
        text: `⏰ *¡Recordatorio!* El evento *${ev.title}* empieza a las ${when} (hora de Brasilia).${ev.description ? `\n${ev.description}` : ''}`,
      });
      markEventReminded(db, ev.id);
    } catch (err) {
      log.warn({ err, eventId: ev.id }, 'Lote 6: no pude mandar el recordatorio del evento');
    }
  }

  for (const patrol of duePatrols(db, now)) {
    try {
      const outcome = resolvePatrol(db, patrol.id, now);
      if (!outcome) continue;
      const who = patrol.user_jid.split('@')[0];
      if (outcome.caught) {
        await sock.sendMessage(patrol.group_id, {
          text: `🚓 *¡La patrulla de @${who} atrapó a un ladrón!* 🥷\n\nAbrió el caso *${outcome.caseCode}* con un botín de ${outcome.loot} créditos. Investiga con /investigar ${outcome.caseCode} y luego cobra con /botin.`,
          mentions: [patrol.user_jid],
        });
      } else {
        await sock.sendMessage(patrol.group_id, {
          text: `🚓 La patrulla de @${who} terminó sin novedad. Ni un ladrón apareció esta vez. Puedes patrullar de nuevo en una hora.`,
          mentions: [patrol.user_jid],
        });
      }
    } catch (err) {
      log.warn({ err, patrolId: patrol.id }, 'Lote 6: no pude resolver la patrulla vencida');
    }
  }
}
