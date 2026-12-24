/**
 * Lote 3 — Minijogos no chat (FMA → CHAKA BOT).
 *
 * Todos com prefixo `/` (nunca `.`), sem limites diários, en español.
 * Estado no SQLite (tabela game_sessions, uma por grupo e tipo) com expiração
 * (5-10 min sem jogada, 30 min a máfia). Tabuleiros em imagem com sharp
 * (ttt, c4, damas, naval, distinto, adivinapj); el resto es texto.
 *
 * Regras: um jogador só entra numa partida competitiva por vez por grupo.
 * Los juegos rápidos (trivia, anagrama, completa, mates, adivinapj, adivina)
 * se respondem no chat e qualquer um pode responder.
 */
import type { CommandContext, CommandDef } from '../types';
import { replyWithGif } from '../media/gifs';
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
  newC4Board,
  c4Drop,
  c4Winner,
  newDamasBoard,
  parseDamasCoord,
  damasCoordName,
  damasMove,
  damasCount,
  damasHasMove,
  newNavalBoard,
  parseNavalCoord,
  newUnoDeck,
  unoCardLabel,
  unoCardEmoji,
  unoCardShort,
  unoHandCompact,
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
import { renderResultCard, renderDuel, replyImage } from '../media/visual';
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

/** O jogador já tá em outra partida competitiva desse grupo? */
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

/** Tarjeta de resultado (victoria/derrota) como imagen; si falla, texto. */
async function replyResult(
  ctx: CommandContext,
  opts: { title: string; subtitle?: string; amount: number; balance: number; outcome: 'win' | 'lose' | 'draw' | 'info' },
  caption: string,
): Promise<void> {
  try {
    const img = await renderResultCard(opts);
    await replyImage(ctx, img, caption);
  } catch {
    await ctx.reply(caption);
  }
}

