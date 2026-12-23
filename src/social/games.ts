import { pick } from '../utils/text';

export const FRASES_JEFE = [
  'El que madruga, Dios lo ayuda... pero el que se desvela cotorreando, ese sí vive, wey.',
  'No le busques tres pies al gato si sabes que tiene cuatro, compa.',
  'En esta vida hay que ser como el nopal: aguantador y con espinas, pero por dentro bien tierno.',
  'El que no arriesga, no gana... y el que arriesga de más, termina pidiendo fiado, alv.',
  'Más vale pájaro en mano que cien volando, pero si son cien, mejor véndelos, ¿no?',
  'Al mal tiempo, buena cara... y si se puede, unos tacos.',
  'El que con lobos anda, a aullar se enseña. Aquí todos aullamos, pero con estilo.',
  'No hay mal que por bien no venga, ni grupo que sin EL JEFE funcione.',
  'Camarón que se duerme, se lo lleva la corriente... y el que no duerme, se queda sin pila.',
  'A darle que es mole de olla, que la vida no espera a nadie.',
  'El que persevera, alcanza. El que no, pues que le eche más ganas, wey.',
  'Dime con quién andas y te diré quién eres: aquí andamos con puro crack.',
];

export const ROASTS_AMISTOSOS = [
  'jajaja wey, tu internet está tan lento que hasta el chisme te llega tarde',
  'compa, con esa suerte ni en la lotería te sacas un chicle',
  'nmms, tu teléfono tiene más lag que mi tía contando chismes',
  'wey, eres tan despistado que hasta el GPS te pierde',
  'jajaja, tu WiFi se cae más que yo los lunes en la mañana',
  'compa, tienes más mala suerte que un paraguas en huracán',
  'alv, tu batería dura menos que mis propósitos de año nuevo',
  'wey, hasta el autocorrector te tiene miedo',
];

export const RESPUESTAS_8BALL = [
  'Sin duda, wey. Échale ganas.',
  'Nel, ni lo intentes.',
  'Tal vez... pregúntale a tu almohada.',
  'Las señales dicen que sí, compa.',
  'Jajaja, ni de chiste.',
  'Obvio que sí, ¿a poco dudabas?',
  'Mejor ni preguntes, alv.',
  'Todo apunta a que sí, pero no te emociones.',
  'La respuesta está en tu corazón... y en tu cartera.',
  'Pregunta de nuevo cuando estés despierto.',
];

export const ADIVINANZAS: { pregunta: string; respuesta: string }[] = [
  { pregunta: 'Blanca por dentro, verde por fuera. Si quieres que te lo diga, espera... ¿qué soy?', respuesta: 'la pera' },
  { pregunta: 'Tengo llaves pero no abro puertas, ¿qué soy?', respuesta: 'el teclado' },
  { pregunta: 'Vuelo sin alas, lloro sin ojos. ¿Qué soy?', respuesta: 'la nube' },
  { pregunta: 'Cuanto más me quitas, más grande soy. ¿Qué soy?', respuesta: 'el agujero' },
  { pregunta: 'Tengo ciudades sin casas, ríos sin agua y bosques sin árboles. ¿Qué soy?', respuesta: 'el mapa' },
  { pregunta: 'Si me nombras, me rompes. ¿Qué soy?', respuesta: 'el silencio' },
  { pregunta: 'Subo y bajo sin moverme. ¿Qué soy?', respuesta: 'la temperatura' },
  { pregunta: 'Entro por la boca y salgo por la nariz, ¿qué soy?', respuesta: 'el aire' },
];

export const APODOS = [
  'El Cracks', 'El Tieso', 'La Leyenda', 'El Mero Mero', 'El Tranquilo',
  'El Chismoso', 'El Dormilón', 'El Cafetero', 'El Puntual (nunca llega)',
  'El Filósofo del Grupo', 'El Técnico', 'El Meme Viviente',
];

