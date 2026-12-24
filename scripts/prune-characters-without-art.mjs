#!/usr/bin/env node
/**
 * Quita del catálogo (src/data/characters.ts) y del JSON de imágenes a todo
 * personaje sin arte válida: sin entrada, entrada null, o URL reprobada en
 * scripts/character-images-validation.json. Uso:
 *   node scripts/prune-characters-without-art.mjs [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TS = path.join(ROOT, '..', 'src', 'data', 'characters.ts');
const JSON_PATH = path.join(ROOT, '..', 'src', 'data', 'character-images.json');
const VALIDATION = path.join(ROOT, 'character-images-validation.json');
const DRY = process.argv.includes('--dry-run');

const images = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8')).images;
let validation = null;
try { validation = JSON.parse(fs.readFileSync(VALIDATION, 'utf8')); } catch { /* sin reporte: solo JSON */ }

const bad = new Set();
for (const [name, hit] of Object.entries(images)) {
  if (!hit?.url) bad.add(name);
  else if (validation && validation.results?.[name] && !validation.results[name].ok) bad.add(name);
}

const src = fs.readFileSync(TS, 'utf8');
const entryRe = /^  \['((?:[^'\\]|\\.)+)', '((?:[^'\\]|\\.)+)', '([^']+)', (\d+)\],$/;
const unesc = (s) => s.replace(/\\'/g, "'");
const lines = src.split('\n');
const removed = [];
const kept = lines.filter((line) => {
  const m = entryRe.exec(line);
  if (!m) return true;
  const name = unesc(m[1]);
  if (bad.has(name) || !(name in images)) {
    removed.push(name);
    return false;
  }
  return true;
});
console.log(`Personajes sin arte válida a quitar: ${removed.length}`);
for (const n of removed) console.log('  -', n);
if (DRY) process.exit(0);

const total = kept.join('\n').match(/\['((?:[^'\\]|\\.)+)',/g)?.length ?? 0;
let out = kept.join('\n');
out = out.replace(
  /\/\*\* \[nombre, serie, rareza, valor base\] — \d+ personajes\. \*\//,
  `/** [nombre, serie, rareza, valor base] — ${total} personajes. */`,
);
fs.writeFileSync(TS, out);

const keptImages = Object.fromEntries(
  Object.entries(images).filter(([name]) => !removed.includes(name)),
);
const payload = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
payload.images = keptImages;
payload.meta.total = Object.keys(keptImages).length;
payload.meta.with_image = Object.values(keptImages).filter(Boolean).length;
payload.meta.pruned_at = new Date().toISOString();
fs.writeFileSync(JSON_PATH, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`Catálogo final: ${total} personajes, ${payload.meta.with_image} con arte.`);
