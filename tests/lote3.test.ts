import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  saveGameSession,
  getGameSession,
  clearGameSession,
  listGameSessions,
  createGameInvite,
  getPendingInviteFor,
  deleteGameInvite,
  gameTtl,
} from '../src/database';
import {
  TRIVIA_QUESTIONS,
  randomTrivia,
  checkTriviaAnswer,
  normalizePptMove,
  normalizeAnswer,
  tttWinner,
  tttPlay,
  newC4Board,
  c4Drop,
  c4Winner,
  newDamasBoard,
  parseDamasCoord,
  damasMove,
  damasCount,
  damasHasMove,
  newNavalBoard,
  navalShipCells,
  parseNavalCoord,
  newUnoDeck,
  unoPlayable,
  unoFindCard,
  drawCard,
  higherLowerResult,
  adivinaHint,
  scrambleWord,
  maskWord,
  randomMathQuestion,
  mafiaRoles,
  distintoTarget,
  parseDistintoCoord,
  dueloDamage,
  dueloHeal,
} from '../src/social/minigames';
import { renderTtt, renderC4, renderDamas, renderNaval, renderDistinto, pixelateImage } from '../src/media/boards';
import { renderCard } from '../src/cards/render';
import { randomCharacter } from '../src/data/characters';
import { registerAllCommands, getCommand, commandCount } from '../src/commands';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function tmpDb(): { db: ReturnType<typeof openDatabase>; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-lote3-test-'));
  const db = openDatabase(dir);
  return { db, dir };
}

/* ---------------- trivia ---------------- */

test('lote3: trivia — banco válido y respuestas por número y por texto', () => {
  assert.ok(TRIVIA_QUESTIONS.length >= 40, `Se esperaban 40+ preguntas, hay ${TRIVIA_QUESTIONS.length}`);
  for (const q of TRIVIA_QUESTIONS) {
    assert.equal(q.options.length, 4, `Pregunta sin 4 opciones: ${q.q}`);
    assert.ok(q.answer >= 0 && q.answer <= 3);
    assert.ok(q.options[q.answer].length > 0);
  }
  const q0 = TRIVIA_QUESTIONS[0]; // capital do Brasil — opções sem número, resposta por texto e por índice
  assert.equal(checkTriviaAnswer(q0, '3'), 'correct');
  assert.equal(checkTriviaAnswer(q0, 'Brasília'), 'correct');
  assert.equal(checkTriviaAnswer(q0, 'BRASILIA'), 'correct');
  assert.equal(checkTriviaAnswer(q0, 'São Paulo'), 'wrong');
  assert.equal(checkTriviaAnswer(q0, '1'), 'wrong');
  assert.equal(checkTriviaAnswer(q0, '99'), 'invalid');
  assert.equal(checkTriviaAnswer(q0, 'qualquer coisa'), 'invalid');
  assert.equal(checkTriviaAnswer(q0, ''), 'invalid');
  // Opção numérica vale por texto: ano e contagem.
  const qYear = TRIVIA_QUESTIONS.find((x) => x.q.includes('Luna'))!;
  assert.equal(checkTriviaAnswer(qYear, '1969'), 'correct');
  assert.equal(checkTriviaAnswer(qYear, '1959'), 'wrong');
  const qPlanets = TRIVIA_QUESTIONS.find((x) => x.q.includes('planetas'))!;
  assert.equal(checkTriviaAnswer(qPlanets, '8'), 'correct');
  assert.equal(checkTriviaAnswer(qPlanets, '7'), 'wrong');
});

