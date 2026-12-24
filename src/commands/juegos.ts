import type { CommandDef } from '../types';
import { replyWithGif } from '../media/gifs';
import { renderSlots, renderHangman, replyImage } from '../media/visual';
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
  type HangmanState,
  WORDLE_MAX_TRIES,
  wordleWordForDay,
  wordleGrid,
} from '../social/games';
import { getCredits, addCredits, saveHangman, getHangman, clearHangman, saveWordle, getWordle } from '../database';
import { pick, stablePercent, mentionOf, sanitize } from '../utils/text';
import { listMemeTemplates, makeMeme } from '../media/memes';
import path from 'path';

const SHIP_MESSAGES = [
  { min: 90, text: '¡Esto ya es amor de verdad! 💘💍 Boda en camino.' },
  { min: 70, text: 'Hay química 🔥 Solo falta que se animen.' },
  { min: 50, text: 'Hay algo ahí... 50/50, como cara o cruz.' },
  { min: 30, text: 'Mejor quédense solo como amigos 😅' },
  { min: 0, text: 'No, cero compatibilidad. Ni como amigos, jaja (es broma, no te enojes).' },
];

export const juegosCommands: CommandDef[] = [
  {
    name: 'juego',
    description: 'Muestra los juegos disponibles.',
    usage: '/juego',
    category: 'juegos',
    handler: async (ctx) => {
      await ctx.reply(
        `*🎲 Juegos del CHAKA BOT*\n\n` +
          `• /dado — tira un dado\n` +
          `• /moneda — cara o cruz\n` +
          `• /tragamonedas [cantidad] — apuesta créditos en la tragamonedas\n` +
          `• /ahorcado — el ahorcado del grupo\n` +
          `• /wordle [palabra] — la palabra del día\n` +
          `• /8ball [pregunta] — la bola mágica responde\n` +
          `• /ppt [piedra|papel|tijera] — contra mí\n` +
          `• /jugada [piedra|papel|tijera] — igual que /ppt\n` +
          `• /adivinanza — te reto a adivinar\n` +
          `• /adivina [número] — adivina el número del 1 al 100 (7 intentos)\n` +
          `• /trivia — pregunta de trivia, responde con /respuesta\n` +
          `• /triviagrupo — trivia de 5 rondas con marcador\n` +
          `• /anagrama — ordena las letras antes que todos\n` +
          `• /completa — completa la palabra\n` +
          `• /mates — carrera de cálculo mental\n` +
          `• /distinto — encuentra la casilla diferente\n` +
          `• /adivinapj — adivina el personaje pixelado\n` +
          `• /mayormenor [apuesta] — ¿la próxima carta es mayor o menor?\n` +
          `• /uno — UNO de 2 a 8 personas\n` +
          `• /ttt @rival — tres en raya (juega con /ttt <1-9>)\n` +
          `• /c4 @rival — conecta 4 (juega con /c4 <columna>)\n` +
          `• /damas @rival — damas (mueve con /damas <de> <a>)\n` +
          `• /naval @rival — batalla naval (dispara con /naval <C4>)\n` +
          `• /duelo @rival <apuesta> — duelo por turnos con bote\n` +
          `• /impostor — encuentra al impostor (3-8 jugadores)\n` +
          `• /mafia — mafia de 4 a 15 (fases día/noche)\n` +
          `• /aceptar — acepta un desafío pendiente\n` +
          `• /rendirse — abandona tu partida\n` +
          `• /ship @uno @otro — compatibilidad ficticia\n` +
          `• /roast @usuario — burla ligera\n` +
          `• /frase — frase del día estilo CHAKA\n` +
          `• /reto — reto diario del grupo\n` +
          `• /meme — genera un meme\n` +
          `• /sorteo [premio] — sorteo entre quienes reaccionen (los admins lo cierran)\n` +
          `• /encuesta [pregunta] | [opción1] | [opción2] — encuesta del grupo`,
      );
    },
  },
  {
    name: 'dado',
    description: 'Tira un dado de 6 lados.',
    usage: '/dado',
    category: 'juegos',
    handler: async (ctx) => {
      const n = 1 + Math.floor(Math.random() * 6);
      await ctx.reply(`🎲 ${ctx.senderName} tiró el dado... salió un *${n}*! ${n === 6 ? '¡Un 6, qué suerte!' : n === 1 ? 'Un 1... qué mala suerte.' : ''}`);
    },
  },
  {
    name: 'moneda',
    description: 'Tira una moneda: cara o cruz.',
    usage: '/moneda',
    category: 'juegos',
    handler: async (ctx) => {
      const side = pick(['cara', 'cruz'] as const);
      await ctx.reply(`🪙 La moneda giró... cayó *${side}*!`);
    },
  },
  {
    name: 'tragamonedas',
    aliases: ['slots'],
    description: 'Apuesta créditos en la tragamonedas.',
    usage: '/tragamonedas [cantidad]',
    category: 'juegos',
    handler: async (ctx) => {
      const bet = Number.parseInt(ctx.args[0] ?? '', 10);
      if (!Number.isInteger(bet) || bet <= 0) {
        await ctx.reply('¿Cuánto apuestas? Uso: /tragamonedas 50\nTu saldo: ' + getCredits(ctx.db, ctx.senderJid) + ' créditos (cobra tu /diario para ganar más).');
        return;
      }
      const balance = getCredits(ctx.db, ctx.senderJid);
      if (bet > balance) {
        await ctx.reply(`No, no alcanza. Apostaste ${bet} pero solo tienes ${balance} créditos. Cobra tu /diario para ganar más.`);
        return;
      }
      const symbols = spinSlotSymbols();
      const { result, payout } = evaluateSlots(symbols, bet);
      let newBalance = addCredits(ctx.db, ctx.senderJid, -bet);
      if (payout > 0) newBalance = addCredits(ctx.db, ctx.senderJid, payout);
      const line = symbols.join(' | ');
      const caption =
        result === 'jackpot'
          ? `🎰 *¡JACKPOT!* ${line}\n¡Tres iguales! Ganaste *${payout} créditos* (apostaste ${bet}).\nSaldo: ${newBalance} créditos.`
          : result === 'refund'
            ? `🎰 *Tragamonedas* ${line}\nDos iguales. Recuperas tu apuesta de ${bet} créditos.\nSaldo: ${newBalance} créditos.`
            : `🎰 *Tragamonedas* ${line}\nNada. Perdiste ${bet} créditos. 😅\nSaldo: ${newBalance} créditos.`;
      try {
        const img = await renderSlots(symbols, result, bet, payout, newBalance);
        await replyImage(ctx, img, caption);
      } catch {
        await ctx.reply(caption);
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
        await ctx.reply('Pregúntame algo. Uso: /8ball ¿hoy me va a ir bien?');
        return;
      }
      await ctx.reply(`🎱 *${respuesta8Ball()}*`);
    },
  },
  {
    name: 'ppt',
    aliases: ['piedra', 'papel', 'tijera'],
    description: 'Piedra, papel o tijera contra el CHAKA BOT.',
    usage: '/ppt [piedra|papel|tijera]',
    category: 'juegos',
    handler: async (ctx) => {
      const jugada = ctx.args[0]?.toLowerCase() ?? ctx.text.toLowerCase();
      try {
        const result = jugarPpt(jugada);
        await ctx.reply(`✊✋✌️ ${result.mensaje}`);
      } catch {
        await ctx.reply('Jugada inválida. Usa: /ppt piedra, /ppt papel o /ppt tijera.');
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
    description: 'Compatibilidad ficticia entre dos miembros.',
    usage: '/ship @usuario @usuario',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const [a, b] = ctx.mentionedJids;
      if (!a || !b) {
        await ctx.reply('No. Menciona a dos personas: /ship @fulano @fulana');
        return;
      }
      const pct = stablePercent(a, b);
      const msg = SHIP_MESSAGES.find((m) => pct >= m.min)?.text ?? '';
      await ctx.reply(
        `💘 *Shipómetro del CHAKA BOT*\n\n@${a.split('@')[0]} ❤️ @${b.split('@')[0]}\nCompatibilidad: *${pct}%*\n\n${msg}`,
      );
    },
  },
  {
    name: 'roast',
    description: 'Una burla ligera para un miembro (sin pasarse).',
    usage: '/roast @usuario',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0];
      if (!target) {
        await ctx.reply('¿A quién? Uso: /roast @usuario');
        return;
      }
      await ctx.reply(`🔥 @${target.split('@')[0]}, ${roastAleatorio()}`);
    },
  },
  {
    name: 'frase',
    description: 'Una frase aleatoria estilo CHAKA.',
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
    description: 'Genera un meme con plantilla y texto.',
    usage: '/meme [plantilla] | [texto de arriba] | [texto de abajo]',
    category: 'juegos',
    handler: async (ctx) => {
      const templates = listMemeTemplates(path.join(process.cwd(), 'assets'));
      if (templates.length === 0) {
        await ctx.reply('No, no hay plantillas de meme instaladas. Revisa la carpeta assets/memes.');
        return;
      }
      const parts = ctx.text.split('|').map((p) => p.trim());
      if (parts.length < 3 || !parts[0]) {
        const names = templates.map((t) => `• ${t.id}`).join('\n');
        await ctx.reply(
          `Uso: /meme plantilla | texto de arriba | texto de abajo\n\nPlantillas disponibles:\n${names}\n\nEjemplo: /meme jefe | CUANDO DICEN QUE EL CHAKA NO TRABAJA | Y EL CHAKA ESTÁ EN TODO`,
        );
        return;
      }
      const [templateId, top, bottom] = parts;
      const template = templates.find((t) => t.id === templateId.toLowerCase());
      if (!template) {
        await ctx.reply(`Esa plantilla no existe. Usa una de estas: ${templates.map((t) => t.id).join(', ')}`);
        return;
      }
      try {
        const img = await makeMeme(template.file, top, bottom);
        await ctx.sock.sendMessage(ctx.chatId, { image: img, caption: '😂 Meme hecho por el CHAKA BOT' }, { quoted: ctx.msg });
      } catch {
        await ctx.reply('No pude hacer el meme ahora.');
      }
    },
  },
  {
    name: 'sorteo',
    description: 'Empieza un sorteo en el grupo (los admins lo cierran con el ganador).',
    usage: '/sorteo [premio]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const prize = sanitize(ctx.text, 200) || 'premio sorpresa';
      await ctx.reply(
        `🎁 *¡SORTEO!*\n\nPremio: *${prize}*\n\nPara participar, responde este mensaje con la palabra *participo*.\nUn admin cerrará el sorteo y el CHAKA BOT elegirá al ganador al azar. ¡Buena suerte!`,
      );
    },
  },
  {
    name: 'encuesta',
    description: 'Crea una encuesta en el grupo.',
    usage: '/encuesta [pregunta] | [opción 1] | [opción 2] | ...',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const parts = ctx.text.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length < 3) {
        await ctx.reply('Uso: /encuesta ¿Qué cenamos hoy? | Pizza | Hamburguesa | Sushi');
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
    description: 'Genera un apodo para un miembro.',
    usage: '/apodo [@usuario]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const target = ctx.mentionedJids[0] ?? ctx.senderJid;
      await ctx.reply(`🏷️ @${target.split('@')[0]}, a partir de hoy tu apodo oficial es: *${apodoAleatorio()}* 😄`);
    },
  },
  {
    name: 'ahorcado',
    description: 'Juega al ahorcado en grupo: adivina la palabra letra por letra.',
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
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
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
            `🔤 *Wordle del día* — 5 letras, 6 intentos. /wordle <palabra>\n🟩 en su lugar · 🟨 está en otra · ⬜ no está`,
          );
          return;
        }
        await ctx.reply(`🔤 *Wordle* — ${guesses.length}/${WORDLE_MAX_TRIES}\n${wordleGrid(guesses, answer)}`);
        return;
      }
      if (!/^[a-z]{5}$/.test(guess)) {
        await ctx.reply('No. La palabra tiene que tener 5 letras, sin acento. Uso: /wordle tacos');
        return;
      }
      if (guesses.includes(guess)) {
        await ctx.reply('Esa ya la intentaste. Prueba otra.');
        return;
      }
      if (guesses.length >= WORDLE_MAX_TRIES) {
        await ctx.reply(`Ya usaste tus ${WORDLE_MAX_TRIES} intentos de hoy. La palabra era *${answer.toUpperCase()}*. Vuelve mañana.`);
        return;
      }
      guesses.push(guess);
      saveWordle(ctx.db, ctx.senderJid, JSON.stringify(guesses), today);
      const grid = wordleGrid(guesses, answer);
      if (guess === answer) {
        const balance = addCredits(ctx.db, ctx.senderJid, 40);
        await ctx.reply(`🎉 *¡WORDLE!* En ${guesses.length} intento(s) — +40 créditos 💰 Saldo: ${balance}\n${grid}`);
        return;
      }
      if (guesses.length >= WORDLE_MAX_TRIES) {
        await ctx.reply(`${grid}\n🔤 Se acabaron los intentos. La palabra era *${answer.toUpperCase()}*.`);
        return;
      }
      await ctx.reply(`🔤 *Wordle* — intento ${guesses.length}/${WORDLE_MAX_TRIES}\n${grid}`);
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
    await replyHangman(
      ctx,
      state,
      `🪢 *${isNew ? '¡Ahorcado!' : 'Ahorcado en curso'}*\nPalabra: *${hangmanDisplay(state)}* · ❌ ${state.wrong}/${HANGMAN_MAX_WRONG} · letras: ${state.guessed.join(', ') || 'ninguna'}\nAdivina con /ahorcado <letra>`,
    );
    return true;
  }
  const res = hangmanGuess(state, letter);
  if (res === 'invalid') return false;
  if (res === 'repeat') {
    await ctx.reply(`La letra *${letter}* ya salió. Palabra: *${hangmanDisplay(state)}*`);
    return true;
  }
  if (hangmanWon(state)) {
    clearHangman(ctx.db, ctx.groupId);
    const balance = addCredits(ctx.db, ctx.senderJid, 30);
    const caption = `🎉 *¡Adivinaron!* Palabra: *${state.word.toUpperCase()}* — @${ctx.senderJid.split('@')[0]} ganó *30 créditos* 💰 Saldo: ${balance}\nManda /ahorcado para otra.`;
    try {
      const img = await renderHangman(state);
      await replyImage(ctx, img, caption);
    } catch {
      await replyWithGif(ctx, 'win', caption);
    }
    return true;
  }
  if (hangmanLost(state)) {
    clearHangman(ctx.db, ctx.groupId);
    const caption = `💀 *¡Ahorcado!* La palabra era *${state.word.toUpperCase()}*.\nManda /ahorcado para otra.`;
    try {
      const img = await renderHangman(state);
      await replyImage(ctx, img, caption);
    } catch {
      await replyWithGif(ctx, 'lose', caption);
    }
    return true;
  }
  saveHangman(ctx.db, ctx.groupId, JSON.stringify(state));
  const note = res === 'hit' ? `¡La *${letter}* sí está!` : `No, la *${letter}* no está.`;
  await replyHangman(
    ctx,
    state,
    `🪢 ${note}\nPalabra: *${hangmanDisplay(state)}* · ❌ ${state.wrong}/${HANGMAN_MAX_WRONG} · ${state.guessed.join(', ')}`,
  );
  return true;
}

/** Dibuja el ahorcado como imagen; si falla, el texto con el dibujo ASCII. */
async function replyHangman(
  ctx: Parameters<import('../types').CommandDef['handler']>[0],
  state: HangmanState,
  caption: string,
): Promise<void> {
  try {
    const img = await renderHangman(state);
    await replyImage(ctx, img, caption);
  } catch {
    await ctx.reply(caption);
  }
}
