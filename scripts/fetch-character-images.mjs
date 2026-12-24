#!/usr/bin/env node
/**
 * Busca la imagen oficial de cada personaje del catálogo en los wikis de
 * Fandom (API pública, sin clave) y guarda las URLs en
 * src/data/character-images.json (solo URLs, sin descargar imágenes).
 *
 * Por qué Fandom y no Jikan: la red de este entorno bloquea api.jikan.moe y
 * graphql.anilist.co, pero los wikis de Fandom responden bien. Las imágenes
 * son arte oficial / capturas del anime subidas a cada wiki.
 *
 * Guarda de color (2026-12-24): la pageimage de Fandom a veces es un panel
 * de manga en blanco y negro, y el /rw manda el arte crudo — por eso las
 * cartas salían en B/N (auditoría: 235/1240 en B/N, 44/181 legendarias).
 * Cada imagen se descarga y se mide su saturación media; si sale en B/N
 * (sat < 0.15) se buscan otras imágenes a color de la misma página
 * (prop=images). Ver scripts/audit-art-color.mjs para la auditoría.
 *
 * Uso: node scripts/fetch-character-images.mjs [--out ruta] [--only Nombre]
 * Re-ejecutar es seguro: reescribe el JSON completo con lo que encuentre.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHARACTERS_TS = path.join(ROOT, 'src/data/characters.ts');
const argVal = (flag) => {
  const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const OUT = argVal('--out') ?? path.join(ROOT, 'src/data/character-images.json');
const ONLY = argVal('--only');

const WIKI_BY_SERIES = {
  Naruto: 'naruto',
  'One Piece': 'onepiece',
  'Dragon Ball': 'dragonball',
  'Demon Slayer': 'kimetsu-no-yaiba',
  'Jujutsu Kaisen': 'jujutsu-kaisen',
  'Attack on Titan': 'attackontitan',
  'My Hero Academia': 'myheroacademia',
  Bleach: 'bleach',
  'Death Note': 'deathnote',
  'One Punch Man': 'onepunchman',
  'Hunter x Hunter': 'hunterxhunter',
  'Fullmetal Alchemist': 'fma',
  'Chainsaw Man': 'chainsaw-man',
  Frieren: 'frieren',
  'Solo Leveling': 'solo-leveling',
  'Pokémon': 'pokemon',
  Digimon: 'digimon',
  'Yu-Gi-Oh!': 'yugioh',
  'Fairy Tail': 'fairytail',
  'Black Clover': 'blackclover',
  'Spy x Family': 'spy-x-family',
  'Tokyo Revengers': 'tokyorevengers',
  'JoJo': 'jojo',
  'Sword Art Online': 'swordartonline',
  'Re:Zero': 'rezero',
  Overlord: 'overlordmaruyama', // el wiki de Overlord vive en overlordmaruyama.fandom.com
  Konosuba: 'konosuba',
  'The Seven Deadly Sins': 'nanatsu-no-taizai',
  'Fire Force': 'fire-force',
  'Dr. Stone': 'dr-stone',
  Haikyuu: 'haikyuu',
  Gintama: 'gintama',
  'Mob Psycho 100': 'mob-psycho-100',
  'Vinland Saga': 'vinlandsaga',
  'Code Geass': 'codegeass',
  Evangelion: 'evangelion',
  'Cowboy Bebop': 'cowboybebop',
  Dandadan: 'dandadan',
  'Kaiju No. 8': 'kaiju-no-8',
  'Blue Lock': 'bluelock',
  Mashle: 'mashle',
  Baki: 'baki',
  'Record of Ragnarok': 'record-of-ragnarok',
  Fate: 'typemoon',
  // Nuevas series (expansión de legendarias, 2026-12-24).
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

// Títulos del wiki que no coinciden con el nombre del catálogo.
const TITLE_ALIASES = {
  'Androide 18': 'Android 18',
  'Maestro Roshi': 'Master Roshi',
  'Trafalgar Law': 'Trafalgar D. Water Law',
  Kaido: 'Kaidou',
  'Tenya Iida': 'Tenya Ida',
  // One Piece: apodos y nombres completos.
  Kizaru: 'Borsalino',
  Akainu: 'Sakazuki',
  Aokiji: 'Kuzan',
  Fujitora: 'Issho',
  Moria: 'Gecko Moria',
  Kuma: 'Bartholomew Kuma',
  Vivi: 'Nefertari Vivi',
  Whitebeard: 'Edward Newgate',
  Blackbeard: 'Marshall D. Teach',
  Katakuri: 'Charlotte Katakuri',
  Oden: 'Kozuki Oden',
  'Bon Clay': 'Bentham',
  // Dragon Ball.
  'Supreme Kai': 'Shin',
  // Demon Slayer.
  'Spider Demon Son': 'Spider Demon (Son)',
  // Jujutsu Kaisen.
  'Higuruma Hiromi': 'Hiromi Higuruma',
  // My Hero Academia: nombres de héroe → nombre real.
  Twice: 'Jin Bubaigawara',
  'Mr. Compress': 'Atsuhiro Sako',
  Spinner: 'Shuichi Iguchi',
  'Gran Torino': 'Sorahiko Torino',
  'Best Jeanist': 'Tsunagu Hakamada',
  Edgeshot: 'Shinya Kamihara',
  'Mt. Lady': 'Yu Takeyama',
  Midnight: 'Nemuri Kayama',
  'La Brava': 'Manami Aiba',
  'Gentle Criminal': 'Danjuro Tobita',
  Stain: 'Chizome Akaguro',
  Nighteye: 'Mirai Sasaki',
  'Fat Gum': 'Taishiro Toyomitsu',
  Ryukyu: 'Ryuko Tatsuma',
  'Present Mic': 'Hizashi Yamada',
  // Bleach.
  Rose: 'Rojuro Otoribashi',
  'Soi Fon': 'Sui-Feng',
  'Ichibei Hyosube': 'Ichibē Hyōsube',
  // Death Note.
  Demegawa: 'Hitoshi Demegawa',
  // Hunter x Hunter.
  Youpi: 'Menthuthuyoupi',
  // Fullmetal Alchemist.
  Hohenheim: 'Van Hohenheim',
  // Frieren.
  Ubel: 'Übel',
  Lugner: 'Lügner',
  // Yu-Gi-Oh!
  Exodia: 'Exodia the Forbidden One',
  Bakura: 'Ryo Bakura',
  // Dandadan.
  Okarun: 'Ken Takakura',
  Jiji: 'Jin Enjoji',
  Zuma: 'Unji Zuma',
  // Fate.
  Saber: 'Artoria Pendragon',
  Archer: 'EMIYA',
  Lancer: 'Cu Chulainn',
  Rider: 'Medusa',
  Berserker: 'Heracles',
  // Nuevas series (expansión de legendarias, 2026-12-24).
  'Younger Toguro': 'Toguro',
  'Grell Sutcliff': 'Grelle Sutcliff',
  'Hajime Saito': 'Hajime Saitō',
  'Seiya': 'Pegasus Seiya',
  'Shun': 'Andromeda Shun',
  'Ikki': 'Phoenix Ikki',
  'Saga': 'Gemini Saga',
  'Shaka': 'Virgo Shaka',
  'Shinobu Sensui': 'Sensui',
  // Haikyuu.
  'Tooru Oikawa': 'Tōru Oikawa',
  // Gintama: el wiki usa romanización "ou".
  'Toshiro Hijikata': 'Toushirou Hijikata',
  'Kotaro Katsura': 'Kotarou Katsura',
  'Isao Kondo': 'Isao Kondou',
  // Cowboy Bebop.
  'Edward Wong': 'Edward',
};

// Personajes cuya página de Fandom no tiene pageimage: URL manual verificada.
const MANUAL_OVERRIDES = {
  'Sosuke Aizen': {
    url: 'https://cdn.myanimelist.net/images/characters/16/73909.jpg',
    source: 'myanimelist:1086',
    title: 'Sousuke Aizen',
  },
  // La pageimage de Tsunade en el wiki es el símbolo de Shikkotsu (SVG),
  // no su retrato: usar el infobox directamente.
  Tsunade: {
    url: 'https://static.wikia.nocookie.net/naruto/images/b/b3/Tsunade_infobox2.png/revision/latest/scale-to-width-down/480?cb=20230315211457',
    source: 'fandom:naruto',
    title: 'Tsunade',
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseCharacters() {
  const src = fs.readFileSync(CHARACTERS_TS, 'utf8');
  // Acepta \' dentro de los nombres (Kin\'emon, Farfetch\'d).
  const re = /\['((?:[^'\\]|\\.)+)', '((?:[^'\\]|\\.)+)', '([^']+)', (\d+)\]/g;
  const unesc = (s) => s.replace(/\\'/g, "'");
  const out = [];
  let m;
  while ((m = re.exec(src)) !== null) out.push({ name: unesc(m[1]), series: unesc(m[2]) });
  return out;
}

async function api(wiki, params, tries = 3) {
  const url = `https://${wiki}.fandom.com/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
  for (let i = 0; i < tries; i++) {
    try {
      // curl, no fetch de Node: en este entorno fetch se cuelga contra el proxy.
      const { stdout } = await execFileAsync('curl', ['-sS', '-m', '20', '-A', 'EL-JEFE-bot/1.0 (character art cache)', url], { maxBuffer: 4 * 1024 * 1024 });
      return JSON.parse(stdout);
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(800 * (i + 1));
    }
  }
}

/** Sube el ancho del thumbnail de Fandom a 480px (escalador de imágenes). */
function upscaleThumb(url) {
  return url.replace(/\/scale-to-width-down\/\d+/, '/scale-to-width-down/480');
}

