import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  getCredits,
  addCredits,
  claimDaily,
  DAILY_COOLDOWN_MS,
  DAILY_CREDITS,
  addAutorespuesta,
  deleteAutorespuesta,
  listAutorespuestas,
  findAutorespuesta,
  MAX_AUTORESPUESTAS,
  recordGroupJoin,
  recentJoins,
  pruneGroupJoins,
} from '../src/database';
import { evaluateSlots, spinSlotSymbols, SLOT_SYMBOLS } from '../src/social/games';
import { PROMPT_GENERATION_INSTRUCTION } from '../src/ai/prompts';
import { registerAllCommands, getCommand } from '../src/commands';

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-test-'));
  return openDatabase(dir);
}

test('créditos: saldo inicial 0, sumar y restar sin bajar de 0', () => {
  const db = tempDb();
  const u = '5210000000010@s.whatsapp.net';
  assert.equal(getCredits(db, u), 0);
  assert.equal(addCredits(db, u, 100), 100);
  assert.equal(addCredits(db, u, -30), 70);
  assert.equal(addCredits(db, u, -999), 0);
  assert.equal(getCredits(db, u), 0);
  db.close();
});

test('diario: primer cobro ok, segundo dentro de 24 h bloqueado, después de 24 h ok', () => {
  const db = tempDb();
  const u = '5210000000011@s.whatsapp.net';
  const g = '111@g.us';
  const t0 = 1_000_000_000_000;
  const first = claimDaily(db, u, g, t0);
  assert.equal(first.ok, true);
  assert.equal(first.nextAt, t0 + DAILY_COOLDOWN_MS);
  const second = claimDaily(db, u, g, t0 + 60_000);
  assert.equal(second.ok, false);
  assert.equal(second.nextAt, t0 + DAILY_COOLDOWN_MS);
  // Otro grupo sí puede cobrar (el cooldown es por usuario y grupo).
  assert.equal(claimDaily(db, u, '222@g.us', t0 + 60_000).ok, true);
  // Pasadas 24 h, se puede cobrar de nuevo en el mismo grupo.
  assert.equal(claimDaily(db, u, g, t0 + DAILY_COOLDOWN_MS + 1).ok, true);
  db.close();
});

test('diario: monto de la recompensa', () => {
  assert.equal(DAILY_CREDITS, 100);
  assert.ok(DAILY_COOLDOWN_MS === 24 * 60 * 60 * 1000);
});

test('autorespuestas: agregar, buscar por subcadena sin mayúsculas, listar y borrar', () => {
  const db = tempDb();
  const g = '333@g.us';
  assert.equal(findAutorespuesta(db, g, 'hola grupo'), null);
  assert.equal(addAutorespuesta(db, g, 'Hola', 'Qué tal, compa', 'admin@s.whatsapp.net'), 'added');
  assert.equal(addAutorespuesta(db, g, 'HOLA', 'Otra respuesta', 'admin@s.whatsapp.net'), 'updated');
  assert.equal(findAutorespuesta(db, g, 'HOLA A TODOS'), 'Otra respuesta');
  assert.equal(findAutorespuesta(db, g, 'dime hola porfa'), 'Otra respuesta');
  assert.equal(findAutorespuesta(db, g, 'adiós'), null);
  assert.equal(listAutorespuestas(db, g).length, 1);
  assert.equal(deleteAutorespuesta(db, g, 'hola'), true);
  assert.equal(deleteAutorespuesta(db, g, 'hola'), false);
  assert.equal(findAutorespuesta(db, g, 'hola'), null);
  db.close();
});

test('autorespuestas: límite de 20 por grupo', () => {
  const db = tempDb();
  const g = '444@g.us';
  for (let i = 0; i < MAX_AUTORESPUESTAS; i++) {
    assert.equal(addAutorespuesta(db, g, `palabra${i}`, 'resp', 'a@s.whatsapp.net'), 'added');
  }
  assert.equal(addAutorespuesta(db, g, 'una-mas', 'resp', 'a@s.whatsapp.net'), 'limit');
  assert.equal(listAutorespuestas(db, g).length, MAX_AUTORESPUESTAS);
  db.close();
});

