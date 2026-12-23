import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase, addWarning } from '../src/database';
import { createAiClient } from '../src/ai/gemini';
import {
  setAfk,
  getAfk,
  clearAfk,
  listAfk,
  registerMember,
  getMember,
  countMembers,
  addFilter,
  removeFilter,
  listFilters,
  matchesFilter,
  createReport,
  listReports,
  countOpenReports,
  resolveReport,
  createGroupEvent,
  listUpcomingEvents,
  dueEventReminders,
  markEventReminded,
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
  resolvePatrol,
  listCases,
  getCase,
  investigateCase,
  claimLoot,
  setBlindaje,
  getBlindajeUntil,
  hasBlindaje,
  recordActivity,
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
  isMessageOk,
  listAllWarnings,
  countAllWarnings,
  getGroupFlag,
  setGroupFlag,
  getGroupLang,
  setGroupLang,
  makeCode,
} from '../src/database/lote6';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';

function tmpDb(): { db: ReturnType<typeof openDatabase>; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote6-test-'));
  const db = openDatabase(dir);
  return { db, dir };
}

const GROUP = '120363@lote6';
const A = '521111@lote6';
const B = '521222@lote6';
const NOW = 1798060000000;

const LOTE6_COMMANDS = [
  'registrar', 'wallpaper', 'afk', 'esbot',
  'notificar', 'todos', 'setnombre', 'setreglas', 'aviso', 'evento', 'setdesc', 'setfoto',
  'expulsar', 'cerrar', 'abrir', 'aprobar', 'advertir', 'horario', 'radar', 'reportes', 'gestion', 'resolver', 'antibots',
  'reportar',
  'configurar', 'noporn', 'borrar', 'promover', 'inactivos', 'analiticas', 'advertencias', 'filtro', 'actividad',
  'apagar', 'encender', 'mibot', 'botpublico', 'migrupo', 'subbots', 'premium', 'recibido', 'idioma', 'borrarbot',
  'reportarfallo', 'antiporno',
  'riesgo', 'patrullar', 'policia', 'botin', 'casos', 'blindaje', 'defensa', 'investigar',
  'bot',
];

/* ---------------- registro de comandos ---------------- */

test('lote6: los 54 comandos nuevos están registrados, sin alias con punto (262 → 316, total actualizado por el Lote 7: 323)', () => {
  registerAllCommands();
  assert.equal(commandCount(), 323, `Se esperaban 323 comandos, hay ${commandCount()}`);
  assert.equal(LOTE6_COMMANDS.length, 54, `La lista debe tener 54 comandos, tiene ${LOTE6_COMMANDS.length}`);
  for (const name of LOTE6_COMMANDS) {
    const cmd = getCommand(name);
    assert.ok(cmd, `Falta el comando /${name}`);
    assert.ok(!cmd.aliases?.some((a) => a.startsWith('.')), `/${name} no debe tener alias con punto`);
    assert.equal(cmd.usage.startsWith('/'), true, `/${name} debe usar prefijo /`);
  }
  // Unificación sin duplicar ni romper lo viejo: /ban, /warn y /setrules siguen,
  // y /expulsar, /advertir y /setreglas son comandos propios que comparten la lógica.
  for (const name of ['ban', 'warn', 'setrules', 'reglas', 'ia']) {
    assert.ok(getCommand(name), `No se debe romper /${name}`);
  }
  assert.notEqual(getCommand('expulsar'), getCommand('ban'), '/expulsar no debe ser el mismo def que /ban');
  assert.notEqual(getCommand('advertir'), getCommand('warn'), '/advertir no debe ser el mismo def que /warn');
  assert.equal(getCommand('bot')?.category, 'ia', '/bot debe ser de IA, como /ia');
  assert.equal(getCommand('policia')?.category, 'policia', '/policia debe ser categoría policia');
  assert.ok(getCommand('activar')?.usage.includes('antiporno'), '/activar debe documentar el subcomando antiporno');
  // /oferta, /compraroferta y /cancelaroferta son del Lote 2 y no se tocan.
  for (const name of ['oferta', 'compraroferta', 'cancelaroferta']) {
    assert.ok(getCommand(name), `/${name} (Lote 2) debe seguir existiendo`);
  }
});

