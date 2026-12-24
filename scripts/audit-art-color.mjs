#!/usr/bin/env node
/**
 * Auditoría de color del arte de las cartas (Chaka Bot).
 *
 * El /rw manda el arte crudo del personaje: si la imagen de Fandom es un
 * panel de manga en blanco y negro, la carta sale en blanco y negro. Este
 * script descarga cada arte, mide su saturación media y clasifica:
 *   B&W    sat < 0.08  (manga / gris)
 *   pálido sat < 0.18  (color apagado)
 *   color  sat >= 0.18
 *
 * Uso:
 *   node scripts/audit-art-color.mjs [--only-legendarias] [--out ruta.json]
 *   node scripts/audit-art-color.mjs --replace [--only-legendarias] [--limit N]
 *
 * Con --replace, cada arte B&W se intenta sustituir por otra imagen a color
 * de la misma página de Fandom (prop=images): se descarga cada candidata
 * (máx. 8 por personaje) y se queda la primera con sat >= 0.15. Actualiza
 * src/data/character-images.json in situ y deja un respaldo .bak.
 * Fandom devuelve 403 sin Referer: se manda UA de navegador + Referer de
 * la wiki de origen, igual que src/cards/render.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JSON_PATH = path.join(ROOT, 'src/data/character-images.json');
const CHARS_TS = path.join(ROOT, 'src/data/characters.ts');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const argVal = (flag) => {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export function refererFor(source) {
  const m = source?.match(/^fandom:([a-z0-9-]+)$/i);
  return m ? `https://${m[1]}.fandom.com/` : undefined;
}

/** Saturación media (0..1) de una imagen. <0.08 es blanco y negro. */
export async function meanSaturation(buf) {
  const { data, info } = await sharp(buf).resize(48, 48, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const mx = Math.max(data[i], data[i + 1], data[i + 2]);
    const mn = Math.min(data[i], data[i + 1], data[i + 2]);
    sum += mx ? (mx - mn) / mx : 0;
    n++;
  }
  return n ? sum / n : 0;
}

export function classify(sat) {
  if (sat === null || sat === undefined) return 'fallo';
  if (sat < 0.08) return 'byn';
  if (sat < 0.18) return 'palido';
  return 'color';
}

async function download(url, referer) {
  const headers = { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`no es imagen: ${type}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fandomApi(wiki, params) {
  const url = `https://${wiki}.fandom.com/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
  const { stdout } = await execFileAsync('curl', ['-sS', '-m', '20', '-A', 'EL-JEFE-bot/1.0 (character art cache)', url], { maxBuffer: 4 * 1024 * 1024 });
  return JSON.parse(stdout);
}

/** Imágenes de una página de Fandom (File:...) con su thumb a 480px. */
async function pageImages(wiki, title) {
  const data = await fandomApi(wiki, {
    action: 'query', prop: 'images', titles: title, imlimit: '40',
  });
  const pages = Object.values(data?.query?.pages ?? {});
  const files = (pages[0]?.images ?? []).map((i) => i.title).filter(Boolean);
  const out = [];
  for (const file of files) {
    if (!/\.(jpe?g|png)$/i.test(file)) continue;
    if (/logo|symbol|icon|mapa|map|flag|banner|poster/i.test(file)) continue;
    // El manga es B/N por definición: saltar sus archivos.
    if (/manga/i.test(file)) continue;
    const info = await fandomApi(wiki, {
      action: 'query', prop: 'imageinfo', titles: file, iiprop: 'url', iiurlwidth: '480',
    }).catch(() => null);
    const p = Object.values(info?.query?.pages ?? {})[0];
    const thumb = p?.imageinfo?.[0]?.thumburl;
    if (thumb) out.push({ file, url: thumb });
    if (out.length >= 25) break;
  }
  return out;
}

function parseCharacters() {
  const src = fs.readFileSync(CHARS_TS, 'utf8');
  const re = /\['((?:[^'\\]|\\.)+)', '((?:[^'\\]|\\.)+)', '([^']+)', (\d+)\]/g;
  const unesc = (s) => s.replace(/\\'/g, "'");
  const out = [];
  let m;
  while ((m = re.exec(src)) !== null) out.push({ name: unesc(m[1]), series: unesc(m[2]), rarity: m[3], value: +m[4] });
  return out;
}

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await fn(items[i], i); } catch (e) { results[i] = { error: String(e?.message ?? e) }; }
    }
  }
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}

