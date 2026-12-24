#!/usr/bin/env node
/**
 * Busca el arte de las nuevas legendarias (scripts/new-legends.json, lista
 * generada desde /tmp/new-legends.json) y lo añade a
 * src/data/character-images.json.
 *
 * Igual que scripts/fetch-character-images.mjs, pero en lote y con guarda
 * de color: el arte de Fandom a veces es un panel de manga en blanco y
 * negro (esa fue la causa de que las cartas del /rw salieran en B/N).
 * Cada imagen se descarga y se mide su saturación media:
 *   - sat >= 0.15: se acepta.
 *   - sat < 0.15: se buscan otras imágenes de la misma página de Fandom
 *     (prop=images) y se queda la primera a color.
 *   - sin arte a color: el personaje NO entra en el JSON y queda listado
 *     en el reporte para revisión manual (el test exige arte para todo
 *     el catálogo, así que esos nombres deben resolverse antes del push).
 *
 * Fandom devuelve 403 sin Referer: se manda UA de navegador + Referer de
 * la wiki de origen, igual que src/cards/render.ts.
 *
 * Uso: node scripts/fetch-new-legends.mjs [--list ruta.json]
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
const args = process.argv.slice(2);
const argVal = (flag) => {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const LIST = argVal('--list') ?? path.join(ROOT, 'scripts', 'new-legends.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const MIN_SAT = 0.15;

const WIKI_BY_SERIES = {
  'Dragon Ball': 'dragonball',
  'Pokémon': 'pokemon',
  Fate: 'typemoon',
  Dandadan: 'dandadan',
  'Mob Psycho 100': 'mob-psycho-100',
  Berserk: 'berserk',
  'Tokyo Ghoul': 'tokyoghoul',
  'Soul Eater': 'souleater',
  'Kill la Kill': 'kill-la-kill',
  'Gurren Lagann': 'gurrenlagann',
  Noragami: 'noragami',
  'Black Butler': 'kuroshitsuji',
  Parasyte: 'parasyte',
  'Steins;Gate': 'steins-gate',
  Trigun: 'trigun',
  Hellsing: 'hellsing',
  Claymore: 'claymore',
  Inuyasha: 'inuyasha',
  'Yu Yu Hakusho': 'yuyuhakusho',
  'Saint Seiya': 'saintseiya',
  'Slam Dunk': 'slamdunk',
  'Kuroko no Basket': 'kurokonobasuke',
  'Rurouni Kenshin': 'rurounikenshin',
  'Samurai Champloo': 'champloo',
  'Captain Tsubasa': 'captaintsubasa',
};

const TITLE_ALIASES = {
  'Younger Toguro': 'Toguro',
  'Grell Sutcliff': 'Grelle Sutcliff',
  'Hajime Saito': 'Hajime Saitō',
  Seiya: 'Pegasus Seiya',
  Shun: 'Andromeda Shun',
  Ikki: 'Phoenix Ikki',
  Saga: 'Gemini Saga',
  Shaka: 'Virgo Shaka',
  'Shinobu Sensui': 'Sensui',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(wiki, params, tries = 3) {
  const url = `https://${wiki}.fandom.com/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
  for (let i = 0; i < tries; i++) {
    try {
      const { stdout } = await execFileAsync('curl', ['-sS', '-m', '20', '-A', 'EL-JEFE-bot/1.0 (character art cache)', url], { maxBuffer: 4 * 1024 * 1024 });
      return JSON.parse(stdout);
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(800 * (i + 1));
    }
  }
}

function upscaleThumb(url) {
  return url.replace(/\/scale-to-width-down\/\d+/, '/scale-to-width-down/480');
}

async function pageImage(wiki, title) {
  const data = await api(wiki, { action: 'query', prop: 'pageimages', pithumbsize: 500, redirects: 1, titles: title });
  const pages = Object.values(data?.query?.pages ?? {});
  const page = pages[0];
  if (!page || page.missing) return null;
  if (!page.thumbnail?.source) return null;
  if (/\.svg(\/|$|\?)/i.test(page.thumbnail.source)) return null;
  return { url: upscaleThumb(page.thumbnail.source), title: page.title };
}

async function searchTitle(wiki, q) {
  const data = await api(wiki, { action: 'query', list: 'search', srsearch: q, srnamespace: 0, srlimit: 5 });
  return (data?.query?.search ?? []).map((r) => r.title);
}

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const tokensMatch = (name, title) => {
  const stop = new Set(['d', 'de', 'el', 'la', 'the', 'von']);
  const nameTokens = norm(name).split(/[^a-z0-9]+/).filter((t) => t && !stop.has(t));
  const titleTokens = new Set(norm(title).split(/[^a-z0-9]+/).filter(Boolean));
  return nameTokens.length > 0 && nameTokens.every((t) => titleTokens.has(t));
};

async function findImage(char) {
  const wiki = WIKI_BY_SERIES[char.series];
  if (!wiki) return null;
  const candidates = [TITLE_ALIASES[char.name] ?? char.name];
  for (const title of candidates) {
    const hit = await pageImage(wiki, title).catch(() => null);
    if (hit) return { ...hit, source: `fandom:${wiki}` };
    await sleep(250);
  }
  const titles = await searchTitle(wiki, char.name).catch(() => []);
  await sleep(250);
  for (const title of titles) {
    if (!tokensMatch(char.name, title)) continue;
    const hit = await pageImage(wiki, title).catch(() => null);
    if (hit) return { ...hit, source: `fandom:${wiki}` };
    await sleep(250);
  }
  return null;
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

async function meanSaturation(buf) {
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

async function pageImages(wiki, title) {
  const data = await fandomApi(wiki, { action: 'query', prop: 'images', titles: title, imlimit: '40' });
  const pages = Object.values(data?.query?.pages ?? {});
  const files = (pages[0]?.images ?? []).map((i) => i.title).filter(Boolean);
  const out = [];
  for (const file of files) {
    if (!/\.(jpe?g|png)$/i.test(file)) continue;
    if (/logo|symbol|icon|mapa|map|flag|banner|poster/i.test(file)) continue;
    const info = await fandomApi(wiki, { action: 'query', prop: 'imageinfo', titles: file, iiprop: 'url', iiurlwidth: '480' }).catch(() => null);
    const p = Object.values(info?.query?.pages ?? {})[0];
    const thumb = p?.imageinfo?.[0]?.thumburl;
    if (thumb) out.push({ file, url: thumb });
    if (out.length >= 12) break;
  }
  return out;
}

// Alias local (api ya está definida arriba con otro nombre en este archivo).
async function fandomApi(wiki, params) { return api(wiki, params); }

/** Devuelve el hit a color, o null si no hay arte a color para el personaje. */
async function findColorImage(char) {
  const wiki = WIKI_BY_SERIES[char.series];
  const hit = await findImage(char);
  if (!hit) return { hit: null, sat: null, via: null };
  const referer = `https://${wiki}.fandom.com/`;
  try {
    const buf = await download(hit.url, referer);
    const sat = await meanSaturation(buf);
    if (sat >= MIN_SAT) return { hit, sat: +sat.toFixed(3), via: 'pageimage' };
  } catch { /* probar otras imágenes de la página */ }
  const cands = await pageImages(wiki, hit.title).catch(() => []);
  for (const c of cands) {
    if (c.url === hit.url) continue;
    try {
      const buf = await download(c.url, referer);
      const sat = await meanSaturation(buf);
      if (sat >= MIN_SAT) return { hit: { url: c.url, title: hit.title, source: hit.source }, sat: +sat.toFixed(3), via: `pagina:${c.file}` };
    } catch { /* siguiente candidata */ }
  }
  return { hit, sat: null, via: 'solo-byn' };
}

