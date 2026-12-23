import type { CommandDef } from '../types';
import {
  fraseAleatoria,
  roastAleatorio,
  respuesta8Ball,
  adivinanzaAleatoria,
  apodoAleatorio,
  retoDiario,
  jugarPpt,
  spinSlotSymbols,
  evaluateSlots,
  HANGMAN_WORDS,
  HANGMAN_MAX_WRONG,
  hangmanDisplay,
  hangmanWon,
  hangmanLost,
  hangmanGuess,
  hangmanStage,
  type HangmanState,
  WORDLE_MAX_TRIES,
  wordleWordForDay,
  wordleEvaluate,
} from '../social/games';
import { getCredits, addCredits, saveHangman, getHangman, clearHangman, saveWordle, getWordle } from '../database';
import { pick, stablePercent, mentionOf, sanitize } from '../utils/text';
import { listMemeTemplates, makeMeme } from '../media/memes';
import path from 'path';

const SHIP_MESSAGES = [
  { min: 90, text: '¡ALV! Esto ya es amor verdadero 💘💍 Boda en camino.' },
  { min: 70, text: 'Hay química, wey 🔥 Nomás falta que se animen.' },
  { min: 50, text: 'Pues... hay algo ahí. 50/50, como el volado.' },
  { min: 30, text: 'Mmm, mejor quédense como compas 😅' },
  { min: 0, text: 'Nel, cero compatibilidad. Ni como amigos, jajaja (es broma, no se enojen).' },
];

