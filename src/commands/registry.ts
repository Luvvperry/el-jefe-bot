import type { CommandDef } from '../types';

const registry = new Map<string, CommandDef>();

export function registerCommand(def: CommandDef): void {
  registry.set(def.name.toLowerCase(), def);
  for (const alias of def.aliases ?? []) {
    registry.set(alias.toLowerCase(), def);
  }
}

export function registerCommands(defs: CommandDef[]): void {
  for (const d of defs) registerCommand(d);
}

export function getCommand(name: string): CommandDef | undefined {
  return registry.get(name.toLowerCase());
}

/** Todos los comandos únicos (sin duplicar alias), ordenados por categoría y nombre. */
export function listCommands(): CommandDef[] {
  const seen = new Set<string>();
  const out: CommandDef[] = [];
  for (const def of registry.values()) {
    if (seen.has(def.name)) continue;
    seen.add(def.name);
    out.push(def);
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

export function commandCount(): number {
  return listCommands().length;
}

export interface ParsedCommand {
  name: string;
  args: string[];
  text: string;
}

/** Extrae el comando de un texto. Devuelve null si no empieza con el prefijo. */
export function parseCommand(rawText: string, prefix = '/'): ParsedCommand | null {
  const text = rawText.trim();
  if (!text.startsWith(prefix)) return null;
  const without = text.slice(prefix.length).trim();
  if (!without) return null;
  const parts = without.split(/\s+/);
  const name = parts[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!name) return null;
  const args = parts.slice(1);
  return { name, args, text: args.join(' ') };
}
