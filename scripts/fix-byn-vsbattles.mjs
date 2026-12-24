#!/usr/bin/env node
/**
 * Último recurso para o arte que segue em B/N depois de
 * scripts/audit-art-color.mjs --replace: busca o retrato a color no
 * VS Battles Wiki (vsbattles.fandom.com), que usa renders oficiais a
 * color para muitos personagens (ex.: Levi Ackerman, Mewtwo, Beelzemon).
 *
 * Só aceita imagens com saturação média >= 0.15 (verificado por download)
 * e atualiza src/data/character-images.json in situ (com respaldo .bak).
 * Fandom devolve 403 sem Referer: se manda UA de navegador + Referer de
 * vsbattles.fandom.com.
 *
 * Uso: node scripts/fix-byn-vsbattles.mjs [--limit N]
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
const REPLACE_JSON = path.join(ROOT, 'scripts', 'art-color-replace.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const MIN_SAT = 0.15;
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

async function meanSaturation(buf) {
  const { data, info } = await sharp(buf).resize(48, 48, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const sats = [];
  let sum = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const mx = Math.max(data[i], data[i + 1], data[i + 2]);
    const mn = Math.min(data[i], data[i + 1], data[i + 2]);
    const v = mx ? (mx - mn) / mx : 0;
    sats.push(v);
    sum += v;
  }
  sats.sort((a, b) => a - b);
  // Media y percentil 90: los renders oficiales vienen sobre fondo blanco,
  // y la media sola los rechaza aunque el personaje sea a color (Levi:
  // media 0.09, p90 0.33). Se acepta si media >= 0.15 o p90 >= 0.25.
  return { mean: sats.length ? sum / sats.length : 0, p90: sats.length ? sats[Math.floor(sats.length * 0.9)] : 0 };
}

function isColor(sat) {
  return sat.mean >= MIN_SAT || sat.p90 >= 0.25;
}

async function download(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8', Referer: 'https://vsbattles.fandom.com/' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`no es imagen: ${type}`);
  return Buffer.from(await res.arrayBuffer());
}

async function pageImage(title) {
  const data = await api('vsbattles', { action: 'query', prop: 'pageimages', pithumbsize: 500, redirects: 1, titles: title });
  const page = Object.values(data?.query?.pages ?? {})[0];
  if (!page || page.missing || !page.thumbnail?.source) return null;
  if (/\.svg(\/|$|\?)/i.test(page.thumbnail.source)) return null;
  return { url: page.thumbnail.source.replace(/\/scale-to-width-down\/\d+/, '/scale-to-width-down/480'), title: page.title };
}

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const tokensMatch = (name, title) => {
  const stop = new Set(['d', 'de', 'el', 'la', 'the', 'von']);
  const nameTokens = norm(name).split(/[^a-z0-9]+/).filter((t) => t && !stop.has(t));
  const titleTokens = new Set(norm(title).split(/[^a-z0-9]+/).filter(Boolean));
  return nameTokens.length > 0 && nameTokens.every((t) => titleTokens.has(t));
};

async function findColor(name) {
  const titles = [name, `${name} (Pokémon)`, `${name} (Character)`];
  for (const t of titles) {
    const hit = await pageImage(t).catch(() => null);
    if (hit) {
      try {
        const sat = await meanSaturation(await download(hit.url));
        if (isColor(sat)) return { hit, sat: +sat.mean.toFixed(3), p90: +sat.p90.toFixed(3), via: `vsbattles:${t}` };
      } catch { /* probar siguiente */ }
    }
    await sleep(200);
  }
  // La búsqueda solo vale para nombres con 2+ palabras: con 1 palabra
  // (Ymir, N, Bjorn, Snake) casa con el personaje equivocado
  // (Ymir de God of War, N de Murder Drones, Bjorn Ironside...).
  if (norm(name).split(/[^a-z0-9]+/).filter(Boolean).length < 2) return null;
  const data = await api('vsbattles', { action: 'query', list: 'search', srsearch: name, srnamespace: 0, srlimit: 5 }).catch(() => null);
  for (const r of data?.query?.search ?? []) {
    if (!tokensMatch(name, r.title)) continue;
    const hit = await pageImage(r.title).catch(() => null);
    if (!hit) continue;
    try {
      const sat = await meanSaturation(await download(hit.url));
      if (isColor(sat)) return { hit, sat: +sat.mean.toFixed(3), p90: +sat.p90.toFixed(3), via: `vsbattles:busca:${r.title}` };
    } catch { /* siguiente */ }
    await sleep(200);
  }
  return null;
}

const namesArg = process.argv.find((a) => a.startsWith('--names='))?.slice(8);
const replace = namesArg ? null : JSON.parse(fs.readFileSync(REPLACE_JSON, 'utf8'));
const still = namesArg ? namesArg.split(',').map((n) => n.trim()).filter(Boolean) : replace.replaced.filter((r) => !r.ok).map((r) => r.name);
const limit = Number(process.argv.find((a) => a.startsWith('--limit='))?.slice(8) ?? still.length);
const targets = still.slice(0, limit);
console.log(`Probando VS Battles para ${targets.length} personajes en B/N...`);
const cache = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const report = [];
let ok = 0;
for (const name of targets) {
  try {
    const found = await findColor(name);
    if (found) {
      cache.images[name] = { url: found.hit.url, source: 'fandom:vsbattles', title: found.hit.title };
      ok++;
      console.log(`  COLOR sat=${found.sat}  ${name} [${found.via}]`);
      report.push({ name, ok: true, sat: found.sat, via: found.via, url: found.hit.url });
    } else {
      console.log(`  SIGUE B/N  ${name}`);
      report.push({ name, ok: false });
    }
  } catch (e) {
    console.log(`  ERROR  ${name}: ${String(e?.message ?? e).slice(0, 80)}`);
    report.push({ name, ok: false, error: String(e?.message ?? e).slice(0, 100) });
  }
  await sleep(200);
}
fs.copyFileSync(JSON_PATH, `${JSON_PATH}.bak`);
fs.writeFileSync(JSON_PATH, JSON.stringify(cache, null, 2) + '\n');
fs.writeFileSync(path.join(ROOT, 'scripts', 'vsbattles-fix.json'), JSON.stringify({ generated_at: new Date().toISOString(), ok, total: targets.length, report }, null, 2));
console.log(`Color vía VS Battles: ${ok}/${targets.length}. Detalle en scripts/vsbattles-fix.json`);
