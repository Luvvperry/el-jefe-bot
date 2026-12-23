import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase } from '../src/database';
import {
  BOND_START,
  RECIPROCATE_WINDOW_MS,
  isInteractionsEnabled,
  setInteractionsEnabled,
  recordInteraction,
  getVinculo,
  topActionsForPair,
  bondLevelName,
} from '../src/database/lote5';
import { ACTIONS, NEKOS_CATEGORIES, OTAKU_CATEGORIES } from '../src/interactions/actions';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';

function tmpDb(): { db: ReturnType<typeof openDatabase>; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote5-test-'));
  const db = openDatabase(dir);
  return { db, dir };
}

const GROUP = '120363@lote5';
const GROUP2 = '999999@lote5';
const A = '521111@lote5';
const B = '521222@lote5';

/* ---------------- registro de comandos ---------------- */

test('lote5: las 96 acciones + /interacciones + /vinculo están registrados (164 → 262)', () => {
  registerAllCommands();
  assert.ok(commandCount() >= 262, `Se esperaban 262+ comandos, hay ${commandCount()}`);
  assert.equal(ACTIONS.length, 96, `El catálogo debe tener 96 acciones, tiene ${ACTIONS.length}`);
  const names = new Set<string>();
  for (const action of ACTIONS) {
    assert.ok(!names.has(action.name), `Acción duplicada: ${action.name}`);
    names.add(action.name);
    const cmd = getCommand(action.name);
    assert.ok(cmd, `Falta el comando /${action.name}`);
    assert.ok(!cmd.aliases?.some((a) => a.startsWith('.')), `/${action.name} no debe tener alias con punto`);
    assert.equal(cmd.usage.startsWith('/'), true, `/${action.name} debe usar prefijo /`);
    assert.equal(cmd.category, 'interacciones');
    assert.deepEqual(cmd.aliases ?? [], [], `/${action.name} no debe tener aliases`);
    assert.ok(action.texts.length >= 3, `/${action.name} debe tener al menos 3 textos variados`);
    for (const t of action.texts) {
      assert.ok(t.includes('{a}') && t.includes('{b}'), `/${action.name}: el texto debe usar {a} y {b}: ${t}`);
    }
  }
  for (const name of ['beso', 'abrazo', 'bonk', 'llorar', 'dormir', 'bailar', 'cafe', 'interacciones', 'vinculo']) {
    assert.ok(getCommand(name), `Falta el comando /${name}`);
  }
  const activar = getCommand('activar');
  assert.ok(activar?.usage.includes('interacciones'), '/activar debe documentar el subcomando interacciones');
});

/* ---------------- mapeo de GIFs ---------------- */

test('lote5: cada acción mapea a una categoría válida de nekos.best o otakugifs', () => {
  for (const action of ACTIONS) {
    const primary = action.api === 'nekos' ? NEKOS_CATEGORIES : OTAKU_CATEGORIES;
    const fallback = action.fallbackApi === 'nekos' ? NEKOS_CATEGORIES : OTAKU_CATEGORIES;
    assert.ok(primary.has(action.category), `/${action.name}: categoría primaria inválida ${action.api}/${action.category}`);
    assert.ok(fallback.has(action.fallbackCategory), `/${action.name}: categoría de respaldo inválida ${action.fallbackApi}/${action.fallbackCategory}`);
  }
  // Las 3 del menú del FMA existen y usan GIF de anime.
  assert.equal(ACTIONS.find((a) => a.name === 'beso')?.category, 'kiss');
  assert.equal(ACTIONS.find((a) => a.name === 'abrazo')?.category, 'hug');
  assert.equal(ACTIONS.find((a) => a.name === 'bonk')?.category, 'bonk');
});

/* ---------------- activación ---------------- */

test('lote5: interacciones desactivadas por defecto y se activan con /activar interacciones', () => {
  const { db } = tmpDb();
  assert.equal(isInteractionsEnabled(db, GROUP), false, 'Por defecto las interacciones están desactivadas');
  setInteractionsEnabled(db, GROUP, true);
  assert.equal(isInteractionsEnabled(db, GROUP), true);
  setInteractionsEnabled(db, GROUP, false);
  assert.equal(isInteractionsEnabled(db, GROUP), false);
});

/* ---------------- vínculo: sube y baja ---------------- */

test('lote5: el vínculo sube con cariño y baja con pique, entre 0 y 100', () => {
  const { db } = tmpDb();
  const t = Date.now();
  const r1 = recordInteraction(db, GROUP, A, B, 'beso', 'carino', t);
  assert.equal(r1.self, false);
  assert.equal(r1.level, BOND_START + 2, 'Un beso sube +2 desde 50');
  assert.equal(r1.delta, 2);
  const r2 = recordInteraction(db, GROUP, A, B, 'bonk', 'pique', t + 1000);
  assert.equal(r2.level, BOND_START, 'Un bonk baja −2');
  assert.equal(r2.delta, -2);

  // Piso en 0: 60 bonks no pueden bajar de 0.
  for (let i = 0; i < 60; i++) recordInteraction(db, GROUP, A, B, 'bonk', 'pique', t + 2000 + i);
  assert.equal(getVinculo(db, GROUP, A, B)?.level, 0, 'El vínculo no baja de 0');
  // Techo en 100: 60 besos no pueden subir de 100.
  for (let i = 0; i < 60; i++) recordInteraction(db, GROUP, A, B, 'beso', 'carino', t + 3000 + i);
  assert.equal(getVinculo(db, GROUP, A, B)?.level, 100, 'El vínculo no sube de 100');
  // Neutro no mueve el vínculo.
  const before = getVinculo(db, GROUP, A, B)?.level ?? 0;
  recordInteraction(db, GROUP, A, B, 'dormir', 'neutro', t + 9999);
  assert.equal(getVinculo(db, GROUP, A, B)?.level, before, 'Un gesto neutro no mueve el vínculo');
});