async function pageImage(wiki, title) {
  const data = await api(wiki, { action: 'query', prop: 'pageimages', pithumbsize: 500, redirects: 1, titles: title });
  const pages = Object.values(data?.query?.pages ?? {});
  const page = pages[0];
  if (!page || page.missing) return null;
  if (!page.thumbnail?.source) return null;
  // Un SVG no es arte de personaje (suele ser un símbolo/logo del wiki).
  if (/\.svg(\/|$|\?)/i.test(page.thumbnail.source)) return null;
  return { url: upscaleThumb(page.thumbnail.source), title: page.title };
}

async function searchTitle(wiki, q) {
  const data = await api(wiki, { action: 'query', list: 'search', srsearch: q, srnamespace: 0, srlimit: 5 });
  return (data?.query?.search ?? []).map((r) => r.title);
}

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** true si todas las palabras significativas del nombre aparecen en el título. */
const tokensMatch = (name, title) => {
  const stop = new Set(['d', 'de', 'el', 'la', 'the', 'von']);
  const nameTokens = norm(name).split(/[^a-z0-9]+/).filter((t) => t && !stop.has(t));
  const titleTokens = new Set(norm(title).split(/[^a-z0-9]+/).filter(Boolean));
  return nameTokens.length > 0 && nameTokens.every((t) => titleTokens.has(t));
};

