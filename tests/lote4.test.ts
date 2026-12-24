import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  addCredits,
  getCredits,
} from '../src/database';
import {
  BOLETO_PRICE,
  BOTE_DRAW_AT,
  getOrCreateBote,
  countBoletos,
  buyBoleto,
  findBoteByCode,
  getTorreProgress,
  saveTorreProgress,
  issueArcadeCode,
  redeemArcadeCode,
  createContract,
  contributeContract,
  joinContract,
  getActiveContract,
  expireContract,
  getCiudadState,
  addTreasury,
} from '../src/database/lote4';
import {
  bossOfFloor,
  isBossFloor,
  playerPower,
  enemyPower,
  resolveFloor,
  applyFloorWin,
  applyFloorLoss,
  mejorarCost,
  applyMejorar,
  repeatReward,
} from '../src/social/torre';
import { ARCADE_GAMES, arcadeGame, creditsForScore } from '../src/social/arcade';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';

function tmpDb(): { db: ReturnType<typeof openDatabase>; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote4-test-'));
  const db = openDatabase(dir);
  return { db, dir };
}

const GROUP = '120363@test';
const USER = '521@test';

/* ---------------- registro de comandos ---------------- */

test('lote4: los 13 comandos nuevos están registrados (151 → 164)', () => {
  registerAllCommands();
  assert.ok(commandCount() >= 164, `Se esperaban 164+ comandos, hay ${commandCount()}`);
  for (const name of ['bote', 'entrarbote', 'verificarbote', 'torre', 'arcade', 'carrera', 'aterriza', 'prisma', 'ritmo', 'rebote', 'premio', 'ciudad', 'contrato']) {
    const cmd = getCommand(name);
    assert.ok(cmd, `Falta el comando /${name}`);
    assert.ok(!cmd.aliases?.some((a) => a.startsWith('.')), `/${name} no debe tener alias con punto`);
    assert.equal(cmd.usage.startsWith('/'), true, `/${name} debe usar prefijo /`);
  }
  // Ningún comando nuevo usa alias con ".".
  for (const name of ['bote', 'entrarbote', 'verificarbote', 'torre', 'arcade', 'carrera', 'aterriza', 'prisma', 'ritmo', 'rebote', 'premio', 'ciudad', 'contrato']) {
    assert.deepEqual(getCommand(name)?.aliases ?? [], []);
  }
});

/* ---------------- bote ---------------- */

test('lote4: bote — crear, comprar boletos y sorteo a los 10', () => {
  const { db } = tmpDb();
  const bote = getOrCreateBote(db, GROUP);
  assert.match(bote.code, /^BOTE-[A-Z0-9]{6}$/);
  assert.equal(bote.pot, 0);
  assert.equal(getOrCreateBote(db, GROUP).code, bote.code, 'El bote activo es el mismo');

  // Sin saldo no se puede comprar.
  const broke = buyBoleto(db, GROUP, USER, bote.code);
  assert.equal(broke.ok, false);
  assert.equal(broke.error, 'sin_saldo');

  // Código malo.
  addCredits(db, USER, 1000);
  const bad = buyBoleto(db, GROUP, USER, 'BOTE-XXXXXX');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'codigo_malo');

  // Comprar 9 boletos: sin sorteo todavía.
  for (let i = 0; i < 9; i++) {
    const r = buyBoleto(db, GROUP, USER, bote.code);
    assert.equal(r.ok, true);
    assert.equal(r.draw, null);
  }
  assert.equal(countBoletos(db, GROUP, bote.code), 9);
  assert.equal(getOrCreateBote(db, GROUP).pot, 9 * BOLETO_PRICE);
  assert.equal(getCredits(db, USER), 1000 - 9 * BOLETO_PRICE);

  // El décimo boleto sortea: el ganador se lleva todo el pote.
  const tenth = buyBoleto(db, GROUP, USER, bote.code);
  assert.equal(tenth.ok, true);
  assert.ok(tenth.draw, 'El décimo boleto debe sortear');
  assert.equal(tenth.draw?.prize, 10 * BOLETO_PRICE);
  assert.equal(tenth.draw?.winnerJid, USER);
  assert.equal(getCredits(db, USER), 1000 - 10 * BOLETO_PRICE + 10 * BOLETO_PRICE);
  assert.equal(BOTE_DRAW_AT, 10);

  // El sorteo queda registrado y se verifica.
  const drawn = findBoteByCode(db, GROUP, bote.code);
  assert.equal(drawn?.status, 'sorteado');
  assert.equal(drawn?.winner_jid, USER);
  assert.equal(drawn?.prize, 10 * BOLETO_PRICE);
  assert.ok(drawn?.drawn_at);

  // Después del sorteo hay bote nuevo con código distinto.
  const next = getOrCreateBote(db, GROUP);
  assert.notEqual(next.code, bote.code);
  assert.equal(next.pot, 0);
});

