import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  openDatabase,
  claimCooldown,
  getVault,
  addVault,
  incrementCounter,
  saveBlackjack,
  getBlackjack,
  clearBlackjack,
} from '../src/database';
import { calculate, formatResult } from '../src/utils/calc';
import { detectPlatform, isUrl, pickFormat, type YtInfo } from '../src/media/ytdlp';
import { parseTime, formatTime } from '../src/media/editor';
import {
  evaluateRoulette,
  rouletteColor,
  blackjackValue,
  resolveBlackjack,
  dealerPlay,
  newDeck,
  cardLabel,
  formatHand,
  hangmanGuess,
  hangmanWon,
  hangmanLost,
  hangmanDisplay,
  HANGMAN_MAX_WRONG,
  wordleEvaluate,
  wordleWordForDay,
  type HangmanState,
} from '../src/social/games';
import { registerAllCommands, listCommands, getCommand, parseCommand, commandCount } from '../src/commands';

function tempDb(): ReturnType<typeof openDatabase> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-fma-test-'));
  return openDatabase(dir);
}

/* ---------------- calculadora ---------------- */

test('calcular: operaciones básicas y precedencia', () => {
  assert.equal(calculate('2+3*4'), 14);
  assert.equal(calculate('(2+3)*4'), 20);
  assert.equal(calculate('10/4'), 2.5);
  assert.equal(calculate('10%3'), 1);
  assert.equal(calculate('2^10'), 1024);
  assert.equal(calculate('-5+3'), -2);
  assert.equal(calculate('2.5*4'), 10);
  assert.equal(calculate('((1+2)*(3+4))/7'), 3);
  assert.equal(formatResult(2.5000001), '2.5');
});

test('calcular: rechaza división entre cero y caracteres raros', () => {
  assert.throws(() => calculate('1/0'), /cero/);
  assert.throws(() => calculate('2+foo'), /Solo números/);
  assert.throws(() => calculate('process.exit()'), /Solo números/);
  assert.throws(() => calculate('(2+3'), /paréntesis/);
  assert.throws(() => calculate(''), /vacía/);
});

/* ---------------- ruleta y blackjack ---------------- */

test('ruleta: colores y pagos', () => {
  assert.equal(rouletteColor(0), 'verde');
  assert.equal(rouletteColor(7), 'rojo');
  assert.equal(rouletteColor(8), 'negro');
  assert.deepEqual(evaluateRoulette(7, 'rojo', 50), { win: true, payout: 100, color: 'rojo' });
  assert.deepEqual(evaluateRoulette(8, 'rojo', 50), { win: false, payout: 0, color: 'negro' });
  assert.deepEqual(evaluateRoulette(0, 'verde', 10), { win: true, payout: 140, color: 'verde' });
  assert.deepEqual(evaluateRoulette(0, 'negro', 10), { win: false, payout: 0, color: 'verde' });
});

test('blackjack: valor de manos con ases', () => {
  assert.equal(blackjackValue([0, 12]), 21); // A♠ K♠
  assert.equal(blackjackValue([0, 13, 8]), 21); // A♠ A♥ 9♠
  assert.equal(blackjackValue([0, 8]), 20); // A♠ 9♠
  assert.equal(blackjackValue([9, 22, 4]), 25); // 10♠ 10♥ 5♠
  assert.equal(blackjackValue([0, 4, 17]), 21); // A♠ 5♠ 5♥
});

test('blackjack: resolución de partidas', () => {
  assert.equal(resolveBlackjack([0, 12], [9, 8]), 'blackjack');
  assert.equal(resolveBlackjack([0, 12], [0, 11]), 'push');
  assert.equal(resolveBlackjack([9, 8], [9, 8, 4]), 'win');
  assert.equal(resolveBlackjack([9, 8, 4], [9, 8]), 'lose');
  assert.equal(resolveBlackjack([9, 8], [9, 8]), 'push');
  assert.equal(resolveBlackjack([9, 7], [9, 8]), 'lose');
});