/* ---------------- AFK ---------------- */

test('lote6: AFK se guarda, se lee, se lista y se quita', () => {
  const { db } = tmpDb();
  assert.equal(getAfk(db, GROUP, A), null);
  setAfk(db, GROUP, A, 'en el jale', NOW);
  const row = getAfk(db, GROUP, A);
  assert.equal(row?.reason, 'en el jale');
  assert.equal(row?.since, NOW);
  setAfk(db, GROUP, B, '', NOW);
  assert.equal(listAfk(db, GROUP).length, 2);
  assert.equal(clearAfk(db, GROUP, A), true);
  assert.equal(getAfk(db, GROUP, A), null);
  assert.equal(clearAfk(db, GROUP, A), false);
});

/* ---------------- registro de miembros ---------------- */

test('lote6: /registrar registra una sola vez', () => {
  const { db } = tmpDb();
  assert.equal(registerMember(db, GROUP, A, 'Chris', NOW), true);
  assert.equal(registerMember(db, GROUP, A, 'Chris', NOW), false);
  assert.equal(getMember(db, GROUP, A)?.name, 'Chris');
  assert.equal(countMembers(db, GROUP), 1);
});

/* ---------------- filtro de palabras ---------------- */

test('lote6: filtro añade, detecta sin mayúsculas y quita', () => {
  const { db } = tmpDb();
  assert.equal(matchesFilter(db, GROUP, 'hola wey'), null);
  assert.equal(addFilter(db, GROUP, 'Spam', A), true);
  assert.equal(addFilter(db, GROUP, 'spam', A), false, 'duplicado (sin mayúsculas) no se añade dos veces');
  assert.equal(listFilters(db, GROUP).join(','), 'spam');
  assert.equal(matchesFilter(db, GROUP, 'esto es SPAM total'), 'spam');
  assert.equal(matchesFilter(db, GROUP, 'nada raro aquí'), null);
  assert.equal(removeFilter(db, GROUP, 'spam'), true);
  assert.equal(removeFilter(db, GROUP, 'spam'), false);
  assert.equal(matchesFilter(db, GROUP, 'spam'), null);
});

/* ---------------- advertencias del grupo ---------------- */

test('lote6: /advertencias lista las advertencias agrupadas por usuario', () => {
  const { db } = tmpDb();
  assert.equal(countAllWarnings(db, GROUP), 0);
  assert.deepEqual(listAllWarnings(db, GROUP), []);
  addWarning(db, GROUP, A, 'spam', B);
  addWarning(db, GROUP, A, 'links', B);
  addWarning(db, GROUP, B, 'grosero', A);
  assert.equal(countAllWarnings(db, GROUP), 3);
  const all = listAllWarnings(db, GROUP);
  assert.equal(all.length, 2);
  assert.equal(all[0].user_jid, A, 'el que más tiene va primero');
  assert.equal(all[0].count, 2);
  assert.equal(all[0].last_reason, 'links');
});

/* ---------------- reportes ---------------- */

test('lote6: reportes se crean, se listan abiertos y se resuelven una sola vez', () => {
  const { db } = tmpDb();
  const code = createReport(db, GROUP, A, B, 'está spameando', 'msg-1', NOW);
  assert.match(code, /^RPT-[A-Z0-9]{4}$/);
  assert.equal(countOpenReports(db, GROUP), 1);
  assert.equal(listReports(db, GROUP, 'abierto').length, 1);
  assert.equal(listReports(db, GROUP, 'abierto')[0].reason, 'está spameando');
  assert.equal(resolveReport(db, GROUP, code.toLowerCase(), A), true, 'el código no distingue mayúsculas');
  assert.equal(resolveReport(db, GROUP, code, A), false, 'ya resuelto no se resuelve dos veces');
  assert.equal(countOpenReports(db, GROUP), 0);
  assert.equal(resolveReport(db, GROUP, 'RPT-ZZZZ', A), false);
});