// ---------------------------------------------------------------------------
// Guarda de color: rechaza arte en blanco y negro (panel de manga).
// ---------------------------------------------------------------------------

const MIN_SAT = 0.15;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

/** Saturación media (0..1) de una imagen. <0.08 es blanco y negro. */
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

async function downloadImage(url, referer) {
  const headers = { 'User-Agent': BROWSER_UA, Accept: 'image/*,*/*;q=0.8' };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`no es imagen: ${type}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Imágenes de una página de Fandom (File:...) con su thumb a 480px. */
async function pageImages(wiki, title) {
  const data = await api(wiki, { action: 'query', prop: 'images', titles: title, imlimit: '40' });
  const pages = Object.values(data?.query?.pages ?? {});
  const files = (pages[0]?.images ?? []).map((i) => i.title).filter(Boolean);
  const out = [];
  for (const file of files) {
    if (!/\.(jpe?g|png)$/i.test(file)) continue;
    if (/logo|symbol|icon|mapa|map|flag|banner|poster/i.test(file)) continue;
    const info = await api(wiki, { action: 'query', prop: 'imageinfo', titles: file, iiprop: 'url', iiurlwidth: '480' }).catch(() => null);
    const p = Object.values(info?.query?.pages ?? {})[0];
    const thumb = p?.imageinfo?.[0]?.thumburl;
    if (thumb) out.push({ file, url: thumb });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Si el arte es a color lo devuelve tal cual; si es B/N busca otra imagen
 * a color de la misma página. Devuelve null solo si no hay arte a color.
 */
async function ensureColorImage(wiki, hit) {
  const referer = `https://${wiki}.fandom.com/`;
  try {
    const buf = await downloadImage(hit.url, referer);
    if ((await meanSaturation(buf)) >= MIN_SAT) return hit;
  } catch { /* probar otras imágenes de la página */ }
  const cands = await pageImages(wiki, hit.title).catch(() => []);
  for (const c of cands) {
    if (c.url === hit.url) continue;
    try {
      const buf = await downloadImage(c.url, referer);
      if ((await meanSaturation(buf)) >= MIN_SAT) {
        return { url: c.url, title: hit.title, source: hit.source };
      }
    } catch { /* siguiente candidata */ }
  }
  return null;
}