test('blackjack: el mazo tiene 52 cartas y el crupier se planta en 17', () => {
  const deck = newDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck).size, 52);
  const { hand } = dealerPlay([9, 5], [9, 9, 4]);
  assert.equal(blackjackValue(hand), 21);
  const stand = dealerPlay([9, 6], [9]);
  assert.deepEqual(stand.hand, [9, 6]);
});

test('blackjack: cartas con palo en emoji', () => {
  assert.equal(cardLabel(0), 'A♠');
  assert.equal(cardLabel(13), 'A♥');
  assert.equal(cardLabel(26), 'A♦');
  assert.equal(cardLabel(39), 'A♣');
  assert.equal(cardLabel(12), 'K♠');
  assert.equal(cardLabel(51), 'K♣');
  assert.equal(cardLabel(22), '10♥');
  assert.equal(formatHand([0, 12]), 'A♠ K♠');
});

test('blackjack: guardar, leer y borrar partida', () => {
  const db = tempDb();
  const u = '5210000000020@s.whatsapp.net';
  assert.equal(getBlackjack(db, u), null);
  saveBlackjack(db, u, '{"bet":50}', Date.now() + 300_000);
  const saved = getBlackjack(db, u);
  assert.ok(saved);
  assert.equal(saved?.state, '{"bet":50}');
  clearBlackjack(db, u);
  assert.equal(getBlackjack(db, u), null);
  db.close();
});

/* ---------------- cooldowns, bóveda y contador ---------------- */

test('cooldown genérico: bloquea dentro del plazo y libera después', () => {
  const db = tempDb();
  const t0 = 3_000_000_000_000;
  assert.equal(claimCooldown(db, 'trabajar:u1', 20 * 60 * 1000, t0).ok, true);
  const blocked = claimCooldown(db, 'trabajar:u1', 20 * 60 * 1000, t0 + 60_000);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.nextAt, t0 + 20 * 60 * 1000);
  // Otra clave no está bloqueada.
  assert.equal(claimCooldown(db, 'pescar:u1', 4 * 60 * 1000, t0 + 60_000).ok, true);
  assert.equal(claimCooldown(db, 'trabajar:u1', 20 * 60 * 1000, t0 + 20 * 60 * 1000 + 1).ok, true);
  db.close();
});

test('bóveda: guardar y sacar sin bajar de 0', () => {
  const db = tempDb();
  const u = '5210000000021@s.whatsapp.net';
  assert.equal(getVault(db, u), 0);
  assert.equal(addVault(db, u, 100), 100);
  assert.equal(addVault(db, u, -40), 60);
  assert.equal(addVault(db, u, -999), 0);
  db.close();
});

test('contador global: suma 1 por llamada', () => {
  const db = tempDb();
  assert.equal(incrementCounter(db, 'global'), 1);
  assert.equal(incrementCounter(db, 'global'), 2);
  assert.equal(incrementCounter(db, 'global'), 3);
  assert.equal(incrementCounter(db, 'otro'), 1);
  db.close();
});

/* ---------------- yt-dlp: funciones puras ---------------- */

test('detectar plataforma de enlaces', () => {
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=abc'), 'youtube');
  assert.equal(detectPlatform('https://youtu.be/abc'), 'youtube');
  assert.equal(detectPlatform('https://www.tiktok.com/@x/video/123'), 'tiktok');
  assert.equal(detectPlatform('https://www.instagram.com/reel/abc/'), 'instagram');
  assert.equal(detectPlatform('https://x.com/user/status/123'), 'twitter');
  assert.equal(detectPlatform('https://twitter.com/user/status/123'), 'twitter');
  assert.equal(detectPlatform('https://example.com/video'), null);
  assert.equal(isUrl('https://youtu.be/abc'), true);
  assert.equal(isUrl('hola grupo'), false);
});