export const juegosCommands: CommandDef[] = [
  {
    name: 'juego',
    description: 'Mostrar los juegos disponibles.',
    usage: '/juego',
    category: 'juegos',
    handler: async (ctx) => {
      await ctx.reply(
        `*🎲 Juegos de EL JEFE*\n\n` +
          `• /dado — lanzar un dado\n` +
          `• /moneda — cara o cruz\n` +
          `• /tragamonedas [cantidad] — apuesta créditos en la maquinita\n` +
          `• /ahorcado — ahorcado del grupo\n` +
          `• /wordle [palabra] — la palabra del día\n` +
          `• /8ball [pregunta] — la bola mágica responde\n` +
          `• /ppt [piedra|papel|tijera] — contra mí\n` +
          `• /jugada [piedra|papel|tijera] — igual que /ppt (vale pedra/tesoura)\n` +
          `• /adivinanza — te reto a adivinar\n` +
          `• /adivina [número] — adivina el número del 1 al 100 (7 intentos)\n` +
          `• /trivia — pregunta de trivia, responde con /respuesta\n` +
          `• /triviagrupo — trivia de 5 rondas con marcador\n` +
          `• /anagrama — ordena las letras antes que nadie\n` +
          `• /completa — completa la palabra\n` +
          `• /mates — carrera de cálculo mental\n` +
          `• /distinto — encuentra la casilla diferente\n` +
          `• /adivinapj — adivina el personaje pixelado\n` +
          `• /mayormenor [apuesta] — ¿la próxima carta es mayor o menor?\n` +
          `• /uno — UNO de 2 a 8 personas\n` +
          `• /ttt @rival — 3 en raya (juega con /ttt <1-9>)\n` +
          `• /c4 @rival — conecta 4 (juega con /c4 <columna>)\n` +
          `• /damas @rival — damas (mueve con /damas <de> <a>)\n` +
          `• /naval @rival — batalla naval (dispara con /naval <C4>)\n` +
          `• /duelo @rival <apuesta> — duelo por turnos con bote\n` +
          `• /impostor — encuentra al impostor (3-8 jugadores)\n` +
          `• /mafia — mafia de 4 a 15 (fases día/noche)\n` +
          `• /aceptar — aceptar un reto pendiente\n` +
          `• /rendirse — abandonar tu partida\n` +
          `• /ship @uno @otro — compatibilidad ficticia\n` +
          `• /roast @usuario — broma amistosa\n` +
          `• /frase — frase del día estilo JEFE\n` +
          `• /reto — reto diario del grupo\n` +
          `• /meme — genera un meme\n` +
          `• /sorteo [premio] — sorteo entre los que reaccionen (los admins lo cierran)\n` +
          `• /encuesta [pregunta] | [opción1] | [opción2] — encuesta del grupo`,
      );
    },
  },
  {
    name: 'dado',
    description: 'Lanzar un dado de 6 caras.',
    usage: '/dado',
    category: 'juegos',
    handler: async (ctx) => {
      const n = 1 + Math.floor(Math.random() * 6);
      await ctx.reply(`🎲 ${ctx.senderName} lanzó el dado... ¡salió un *${n}*! ${n === 6 ? '¡Puro 6, qué suerte, wey!' : n === 1 ? 'Un 1... nmms, qué mala suerte.' : ''}`);
    },
  },
  {
    name: 'moneda',
    description: 'Lanzar una moneda: cara o cruz.',
    usage: '/moneda',
    category: 'juegos',
    handler: async (ctx) => {
      const side = pick(['cara', 'cruz'] as const);
      await ctx.reply(`🪙 La moneda giró... ¡cayó *${side}*!`);
    },
  },
  {
    name: 'tragamonedas',
    aliases: ['slots'],
    description: 'Apostar créditos en la maquinita tragamonedas.',
    usage: '/tragamonedas [cantidad]',
    category: 'juegos',
    handler: async (ctx) => {
      const bet = Number.parseInt(ctx.args[0] ?? '', 10);
      if (!Number.isInteger(bet) || bet <= 0) {
        await ctx.reply('¿Cuánto apuestas, wey? Uso: /tragamonedas 50\nTu saldo: ' + getCredits(ctx.db, ctx.senderJid) + ' créditos (cobra tu /diario para ganar más).');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (bet > balance) {
        await ctx.reply(`Nel, wey, no te alcanza. Apostaste ${bet} pero solo tienes ${balance} créditos. Cobra tu /diario para ganar más.`);
        return;
      }
      const symbols = spinSlotSymbols();
      const { result, payout } = evaluateSlots(symbols, bet);
      let newBalance = addCredits(ctx.db, ctx.senderJid, -bet);
      if (payout > 0) newBalance = addCredits(ctx.db, ctx.senderJid, payout);
      const line = symbols.join(' | ');
      if (result === 'jackpot') {
        await ctx.reply(`🎰 *¡JACKPOT, WEY!* 🎰\n\n${line}\n\n¡Tres iguales! Ganaste *${payout} créditos* (apostaste ${bet}).\nSaldo actual: ${newBalance} créditos. ¡Puro crack! 💰`);
      } else if (result === 'refund') {
        await ctx.reply(`🎰 *Tragamonedas*\n\n${line}\n\nDos iguales, wey. Recuperas tu apuesta de ${bet} créditos, ni ganas ni pierdes.\nSaldo actual: ${newBalance} créditos.`);
      } else {
        await ctx.reply(`🎰 *Tragamonedas*\n\n${line}\n\nNel, nada, compa. Perdiste ${bet} créditos. 😅\nSaldo actual: ${newBalance} créditos. ¿Otra o te rindes?`);
      }
    },
  },
  {
    name: '8ball',
    description: 'La bola mágica responde tu pregunta.',
    usage: '/8ball [pregunta]',
    category: 'juegos',
    handler: async (ctx) => {
      if (!ctx.text.trim()) {
        await ctx.reply('Pregúntame algo, wey. Uso: /8ball ¿me va a ir bien hoy?');
        return;
      }
      await ctx.reply(`🎱 *${respuesta8Ball()}*`);
    },
  },
  {
    name: 'ppt',
    aliases: ['piedra', 'papel', 'tijera'],
    description: 'Piedra, papel o tijera contra EL JEFE.',
    usage: '/ppt [piedra|papel|tijera]',
    category: 'juegos',
    handler: async (ctx) => {
      const jugada = ctx.args[0]?.toLowerCase() ?? ctx.text.toLowerCase();
      try {
        const result = jugarPpt(jugada);
        await ctx.reply(`✊✋✌️ ${result.mensaje}`);
      } catch {
        await ctx.reply('Jugada inválida, wey. Usa: /ppt piedra, /ppt papel o /ppt tijera.');
      }
    },
  },
  {
    name: 'adivinanza',
    description: 'Una adivinanza para el grupo.',
    usage: '/adivinanza',
    category: 'juegos',
    handler: async (ctx) => {
      const a = adivinanzaAleatoria();
      await ctx.reply(`🧩 *Adivinanza:*\n\n${a.pregunta}\n\n¿Alguien sabe? Responde con /respuesta ${a.respuesta}... no, es broma, solo dilo en el chat 😄`);
    },
  },
  {
    name: 'ship',
    description: 'Compatibilidad ficticia entre dos integrantes.',
    usage: '/ship @usuario @usuario',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const [a, b] = ctx.mentionedJids;
      if (!a || !b) {
        await ctx.reply('Nel, wey. Menciona a dos personas: /ship @fulano @fulana');
        return;
      }
      const pct = stablePercent(a, b);
      const msg = SHIP_MESSAGES.find((m) => pct >= m.min)?.text ?? '';
      await ctx.reply(
        `💘 *Shipómetro de EL JEFE*\n\n@${a.split('@')[0]} ❤️ @${b.split('@')[0]}\nCompatibilidad: *${pct}%*\n\n${msg}`,
      );
    },
  },
  {
    name: 'roast',
    description: 'Una broma amistosa para un integrante (sin pasarse).',
    usage: '/roast @usuario',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién, wey? Uso: /roast @usuario');
        return;
      }
      await ctx.reply(`🔥 @${target.split('@')[0]}, ${roastAleatorio()}`);
    },
  },
  {
    name: 'frase',
    description: 'Una frase aleatoria estilo EL JEFE.',
    usage: '/frase',
    category: 'juegos',
    handler: async (ctx) => {
      await ctx.reply(`💬 *${fraseAleatoria()}*`);
    },
  },
  {
    name: 'reto',
    description: 'Reto diario para el grupo.',
    usage: '/reto',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      await ctx.reply(`🎯 *Reto del día:*\n\n${retoDiario()}`);
    },
  },
  {
    name: 'meme',
    description: 'Generar un meme con plantilla y texto.',
    usage: '/meme [plantilla] | [texto arriba] | [texto abajo]',
    category: 'juegos',
    handler: async (ctx) => {
      const templates = listMemeTemplates(path.join(process.cwd(), 'assets'));
      if (templates.length === 0) {
        await ctx.reply('Nel, no hay plantillas de memes instaladas, wey. Revisa la carpeta assets/memes.');
        return;
      }
      const parts = ctx.text.split('|').map((p) => p.trim());
      if (parts.length < 3 || !parts[0]) {
        const names = templates.map((t) => `• ${t.id}`).join('\n');
        await ctx.reply(
          `Uso: /meme plantilla | texto de arriba | texto de abajo\n\nPlantillas disponibles:\n${names}\n\nEjemplo: /meme jefe | CUANDO DICEN QUE EL JEFE NO TRABAJA | Y EL JEFE ANDA EN TODO`,
        );
        return;
      }
      const [templateId, top, bottom] = parts;
      const template = templates.find((t) => t.id === templateId.toLowerCase());
      if (!template) {
        await ctx.reply(`Esa plantilla no existe, wey. Usa una de: ${templates.map((t) => t.id).join(', ')}`);
        return;
      }
      try {
        const img = await makeMeme(template.file, top, bottom);
        await ctx.sock.sendMessage(ctx.chatId, { image: img, caption: '😂 Meme hecho por EL JEFE' }, { quoted: ctx.msg });
      } catch {
        await ctx.reply('No pude hacer el meme ahorita, wey.');
      }
    },
  },
  {
    name: 'sorteo',
    description: 'Iniciar un sorteo en el grupo (los admins lo cierran con el ganador).',
    usage: '/sorteo [premio]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const prize = sanitize(ctx.text, 200) || 'premio sorpresa';
      await ctx.reply(
        `🎁 *¡SORTEO!*\n\nPremio: *${prize}*\n\nPara participar, responde a este mensaje con la palabra *participo*.\nUn admin cerrará el sorteo y EL JEFE elegirá al ganador al azar. ¡Suerte, compas!`,
      );
    },
  },
  {
    name: 'encuesta',
    description: 'Crear una encuesta en el grupo.',
    usage: '/encuesta [pregunta] | [opción 1] | [opción 2] | ...',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const parts = ctx.text.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length < 3) {
        await ctx.reply('Uso: /encuesta ¿Qué cenamos hoy? | Tacos | Pizza | Sushi');
        return;
      }
      const [question, ...options] = parts;
      try {
        await ctx.sock.sendMessage(ctx.chatId, {
          poll: { name: question, values: options.slice(0, 12), selectableCount: 1 },
        });
      } catch {
        // Si el cliente no soporta encuestas, versión en texto.
        const lines = options.map((o, i) => `${i + 1}. ${o}`).join('\n');
        await ctx.reply(`📊 *Encuesta: ${question}*\n\n${lines}\n\nResponde con el número de tu opción.`);
      }
    },
  },
  {
    name: 'apodo',
    description: 'Generar un apodo para un integrante.',
    usage: '/apodo [@usuario]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      await ctx.reply(`🏷️ @${target.split('@')[0]}, desde hoy tu apodo oficial es: *${apodoAleatorio()}* 😄`);
    },
  },
  {
    name: 'ahorcado',
    description: 'Jugar al ahorcado en grupo: adivina la palabra letra por letra.',
    usage: '/ahorcado [letra] — sin letra, empieza o muestra la partida',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      await handleHangmanGuess(ctx, ctx.args[0]);
    },
  },
  {
    name: 'wordle',
    description: 'Adivina la palabra del día (5 letras, 6 intentos).',
    usage: '/wordle [palabra de 5 letras]',
    category: 'juegos',
    handler: async (ctx) => {
      const guess = (ctx.args[0] ?? '').toLowerCase().trim();
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
      const answer = wordleWordForDay();
      const saved = getWordle(ctx.db, ctx.senderJid);
      let guesses: string[] = [];
      if (saved && saved.day === today) {
        try {
          guesses = JSON.parse(saved.state) as string[];
        } catch {
          guesses = [];
        }
      }
      if (!guess) {
        if (guesses.length === 0) {
          await ctx.reply(
            `🔤 *Wordle del día*\n\nAdivina la palabra de 5 letras. Tienes ${WORDLE_MAX_TRIES} intentos.\n\nUso: /wordle tacos\n\n🟩 letra correcta en su lugar\n🟨 la letra está pero en otro lugar\n⬜ la letra no está`,
          );
          return;
        }
        const lines = guesses.map((g) => `${wordleEvaluate(g, answer)}  ${g.toUpperCase()}`);
        await ctx.reply(`🔤 *Wordle del día* — llevas ${guesses.length}/${WORDLE_MAX_TRIES} intentos:\n\n${lines.join('\n')}`);
        return;
      }
      if (!/^[a-z]{5}$/.test(guess)) {
        await ctx.reply('Nel, wey. La palabra debe tener 5 letras, sin acentos. Uso: /wordle tacos');
        return;
      }
      if (guesses.includes(guess)) {
        await ctx.reply('Esa ya la intentaste, wey. Prueba otra.');
        return;
      }
      if (guesses.length >= WORDLE_MAX_TRIES) {
        await ctx.reply(`Ya usaste tus ${WORDLE_MAX_TRIES} intentos de hoy, wey. La palabra era *${answer.toUpperCase()}*. Vuelve mañana.`);
        return;
      }
      guesses.push(guess);
      saveWordle(ctx.db, ctx.senderJid, JSON.stringify(guesses), today);
      const marks = wordleEvaluate(guess, answer);
      const lines = guesses.map((g) => `${wordleEvaluate(g, answer)}  ${g.toUpperCase()}`);
      if (guess === answer) {
        const balance = addCredits(ctx.db, ctx.senderJid, 40);
        await ctx.reply(`🎉 *¡WORDLE, WEY!*\n\n${lines.join('\n')}\n\n¡La adivinaste en ${guesses.length} intento(s)! Ganaste *40 créditos*.\n\n💰 Saldo actual: ${balance} créditos.`);
        return;
      }
      if (guesses.length >= WORDLE_MAX_TRIES) {
        await ctx.reply(`🔤 *Wordle del día*\n\n${lines.join('\n')}\n\nSe acabaron tus ${WORDLE_MAX_TRIES} intentos, wey. La palabra era *${answer.toUpperCase()}*. Vuelve mañana.`);
        return;
      }
      await ctx.reply(`🔤 *Wordle del día* — intento ${guesses.length}/${WORDLE_MAX_TRIES}:\n\n${lines.join('\n')}\n\nSigue, wey.`);
    },
  },
];

