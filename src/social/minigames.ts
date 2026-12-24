/**
 * Lógica pura de los minijuegos del Lote 3 (sin Baileys, sin SQLite).
 * Todo lo que se puede probar sin socket vive aquí.
 */

export function normalizeAnswer(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function shuffle<T>(arr: readonly T[], rng: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------------- trivia ---------------- */

export interface TriviaQuestion {
  q: string;
  options: [string, string, string, string];
  answer: number; // índice 0-3 de la respuesta correcta
  category: string;
}

export const TRIVIA_QUESTIONS: TriviaQuestion[] = [
  { q: '¿Cuál es la capital de Brasil?', options: ['São Paulo', 'Río de Janeiro', 'Brasilia', 'Salvador'], answer: 2, category: 'Geografía' },
  { q: '¿Cuál es el río más largo del mundo?', options: ['Nilo', 'Amazonas', 'Yangtsé', 'Misisipi'], answer: 1, category: 'Geografía' },
  { q: '¿En qué país está la Torre Eiffel?', options: ['Italia', 'España', 'Francia', 'Bélgica'], answer: 2, category: 'Geografía' },
  { q: '¿Cuál es el océano más grande del planeta?', options: ['Atlántico', 'Índico', 'Ártico', 'Pacífico'], answer: 3, category: 'Geografía' },
  { q: '¿Cuál es la capital de Japón?', options: ['Seúl', 'Pekín', 'Tokio', 'Bangkok'], answer: 2, category: 'Geografía' },
  { q: '¿Qué país tiene forma de bota?', options: ['Grecia', 'Italia', 'Portugal', 'Turquía'], answer: 1, category: 'Geografía' },
  { q: '¿En qué año llegó el hombre a la Luna?', options: ['1959', '1969', '1975', '1981'], answer: 1, category: 'Historia' },
  { q: '¿Quién pintó la Mona Lisa?', options: ['Van Gogh', 'Picasso', 'Da Vinci', 'Rembrandt'], answer: 2, category: 'Historia' },
  { q: '¿En qué año empezó la Segunda Guerra Mundial?', options: ['1914', '1939', '1941', '1945'], answer: 1, category: 'Historia' },
  { q: '¿Quién fue el primer presidente de Brasil?', options: ['Getúlio Vargas', 'Dom Pedro I', 'Deodoro da Fonseca', 'Juscelino Kubitschek'], answer: 2, category: 'Historia' },
  { q: '¿En qué año se proclamó la Independencia de Brasil?', options: ['1808', '1822', '1889', '1824'], answer: 1, category: 'Historia' },
  { q: '¿Cuál es el símbolo químico del oro?', options: ['Ag', 'Fe', 'Au', 'Pb'], answer: 2, category: 'Ciencia' },
  { q: '¿Cuántos planetas tiene el sistema solar?', options: ['7', '8', '9', '10'], answer: 1, category: 'Ciencia' },
  { q: '¿Qué órgano bombea la sangre en el cuerpo humano?', options: ['Hígado', 'Pulmón', 'Riñón', 'Corazón'], answer: 3, category: 'Ciencia' },
  { q: '¿Cuál es la fórmula química del agua?', options: ['CO2', 'H2O', 'O2', 'NaCl'], answer: 1, category: 'Ciencia' },
  { q: '¿A qué velocidad viaja la luz (aprox.)?', options: ['150 000 km/s', '300 000 km/s', '30 000 km/s', '1 000 000 km/s'], answer: 1, category: 'Ciencia' },
  { q: '¿Cuántos jugadores tiene un equipo de fútbol en el campo?', options: ['9', '10', '11', '12'], answer: 2, category: 'Deportes' },
  { q: '¿Cada cuántos años se juega la Copa del Mundo de fútbol?', options: ['2', '3', '4', '5'], answer: 2, category: 'Deportes' },
  { q: '¿En qué deporte se usa el término "strike"?', options: ['Golf', 'Béisbol', 'Tenis', 'Boxeo'], answer: 1, category: 'Deportes' },
  { q: '¿Cuántos anillos tiene el símbolo olímpico?', options: ['4', '5', '6', '7'], answer: 1, category: 'Deportes' },
  { q: '¿Quién canta "Garota de Ipanema"?', options: ['Tom Jobim', 'Caetano Veloso', 'Chico Buarque', 'Gilberto Gil'], answer: 0, category: 'Música' },
  { q: '¿De qué país es originaria la samba?', options: ['México', 'Colombia', 'Argentina', 'Brasil'], answer: 3, category: 'Música' },
  { q: '¿Qué instrumento tiene 88 teclas?', options: ['Guitarra', 'Acordeón', 'Piano', 'Violín'], answer: 2, category: 'Música' },
  { q: '¿Quién es el "Rey del Fútbol"?', options: ['Ronaldinho', 'Pelé', 'Ronaldo', 'Neymar'], answer: 1, category: 'Deportes' },
  { q: '¿Cuál es el plato más famoso de Brasil?', options: ['Arepa', 'Feijoada', 'Empanada', 'Ceviche'], answer: 1, category: 'Brasil' },
  { q: '¿En qué día se celebra el Día de la Conciencia Negra en Brasil?', options: ['1 de enero', '7 de septiembre', '20 de noviembre', '25 de diciembre'], answer: 2, category: 'Brasil' },
  { q: '¿Cuál es la moneda de Brasil?', options: ['Dólar', 'Real', 'Peso', 'Sol'], answer: 1, category: 'Brasil' },
  { q: '¿Qué bebida se hace de la caña de azúcar?', options: ['Vodka', 'Cachaça', 'Ginebra', 'Ron'], answer: 1, category: 'Brasil' },
  { q: '¿Quién es el protagonista de "Naruto"?', options: ['Sasuke', 'Kakashi', 'Naruto Uzumaki', 'Gaara'], answer: 2, category: 'Anime' },
  { q: '¿Cómo se llama el capitán de los Sombrero de Paja en One Piece?', options: ['Zoro', 'Luffy', 'Sanji', 'Ace'], answer: 1, category: 'Anime' },
  { q: '¿Qué busca Goku en Dragon Ball?', options: ['Las esferas del dragón', 'La espada sagrada', 'El One Piece', 'La piedra filosofal'], answer: 0, category: 'Anime' },
  { q: '¿Quién dirigió "Titanic"?', options: ['Spielberg', 'Tarantino', 'James Cameron', 'Nolan'], answer: 2, category: 'Cine' },
  { q: '¿Qué película ganó el Oscar a mejor película en 2020 ("Parásitos")?', options: ['1917', 'Joker', 'Parásitos', 'Érase una vez en Hollywood'], answer: 2, category: 'Cine' },
  { q: '¿Cuántos lados tiene un hexágono?', options: ['5', '6', '7', '8'], answer: 1, category: 'Matemáticas' },
  { q: '¿Cuánto es 12 x 8?', options: ['86', '96', '104', '88'], answer: 1, category: 'Matemáticas' },
  { q: '¿Cuánto es el 15% de 200?', options: ['20', '25', '30', '35'], answer: 2, category: 'Matemáticas' },
  { q: '¿Qué animal es el más grande del mundo?', options: ['Elefante africano', 'Ballena azul', 'Jirafa', 'Oso polar'], answer: 1, category: 'Animales' },
  { q: '¿Cuántas patas tiene una araña?', options: ['6', '8', '10', '4'], answer: 1, category: 'Animales' },
  { q: '¿Qué ave no vuela pero nada muy bien?', options: ['Águila', 'Pingüino', 'Búho', 'Colibrí'], answer: 1, category: 'Animales' },
  { q: '¿Cuál es el idioma más hablado del mundo?', options: ['Inglés', 'Español', 'Hindi', 'Chino mandarín'], answer: 3, category: 'Cultura' },
  { q: '¿Cuántos colores tiene el arcoíris?', options: ['5', '6', '7', '8'], answer: 2, category: 'Cultura' },
  { q: '¿Qué significa "tá ligado" en Brasil?', options: ['Tiene hambre', 'Entendió / captó', 'Está lejos', 'No tiene plata'], answer: 1, category: 'Brasil' },
  { q: '¿Cuál es el desierto más grande del mundo?', options: ['Gobi', 'Sahara', 'Atacama', 'Kalahari'], answer: 1, category: 'Geografía' },
  { q: '¿Qué metal es líquido a temperatura ambiente?', options: ['Hierro', 'Mercurio', 'Plomo', 'Cobre'], answer: 1, category: 'Ciencia' },
  { q: '¿En qué continente está Egipto?', options: ['Asia', 'Europa', 'África', 'Oceanía'], answer: 2, category: 'Geografía' },
  { q: '¿Quién escribió "Don Quijote"?', options: ['Quevedo', 'Lope de Vega', 'Cervantes', 'Góngora'], answer: 2, category: 'Cultura' },
  { q: '¿Cuánto es 1000 - 647?', options: ['353', '343', '363', '453'], answer: 0, category: 'Matemáticas' },
  { q: '¿Qué deporte practica Simone Biles?', options: ['Natación', 'Gimnasia', 'Atletismo', 'Esgrima'], answer: 1, category: 'Deportes' },
];

export function randomTrivia(exclude: number[] = [], rng: () => number = Math.random): { question: TriviaQuestion; index: number } {
  const available = TRIVIA_QUESTIONS.map((_, i) => i).filter((i) => !exclude.includes(i));
  const pool = available.length > 0 ? available : TRIVIA_QUESTIONS.map((_, i) => i);
  const index = pool[Math.floor(rng() * pool.length)];
  return { question: TRIVIA_QUESTIONS[index], index };
}

/** A resposta (número 1-4 ou texto) tá certa? Devolve 'correct' | 'wrong' | 'invalid'. */
export function checkTriviaAnswer(q: TriviaQuestion, raw: string): 'correct' | 'wrong' | 'invalid' {
  const t = raw.trim();
  if (!t) return 'invalid';
  // Dígitos 1–4 são sempre o número da opção.
  const n = Number.parseInt(t, 10);
  if (/^\d+$/.test(t) && n >= 1 && n <= 4) return n - 1 === q.answer ? 'correct' : 'wrong';
  // Depois, vale o texto da opção — inclusive anos e números ("1969", "8", "300 000 km/s").
  const norm = normalizeAnswer(t);
  if (!norm) return 'invalid';
  const correct = normalizeAnswer(q.options[q.answer]);
  if (norm === correct) return 'correct';
  // Também vale se escreveu o texto de uma opção errada (é resposta, mas errada).
  if (q.options.some((o) => normalizeAnswer(o) === norm)) return 'wrong';
  return 'invalid';
}

/* ---------------- pedra, papel ou tesoura (jogada) ---------------- */

export type PptMove = 'piedra' | 'papel' | 'tijera';

/** Aceita as variantes em português que o FMA usa: pedra, tesoura. */
export function normalizePptMove(raw: string): PptMove | null {
  const t = normalizeAnswer(raw);
  if (t === 'piedra' || t === 'pedra') return 'piedra';
  if (t === 'papel') return 'papel';
  if (t === 'tijera' || t === 'tijeras' || t === 'tesoura' || t === 'tesora') return 'tijera';
  return null;
}

/* ---------------- 3 en raya ---------------- */

export type TttCell = 'X' | 'O' | null;
export type TttBoard = TttCell[]; // 9 casillas, 0-8

export const TTT_WIN_LINES: [number, number, number][] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function tttWinner(board: TttBoard): 'X' | 'O' | 'draw' | null {
  for (const [a, b, c] of TTT_WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return board.every((c) => c !== null) ? 'draw' : null;
}

export function tttPlay(board: TttBoard, pos: number, mark: 'X' | 'O'): TttBoard | null {
  if (pos < 0 || pos > 8 || board[pos] !== null) return null;
  const next = [...board] as TttBoard;
  next[pos] = mark;
  return next;
}

/** Tabuleiro compacto com emoji: ❌/⭕ e o número da casa livre. */
export function tttText(board: TttBoard): string {
  const nums = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
  const cell = (i: number): string => (board[i] === 'X' ? '❌' : board[i] === 'O' ? '⭕' : nums[i]);
  return `${cell(0)} ${cell(1)} ${cell(2)}\n${cell(3)} ${cell(4)} ${cell(5)}\n${cell(6)} ${cell(7)} ${cell(8)}`;
}

/* ---------------- conecta 4 ---------------- */

export type C4Cell = 'R' | 'Y' | null;
export const C4_ROWS = 6;
export const C4_COLS = 7;

export function newC4Board(): C4Cell[][] {
  return Array.from({ length: C4_ROWS }, () => Array<C4Cell>(C4_COLS).fill(null));
}

/** Solta uma ficha na coluna (0-6). Devolve a linha ou -1 se tiver cheia. */
export function c4Drop(board: C4Cell[][], col: number, mark: 'R' | 'Y'): number {
  if (col < 0 || col >= C4_COLS) return -1;
  for (let r = C4_ROWS - 1; r >= 0; r--) {
    if (board[r][col] === null) {
      board[r][col] = mark;
      return r;
    }
  }
  return -1;
}

export function c4Winner(board: C4Cell[][]): 'R' | 'Y' | 'draw' | null {
  const dirs: [number, number][] = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < C4_ROWS; r++) {
    for (let c = 0; c < C4_COLS; c++) {
      const m = board[r][c];
      if (!m) continue;
      for (const [dr, dc] of dirs) {
        let ok = true;
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= C4_ROWS || nc < 0 || nc >= C4_COLS || board[nr][nc] !== m) { ok = false; break; }
        }
        if (ok) return m;
      }
    }
  }
  return board.every((row) => row.every((c) => c !== null)) ? 'draw' : null;
}