const cache = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const images = cache.images ?? {};
const chars = parseCharacters();
const onlyLeg = has('--only-legendarias');
const list = chars.filter((c) => images[c.name]?.url && (!onlyLeg || c.rarity === 'legendaria' || c.rarity === 'mitica'));

if (!has('--replace')) {
  console.log(`Auditando ${list.length} artes (concurrencia 8)...`);
  const rows = await pool(list, 8, async (ch) => {
    const e = images[ch.name];
    try {
      const buf = await download(e.url, refererFor(e.source));
      const sat = await meanSaturation(buf);
      return { name: ch.name, series: ch.series, rarity: ch.rarity, sat: +sat.toFixed(3), clase: classify(sat) };
    } catch (err) {
      return { name: ch.name, series: ch.series, rarity: ch.rarity, sat: null, clase: 'fallo', error: String(err?.message ?? err).slice(0, 80) };
    }
  });
  const byClass = {};
  for (const r of rows) byClass[r.clase] = (byClass[r.clase] ?? 0) + 1;
  console.log('Resumen:', JSON.stringify(byClass));
  const byRarity = {};
  for (const r of rows) {
    byRarity[r.rarity] ??= { byn: 0, palido: 0, color: 0, fallo: 0, total: 0 };
    byRarity[r.rarity][r.clase]++;
    byRarity[r.rarity].total++;
  }
  console.log('Por rareza:', JSON.stringify(byRarity));
  const outPath = argVal('--out') ?? path.join(ROOT, 'scripts', 'art-color-audit.json');
  fs.writeFileSync(outPath, JSON.stringify({ generated_at: new Date().toISOString(), total: rows.length, byClass, byRarity, rows }, null, 2));
  console.log(`Detalle en ${outPath}`);
  const byn = rows.filter((r) => r.clase === 'byn').map((r) => `${r.name} (${r.series})`);
  console.log(`B&W (${byn.length}):\n- ${byn.join('\n- ')}`);
  process.exit(0);
}

// ---- --replace: sustituir arte B&W por arte a color de la misma página ----
const auditPath = argVal('--audit') ?? path.join(ROOT, 'scripts', 'art-color-audit.json');
let targets;
try {
  const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
  targets = audit.rows.filter((r) => r.clase === 'byn');
} catch {
  targets = list.map((c) => ({ name: c.name, series: c.series, rarity: c.rarity }));
}
const limit = Number(argVal('--limit') ?? targets.length);
targets = targets.slice(0, limit);
console.log(`Sustituyendo arte B&W: ${targets.length} personajes...`);
const report = [];
const replaced = await pool(targets, 4, async (t) => {
  const e = images[t.name];
  if (!e) return { name: t.name, ok: false, error: 'sin entrada en JSON' };
  const wiki = (e.source ?? '').replace(/^fandom:/i, '');
  const referer = refererFor(e.source);
  try {
    const cands = await pageImages(wiki, e.title || t.name);
    for (const c of cands) {
      if (c.url === e.url) continue;
      try {
        const buf = await download(c.url, referer);
        const sat = await meanSaturation(buf);
        if (sat >= 0.15) {
          return { name: t.name, ok: true, oldUrl: e.url, newUrl: c.url, sat: +sat.toFixed(3), file: c.file };
        }
      } catch { /* probar la siguiente candidata */ }
    }
    return { name: t.name, ok: false, error: 'sin candidata a color en la página' };
  } catch (err) {
    return { name: t.name, ok: false, error: String(err?.message ?? err).slice(0, 100) };
  }
});
let nOk = 0;
for (const r of replaced) {
  report.push(r);
  if (r.ok) {
    images[r.name] = { ...images[r.name], url: r.newUrl };
    nOk++;
    console.log(`  COLOR  ${r.name} sat=${r.sat} (${r.file})`);
  } else {
    console.log(`  SIGUE B&W  ${r.name}: ${r.error}`);
  }
}
fs.copyFileSync(JSON_PATH, `${JSON_PATH}.bak`);
fs.writeFileSync(JSON_PATH, JSON.stringify(cache, null, 2) + '\n');
const repPath = path.join(ROOT, 'scripts', 'art-color-replace.json');
fs.writeFileSync(repPath, JSON.stringify({ generated_at: new Date().toISOString(), ok: nOk, total: replaced.length, replaced: report }, null, 2));
console.log(`Sustituidas ${nOk}/${replaced.length}. Respaldo en ${JSON_PATH}.bak, detalle en ${repPath}`);