test('lote3: trivia — varredura exaustiva: toda resposta correta vale por índice e por texto, inclusive numérica', () => {
  // Regressão do flaky (~10% das rodadas): quando a resposta correta era
  // numérica ("5", "1969", "8"), responder com o texto caía no caminho de
  // índice e falhava. A regra fixada é: dígitos 1–4 são SEMPRE o índice da
  // opção; qualquer outro texto é comparado normalizado com o texto da opção.
  for (const q of TRIVIA_QUESTIONS) {
    // Por índice 1–4.
    for (let i = 0; i < 4; i++) {
      assert.equal(checkTriviaAnswer(q, String(i + 1)), i === q.answer ? 'correct' : 'wrong', `${q.q} — índice ${i + 1}`);
    }
    // Por texto da opção: dígito 1–4 segue a regra de índice; o resto vale por texto.
    for (let i = 0; i < 4; i++) {
      const text = q.options[i];
      const expected = /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 4
        ? (Number(text) - 1 === q.answer ? 'correct' : 'wrong')
        : (i === q.answer ? 'correct' : 'wrong');
      assert.equal(checkTriviaAnswer(q, text), expected, `${q.q} — texto "${text}"`);
    }
    // O texto da resposta correta (mesmo numérico) sempre vale, salvo o caso
    // ambíguo dígito 1–4, onde a regra de índice manda.
    const correctText = q.options[q.answer];
    if (!(/^\d+$/.test(correctText) && Number(correctText) >= 1 && Number(correctText) <= 4)) {
      assert.equal(checkTriviaAnswer(q, correctText), 'correct', `${q.q} — texto correto "${correctText}"`);
    }
  }
  // Resposta numérica fora de 1–4 que é o texto correto (ex.: "5", "1969", "8").
  const numericCorrect = TRIVIA_QUESTIONS.filter((x) => /^\d+$/.test(x.options[x.answer]) && Number(x.options[x.answer]) > 4);
  assert.ok(numericCorrect.length > 0, 'o banco precisa ter respostas numéricas > 4 para o teste valer');
  for (const nq of numericCorrect) {
    assert.equal(checkTriviaAnswer(nq, nq.options[nq.answer]), 'correct', `${nq.q} — numérico "${nq.options[nq.answer]}"`);
  }
});

test('lote3: jugada — acepta pedra/tesoura del FMA y rechaza lo demás', () => {
  assert.equal(normalizePptMove('pedra'), 'piedra');
  assert.equal(normalizePptMove('tesoura'), 'tijera');
  assert.equal(normalizePptMove('tijera'), 'tijera');
  assert.equal(normalizePptMove('piedra'), 'piedra');
  assert.equal(normalizePptMove('papel'), 'papel');
  assert.equal(normalizePptMove('lagarto'), null);
  assert.equal(normalizePptMove(''), null);
});

/* ---------------- 3 en raya ---------------- */

