#!/usr/bin/env node
/** Insere os personagens de scripts/new-characters.json no RAW de
 *  src/data/characters.ts (antes do `];` final), agrupados por série, com
 *  aspas simples escapadas. Uso: node scripts/merge-characters.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TS = path.join(ROOT, '..', 'src', 'data', 'characters.ts');
const NEW = JSON.parse(fs.readFileSync(path.join(ROOT, 'new-characters.json'), 'utf8'));

const src = fs.readFileSync(TS, 'utf8');
const re = /\['([^']+)', '([^']+)', '([^']+)', (\d+)\]/g;
const existing = new Set();
let m;
while ((m = re.exec(src)) !== null) existing.add(m[1]);
const fresh = NEW.filter(([n]) => !existing.has(n));
console.log('existentes:', existing.size, '| novos a inserir:', fresh.length);
if (fresh.length === 0) process.exit(0);

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
let block = '';
let lastSeries = null;
for (const [name, series, rarity, value] of fresh) {
  if (series !== lastSeries) {
    block += `  // ---- ${series} (novo) ----\n`;
    lastSeries = series;
  }
  block += `  ['${esc(name)}', '${esc(series)}', '${rarity}', ${value}],\n`;
}

const anchor = "  ['Sung Jinwoo', 'Solo Leveling', 'mitica', 12000],\n];";
if (!src.includes(anchor)) throw new Error('âncora de fim do RAW não encontrada');
let out = src.replace(anchor, `  ['Sung Jinwoo', 'Solo Leveling', 'mitica', 12000],\n${block}];`);
const total = existing.size + fresh.length;
out = out.replace(
  '/** [nombre, serie, rareza, valor base] — 200 personajes. */',
  `/** [nombre, serie, rareza, valor base] — ${total} personajes. */`,
);
fs.writeFileSync(TS, out);
console.log('total final no catálogo:', total);
