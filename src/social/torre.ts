/**
 * La Torre — lógica pura (sin WhatsApp ni SQLite).
 *
 * El FMA tiene la torre en 3D en el navegador, 100 pisos, con equipo, maná
 * desde el piso 2 y jefes: Leviatán (3), Coloso (4), Cérvido (5), Gavial (6).
 * EL JEFE la entrega jugable en canvas 2D en el panel, con los mismos pisos,
 * jefes, maná y recompensas (ver README: no es 3D, no se finge que lo sea).
 */
import type { TorreProgress } from '../database/lote4';

export const TORRE_MAX_PISO = 100;

/** Jefes con nombre. Del piso 7 en adelante, un Guardián cada 10 pisos. */
export function bossOfFloor(floor: number): string | null {
  const named: Record<number, string> = {
    3: 'Leviatán',
    4: 'Coloso',
    5: 'Cérvido',
    6: 'Gavial',
  };
  if (named[floor]) return named[floor];
  if (floor > 6 && floor % 10 === 0) return 'Guardián de la Torre';
  return null;
}

export function isBossFloor(floor: number): boolean {
  return bossOfFloor(floor) !== null;
}

/** Poder del jugador: base + equipo + maná acumulado. */
export function playerPower(p: TorreProgress): number {
  return 10 + p.equipo * 5 + Math.floor(p.mana / 2);
}

/** Poder del enemigo del piso: crece con el piso, más si es jefe. */
export function enemyPower(floor: number): number {
  return floor * 3 + (isBossFloor(floor) ? 12 : 0);
}

export interface FloorResult {
  win: boolean;
  floor: number;
  boss: string | null;
  credits: number;
  esencia: number;
  mana: number;
  brasas: number;
  playerPower: number;
  enemyPower: number;
  roll: number;
}

/**
 * Resuelve un intento de piso. `roll` es 0..14 (inyectable para tests).
 * Ganar: sube un piso, da créditos, esencia y (desde el piso 2) maná.
 * Perder: te quedas en el piso y ganas 1 brasa de consolación.
 */
export function resolveFloor(p: TorreProgress, floor: number, roll: number): FloorResult {
  const pp = playerPower(p);
  const ep = enemyPower(floor);
  const win = pp + roll >= ep;
  const boss = bossOfFloor(floor);
  if (!win) {
    return { win: false, floor, boss, credits: 0, esencia: 0, mana: 0, brasas: 1, playerPower: pp, enemyPower: ep, roll };
  }
  return {
    win: true,
    floor,
    boss,
    credits: 20 + floor * 10,
    esencia: boss ? 5 : 1 + (floor % 3 === 0 ? 1 : 0),
    mana: floor >= 2 ? 2 : 0,
    brasas: 0,
    playerPower: pp,
    enemyPower: ep,
    roll,
  };
}

/** Aplica el resultado de un piso ganado a un progreso (no guarda en SQLite). */
export function applyFloorWin(p: TorreProgress, res: FloorResult): TorreProgress {
  const next: TorreProgress = {
    ...p,
    piso: Math.max(p.piso, res.floor),
    best_piso: Math.max(p.best_piso, res.floor),
    esencia: p.esencia + res.esencia,
    mana: p.mana + res.mana,
  };
  return next;
}

/** Aplica una derrota: solo suma la brasa de consolación. */
export function applyFloorLoss(p: TorreProgress, res: FloorResult): TorreProgress {
  return { ...p, brasas: p.brasas + res.brasas };
}

/** Costo de mejorar el equipo un nivel. */
export function mejorarCost(equipo: number): { esencia: number; brasas: number } {
  return { esencia: 3 + equipo * 2, brasas: 1 + Math.floor(equipo / 2) };
}

export function canMejorar(p: TorreProgress): boolean {
  const c = mejorarCost(p.equipo);
  return p.esencia >= c.esencia && p.brasas >= c.brasas;
}

/** Mejora el equipo (sin guardar). Devuelve null si no alcanza. */
export function applyMejorar(p: TorreProgress): TorreProgress | null {
  const c = mejorarCost(p.equipo);
  if (p.esencia < c.esencia || p.brasas < c.brasas) return null;
  return { ...p, equipo: p.equipo + 1, esencia: p.esencia - c.esencia, brasas: p.brasas - c.brasas };
}

/** Recompensa de repetir un piso ya superado (farmeo de brasas/esencia). */
export function repeatReward(floor: number, win: boolean): { brasas: number; esencia: number; credits: number } {
  if (!win) return { brasas: 1, esencia: 0, credits: 0 };
  return { brasas: 2, esencia: 1, credits: 5 + floor * 2 };
}