export function c4Text(board: C4Cell[][]): string {
  const lines = board.map((row) => row.map((c) => (c === 'R' ? '🔴' : c === 'Y' ? '🟡' : '⚪')).join(' '));
  return `${lines.join('\n')}\n1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣`;
}

/* ---------------- damas ---------------- */

export type DamasPiece = 'b' | 'B' | 'r' | 'R' | null; // b/r = peón, B/R = dama (rey). b = blancas (abajo), r = rojas (arriba)
export type DamasBoard = DamasPiece[][]; // 8x8

export function newDamasBoard(): DamasBoard {
  const board: DamasBoard = Array.from({ length: 8 }, () => Array<DamasPiece>(8).fill(null));
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) board[r][c] = 'r';
    }
  }
  for (let r = 5; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) board[r][c] = 'b';
    }
  }
  return board;
}

export function parseDamasCoord(s: string): { r: number; c: number } | null {
  const m = /^([a-h])([1-8])$/i.exec(s.trim());
  if (!m) return null;
  return { r: 8 - Number(m[2]), c: m[1].toLowerCase().charCodeAt(0) - 97 };
}

export function damasCoordName(r: number, c: number): string {
  return `${String.fromCharCode(97 + c)}${8 - r}`;
}

function damasOwner(p: DamasPiece): 'b' | 'r' | null {
  if (!p) return null;
  return p.toLowerCase() === 'b' ? 'b' : 'r';
}