export const RETOS_DIARIOS = [
  'Manda tu mejor meme del día, sin repetir.',
  'Cuenta un chiste malo, pero malo de verdad.',
  'Describe tu día con solo 3 emojis... bueno, con palabras, que aquí somos serios.',
  'Manda una foto de lo que estás comiendo ahorita.',
  'Escribe una frase motivadora estilo EL JEFE.',
  'Reto: no escribir en el grupo por 10 minutos. El que falle, paga los tacos (mentira, pero qué risa).',
  'Inventa un apodo para el admin.',
  'Manda tu canción favorita del momento y por qué.',
];

export function fraseAleatoria(): string {
  return pick(FRASES_JEFE);
}

export function roastAleatorio(): string {
  return pick(ROASTS_AMISTOSOS);
}

export function respuesta8Ball(): string {
  return pick(RESPUESTAS_8BALL);
}

export function adivinanzaAleatoria(): { pregunta: string; respuesta: string } {
  return pick(ADIVINANZAS);
}

export function apodoAleatorio(): string {
  return pick(APODOS);
}

export function retoDiario(): string {
  return pick(RETOS_DIARIOS);
}

/** Tragamonedas: símbolos y evaluación pura (testeable sin azar). */
export const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '⭐', '💎', '🍀'] as const;

export type SlotResult = 'jackpot' | 'refund' | 'lose';

/** Tres iguales = jackpot, dos iguales = se devuelve la apuesta, si no = se pierde. */
export function evaluateSlots(symbols: readonly string[], bet: number): { result: SlotResult; payout: number } {
  const [a, b, c] = symbols;
  if (a === b && b === c) return { result: 'jackpot', payout: bet * 5 };
  if (a === b || b === c || a === c) return { result: 'refund', payout: bet };
  return { result: 'lose', payout: 0 };
}

export function spinSlotSymbols(): [string, string, string] {
  return [pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS)];
}

/** Piedra, papel o tijera. */
export function jugarPpt(jugada: string): { bot: string; resultado: 'gana' | 'pierde' | 'empate'; mensaje: string } {  const opciones = ['piedra', 'papel', 'tijera'] as const;
  const normalizada = jugada.trim().toLowerCase();
  const bot = pick(opciones);
  if (!opciones.includes(normalizada as (typeof opciones)[number])) {
    throw new Error('Jugada inválida. Usa: piedra, papel o tijera.');
  }
  if (normalizada === bot) return { bot, resultado: 'empate', mensaje: `Empate, wey. Los dos sacamos ${bot}. Otra vez.` };
  const gana =
    (normalizada === 'piedra' && bot === 'tijera') ||
    (normalizada === 'papel' && bot === 'piedra') ||
    (normalizada === 'tijera' && bot === 'papel');
  if (gana) return { bot, resultado: 'gana', mensaje: `Yo saqué ${bot} y tú ${normalizada}. ¡Ganaste, crack! ¿La revancha o qué?` };
  return { bot, resultado: 'pierde', mensaje: `Yo saqué ${bot} y tú ${normalizada}. Te gané, wey 😎 ¿Otra o te rindes?` };
}

/* ---------------- ruleta ---------------- */

export const ROULETTE_REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export type RouletteColor = 'rojo' | 'negro' | 'verde';

export function rouletteColor(n: number): RouletteColor {
  if (n === 0) return 'verde';
  return ROULETTE_REDS.has(n) ? 'rojo' : 'negro';
}

/** Apostar a un color. Rojo/negro pagan 2x (se devuelve la apuesta + ganancia); verde (0) paga 14x. */
export function evaluateRoulette(
  spin: number,
  choice: RouletteColor,
  bet: number,
): { win: boolean; payout: number; color: RouletteColor } {
  const color = rouletteColor(spin);
  if (color !== choice) return { win: false, payout: 0, color };
  const mult = choice === 'verde' ? 14 : 2;
  return { win: true, payout: bet * mult, color };
}

/* ---------------- blackjack ---------------- */

/**
 * Una carta es un número del 0 al 51: palo * 13 + (valor - 1).
 * Palo 0 = ♠, 1 = ♥, 2 = ♦, 3 = ♣. Valor 1 = As, 11-13 = J/Q/K.
 */