/* ---------------- eventos ---------------- */

test('lote6: eventos próximos y recordatorio 15 min antes', () => {
  const { db } = tmpDb();
  const id = createGroupEvent(db, GROUP, 'Junta', NOW + 10 * 60_000, 'nos vemos', A, NOW);
  createGroupEvent(db, GROUP, 'Viejo', NOW - 60_000, '', A, NOW);
  assert.equal(listUpcomingEvents(db, GROUP, NOW).length, 1);
  assert.equal(listUpcomingEvents(db, GROUP, NOW)[0].title, 'Junta');
  const due = dueEventReminders(db, NOW);
  assert.equal(due.length, 1, 'el evento de dentro de 10 min debe recordar');
  assert.equal(due[0].id, id);
  markEventReminded(db, id);
  assert.equal(dueEventReminders(db, NOW).length, 0, 'ya recordado no se repite');
});

/* ---------------- horario ---------------- */

test('lote6: horario valida HH:MM y calcula cierre cruzando medianoche', () => {
  assert.equal(parseHHMM('23:00'), '23:00');
  assert.equal(parseHHMM('8:00'), '08:00');
  assert.equal(parseHHMM('24:00'), null);
  assert.equal(parseHHMM('23:60'), null);
  assert.equal(parseHHMM('mañana'), null);
  // Cierra 23:00, abre 08:00 (cruza medianoche).
  assert.equal(shouldBeClosed('23:00', '08:00', '23:30'), true);
  assert.equal(shouldBeClosed('23:00', '08:00', '02:00'), true);
  assert.equal(shouldBeClosed('23:00', '08:00', '07:59'), true);
  assert.equal(shouldBeClosed('23:00', '08:00', '08:00'), false);
  assert.equal(shouldBeClosed('23:00', '08:00', '12:00'), false);
  assert.equal(shouldBeClosed('23:00', '08:00', '22:59'), false);
  // Horario diurno sin cruzar medianoche.
  assert.equal(shouldBeClosed('09:00', '17:00', '12:00'), true);
  assert.equal(shouldBeClosed('09:00', '17:00', '08:00'), false);

  const { db } = tmpDb();
  assert.equal(getGroupSchedule(db, GROUP), null);
  setGroupSchedule(db, GROUP, '23:00', '08:00', NOW);
  assert.equal(getGroupSchedule(db, GROUP)?.close_at, '23:00');
  assert.equal(clearGroupSchedule(db, GROUP), true);
  assert.equal(getGroupSchedule(db, GROUP), null);
});

/* ---------------- bots permitidos ---------------- */

test('lote6: antibots marca, lista y quita bots de confianza', () => {
  const { db } = tmpDb();
  assert.equal(isBotAllowed(db, GROUP, B), false);
  allowBot(db, GROUP, B, A, NOW);
  assert.equal(isBotAllowed(db, GROUP, B), true);
  assert.deepEqual(listAllowedBots(db, GROUP), [B]);
  assert.equal(disallowBot(db, GROUP, B), true);
  assert.equal(isBotAllowed(db, GROUP, B), false);
});

/* ---------------- robos y policía ---------------- */