function damasIsKing(p: DamasPiece): boolean {
  return p === 'B' || p === 'R';
}

/**
 * Valida e aplica um movimento de damas (passo simples ou captura por salto).
 * Devolve { board, captured } ou um erro em português.
 * Regras simplificadas: peão avança 1 na diagonal pra frente, captura
 * pulando uma ficha inimiga pra casa vazia; ao chegar no fundo vira dama.
 */
export function damasMove(
  board: DamasBoard,
  from: { r: number; c: number },
  to: { r: number; c: number },
  turn: 'b' | 'r',
): { board: DamasBoard; captured: boolean } | { error: string } {
  const piece = board[from.r]?.[from.c];
  if (!piece) return { error: 'Ahí no hay ninguna pieza.' };
  if (damasOwner(piece) !== turn) return { error: 'Esa pieza no es tuya.' };
  if (board[to.r]?.[to.c] !== null && board[to.r] !== undefined) return { error: 'Esa casilla está ocupada.' };
  const dr = to.r - from.r;
  const dc = to.c - from.c;
  if (Math.abs(dc) !== Math.abs(dr) || dr === 0) return { error: 'En damas solo se mueve en diagonal.' };
  const king = damasIsKing(piece);
  const forward = turn === 'b' ? -1 : 1;
  const next = board.map((row) => [...row]) as DamasBoard;
  if (Math.abs(dr) === 1) {
    if (!king && dr !== forward) return { error: 'El peón solo avanza hacia adelante. Llega al fondo para ser dama.' };
    next[to.r][to.c] = piece;
    next[from.r][from.c] = null;
  } else if (Math.abs(dr) === 2) {
    const midR = from.r + dr / 2;
    const midC = from.c + dc / 2;
    const mid = board[midR][midC];
    if (!mid || damasOwner(mid) === turn) return { error: 'Para saltar así tiene que haber una pieza enemiga en medio.' };
    if (!king && dr !== 2 * forward) return { error: 'El peón solo captura hacia adelante.' };
    next[midR][midC] = null;
    next[to.r][to.c] = piece;
    next[from.r][from.c] = null;
  } else {
    return { error: 'Movimiento muy largo. Un paso o un salto.' };
  }
  // Coroação.
  if (!king && ((turn === 'b' && to.r === 0) || (turn === 'r' && to.r === 7))) {
    next[to.r][to.c] = turn === 'b' ? 'B' : 'R';
  }
  return { board: next, captured: Math.abs(dr) === 2 };
}