test('lote4: bote — varios participantes y sorteo con ganador aleatorio entre ellos', () => {
  const { db } = tmpDb();
  const bote = getOrCreateBote(db, GROUP);
  const users = ['a@test', 'b@test', 'c@test'];
  for (const u of users) addCredits(db, u, 1000);
  for (let i = 0; i < 9; i++) {
    buyBoleto(db, GROUP, users[i % 3], bote.code);
  }
  const last = buyBoleto(db, GROUP, users[0], bote.code);
  assert.ok(last.draw);
  assert.ok(users.includes(last.draw?.winnerJid ?? ''));
  assert.equal(last.draw?.prize, 500);
});

/* ---------------- torre ---------------- */

test('lote4: torre — jefes, poder y resolución de pisos', () => {
  assert.equal(bossOfFloor(3), 'Leviatán');
  assert.equal(bossOfFloor(4), 'Coloso');
  assert.equal(bossOfFloor(5), 'Cérvido');
  assert.equal(bossOfFloor(6), 'Gavial');
  assert.equal(bossOfFloor(10), 'Guardián de la Torre');
  assert.equal(bossOfFloor(2), null);
  assert.equal(bossOfFloor(7), null);
  assert.equal(isBossFloor(3), true);
  assert.equal(isBossFloor(8), false);
  assert.ok(enemyPower(6) > enemyPower(5), 'El piso 6 (jefe) es más duro que el 5');

  const { db } = tmpDb();
  const p = getTorreProgress(db, USER, GROUP);
  assert.equal(p.piso, 0);
  assert.equal(p.equipo, 1);
  assert.equal(p.esencia, 0);
  assert.equal(p.brasas, 0);
  assert.equal(p.mana, 0);

  // Piso 1 con roll alto: victoria, sin maná (el maná empieza en el piso 2).
  const r1 = resolveFloor(p, 1, 14);
  assert.equal(r1.win, true);
  assert.equal(r1.mana, 0);
  assert.equal(r1.esencia, 1);
  assert.equal(r1.credits, 30);
  const p1 = applyFloorWin(p, r1);
  assert.equal(p1.piso, 1);

  // Piso 2: da maná.
  const r2 = resolveFloor(p1, 2, 14);
  assert.equal(r2.win, true);
  assert.equal(r2.mana, 2);
  const p2 = applyFloorWin(p1, r2);
  assert.equal(p2.mana, 2);
  assert.equal(p2.piso, 2);

  // Piso 3 (Leviatán) con roll 0: derrota, +1 brasa.
  const r3 = resolveFloor(p2, 3, 0);
  assert.equal(r3.win, false);
  assert.equal(r3.boss, 'Leviatán');
  const p3 = applyFloorLoss(p2, r3);
  assert.equal(p3.brasas, 1);
  assert.equal(p3.piso, 2, 'Perder no sube de piso');

  // El maná sube el poder.
  assert.ok(playerPower({ ...p2, mana: 10 }) > playerPower(p2));
  saveTorreProgress(db, p3);
  assert.equal(getTorreProgress(db, USER, GROUP).brasas, 1);
});

test('lote4: torre — mejorar equipo cuesta esencia y brasas', () => {
  const { db } = tmpDb();
  const p = getTorreProgress(db, USER, GROUP);
  assert.deepEqual(mejorarCost(1), { esencia: 5, brasas: 1 });
  assert.equal(applyMejorar(p), null, 'Sin recursos no se puede mejorar');
  const rich = { ...p, esencia: 10, brasas: 5 };
  const up = applyMejorar(rich);
  assert.ok(up);
  assert.equal(up?.equipo, 2);
  assert.equal(up?.esencia, 5);
  assert.equal(up?.brasas, 4);
  assert.ok(mejorarCost(2).esencia > mejorarCost(1).esencia, 'Mejorar se vuelve más caro');
});

test('lote4: torre — repetir un piso farmea brasas sin subir', () => {
  const win = repeatReward(5, true);
  assert.equal(win.brasas, 2);
  assert.equal(win.esencia, 1);
  assert.ok(win.credits > 0);
  const loss = repeatReward(5, false);
  assert.equal(loss.brasas, 1);
  assert.equal(loss.esencia, 0);
  assert.equal(loss.credits, 0);
});

/* ---------------- arcade / premio ---------------- */

test('lote4: arcade — 9 juegos con topes y puntajes válidos', () => {
  assert.equal(ARCADE_GAMES.length, 9);
  for (const g of ARCADE_GAMES) {
    assert.ok(arcadeGame(g.id));
    assert.ok(g.maxCredits >= 250 && g.maxCredits <= 300);
    assert.ok(g.maxScore > 0);
    assert.ok(creditsForScore(g, 1) !== null);
    assert.equal(creditsForScore(g, 0), null);
    assert.equal(creditsForScore(g, g.maxScore + 1), null, `${g.id}: puntaje imposible se rechaza`);
    assert.equal(creditsForScore(g, g.maxScore), g.maxCredits, `${g.id}: puntaje máximo = tope`);
  }
  assert.equal(arcadeGame('inexistente'), null);
});

