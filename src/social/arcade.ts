/**
 * Arcade 3D (Bazar Neón) — reglas de premio.
 *
 * El FMA abre el "Bazar Neón" en el navegador y cada partida da un código
 * para cobrar con /premio. EL JEFE hace lo mismo: los 5 juegos web (canvas
 * 2D, jugables con teclado o toque) terminan llamando al panel, que genera
 * el código con los créditos ganados según el puntaje. El bot solo paga
 * códigos que existen en SQLite y que no se hayan cobrado antes.
 */

export type ArcadeGameId = 'carrera' | 'aterriza' | 'prisma' | 'ritmo' | 'rebote';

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
    description: 'Mantén pulsado para encender el propulsor y aterriza suave en la plataforma. Mientras más suave y con más combustible, más puntos.',
    perPoint: 2,
    minCredits: 10,
    maxCredits: 300,
    maxScore: 150,
  },
  {
    id: 'prisma',
    name: 'Prisma Lab',
    title: 'Prisma Lab — puzzle',
    description: 'Toca cada casilla para cambiar su color hasta copiar el patrón. Mientras menos toques, más puntos.',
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