export function damasCount(board: DamasBoard, owner: 'b' | 'r'): number {
  let n = 0;
  for (const row of board) for (const p of row) if (p && damasOwner(p) === owner) n++;
  return n;
}

export function damasHasMove(board: DamasBoard, turn: 'b' | 'r'): boolean {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || damasOwner(p) !== turn) continue;
      const king = damasIsKing(p);
      const dirs = king ? [-1, 1] : [turn === 'b' ? -1 : 1];
      for (const dr of dirs) {
        for (const dc of [-1, 1]) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          if (board[nr][nc] === null) return true;
          const mid = board[nr][nc];
          const jr = r + 2 * dr;
          const jc = c + 2 * dc;
          if (mid && damasOwner(mid) !== turn && jr >= 0 && jr <= 7 && jc >= 0 && jc <= 7 && board[jr][jc] === null) return true;
        }
      }
    }
  }
  return false;
}

export function damasText(board: DamasBoard): string {
  const glyph: Record<string, string> = { b: '⚪', B: '👑', r: '⚫', R: '🖤' };
  const lines = board.map((row, r) => `${8 - r} ${row.map((p, c) => (p ? glyph[p] : (r + c) % 2 === 1 ? '·' : ' ')).join(' ')}`);
  return `${lines.join('\n')}\n  a b c d e f g h`;
}