/* ---------------- correspondencia en 3 minutos ---------------- */

test('lote5: devolver el mismo gesto en menos de 3 min es correspondido (+3)', () => {
  const { db } = tmpDb();
  const t = Date.now();
  const r1 = recordInteraction(db, GROUP, A, B, 'abrazo', 'carino', t);
  assert.equal(r1.reciprocated, false, 'El primer gesto no es correspondido');
  const r2 = recordInteraction(db, GROUP, B, A, 'abrazo', 'carino', t + 60_000);
  assert.equal(r2.reciprocated, true, 'Devolver el mismo gesto en 1 min es correspondido');
  assert.equal(r2.delta, 2 + 3, 'Correspondido: +2 de cariño y +3 extra');
  assert.equal(r2.level, BOND_START + 2 + 5);
  assert.equal(getVinculo(db, GROUP, A, B)?.reciprocated, 1);

  // Otro gesto distinto NO es correspondencia.
  const r3 = recordInteraction(db, GROUP, B, A, 'beso', 'carino', t + 70_000);
  assert.equal(r3.reciprocated, false, 'Un gesto distinto no es correspondencia');

  // Fuera de la ventana de 3 minutos ya no cuenta.
  recordInteraction(db, GROUP, A, B, 'beso', 'carino', t + 80_000);
  const r4 = recordInteraction(db, GROUP, B, A, 'beso', 'carino', t + 80_000 + RECIPROCATE_WINDOW_MS + 1000);
  assert.equal(r4.reciprocated, false, 'Pasados 3 minutos ya no es correspondido');
  assert.equal(r4.delta, 2, 'Sin correspondencia solo sube +2');
});

/* ---------------- vínculo por par y por grupo ---------------- */

test('lote5: el vínculo es por par y por grupo; el gesto a uno mismo no crea vínculo', () => {
  const { db } = tmpDb();
  const t = Date.now();
  recordInteraction(db, GROUP, A, B, 'beso', 'carino', t);
  assert.equal(getVinculo(db, GROUP, B, A)?.level, BOND_START + 2, 'El par (B,A) es el mismo vínculo que (A,B)');
  assert.equal(getVinculo(db, GROUP2, A, B), null, 'En otro grupo el par no tiene vínculo');
  assert.equal(getVinculo(db, GROUP, A, '521333@lote5'), null, 'Otro par no tiene vínculo');

  const self = recordInteraction(db, GROUP, A, A, 'beso', 'carino', t + 1000);
  assert.equal(self.self, true, 'El gesto a uno mismo se registra como self');
  assert.equal(getVinculo(db, GROUP, A, A), null, 'Uno mismo no tiene vínculo consigo');
});

/* ---------------- lo que más hacen ---------------- */

test('lote5: /vinculo sabe qué hacen más (top de acciones del par)', () => {
  const { db } = tmpDb();
  const t = Date.now();
  recordInteraction(db, GROUP, A, B, 'beso', 'carino', t);
  recordInteraction(db, GROUP, B, A, 'beso', 'carino', t + 1000);
  recordInteraction(db, GROUP, A, B, 'beso', 'carino', t + 2000);
  recordInteraction(db, GROUP, A, B, 'abrazo', 'carino', t + 3000);
  recordInteraction(db, GROUP, A, B, 'bonk', 'pique', t + 4000);
  const top = topActionsForPair(db, GROUP, A, B, 3);
  assert.deepEqual(top[0], { action: 'beso', count: 3 });
  assert.deepEqual(top[1], { action: 'abrazo', count: 1 });
  assert.equal(top.length, 3);
  const row = getVinculo(db, GROUP, A, B);
  assert.equal(row?.total, 5);
  assert.equal(row?.carino, 4);
  assert.equal(row?.pique, 1);
});

/* ---------------- nombres de nivel ---------------- */

test('lote5: bondLevelName cubre todo el rango 0-100', () => {
  assert.match(bondLevelName(0), /Enemigos/);
  assert.match(bondLevelName(15), /toleran/);
  assert.match(bondLevelName(40), /Conocidos/);
  assert.match(bondLevelName(50), /Compas/);
  assert.match(bondLevelName(75), /Mejores amigos/);
  assert.match(bondLevelName(90), /Casi algo/);
  assert.match(bondLevelName(100), /Almas gemelas/);
});