/** Tarjeta del duelo (barras de HP) como imagen; si falla, texto. */
async function replyDuel(
  ctx: CommandContext,
  state: DueloState,
  caption: string,
): Promise<void> {
  try {
    const img = await renderDuel({
      names: [short(state.players[0]), short(state.players[1])],
      hp: [state.hp[state.players[0]] ?? 0, state.hp[state.players[1]] ?? 0],
      pot: state.pot,
      turnName: short(state.players[state.turnIdx]),
    });
    await replyImage(ctx, img, caption);
  } catch {
    await ctx.reply(caption);
  }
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
  return `❓ *Trivia — ${q.category}*\n\n${q.q}\n\n${opts}\n\nResponde /respuesta <n> · 🥇 25 créditos`;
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
    await ctx.reply(`🎉 *¡${ctx.senderName} ordenó primero!* La palabra era *${anagrama.word.toUpperCase()}*. +20 créditos 💰 Saldo: ${balance}\nManda /anagrama para otra.`);
    return true;
  }

  // --- completa ---
  const completa = load<WordState>(db, groupId, 'completa');
  if (completa && norm === normalizeAnswer(completa.word)) {
    clearGameSession(db, groupId, 'completa');
    const balance = award(db, ctx.senderJid, groupId, 20, 10, 'Completa la palabra');
    await ctx.reply(`🎉 *¡${ctx.senderName} completó primero!* La palabra era *${completa.word.toUpperCase()}*. +20 créditos 💰 Saldo: ${balance}\nManda /completa para otra.`);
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
      await ctx.reply(`🎉 *¡${ctx.senderName} adivinó!* Era *${pj.characterName}*. +30 créditos 💰 Saldo: ${balance}\nManda /adivinapj para otro.`);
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
    await replyResult(
      ctx,
      { title: '¡TRIVIA!', subtitle: `Respuesta: ${trivia.question.options[trivia.question.answer]}`, amount: 25, balance, outcome: 'win' },
      `🎉 *¡${ctx.senderName} supo primero!* Respuesta: *${trivia.question.options[trivia.question.answer]}*. +25 créditos 💰 Saldo: ${balance}\nManda /trivia para otra.`,
    );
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
    await replyResult(
      ctx,
      { title: '¡FIN DE LA TRIVIA!', subtitle: `${short(winner)} · ${points} puntos`, amount: 50, balance, outcome: 'win' },
      `🏆 *¡Se acabó la trivia!*\nÚltima: *${correct}* (supo ${short(ctx.senderJid)})\n${board}\n${short(winner)} ganó *50 créditos* con ${points} puntos 💰 Saldo: ${balance}`,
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
    `✅ *¡Correcto, ${short(ctx.senderJid)}!* Era *${correct}*.\nMarcador: ${board}\n\n*Ronda ${state.round}/${state.totalRounds}:*\n${triviaText(question)}`,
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
    await replyResult(
      ctx,
      { title: '¡CARRERA DE MATES!', subtitle: `${short(winner)} · ${points} puntos`, amount: 50, balance, outcome: 'win' },
      `🏆 *¡Se acabó la carrera de mates!*\n${board}\n${short(winner)} fue el más rápido con ${points} puntos — +50 créditos 💰 Saldo: ${balance}`,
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
    `⚡ *¡${short(ctx.senderJid)} fue el más rápido!* ${oldText} = *${oldAnswer}*.\nMarcador: ${board}\n*Ronda ${state.round}/${state.totalRounds}:* ¿cuánto es *${q.text}*?`,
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
  return unoHandCompact(hand);
}

async function unoNotifyTurn(ctx: CommandContext, state: UnoState): Promise<void> {
  const next = state.players[state.turnIdx];
  const hand = state.hands[next] ?? [];
  const playableIdx = hand
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => unoPlayable(c, unoTop(state), state.activeColor));
  await dm(ctx, next, `🃏 *Tu turno en el UNO.*\nMesa: ${unoCardEmoji(unoTop(state))} ${unoCardLabel(unoTop(state))} (color: ${state.activeColor})\nTu mano: ${unoHandText(hand)}\n${playableIdx.length > 0 ? `Puedes jugar: ${playableIdx.map(({ i, c }) => `${i + 1}.${unoCardShort(c)}`).join(' ')}` : 'Sin jugada: usa /uno robar en el grupo.'}\nJuega con /uno jugar <carta> en el grupo.`);
}

async function unoAnnounce(ctx: CommandContext, state: UnoState, extra: string): Promise<void> {
  const top = unoTop(state);
  const counts = state.players.map((p) => `${short(p)}: ${state.hands[p]?.length ?? 0}`).join(' · ');
  const turn = state.players[state.turnIdx];
  await ctx.reply(
    `${extra}\n🃏 Mesa: ${unoCardEmoji(top)} ${unoCardLabel(top)} · ${counts}\nLe toca a ${short(turn)} — /uno jugar <carta> o /uno robar`,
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
        await ctx.reply(`Ya hay una trivia en curso.\n\n${triviaText(existing.question)}`);
        return;
      }
      if (load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')) {
        await ctx.reply('No, ya hay una trivia de grupo en curso. Termina esa primero.');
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
    description: 'Responde la trivia activa (número 1-4 o el texto).',
    usage: '/respuesta <número o texto>',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (!ctx.text.trim()) {
        await ctx.reply('¿Cuál es tu respuesta? Uso: /respuesta 2 (o escribe la respuesta en el chat).');
        return;
      }
      const grupo = load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo');
      if (grupo) {
        const res = checkTriviaAnswer(grupo.question, ctx.text);
        if (res === 'invalid') {
          await ctx.reply('No, esa no es una respuesta válida. Usa un número del 1 al 4 o el texto de una opción.');
          return;
        }
        if (res === 'wrong') {
          await ctx.reply(`No, ${short(ctx.senderJid)}, esa no es. Sigue intentando.`);
          return;
        }
        await finishTriviaGrupoRound(ctx, grupo);
        return;
      }
      const trivia = load<TriviaState>(ctx.db, ctx.groupId, 'trivia');
      if (!trivia) {
        await ctx.reply('No hay ninguna trivia activa. Empieza una con /trivia.');
        return;
      }
      const res = checkTriviaAnswer(trivia.question, ctx.text);
      if (res === 'invalid') {
        await ctx.reply('No, esa no es una respuesta válida. Usa un número del 1 al 4 o el texto de una opción.');
        return;
      }
      if (res === 'wrong') {
        await ctx.reply(`No, ${short(ctx.senderJid)}, esa no es. Sigue intentando.`);
        return;
      }
      clearGameSession(ctx.db, ctx.groupId, 'trivia');
      const balance = award(ctx.db, ctx.senderJid, ctx.groupId, 25, 10, 'Trivia');
      await replyResult(
        ctx,
        { title: '¡TRIVIA!', subtitle: `Respuesta: ${trivia.question.options[trivia.question.answer]}`, amount: 25, balance, outcome: 'win' },
        `🎉 *¡${ctx.senderName} supo primero!* Respuesta: *${trivia.question.options[trivia.question.answer]}*. +25 créditos 💰 Saldo: ${balance}\nManda /trivia para otra.`,
      );
    },
  },
  {
    name: 'jugada',
    description: 'Piedra, papel o tijera contra el CHAKA BOT (vale pedra/tesoura).',
    usage: '/jugada <piedra|papel|tijera>',
    category: 'juegos',
    handler: async (ctx) => {
      const move = normalizePptMove(ctx.args[0] ?? ctx.text);
      if (!move) {
        await ctx.reply('Jugada inválida. Usa: /jugada piedra, /jugada papel o /jugada tijera (también vale pedra y tesoura).');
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
            `🃏 *¡Mesa de UNO abierta!* ${short(ctx.senderJid)} abrió la mesa (2-8 jugadores).\nEntra con /uno unirse · el creador empieza con /uno empezar.\nMismo color, número o acción; +2/+4 roban. El primero sin cartas gana 100 créditos.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🃏 *Mesa de UNO (${state.players.length}/8)*\nJugadores: ${state.players.map(short).join(', ')}\nEntra con /uno unirse · el creador (${short(state.creator)}) empieza con /uno empezar`);
          return;
        }
        await unoAnnounce(ctx, state, '🃏 *UNO en curso*');
        return;
      }

      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay mesa de UNO abierta. Abre una con /uno.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esta partida ya empezó. Espera la próxima mesa.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en la mesa.');
          return;
        }
        if (state.players.length >= 8) {
          await ctx.reply('La mesa está llena (8 jugadores máx.).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'uno');
        if (busy) {
          await ctx.reply(`No, ya estás en una partida de ${busy}. Termina o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'uno', state);
        await ctx.reply(`🃏 ${short(ctx.senderJid)} entró a la mesa de UNO. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 2 ? `El creador (${short(state.creator)}) puede empezar con /uno empezar.` : 'Falta al menos 1 jugador.'}`);
        return;
      }

      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay mesa de UNO esperando jugadores. Abre una con /uno.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar la partida.`);
          return;
        }
        if (state.players.length < 2) {
          await ctx.reply('Faltan jugadores. Mínimo 2 para jugar UNO. Que alguien entre con /uno unirse.');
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
          await ctx.reply('El mazo se trabó. Intenta de nuevo con /uno empezar.');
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
        await unoAnnounce(ctx, state, `🃏 *¡Empieza el UNO!* 7 cartas para cada uno (mano en el DM).`);
        await unoNotifyTurn(ctx, state);
        return;
      }

      if (!state || state.status !== 'playing') {
        await ctx.reply('No hay partida de UNO en curso. Abre una con /uno.');
        return;
      }

      if (sub === 'mano') {
        const hand = state.hands[ctx.senderJid];
        if (!hand) {
          await ctx.reply('No estás en esta partida de UNO.');
          return;
        }
        const ok = await dm(ctx, ctx.senderJid, `🃏 *Tu mano:*\n${unoHandText(hand)}\nMesa: ${unoCardEmoji(unoTop(state))} ${unoCardLabel(unoTop(state))} (color: ${state.activeColor})`);
        await ctx.reply(ok ? 'Te mandé tu mano al DM. 📩' : 'No, no pude mandarte DM. Mándame un mensaje primero y luego /uno mano.');
        return;
      }

      if (sub === 'estado') {
        await unoAnnounce(ctx, state, '🃏 *Estado del UNO*');
        return;
      }

      if (sub === 'robar') {
        if (state.players[state.turnIdx] !== ctx.senderJid) {
          await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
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
          await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
          return;
        }
        if (state.pendingDraw > 0 && state.pendingFor === ctx.senderJid) {
          await ctx.reply(`Tienes que robar ${state.pendingDraw} cartas primero. Usa /uno robar.`);
          return;
        }
        if (!rest) {
          await ctx.reply('¿Qué carta? Uso: /uno jugar rojo 5 (o /uno jugar comodin azul, /uno jugar verde salto).');
          return;
        }
        const hand = state.hands[ctx.senderJid];
        const found = unoFindCard(hand, rest, state.activeColor);
        if (!found) {
          await ctx.reply(`No, no tienes esa carta en la mano. Pide tu mano con /uno mano.`);
          return;
        }
        if (!unoPlayable(found.card, unoTop(state), state.activeColor)) {
          await ctx.reply(`Esa carta no se puede jugar sobre ${unoCardLabel(unoTop(state))}. Tiene que ser del color ${state.activeColor}, mismo número o misma acción.`);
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
          await replyResult(
            ctx,
            { title: '¡UNO!', subtitle: `${short(ctx.senderJid)} se quedó sin cartas`, amount: 100, balance, outcome: 'win' },
            `🏆 *¡UNO!* ${short(ctx.senderJid)} se quedó sin cartas con ${unoCardEmoji(played)} ${unoCardLabel(played)} — +100 créditos 💰 Saldo: ${balance}\n¿Otra? Abre mesa con /uno.`,
          );
          return;
        }
        // Efectos.
        let steps = 1;
        let extra = '';
        if (played.kind === 'salto') { steps = 2; extra = ' Salto! El siguiente pierde su turno.'; }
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

      await ctx.reply('No. Uso: /uno, /uno unirse, /uno empezar, /uno jugar <carta>, /uno robar, /uno mano, /uno estado.');
    },
  },
  {
    name: 'ttt',
    description: 'Tres en raya contra alguien: /ttt @rival y juega con /ttt <1-9>.',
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
          await ctx.reply('No, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<TttState>(db, groupId, 'ttt')) {
          await ctx.reply('Ya hay un tres en raya en curso en este grupo. Espera a que termine.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`No, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'ttt', ctx.senderJid, rival);
        await ctx.reply(`⭕ ${short(ctx.senderJid)} desafió a ${short(rival)} al tres en raya. ${short(rival)}, acepta con /aceptar · 🥇 30 créditos`);
        return;
      }
      const state = load<TttState>(db, groupId, 'ttt');
      if (!state) {
        await ctx.reply('No. Uso: /ttt @rival para desafiar a alguien. Cuando acepte, juega con /ttt <número del 1 al 9>.');
        return;
      }
      const pos = Number.parseInt(arg, 10);
      if (!/^[1-9]$/.test(arg) || Number.isNaN(pos)) {
        await ctx.reply('Jugada inválida. Usa /ttt <número del 1 al 9> según el tablero.');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('No estás en esta partida.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turn === 'X' ? 0 : 1])}.`);
        return;
      }
      const next = tttPlay(state.board, pos - 1, state.turn);
      if (!next) {
        await ctx.reply('Esa casilla ya está ocupada. Elige otra.');
        return;
      }
      state.board = next;
      const winner = tttWinner(state.board);
      const img = await renderTtt(state.board);
      const markEmoji = state.turn === 'X' ? '❌' : '⭕';
      if (winner === 'draw') {
        clearGameSession(db, groupId, 'ttt');
        award(db, state.players[0], groupId, 5, 5, 'Empate en el tres en raya');
        award(db, state.players[1], groupId, 5, 5, 'Empate en el tres en raya');
        await sendImage(ctx, img, `⭕ *¡Empate!* 5 créditos para cada uno.`);
        return;
      }
      if (winner) {
        clearGameSession(db, groupId, 'ttt');
        const winnerJid = state.players[winner === 'X' ? 0 : 1];
        const balance = award(db, winnerJid, groupId, 30, 15, 'Ganó el tres en raya');
        await sendImage(ctx, img, `🏆 *¡${short(winnerJid)} ganó el tres en raya!* +30 créditos 💰 Saldo: ${balance}`);
        return;
      }
      state.turn = state.turn === 'X' ? 'O' : 'X';
      save(db, groupId, 'ttt', state);
      const nextJid = state.players[state.turn === 'X' ? 0 : 1];
      await sendImage(ctx, img, `⭕ ${short(ctx.senderJid)} puso ${markEmoji} en la casilla ${pos}\nLe toca a ${short(nextJid)} (${state.turn === 'X' ? '❌' : '⭕'}). /ttt <1-9>`);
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
          await ctx.reply('No, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<C4State>(db, groupId, 'c4')) {
          await ctx.reply('Ya hay un Conecta 4 en curso en este grupo.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`No, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'c4', ctx.senderJid, rival);
        await ctx.reply(`🔴 ${short(ctx.senderJid)} desafió a ${short(rival)} en Conecta 4. ${short(rival)}, acepta con /aceptar · 🥇 40 créditos`);
        return;
      }
      const state = load<C4State>(db, groupId, 'c4');
      if (!state) {
        await ctx.reply('No. Uso: /c4 @rival para desafiar a alguien. Cuando acepte, juega con /c4 <columna del 1 al 7>.');
        return;
      }
      const col = Number.parseInt(arg, 10);
      if (!/^[1-7]$/.test(arg) || Number.isNaN(col)) {
        await ctx.reply('Jugada inválida. Usa /c4 <columna del 1 al 7>.');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('No estás en esta partida.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turn === 'R' ? 0 : 1])}.`);
        return;
      }
      const row = c4Drop(state.board, col - 1, state.turn);
      if (row < 0) {
        await ctx.reply('Esa columna está llena. Elige otra.');
        return;
      }
      const winner = c4Winner(state.board);
      const img = await renderC4(state.board);
      const markEmoji = state.turn === 'R' ? '🔴' : '🟡';
      if (winner === 'draw') {
        clearGameSession(db, groupId, 'c4');
        award(db, state.players[0], groupId, 5, 5, 'Empate en Conecta 4');
        award(db, state.players[1], groupId, 5, 5, 'Empate en Conecta 4');
        await sendImage(ctx, img, `🟡 *¡Empate en Conecta 4!* Tablero lleno. 5 créditos para cada uno.`);
        return;
      }
      if (winner) {
        clearGameSession(db, groupId, 'c4');
        const winnerJid = state.players[winner === 'R' ? 0 : 1];
        const balance = award(db, winnerJid, groupId, 40, 15, 'Ganó el Conecta 4');
        await sendImage(ctx, img, `🏆 *¡${short(winnerJid)} conectó 4 y ganó!* +40 créditos 💰 Saldo: ${balance}`);
        return;
      }
      state.turn = state.turn === 'R' ? 'Y' : 'R';
      save(db, groupId, 'c4', state);
      const nextJid = state.players[state.turn === 'R' ? 0 : 1];
      await sendImage(ctx, img, `🔴🟡 ${short(ctx.senderJid)} soltó ${markEmoji} en la columna ${col}\nLe toca a ${short(nextJid)} (${state.turn === 'R' ? '🔴' : '🟡'}). /c4 <1-7>`);
    },
  },
  {
    name: 'damas',
    description: 'Damas contra alguien: /damas @rival y mueve con /damas <de> <a> (ej.: b3 c4).',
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
          await ctx.reply('No, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<DamasState>(db, groupId, 'damas')) {
          await ctx.reply('Ya hay una partida de damas en curso en este grupo.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`No, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'damas', ctx.senderJid, rival);
        await ctx.reply(`♟️ ${short(ctx.senderJid)} desafió a ${short(rival)} a las damas. ${short(rival)}, acepta con /aceptar · 🥇 40 créditos`);
        return;
      }
      const state = load<DamasState>(db, groupId, 'damas');
      if (!state) {
        await ctx.reply('No. Uso: /damas @rival para desafiar a alguien. Cuando acepte, mueve con /damas <origen> <destino> (ej.: /damas b3 c4).');
        return;
      }
      const from = parseDamasCoord(ctx.args[0] ?? '');
      const to = parseDamasCoord(ctx.args[1] ?? '');
      if (!from || !to) {
        await ctx.reply('No. Usa coordenadas tipo /damas b3 c4 (columnas a-h, filas 1-8).');
        return;
      }
      const mark = state.marks[ctx.senderJid];
      if (!mark) {
        await ctx.reply('No estás en esta partida.');
        return;
      }
      if (mark !== state.turn) {
        await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turn === 'b' ? 0 : 1])}.`);
        return;
      }
      const res = damasMove(state.board, from, to, state.turn);
      if ('error' in res) {
        await ctx.reply(`${res.error} Intenta de nuevo.`);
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
        await sendImage(ctx, img, `🏆 *¡${short(ctx.senderJid)} ganó las damas!* ${enemyLeft === 0 ? 'Se comió todas las piezas.' : 'El rival ya no tiene movimientos.'} +40 créditos 💰 Saldo: ${balance}`);
        return;
      }
      state.turn = enemy;
      save(db, groupId, 'damas', state);
      await sendImage(ctx, img, `♟️ ${short(ctx.senderJid)}: ${damasCoordName(from.r, from.c)} → ${damasCoordName(to.r, to.c)}${res.captured ? ' ¡capturó!' : ''} · ⚪ ${damasCount(state.board, 'b')} · ⚫ ${damasCount(state.board, 'r')}\nLe toca a ${short(nextJid)}. /damas <de> <a>`);
    },
  },
  {
    name: 'duelo',
    description: 'Duelo por turnos con apuesta: /duelo @rival <créditos>, luego /duelo atacar|curar|defender.',
    usage: '/duelo @rival <aposta> | atacar | curar | defender | estado',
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
          await ctx.reply('¿Cuánto apuestas? Uso: /duelo @rival 50');
          return;
        }
        if (rival === ctx.senderJid) {
          await ctx.reply('No, no puedes desafiarte a ti mismo. 😅');
          return;
        }
        if (load<DueloState>(db, groupId, 'duelo')) {
          await ctx.reply('Ya hay un duelo en curso en este grupo.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`No, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        if (getCredits(db, ctx.senderJid) < bet) {
          await ctx.reply(`No, no alcanza. Tienes ${getCredits(db, ctx.senderJid)} créditos y la apuesta es de ${bet}. Cobra tu /diario.`);
          return;
        }
        if (getCredits(db, rival) < bet) {
          await ctx.reply(`No, ${short(rival)} no tiene ${bet} créditos para la apuesta.`);
          return;
        }
        createGameInvite(db, groupId, 'duelo', ctx.senderJid, rival, bet);
        await ctx.reply(`⚔️ *¡Desafío de duelo!*\n\n${short(ctx.senderJid)} desafió a ${short(rival)} por *${bet} créditos*.\n\n${short(rival)}, acepta con /aceptar (tienes 5 minutos). El ganador se lleva el bote de *${bet * 2} créditos*. En tu turno usa /duelo atacar, /duelo curar o /duelo defender.`);
        return;
      }
      const state = load<DueloState>(db, groupId, 'duelo');
      if (!state) {
        await ctx.reply('No. Uso: /duelo @rival <apuesta> para desafiar a alguien.');
        return;
      }
      if (sub === 'estado') {
        const hpBar = (hp: number): string => {
          const filled = Math.round(hp / 10);
          return '❤️'.repeat(Math.max(0, filled)) + '🤍'.repeat(Math.max(0, 10 - filled));
        };
        await replyDuel(
          ctx,
          state,
          `⚔️ *Duelo — bote: ${state.pot} créditos*\n\n${short(state.players[0])}: ${state.hp[state.players[0]]} HP\n${hpBar(state.hp[state.players[0]])}\n${short(state.players[1])}: ${state.hp[state.players[1]]} HP\n${hpBar(state.hp[state.players[1]])}\n\nLe toca a ${short(state.players[state.turnIdx])}.`,
        );
        return;
      }
      if (!['atacar', 'curar', 'defender'].includes(sub)) {
        await ctx.reply('No. En tu turno usa: /duelo atacar, /duelo curar o /duelo defender. (Ve el estado con /duelo estado.)');
        return;
      }
      if (state.players[state.turnIdx] !== ctx.senderJid) {
        await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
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
          line = `⚔️ ${short(me)} atacó e hizo *${dmg}* de daño a ${short(foe)}.`;
        }
        state.hp[foe] = Math.max(0, state.hp[foe] - dmg);
      } else if (sub === 'curar') {
        const heal = dueloHeal();
        state.hp[me] = Math.min(100, state.hp[me] + heal);
        line = `💚 ${short(me)} se curó *${heal}* de vida.`;
      } else {
        state.defending[me] = true;
        line = `🛡️ ${short(me)} se puso en guardia. El próximo ataque hará la mitad de daño.`;
      }
      if (state.hp[foe] <= 0) {
        clearGameSession(db, groupId, 'duelo');
        const balance = award(db, me, groupId, state.pot, 20, 'Ganó el duelo');
        await replyResult(
          ctx,
          { title: '¡GANÓ EL DUELO!', subtitle: `${short(me)} vs ${short(foe)}`, amount: state.pot, balance, outcome: 'win' },
          `${line}\n\n🏆 *¡${short(me)} ganó el duelo!*\n\n${short(foe)} quedó con 0 HP. Bote: *${state.pot} créditos*. 💰 Saldo: ${balance} créditos.`,
        );
        return;
      }
      state.turnIdx = state.turnIdx === 0 ? 1 : 0;
      save(db, groupId, 'duelo', state);
      const hpBar = (hp: number): string => '❤️'.repeat(Math.max(0, Math.round(hp / 10))) + '🤍'.repeat(Math.max(0, 10 - Math.round(hp / 10)));
      await replyDuel(
        ctx,
        state,
        `${line}\n\n${short(state.players[0])}: ${state.hp[state.players[0]]} HP ${hpBar(state.hp[state.players[0]])}\n${short(state.players[1])}: ${state.hp[state.players[1]]} HP ${hpBar(state.hp[state.players[1]])}\n\nLe toca a ${short(state.players[state.turnIdx])}.`,
      );
    },
  },
  {
    name: 'aceptar',
    description: 'Acepta un desafío pendiente (duelo, tres en raya, conecta 4, damas, naval).',
    usage: '/aceptar',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const db = ctx.db;
      const groupId = ctx.groupId;
      const invite = getPendingInviteFor(db, groupId, ctx.senderJid);
      if (!invite) {
        await ctx.reply('No, no tienes ningún desafío pendiente. Que alguien te desafíe primero.');
        return;
      }
      const busy = playerBusy(db, groupId, ctx.senderJid);
      if (busy) {
        await ctx.reply(`No, ya estás en una partida de ${busy}. Termina o ríndete con /rendirse primero.`);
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
        await sendImage(ctx, img, `⭕ *¡Empieza el tres en raya!* ${short(challenger)} (❌) vs ${short(rival)} (⭕) — empieza ${short(challenger)}. /ttt <1-9>`);
        return;
      }
      if (invite.kind === 'c4') {
        const state: C4State = { players: [challenger, rival], board: newC4Board(), turn: 'R', marks: { [challenger]: 'R', [rival]: 'Y' } };
        save(db, groupId, 'c4', state);
        const img = await renderC4(state.board);
        await sendImage(ctx, img, `🔴 *¡Empieza el Conecta 4!* ${short(challenger)} (🔴) vs ${short(rival)} (🟡) — empieza ${short(challenger)}. /c4 <1-7>`);
        return;
      }
      if (invite.kind === 'damas') {
        const state: DamasState = { players: [challenger, rival], board: newDamasBoard(), turn: 'b', marks: { [challenger]: 'b', [rival]: 'r' } };
        save(db, groupId, 'damas', state);
        const img = await renderDamas(state.board);
        await sendImage(ctx, img, `♟️ *¡Empiezan las damas!* ${short(challenger)} (⚪) vs ${short(rival)} (⚫) — empiezan las blancas: ${short(challenger)}. /damas <de> <a>`);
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
        await sendImage(ctx, img, `🚢 *¡Empieza la batalla naval!* ${short(challenger)} vs ${short(rival)} — 5 barcos para cada uno. Dispara con /naval <coord> (ej.: C4). Empieza ${short(challenger)}. Gana quien hunda la flota: 50 créditos.`);
        return;
      }
      if (invite.kind === 'duelo') {
        const bet = invite.bet;
        if (getCredits(db, challenger) < bet || getCredits(db, rival) < bet) {
          await ctx.reply('No, uno de los dos ya no tiene para la apuesta. Desafío cancelado.');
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
        await ctx.reply(`⚔️ *¡Empieza el duelo!* ${short(challenger)} vs ${short(rival)} — bote: *${bet * 2} créditos*.\n100 HP cada uno. Empieza ${short(challenger)}: /duelo atacar, /duelo curar o /duelo defender.`);
        return;
      }
      await ctx.reply('No, ese desafío ya no vale. Que te desafíen de nuevo.');
    },
  },
  {
    name: 'rendirse',
    description: 'Abandona tu partida activa (tu rival gana).',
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
            await ctx.reply('No, tú no empezaste este juego. Solo quien lo empezó puede cancelarlo.');
            return;
          }
          clearGameSession(db, groupId, kind);
          await ctx.reply(`Cancelaste el juego de ${kind}. Ni modo.`);
          return;
        }
        if (kind === 'mayormenor') {
          const bet = (st as unknown as MayorMenorState).bet ?? 0;
          clearGameSession(db, groupId, kind);
          if (bet > 0) {
            const balance = addCredits(db, ctx.senderJid, bet);
            await ctx.reply(`Te rendiste en mayor o menor. Te devuelvo tu apuesta de ${bet} créditos. Saldo: ${balance}.`);
          } else {
            await ctx.reply('Cancelaste el mayor o menor.');
          }
          return;
        }
        if (kind === 'uno') {
          const uno = st as unknown as UnoState;
          if (uno.status === 'lobby') {
            uno.players = uno.players.filter((p) => p !== ctx.senderJid);
            if (uno.players.length === 0) {
              clearGameSession(db, groupId, kind);
              await ctx.reply('Se cerró la mesa de UNO, no quedó nadie.');
            } else {
              if (uno.creator === ctx.senderJid) uno.creator = uno.players[0];
              save(db, groupId, kind, uno);
              await ctx.reply(`${short(ctx.senderJid)} salió de la mesa de UNO. Quedan ${uno.players.length} jugadores.`);
            }
            return;
          }
          const others = uno.players.filter((p) => p !== ctx.senderJid);
          clearGameSession(db, groupId, kind);
          await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en el UNO. La partida terminó. Quedaban: ${others.map(short).join(', ')}.`);
          return;
        }
        if (kind === 'impostor' || kind === 'mafia') {
          const g = st as unknown as ImpostorState | MafiaState;
          if ((g as ImpostorState).status === 'lobby' || (g as MafiaState).status === 'lobby') {
            g.players = g.players.filter((p) => p !== ctx.senderJid);
            if (g.players.length === 0) {
              clearGameSession(db, groupId, kind);
              await ctx.reply(`Se cerró el lobby de ${kind}, no quedó nadie.`);
            } else {
              save(db, groupId, kind, g);
              await ctx.reply(`${short(ctx.senderJid)} salió del lobby de ${kind}. Quedan ${g.players.length} jugadores.`);
            }
            return;
          }
          clearGameSession(db, groupId, kind);
          await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en ${kind}. La partida terminó.`);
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
          if (foe) award(db, foe, groupId, 30, 15, 'Rival se rindió en el tres en raya');
        } else if (kind === 'c4' || kind === 'damas' || kind === 'naval') {
          if (foe) award(db, foe, groupId, kind === 'naval' ? 50 : 40, 15, `Rival se rindió en ${kind}`);
        }
        await ctx.reply(`🏳️ ${short(ctx.senderJid)} se rindió en ${kind}. ${foe ? `${short(foe)} gana la partida.` : 'Partida terminada.'}`);
        return;
      }
      await ctx.reply('No, no estás en ninguna partida. ¿Quieres desafiar a alguien? Prueba /ttt @alguien.');
    },
  },
  {
    name: 'mayormenor',
    description: 'Sale una carta: apuesta si la próxima es mayor o menor.',
    usage: '/mayormenor [aposta] | mayor | menor | salir',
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
          await ctx.reply('No tienes ninguna apuesta de mayor o menor en curso.');
          return;
        }
        clearGameSession(db, groupId, 'mayormenor');
        const balance = addCredits(db, ctx.senderJid, state.bet);
        await ctx.reply(`Te saliste. Te devuelvo tus ${state.bet} créditos. Saldo: ${balance}.`);
        return;
      }
      if (arg === 'mayor' || arg === 'menor') {
        if (!state) {
          await ctx.reply('Primero empieza con /mayormenor [apuesta]. Te muestro una carta y apuestas si la próxima es mayor o menor.');
          return;
        }
        if (state.players[0] !== ctx.senderJid) {
          await ctx.reply('Esa apuesta es de otro. Empieza la tuya con /mayormenor [apuesta].');
          return;
        }
        const next = drawCard();
        const res = higherLowerResult(state.card, next, arg);
        const bet = state.bet;
        clearGameSession(db, groupId, 'mayormenor');
        if (res === 'tie') {
          const balance = addCredits(db, ctx.senderJid, bet);
          await ctx.reply(`🃏 Salió un *${cardName(next)}*... igual que el ${cardName(state.card)}! Empate, te devuelvo tus ${bet} créditos. Saldo: ${balance}.`);
          return;
        }
        if (res === 'win') {
          const balance = award(db, ctx.senderJid, groupId, bet * 2, 10, 'Mayor o menor');
          await ctx.reply(`🃏 Salió un *${cardName(next)}* — ${arg === 'mayor' ? 'mayor' : 'menor'} que el ${cardName(state.card)}. *¡Ganaste!* Te llevas *${bet * 2} créditos* (tu apuesta + premio). 💰 Saldo: ${balance} créditos.\n\n¿Otra? /mayormenor [apuesta]`);
          return;
        }
        await ctx.reply(`🃏 Salió un *${cardName(next)}* — no era ${arg} que el ${cardName(state.card)}. Perdiste tus ${bet} créditos, ni modo. 😅\n\n¿La revancha? /mayormenor [apuesta]`);
        return;
      }
      if (state) {
        await ctx.reply(`🃏 Ya hay una apuesta en curso: salió un *${cardName(state.card)}* (${state.bet} créditos). ¿La próxima es mayor o menor? Responde con /mayormenor mayor o /mayormenor menor.`);
        return;
      }
      const bet = Number.parseInt(arg, 10);
      const realBet = Number.isInteger(bet) && bet > 0 ? bet : 10;
      if (getCredits(db, ctx.senderJid) < realBet) {
        await ctx.reply(`No, no alcanza. Tienes ${getCredits(db, ctx.senderJid)} créditos. Cobra tu /diario para ganar más.`);
        return;
      }
      const busy = playerBusy(db, groupId, ctx.senderJid, 'mayormenor');
      if (busy) {
        await ctx.reply(`No, ya estás en una partida de ${busy}. Termina o ríndete con /rendirse primero.`);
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
          await ctx.reply(`🔢 *¡Adivina el número!* Del *1 al 100*, *7 intentos* entre todos.\nAdivina con /adivina <número> · 🥇 30 créditos.`);
          return;
        }
        await ctx.reply(`🔢 *Adivina el número* — quedan *${state.triesLeft} intentos*. Ya dijeron: ${state.guesses.join(', ') || 'ninguno'}.\n/adivina <número del 1 al 100>`);
        return;
      }
      if (!state) {
        await ctx.reply('No hay ningún número para adivinar. Empieza con /adivina.');
        return;
      }
      const n = Number.parseInt(arg, 10);
      if (!/^\d+$/.test(arg) || n < 1 || n > 100) {
        await ctx.reply('No. El número va del 1 al 100. Uso: /adivina 42');
        return;
      }
      if (state.guesses.includes(n)) {
        await ctx.reply(`Ese ${n} ya lo dijeron. Prueba otro.`);
        return;
      }
      state.guesses.push(n);
      state.triesLeft -= 1;
      const hint = adivinaHint(state.secret, n);
      if (hint === 'acierto') {
        clearGameSession(db, groupId, 'adivina');
        const balance = award(db, ctx.senderJid, groupId, 30, 10, 'Adivina el número');
        await ctx.reply(`🎉 *¡${ctx.senderName} adivinó!* El número era *${state.secret}*. +30 créditos 💰 Saldo: ${balance}\nManda /adivina para otro.`);
        return;
      }
      if (state.triesLeft <= 0) {
        clearGameSession(db, groupId, 'adivina');
        await ctx.reply(`💀 *Se acabaron los intentos.* El número era *${state.secret}*. Manda /adivina para otro.`);
        return;
      }
      save(db, groupId, 'adivina', state);
      await ctx.reply(`🔢 ${n} no es... es *${hint === 'mayor' ? 'MAYOR' : 'MENOR'}* que ${n}.\nQuedan *${state.triesLeft} intentos*. Ya dijeron: ${state.guesses.join(', ')}.`);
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
          await ctx.reply('No, no puedes jugar contra ti mismo. 😅');
          return;
        }
        if (load<NavalState>(db, groupId, 'naval')) {
          await ctx.reply('Ya hay una batalla naval en curso en este grupo.');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid) ?? playerBusy(db, groupId, rival);
        if (busy) {
          await ctx.reply(`No, uno de los dos ya está en una partida de ${busy}.`);
          return;
        }
        createGameInvite(db, groupId, 'naval', ctx.senderJid, rival);
        await ctx.reply(`🚢 ${short(ctx.senderJid)} desafió a ${short(rival)} a la batalla naval. ${short(rival)}, acepta con /aceptar.\n5 barcos para cada uno · quien hunda la flota gana 50 créditos.`);
        return;
      }
      const state = load<NavalState>(db, groupId, 'naval');
      if (!state) {
        await ctx.reply('No. Uso: /naval @rival para desafiar a alguien. Cuando acepte, dispara con /naval <coordenada> (ej.: /naval C4).');
        return;
      }
      const coord = parseNavalCoord(ctx.args[0] ?? '');
      if (!coord) {
        await ctx.reply('No. Usa una coordenada tipo /naval C4 (columnas A-J, filas 1-10).');
        return;
      }
      if (state.players[state.turnIdx] !== ctx.senderJid) {
        await ctx.reply(`No, no es tu turno. Le toca a ${short(state.players[state.turnIdx])}.`);
        return;
      }
      const foe = state.players[state.turnIdx === 0 ? 1 : 0];
      const myShots = state.shots[ctx.senderJid];
      if (myShots[coord.r][coord.c]) {
        await ctx.reply('Ahí ya disparaste. Elige otra coordenada.');
        return;
      }
      const hit = state.ships[foe][coord.r][coord.c];
      myShots[coord.r][coord.c] = hit ? 'hit' : 'miss';
      const label = `${String.fromCharCode(65 + coord.c)}${coord.r + 1}`;
      // Quedan barcos enemigos?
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
        await sendImage(ctx, img, `🏆 *¡${short(ctx.senderJid)} hundió toda la flota enemiga!* Último tiro en ${label}: ¡impacto! +50 créditos 💰 Saldo: ${balance}`);
        return;
      }
      state.turnIdx = state.turnIdx === 0 ? 1 : 0;
      save(db, groupId, 'naval', state);
      const img = await renderNaval(state.ships[ctx.senderJid], state.shots[ctx.senderJid], state.shots[foe]);
      await sendImage(ctx, img, `🚢 ${short(ctx.senderJid)} disparó en *${label}*: ${hit ? '💥 ¡IMPACTO!' : '💦 Agua.'} Quedan ${enemyLeft} casillas.\nLe toca a ${short(foe)}. /naval <coord>`);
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
            `🕵️ *¡El Impostor!* ${short(ctx.senderJid)} abrió el lobby (3-8 jugadores).\nEntra con /impostor unirse · el creador empieza con /impostor empezar.\nTodos reciben la misma palabra en el DM... menos el impostor. Vota con /impostor votar @x.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🕵️ *Lobby de El Impostor (${state.players.length}/8)*\nJugadores: ${state.players.map(short).join(', ')}\nEntra con /impostor unirse · el creador (${short(state.creator)}) empieza con /impostor empezar`);
          return;
        }
        await ctx.reply(`🕵️ *El Impostor en curso*\nQuedan ${state.players.length} jugadores. Voten con /impostor votar @sospechoso.\nVotos: ${Object.entries(state.votes).map(([v, t]) => `${short(v)} → ${short(t)}`).join(', ') || 'ninguno aún'}.`);
        return;
      }
      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay lobby de El Impostor abierto. Abre uno con /impostor.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esa partida ya empezó. Espera la próxima.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en el lobby.');
          return;
        }
        if (state.players.length >= 8) {
          await ctx.reply('El lobby está lleno (8 jugadores máx.).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'impostor');
        if (busy) {
          await ctx.reply(`No, ya estás en una partida de ${busy}. Termina o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'impostor', state);
        await ctx.reply(`🕵️ ${short(ctx.senderJid)} entró a El Impostor. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 3 ? `El creador (${short(state.creator)}) puede empezar con /impostor empezar.` : 'Faltan jugadores (mínimo 3).'}`);
        return;
      }
      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay lobby de El Impostor esperando. Abre uno con /impostor.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar.`);
          return;
        }
        if (state.players.length < 3) {
          await ctx.reply('Faltan jugadores. Mínimo 3 para jugar El Impostor.');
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
            ? `🕵️ *TÚ ERES EL IMPOSTOR.*\n\nTu palabra secreta es: *${words.impostor}*\n\nLos demás recibieron otra palabra parecida. Finge que sabes de qué hablan, no te delates. Si no te descubren, ganas *60 créditos*.`
            : `🕵️ *Tu palabra secreta es: ${words.crew}*\n\nAlguien del grupo recibió otra palabra parecida: es el impostor. Conversa en el grupo, haz preguntas y vota con /impostor votar @sospechoso. Si lo sacan, cada tripulante gana *25 créditos*.`);
          if (!ok) dmFail = true;
        }
        await ctx.reply(
          `🕵️ *¡Empezó El Impostor!* Palabra secreta en el DM de cada uno. Uno recibió una palabra DIFERENTE. 👀\nConversen, pregunten y voten con /impostor votar @sospechoso. Cuando todos voten, se revela todo.${dmFail ? '\n\n⚠️ A alguien no le llegó el DM: mándame un mensaje primero para poder escribirte.' : ''}`,
        );
        return;
      }
      if (sub === 'votar') {
        if (!state || state.status !== 'playing') {
          await ctx.reply('No hay partida de El Impostor en curso.');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (!target || !state.players.includes(target)) {
          await ctx.reply('¿A quién acusas? Uso: /impostor votar @sospechoso (tiene que estar jugando).');
          return;
        }
        if (!state.players.includes(ctx.senderJid)) {
          await ctx.reply('No estás jugando.');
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
          await ctx.reply(`🕵️ *¡Empate!* Nadie fue expulsado. El impostor era ${short(state.impostor!)} (palabra *${state.impostorWord}*). +60 créditos 💰 Saldo: ${balance}`);
          return;
        }
        if (top === state.impostor) {
          for (const p of state.players) {
            if (p !== state.impostor) award(db, p, groupId, 25, 10, 'Atraparon al impostor');
          }
          await ctx.reply(`🎉 *¡Lo atraparon!* ${short(top)} era EL IMPOSTOR (su palabra era *${state.impostorWord}*, la de los demás era *${state.crewWord}*). Cada tripulante +25 créditos.`);
          return;
        }
        const balance = award(db, state.impostor!, groupId, 60, 20, 'El impostor escapó');
        await ctx.reply(`😱 *¡Fallaron!* Expulsaron a ${short(top)}, inocente (palabra *${state.crewWord}*).\nEl impostor era ${short(state.impostor!)} (palabra *${state.impostorWord}*). +60 créditos 💰 Saldo: ${balance}`);
        return;
      }
      if (sub === 'estado') {
        if (!state) {
          await ctx.reply('No hay partida de El Impostor. Abre una con /impostor.');
          return;
        }
        await ctx.reply(`🕵️ *El Impostor* — ${state.status === 'lobby' ? 'en el lobby' : 'en curso'}\n\nJugadores: ${state.players.map(short).join(', ')}\nVotos: ${Object.keys(state.votes).length}/${state.players.length}`);
        return;
      }
      await ctx.reply('No. Uso: /impostor, /impostor unirse, /impostor empezar, /impostor votar @x, /impostor estado.');
    },
  },
  {
    name: 'mafia',
    description: 'Mafia de 4 a 15: mafiosos, doctor, detective y aldeanos. Fases de noche y día.',
    usage: '/mafia [unirse|empezar|votar @x|noche|dia|estado] (matar/curar/investigar no DM)',
    category: 'juegos',
    groupOnly: false,
    handler: async (ctx) => {
      const db = ctx.db;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      // --- Acciones nocturnas por DM (el bot busca la partida del jugador) ---
      if (!ctx.groupId) {
        if (!['matar', 'curar', 'investigar', 'estado'].includes(sub)) {
          await ctx.reply('No. En privado solo puedes hacer las acciones de la noche: /mafia matar @x (mafioso), /mafia curar @x (doctor) o /mafia investigar @x (detective).');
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
          await ctx.reply('No, no estás en ninguna partida de mafia en fase de noche.');
          return;
        }
        const { groupId, state } = found;
        const role = state.roles[ctx.senderJid];
        if (!state.alive.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás muerto en esta partida. Solo mira. 👀');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (sub === 'estado') {
          await ctx.reply(`🌃 *Mafia — noche ${state.day}*\nVivos: ${state.alive.length} · tu rol: ${role}.\n/matar @x · /curar @x · /investigar @x (según tu rol)`);
          return;
        }
        if (!target || !state.alive.includes(target)) {
          await ctx.reply('Menciona a alguien vivo. Uso: /mafia matar @x');
          return;
        }
        if (sub === 'matar') {
          if (role !== 'mafia') {
            await ctx.reply('No, tú no eres mafioso. No puedes matar a nadie.');
            return;
          }
          state.killVotes[ctx.senderJid] = target;
          save(db, groupId, 'mafia', state);
          await ctx.reply(`🔪 Anotado: quieres matar a ${short(target)}. Cuando todos los mafiosos voten (o el creador avance con /mafia noche en el grupo), se ejecuta.`);
          return;
        }
        if (sub === 'curar') {
          if (role !== 'doctor') {
            await ctx.reply('No, tú no eres el doctor.');
            return;
          }
          state.heal = target;
          save(db, groupId, 'mafia', state);
          await ctx.reply(`💉 Anotado: esta noche curas a ${short(target)}. Si lo atacan, sobrevive.`);
          return;
        }
        if (sub === 'investigar') {
          if (role !== 'detective') {
            await ctx.reply('No, tú no eres el detective.');
            return;
          }
          if (state.investigated[target]) {
            await ctx.reply('Ya investigaste a esa persona. Una por noche.');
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
            `🌃 *¡Mafia!* ${short(ctx.senderJid)} abrió el lobby (4-15 jugadores).\nEntra con /mafia unirse · el creador empieza con /mafia empezar.\nRoles en el DM: mafia, doctor, detective, aldeano. El lado ganador gana 40 créditos.`,
          );
          return;
        }
        if (state.status === 'lobby') {
          await ctx.reply(`🌃 *Lobby de Mafia (${state.players.length}/15)*\nJugadores: ${state.players.map(short).join(', ')}\nEntra con /mafia unirse · el creador (${short(state.creator)}) empieza con /mafia empezar`);
          return;
        }
        await ctx.reply(`🌃 *Mafia — ${state.status === 'night' ? `noche ${state.day}` : `día ${state.day}`}*\nVivos (${state.alive.length}): ${state.alive.map(short).join(', ')}\nTu rol llegó al DM. De noche actúen en el DM; de día voten con /mafia votar @x.`);
        return;
      }
      if (sub === 'unirse') {
        if (!state) {
          await ctx.reply('No hay lobby de Mafia abierto. Abre uno con /mafia.');
          return;
        }
        if (state.status !== 'lobby') {
          await ctx.reply('Esa partida ya empezó. Espera la próxima.');
          return;
        }
        if (state.players.includes(ctx.senderJid)) {
          await ctx.reply('Ya estás en el lobby.');
          return;
        }
        if (state.players.length >= 15) {
          await ctx.reply('El lobby está lleno (15 jugadores máximo).');
          return;
        }
        const busy = playerBusy(db, groupId, ctx.senderJid, 'mafia');
        if (busy) {
          await ctx.reply(`No, ya estás en una partida de ${busy}. Termina o ríndete con /rendirse primero.`);
          return;
        }
        state.players.push(ctx.senderJid);
        save(db, groupId, 'mafia', state);
        await ctx.reply(`🌃 ${short(ctx.senderJid)} entró a la Mafia. Ahora son ${state.players.length} jugadores.\n\n${state.players.length >= 4 ? `El creador (${short(state.creator)}) puede empezar con /mafia empezar.` : 'Faltan jugadores (mínimo 4).'}`);
        return;
      }
      if (sub === 'empezar') {
        if (!state || state.status !== 'lobby') {
          await ctx.reply('No hay lobby de Mafia esperando. Abre uno con /mafia.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede empezar.`);
          return;
        }
        if (state.players.length < 4) {
          await ctx.reply('Faltan jugadores. Mínimo 4 para jugar Mafia.');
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
          mafia: '🔪 *TÚ ERES MAFIA.*\n\nDe noche, mándame en el DM /mafia matar @victima. Hablen entre los mafiosos y maten a alguien cada noche sin que los descubran. Si los mafiosos igualan o superan a los inocentes, ganan.',
          doctor: '💉 *TÚ ERES EL DOCTOR.*\n\nCada noche, mándame en el DM /mafia curar @alguien. Si los mafiosos atacan a esa persona, sobrevive.',
          detective: '🔍 *TÚ ERES EL DETECTIVE.*\n\nCada noche, mándame en el DM /mafia investigar @alguien y te digo si es mafia o inocente. Una investigación por noche.',
          aldeano: '🧑‍🌾 *TÚ ERES ALDEANO.*\n\nDe día vota en el grupo con /mafia votar @sospechoso para linchar a quien creas mafioso. Si eliminan a toda la mafia, ganan los inocentes.',
        };
        for (const p of state.players) {
          const ok = await dm(ctx, p, `🌃 *Tu rol en la Mafia:*\n\n${roleText[state.roles[p]]}\n\nNo le digas tu rol a nadie.`);
          if (!ok) dmFail = true;
        }
        await ctx.reply(
          `🌃 *¡Empezó la Mafia! Noche ${state.day}.* Roles en el DM.\n🌙 Mafia: /mafia matar @x · doctor: /mafia curar @x · detective: /mafia investigar @x (en el DM).\nEl creador avanza con /mafia noche.${dmFail ? '\n\n⚠️ A alguien no le llegó el DM: mándame un mensaje primero para poder escribirte.' : ''}`,
        );
        return;
      }
      if (sub === 'noche') {
        if (!state || state.status !== 'night') {
          await ctx.reply('No, no estamos en fase de noche.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede avanzar la noche.`);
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
        let deadMsg = '🌅 *Amaneció... y nadie murió esta noche.* El doctor hizo su trabajo o la mafia no se puso de acuerdo.';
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
        // Ya ganó alguien?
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
        await ctx.reply(`${deadMsg}\n☀️ *Día ${state.day}:* voten con /mafia votar @sospechoso. El creador cierra con /mafia dia.`);
        return;
      }
      if (sub === 'votar') {
        if (!state || state.status !== 'day') {
          await ctx.reply('No, las votaciones son de día. Espera a que amanezca.');
          return;
        }
        const target = ctx.mentionedJids[0];
        if (!target || !state.alive.includes(target)) {
          await ctx.reply('¿A quién linchamos? Uso: /mafia votar @sospechoso (tiene que estar vivo).');
          return;
        }
        if (!state.alive.includes(ctx.senderJid)) {
          await ctx.reply('Los muertos no votan. 👀');
          return;
        }
        state.votes[ctx.senderJid] = target;
        save(db, groupId, 'mafia', state);
        await ctx.reply(`🗳️ ${short(ctx.senderJid)} votó para linchar a ${short(target)}. Van ${Object.keys(state.votes).length}/${state.alive.length} votos. El creador cierra con /mafia dia.`);
        return;
      }
      if (sub === 'dia') {
        if (!state || state.status !== 'day') {
          await ctx.reply('No, no estamos en fase de día.');
          return;
        }
        if (ctx.senderJid !== state.creator) {
          await ctx.reply(`Solo el creador (${short(state.creator)}) puede cerrar el día.`);
          return;
        }
        const tally = new Map<string, number>();
        for (const t of Object.values(state.votes)) tally.set(t, (tally.get(t) ?? 0) + 1);
        const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
        const roleNames: Record<MafiaRole, string> = { mafia: '🔪 Mafioso', doctor: '💉 Doctor', detective: '🔍 Detective', aldeano: '🧑‍🌾 Aldeano' };
        let msg: string;
        if (sorted.length === 0) {
          msg = '🌙 Nadie votó. Quedó de noche sin linchamiento.';
        } else {
          const [top, topVotes] = sorted[0];
          const tied = sorted.length > 1 && sorted[1][1] === topVotes;
          if (tied) {
            msg = '🌙 Empate en la votación. Nadie fue linchado hoy.';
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
          await ctx.reply(`${msg}\n\n🏆 *Se acabó! Ganaron ${side}:* ${winners.map(short).join(', ')}. Cada uno se lleva *40 créditos*.`);
          return;
        }
        state.day += 1;
        state.status = 'night';
        save(db, groupId, 'mafia', state);
        await ctx.reply(`${msg}\n🌙 *Noche ${state.day}.* Actúen en el DM; el creador avanza con /mafia noche.`);
        return;
      }
      if (sub === 'estado') {
        if (!state) {
          await ctx.reply('No hay partida de Mafia. Abre una con /mafia.');
          return;
        }
        await ctx.reply(`🌃 *Mafia — ${state.status === 'lobby' ? 'en el lobby' : state.status === 'night' ? `noche ${state.day}` : `día ${state.day}`}*\nVivos (${state.alive.length}): ${state.alive.map(short).join(', ') || state.players.map(short).join(', ')}\nVotos: ${Object.keys(state.votes).length}`);
        return;
      }
      if (['matar', 'curar', 'investigar'].includes(sub)) {
        await ctx.reply('No, esas acciones son secretas: mándamelas en el DM, no en el grupo. 😅');
        return;
      }
      await ctx.reply('No. Uso: /mafia, /mafia unirse, /mafia empezar, /mafia votar @x, /mafia noche, /mafia dia, /mafia estado.');
    },
  },
  {
    name: 'triviagrupo',
    description: 'Trivia en grupo: 5 rondas, puntos por respuesta correcta, premio para el ganador.',
    usage: '/triviagrupo',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      if (load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')) {
        const s = load<TriviaGrupoState>(ctx.db, ctx.groupId, 'triviagrupo')!;
        await ctx.reply(`Ya hay una trivia de grupo en curso.\n\n${triviaText(s.question)}`);
        return;
      }
      if (load<TriviaState>(ctx.db, ctx.groupId, 'trivia')) {
        await ctx.reply('No, ya hay una trivia normal en curso. Termina esa primero.');
        return;
      }
      const { question, index } = randomTrivia();
      const state: TriviaGrupoState = {
        players: [ctx.senderJid], round: 1, totalRounds: 5, scores: {}, used: [index], qIndex: index, question,
      };
      save(ctx.db, ctx.groupId, 'triviagrupo', state);
      await ctx.reply(
        `🏆 *¡Trivia en grupo!* 5 rondas, 1 punto por acierto. El ganador +50 créditos.\n\n*Ronda 1/5:*\n${triviaText(question)}`,
      );
    },
  },
  {
    name: 'anagrama',
    description: 'Ordena las letras antes que todos: el primero que escriba la palabra gana.',
    usage: '/anagrama',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<WordState>(ctx.db, ctx.groupId, 'anagrama');
      if (existing) {
        await ctx.reply(`Ya hay un anagrama en curso: *${existing.shown.toUpperCase()}*\nEscríbelo ordenado en el chat · 🥇 20 créditos.`);
        return;
      }
      const word = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
      const scrambled = scrambleWord(word);
      const state: WordState = { players: [ctx.senderJid], word, shown: scrambled };
      save(ctx.db, ctx.groupId, 'anagrama', state);
      await ctx.reply(`🔤 *¡Anagrama!* Ordena estas letras: *${scrambled.toUpperCase()}*\nEscríbelo en el chat · 🥇 20 créditos.`);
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
        await ctx.reply(`Ya hay una carrera de mates en curso. Ronda ${existing.round}/${existing.totalRounds}: ¿cuánto es *${existing.qText}*? Responde con el número en el chat.`);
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
    description: 'Encuentra el diferente: una cuadrícula donde una casilla es diferente. Responde /distinto <A1>.',
    usage: '/distinto [coordenada]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const arg = (ctx.args[0] ?? '').toUpperCase();
      let state = load<DistintoState>(ctx.db, ctx.groupId, 'distinto');
      if (arg) {
        if (!state) {
          await ctx.reply('No hay ningún diferente activo. Empieza con /distinto.');
          return;
        }
        const coord = parseDistintoCoord(arg);
        if (!coord) {
          await ctx.reply('No. Usa una coordenada tipo /distinto C3 (columnas A-E, filas 1-5).');
          return;
        }
        if (coord.row === state.target.row && coord.col === state.target.col) {
          clearGameSession(ctx.db, ctx.groupId, 'distinto');
          const balance = award(ctx.db, ctx.senderJid, ctx.groupId, 25, 10, 'Encontró el diferente');
          await ctx.reply(`🎉 *¡${ctx.senderName} encontró el diferente en ${state.targetLabel}!*\n\nBuen ojo. Ganaste *25 créditos*.\n\n💰 Saldo: ${balance} créditos.\n\nManda /distinto para otra cuadrícula.`);
          return;
        }
        await ctx.reply(`No, ${short(ctx.senderJid)}, en ${arg} no es. Sigue buscando. 👀`);
        return;
      }
      if (state) {
        await ctx.reply('Ya hay un diferente en curso. Mira la imagen de arriba y responde con /distinto <coordenada> (ej.: /distinto C3).');
        return;
      }
      const target = distintoTarget();
      const shape = Math.random() < 0.5;
      state = { players: [ctx.senderJid], targetLabel: target.label, target, shape };
      save(ctx.db, ctx.groupId, 'distinto', state);
      const img = await renderDistinto(target, shape);
      await sendImage(ctx, img, `🔍 *¡Encuentra el diferente!*\n\nHay 25 figuras y UNA es diferente (otro color u otra forma). ¿Dónde está?\n\nResponde con /distinto <coordenada> (ej.: /distinto C3). El primero que lo encuentre gana *25 créditos*.`);
    },
  },
  {
    name: 'completa',
    description: 'Completa la palabra: salen algunas letras y gana quien escriba primero.',
    usage: '/completa',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<WordState>(ctx.db, ctx.groupId, 'completa');
      if (existing) {
        await ctx.reply(`Ya hay una palabra en curso: *${existing.shown.toUpperCase()}*\nEscríbela completa en el chat · 🥇 20 créditos.`);
        return;
      }
      const word = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
      const masked = maskWord(word);
      const state: WordState = { players: [ctx.senderJid], word, shown: masked };
      save(ctx.db, ctx.groupId, 'completa', state);
      await ctx.reply(`🔤 *¡Completa la palabra!* *${masked.toUpperCase()}*\nEscríbela completa en el chat · 🥇 20 créditos.`);
    },
  },
  {
    name: 'adivinapj',
    description: 'Adivina el personaje de anime: sale pixelado y gana quien escriba el nombre.',
    usage: '/adivinapj',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const existing = load<AdivinaPjState>(ctx.db, ctx.groupId, 'adivinapj');
      if (existing) {
        await ctx.reply('Ya hay un personaje pixelado en curso. Escribe el nombre en el chat.');
        return;
      }
      const ch = randomCharacter();
      const card = await renderCard(ch);
      const pixelated = await pixelateImage(card, 14);
      const firstName = ch.name.split(' ')[0];
      const state: AdivinaPjState = { players: [ctx.senderJid], characterId: ch.id, characterName: ch.name, firstName };
      save(ctx.db, ctx.groupId, 'adivinapj', state);
      await sendImage(ctx, pixelated, `🕵️ *¡Adivina el personaje!* ¿Quién es este anime pixelado? Escribe en el chat.\n🥇 30 créditos para el primero que acierte.`);
    },
  },
];
