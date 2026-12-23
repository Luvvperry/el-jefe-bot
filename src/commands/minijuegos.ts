/**
 * Lote 3 — Minijuegos en el chat (FMA → EL JEFE).
 *
 * Todos con prefijo `/` (nunca `.`), sin límites diarios, en español mexicano.
 * Estado en SQLite (tabla game_sessions, una por grupo y tipo) con expiración
 * (5-10 min sin jugada, 30 min la mafia). Tableros en imagen con sharp
 * (ttt, c4, damas, naval, distinto, adivinapj); el resto es texto.
 *
 * Reglas: un jugador solo entra en una partida competitiva a la vez por grupo.
 * Los juegos rápidos (trivia, anagrama, completa, mates, adivinapj, adivina)
 * se responden en el chat y cualquiera puede contestar.
 */
import type { CommandContext, CommandDef } from '../types';
import {
  getGameSession,
  saveGameSession,
  clearGameSession,
  listGameSessions,
  listGameSessionsByKind,
  createGameInvite,
  getPendingInviteFor,
  deleteGameInvite,
  deleteInvitesBetween,
  getCredits,
  addCredits,
  addXp,
  logTransaction,
} from '../database';
import type Database from 'better-sqlite3';
import {
  randomTrivia,
  checkTriviaAnswer,
  normalizePptMove,
  normalizeAnswer,
  tttWinner,
  tttPlay,
  tttText,
  newC4Board,
  c4Drop,
  c4Winner,
  c4Text,
  newDamasBoard,
  parseDamasCoord,
  damasCoordName,
  damasMove,
  damasCount,
  damasHasMove,
  damasText,
  newNavalBoard,
  parseNavalCoord,
  newUnoDeck,
  unoCardLabel,
  unoCardEmoji,
  unoPlayable,
  unoFindCard,
  drawCard,
  cardName,
  higherLowerResult,
  adivinaHint,
  WORD_BANK,
  scrambleWord,
  maskWord,
  randomMathQuestion,
  impostorWords,
  mafiaRoles,
  distintoTarget,
  parseDistintoCoord,
  dueloDamage,
  dueloHeal,
  shuffle,
  type TttBoard,
  type C4Cell,
  type DamasBoard,
  type UnoCard,
  type UnoColor,
  type TriviaQuestion,
} from '../social/minigames';
import { jugarPpt } from '../social/games';
import { renderTtt, renderC4, renderDamas, renderNaval, renderDistinto, pixelateImage } from '../media/boards';
import { renderCard } from '../cards/render';
import { randomCharacter } from '../data/characters';

const short = (jid: string): string => `@${jid.split('@')[0]}`;

/* ---------------- helpers de estado ---------------- */

interface BaseState {
  players: string[];
}

function load<T extends BaseState>(db: Database.Database, groupId: string, kind: string): T | null {
  const row = getGameSession(db, groupId, kind);
  if (!row) return null;
  try {
    return JSON.parse(row.state) as T;
  } catch {
    clearGameSession(db, groupId, kind);
    return null;
  }
}

function save(db: Database.Database, groupId: string, kind: string, state: unknown): void {
  saveGameSession(db, groupId, kind, JSON.stringify(state));
}

/** ¿El jugador ya está en otra partida competitiva de este grupo? */
function playerBusy(db: Database.Database, groupId: string, jid: string, ignoreKind?: string): string | null {
  for (const s of listGameSessions(db, groupId)) {
    if (ignoreKind && s.kind === ignoreKind) continue;
    try {
      const st = JSON.parse(s.state) as BaseState;
      if (Array.isArray(st.players) && st.players.includes(jid)) return s.kind;
    } catch {
      /* estado roto, se ignora */
    }
  }
  return null;
}

function award(db: Database.Database, jid: string, groupId: string | null, credits: number, xp: number, why: string): number {
  const balance = addCredits(db, jid, credits);
  if (xp > 0) addXp(db, jid, xp);
  if (credits !== 0) logTransaction(db, jid, groupId, credits > 0 ? 'ganancia' : 'gasto', credits, why);
  return balance;
}

async function sendImage(ctx: CommandContext, img: Buffer, caption: string): Promise<void> {
  await ctx.sock.sendMessage(ctx.chatId, { image: img, caption }, { quoted: ctx.msg });
}

async function dm(ctx: CommandContext, jid: string, text: string): Promise<boolean> {
  try {
    await ctx.sock.sendMessage(jid, { text });
    return true;
  } catch {
    return false;
  }
}

/* ---------------- estados ---------------- */

interface TriviaState extends BaseState {
  qIndex: number;
  question: TriviaQuestion;
  startedBy: string;
}

interface TriviaGrupoState extends BaseState {
  round: number;
  totalRounds: number;
  scores: Record<string, number>;
  used: number[];
  qIndex: number;
  question: TriviaQuestion;
}

interface AdivinaState extends BaseState {
  secret: number;
  triesLeft: number;
  guesses: number[];
}

interface WordState extends BaseState {
  word: string;
  shown: string;
}

interface MatesState extends BaseState {
  round: number;
  totalRounds: number;
  scores: Record<string, number>;
  qText: string;
  qAnswer: number;
}

interface MayorMenorState extends BaseState {
  card: number;
  bet: number;
}

interface AdivinaPjState extends BaseState {
  characterId: string;
  characterName: string;
  firstName: string;
}

interface DistintoState extends BaseState {
  targetLabel: string;
  target: { row: number; col: number };
  shape: boolean;
}

interface UnoState extends BaseState {
  status: 'lobby' | 'playing';
  creator: string;
  hands: Record<string, UnoCard[]>;
  deck: UnoCard[];
  discard: UnoCard[];
  activeColor: UnoColor;
  turnIdx: number;
  direction: 1 | -1;
  pendingDraw: number;
  pendingFor: string | null;
}

interface TttState extends BaseState {
  board: TttBoard;
  turn: 'X' | 'O';
  marks: Record<string, 'X' | 'O'>;
}

interface C4State extends BaseState {
  board: C4Cell[][];
  turn: 'R' | 'Y';
  marks: Record<string, 'R' | 'Y'>;
}

interface DamasState extends BaseState {
  board: DamasBoard;
  turn: 'b' | 'r';
  marks: Record<string, 'b' | 'r'>;
}

interface NavalState extends BaseState {
  ships: Record<string, boolean[][]>;
  shots: Record<string, ('hit' | 'miss')[][]>; // tiros hechos POR ese jugador
  turnIdx: number;
}

interface DueloState extends BaseState {
  hp: Record<string, number>;
  defending: Record<string, boolean>;
  turnIdx: number;
  pot: number;
}

interface ImpostorState extends BaseState {
  status: 'lobby' | 'playing';
  creator: string;
  impostor: string | null;
  crewWord: string | null;
  impostorWord: string | null;
  votes: Record<string, string>;
}

type MafiaRole = 'mafia' | 'doctor' | 'detective' | 'aldeano';

interface MafiaState extends BaseState {
  status: 'lobby' | 'night' | 'day' | 'over';
  creator: string;
  roles: Record<string, MafiaRole>;
  alive: string[];
  day: number;
  killVotes: Record<string, string>; // mafioso -> víctima
  heal: string | null;
  investigated: Record<string, boolean>;
  votes: Record<string, string>;
}

/* ---------------- trivia ---------------- */

function triviaText(q: TriviaQuestion): string {
  const opts = q.options.map((o, i) => `${i + 1}. ${o}`).join('\n');
  return `❓ *Trivia — ${q.category}*\n\n${q.q}\n\n${opts}\n\nResponde con /respuesta <número> o escribe la respuesta en el chat. ¡El primero gana *25 créditos*!`;
}

async function postTriviaQuestion(ctx: CommandContext, state: TriviaState): Promise<void> {
  await ctx.reply(triviaText(state.question));
}

function nextTriviaQuestion(used: number[]): { question: TriviaQuestion; index: number } {
  return randomTrivia(used);
}

/* ---------------- respuesta libre en el chat (trivia, anagrama, etc.) ---------------- */

/**
 * El router llama a esto con cada mensaje sin comando. Solo actúa cuando hay
 * un juego rápido activo y el texto es la respuesta correcta; si no, devuelve
 * false y el mensaje sigue su curso normal (IA, autorespuestas...).
 */
export async function handleFreeTextGameAnswer(ctx: CommandContext, text: string): Promise<boolean> {
  if (!ctx.groupId) return false;
  const db = ctx.db;
  const groupId = ctx.groupId;
  const norm = normalizeAnswer(text);
  if (!norm) return false;

  // --- anagrama ---
  const anagrama = load<WordState>(db, groupId, 'anagrama');
  if (anagrama && norm === normalizeAnswer(anagrama.word)) {
    clearGameSession(db, groupId, 'anagrama');
    const balance = award(db, ctx.senderJid, groupId, 20, 10, 'Anagrama');
    await ctx.reply(`🎉 *¡${ctx.senderName} lo ordenó primero!*\n\nLa palabra era *${anagrama.word.toUpperCase()}*. Ganaste *20 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /anagrama para otra.`);
    return true;
  }

  // --- completa ---
  const completa = load<WordState>(db, groupId, 'completa');
  if (completa && norm === normalizeAnswer(completa.word)) {
    clearGameSession(db, groupId, 'completa');
    const balance = award(db, ctx.senderJid, groupId, 20, 10, 'Completa la palabra');
    await ctx.reply(`🎉 *¡${ctx.senderName} la completó primero!*\n\nLa palabra era *${completa.word.toUpperCase()}*. Ganaste *20 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /completa para otra.`);
    return true;
  }

  // --- adivina el personaje ---
  const pj = load<AdivinaPjState>(db, groupId, 'adivinapj');
  if (pj) {
    const full = normalizeAnswer(pj.characterName);
    const first = normalizeAnswer(pj.firstName);
    if (norm === full || norm === first) {
      clearGameSession(db, groupId, 'adivinapj');
      const balance = award(db, ctx.senderJid, groupId, 30, 10, 'Adivina el personaje');
      await ctx.reply(`🎉 *¡${ctx.senderName} lo adivinó!*\n\nEra *${pj.characterName}*. Ganaste *30 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /adivinapj para otro.`);
      return true;
    }
  }

  // --- mates (número exacto) ---
  const mates = load<MatesState>(db, groupId, 'mates');
  if (mates && /^\d+$/.test(text.trim()) && Number(text.trim()) === mates.qAnswer) {
    return finishMatesRound(ctx, mates);
  }

  // --- trivia / triviagrupo (respuesta directa en texto) ---
  const grupo = load<TriviaGrupoState>(db, groupId, 'triviagrupo');
  if (grupo && checkTriviaAnswer(grupo.question, text) === 'correct') {
    return finishTriviaGrupoRound(ctx, grupo);
  }
  const trivia = load<TriviaState>(db, groupId, 'trivia');
  if (trivia && checkTriviaAnswer(trivia.question, text) === 'correct') {
    clearGameSession(db, groupId, 'trivia');
    const balance = award(db, ctx.senderJid, groupId, 25, 10, 'Trivia');
    await ctx.reply(`🎉 *¡${ctx.senderName} la supo primero!*\n\nRespuesta: *${trivia.question.options[trivia.question.answer]}*. Ganaste *25 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /trivia para otra pregunta.`);
    return true;
  }

  return false;
}