async function findImage(char) {
  if (MANUAL_OVERRIDES[char.name]) return MANUAL_OVERRIDES[char.name];
  const wiki = WIKI_BY_SERIES[char.series];
  if (!wiki) return null;
  const candidates = [TITLE_ALIASES[char.name] ?? char.name];
  // 1) título exacto
  for (const title of candidates) {
    const hit = await pageImage(wiki, title).catch(() => null);
    if (hit) return { ...hit, source: `fandom:${wiki}` };
    await sleep(250);
  }
  // 2) búsqueda en el wiki y primer título que se parezca al nombre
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

const chars = parseCharacters().filter((c) => !ONLY || c.name === ONLY);
console.log(`Personajes a buscar: ${chars.length}`);

let prev = null;
try {
  prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
} catch { /* primera vez */ }

const images = {};
let ok = 0;
for (const char of chars) {
  let hit = await findImage(char);
  // Guarda de color (salvo overrides manuales, ya verificados a mano):
  // un arte en B/N se sustituye por otro a color de la misma página.
  if (hit && !MANUAL_OVERRIDES[char.name]) {
    const wiki = WIKI_BY_SERIES[char.series];
    const color = await ensureColorImage(wiki, hit).catch(() => hit);
    if (!color) console.log(`  SOLO B/N: ${char.name} (${char.series})`);
    hit = color;
  }
  images[char.name] = hit;
  if (hit) ok++;
  else console.log(`  SIN IMAGEN: ${char.name} (${char.series})`);
  await sleep(250);
}

const merged = { ...(prev?.images ?? {}) };
for (const [name, hit] of Object.entries(images)) {
  // Un fallo en esta pasada nunca borra una URL buena ya guardada.
  if (hit) merged[name] = hit;
  else if (!(name in merged)) merged[name] = null;
}
const payload = {
  meta: {
    generated_at: new Date().toISOString(),
    source: 'Fandom wikis (api.php, sin clave). Jikan/AniList bloqueados en esta red.',
    total: Object.keys(merged).length,
    with_image: Object.values(merged).filter(Boolean).length,
  },
  images: merged,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`\nOK ${ok}/${chars.length} en esta pasada · total en cache: ${payload.meta.with_image}/${payload.meta.total}`);
for (const [name, hit] of Object.entries(merged)) if (!hit) console.log(`  FALLBACK: ${name}`);