test('lote6: riesgo on/off y patrulla con caso y botín (roles inyectados, sin azar)', () => {
  const { db } = tmpDb();
  assert.equal(isRiesgo(db, GROUP, A), false);
  setRiesgo(db, GROUP, A, true, NOW);
  assert.equal(isRiesgo(db, GROUP, A), true);
  setRiesgo(db, GROUP, A, false, NOW);
  assert.equal(isRiesgo(db, GROUP, A), false);
  setRiesgo(db, GROUP, A, true, NOW);

  const start = startPatrol(db, GROUP, A, NOW);
  assert.equal(start.ok, true);
  assert.equal(getActivePatrol(db, GROUP, A, NOW)?.ends_at, NOW + 20 * 60_000);
  assert.equal(startPatrol(db, GROUP, A, NOW).ok, false, 'no se puede patrullar dos veces a la vez');

  // Sin atrapar a nadie: no hay caso ni botín.
  const patrol = getActivePatrol(db, GROUP, A, NOW);
  assert.ok(patrol);
  const miss = resolvePatrol(db, patrol.id, NOW + 20 * 60_000, { caught: false });
  assert.deepEqual(miss, { caught: false, loot: 0, caseCode: null });
  assert.equal(listCases(db, GROUP).length, 0);
  assert.deepEqual(claimLoot(db, GROUP, A), { total: 0, count: 0 });

  // Atrapando a un ladrón: se abre el caso POL-XXXX con botín.
  const start2 = startPatrol(db, GROUP, A, NOW + 61 * 60_000);
  assert.equal(start2.ok, true, 'después del descanso de 1 h se puede patrullar de nuevo');
  const patrol2 = getActivePatrol(db, GROUP, A, NOW + 61 * 60_000);
  assert.ok(patrol2);
  const hit = resolvePatrol(db, patrol2.id, NOW + 81 * 60_000, { caught: true, loot: 120 });
  assert.equal(hit?.caught, true);
  assert.equal(hit?.loot, 120);
  assert.match(hit?.caseCode ?? '', /^POL-[A-Z0-9]{4}$/);
  const cases = listCases(db, GROUP, 'abierto');
  assert.equal(cases.length, 1);
  assert.equal(getCase(db, GROUP, cases[0].code)?.loot, 120);

  // Investigar sin éxito no resuelve; con éxito sí, y el botín se cobra una sola vez.
  assert.deepEqual(investigateCase(db, GROUP, cases[0].code, false), { ok: true, resolved: false });
  assert.equal(getCase(db, GROUP, cases[0].code)?.status, 'abierto');
  assert.deepEqual(investigateCase(db, GROUP, cases[0].code, true), { ok: true, resolved: true });
  assert.deepEqual(investigateCase(db, GROUP, cases[0].code, true), { ok: false, reason: 'Ese caso ya está cerrado.' });
  assert.deepEqual(claimLoot(db, GROUP, A), { total: 120, count: 1 });
  assert.deepEqual(claimLoot(db, GROUP, A), { total: 0, count: 0 });
  assert.deepEqual(investigateCase(db, GROUP, 'POL-ZZZZ'), { ok: false, reason: 'Ese código no existe, wey. Revisa /casos.' });
});

test('lote6: blindaje dura 12 h y vence', () => {
  const { db } = tmpDb();
  assert.equal(hasBlindaje(db, A, NOW), false);
  setBlindaje(db, A, NOW + 12 * 60 * 60_000);
  assert.equal(hasBlindaje(db, A, NOW), true);
  assert.equal(getBlindajeUntil(db, A, NOW), NOW + 12 * 60 * 60_000);
  assert.equal(hasBlindaje(db, A, NOW + 12 * 60 * 60_000 + 1), false, 'vencido ya no protege');
});

/* ---------------- actividad y membresía ---------------- */

test('lote6: actividad cuenta mensajes y detecta inactivos', () => {
  const { db } = tmpDb();
  recordActivity(db, GROUP, A, NOW);
  recordActivity(db, GROUP, A, NOW + 1000);
  recordActivity(db, GROUP, B, NOW);
  assert.deepEqual(groupMessageStats(db, GROUP), { total: 3, users: 2 });
  const top = topActive(db, GROUP, 10);
  assert.equal(top[0].user_jid, A);
  assert.equal(top[0].messages, 2);
  const old = NOW - 10 * 24 * 60 * 60_000;
  assert.equal(inactiveSince(db, GROUP, NOW - 7 * 24 * 60 * 60_000).length, 0);
  recordActivity(db, GROUP, '521333@lote6', old);
  const inactive = inactiveSince(db, GROUP, NOW - 7 * 24 * 60 * 60_000);
  assert.equal(inactive.length, 1);
  assert.equal(inactive[0].user_jid, '521333@lote6');
});

