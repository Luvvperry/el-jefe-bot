import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  addXp,
  getXpInfo,
  levelFromXp,
  xpForLevel,
  addWarning,
  countWarnings,
  listWarnings,
  removeWarning,
  getGroupSettings,
  setGroupSetting,
  setGroupEnabled,
  isGroupEnabled,
  isMessageProcessed,
  markMessageProcessed,
} from '../src/database';

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-test-'));
  return openDatabase(dir);
}

test('xpForLevel / levelFromXp: matemática de niveles', () => {
  assert.equal(xpForLevel(1), 0);
  assert.equal(xpForLevel(2), 100);
  assert.equal(xpForLevel(3), 300);
  assert.equal(levelFromXp(0), 1);
  assert.equal(levelFromXp(99), 1);
  assert.equal(levelFromXp(100), 2);
  assert.equal(levelFromXp(299), 2);
  assert.equal(levelFromXp(300), 3);
  assert.equal(levelFromXp(1000), 5);
});

test('addXp sube de nivel y acumula', () => {
  const db = tempDb();
  const jid = '5210000000000@s.whatsapp.net';
  let r = addXp(db, jid, 50);
  assert.equal(r.info.xp, 50);
  assert.equal(r.info.level, 1);
  assert.equal(r.leveledUp, false);
  r = addXp(db, jid, 60);
  assert.equal(r.info.xp, 110);
  assert.equal(r.info.level, 2);
  assert.equal(r.leveledUp, true);
  const info = getXpInfo(db, jid);
  assert.equal(info.level, 2);
  assert.equal(info.xpIntoLevel, 10);
  db.close();
});

test('getXpInfo de usuario nuevo es nivel 1 con 0 XP', () => {
  const db = tempDb();
  const info = getXpInfo(db, '5210000000001@s.whatsapp.net');
  assert.equal(info.level, 1);
  assert.equal(info.xp, 0);
  db.close();
});

test('advertencias: contar, listar y quitar', () => {
  const db = tempDb();
  const g = '123@g.us';
  const u = '5210000000002@s.whatsapp.net';
  assert.equal(countWarnings(db, g, u), 0);
  addWarning(db, g, u, 'spam', 'admin@s.whatsapp.net');
  addWarning(db, g, u, 'links', 'admin@s.whatsapp.net');
  assert.equal(countWarnings(db, g, u), 2);
  assert.equal(listWarnings(db, g, u).length, 2);
  assert.equal(removeWarning(db, g, u), true);
  assert.equal(countWarnings(db, g, u), 1);
  db.close();
});

test('configuración por grupo: valores por defecto y guardado', () => {
  const db = tempDb();
  const g = '456@g.us';
  const s = getGroupSettings(db, g);
  assert.equal(s.enabled, false);
  assert.equal(s.maxWarns, 3);
  assert.equal(s.welcome, true);
  setGroupEnabled(db, g, true);
  assert.equal(isGroupEnabled(db, g), true);
  setGroupSetting(db, g, 'antilink', true);
  assert.equal(getGroupSettings(db, g).antilink, true);
  db.close();
});

test('anti-duplicados: mensajes procesados', () => {
  const db = tempDb();
  assert.equal(isMessageProcessed(db, 'MSG1'), false);
  markMessageProcessed(db, 'MSG1');
  assert.equal(isMessageProcessed(db, 'MSG1'), true);
  markMessageProcessed(db, 'MSG1'); // no debe romper (INSERT OR IGNORE)
  assert.equal(isMessageProcessed(db, 'MSG1'), true);
  db.close();
});