test('lote3: ttt — victorias, empate y jugada inválida', () => {
  assert.equal(tttWinner(['X', 'X', 'X', null, null, null, null, null, null]), 'X');
  assert.equal(tttWinner(['O', null, null, 'O', null, null, 'O', null, null]), 'O');
  assert.equal(tttWinner(['X', null, null, null, 'X', null, null, null, 'X']), 'X');
  assert.equal(tttWinner(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']), 'draw');
  assert.equal(tttWinner(['X', null, null, null, null, null, null, null, null]), null);
  const board = tttPlay(Array(9).fill(null), 4, 'X');
  assert.ok(board);
  assert.equal(board?.[4], 'X');
  assert.equal(tttPlay(board!, 4, 'O'), null); // casilla ocupada
  assert.equal(tttPlay(board!, 9, 'O'), null); // fuera de rango
});

/* ---------------- conecta 4 ---------------- */

test('lote3: c4 — caída por gravedad y victorias vertical/horizontal/diagonal', () => {
  const b = newC4Board();
  assert.equal(c4Drop(b, 0, 'R'), 5);
  assert.equal(c4Drop(b, 0, 'Y'), 4);
  assert.equal(c4Drop(b, -1, 'R'), -1);
  assert.equal(c4Drop(b, 7, 'R'), -1);
  // Vertical.
  const v = newC4Board();
  for (let i = 0; i < 4; i++) c4Drop(v, 3, 'R');
  assert.equal(c4Winner(v), 'R');
  // Horizontal.
  const h = newC4Board();
  for (let c = 0; c < 4; c++) c4Drop(h, c, 'Y');
  assert.equal(c4Winner(h), 'Y');
  // Diagonal ascendente.
  const d = newC4Board();
  c4Drop(d, 0, 'R');
  c4Drop(d, 1, 'Y'); c4Drop(d, 1, 'R');
  c4Drop(d, 2, 'Y'); c4Drop(d, 2, 'Y'); c4Drop(d, 2, 'R');
  c4Drop(d, 3, 'Y'); c4Drop(d, 3, 'Y'); c4Drop(d, 3, 'Y'); c4Drop(d, 3, 'R');
  assert.equal(c4Winner(d), 'R');
  assert.equal(c4Winner(newC4Board()), null);
  // Columna llena.
  const full = newC4Board();
  for (let i = 0; i < 6; i++) c4Drop(full, 0, i % 2 === 0 ? 'R' : 'Y');
  assert.equal(c4Drop(full, 0, 'R'), -1);
});

/* ---------------- damas ---------------- */

test('lote3: damas — tablero inicial, paso simple, captura y coronación', () => {
  const b = newDamasBoard();
  assert.equal(damasCount(b, 'b'), 12);
  assert.equal(damasCount(b, 'r'), 12);
  assert.equal(damasHasMove(b, 'b'), true);
  assert.equal(damasHasMove(b, 'r'), true);
  // Coordenadas.
  assert.deepEqual(parseDamasCoord('b3'), { r: 5, c: 1 });
  assert.deepEqual(parseDamasCoord('a1'), { r: 7, c: 0 });
  assert.equal(parseDamasCoord('z9'), null);
  assert.equal(parseDamasCoord('b3 c4'), null);
  // Paso simple de blancas (c3 -> b4: fila 5->4, col 2->1; las blancas están en c3, no en b3).
  const step = damasMove(b, { r: 5, c: 2 }, { r: 4, c: 1 }, 'b');
  assert.ok(!('error' in step));
  if (!('error' in step)) {
    assert.equal(step.board[4][1], 'b');
    assert.equal(step.captured, false);
  }
  // Hacia atrás no vale para el peón (tablero vacío con una sola blanca).
  const solo = newDamasBoard();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) solo[r][c] = null;
  solo[4][3] = 'b';
  const back = damasMove(solo, { r: 4, c: 3 }, { r: 5, c: 2 }, 'b');
  assert.ok('error' in back);
  // Ficha enemiga: no se puede mover.
  const enemy = damasMove(b, { r: 2, c: 1 }, { r: 3, c: 2 }, 'b');
  assert.ok('error' in enemy);
  // Captura: blanca en (4,3) salta roja en (3,2) a (2,1).
  const cap = newDamasBoard();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) cap[r][c] = null;
  cap[4][3] = 'b';
  cap[3][2] = 'r';
  const res = damasMove(cap, { r: 4, c: 3 }, { r: 2, c: 1 }, 'b');
  assert.ok(!('error' in res));
  if (!('error' in res)) {
    assert.equal(res.captured, true);
    assert.equal(res.board[3][2], null);
    assert.equal(res.board[2][1], 'b');
    assert.equal(damasCount(res.board, 'r'), 0);
  }
  // Coronación: blanca llega a la fila 0.
  const king = newDamasBoard();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) king[r][c] = null;
  king[1][2] = 'b';
  const crowned = damasMove(king, { r: 1, c: 2 }, { r: 0, c: 1 }, 'b');
  assert.ok(!('error' in crowned));
  if (!('error' in crowned)) assert.equal(crowned.board[0][1], 'B');
});

/* ---------------- batalla naval ---------------- */

test('lote3: naval — 17 casillas de barco y coordenadas válidas', () => {
  for (let i = 0; i < 20; i++) {
    const b = newNavalBoard();
    assert.equal(navalShipCells(b), 17, '5+4+3+3+2 = 17 casillas');
  }
  assert.deepEqual(parseNavalCoord('C4'), { r: 3, c: 2 });
  assert.deepEqual(parseNavalCoord('j10'), { r: 9, c: 9 });
  assert.deepEqual(parseNavalCoord('a1'), { r: 0, c: 0 });
  assert.equal(parseNavalCoord('K1'), null);
  assert.equal(parseNavalCoord('A11'), null);
  assert.equal(parseNavalCoord('C'), null);
});