test('lote6: entradas y salidas se cuentan por ventana', () => {
  const { db } = tmpDb();
  logMembership(db, GROUP, A, 'join', NOW - 60_000);
  logMembership(db, GROUP, B, 'join', NOW - 60_000);
  logMembership(db, GROUP, B, 'leave', NOW - 30_000);
  logMembership(db, GROUP, A, 'join', NOW - 40 * 24 * 60 * 60_000);
  assert.deepEqual(membershipStats(db, GROUP, NOW - 24 * 60 * 60_000), { joins: 2, leaves: 1 });
  assert.deepEqual(membershipStats(db, GROUP, NOW - 60 * 24 * 60 * 60_000), { joins: 3, leaves: 1 });
});

/* ---------------- avisos, fallos, confirmaciones, antiporno ---------------- */

test('lote6: avisos se confirman con /recibido una sola vez por persona', () => {
  const { db } = tmpDb();
  assert.equal(latestAnnouncement(db, GROUP), null);
  const id = createAnnouncement(db, GROUP, 'Mañana hay junta', A, NOW);
  assert.equal(latestAnnouncement(db, GROUP)?.id, id);
  assert.equal(markAnnouncementRead(db, id, A, NOW), true);
  assert.equal(markAnnouncementRead(db, id, A, NOW), false, 'la misma persona no confirma dos veces');
  assert.equal(announcementReadCount(db, id), 1);
  markAnnouncementRead(db, id, B, NOW);
  assert.equal(announcementReadCount(db, id), 2);
});

test('lote6: reportes de fallo y falsos positivos del antiporno', () => {
  const { db } = tmpDb();
  const id = logErrorReport(db, A, GROUP, 'el bot no responde a /menu', NOW);
  assert.ok(id > 0);
  assert.equal(isMessageOk(db, GROUP, 'msg-9'), false);
  markMessageOk(db, GROUP, 'msg-9', A, NOW);
  assert.equal(isMessageOk(db, GROUP, 'msg-9'), true);
});

test('lote6: confirmaciones en dos pasos vencen a los 2 minutos', () => {
  const { db } = tmpDb();
  const key = `expulsar:${GROUP}:${A}:${B}`;
  assert.equal(hasPendingConfirmation(db, key, NOW), false);
  assert.equal(consumeConfirmation(db, key, NOW), null);
  requestConfirmation(db, key, 'expulsar', B, A, GROUP, NOW);
  assert.equal(hasPendingConfirmation(db, key, NOW), true);
  assert.deepEqual(consumeConfirmation(db, key, NOW + 60_000), { action: 'expulsar', target: B });
  assert.equal(consumeConfirmation(db, key, NOW + 60_000), null, 'consumida una vez, ya no existe');
  requestConfirmation(db, key, 'expulsar', B, A, GROUP, NOW);
  assert.equal(consumeConfirmation(db, key, NOW + 3 * 60_000), null, 'vencida no se consume');
});

test('lote6: idioma y flags por grupo (antiporno desactivado por defecto)', () => {
  const { db } = tmpDb();
  assert.equal(getGroupLang(db, GROUP), 'es');
  assert.equal(getGroupFlag(db, GROUP, 'antiporno'), false);
  setGroupLang(db, GROUP, 'en');
  assert.equal(getGroupLang(db, GROUP), 'en');
  setGroupFlag(db, GROUP, 'antiporno', true);
  assert.equal(getGroupFlag(db, GROUP, 'antiporno'), true);
  setGroupLang(db, GROUP, 'es');
  assert.equal(getGroupLang(db, GROUP), 'es');
});

test('lote6: antiporno sin clave de Gemini nunca inventa detección', async () => {
  const ai = createAiClient(null);
  assert.equal(ai.available, false);
  assert.equal(await ai.checkExplicit(Buffer.from('fake'), 'image/jpeg'), 'unknown');
});

test('lote6: makeCode genera códigos distintos con el prefijo dado', () => {
  const a = makeCode('RPT');
  const b = makeCode('RPT');
  assert.match(a, /^RPT-[A-Z0-9]{4}$/);
  assert.notEqual(a, b);
  assert.match(makeCode('POL'), /^POL-[A-Z0-9]{4}$/);
});