async function finishTriviaGrupoRound(ctx: CommandContext, state: TriviaGrupoState): Promise<boolean> {
  const db = ctx.db;
  const groupId = ctx.groupId!;
  state.scores[ctx.senderJid] = (state.scores[ctx.senderJid] ?? 0) + 1;
  const correct = state.question.options[state.question.answer];
  if (state.round >= state.totalRounds) {
    clearGameSession(db, groupId, 'triviagrupo');
    const entries = Object.entries(state.scores).sort((a, b) => b[1] - a[1]);
    const [winner, points] = entries[0];
    const balance = award(db, winner, groupId, 50, 20, 'Trivia en grupo');
    const board = entries.map(([jid, p], i) => `${i + 1}. ${short(jid)} — ${p} pts`).join('\n');
    await ctx.reply(
      `🏆 *¡Se acabó la trivia del grupo!*\n\nÚltima respuesta: *${correct}* (la supo ${short(ctx.senderJid)})\n\n*Marcador final:*\n${board}\n\n${short(winner)} se lleva *50 créditos* con ${points} puntos. 💰 Saldo: ${balance} créditos.\n\nEscribe /triviagrupo para otra ronda.`,
    );
    return true;
  }
  state.round += 1;
  const { question, index } = nextTriviaQuestion(state.used);
  state.used.push(index);
  state.question = question;
  state.qIndex = index;
  save(db, groupId, 'triviagrupo', state);
  const board = Object.entries(state.scores)
    .sort((a, b) => b[1] - a[1])
    .map(([jid, p]) => `${short(jid)}: ${p}`)
    .join(' · ');
  await ctx.reply(
    `✅ *¡Correcto, ${short(ctx.senderJid)}!* Era *${correct}*.\n\nMarcador: ${board}\n\n*Ronda ${state.round}/${state.totalRounds}:*\n${triviaText(question)}`,
  );
  return true;
}

async function finishMatesRound(ctx: CommandContext, state: MatesState): Promise<boolean> {
  const db = ctx.db;
  const groupId = ctx.groupId!;
  const oldAnswer = state.qAnswer;
  const oldText = state.qText;
  state.scores[ctx.senderJid] = (state.scores[ctx.senderJid] ?? 0) + 1;
  if (state.round >= state.totalRounds) {
    clearGameSession(db, groupId, 'mates');
    const entries = Object.entries(state.scores).sort((a, b) => b[1] - a[1]);
    const [winner, points] = entries[0];
    const balance = award(db, winner, groupId, 50, 20, 'Carrera de mates');
    const board = entries.map(([jid, p], i) => `${i + 1}. ${short(jid)} — ${p} pts`).join('\n');
    await ctx.reply(
      `🏆 *¡Se acabó la carrera de mates!*\n\n*Marcador final:*\n${board}\n\n${short(winner)} fue el más rápido con ${points} puntos. Se lleva *50 créditos*. 💰 Saldo: ${balance} créditos.\n\nEscribe /mates para otra carrera.`,
    );
    return true;
  }
  state.round += 1;
  const q = randomMathQuestion();
  state.qText = q.text;
  state.qAnswer = q.answer;
  save(db, groupId, 'mates', state);
  const board = Object.entries(state.scores)
    .sort((a, b) => b[1] - a[1])
    .map(([jid, p]) => `${short(jid)}: ${p}`)
    .join(' · ');
  await ctx.reply(
    `⚡ *¡${short(ctx.senderJid)} fue el más rápido!* ${oldText} = *${oldAnswer}*. Punto para ti.\n\nMarcador: ${board}\n\n*Ronda ${state.round}/${state.totalRounds}:* ¿cuánto es *${q.text}*? ¡Responde con el número en el chat!`,
  );
  return true;
}

/* ---------------- uno ---------------- */

function unoTop(state: UnoState): UnoCard {
  return state.discard[state.discard.length - 1];
}

function unoDraw(state: UnoState, n: number): UnoCard[] {
  const drawn: UnoCard[] = [];
  for (let i = 0; i < n; i++) {
    if (state.deck.length === 0) {
      const top = state.discard.pop()!;
      state.deck = shuffle(state.discard);
      state.discard = [top];
    }
    const c = state.deck.pop();
    if (c) drawn.push(c);
  }
  return drawn;
}

function unoAdvance(state: UnoState, steps = 1): void {
  const n = state.players.length;
  state.turnIdx = ((state.turnIdx + steps * state.direction) % n + n) % n;
}

function unoHandText(hand: UnoCard[]): string {
  return hand.map((c, i) => `${i + 1}. ${unoCardEmoji(c)} ${unoCardLabel(c)}`).join('\n');
}

async function unoNotifyTurn(ctx: CommandContext, state: UnoState): Promise<void> {
  const next = state.players[state.turnIdx];
  const hand = state.hands[next] ?? [];
  const playable = hand.filter((c) => unoPlayable(c, unoTop(state), state.activeColor));
  await dm(ctx, next, `🃏 *Te toca en el UNO, wey.*\n\nCarta en la mesa: ${unoCardEmoji(unoTop(state))} ${unoCardLabel(unoTop(state))} (color activo: ${state.activeColor})\n\nTu mano:\n${unoHandText(hand)}\n\n${playable.length > 0 ? `Puedes jugar: ${playable.map(unoCardLabel).join(', ')}` : 'No tienes jugada: usa /uno robar en el grupo.'}\n\nJuega con /uno jugar <carta> en el grupo.`);
}

async function unoAnnounce(ctx: CommandContext, state: UnoState, extra: string): Promise<void> {
  const top = unoTop(state);
  const counts = state.players.map((p) => `${short(p)}: ${state.hands[p]?.length ?? 0} cartas`).join(' · ');
  const turn = state.players[state.turnIdx];
  await ctx.reply(
    `${extra}\n\n🃏 Carta en la mesa: ${unoCardEmoji(top)} *${unoCardLabel(top)}* (color: ${state.activeColor})\n${counts}\n\nLe toca a ${short(turn)}. Juega con /uno jugar <carta> o roba con /uno robar.`,
  );
}

/* ---------------- comandos ---------------- */