/* ---------------- uno ---------------- */

test('lote3: uno — mazo de 108, jugabilidad y búsqueda de carta', () => {
  const deck = newUnoDeck();
  assert.equal(deck.length, 108);
  const wilds = deck.filter((c) => c.color === 'negro').length;
  assert.equal(wilds, 8);
  // Jugar por color, número o acción.
  assert.equal(unoPlayable({ color: 'rojo', kind: 'numero', value: 5 }, { color: 'azul', kind: 'numero', value: 5 }, 'azul'), true); // mismo número
  assert.equal(unoPlayable({ color: 'azul', kind: 'numero', value: 3 }, { color: 'azul', kind: 'numero', value: 5 }, 'azul'), true); // mismo color
  assert.equal(unoPlayable({ color: 'rojo', kind: 'salto' }, { color: 'azul', kind: 'salto' }, 'azul'), true); // misma acción
  assert.equal(unoPlayable({ color: 'rojo', kind: 'numero', value: 3 }, { color: 'azul', kind: 'numero', value: 5 }, 'azul'), false);
  assert.equal(unoPlayable({ color: 'negro', kind: 'comodin' }, { color: 'azul', kind: 'numero', value: 5 }, 'azul'), true);
  // Búsqueda por texto.
  const hand = [
    { color: 'rojo', kind: 'numero', value: 5 } as const,
    { color: 'verde', kind: '+2' } as const,
    { color: 'negro', kind: 'comodin' } as const,
    { color: 'negro', kind: '+4' } as const,
  ];
  assert.equal(unoFindCard(hand, 'rojo 5', 'azul')?.card.kind, 'numero');
  assert.equal(unoFindCard(hand, 'verde +2', 'azul')?.card.kind, '+2');
  assert.equal(unoFindCard(hand, 'verde 5', 'azul'), null); // no hay verde 5
  const wild = unoFindCard(hand, 'comodin rojo', 'azul');
  assert.equal(wild?.card.kind, 'comodin');
  assert.equal(wild?.chosenColor, 'rojo');
  const plus4 = unoFindCard(hand, 'comodin +4', 'azul');
  assert.equal(plus4?.card.kind, '+4');
  assert.equal(unoFindCard(hand, 'azul salto', 'azul'), null);
});

/* ---------------- mayor/menor, adivina, mates ---------------- */

test('lote3: mayor o menor y adivina — resultados y pistas', () => {
  assert.equal(higherLowerResult(5, 8, 'mayor'), 'win');
  assert.equal(higherLowerResult(5, 8, 'menor'), 'lose');
  assert.equal(higherLowerResult(5, 3, 'menor'), 'win');
  assert.equal(higherLowerResult(5, 5, 'mayor'), 'tie');
  assert.equal(higherLowerResult(5, 5, 'menor'), 'tie');
  assert.equal(adivinaHint(42, 30), 'mayor');
  assert.equal(adivinaHint(42, 50), 'menor');
  assert.equal(adivinaHint(42, 42), 'acierto');
  for (let i = 0; i < 50; i++) {
    const c = drawCard();
    assert.ok(c >= 1 && c <= 13);
  }
  for (let i = 0; i < 100; i++) {
    const q = randomMathQuestion();
    const m = q.text.match(/^(\d+) ([+×\-÷]) (\d+)$/);
    assert.ok(m, `Pregunta con formato raro: ${q.text}`);
    const [, a, op, b] = m!;
    const expected = op === '+' ? Number(a) + Number(b) : op === '-' ? Number(a) - Number(b) : op === '×' ? Number(a) * Number(b) : Number(a) / Number(b);
    assert.equal(q.answer, expected);
  }
});

test('lote3: anagrama y completa — el desorden cambia la palabra y la máscara oculta letras', () => {
  for (let i = 0; i < 30; i++) {
    const s = scrambleWord('tacos');
    assert.equal(s.length, 5);
    assert.equal([...s].sort().join(''), 'acost');
    assert.notEqual(s, 'tacos');
  }
  for (let i = 0; i < 30; i++) {
    const m = maskWord('guitarra');
    assert.ok(m.includes('_'), 'La máscara debe ocultar al menos una letra');
    assert.equal(m.replace(/ /g, '').length, 8);
  }
  assert.equal(normalizeAnswer('Tácos!'), 'tacos');
});