/* ---------------- batalla naval ---------------- */

export const NAVAL_SIZE = 10;
export const NAVAL_SHIPS = [5, 4, 3, 3, 2];

export function newNavalBoard(rng: () => number = Math.random): boolean[][] {
  const board = Array.from({ length: NAVAL_SIZE }, () => Array<boolean>(NAVAL_SIZE).fill(false));
  for (const len of NAVAL_SHIPS) {
    let placed = false;
    let tries = 0;
    while (!placed && tries++ < 500) {
      const horizontal = rng() < 0.5;
      const r = Math.floor(rng() * (horizontal ? NAVAL_SIZE : NAVAL_SIZE - len + 1));
      const c = Math.floor(rng() * (horizontal ? NAVAL_SIZE - len + 1 : NAVAL_SIZE));
      let ok = true;
      for (let k = 0; k < len; k++) {
        const rr = horizontal ? r : r + k;
        const cc = horizontal ? c + k : c;
        if (board[rr][cc]) { ok = false; break; }
        // Sin tocarse ni en diagonal con otro barco.
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const ar = rr + dr;
            const ac = cc + dc;
            if (ar >= 0 && ar < NAVAL_SIZE && ac >= 0 && ac < NAVAL_SIZE && board[ar][ac]) { ok = false; }
          }
        }
        if (!ok) break;
      }
      if (!ok) continue;
      for (let k = 0; k < len; k++) {
        board[horizontal ? r : r + k][horizontal ? c + k : c] = true;
      }
      placed = true;
    }
  }
  return board;
}