test('pickFormat: TikTok prefiere download_addr (sin marca de agua)', () => {
  const info: YtInfo = {
    id: 'x',
    title: 't',
    extractor: 'TikTok',
    formats: [
      { format_id: 'play_addr-0', height: 720, filesize: 30_000_000, vcodec: 'avc1', acodec: 'mp4a' },
      { format_id: 'download_addr-0', height: 720, filesize: 25_000_000, vcodec: 'avc1', acodec: 'mp4a' },
      { format_id: 'download_addr-1', height: 480, filesize: 10_000_000, vcodec: 'avc1', acodec: 'mp4a' },
    ],
  };
  assert.equal(pickFormat(info, 50_000_000, 720), 'download_addr-0');
  // Si el sin marca de 720 no cabe, baja al sin marca de 480 antes que al con marca.
  assert.equal(pickFormat(info, 20_000_000, 720), 'download_addr-1');
  const onlyWatermarked: YtInfo = {
    id: 'x',
    title: 't',
    extractor: 'TikTok',
    formats: [
      { format_id: 'play_addr-0', height: 720, filesize: 30_000_000, vcodec: 'avc1', acodec: 'mp4a' },
    ],
  };
  assert.equal(pickFormat(onlyWatermarked, 50_000_000, 720), 'play_addr-0');
});

/* ---------------- editor de medios: tiempos ---------------- */

test('parseTime y formatTime', () => {
  assert.equal(parseTime('10'), 10);
  assert.equal(parseTime('0:10'), 10);
  assert.equal(parseTime('1:05'), 65);
  assert.equal(parseTime('2:30.5'), 150.5);
  assert.equal(parseTime('hola'), null);
  assert.equal(parseTime('1:99'), null);
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(5), '0:05');
});

/* ---------------- ahorcado y wordle ---------------- */

test('ahorcado: aciertos, fallos, repetidas y victoria', () => {
  const state: HangmanState = { word: 'tacos', guessed: [], wrong: 0, startedBy: 'u' };
  assert.equal(hangmanGuess(state, 't'), 'hit');
  assert.equal(hangmanGuess(state, 't'), 'repeat');
  assert.equal(hangmanGuess(state, 'z'), 'miss');
  assert.equal(state.wrong, 1);
  assert.equal(hangmanGuess(state, '1'), 'invalid');
  assert.equal(hangmanDisplay(state), 't _ _ _ _');
  assert.equal(hangmanWon(state), false);
  for (const l of ['a', 'c', 'o', 's']) hangmanGuess(state, l);
  assert.equal(hangmanWon(state), true);
  const lost: HangmanState = { word: 'sol', guessed: [], wrong: 0, startedBy: 'u' };
  for (const l of ['a', 'b', 'c', 'd', 'e', 'f']) hangmanGuess(lost, l);
  assert.equal(hangmanLost(lost), true);
  assert.equal(HANGMAN_MAX_WRONG, 6);
});

test('wordle: evaluación con duplicados', () => {
  assert.equal(wordleEvaluate('tacos', 'tacos'), '🟩🟩🟩🟩🟩');
  assert.equal(wordleEvaluate('xxxxx', 'tacos'), '⬜⬜⬜⬜⬜');
  // Duplicados: la respuesta tiene una sola 'a' y ya está en verde en la posición 1.
  assert.equal(wordleEvaluate('aabaa', 'tacos'), '⬜🟩⬜⬜⬜');
  const w1 = wordleWordForDay(new Date('2026-12-23T12:00:00-06:00'));
  const w2 = wordleWordForDay(new Date('2026-12-23T20:00:00-06:00'));
  assert.equal(w1, w2);
  assert.equal(w1.length, 5);
});

/* ---------------- registro: nuevos comandos y SIN prefijo '.' ---------------- */

