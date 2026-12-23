/**
 * Lote B — Juegos visuales y cortos.
 *
 * La ruleta genera una imagen PNG válida con el número ganador destacado;
 * los tableros son compactos con emoji y los resultados caben en 1-3 líneas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { renderRoulette, renderRouletteBase, rouletteResultCaption, ROULETTE_WHEEL_ORDER } from '../src/media/roulette';
import { cardLabel, formatHand, hangmanStage, wordleGrid, wordleEvaluate } from '../src/social/games';
import { tttText, c4Text, damasText, unoCardShort, unoHandCompact, newC4Board, newDamasBoard } from '../src/social/minigames';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(buf: Buffer): boolean {
  return buf.length > 1000 && buf.subarray(0, 8).equals(PNG_MAGIC);
}

/* ---------------- ruleta ---------------- */

test('loteB ruleta: orden europeo completo (0-36, sin repetidos)', () => {
  assert.equal(ROULETTE_WHEEL_ORDER.length, 37);
  assert.deepEqual([...ROULETTE_WHEEL_ORDER].sort((a, b) => a - b), Array.from({ length: 37 }, (_, i) => i));
});

test('loteB ruleta: genera PNG válido con el número ganador (rojo 23)', async () => {
  const img = await renderRoulette(23);
  assert.ok(isPng(img), 'la ruleta debe ser un PNG no vacío');
});

test('loteB ruleta: genera PNG válido para el 0 (verde)', async () => {
  const img = await renderRoulette(0);
  assert.ok(isPng(img));
});

test('loteB ruleta: rueda base sin ganador también es PNG válido', async () => {
  const img = await renderRouletteBase();
  assert.ok(isPng(img));
});

test('loteB ruleta: rechaza números fuera del 0-36', async () => {
  await assert.rejects(() => renderRoulette(37), /inválido/);
  await assert.rejects(() => renderRoulette(-1), /inválido/);
});

test('loteB ruleta: asset estático en assets/roleta.png es un PNG válido', () => {
  const file = path.join(process.cwd(), 'assets', 'roleta.png');
  assert.ok(fs.existsSync(file), 'falta assets/roleta.png (generar con scripts/make-roulette-asset.mjs)');
  assert.ok(isPng(fs.readFileSync(file)));
});

test('loteB ruleta: resultado corto, 2 líneas como máximo', () => {
  const win = rouletteResultCaption(23, 'rojo', true, 100, 50, 150);
  assert.equal(win.split('\n').length, 2);
  assert.match(win, /23/);
  assert.match(win, /ganaste \*100 créditos\*/);
  assert.match(win, /Saldo: 150/);

  const lose = rouletteResultCaption(8, 'negro', false, 0, 50, 100);
  assert.equal(lose.split('\n').length, 2);
  assert.match(lose, /perdiste \*50 créditos\*/);
  assert.match(lose, /Saldo: 100/);

  const green = rouletteResultCaption(0, 'verde', true, 140, 10, 200);
  assert.match(green, /🟢 verde/);
  assert.match(green, /ganaste \*140 créditos\*/);
});

/* ---------------- tableros compactos con emoji ---------------- */

test('loteB ttt: tablero emoji de 3 líneas, sin pared de texto', () => {
  const board = tttText(['X', null, 'O', null, 'X', null, null, null, null]);
  assert.equal(board.split('\n').length, 3);
  assert.match(board, /❌/);
  assert.match(board, /⭕/);
  assert.match(board, /2️⃣/);
  assert.doesNotMatch(board, /X|O/);
});

test('loteB c4: tablero emoji con fila de columnas', () => {
  const board = newC4Board();
  board[5][0] = 'R';
  board[5][1] = 'Y';
  const text = c4Text(board);
  assert.equal(text.split('\n').length, 7);
  assert.match(text, /🔴/);
  assert.match(text, /🟡/);
  assert.match(text, /1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣/);
});

test('loteB damas: tablero emoji con coordenadas', () => {
  const text = damasText(newDamasBoard());
  assert.equal(text.split('\n').length, 9);
  assert.match(text, /⚪/);
  assert.match(text, /⚫/);
  assert.match(text, /a b c d e f g h/);
});

/* ---------------- uno compacto ---------------- */

test('loteB uno: cartas cortas con emoji y mano en una sola línea', () => {
  assert.equal(unoCardShort({ color: 'rojo', kind: 'numero', value: 5 }), '🔴5');
  assert.equal(unoCardShort({ color: 'azul', kind: '+2' }), '🔵+2');
  assert.equal(unoCardShort({ color: 'verde', kind: 'salto' }), '🟢⊘');
  assert.equal(unoCardShort({ color: 'negro', kind: 'comodin' }), '🌈');
  assert.equal(unoCardShort({ color: 'negro', kind: '+4' }), '🌈+4');
  const hand = unoHandCompact([
    { color: 'rojo', kind: 'numero', value: 5 },
    { color: 'azul', kind: '+2' },
    { color: 'verde', kind: 'numero', value: 9 },
  ]);
  assert.equal(hand, '1.🔴5  2.🔵+2  3.🟢9');
  assert.doesNotMatch(hand, /\n/);
});

/* ---------------- ahorcado compacto ---------------- */

test('loteB ahorcado: dibujo compacto con emoji, 7 etapas distintas', () => {
  const stages = [0, 1, 2, 3, 4, 5, 6].map((w) => hangmanStage(w));
  assert.equal(new Set(stages).size, 7);
  for (const s of stages) {
    assert.ok(s.split('\n').length <= 6, `etapa con más de 6 líneas: ${JSON.stringify(s)}`);
  }
  assert.doesNotMatch(stages[0], /😶|💀/);
  assert.match(stages[1], /😶/);
  assert.match(stages[6], /💀/);
});

/* ---------------- wordle ---------------- */

test('loteB wordle: cuadrícula con 🟩🟨⬛, una línea por intento', () => {
  assert.equal(wordleEvaluate('tacos', 'tacos'), '🟩🟩🟩🟩🟩');
  const grid = wordleGrid(['tacos', 'perro'], 'tacos');
  assert.equal(grid.split('\n').length, 2);
  assert.match(grid, /^🟩🟩🟩🟩🟩  TACOS$/m);
  assert.match(grid, /⬜/);
});

/* ---------------- blackjack con palos ---------------- */

test('loteB blackjack: cartas con palo en emoji', () => {
  assert.equal(cardLabel(0), 'A♠');
  assert.equal(cardLabel(13), 'A♥');
  assert.equal(cardLabel(26), 'A♦');
  assert.equal(cardLabel(39), 'A♣');
  assert.equal(cardLabel(51), 'K♣');
  assert.equal(formatHand([0, 25]), 'A♠ K♥');
});