/** Lógica compartida del ahorcado: la usa /ahorcado y el router (letras sueltas). */
export async function handleHangmanGuess(ctx: Parameters<import('../types').CommandDef['handler']>[0], letterArg?: string): Promise<boolean> {
  if (!ctx.groupId) return false;
  const raw = getHangman(ctx.db, ctx.groupId);
  let state: HangmanState | null = null;
  if (raw) {
    try {
      state = JSON.parse(raw) as HangmanState;
    } catch {
      state = null;
    }
  }
  const letter = (letterArg ?? '').toLowerCase().trim();
  if (letter && !/^[a-z]$/.test(letter)) return false;

  let isNew = false;
  if (!state) {
    const word = HANGMAN_WORDS[Math.floor(Math.random() * HANGMAN_WORDS.length)];
    state = { word, guessed: [], wrong: 0, startedBy: ctx.senderJid };
    isNew = true;
  }
  if (!letter) {
    saveHangman(ctx.db, ctx.groupId, JSON.stringify(state));
    await ctx.reply(
      `🪢 *${isNew ? '¡Ahorcado!' : 'Ahorcado en curso'}*\n\n${hangmanStage(state.wrong)}\n\nPalabra: *${hangmanDisplay(state)}*\nErrores: ${state.wrong}/${HANGMAN_MAX_WRONG}\nLetras dichas: ${state.guessed.join(', ') || 'ninguna'}\n\nAdivina con /ahorcado <letra> o escribe la letra en el chat.`,
    );
    return true;
  }
  const res = hangmanGuess(state, letter);
  if (res === 'invalid') return false;
  if (res === 'repeat') {
    await ctx.reply(`La letra *${letter}* ya se dijo, wey. Palabra: *${hangmanDisplay(state)}*`);
    return true;
  }
  if (hangmanWon(state)) {
    clearHangman(ctx.db, ctx.groupId);
    const balance = addCredits(ctx.db, ctx.senderJid, 30);
    await ctx.reply(
      `🎉 *¡La adivinaron, wey!*\n\nPalabra: *${state.word.toUpperCase()}*\n\n@${ctx.senderJid.split('@')[0]} completó la palabra y ganó *30 créditos*.\n\n💰 Su saldo: ${balance} créditos.\n\nEscribe /ahorcado para otra partida.`,
    );
    return true;
  }
  if (hangmanLost(state)) {
    clearHangman(ctx.db, ctx.groupId);
    await ctx.reply(
      `💀 *¡Ahorcado!*\n\n${hangmanStage(state.wrong)}\n\nLa palabra era *${state.word.toUpperCase()}*. Ni modo, wey.\n\nEscribe /ahorcado para otra partida.`,
    );
    return true;
  }
  saveHangman(ctx.db, ctx.groupId, JSON.stringify(state));
  const note = res === 'hit' ? `¡Bien, wey! La *${letter}* sí está.` : `Nel, la *${letter}* no está.`;
  await ctx.reply(
    `🪢 ${note}\n\n${hangmanStage(state.wrong)}\n\nPalabra: *${hangmanDisplay(state)}*\nErrores: ${state.wrong}/${HANGMAN_MAX_WRONG}\nLetras dichas: ${state.guessed.join(', ')}`,
  );
  return true;
}