/* ---------------- mafia / impostor / distinto / duelo ---------------- */

test('lote3: mafia — reparto de roles por tamaño de grupo', () => {
  for (const n of [4, 5, 8, 12, 15]) {
    const roles = mafiaRoles(n);
    assert.equal(roles.length, n);
    assert.equal(roles.filter((r) => r === 'mafia').length, Math.max(1, Math.floor(n / 4)));
    assert.equal(roles.filter((r) => r === 'doctor').length, 1);
    assert.equal(roles.filter((r) => r === 'detective').length, 1);
  }
});

test('lote3: distinto y duelo — coordenadas y rangos', () => {
  for (let i = 0; i < 20; i++) {
    const t = distintoTarget();
    assert.ok(t.row >= 0 && t.row < 5 && t.col >= 0 && t.col < 5);
    assert.equal(t.label, `${String.fromCharCode(65 + t.col)}${t.row + 1}`);
  }
  assert.deepEqual(parseDistintoCoord('C3'), { row: 2, col: 2 });
  assert.deepEqual(parseDistintoCoord('e5'), { row: 4, col: 4 });
  assert.equal(parseDistintoCoord('F1'), null);
  assert.equal(parseDistintoCoord('A6'), null);
  for (let i = 0; i < 100; i++) {
    const d = dueloDamage();
    assert.ok(d >= 8 && d <= 22, `Daño fuera de rango: ${d}`);
    const h = dueloHeal();
    assert.ok(h >= 8 && h <= 18, `Cura fuera de rango: ${h}`);
  }
});

/* ---------------- tableros con sharp ---------------- */

test('lote3: tableros — sharp genera PNG válidos (ttt, c4, damas, naval, distinto)', async () => {
  const ttt = await renderTtt(['X', 'O', null, null, 'X', null, null, null, 'O']);
  assert.ok(ttt.subarray(0, 8).equals(PNG_MAGIC), 'ttt no es PNG');
  const c4 = await renderC4(newC4Board());
  assert.ok(c4.subarray(0, 8).equals(PNG_MAGIC), 'c4 no es PNG');
  const damas = await renderDamas(newDamasBoard());
  assert.ok(damas.subarray(0, 8).equals(PNG_MAGIC), 'damas no es PNG');
  const empty: ('hit' | 'miss')[][] = Array.from({ length: 10 }, () => Array(10).fill(undefined as unknown as 'hit' | 'miss'));
  const naval = await renderNaval(newNavalBoard(), empty, empty);
  assert.ok(naval.subarray(0, 8).equals(PNG_MAGIC), 'naval no es PNG');
  const distinto = await renderDistinto({ row: 2, col: 2 }, true);
  assert.ok(distinto.subarray(0, 8).equals(PNG_MAGIC), 'distinto no es PNG');
});

test('lote3: adivinapj — la carta pixelada es un PNG distinto al original', async () => {
  const ch = randomCharacter();
  const card = await renderCard(ch);
  assert.ok(card.subarray(0, 8).equals(PNG_MAGIC), 'carta no es PNG');
  const pix = await pixelateImage(card, 14);
  assert.ok(pix.subarray(0, 8).equals(PNG_MAGIC), 'pixelada no es PNG');
  assert.ok(!pix.equals(card), 'La imagen pixelada debe diferir de la original');
});

/* ---------------- sesiones en SQLite ---------------- */