const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
console.log(`Nuevas legendarias a buscar: ${list.length}`);
const cache = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const report = [];
let ok = 0;
for (const [name, series, value] of list) {
  const char = { name, series };
  if (cache.images[name]?.url) {
    console.log(`  YA TENÍA ARTE  ${name}`);
    report.push({ name, series, ok: true, via: 'existente' });
    ok++;
    continue;
  }
  try {
    const { hit, sat, via } = await findColorImage(char);
    if (hit && via !== 'solo-byn') {
      cache.images[name] = { url: hit.url, source: hit.source, title: hit.title };
      // Guardado incremental: si el proceso muere, lo ya buscado no se pierde.
      fs.writeFileSync(JSON_PATH, JSON.stringify(cache, null, 2) + '\n');
      ok++;
      console.log(`  COLOR sat=${sat}  ${name} (${series}) [${via}]`);
      report.push({ name, series, ok: true, sat, via, url: hit.url });
    } else if (hit) {
      console.log(`  SOLO B/N  ${name} (${series}) — sin arte a color en la página`);
      report.push({ name, series, ok: false, error: 'solo arte en blanco y negro en la página', url: hit.url });
    } else {
      console.log(`  SIN IMAGEN  ${name} (${series})`);
      report.push({ name, series, ok: false, error: 'sin pageimage en Fandom' });
    }
  } catch (e) {
    console.log(`  ERROR  ${name}: ${String(e?.message ?? e).slice(0, 100)}`);
    report.push({ name, series, ok: false, error: String(e?.message ?? e).slice(0, 120) });
  }
  await sleep(200);
}
fs.copyFileSync(JSON_PATH, `${JSON_PATH}.bak`);
fs.writeFileSync(JSON_PATH, JSON.stringify(cache, null, 2) + '\n');
const repPath = path.join(ROOT, 'scripts', 'new-legends-fetch.json');
fs.writeFileSync(repPath, JSON.stringify({ generated_at: new Date().toISOString(), ok, total: list.length, report }, null, 2));
console.log(`\nArte a color: ${ok}/${list.length}. Detalle en ${repPath}`);
if (ok < list.length) {
  console.log('SIN ARTE A COLOR:');
  for (const r of report.filter((r) => !r.ok)) console.log(`  - ${r.name} (${r.series}): ${r.error}`);
}