test('antiraid: entradas recientes dentro de la ventana de 10 minutos', () => {
  const db = tempDb();
  const g = '555@g.us';
  const t0 = 2_000_000_000_000;
  recordGroupJoin(db, g, 'a@s.whatsapp.net', t0);
  recordGroupJoin(db, g, 'b@s.whatsapp.net', t0 + 1000);
  recordGroupJoin(db, g, 'c@s.whatsapp.net', t0 + 2000);
  assert.deepEqual(recentJoins(db, g, t0), ['a@s.whatsapp.net', 'b@s.whatsapp.net', 'c@s.whatsapp.net']);
  // Fuera de la ventana ya no cuentan.
  assert.deepEqual(recentJoins(db, g, t0 + 10 * 60 * 1000 + 1), []);
  // Poda de entradas viejas (borra solo las anteriores al instante dado).
  pruneGroupJoins(db, g, t0 + 1000);
  assert.deepEqual(recentJoins(db, g, t0), ['b@s.whatsapp.net', 'c@s.whatsapp.net']);
  db.close();
});

test('tragamonedas: evaluación de jugadas', () => {
  assert.deepEqual(evaluateSlots(['🍒', '🍒', '🍒'], 50), { result: 'jackpot', payout: 250 });
  assert.deepEqual(evaluateSlots(['⭐', '⭐', '🍋'], 50), { result: 'refund', payout: 50 });
  assert.deepEqual(evaluateSlots(['🍋', '🍇', '🍋'], 40), { result: 'refund', payout: 40 });
  assert.deepEqual(evaluateSlots(['🍒', '🍋', '🍇'], 50), { result: 'lose', payout: 0 });
});

test('tragamonedas: el giro devuelve 3 símbolos válidos', () => {
  for (let i = 0; i < 20; i++) {
    const spin = spinSlotSymbols();
    assert.equal(spin.length, 3);
    for (const s of spin) assert.ok((SLOT_SYMBOLS as readonly string[]).includes(s), `Símbolo inválido: ${s}`);
  }
});

test('/prompts: la instrucción de generación trae el molde bloqueado', () => {
  const instruction = PROMPT_GENERATION_INSTRUCTION('en la playa con una cerveza');
  const lower = instruction.toLowerCase();
  assert.ok(lower.includes('exact face reference'), 'falta la instrucción de referencia de cara');
  assert.ok(lower.includes('single continuous english paragraph'), 'falta el párrafo único en inglés');
  assert.ok(lower.includes('at least 150 words'), 'falta el mínimo de 150 palabras');
  assert.ok(lower.includes('150-200 words'), 'falta el objetivo de 150-200 palabras');
  assert.ok(lower.includes('no cinematic'), 'falta no cinematic');
  assert.ok(lower.includes('no film grain'), 'falta no film grain');
  assert.ok(lower.includes('no background blur'), 'falta no background blur');
  assert.ok(lower.includes('no jewelry'), 'falta no jewelry');
  assert.ok(lower.includes('no money'), 'falta no money');
  assert.ok(lower.includes('never describe any element of the scene as blurred'), 'falta la prohibición de describir desenfoque');
  assert.ok(lower.includes('distracted and unaware of the camera'), 'falta distraído / no posa');
  // Sin datos personales de nadie: el bot lo usa cualquiera, no solo Chris.
  for (const forbidden of ['1.82', '89kg', '89 kg', 'mid fade', 'backwards cap', 'cap worn backwards', "the man's", 'his exact appearance']) {
    assert.ok(!lower.includes(forbidden), `la instrucción no debe traer datos personales: ${forbidden}`);
  }
  assert.ok(lower.includes("the person's exact appearance"), 'debe referir a la persona, no al hombre');
  assert.ok(instruction.includes('en la playa con una cerveza'), 'la idea del usuario debe ir en la instrucción');
});

test('nuevos comandos registrados con categoría y uso', () => {
  registerAllCommands();
  const expected: [string, string][] = [
    ['prompts', 'ia'],
    ['diario', 'social'],
    ['antiraid', 'admin'],
    ['tragamonedas', 'juegos'],
    ['autoresp', 'admin'],
  ];
  for (const [name, category] of expected) {
    const cmd = getCommand(name);
    assert.ok(cmd, `/${name} no registrado`);
    assert.equal(cmd?.category, category, `/${name} en categoría incorrecta`);
    assert.ok((cmd?.usage.length ?? 0) > 1, `/${name} sin uso`);
  }
  assert.equal(getCommand('slots')?.name, 'tragamonedas');
});