export function navalShipCells(board: boolean[][]): number {
  return board.flat().filter(Boolean).length;
}

export function parseNavalCoord(s: string): { r: number; c: number } | null {
  const m = /^([a-j])(10|[1-9])$/i.exec(s.trim());
  if (!m) return null;
  return { r: Number(m[2]) - 1, c: m[1].toLowerCase().charCodeAt(0) - 97 };
}

/* ---------------- uno ---------------- */

export type UnoColor = 'rojo' | 'verde' | 'azul' | 'amarillo' | 'negro';
export type UnoKind = 'numero' | 'salto' | 'reversa' | '+2' | 'comodin' | '+4';
export interface UnoCard {
  color: UnoColor;
  kind: UnoKind;
  value?: number;
}

export function newUnoDeck(rng: () => number = Math.random): UnoCard[] {
  const deck: UnoCard[] = [];
  const colors: UnoColor[] = ['rojo', 'verde', 'azul', 'amarillo'];
  for (const color of colors) {
    deck.push({ color, kind: 'numero', value: 0 });
    for (let v = 1; v <= 9; v++) {
      deck.push({ color, kind: 'numero', value: v });
      deck.push({ color, kind: 'numero', value: v });
    }
    for (const kind of ['salto', 'reversa', '+2'] as const) {
      deck.push({ color, kind });
      deck.push({ color, kind });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ color: 'negro', kind: 'comodin' });
    deck.push({ color: 'negro', kind: '+4' });
  }
  return shuffle(deck, rng);
}

export function unoCardLabel(card: UnoCard): string {
  if (card.kind === 'numero') return `${card.color} ${card.value}`;
  if (card.kind === 'comodin') return 'comodín';
  if (card.kind === '+4') return 'comodín +4';
  return `${card.color} ${card.kind}`;
}

export function unoCardEmoji(card: UnoCard): string {
  const dot: Record<UnoColor, string> = { rojo: '🔴', verde: '🟢', azul: '🔵', amarillo: '🟡', negro: '⚫' };
  return dot[card.color];
}

/** Carta curta pra mão compacta: 🔴5, 🔵+2, 🟢⊘, 🔴↺, 🌈, 🌈+4. */
export function unoCardShort(card: UnoCard): string {
  if (card.kind === 'numero') return `${unoCardEmoji(card)}${card.value}`;
  if (card.kind === 'comodin') return '🌈';
  if (card.kind === '+4') return '🌈+4';
  if (card.kind === '+2') return `${unoCardEmoji(card)}+2`;
  if (card.kind === 'salto') return `${unoCardEmoji(card)}⊘`;
  return `${unoCardEmoji(card)}↺`;
}

/** Mão numa só linha: 1.🔴5  2.🔵+2  3.🟢9 ... */
export function unoHandCompact(hand: UnoCard[]): string {
  return hand.map((c, i) => `${i + 1}.${unoCardShort(c)}`).join('  ');
}

/** Dá pra jogar essa carta sobre a do monte? */
export function unoPlayable(card: UnoCard, top: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === 'negro') return true;
  if (card.color === activeColor) return true;
  if (card.kind === 'numero' && top.kind === 'numero' && card.value === top.value) return true;
  if (card.kind !== 'numero' && card.kind === top.kind) return true;
  return false;
}

