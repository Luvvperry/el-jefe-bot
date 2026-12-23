/**
 * Calculadora segura: parser propio (descenso recursivo), SIN eval().
 * Soporta + - * / % ^ ( ) y decimales. Lanza Error si la expresión no es válida.
 */

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      let dots = 0;
      while (i < input.length && /[0-9.]/.test(input[i])) {
        if (input[i] === '.') dots += 1;
        num += input[i];
        i += 1;
      }
      if (dots > 1 || num === '.' || num === '') throw new Error('Número inválido');
      tokens.push({ kind: 'num', value: Number(num) });
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }
    throw new Error(`Carácter no permitido: ${ch}`);
  }
  return tokens;
}

/** Parser por descenso recursivo. */
export function calculate(input: string): number {
  const expr = input.trim();
  if (!expr) throw new Error('Expresión vacía');
  if (!/^[0-9+\-*/%^().\s]+$/.test(expr)) throw new Error('Solo números y + - * / % ^ ( )');
  const tokens = tokenize(expr);
  let pos = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }
  function consume(): Token | undefined {
    return tokens[pos++];
  }

  // expr := term (('+'|'-') term)*
  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value === '+' || peek()?.kind === 'op' && (peek() as { value: string }).value === '-') {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  // term := factor (('*'|'/'|'%') factor)*
  function parseTerm(): number {
    let left = parseFactor();
    while (peek()?.kind === 'op' && ['*', '/', '%'].includes((peek() as { value: string }).value)) {
      const op = (consume() as { value: string }).value;
      const right = parseFactor();
      if (op === '*') left = left * right;
      else if (op === '/') {
        if (right === 0) throw new Error('No se puede dividir entre cero, wey');
        left = left / right;
      } else {
        if (right === 0) throw new Error('No se puede dividir entre cero, wey');
        left = left % right;
      }
    }
    return left;
  }

  // factor := unary ('^' factor)?   (potencia, asociativa a la derecha)
  function parseFactor(): number {
    const base = parseUnary();
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parseFactor();
      const result = base ** exp;
      if (!Number.isFinite(result)) throw new Error('Ese resultado se sale de control');
      return result;
    }
    return base;
  }

  // unary := '-' unary | primary
  function parseUnary(): number {
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const t = peek();
    if (!t) throw new Error('Expresión incompleta');
    if (t.kind === 'num') {
      consume();
      return t.value;
    }
    if (t.kind === 'lparen') {
      consume();
      const value = parseExpr();
      const next = consume();
      if (!next || next.kind !== 'rparen') throw new Error('Falta cerrar un paréntesis');
      return value;
    }
    throw new Error('No entiendo esa expresión');
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error('Sobran cosas en la expresión');
  if (!Number.isFinite(result)) throw new Error('Ese resultado se sale de control');
  return result;
}

/** Formatea un resultado: redondea a 6 decimales y quita ceros sobrantes. */
export function formatResult(n: number): string {
  const rounded = Math.round(n * 1_000_000) / 1_000_000;
  return String(rounded);
}