test('lote3: sesiones de juego — guardar, leer, expirar y limpiar', () => {
  const { db, dir } = tmpDb();
  try {
    assert.equal(getGameSession(db, 'g1@g.us', 'ttt'), null);
    saveGameSession(db, 'g1@g.us', 'ttt', JSON.stringify({ players: ['a', 'b'] }));
    const row = getGameSession(db, 'g1@g.us', 'ttt');
    assert.ok(row);
    assert.equal(JSON.parse(row.state).players[0], 'a');
    assert.equal(listGameSessions(db, 'g1@g.us').length, 1);
    // Expiración: TTL de trivia es 5 min.
    assert.equal(gameTtl('trivia'), 5 * 60_000);
    assert.equal(gameTtl('mafia'), 30 * 60_000);
    const expired = getGameSession(db, 'g1@g.us', 'ttt', Date.now() + 11 * 60_000);
    assert.equal(expired, null, 'La sesión debió expirar');
    assert.equal(listGameSessions(db, 'g1@g.us').length, 0);
    // Limpiar explícito.
    saveGameSession(db, 'g1@g.us', 'c4', '{}');
    clearGameSession(db, 'g1@g.us', 'c4');
    assert.equal(getGameSession(db, 'g1@g.us', 'c4'), null);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lote3: invitaciones — crear, buscar por rival y borrar', () => {
  const { db, dir } = tmpDb();
  try {
    assert.equal(getPendingInviteFor(db, 'g1@g.us', 'rival@s.whatsapp.net'), null);
    const id = createGameInvite(db, 'g1@g.us', 'ttt', 'retador@s.whatsapp.net', 'rival@s.whatsapp.net');
    assert.ok(id > 0);
    const inv = getPendingInviteFor(db, 'g1@g.us', 'rival@s.whatsapp.net');
    assert.ok(inv);
    assert.equal(inv?.kind, 'ttt');
    assert.equal(inv?.challenger, 'retador@s.whatsapp.net');
    // Expirada a los 6 minutos.
    assert.equal(getPendingInviteFor(db, 'g1@g.us', 'rival@s.whatsapp.net', Date.now() + 6 * 60_000), null);
    deleteGameInvite(db, id);
    assert.equal(getPendingInviteFor(db, 'g1@g.us', 'rival@s.whatsapp.net'), null);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------- registro de comandos ---------------- */

test('lote3: los 20 comandos nuevos están registrados, sin alias con punto (total actualizado por la auditoría enxuta: 309)', () => {
  registerAllCommands();
  const expected: [string, string][] = [
    ['trivia', 'juegos'],
    ['respuesta', 'juegos'],
    ['uno', 'juegos'],
    ['ttt', 'juegos'],
    ['c4', 'juegos'],
    ['damas', 'juegos'],
    ['duelo', 'juegos'],
    ['aceptar', 'juegos'],
    ['rendirse', 'juegos'],
    ['mayormenor', 'juegos'],
    ['adivina', 'juegos'],
    ['naval', 'juegos'],
    ['impostor', 'juegos'],
    ['mafia', 'juegos'],
    ['triviagrupo', 'juegos'],
    ['anagrama', 'juegos'],
    ['mates', 'juegos'],
    ['distinto', 'juegos'],
    ['completa', 'juegos'],
    ['adivinapj', 'juegos'],
  ];
  for (const [name, category] of expected) {
    const cmd = getCommand(name);
    assert.ok(cmd, `/${name} no registrado`);
    assert.equal(cmd?.category, category, `/${name} en categoría incorrecta`);
    assert.ok((cmd?.usage.length ?? 0) > 1, `/${name} sin uso`);
    assert.ok(!name.includes('.'), `/${name} no debe contener punto`);
    for (const alias of cmd?.aliases ?? []) {
      assert.ok(!alias.includes('.'), `alias con punto prohibido en /${name}: ${alias}`);
    }
  }
  // /ppt sigue existiendo y /jugada fue removido en la auditoría enxuta:
  // /ppt es el único piedra-papel-tijera contra el bot.
  assert.ok(getCommand('ppt'), '/ppt debe seguir existiendo');
  assert.equal(getCommand('jugada'), undefined, '/jugada fue removido (duplicado de /ppt)');
  // /adivinanza sigue existiendo y /adivina es otro comando.
  assert.ok(getCommand('adivinanza'), '/adivinanza debe seguir existiendo');
  assert.notEqual(getCommand('adivina'), getCommand('adivinanza'));
  assert.equal(commandCount(), 309, `Se esperaban 309 comandos, hay ${commandCount()}`);
});