test('lote4: premio — el código se cobra una sola vez y solo por su dueño', () => {
  const { db } = tmpDb();
  addCredits(db, USER, 100);
  const code = issueArcadeCode(db, USER, GROUP, 'carrera', 120, 120);
  assert.match(code.code, /^CHAKA-[A-Z0-9]{6}$/);
  assert.equal(code.credits, 120);

  // Otro no lo puede cobrar.
  const stolen = redeemArcadeCode(db, code.code, 'otro@test', GROUP);
  assert.equal(stolen.ok, false);
  assert.equal(stolen.error, 'otro_dueno');

  // El dueño lo cobra.
  const ok = redeemArcadeCode(db, code.code, USER, GROUP);
  assert.equal(ok.ok, true);
  assert.equal(ok.balance, 220);

  // Segunda vez: ya cobrado.
  const twice = redeemArcadeCode(db, code.code, USER, GROUP);
  assert.equal(twice.ok, false);
  assert.equal(twice.error, 'ya_cobrado');
  assert.equal(getCredits(db, USER), 220, 'No se pagó dos veces');

  // Código inexistente.
  const nope = redeemArcadeCode(db, 'CHAKA-XXXXXX', USER, GROUP);
  assert.equal(nope.ok, false);
  assert.equal(nope.error, 'no_existe');
});

/* ---------------- ciudad / contratos ---------------- */

test('lote4: contrato — crear, aportar, cumplir y repartir', () => {
  const { db } = tmpDb();
  addCredits(db, 'creador@test', 500);
  addCredits(db, 'a@test', 500);
  addCredits(db, 'b@test', 500);

  const created = createContract(db, GROUP, 'creador@test', 'Arreglar el casino', 300, 200);
  assert.equal(created.ok, true);
  assert.equal(getCredits(db, 'creador@test'), 300, 'La recompensa queda en custodia');
  assert.equal(getActiveContract(db, GROUP)?.title, 'Arreglar el casino');

  // No se puede crear otro mientras hay uno activo.
  const dup = createContract(db, GROUP, 'creador@test', 'Otro', 100, 50);
  assert.equal(dup.ok, false);
  assert.equal(dup.error, 'ya_hay');

  // Sin saldo no se puede aportar.
  const broke = contributeContract(db, GROUP, 'pobre@test', 100);
  assert.equal(broke.ok, false);
  assert.equal(broke.error, 'sin_saldo');

  // Aportar 100 de 300: sin completar.
  const c1 = contributeContract(db, GROUP, 'a@test', 100);
  assert.equal(c1.ok, true);
  assert.equal(c1.completed, false);
  assert.equal(getActiveContract(db, GROUP)?.progress, 100);

  // Unirse sin aportar.
  assert.ok(joinContract(db, GROUP, 'b@test'));

  // Aportar 200 más: se cumple. Recompensa 200, 5% al tesoro (10),
  // resto 190 repartido: a aportó 100, b 200 → 63 y 127 (redondeo al mayor).
  const c2 = contributeContract(db, GROUP, 'b@test', 200);
  assert.equal(c2.ok, true);
  assert.equal(c2.completed, true);
  assert.equal(c2.treasuryFee, 10);
  assert.equal(getActiveContract(db, GROUP), null);
  assert.equal(getCiudadState(db, GROUP).treasury, 10);
  const payouts = Object.fromEntries((c2.payouts ?? []).map((p) => [p.user_jid, p.amount]));
  assert.equal(payouts['a@test'] + payouts['b@test'], 190);
  assert.ok(payouts['b@test'] > payouts['a@test'], 'Quien aportó más cobra más');
  assert.equal(getCredits(db, 'a@test'), 500 - 100 + payouts['a@test']);
  assert.equal(getCredits(db, 'b@test'), 500 - 200 + payouts['b@test']);
});

test('lote4: contrato — vencido devuelve aportes y recompensa', () => {
  const { db } = tmpDb();
  addCredits(db, 'creador@test', 500);
  addCredits(db, 'a@test', 500);
  const created = createContract(db, GROUP, 'creador@test', 'Meta imposible', 1000, 100);
  assert.equal(created.ok, true);
  contributeContract(db, GROUP, 'a@test', 100);
  assert.equal(getCredits(db, 'a@test'), 400);

  // Vencerlo a mano (simula las 24 h).
  const contract = getActiveContract(db, GROUP);
  assert.ok(contract);
  expireContract(db, contract);
  assert.equal(getActiveContract(db, GROUP), null);
  assert.equal(getCredits(db, 'a@test'), 500, 'El aporte se devuelve');
  assert.equal(getCredits(db, 'creador@test'), 500, 'La recompensa vuelve al creador');
});

test('lote4: contrato — sin saldo no se puede crear', () => {
  const { db } = tmpDb();
  const r = createContract(db, GROUP, USER, 'Sueño', 100, 50);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'sin_saldo');
  const bad = createContract(db, GROUP, USER, '', 0, 0);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'datos_malos');
});

test('lote4: ciudad — tesoro acumula y nunca baja de 0', () => {
  const { db } = tmpDb();
  assert.equal(getCiudadState(db, GROUP).treasury, 0);
  assert.equal(addTreasury(db, GROUP, 50), 50);
  assert.equal(addTreasury(db, GROUP, -100), 0);
});