export const minijuegosCommands: CommandDef[] = [
  {
    name: 'trivia',
    description: 'Pregunta de trivia: el primero que responda gana 25 créditos.',
    usage: '/trivia',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<TriviaState>(ctx.db, ctx.groupId, 'trivia');
      if (existing) {
        await ctx.reply(`Ya hay una trivia en curso, wey.\n\n${triviaText(existing.question)}`);
        return;
      }
      if (load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')) {
        await ctx.reply('Nel, wey, ya hay una trivia de grupo en curso. Termina esa primero.');
        return;
      }
      const { question, index } = randomTrivia();
      const state: TriviaState = { players: [ctx.senderJid], qIndex: index, question, startedBy: ctx.senderJid };
      save(ctx.db, ctx.groupId, 'trivia', state);
      await postTriviaQuestion(ctx, state);
    },
  },
  {
    name: 'respuesta',
    description: 'Responder a la trivia activa (número 1-4 o el texto).',
    usage: '/respuesta <número o texto>',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!ctx.text.trim()) {
        await ctx.reply('¿Cuál es tu respuesta, wey? Uso: /respuesta 2 (o escribe la respuesta en el chat).');
        return;
      }
      const grupo = load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo');
      if (grupo) {
        const res = checkTriviaAnswer(grupo.question, ctx.text);
        if (res === 'invalid') {
          await ctx.reply('Nel, esa no es una respuesta válida, wey. Usa un número del 1 al 4 o el texto de una opción.');
          return;
        }
        if (res === 'wrong') {
          await ctx.reply(`Nel, ${short(ctx.senderJid)}, esa no es. Sigue intentando, compa.`);
          return;
        }
        await finishTriviaGrupoRound(ctx, grupo);
        return;
      }
      const trivia = load<TriviaState>(ctx.db, ctx.groupId, 'trivia');
      if (!trivia) {
        await ctx.reply('No hay ninguna trivia activa, wey. Empieza una con /trivia.');
        return;
      }
      const res = checkTriviaAnswer(trivia.question, ctx.text);
      if (res === 'invalid') {
        await ctx.reply('Nel, esa no es una respuesta válida, wey. Usa un número del 1 al 4 o el texto de una opción.');
        return;
      }
      if (res === 'wrong') {
        await ctx.reply(`Nel, ${short(ctx.senderJid)}, esa no es. Sigue intentando, compa.`);
        return;
      }
      clearGameSession(ctx.db, ctx.groupId, 'trivia');
      const balance = award(ctx.db, ctx.senderJid, ctx.groupId, 25, 10, 'Trivia');
      await ctx.reply(`🎉 *¡${ctx.senderName} la supo primero!*\n\nRespuesta: *${trivia.question.options[trivia.question.answer]}*. Ganaste *25 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /trivia para otra pregunta.`);
    },
  },
  {
    name: 'jugada',
    description: 'Piedra, papel o tijera contra EL JEFE (vale pedra/tesoura).',
    usage: '/jugada <piedra|papel|tijera>',
    category: 'juegos',
    handler: async (ctx) => {
      const move = normalizePptMove(ctx.args[0] ?? ctx.text);
      if (!move) {
        await ctx.reply('Jugada inválida, wey. Usa: /jugada piedra, /jugada papel o /jugada tijera (también vale pedra y tesoura).');
        return;
      }
      const result = jugarPpt(move);
      await ctx.reply(`✊✋✌️ ${result.mensaje}`);
    },
  },
  {
    name: 'uno',
    description: 'UNO de 2 a 8 personas: /uno, /uno unirse, /uno empezar, /uno jugar <carta>, /uno robar.',
    usage: '/uno [unirse|empezar|jugar <carta>|robar|mano|estado]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const rest = ctx.args.slice(1).join(' ');
      const db = ctx.db;
      const groupId = ctx.groupId;
      let state = load<UnoState>(db, groupId, 'uno');

      if (!sub) {
        if (!state) {
          const st: UnoState = {
            players: [ctx.senderJid], status: 'lobby', creator: ctx.senderJid,
            hands: {}, deck: [], discard: [], activeColor: 'rojo', turnIdx: 0, direction: 1, pendingDraw: 0, pendingFor: null,
          };
          save(db, groupId, 'uno', st);
          await ctx.reply(
            `🃏 *¡Mesa de UNO abierta!*\n\n${short(ctx.senderJid)} abrió la mesa. ¿Quién se apunta? (2 a 8 jugadores)\n\n• Únete con /uno unirse\n• El creador empieza con /uno empezar\n\nReglas rápidas: se juega por turnos, carta del mismo color, mismo número o misma acción. Comodín cambia el color. +2 y +4 hacen robar y perder el turno. El primero en quedarse sin cartas gana *100 créditos*.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🃏 *Mesa de UNO (esperando jugadores)*\n\nJugadores (${state.players.length}/8): ${state.players.map(short).join(', ')}\n\n• Únete con /uno unirse\n• El creador (${short(state.creator)}) empieza con /uno empezar`);
          return;
        }
        await unoAnnounce(ctx, state, '🃏 *UNO en curso*');
        return;
      }

      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay mesa de UNO abierta, wey. Ábrela con /uno.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esa partida ya empezó, wey. Espera a la próxima mesa.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en la mesa, wey.');
          return;
        }
        if (state.players.length >= 8) {
          await ctx.reply('La mesa está llena, wey (8 jugadores máximo).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'uno');
        if (busy) {
          await ctx.reply(`Nel, wey, ya estás en una partida de ${busy}. Termínala o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'uno', state);
        await ctx.reply(`🃏 ${short(ctx.senderJid)} se unió a la mesa de UNO. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 2 ? `El creador (${short(state.creator)}) puede empezar con /uno empezar.` : 'Falta al menos 1 jugador más.'}`);
        return;
      }

      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay mesa de UNO esperando jugadores, wey. Ábrela con /uno.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar la partida, wey.`);
          return;
        }
        if (state.players.length < 2) {
          await ctx.reply('Faltan jugadores, wey. Mínimo 2 para jugar UNO. Que alguien se una con /uno unirse.');
          return;
        }
        const deck = newUnoDeck();
        state.deck = deck;
        state.hands = {};
        for (const p of state.players) state.hands[p] = unoDraw(state, 7);
        // Primera carta: no puede ser comodín.
        let top: UnoCard | undefined;
        do {
          top = state.deck.pop();
          if (top && top.color === 'negro') state.deck.unshift(top);
        } while (top && top.color === 'negro');
        if (!top) {
          await ctx.reply('Alv, se me atoró el mazo. Intenta de nuevo con /uno empezar.');
          return;
        }
        state.discard = [top];
        state.activeColor = top.color;
        state.status = 'playing';
        state.turnIdx = 0;
        state.direction = 1;
        state.pendingDraw = 0;
        state.pendingFor = null;
        save(db, groupId, 'uno', state);
        await unoAnnounce(ctx, state, `🃏 *¡Arranca el UNO!* Repartí 7 cartas a cada quien. Les mandé su mano por DM.`);
        await unoNotifyTurn(ctx, state);
        return;
      }

      if (!state || state.status !== 'playing') {
        await ctx.reply('No hay partida de UNO en curso, wey. Ábrela con /uno.');
        return;
      }

      if (sub === 'mano') {
        const hand = state.hands[ctx.senderJid];
        if (!hand) {
          await ctx.reply('Tú no estás en esta partida de UNO, wey.');
          return;
        }
        const ok = await dm(ctx, ctx.senderJid, `🃏 *Tu mano en el UNO:*\n\n${unoHandText(hand)}\n\nCarta en la mesa: ${unoCardEmoji(unoTop(state))} ${unoCardLabel(unoTop(state))} (color: ${state.activeColor})`);
        await ctx.reply(ok ? 'Te mandé tu mano por DM, wey. 📩' : 'Nel, no pude mandarte DM. Mándame un mensaje primero y luego /uno mano.');
        return;
      }

      if (sub === 'estado') {
        await unoAnnounce(ctx, state, '🃏 *Estado del UNO*');
        return;
      }

      if (sub === 'robar') {
        if (state.players[state.turnIdx] !== ctx.senderJid) {
          await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
          return;
        }
        const n = state.pendingDraw > 0 && state.pendingFor === ctx.senderJid ? state.pendingDraw : 1;
        const drawn = unoDraw(state, n);
        state.hands[ctx.senderJid].push(...drawn);
        state.pendingDraw = 0;
        state.pendingFor = null;
        const wasPenalty = n > 1;
        unoAdvance(state, 1);
        save(db, groupId, 'uno', state);
        await unoAnnounce(ctx, state, `🃏 ${short(ctx.senderJid)} robó ${n} carta(s)${wasPenalty ? ' (castigo del +2/+4)' : ''} y perdió el turno.`);
        await unoNotifyTurn(ctx, state);
        return;
      }

      if (sub === 'jugar') {
        if (state.players[state.turnIdx] !== ctx.senderJid) {
          await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
          return;
        }
        if (state.pendingDraw > 0 && state.pendingFor === ctx.senderJid) {
          await ctx.reply(`Tienes que robar ${state.pendingDraw} cartas primero, wey. Usa /uno robar.`);
          return;
        }
        if (!rest) {
          await ctx.reply('¿Qué carta, wey? Uso: /uno jugar rojo 5 (o /uno jugar comodin azul, /uno jugar verde salto).');
          return;
        }
        const hand = state.hands[ctx.senderJid];
        const found = unoFindCard(hand, rest, state.activeColor);
        if (!found) {
          await ctx.reply(`Nel, wey, no tienes esa carta en la mano. Pide tu mano con /uno mano.`);
          return;
        }
        if (!unoPlayable(found.card, unoTop(state), state.activeColor)) {
          await ctx.reply(`Esa carta no se puede jugar sobre ${unoCardLabel(unoTop(state))}, wey. Tiene que ser del color ${state.activeColor}, mismo número o misma acción.`);
          return;
        }
        hand.splice(found.index, 1);
        state.discard.push(found.card);
        const played = found.card;
        state.activeColor = played.color === 'negro' ? (found.chosenColor ?? state.activeColor) : played.color;
        // Ganó.
        if (hand.length === 0) {
          clearGameSession(db, groupId, 'uno');
          const balance = award(db, ctx.senderJid, groupId, 100, 30, 'Ganó el UNO');
          await ctx.reply(`🏆 *¡UNO! ¡${short(ctx.senderJid)} se quedó sin cartas y ganó la partida!*\n\nJugó ${unoCardEmoji(played)} ${unoCardLabel(played)} y se llevó *100 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\n¿Otra? Abre mesa con /uno.`);
          return;
        }
        // Efectos.
        let steps = 1;
        let extra = '';
        if (played.kind === 'salto') { steps = 2; extra = ' ¡Salto! El siguiente pierde su turno.'; }
        if (played.kind === 'reversa') {
          state.direction = (state.direction * -1) as 1 | -1;
          steps = state.players.length === 2 ? 2 : 1;
          extra = ' ¡Reversa! Cambia el sentido.';
        }
        if (played.kind === '+2' || played.kind === '+4') {
          const n = played.kind === '+2' ? 2 : 4;
          steps = 2;
          // El siguiente roba n y pierde turno: lo marcamos para su /uno robar.
          const nextIdx = ((state.turnIdx + state.direction) % state.players.length + state.players.length) % state.players.length;
          state.pendingDraw = n;
          state.pendingFor = state.players[nextIdx];
          extra = ` ¡${played.kind}! ${short(state.pendingFor)} tiene que robar ${n} cartas con /uno robar.`;
        }
        unoAdvance(state, steps);
        save(db, groupId, 'uno', state);
        await unoAnnounce(ctx, state, `🃏 ${short(ctx.senderJid)} jugó ${unoCardEmoji(played)} *${unoCardLabel(played)}*.${extra}`);
        await unoNotifyTurn(ctx, state);
        return;
      }

      await ctx.reply('Nel, wey. Uso: /uno, /uno unirse, /uno empezar, /uno jugar <carta>, /uno robar, /uno mano, /uno estado.');
    },
  },
  {
    name: 'ttt',
    description: '3 en raya contra alguien: /ttt @rival y juega con /ttt <1-9>.',
    usage: '/ttt [@rival | <1-9>]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const rival = ctx.mentionedJids[0];
      const arg = ctx.args[0] ?? '';
      if (rival) {
        if (rival === ctx.senderJid) {
          await ctx.reply('Nel, wey, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<TttState>(db, groupId, 'ttt')) {
          await ctx.reply('Ya hay un 3 en raya en curso en este grupo, wey. Espera a que termine.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`Nel, wey, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'ttt', ctx.senderJid, rival);
        await ctx.reply(`⭕ *¡Reto de 3 en raya!*\n\n${short(ctx.senderJid)} retó a ${short(rival)} a un 3 en raya.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). El ganador se lleva *30 créditos*.`);
        return;
      }
      const state = load<TttState>(db, groupId, 'ttt');
      if (!state) {
        await ctx.reply('Nel, wey. Uso: /ttt @rival para retar a alguien. Cuando acepte, juega con /ttt <número del 1 al 9>.');
        return;
      }
      const pos = Number.parseInt(arg, 10);
      if (!/^[1-9]$/.test(arg) || Number.isNaN(pos)) {
        await ctx.reply('Jugada inválida, wey. Usa /ttt <número del 1 al 9> según el tablero.');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('Tú no estás en esta partida, wey.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turn === 'X' ? 0 : 1])}.`);
        return;
      }
      const next = tttPlay(state.board, pos - 1, state.turn);
      if (!next) {
        await ctx.reply('Esa casilla ya está ocupada, wey. Elige otra.');
        return;
      }
      state.board = next;
      const winner = tttWinner(state.board);
      const img = await renderTtt(state.board);
      if (winner === 'draw') {
        clearGameSession(db, groupId, 'ttt');
        award(db, state.players[0], groupId, 5, 5, 'Empate en 3 en raya');
        award(db, state.players[1], groupId, 5, 5, 'Empate en 3 en raya');
        await sendImage(ctx, img, `⭕ *¡Empate!*\n\n${tttText(state.board)}\n\nNadie ganó, wey. 5 créditos para cada uno por participar.`);
        return;
      }
      if (winner) {
        clearGameSession(db, groupId, 'ttt');
        const winnerJid = state.players[winner === 'X' ? 0 : 1];
        const balance = award(db, winnerJid, groupId, 30, 15, 'Ganó el 3 en raya');
        await sendImage(ctx, img, `🏆 *¡${short(winnerJid)} ganó el 3 en raya!*\n\n${tttText(state.board)}\n\nSe llevó *30 créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      state.turn = state.turn === 'X' ? 'O' : 'X';
      save(db, groupId, 'ttt', state);
      const nextJid = state.players[state.turn === 'X' ? 0 : 1];
      await sendImage(ctx, img, `⭕ *3 en raya*\n\n${tttText(state.board)}\n\nLe toca a ${short(nextJid)} (${state.turn}). Juega con /ttt <número del 1 al 9>.`);
    },
  },
  {
    name: 'c4',
    description: 'Conecta 4 contra alguien: /c4 @rival y juega con /c4 <columna 1-7>.',
    usage: '/c4 [@rival | <columna 1-7>]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const rival = ctx.mentionedJids[0];
      const arg = ctx.args[0] ?? '';
      if (rival) {
        if (rival === ctx.senderJid) {
          await ctx.reply('Nel, wey, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<C4State>(db, groupId, 'c4')) {
          await ctx.reply('Ya hay un Conecta 4 en curso en este grupo, wey.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`Nel, wey, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'c4', ctx.senderJid, rival);
        await ctx.reply(`🔴 *¡Reto de Conecta 4!*\n\n${short(ctx.senderJid)} retó a ${short(rival)}.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). El ganador se lleva *40 créditos*.`);
        return;
      }
      const state = load<C4State>(db, groupId, 'c4');
      if (!state) {
        await ctx.reply('Nel, wey. Uso: /c4 @rival para retar a alguien. Cuando acepte, juega con /c4 <columna del 1 al 7>.');
        return;
      }
      const col = Number.parseInt(arg, 10);
      if (!/^[1-7]$/.test(arg) || Number.isNaN(col)) {
        await ctx.reply('Jugada inválida, wey. Usa /c4 <columna del 1 al 7>.');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('Tú no estás en esta partida, wey.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turn === 'R' ? 0 : 1])}.`);
        return;
      }
      const row = c4Drop(state.board, col - 1, state.turn);
      if (row < 0) {
        await ctx.reply('Esa columna está llena, wey. Elige otra.');
        return;
      }
      const winner = c4Winner(state.board);
      const img = await renderC4(state.board);
      if (winner === 'draw') {
        clearGameSession(db, groupId, 'c4');
        award(db, state.players[0], groupId, 5, 5, 'Empate en Conecta 4');
        award(db, state.players[1], groupId, 5, 5, 'Empate en Conecta 4');
        await sendImage(ctx, img, `🟡 *¡Empate en Conecta 4!*\n\nTablero lleno, nadie conectó 4. 5 créditos para cada uno.`);
        return;
      }
      if (winner) {
        clearGameSession(db, groupId, 'c4');
        const winnerJid = state.players[winner === 'R' ? 0 : 1];
        const balance = award(db, winnerJid, groupId, 40, 15, 'Ganó el Conecta 4');
        await sendImage(ctx, img, `🏆 *¡${short(winnerJid)} conectó 4 y ganó!*\n\nSe llevó *40 créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      state.turn = state.turn === 'R' ? 'Y' : 'R';
      save(db, groupId, 'c4', state);
      const nextJid = state.players[state.turn === 'R' ? 0 : 1];
      await sendImage(ctx, img, `🔴🟡 *Conecta 4*\n\n${c4Text(state.board)}\n\nLe toca a ${short(nextJid)} (${state.turn === 'R' ? '🔴' : '🟡'}). Juega con /c4 <columna del 1 al 7>.`);
    },
  },
  {
    name: 'damas',
    description: 'Damas contra alguien: /damas @rival y mueve con /damas <de> <a> (ej: b3 c4).',
    usage: '/damas [@rival | <origen> <destino>]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const rival = ctx.mentionedJids[0];
      if (rival) {
        if (rival === ctx.senderJid) {
          await ctx.reply('Nel, wey, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<DamasState>(db, groupId, 'damas')) {
          await ctx.reply('Ya hay una partida de damas en curso en este grupo, wey.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`Nel, wey, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'damas', ctx.senderJid, rival);
        await ctx.reply(`♟️ *¡Reto de damas!*\n\n${short(ctx.senderJid)} retó a ${short(rival)}.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). Mueves con /damas <origen> <destino>, ej: /damas b3 c4. El ganador se lleva *40 créditos*.`);
        return;
      }
      const state = load<DamasState>(db, groupId, 'damas');
      if (!state) {
        await ctx.reply('Nel, wey. Uso: /damas @rival para retar a alguien. Cuando acepte, mueve con /damas <origen> <destino> (ej: /damas b3 c4).');
        return;
      }
      const from = parseDamasCoord(ctx.args[0] ?? '');
      const to = parseDamasCoord(ctx.args[1] ?? '');
      if (!from || !to) {
        await ctx.reply('Nel, wey. Usa coordenadas como /damas b3 c4 (columnas a-h, filas 1-8).');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('Tú no estás en esta partida, wey.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turn === 'b' ? 0 : 1])}.`);
        return;
      }
      const res = damasMove(state.board, from, to, state.turn);
      if ('error' in res) {
        await ctx.reply(`${res.error} Intenta de nuevo, wey.`);
        return;
      }
      state.board = res.board;
      const enemy: 'b' | 'r' = state.turn === 'b' ? 'r' : 'b';
      const enemyLeft = damasCount(state.board, enemy);
      const img = await renderDamas(state.board);
      const nextJid = state.players[enemy === 'b' ? 0 : 1];
      if (enemyLeft === 0 || !damasHasMove(state.board, enemy)) {
        clearGameSession(db, groupId, 'damas');
        const balance = award(db, ctx.senderJid, groupId, 40, 15, 'Ganó las damas');
        await sendImage(ctx, img, `🏆 *¡${short(ctx.senderJid)} ganó las damas!*\n\n${enemyLeft === 0 ? 'Se comió todas las fichas enemigas.' : 'El rival ya no tiene movimientos.'} Se llevó *40 créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      state.turn = enemy;
      save(db, groupId, 'damas', state);
      await sendImage(ctx, img, `♟️ *Damas*\n\n${damasText(state.board)}\n\n${short(ctx.senderJid)} movió ${damasCoordName(from.r, from.c)} → ${damasCoordName(to.r, to.c)}${res.captured ? ' ¡y capturó una ficha!' : ''}\n\nFichas — ⚪ ${damasCount(state.board, 'b')} · ⚫ ${damasCount(state.board, 'r')}\n\nLe toca a ${short(nextJid)}. Mueve con /damas <origen> <destino>.`);
    },
  },
  {
    name: 'duelo',
    description: 'Duelo por turnos con apuesta: /duelo @rival <créditos>, luego /duelo atacar|curar|defender.',
    usage: '/duelo @rival <apuesta> | atacar | curar | defender | estado',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const rival = ctx.mentionedJids[0];
      if (rival) {
        const bet = Number.parseInt(ctx.args.find((a) => /^\d+$/.test(a)) ?? '', 10);
        if (!Number.isInteger(bet) || bet <= 0) {
          await ctx.reply('¿Cuánto apuestas, wey? Uso: /duelo @rival 50');
          return;
        }
        if (rival === ctx.senderJid) {
          await ctx.reply('Nel, wey, no puedes retarte a ti mismo. 😅');
          return;
        }
        if (load<DueloState>(db, groupId, 'duelo')) {
          await ctx.reply('Ya hay un duelo en curso en este grupo, wey.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`Nel, wey, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        if (getCredits(db, ctx.senderJid) < bet) {
          await ctx.reply(`Nel, wey, no te alcanza. Tienes ${getCredits(db, ctx.senderJid)} créditos y la apuesta es de ${bet}. Cobra tu /diario.`);
          return;
        }
        if (getCredits(db, rival) < bet) {
          await ctx.reply(`Nel, wey, ${short(rival)} no tiene ${bet} créditos para la apuesta.`);
          return;
        }
        createGameInvite(db, groupId, 'duelo', ctx.senderJid, rival, bet);
        await ctx.reply(`⚔️ *¡Reto de duelo!*\n\n${short(ctx.senderJid)} retó a ${short(rival)} por *${bet} créditos*.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). El ganador se lleva el bote de *${bet * 2} créditos*. En tu turno usa /duelo atacar, /duelo curar o /duelo defender.`);
        return;
      }
      const state = load<DueloState>(db, groupId, 'duelo');
      if (!state) {
        await ctx.reply('Nel, wey. Uso: /duelo @rival <apuesta> para retar a alguien.');
        return;
      }
      if (sub === 'estado') {
        const hpBar = (hp: number): string => {
          const filled = Math.round(hp / 10);
          return '❤️'.repeat(Math.max(0, filled)) + '🤍'.repeat(Math.max(0, 10 - filled));
        };
        await ctx.reply(
          `⚔️ *Duelo — bote: ${state.pot} créditos*\n\n${short(state.players[0])}: ${state.hp[state.players[0]]} HP\n${hpBar(state.hp[state.players[0]])}\n${short(state.players[1])}: ${state.hp[state.players[1]]} HP\n${hpBar(state.hp[state.players[1]])}\n\nLe toca a ${short(state.players[state.turnIdx])}.`,
        );
        return;
      }
      if (!['atacar', 'curar', 'defender'].includes(sub)) {
        await ctx.reply('Nel, wey. En tu turno usa: /duelo atacar, /duelo curar o /duelo defender. (Mira el estado con /duelo estado.)');
        return;
      }
      if (state.players[state.turnIdx] !== ctx.senderJid) {
        await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
        return;
      }
      const me = ctx.senderJid;
      const foe = state.players[state.turnIdx === 0 ? 1 : 0];
      let line = '';
      if (sub === 'atacar') {
        let dmg = dueloDamage();
        if (state.defending[foe]) {
          dmg = Math.max(1, Math.floor(dmg / 2));
          state.defending[foe] = false;
          line = `⚔️ ${short(me)} atacó con todo... pero ${short(foe)} se estaba defendiendo. Daño reducido a *${dmg}*.`;
        } else {
          line = `⚔️ ${short(me)} atacó y le pegó *${dmg}* de daño a ${short(foe)}.`;
        }
        state.hp[foe] = Math.max(0, state.hp[foe] - dmg);
      } else if (sub === 'curar') {
        const heal = dueloHeal();
        state.hp[me] = Math.min(100, state.hp[me] + heal);
        line = `💚 ${short(me)} se curó *${heal}* de vida.`;
      } else {
        state.defending[me] = true;
        line = `🛡️ ${short(me)} se puso en guardia. El próximo ataque le hará la mitad de daño.`;
      }
      if (state.hp[foe] <= 0) {
        clearGameSession(db, groupId, 'duelo');
        const balance = award(db, me, groupId, state.pot, 20, 'Ganó el duelo');
        await ctx.reply(`${line}\n\n🏆 *¡${short(me)} ganó el duelo!*\n\n${short(foe)} quedó en 0 HP. Bote: *${state.pot} créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      state.turnIdx = state.turnIdx === 0 ? 1 : 0;
      save(db, groupId, 'duelo', state);
      const hpBar = (hp: number): string => '❤️'.repeat(Math.max(0, Math.round(hp / 10))) + '🤍'.repeat(Math.max(0, 10 - Math.round(hp / 10)));
      await ctx.reply(
        `${line}\n\n${short(state.players[0])}: ${state.hp[state.players[0]]} HP ${hpBar(state.hp[state.players[0]])}\n${short(state.players[1])}: ${state.hp[state.players[1]]} HP ${hpBar(state.hp[state.players[1]])}\n\nLe toca a ${short(state.players[state.turnIdx])}.`,
      );
    },
  },
  {
    name: 'aceptar',
    description: 'Aceptar un reto pendiente (duelo, 3 en raya, conecta 4, damas, naval).',
    usage: '/aceptar',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const invite = getPendingInviteFor(db, groupId, ctx.senderJid);
      if (!invite) {
        await ctx.reply('Nel, wey, no tienes ningún reto pendiente. Que alguien te rete primero.');
        return;
      }
      const busy = playerBusy(db, groupId, ctx.senderJid);
      if (busy) {
        await ctx.reply(`Nel, wey, ya estás en una partida de ${busy}. Termínala o ríndete con /rendirse primero.`);
        return;
      }
      const challenger = invite.challenger;
      const rival = invite.rival;
      deleteGameInvite(db, invite.id);
      deleteInvitesBetween(db, groupId, invite.kind, challenger, rival);
      if (invite.kind === 'ttt') {
        const state: TttState = { players: [challenger, rival], board: Array(9).fill(null), turn: 'X', marks: { [challenger]: 'X', [rival]: 'O' } };
        save(db, groupId, 'ttt', state);
        const img = await renderTtt(state.board);
        await sendImage(ctx, img, `⭕ *¡Arranca el 3 en raya!*\n\n${short(challenger)} (❌) vs ${short(rival)} (⭕)\n\n${tttText(state.board)}\n\nEmpieza ${short(challenger)}. Juega con /ttt <número del 1 al 9>.`);
        return;
      }
      if (invite.kind === 'c4') {
        const state: C4State = { players: [challenger, rival], board: newC4Board(), turn: 'R', marks: { [challenger]: 'R', [rival]: 'Y' } };
        save(db, groupId, 'c4', state);
        const img = await renderC4(state.board);
        await sendImage(ctx, img, `🔴 *¡Arranca el Conecta 4!*\n\n${short(challenger)} (🔴) vs ${short(rival)} (🟡)\n\nEmpieza ${short(challenger)}. Juega con /c4 <columna del 1 al 7>.`);
        return;
      }
      if (invite.kind === 'damas') {
        const state: DamasState = { players: [challenger, rival], board: newDamasBoard(), turn: 'b', marks: { [challenger]: 'b', [rival]: 'r' } };
        save(db, groupId, 'damas', state);
        const img = await renderDamas(state.board);
        await sendImage(ctx, img, `♟️ *¡Arrancan las damas!*\n\n${short(challenger)} (⚪, blancas) vs ${short(rival)} (⚫, rojas)\n\n${damasText(state.board)}\n\nEmpiezan las blancas: ${short(challenger)}. Mueve con /damas <origen> <destino> (ej: /damas b3 c4).`);
        return;
      }
      if (invite.kind === 'naval') {
        const emptyShots = (): ('hit' | 'miss')[][] => Array.from({ length: 10 }, () => Array(10).fill(undefined as unknown as 'hit' | 'miss'));
        const state: NavalState = {
          players: [challenger, rival],
          ships: { [challenger]: newNavalBoard(), [rival]: newNavalBoard() },
          shots: { [challenger]: emptyShots(), [rival]: emptyShots() },
          turnIdx: 0,
        };
        save(db, groupId, 'naval', state);
        const img = await renderNaval(state.ships[challenger], state.shots[challenger], state.shots[rival]);
        await sendImage(ctx, img, `🚢 *¡Arranca la batalla naval!*\n\n${short(challenger)} vs ${short(rival)}\n\nCada quien tiene 5 barcos escondidos (5, 4, 3, 3 y 2 casillas). Dispara con /naval <coordenada> (ej: /naval C4).\n\nEmpieza ${short(challenger)}. El que hunda toda la flota enemiga gana *50 créditos*.`);
        return;
      }
      if (invite.kind === 'duelo') {
        const bet = invite.bet;
        if (getCredits(db, challenger) < bet || getCredits(db, rival) < bet) {
          await ctx.reply('Nel, wey, a uno de los dos ya no le alcanza para la apuesta. Reto cancelado.');
          return;
        }
        addCredits(db, challenger, -bet);
        addCredits(db, rival, -bet);
        logTransaction(db, challenger, groupId, 'apuesta', -bet, 'Apuesta de duelo');
        logTransaction(db, rival, groupId, 'apuesta', -bet, 'Apuesta de duelo');
        const state: DueloState = {
          players: [challenger, rival],
          hp: { [challenger]: 100, [rival]: 100 },
          defending: {},
          turnIdx: 0,
          pot: bet * 2,
        };
        save(db, groupId, 'duelo', state);
        await ctx.reply(`⚔️ *¡Arranca el duelo!*\n\n${short(challenger)} vs ${short(rival)} — bote: *${bet * 2} créditos* (cada quien puso ${bet}).\n\nLos dos tienen 100 HP. Empieza ${short(challenger)}: /duelo atacar (8-22 de daño), /duelo curar (+8-18 HP) o /duelo defender (reduce el próximo golpe a la mitad).`);
        return;
      }
      await ctx.reply('Nel, wey, ese reto ya no es válido. Que te reten de nuevo.');
    },
  },
  {
    name: 'rendirse',
    description: 'Abandonar tu partida activa (tu rival gana).',
    usage: '/rendirse',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const kinds = ['ttt', 'c4', 'damas', 'naval', 'duelo', 'uno', 'impostor', 'mafia', 'mayormenor', 'trivia', 'triviagrupo', 'adivina', 'anagrama', 'completa', 'mates', 'adivinapj', 'distinto'];
      for (const kind of kinds) {
        const row = getGameSession(db, groupId, kind);
        if (!row) continue;
        let st: BaseState & Record<string, unknown>;
        try {
          st = JSON.parse(row.state) as BaseState & Record<string, unknown>;
        } catch {
          continue;
        }
        if (!Array.isArray(st.players) || !st.players.includes(ctx.senderJid)) continue;
        // Juegos rápidos: solo el que empezó puede cancelarlos.
        if (['trivia', 'triviagrupo', 'adivina', 'anagrama', 'completa', 'mates', 'adivinapj', 'distinto'].includes(kind)) {
          if ((st as { startedBy?: string }).startedBy !== ctx.senderJid && (st as { players: string[] }).players[0] !== ctx.senderJid) {
            await ctx.reply('Nel, wey, tú no empezaste ese juego. Solo el que lo empezó puede cancelarlo.');
            return;
          }
          clearGameSession(db, groupId, kind);
          await ctx.reply(`Se canceló el juego de ${kind}, wey. Ni modo.`);
          return;
        }
        if (kind === 'mayormenor') {
          const bet = (st as unknown as MayorMenorState).bet ?? 0;
          clearGameSession(db, groupId, kind);
          if (bet > 0) {
            const balance = addCredits(db, ctx.senderJid, bet);
            await ctx.reply(`Te rendiste en mayor o menor, wey. Te devuelvo tu apuesta de ${bet} créditos. Saldo: ${balance}.`);
          } else {
            await ctx.reply('Se canceló el mayor o menor, wey.');
          }
          return;
        }
        if (kind === 'uno') {
          const uno = st as unknown as UnoState;
          if (uno.status === 'lobby') {
            uno.players = uno.players.filter((p) => p !== ctx.senderJid);
            if (uno.players.length === 0) {
              clearGameSession(db, groupId, kind);
              await ctx.reply('Se cerró la mesa de UNO, wey, ya no quedaba nadie.');
            } else {
              if (uno.creator === ctx.senderJid) uno.creator = uno.players[0];
              save(db, groupId, kind, uno);
              await ctx.reply(`${short(ctx.senderJid)} se salió de la mesa de UNO. Quedan ${uno.players.length} jugadores.`);
            }
            return;
          }
          const others = uno.players.filter((p) => p !== ctx.senderJid);
          clearGameSession(db, groupId, kind);
          await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en el UNO. La partida se acabó, ni modo. Quedaban: ${others.map(short).join(', ')}.`);
          return;
        }
        if (kind === 'impostor' || kind === 'mafia') {
          const g = st as unknown as ImpostorState | MafiaState;
          if ((g as ImpostorState).status === 'lobby' || (g as MafiaState).status === 'lobby') {
            g.players = g.players.filter((p) => p !== ctx.senderJid);
            if (g.players.length === 0) {
              clearGameSession(db, groupId, kind);
              await ctx.reply(`Se cerró el lobby de ${kind}, wey, ya no quedaba nadie.`);
            } else {
              save(db, groupId, kind, g);
              await ctx.reply(`${short(ctx.senderJid)} se salió del lobby de ${kind}. Quedan ${g.players.length} jugadores.`);
            }
            return;
          }
          clearGameSession(db, groupId, kind);
          await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en ${kind}. La partida se acabó.`);
          return;
        }
        // Duelos 1v1: el rival se lleva el bote / la victoria.
        const others = (st as BaseState).players.filter((p) => p !== ctx.senderJid);
        const foe = others[0];
        clearGameSession(db, groupId, kind);
        if (kind === 'duelo') {
          const pot = (st as unknown as DueloState).pot ?? 0;
          if (foe && pot > 0) {
            const balance = award(db, foe, groupId, pot, 10, 'Rival se rindió en el duelo');
            await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió. ${short(foe)} gana el duelo y se lleva el bote de *${pot} créditos*. 💰 Saldo: ${balance} créditos.`);
            return;
          }
        }
        if (kind === 'ttt') {
          if (foe) award(db, foe, groupId, 30, 15, 'Rival se rindió en 3 en raya');
        } else if (kind === 'c4' || kind === 'damas' || kind === 'naval') {
          if (foe) award(db, foe, groupId, kind === 'naval' ? 50 : 40, 15, `Rival se rindió en ${kind}`);
        }
        await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en ${kind}. ${foe ? `${short(foe)} gana la partida.` : 'Partida terminada.'}`);
        return;
      }
      await ctx.reply('Nel, wey, no estás en ninguna partida. ¿Quieres retar a alguien? Prueba /ttt @alguien.');
    },
  },
  {
    name: 'mayormenor',
    description: 'Sale una carta: apuesta si la próxima es mayor o menor.',
    usage: '/mayormenor [apuesta] | mayor | menor | salir',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const arg = (ctx.args[0] ?? '').toLowerCase();
      let state = load<MayorMenorState>(db, groupId, 'mayormenor');
      if (arg === 'salir') {
        if (!state || state.players[0] !== ctx.senderJid) {
          await ctx.reply('No tienes ninguna apuesta de mayor o menor en curso, wey.');
          return;
        }
        clearGameSession(db, groupId, 'mayormenor');
        const balance = addCredits(db, ctx.senderJid, state.bet);
        await ctx.reply(`Te saliste, wey. Te devuelvo tus ${state.bet} créditos. Saldo: ${balance}.`);
        return;
      }
      if (arg === 'mayor' || arg === 'menor') {
        if (!state) {
          await ctx.reply('Primero empieza con /mayormenor [apuesta], wey. Te muestro una carta y apuestas si la próxima es mayor o menor.');
          return;
        }
        if (state.players[0] !== ctx.senderJid) {
          await ctx.reply('Esa apuesta es de otro, wey. Empieza la tuya con /mayormenor [apuesta].');
          return;
        }
        const next = drawCard();
        const res = higherLowerResult(state.card, next, arg);
        const bet = state.bet;
        clearGameSession(db, groupId, 'mayormenor');
        if (res === 'tie') {
          const balance = addCredits(db, ctx.senderJid, bet);
          await ctx.reply(`🃏 Salió un *${cardName(next)}*... ¡igual que el ${cardName(state.card)}! Empate, te devuelvo tus ${bet} créditos. Saldo: ${balance}.`);
          return;
        }
        if (res === 'win') {
          const balance = award(db, ctx.senderJid, groupId, bet * 2, 10, 'Mayor o menor');
          await ctx.reply(`🃏 Salió un *${cardName(next)}* — ${arg === 'mayor' ? 'mayor' : 'menor'} que el ${cardName(state.card)}. *¡Ganaste, wey!* Te llevas *${bet * 2} créditos* (tu apuesta + premio). 💰 Saldo: ${balance} créditos.\n\n¿Otra? /mayormenor [apuesta]`);
          return;
        }
        await ctx.reply(`🃏 Salió un *${cardName(next)}* — no era ${arg} que el ${cardName(state.card)}. Perdiste tus ${bet} créditos, ni modo, wey. 😅\n\n¿La revancha? /mayormenor [apuesta]`);
        return;
      }
      if (state) {
        await ctx.reply(`🃏 Ya hay una apuesta en curso: salió un *${cardName(state.card)}* (${state.bet} créditos). ¿La próxima es mayor o menor? Responde con /mayormenor mayor o /mayormenor menor.`);
        return;
      }
      const bet = Number.parseInt(arg, 10);
      const realBet = Number.isInteger(bet) && bet > 0 ? bet : 10;
      if (getCredits(db, ctx.senderJid) < realBet) {
        await ctx.reply(`Nel, wey, no te alcanza. Tienes ${getCredits(db, ctx.senderJid)} créditos. Cobra tu /diario para ganar más.`);
        return;
      }
      const busy = playerBusy(db, groupId, ctx.senderJid, 'mayormenor');
      if (busy) {
        await ctx.reply(`Nel, wey, ya estás en una partida de ${busy}. Termínala o ríndete con /rendirse primero.`);
        return;
      }
      addCredits(db, ctx.senderJid, -realBet);
      logTransaction(db, ctx.senderJid, groupId, 'apuesta', -realBet, 'Apuesta mayor o menor');
      const card = drawCard();
      state = { players: [ctx.senderJid], card, bet: realBet };
      save(db, groupId, 'mayormenor', state);
      await ctx.reply(`🃏 *Mayor o menor*\n\nApostaste *${realBet} créditos*. Salió un *${cardName(card)}*.\n\n¿La próxima carta es mayor o menor? Responde con /mayormenor mayor o /mayormenor menor. (Si sale igual, te devuelvo la apuesta. Cancela con /mayormenor salir.)`);
    },
  },
  {
    name: 'adivina',
    description: 'Adivina el número del 1 al 100 entre todos (7 intentos, pistas mayor/menor).',
    usage: '/adivina [número]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const arg = ctx.args[0] ?? '';
      let state = load<AdivinaState>(db, groupId, 'adivina');
      if (!arg) {
        if (!state) {
          const secret = 1 + Math.floor(Math.random() * 100);
          state = { players: [ctx.senderJid], secret, triesLeft: 7, guesses: [] };
          save(db, groupId, 'adivina', state);
          await ctx.reply(`🔢 *¡Adivina el número!*\n\nEstoy pensando un número del *1 al 100*. Tienen *7 intentos* entre todos.\n\nAdivina con /adivina <número>. El que lo atine gana *30 créditos*.`);
          return;
        }
        await ctx.reply(`🔢 *Adivina el número en curso*\n\nQuedan *${state.triesLeft} intentos*. Ya dijeron: ${state.guesses.join(', ') || 'ninguno todavía'}.\n\nAdivina con /adivina <número del 1 al 100>.`);
        return;
      }
      if (!state) {
        await ctx.reply('No hay ningún número que adivinar, wey. Empieza con /adivina.');
        return;
      }
      const n = Number.parseInt(arg, 10);
      if (!/^\d+$/.test(arg) || n < 1 || n > 100) {
        await ctx.reply('Nel, wey. El número va del 1 al 100. Uso: /adivina 42');
        return;
      }
      if (state.guesses.includes(n)) {
        await ctx.reply(`Ese ${n} ya lo dijeron, wey. Prueba otro.`);
        return;
      }
      state.guesses.push(n);
      state.triesLeft -= 1;
      const hint = adivinaHint(state.secret, n);
      if (hint === 'acierto') {
        clearGameSession(db, groupId, 'adivina');
        const balance = award(db, ctx.senderJid, groupId, 30, 10, 'Adivina el número');
        await ctx.reply(`🎉 *¡${ctx.senderName} lo adivinó!*\n\nEl número era *${state.secret}*. Ganaste *30 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /adivina para otro número.`);
        return;
      }
      if (state.triesLeft <= 0) {
        clearGameSession(db, groupId, 'adivina');
        await ctx.reply(`💀 *Se acabaron los intentos, wey.*\n\nEl número era *${state.secret}*. Ni modo. Escribe /adivina para otro.`);
        return;
      }
      save(db, groupId, 'adivina', state);
      await ctx.reply(`🔢 ${n} no es... el número es *${hint === 'mayor' ? 'MAYOR' : 'MENOR'}* que ${n}.\n\nQuedan *${state.triesLeft} intentos*. Ya dijeron: ${state.guesses.join(', ')}.`);
    },
  },
  {
    name: 'naval',
    description: 'Batalla naval contra alguien: /naval @rival y dispara con /naval <C4>.',
    usage: '/naval [@rival | <coordenada>]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const rival = ctx.mentionedJids[0];
      if (rival) {
        if (rival === ctx.senderJid) {
          await ctx.reply('Nel, wey, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<NavalState>(db, groupId, 'naval')) {
          await ctx.reply('Ya hay una batalla naval en curso en este grupo, wey.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`Nel, wey, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'naval', ctx.senderJid, rival);
        await ctx.reply(`🚢 *¡Reto de batalla naval!*\n\n${short(ctx.senderJid)} retó a ${short(rival)}.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). Cada quien tiene 5 barcos escondidos. El que hunda toda la flota enemiga gana *50 créditos*.`);
        return;
      }
      const state = load<NavalState>(db, groupId, 'naval');
      if (!state) {
        await ctx.reply('Nel, wey. Uso: /naval @rival para retar a alguien. Cuando acepte, dispara con /naval <coordenada> (ej: /naval C4).');
        return;
      }
      const coord = parseNavalCoord(ctx.args[0] ?? '');
      if (!coord) {
        await ctx.reply('Nel, wey. Usa una coordenada como /naval C4 (columnas A-J, filas 1-10).');
        return;
      }
      if (state.players[state.turnIdx] !== ctx.senderJid) {
        await ctx.reply(`Nel, wey, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
        return;
      }
      const foe = state.players[state.turnIdx === 0 ? 1 : 0];
      const myShots = state.shots[ctx.senderJid];
      if (myShots[coord.r][coord.c]) {
        await ctx.reply('Ahí ya disparaste, wey. Elige otra coordenada.');
        return;
      }
      const hit = state.ships[foe][coord.r][coord.c];
      myShots[coord.r][coord.c] = hit ? 'hit' : 'miss';
      const label = `${String.fromCharCode(65 + coord.c)}${coord.r + 1}`;
      // ¿Quedan barcos enemigos?
      let enemyLeft = 0;
      for (let r = 0; r < 10; r++) {
        for (let c = 0; c < 10; c++) {
          if (state.ships[foe][r][c] && myShots[r][c] !== 'hit') enemyLeft++;
        }
      }
      if (enemyLeft === 0) {
        clearGameSession(db, groupId, 'naval');
        const balance = award(db, ctx.senderJid, groupId, 50, 20, 'Ganó la batalla naval');
        const img = await renderNaval(state.ships[ctx.senderJid], state.shots[ctx.senderJid], state.shots[foe]);
        await sendImage(ctx, img, `🏆 *¡${short(ctx.senderJid)} hundió toda la flota enemiga!*\n\nÚltimo disparo en ${label}: ¡impacto! Se llevó *50 créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      state.turnIdx = state.turnIdx === 0 ? 1 : 0;
      save(db, groupId, 'naval', state);
      const img = await renderNaval(state.ships[ctx.senderJid], state.shots[ctx.senderJid], state.shots[foe]);
      await sendImage(ctx, img, `🚢 ${short(ctx.senderJid)} disparó en *${label}*: ${hit ? '💥 ¡IMPACTO! Le dio a un barco.' : '💦 Agua... falló.'}\n\nBarcos enemigos por hundir: ${enemyLeft} casillas.\n\nLe toca a ${short(foe)}. Dispara con /naval <coordenada>.`);
    },
  },
  {
    name: 'impostor',
    description: 'Encuentra al impostor: todos reciben una palabra menos uno. Vota con /impostor votar @x.',
    usage: '/impostor [unirse|empezar|votar @x|estado]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      let state = load<ImpostorState>(db, groupId, 'impostor');
      if (!sub) {
        if (!state) {
          const st: ImpostorState = { players: [ctx.senderJid], status: 'lobby', creator: ctx.senderJid, impostor: null, crewWord: null, impostorWord: null, votes: {} };
          save(db, groupId, 'impostor', st);
          await ctx.reply(
            `🕵️ *¡Partida de El Impostor!*\n\n${short(ctx.senderJid)} abrió el lobby. ¿Quién juega? (3 a 8 jugadores)\n\n• Únete con /impostor unirse\n• El creador empieza con /impostor empezar\n\nCómo se juega: todos reciben la misma palabra por DM... menos el impostor, que recibe otra parecida. Platiquen, descubran quién miente y voten con /impostor votar @sospechoso. Si sacan al impostor, la tripulación gana 25 créditos cada uno; si no, el impostor se lleva 60.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🕵️ *Lobby de El Impostor (${state.players.length}/8)*\n\nJugadores: ${state.players.map(short).join(', ')}\n\n• Únete con /impostor unirse\n• El creador (${short(state.creator)}) empieza con /impostor empezar`);
          return;
        }
        await ctx.reply(`🕵️ *El Impostor en curso*\n\nQuedan ${state.players.length} jugadores. Voten con /impostor votar @sospechoso.\n\nVotos: ${Object.entries(state.votes).map(([v, t]) => `${short(v)} → ${short(t)}`).join(', ') || 'ninguno todavía'}.`);
        return;
      }
      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay lobby de El Impostor abierto, wey. Ábrelo con /impostor.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esa partida ya empezó, wey. Espera a la próxima.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en el lobby, wey.');
          return;
        }
        if (state.players.length >= 8) {
          await ctx.reply('El lobby está lleno, wey (8 jugadores máximo).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'impostor');
        if (busy) {
          await ctx.reply(`Nel, wey, ya estás en una partida de ${busy}. Termínala o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'impostor', state);
        await ctx.reply(`🕵️ ${short(ctx.senderJid)} se unió a El Impostor. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 3 ? `El creador (${short(state.creator)}) puede empezar con /impostor empezar.` : 'Faltan jugadores (mínimo 3).'}`);
        return;
      }
      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay lobby de El Impostor esperando, wey. Ábrelo con /impostor.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar, wey.`);
          return;
        }
        if (state.players.length < 3) {
          await ctx.reply('Faltan jugadores, wey. Mínimo 3 para jugar El Impostor.');
          return;
        }
        const words = impostorWords();
        const impostor = state.players[Math.floor(Math.random() * state.players.length)];
        state.impostor = impostor;
        state.crewWord = words.crew;
        state.impostorWord = words.impostor;
        state.status = 'playing';
        state.votes = {};
        save(db, groupId, 'impostor', state);
        let dmFail = false;
        for (const p of state.players) {
          const isImp = p === impostor;
          const ok = await dm(ctx, p, isImp
            ? `🕵️ *Eres EL IMPOSTOR, wey.*\n\nTu palabra secreta es: *${words.impostor}*\n\nLos demás recibieron otra palabra parecida. Finge que sabes de qué hablan, no te delates. Si no te descubren, ganas *60 créditos*.`
            : `🕵️ *Tu palabra secreta es: ${words.crew}*\n\nAlguien del grupo recibió otra palabra parecida: es el impostor. Platiquen en el grupo, hagan preguntas y voten con /impostor votar @sospechoso. Si lo sacan, cada tripulante gana *25 créditos*.`);
          if (!ok) dmFail = true;
        }
        await ctx.reply(
          `🕵️ *¡Arrancó El Impostor!*\n\nLes mandé su palabra secreta por DM a cada uno. Uno de ustedes recibió una palabra DIFERENTE. 👀\n\nPlatiquen, pregunten cosas y cuando tengan sospechoso voten con /impostor votar @sospechoso. Cuando todos voten, se revela todo.${dmFail ? '\n\n⚠️ A alguien no le llegó el DM: mándenme un mensaje primero para que les pueda escribir.' : ''}`,
        );
        return;
      }
      if (sub === 'votar') {
        if (!state || state.status !== 'playing') {
          await ctx.reply('No hay partida de El Impostor en curso, wey.');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (!target || !state.players.includes(target)) {
          await ctx.reply('¿A quién acusas, wey? Uso: /impostor votar @sospechoso (tiene que estar jugando).');
          return;
        }
        if (!state.players.includes(ctx.senderJid)) {
          await ctx.reply('Tú no estás jugando, wey.');
          return;
        }
        state.votes[ctx.senderJid] = target;
        const voted = Object.keys(state.votes).length;
        if (voted < state.players.length) {
          save(db, groupId, 'impostor', state);
          await ctx.reply(`🗳️ ${short(ctx.senderJid)} votó por ${short(target)}. Van ${voted}/${state.players.length} votos.`);
          return;
        }
        // Tally.
        const tally = new Map<string, number>();
        for (const t of Object.values(state.votes)) tally.set(t, (tally.get(t) ?? 0) + 1);
        const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
        const [top, topVotes] = sorted[0];
        const tied = sorted.length > 1 && sorted[1][1] === topVotes;
        clearGameSession(db, groupId, 'impostor');
        if (tied) {
          const balance = award(db, state.impostor!, groupId, 60, 20, 'El impostor escapó (empate)');
          await ctx.reply(`🕵️ *¡Empate en la votación!* Nadie fue expulsado y el impostor se escapó...\n\nEl impostor era ${short(state.impostor!)} (su palabra era *${state.impostorWord}*). Se lleva *60 créditos*. 💰 Saldo: ${balance} créditos.`);
          return;
        }
        if (top === state.impostor) {
          for (const p of state.players) {
            if (p !== state.impostor) award(db, p, groupId, 25, 10, 'Atraparon al impostor');
          }
          await ctx.reply(`🎉 *¡Lo atraparon, wey!*\n\n${short(top)} era EL IMPOSTOR (su palabra era *${state.impostorWord}*, la de los demás era *${state.crewWord}*).\n\nCada tripulante gana *25 créditos*. ¡Buen ojo, compas!`);
          return;
        }
        const balance = award(db, state.impostor!, groupId, 60, 20, 'El impostor escapó');
        await ctx.reply(`😱 *¡Se equivocaron, wey!*\n\nExpulsaron a ${short(top)}, que era inocente (su palabra era *${state.crewWord}*).\n\nEl impostor era ${short(state.impostor!)} (palabra *${state.impostorWord}*). Se lleva *60 créditos*. 💰 Saldo: ${balance} créditos.`);
        return;
      }
      if (sub === 'estado') {
        if (!state) {
          await ctx.reply('No hay partida de El Impostor, wey. Ábrela con /impostor.');
          return;
        }
        await ctx.reply(`🕵️ *El Impostor* — ${state.status === 'lobby' ? 'en lobby' : 'en curso'}\n\nJugadores: ${state.players.map(short).join(', ')}\nVotos: ${Object.keys(state.votes).length}/${state.players.length}`);
        return;
      }
      await ctx.reply('Nel, wey. Uso: /impostor, /impostor unirse, /impostor empezar, /impostor votar @x, /impostor estado.');
    },
  },
  {
    name: 'mafia',
    description: 'Mafia de 4 a 15: mafiosos, doctor, detective y aldeanos. Fases de noche y día.',
    usage: '/mafia [unirse|empezar|votar @x|noche|dia|estado] (matar/curar/investigar por DM)',
    category: 'juegos',
    groupOnly: false,
    handler: async (ctx) => {
      const db = ctx.db;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      // --- Acciones nocturnas por DM (el bot busca la partida del jugador) ---
      if (!ctx.groupId) {
        if (!['matar', 'curar', 'investigar', 'estado'].includes(sub)) {
          await ctx.reply('Nel, wey. En privado solo puedes hacer las acciones de la noche: /mafia matar @x (mafioso), /mafia curar @x (doctor) o /mafia investigar @x (detective).');
          return;
        }
        const sessions = listGameSessionsByKind(db, 'mafia');
        let found: { groupId: string; state: MafiaState } | null = null;
        for (const s of sessions) {
          try {
            const st = JSON.parse(s.state) as MafiaState;
            if (st.players.includes(ctx.senderJid) && st.status === 'night') { found = { groupId: s.group_id, state: st }; break; }
          } catch { /* ignorar */ }
        }
        if (!found) {
          await ctx.reply('Nel, wey, no estás en ninguna partida de mafia en fase de noche.');
          return;
        }
        const { groupId, state } = found;
        const role = state.roles[ctx.senderJid];
        if (!state.alive.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás muerto en esta partida, wey. Solo miras. 👀');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (sub === 'estado') {
          await ctx.reply(`🌃 *Mafia — noche ${state.day}*\n\nVivos: ${state.alive.length}. Tu rol: ${role}.\n\nAcciones: /mafia matar @x (mafioso), /mafia curar @x (doctor), /mafia investigar @x (detective).`);
          return;
        }
        if (!target || !state.alive.includes(target)) {
          await ctx.reply('Menciona a alguien vivo, wey. Uso: /mafia matar @x');
          return;
        }
        if (sub === 'matar') {
          if (role !== 'mafia') {
            await ctx.reply('Nel, wey, tú no eres mafioso. No puedes matar a nadie.');
            return;
          }
          state.killVotes[ctx.senderJid] = target;
          save(db, groupId, 'mafia', state);
          await ctx.reply(`🔪 Anotado: quieres matar a ${short(target)}. Cuando todos los mafiosos voten (o el creador avance con /mafia noche en el grupo), se ejecuta.`);
          return;
        }
        if (sub === 'curar') {
          if (role !== 'doctor') {
            await ctx.reply('Nel, wey, tú no eres el doctor.');
            return;
          }
          state.heal = target;
          save(db, groupId, 'mafia', state);
          await ctx.reply(`💉 Anotado: esta noche curas a ${short(target)}. Si lo atacan, sobrevive.`);
          return;
        }
        if (sub === 'investigar') {
          if (role !== 'detective') {
            await ctx.reply('Nel, wey, tú no eres el detective.');
            return;
          }
          if (state.investigated[target]) {
            await ctx.reply('Ya investigaste a esa persona, wey. Una por noche.');
            return;
          }
          state.investigated[target] = true;
          save(db, groupId, 'mafia', state);
          const isMafia = state.roles[target] === 'mafia';
          await ctx.reply(`🔍 Investigaste a ${short(target)}: ${isMafia ? '¡ES MAFIA! 🚨' : 'no es mafia, es inocente.'}`);
          return;
        }
        return;
      }
      // --- Grupo ---
      const groupId = ctx.groupId;
      let state = load<MafiaState>(db, groupId, 'mafia');
      if (!sub) {
        if (!state) {
          const st: MafiaState = { players: [ctx.senderJid], status: 'lobby', creator: ctx.senderJid, roles: {}, alive: [], day: 1, killVotes: {}, heal: null, investigated: {}, votes: {} };
          save(db, groupId, 'mafia', st);
          await ctx.reply(
            `🌃 *¡Partida de Mafia!*\n\n${short(ctx.senderJid)} abrió el lobby. ¿Quién juega? (4 a 15 jugadores)\n\n• Únete con /mafia unirse\n• El creador empieza con /mafia empezar\n\nRoles: mafiosos, doctor (cura de noche), detective (investiga de noche) y aldeanos. De noche los mafiosos matan por DM, de día todos votan en el grupo con /mafia votar @x. Ganan 40 créditos los del bando ganador.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🌃 *Lobby de Mafia (${state.players.length}/15)*\n\nJugadores: ${state.players.map(short).join(', ')}\n\n• Únete con /mafia unirse\n• El creador (${short(state.creator)}) empieza con /mafia empezar`);
          return;
        }
        await ctx.reply(`🌃 *Mafia — ${state.status === 'night' ? `noche ${state.day}` : `día ${state.day}`}*\n\nVivos (${state.alive.length}): ${state.alive.map(short).join(', ')}\n\nTu rol te llegó por DM. De noche actúen por DM; de día voten con /mafia votar @x. El creador avanza con /mafia noche o /mafia dia.`);
        return;
      }
      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay lobby de Mafia abierto, wey. Ábrelo con /mafia.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esa partida ya empezó, wey. Espera a la próxima.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en el lobby, wey.');
          return;
        }
        if (state.players.length >= 15) {
          await ctx.reply('El lobby está lleno, wey (15 jugadores máximo).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'mafia');
        if (busy) {
          await ctx.reply(`Nel, wey, ya estás en una partida de ${busy}. Termínala o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'mafia', state);
        await ctx.reply(`🌃 ${short(ctx.senderJid)} se unió a la Mafia. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 4 ? `El creador (${short(state.creator)}) puede empezar con /mafia empezar.` : 'Faltan jugadores (mínimo 4).'}`);
        return;
      }
      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay lobby de Mafia esperando, wey. Ábrelo con /mafia.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar, wey.`);
          return;
        }
        if (state.players.length < 4) {
          await ctx.reply('Faltan jugadores, wey. Mínimo 4 para jugar Mafia.');
          return;
        }
        const roles = mafiaRoles(state.players.length);
        state.roles = {};
        state.players.forEach((p, i) => { state.roles[p] = roles[i]; });
        state.alive = [...state.players];
        state.status = 'night';
        state.day = 1;
        state.killVotes = {};
        state.heal = null;
        state.investigated = {};
        state.votes = {};
        save(db, groupId, 'mafia', state);
        let dmFail = false;
        const roleText: Record<MafiaRole, string> = {
          mafia: '🔪 *Eres MAFIA.*\n\nDe noche, mándame por DM /mafia matar @victima. Hablen entre mafiosos y maten a alguien cada noche sin que los descubran. Si los mafiosos igualan o superan a los inocentes, ganan.',
          doctor: '💉 *Eres el DOCTOR.*\n\nCada noche, mándame por DM /mafia curar @alguien. Si los mafiosos atacan a esa persona, sobrevive.',
          detective: '🔍 *Eres el DETECTIVE.*\n\nCada noche, mándame por DM /mafia investigar @alguien y te digo si es mafia o inocente. Una investigación por noche.',
          aldeano: '🧑‍🌾 *Eres ALDEANO.*\n\nDe día vota en el grupo con /mafia votar @sospechoso para linchar a quien creas mafioso. Si eliminan a toda la mafia, ganan los inocentes.',
        };
        for (const p of state.players) {
          const ok = await dm(ctx, p, `🌃 *Tu rol en la Mafia:*\n\n${roleText[state.roles[p]]}\n\nNo le digas tu rol a nadie.`);
          if (!ok) dmFail = true;
        }
        await ctx.reply(
          `🌃 *¡Arrancó la Mafia! Noche ${state.day}.*\n\nLes mandé su rol secreto por DM a cada uno.\n\n🌙 Mafiosos: mándenme /mafia matar @x por DM. Doctor: /mafia curar @x. Detective: /mafia investigar @x.\n\nCuando estén listos, el creador avanza con /mafia noche.${dmFail ? '\n\n⚠️ A alguien no le llegó el DM: mándenme un mensaje primero para que les pueda escribir.' : ''}`,
        );
        return;
      }
      if (sub === 'noche') {
        if (!state || state.status !== 'night') {
          await ctx.reply('Nel, wey, no estamos en fase de noche.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede avanzar la noche, wey.`);
          return;
        }
        // La víctima es la más votada por los mafiosos (empate: la primera).
        const tally = new Map<string, number>();
        for (const t of Object.values(state.killVotes)) tally.set(t, (tally.get(t) ?? 0) + 1);
        const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
        let victim: string | null = sorted.length > 0 ? sorted[0][0] : null;
        let saved = false;
        if (victim && state.heal === victim) {
          saved = true;
          victim = null;
        }
        let deadMsg = '🌅 *Amaneció... y nadie murió esta noche.* El doctor hizo su chamba o la mafia no se puso de acuerdo.';
        if (victim) {
          state.alive = state.alive.filter((p) => p !== victim);
          const roleNames: Record<MafiaRole, string> = { mafia: '🔪 Mafioso', doctor: '💉 Doctor', detective: '🔍 Detective', aldeano: '🧑‍🌾 Aldeano' };
          deadMsg = `🌅 *Amaneció... y ${short(victim)} apareció muerto.* Era ${roleNames[state.roles[victim]]}.`;
        } else if (saved) {
          deadMsg = '🌅 *Amaneció... y nadie murió.* El doctor salvó a alguien esta noche. 💉';
        }
        state.killVotes = {};
        state.heal = null;
        state.investigated = {};
        state.votes = {};
        state.status = 'day';
        // ¿Ya ganó alguien?
        const mafiaAlive = state.alive.filter((p) => state.roles[p] === 'mafia').length;
        const innocentsAlive = state.alive.length - mafiaAlive;
        if (mafiaAlive === 0 || mafiaAlive >= innocentsAlive) {
          const winners = mafiaAlive === 0 ? state.alive : state.alive.filter((p) => state.roles[p] === 'mafia');
          const side = mafiaAlive === 0 ? 'los INOCENTES' : 'la MAFIA';
          clearGameSession(db, groupId, 'mafia');
          for (const w of winners) award(db, w, groupId, 40, 20, 'Ganó la Mafia');
          await ctx.reply(`${deadMsg}\n\n🏆 *¡Se acabó! Ganaron ${side}:* ${winners.map(short).join(', ')}. Cada uno se lleva *40 créditos*.`);
          return;
        }
        save(db, groupId, 'mafia', state);
        await ctx.reply(`${deadMsg}\n\n☀️ *Día ${state.day}:* platiquen, acusen y voten con /mafia votar @sospechoso. Cuando todos voten o el creador lo decida, se avanza con /mafia dia.`);
        return;
      }
      if (sub === 'votar') {
        if (!state || state.status !== 'day') {
          await ctx.reply('Nel, wey, las votaciones son de día. Espera a que amanezca.');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (!target || !state.alive.includes(target)) {
          await ctx.reply('¿A quién linchamos, wey? Uso: /mafia votar @sospechoso (tiene que estar vivo).');
          return;
        }
        if (!state.alive.includes(ctx.senderJid)) {
          await ctx.reply('Los muertos no votan, wey. 👀');
          return;
        }
        state.votes[ctx.senderJid] = target;
        save(db, groupId, 'mafia', state);
        await ctx.reply(`🗳️ ${short(ctx.senderJid)} votó por linchar a ${short(target)}. Van ${Object.keys(state.votes).length}/${state.alive.length} votos. El creador cierra con /mafia dia.`);
        return;
      }
      if (sub === 'dia') {
        if (!state || state.status !== 'day') {
          await ctx.reply('Nel, wey, no estamos en fase de día.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede cerrar el día, wey.`);
          return;
        }
        const tally = new Map<string, number>();
        for (const t of Object.values(state.votes)) tally.set(t, (tally.get(t) ?? 0) + 1);
        const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
        const roleNames: Record<MafiaRole, string> = { mafia: '🔪 Mafioso', doctor: '💉 Doctor', detective: '🔍 Detective', aldeano: '🧑‍🌾 Aldeano' };
        let msg: string;
        if (sorted.length === 0) {
          msg = '🌙 Nadie votó, wey. Se hizo de noche sin linchamiento.';
        } else {
          const [top, topVotes] = sorted[0];
          const tied = sorted.length > 1 && sorted[1][1] === topVotes;
          if (tied) {
            msg = '🌙 Empate en la votación, wey. Nadie fue linchado hoy.';
          } else {
            state.alive = state.alive.filter((p) => p !== top);
            msg = `⚖️ *El grupo linchó a ${short(top)}.* Era ${roleNames[state.roles[top]]}.`;
          }
        }
        state.votes = {};
        state.killVotes = {};
        state.heal = null;
        state.investigated = {};
        const mafiaAlive = state.alive.filter((p) => state.roles[p] === 'mafia').length;
        const innocentsAlive = state.alive.length - mafiaAlive;
        if (mafiaAlive === 0 || mafiaAlive >= innocentsAlive) {
          const winners = mafiaAlive === 0 ? state.alive : state.alive.filter((p) => state.roles[p] === 'mafia');
          const side = mafiaAlive === 0 ? 'los INOCENTES' : 'la MAFIA';
          clearGameSession(db, groupId, 'mafia');
          for (const w of winners) award(db, w, groupId, 40, 20, 'Ganó la Mafia');
          await ctx.reply(`${msg}\n\n🏆 *¡Se acabó! Ganaron ${side}:* ${winners.map(short).join(', ')}. Cada uno se lleva *40 créditos*.`);
          return;
        }
        state.day += 1;
        state.status = 'night';
        save(db, groupId, 'mafia', state);
        await ctx.reply(`${msg}\n\n🌙 *Cae la noche ${state.day}.* Mafiosos, doctor y detective: actúen por DM. El creador avanza con /mafia noche.`);
        return;
      }
      if (sub === 'estado') {
        if (!state) {
          await ctx.reply('No hay partida de Mafia, wey. Ábrela con /mafia.');
          return;
        }
        await ctx.reply(`🌃 *Mafia — ${state.status === 'lobby' ? 'en lobby' : state.status === 'night' ? `noche ${state.day}` : `día ${state.day}`}*\n\nVivos (${state.alive.length}): ${state.alive.map(short).join(', ') || state.players.map(short).join(', ')}\nVotos: ${Object.keys(state.votes).length}`);
        return;
      }
      if (['matar', 'curar', 'investigar'].includes(sub)) {
        await ctx.reply('Nel, wey, esas acciones son secretas: mándamelas por DM, no en el grupo. 😅');
        return;
      }
      await ctx.reply('Nel, wey. Uso: /mafia, /mafia unirse, /mafia empezar, /mafia votar @x, /mafia noche, /mafia dia, /mafia estado.');
    },
  },
  {
    name: 'triviagrupo',
    description: 'Trivia en grupo: 5 rondas, puntos por respuesta correcta, premio al ganador.',
    usage: '/triviagrupo',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')) {
        const s = load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')!;
        await ctx.reply(`Ya hay una trivia de grupo en curso, wey.\n\n${triviaText(s.question)}`);
        return;
      }
      if (load<TriviaState>(ctx.db, ctx.groupId, 'trivia')) {
        await ctx.reply('Nel, wey, ya hay una trivia normal en curso. Termina esa primero.');
        return;
      }
      const { question, index } = randomTrivia();
      const state: TriviaGrupoState = {
        players: [ctx.senderJid], round: 1, totalRounds: 5, scores: {}, used: [index], qIndex: index, question,
      };
      save(ctx.db, ctx.groupId, 'triviagrupo', state);
      await ctx.reply(
        `🏆 *¡Trivia en grupo!* 5 rondas, 1 punto por respuesta correcta. El que más puntos tenga se lleva *50 créditos*.\n\n*Ronda 1/5:*\n${triviaText(question)}`,
      );
    },
  },
  {
    name: 'anagrama',
    description: 'Ordena las letras antes que nadie: el primero que escriba la palabra gana.',
    usage: '/anagrama',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<WordState>(ctx.db, ctx.groupId, 'anagrama');
      if (existing) {
        await ctx.reply(`Ya hay un anagrama en curso, wey: *${existing.shown.toUpperCase()}*\n\nEscribe la palabra ordenada en el chat. El primero gana *20 créditos*.`);
        return;
      }
      const word = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
      const scrambled = scrambleWord(word);
      const state: WordState = { players: [ctx.senderJid], word, shown: scrambled };
      save(ctx.db, ctx.groupId, 'anagrama', state);
      await ctx.reply(`🔤 *¡Anagrama!*\n\nOrdena estas letras: *${scrambled.toUpperCase()}*\n\nEscribe la palabra en el chat. El primero que la escriba bien gana *20 créditos*.`);
    },
  },
  {
    name: 'mates',
    description: 'Carrera de cálculo mental: 5 rondas, el más rápido en responder suma.',
    usage: '/mates',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<MatesState>(ctx.db, ctx.groupId, 'mates');
      if (existing) {
        await ctx.reply(`Ya hay una carrera de mates en curso, wey. Ronda ${existing.round}/${existing.totalRounds}: ¿cuánto es *${existing.qText}*? Responde con el número en el chat.`);
        return;
      }
      const q = randomMathQuestion();
      const state: MatesState = { players: [ctx.senderJid], round: 1, totalRounds: 5, scores: {}, qText: q.text, qAnswer: q.answer };
      save(ctx.db, ctx.groupId, 'mates', state);
      await ctx.reply(`🧮 *¡Carrera de mates!* 5 rondas, el más rápido en responder suma 1 punto. El ganador se lleva *50 créditos*.\n\n*Ronda 1/5:* ¿cuánto es *${q.text}*? ¡Responde con el número en el chat!`);
    },
  },
  {
    name: 'distinto',
    description: 'Encuentra el distinto: una cuadrícula donde una casilla es diferente. Responde /distinto <A1>.',
    usage: '/distinto [coordenada]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const arg = (ctx.args[0] ?? '').toUpperCase();
      let state = load<DistintoState>(ctx.db, ctx.groupId, 'distinto');
      if (arg) {
        if (!state) {
          await ctx.reply('No hay ningún distinto activo, wey. Empieza con /distinto.');
          return;
        }
        const coord = parseDistintoCoord(arg);
        if (!coord) {
          await ctx.reply('Nel, wey. Usa una coordenada como /distinto C3 (columnas A-E, filas 1-5).');
          return;
        }
        if (coord.row === state.target.row && coord.col === state.target.col) {
          clearGameSession(ctx.db, ctx.groupId, 'distinto');
          const balance = award(ctx.db, ctx.senderJid, ctx.groupId, 25, 10, 'Encontró el distinto');
          await ctx.reply(`🎉 *¡${ctx.senderName} encontró el distinto en ${state.targetLabel}!*\n\nTenía buen ojo, wey. Ganaste *25 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nEscribe /distinto para otra cuadrícula.`);
          return;
        }
        await ctx.reply(`Nel, ${short(ctx.senderJid)}, en ${arg} no es. Sigue buscando, compa. 👀`);
        return;
      }
      if (state) {
        await ctx.reply('Ya hay un distinto en curso, wey. Mira la imagen de arriba y responde con /distinto <coordenada> (ej: /distinto C3).');
        return;
      }
      const target = distintoTarget();
      const shape = Math.random() < 0.5;
      state = { players: [ctx.senderJid], targetLabel: target.label, target, shape };
      save(ctx.db, ctx.groupId, 'distinto', state);
      const img = await renderDistinto(target, shape);
      await sendImage(ctx, img, `🔍 *¡Encuentra el distinto!*\n\nHay 25 figuras y UNA es diferente (otro color o otra forma). ¿Dónde está?\n\nResponde con /distinto <coordenada> (ej: /distinto C3). El primero que la encuentre gana *25 créditos*.`);
    },
  },
  {
    name: 'completa',
    description: 'Completa la palabra: salen algunas letras y gana quien la escriba primero.',
    usage: '/completa',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<WordState>(ctx.db, ctx.groupId, 'completa');
      if (existing) {
        await ctx.reply(`Ya hay una palabra en curso, wey: *${existing.shown.toUpperCase()}*\n\nEscribe la palabra completa en el chat. El primero gana *20 créditos*.`);
        return;
      }
      const word = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
      const masked = maskWord(word);
      const state: WordState = { players: [ctx.senderJid], word, shown: masked };
      save(ctx.db, ctx.groupId, 'completa', state);
      await ctx.reply(`🔤 *¡Completa la palabra!*\n\n*${masked.toUpperCase()}*\n\nEscribe la palabra completa en el chat. El primero que la escriba bien gana *20 créditos*.`);
    },
  },
  {
    name: 'adivinapj',
    description: 'Adivina el personaje de anime: sale pixelado y gana quien escriba su nombre.',
    usage: '/adivinapj',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<AdivinaPjState>(ctx.db, ctx.groupId, 'adivinapj');
      if (existing) {
        await ctx.reply('Ya hay un personaje pixelado en curso, wey. Escribe su nombre en el chat.');
        return;
      }
      const ch = randomCharacter();
      const card = await renderCard(ch);
      const pixelated = await pixelateImage(card, 14);
      const firstName = ch.name.split(' ')[0];
      const state: AdivinaPjState = { players: [ctx.senderJid], characterId: ch.id, characterName: ch.name, firstName };
      save(ctx.db, ctx.groupId, 'adivinapj', state);
      await sendImage(ctx, pixelated, `🕵️ *¡Adivina el personaje!*\n\n¿Quién es este personaje de anime? Está todo pixelado, wey.\n\nEscribe su nombre en el chat. El primero que lo escriba bien gana *30 créditos*.`);
    },
  },
];