/** Busca uma carta na mão por texto ("rojo 5", "verde salto", "verde +2", "comodin rojo", "comodin +4"). */
export function unoFindCard(hand: UnoCard[], raw: string, activeColor: UnoColor): { card: UnoCard; index: number; chosenColor?: UnoColor } | null {
  const rawLower = raw.toLowerCase();
  const t = normalizeAnswer(raw);
  const colorWords: UnoColor[] = ['rojo', 'verde', 'azul', 'amarillo'];
  let color: UnoColor | undefined;
  let rest = t;
  for (const cw of colorWords) {
    if (t.includes(cw)) {
      color = cw;
      rest = t.replace(cw, '').trim();
      break;
    }
  }
  const isWild = rest.startsWith('comodin') || rest.startsWith('comodn');
  // O '+' se perde ao normalizar: tem que olhar o texto original.
  const wantPlus2 = rawLower.includes('+2');
  const wantPlus4 = rawLower.includes('+4');
  if (isWild) {
    for (let i = 0; i < hand.length; i++) {
      const card = hand[i];
      if (wantPlus4 && card.kind === '+4') return { card, index: i, chosenColor: color ?? activeColor };
      if (!wantPlus4 && card.kind === 'comodin') return { card, index: i, chosenColor: color ?? activeColor };
    }
    return null;
  }
  if (wantPlus2) {
    for (let i = 0; i < hand.length; i++) {
      const card = hand[i];
      if (card.kind === '+2' && (!color || card.color === color)) return { card, index: i };
    }
    return null;
  }
  const numMatch = /^(\d)$/.exec(rest);
  const wantNum = numMatch ? Number(numMatch[1]) : null;
  const wantKind: UnoKind | null = rest.includes('salto') ? 'salto' : rest.includes('reversa') ? 'reversa' : null;
  for (let i = 0; i < hand.length; i++) {
    const card = hand[i];
    if (color && card.color !== color) continue;
    if (wantNum !== null && card.kind === 'numero' && card.value === wantNum) return { card, index: i };
    if (wantKind && card.kind === wantKind) return { card, index: i };
  }
  return null;
}

/* ---------------- mayor o menor / adivina ---------------- */

export function drawCard(rng: () => number = Math.random): number {
  return 1 + Math.floor(rng() * 13); // 1 = As, 11 = J, 12 = Q, 13 = K
}

export function cardName(v: number): string {
  return v === 1 ? 'As' : v === 11 ? 'J' : v === 12 ? 'Q' : v === 13 ? 'K' : String(v);
}

export function higherLowerResult(current: number, next: number, guess: 'mayor' | 'menor'): 'win' | 'lose' | 'tie' {
  if (next === current) return 'tie';
  const isHigher = next > current;
  return (guess === 'mayor') === isHigher ? 'win' : 'lose';
}

export function adivinaHint(secret: number, guess: number): 'mayor' | 'menor' | 'acierto' {
  if (guess === secret) return 'acierto';
  return guess < secret ? 'mayor' : 'menor';
}

/* ---------------- anagrama / completa / mates ---------------- */

export const WORD_BANK = [
  'tacos', 'brasil', 'fiesta', 'guitarra', 'playa', 'montana', 'caballo', 'sombrero', 'cerveza', 'tambor',
  'trompeta', 'corazon', 'estrella', 'noche', 'amigo', 'familia', 'dinero', 'trabajo', 'escuela', 'camino',
  'pelota', 'futbol', 'musica', 'samba', 'baile', 'cocina', 'mercado', 'iglesia', 'puente', 'ventana',
  'zapato', 'camisa', 'sombra', 'avion', 'barco', 'tren', 'ciudad', 'pueblo', 'campo', 'jardin',
];

export function scrambleWord(word: string, rng: () => number = Math.random): string {
  let out = word;
  let tries = 0;
  while ((out === word || out.length < 2) && tries++ < 20) {
    out = shuffle(word.split(''), rng).join('');
  }
  return out;
}

