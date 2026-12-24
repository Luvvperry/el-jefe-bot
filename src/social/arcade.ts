/**
 * Arcade 3D (Bazar Neón) — reglas de premio.
 *
 * El FMA abre el "Bazar Neón" en el navegador y cada partida da un código
 * para cobrar con /premio. CHAKA BOT hace lo mismo: los 9 juegos web (canvas
 * 2D, jugables con teclado o toque) terminan llamando al panel, que genera
 * el código con los créditos ganados según el puntaje. El bot solo paga
 * códigos que existen en SQLite y que no se hayan cobrado antes.
 */

export type ArcadeGameId = 'carrera' | 'aterriza' | 'prisma' | 'ritmo' | 'rebote' | 'memoria' | 'culebrita' | 'quiz' | 'atrapa';

export interface ArcadeGame {
  id: ArcadeGameId;
  name: string;
  title: string;
  description: string;
  /** Créditos por punto de score. */
  perPoint: number;
  /** Mínimo por terminar una partida con puntaje > 0. */
  minCredits: number;
  /** Tope de créditos por partida. */
  maxCredits: number;
  /** Puntaje máximo plausible (anti-trampa: más que esto no se acepta). */
  maxScore: number;
}

export const ARCADE_GAMES: ArcadeGame[] = [
  {
    id: 'carrera',
    name: 'Turbina GT',
    title: 'Turbina GT — carrera',
    description: 'Esquiva el tráfico con ← → o deslizando el dedo. 30 segundos: cada metro suma.',
    perPoint: 1,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 300,
  },
  {
    id: 'aterriza',
    name: 'Gravimuela',
    title: 'Gravimuela — aterriza la nave',
    description: 'Mantén pulsado para encender el propulsor y aterriza suave en la plataforma. Cuanto más suave y con más combustible, más puntos.',
    perPoint: 2,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 150,
  },
  {
    id: 'prisma',
    name: 'Prisma Lab',
    title: 'Prisma Lab — puzzle',
    description: 'Toca cada casilla para cambiar su color hasta copiar el patrón. Cuantos menos toques, más puntos.',
    perPoint: 2,
    minCredits: 10,
    maxCredits: 250,
    maxScore: 125,
  },
  {
    id: 'ritmo',
    name: 'Órbita Beat',
    title: 'Órbita Beat — ritmo',
    description: 'Toca la pantalla o pulsa ESPACIO cuando el círculo pase por el aro. Precisión = puntos.',
    perPoint: 1,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 300,
  },
  {
    id: 'rebote',
    name: 'Rebote Zero',
    title: 'Rebote Zero — rompe cristales',
    description: 'Mueve la paleta con ← → o el dedo y rompe todos los cristales con la bola. Cada cristal suma.',
    perPoint: 3,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 100,
  },
  {
    id: 'memoria',
    name: 'Memoria Chaka',
    title: 'Memoria Chaka — encuentra los pares',
    description: 'Voltea las cartas y encuentra los 6 pares. Cada par vale 10 puntos.',
    perPoint: 5,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 60,
  },
  {
    id: 'culebrita',
    name: 'Culebrita',
    title: 'Culebrita — come tacos, no te muerdas',
    description: 'Mueve la culebrita con las flechas, el dedo o el pad. Cada taco vale 10 puntos.',
    perPoint: 1,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 300,
  },
  {
    id: 'quiz',
    name: 'Quiz Chaka',
    title: 'Quiz Chaka — ¿cuánto sabes del bot?',
    description: '10 preguntas sobre el CHAKA BOT y la ciudad. Cada acierto vale 10 puntos.',
    perPoint: 3,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 100,
  },
  {
    id: 'atrapa',
    name: 'Atrapa Tacos',
    title: 'Atrapa Tacos — lluvia de tacos',
    description: 'Mueve la cesta con ← → o el dedo y atrapa tacos por 45 segundos. Cada taco vale 10 puntos; esquiva las bombas.',
    perPoint: 1,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 400,
  },
];

export function arcadeGame(id: string): ArcadeGame | null {
  return ARCADE_GAMES.find((g) => g.id === id) ?? null;
}

/**
 * Créditos que vale un puntaje. Devuelve null si el puntaje es imposible
 * (trampa o bug del cliente): en ese caso no se genera código.
 */
export function creditsForScore(game: ArcadeGame, score: number): number | null {
  if (!Number.isFinite(score) || score <= 0 || score > game.maxScore) return null;
  const raw = Math.floor(score * game.perPoint);
  return Math.min(game.maxCredits, Math.max(game.minCredits, raw));
}