export const CARD_SUITS = ['♠', '♥', '♦', '♣'] as const;

export function cardValue(c: number): number {
  return (c % 13) + 1;
}

export function cardSuit(c: number): string {
  return CARD_SUITS[Math.floor(c / 13) % 4];
}

/** Valor de la mano (ases valen 11 salvo que pasen de 21). */
export function blackjackValue(cards: number[]): number {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    const v = cardValue(c);
    if (v === 1) {
      aces += 1;
      total += 11;
    } else if (v >= 11) {
      total += 10;
    } else {
      total += v;
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

export function newDeck(): number[] {
  const deck: number[] = Array.from({ length: 52 }, (_, i) => i);
  // Barajar (Fisher-Yates).
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Etiqueta corta con palo en emoji: A♠, 10♥, K♦. */
export function cardLabel(c: number): string {
  const v = cardValue(c);
  const rank = v === 1 ? 'A' : v === 11 ? 'J' : v === 12 ? 'Q' : v === 13 ? 'K' : String(v);
  return `${rank}${cardSuit(c)}`;
}

export function formatHand(cards: number[]): string {
  return cards.map(cardLabel).join(' ');
}

/** El crupier pide hasta llegar a 17 o más. */
export function dealerPlay(dealer: number[], deck: number[]): { hand: number[]; deck: number[] } {
  const hand = [...dealer];
  const rest = [...deck];
  while (blackjackValue(hand) < 17 && rest.length > 0) {
    hand.push(rest.pop() as number);
  }
  return { hand, deck: rest };
}

export type BlackjackOutcome = 'win' | 'lose' | 'push' | 'blackjack';

/** Resolver una partida terminada. Blackjack natural (21 con 2 cartas) paga 3:2. */
export function resolveBlackjack(player: number[], dealer: number[]): BlackjackOutcome {
  const pv = blackjackValue(player);
  const dv = blackjackValue(dealer);
  const playerNatural = player.length === 2 && pv === 21;
  const dealerNatural = dealer.length === 2 && dv === 21;
  if (playerNatural && dealerNatural) return 'push';
  if (playerNatural) return 'blackjack';
  if (dealerNatural) return 'lose';
  if (pv > 21) return 'lose';
  if (dv > 21) return 'win';
  if (pv > dv) return 'win';
  if (pv < dv) return 'lose';
  return 'push';
}

/* ---------------- ahorcado ---------------- */

export const HANGMAN_WORDS = [
  'tacos', 'mexico', 'fiesta', 'guitarra', 'sombrero', 'playa', 'cerveza', 'futbol',
  'maracas', 'tequila', 'avion', 'montana', 'rio', 'bosque', 'gato', 'perro',
  'casa', 'libro', 'musica', 'baile', 'comida', 'amigo', 'familia', 'escuela',
  'trabajo', 'dinero', 'coche', 'avioneta', 'pelota', 'camisa', 'zapato',
  'ventana', 'puerta', 'cocina', 'jardin', 'estrella', 'luna', 'sol', 'nube',
  'lluvia', 'viento', 'fuego', 'tierra', 'mar', 'arena', 'palmera', 'cactus',
  'sombrilla', 'helado', 'chocolate', 'dulce', 'pan', 'queso', 'salsa', 'limon',
  'naranja', 'platano', 'manzana', 'uva', 'fresa', 'sandia', 'melon', 'pina',
];

export const HANGMAN_MAX_WRONG = 6;

export interface HangmanState {
  word: string;
  guessed: string[];
  wrong: number;
  startedBy: string;
}

export function hangmanDisplay(state: HangmanState): string {
  return state.word
    .split('')
    .map((ch) => (state.guessed.includes(ch) ? ch : '_'))
    .join(' ');
}

export function hangmanWon(state: HangmanState): boolean {
  return state.word.split('').every((ch) => state.guessed.includes(ch));
}

export function hangmanLost(state: HangmanState): boolean {
  return state.wrong >= HANGMAN_MAX_WRONG;
}

/** Procesar una letra. Devuelve 'hit' | 'miss' | 'repeat' | 'invalid'. */
export function hangmanGuess(state: HangmanState, letterRaw: string): 'hit' | 'miss' | 'repeat' | 'invalid' {
  const letter = letterRaw.toLowerCase().trim();
  if (!/^[a-z]$/.test(letter)) return 'invalid';
  if (state.guessed.includes(letter)) return 'repeat';
  state.guessed.push(letter);
  if (state.word.includes(letter)) return 'hit';
  state.wrong += 1;
  return 'miss';
}

/** Dibujo compacto del ahorcado (4 líneas en monoespaciado, con emoji). */
const HANGMAN_STAGES = [
  '```\n┌───┐\n│\n│\n┴───```',
  '```\n┌───┐\n│ 😶\n│\n┴───```',
  '```\n┌───┐\n│ 😶\n│ │\n┴───```',
  '```\n┌───┐\n│ 😶\n│ ╱│\n┴───```',
  '```\n┌───┐\n│ 😶\n│ ╱│╲\n┴───```',
  '```\n┌───┐\n│ 😶\n│ ╱│╲\n┴ ╱```',
  '```\n┌───┐\n│ 💀\n│ ╱│╲\n┴ ╱ ╲```',
];

export function hangmanStage(wrong: number): string {
  return HANGMAN_STAGES[Math.min(Math.max(wrong, 0), HANGMAN_MAX_WRONG)];
}

/* ---------------- wordle ---------------- */

export const WORDLE_WORDS = [
  'tacos', 'gatos', 'perro', 'playa', 'fiesta', 'mango', 'salsa', 'queso',
  'panes', 'libro', 'mesas', 'silla', 'coche', 'avion', 'tren', 'barco',
  'lunes', 'martes', 'noche', 'dia', 'sol', 'luna', 'cielo', 'mar',
  'rio', 'monte', 'selva', 'campo', 'pueblo', 'ciudad', 'calle', 'plaza',
  'verde', 'rojo', 'azul', 'negro', 'blanco', 'rosa', 'gris', 'oro',
  'canta', 'baila', 'corre', 'salta', 'come', 'bebe', 'duerme', 'rie',
  'amor', 'odio', 'paz', 'guerra', 'vida', 'muerte', 'suerte', 'miedo',
  'fuego', 'hielo', 'viento', 'lluvia', 'nieve', 'nube', 'trueno', 'rayo',
  'dinero', 'oro', 'plata', 'joya', 'anillo', 'reloj', 'llave', 'puerta',
];

export const WORDLE_MAX_TRIES = 6;

/** Palabra del día (determinista por fecha, zona de México). */
export function wordleWordForDay(date = new Date()): string {
  const key = date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return WORDLE_WORDS[h % WORDLE_WORDS.length];
}

/** Evaluar un intento: 🟩 letra correcta en su lugar, 🟨 está pero en otro lugar, ⬜ no está. */
export function wordleEvaluate(guess: string, answer: string): string {
  const g = guess.toLowerCase().split('');
  const a = answer.toLowerCase().split('');
  const marks: ('green' | 'yellow' | 'gray')[] = Array(5).fill('gray');
  const remaining: Record<string, number> = {};
  for (let i = 0; i < 5; i++) {
    if (g[i] === a[i]) {
      marks[i] = 'green';
    } else {
      remaining[a[i]] = (remaining[a[i]] ?? 0) + 1;
    }
  }
  for (let i = 0; i < 5; i++) {
    if (marks[i] === 'green') continue;
    if (remaining[g[i]] > 0) {
      marks[i] = 'yellow';
      remaining[g[i]] -= 1;
    }
  }
  return marks.map((m) => (m === 'green' ? '🟩' : m === 'yellow' ? '🟨' : '⬜')).join('');
}

/** Cuadrícula compacta del wordle: una línea por intento (cuadros + palabra). */
export function wordleGrid(guesses: string[], answer: string): string {
  return guesses.map((g) => `${wordleEvaluate(g, answer)}  ${g.toUpperCase()}`).join('\n');
}