export function maskWord(word: string, rng: () => number = Math.random): string {
  const letters = word.split('');
  const hideCount = Math.max(1, Math.floor(word.length / 3));
  const idxs = shuffle(letters.map((_, i) => i), rng).slice(0, hideCount);
  return letters.map((ch, i) => (idxs.includes(i) ? '_' : ch)).join(' ');
}

export interface MathQuestion {
  text: string;
  answer: number;
}

export function randomMathQuestion(rng: () => number = Math.random): MathQuestion {
  const kind = Math.floor(rng() * 4);
  if (kind === 0) {
    const a = 12 + Math.floor(rng() * 88);
    const b = 12 + Math.floor(rng() * 88);
    return { text: `${a} + ${b}`, answer: a + b };
  }
  if (kind === 1) {
    const a = 30 + Math.floor(rng() * 70);
    const b = 5 + Math.floor(rng() * (a - 4));
    return { text: `${a} - ${b}`, answer: a - b };
  }
  if (kind === 2) {
    const a = 3 + Math.floor(rng() * 10);
    const b = 3 + Math.floor(rng() * 10);
    return { text: `${a} × ${b}`, answer: a * b };
  }
  const b = 2 + Math.floor(rng() * 9);
  const answer = 3 + Math.floor(rng() * 12);
  return { text: `${b * answer} ÷ ${b}`, answer };
}

/* ---------------- impostor ---------------- */

export const IMPOSTOR_PAIRS: [string, string][] = [
  ['taco', 'burrito'],
  ['playa', 'piscina'],
  ['gato', 'perro'],
  ['futbol', 'baloncesto'],
  ['cerveza', 'vodka'],
  ['cine', 'teatro'],
  ['avion', 'tren'],
  ['pizza', 'hamburguesa'],
  ['guitarra', 'bateria'],
  ['montana', 'volcan'],
  ['escuela', 'oficina'],
  ['cafe', 'chocolate'],
  ['lluvia', 'nieve'],
  ['celular', 'computadora'],
  ['sombrero', 'gorra'],
];

export function impostorWords(rng: () => number = Math.random): { crew: string; impostor: string } {
  const [a, b] = IMPOSTOR_PAIRS[Math.floor(rng() * IMPOSTOR_PAIRS.length)];
  return rng() < 0.5 ? { crew: a, impostor: b } : { crew: b, impostor: a };
}

/* ---------------- mafia ---------------- */

/** Distribui papéis: 1 doutor, 1 detetive, mafiosos = max(1, floor(n/4)), resto aldeões. */
export function mafiaRoles(n: number, rng: () => number = Math.random): ('mafia' | 'doctor' | 'detective' | 'aldeano')[] {
  const mafias = Math.max(1, Math.floor(n / 4));
  const roles: ('mafia' | 'doctor' | 'detective' | 'aldeano')[] = [];
  for (let i = 0; i < mafias; i++) roles.push('mafia');
  roles.push('doctor', 'detective');
  while (roles.length < n) roles.push('aldeano');
  return shuffle(roles, rng);
}

/* ---------------- distinto ---------------- */

export interface DistintoCell {
  row: number;
  col: number;
  label: string;
}

/** Gera a casa diferente numa grade 5x5 (rótulos A1..E5). */
export function distintoTarget(rng: () => number = Math.random): DistintoCell {
  const row = Math.floor(rng() * 5);
  const col = Math.floor(rng() * 5);
  return { row, col, label: `${String.fromCharCode(65 + col)}${row + 1}` };
}

export function parseDistintoCoord(s: string): { row: number; col: number } | null {
  const m = /^([a-e])([1-5])$/i.exec(s.trim());
  if (!m) return null;
  return { row: Number(m[2]) - 1, col: m[1].toLowerCase().charCodeAt(0) - 97 };
}

/* ---------------- duelo ---------------- */

export function dueloDamage(rng: () => number = Math.random): number {
  return 8 + Math.floor(rng() * 15); // 8-22
}

export function dueloHeal(rng: () => number = Math.random): number {
  return 8 + Math.floor(rng() * 11); // 8-18
}