test('comandos FMA registrados con categoría y uso', () => {
  registerAllCommands();
  const expected: [string, string][] = [
    ['play', 'musica'],
    ['ytvideo', 'musica'],
    ['sapro', 'descargas'],
    ['tt', 'descargas'],
    ['ig', 'descargas'],
    ['tw', 'descargas'],
    ['yt', 'descargas'],
    ['sinfranjas', 'utilidades'],
    ['volumen', 'utilidades'],
    ['cortar', 'utilidades'],
    ['tomp3', 'utilidades'],
    ['tomp4', 'utilidades'],
    ['quality', 'utilidades'],
    ['calcular', 'utilidades'],
    ['hora', 'utilidades'],
    ['formato', 'utilidades'],
    ['contador', 'utilidades'],
    ['trabajar', 'economia'],
    ['crimen', 'economia'],
    ['robar', 'economia'],
    ['mendigar', 'economia'],
    ['cazar', 'economia'],
    ['minar', 'economia'],
    ['hackear', 'economia'],
    ['streamear', 'economia'],
    ['pescar', 'economia'],
    ['aventura', 'economia'],
    ['apostar', 'economia'],
    ['transferir', 'economia'],
    ['banco', 'economia'],
    ['depositar', 'economia'],
    ['retirar', 'economia'],
    ['ruleta', 'economia'],
    ['blackjack', 'economia'],
    ['bj', 'economia'],
    ['economia', 'economia'],
    ['registro', 'economia'],
    ['prostituirse', 'economia'],
    ['tienda', 'economia'],
    ['comprar', 'economia'],
    ['inventario', 'economia'],
    ['usar', 'economia'],
    ['ranking', 'social'],
    ['editarperfil', 'general'],
    ['setfondo', 'general'],
    ['setcolor', 'general'],
    ['setbio', 'general'],
    ['ahorcado', 'juegos'],
    ['wordle', 'juegos'],
  ];
  for (const [name, category] of expected) {
    const cmd = getCommand(name);
    assert.ok(cmd, `/${name} no registrado`);
    assert.equal(cmd?.category, category, `/${name} en categoría incorrecta`);
    assert.ok((cmd?.usage.length ?? 0) > 1, `/${name} sin uso`);
  }
  // Alias con slash, nunca con punto.
  assert.equal(getCommand('song')?.name, 'play');
  assert.equal(getCommand('cancion')?.name, 'play');
  assert.equal(getCommand('ytmp3')?.name, 'play');
  assert.equal(getCommand('video')?.name, 'ytvideo');
  assert.equal(getCommand('stickerpro')?.name, 'sapro');
  assert.equal(getCommand('tiktok')?.name, 'tt');
  assert.equal(getCommand('instagram')?.name, 'ig');
  assert.equal(getCommand('twitter')?.name, 'tw');
  assert.equal(getCommand('youtube')?.name, 'yt');
  assert.equal(getCommand('calc')?.name, 'calcular');
  assert.equal(getCommand('slots')?.name, 'tragamonedas');
  assert.ok(commandCount() >= 90, `Se esperaban 90+ comandos, hay ${commandCount()}`);
});

test('NINGÚN comando ni alias usa el prefijo punto: CHAKA BOT solo responde a /', () => {
  registerAllCommands();
  for (const cmd of listCommands()) {
    assert.ok(!cmd.name.startsWith('.'), `/${cmd.name} no debe empezar con punto`);
    assert.ok(!cmd.name.includes('.'), `/${cmd.name} no debe contener punto`);
    for (const alias of cmd.aliases ?? []) {
      assert.ok(!alias.startsWith('.'), `alias .${alias} prohibido en /${cmd.name}`);
      assert.ok(!alias.includes('.'), `alias con punto prohibido en /${cmd.name}: ${alias}`);
    }
  }
  // El parser con prefijo '/' ignora los mensajes que empiezan con '.'.
  assert.equal(parseCommand('.play luis miguel', '/'), null);
  assert.equal(parseCommand('.sapro https://tiktok.com/x', '/'), null);
  assert.equal(parseCommand('.tt https://tiktok.com/x', '/'), null);
  assert.ok(parseCommand('/play luis miguel', '/'));
  assert.equal(parseCommand('/play luis miguel', '/')?.name, 'play');
});
