#!/usr/bin/env node
/** Ajusta scripts/new-characters.json: remove duplicatas, rebaixa raridades
 *  (mítica só para o pináculo absoluto) e adiciona um bloco extra de
 *  personagens menores (comun/rara). Uso: node scripts/fix-new-characters.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(ROOT, 'new-characters.json');
const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));

// 1) duplicatas internas: mantém a primeira ocorrência.
const seen = new Set();
const dedup = list.filter(([n]) => {
  if (seen.has(n)) { console.log('dup removida:', n); return false; }
  seen.add(n);
  return true;
});

// 2) rebaixamentos de raridade (valor base vai para o meio da faixa do novo tier).
const TIER_VALUE = { comun: 130, rara: 320, epica: 1100, legendaria: 3400 };
function downgrade(names, to) {
  for (const n of names) {
    const e = dedup.find(([name]) => name === n);
    if (!e) { console.log('AVISO: não achado para rebaixar:', n); continue; }
    e[2] = to;
    e[3] = TIER_VALUE[to];
  }
}
downgrade([
  'Hagoromo Otsutsuki', 'Rocks D. Xebec', 'Mahoraga', 'Ichibei Hyosube', 'Blast',
  'Mavis Vermillion', 'Julius Novachrono', 'Lucifero', 'Dark Magician',
  'Blue-Eyes White Dragon', 'Slifer the Sky Dragon', 'Obelisk the Tormentor',
  'The Winged Dragon of Ra', 'Mew', 'Rayquaza', 'Lugia', 'Ho-Oh', 'Dialga',
  'Palkia', 'Omnimon', 'Alphamon', 'Diavolo', 'Lilith', 'Adam', 'Toichiro Suzuki',
  'Utsuro', 'Meliodas', 'Escanor', 'Zeus', 'Poseidon', 'Shiva', 'Buddha', 'Odin',
  'Gilgamesh', 'Innocent Zero', 'Aging Devil', 'Gun Devil',
], 'legendaria');
downgrade([
  'Nagato', 'Jigen', 'Shisui Uchiha', 'Kizaru', 'Akainu', 'Aokiji',
  'Silvers Rayleigh', 'Ben Beckman', 'Oden', 'Moro', 'Gyomei Himejima',
  'Rika Orimoto', 'Shunsui Kyoraku', 'Retsu Unohana', 'Gerard Valkyrie',
  'Coyote Starrk', 'Metal Knight', 'Orochi', 'Ging Freecss', 'Shaiapouf',
  'Neferpitou', 'Alluka Zoldyck', 'Greed', 'Wrath', 'Pride',
], 'epica');
downgrade([
  'Asuma Sarutobi', 'Smoker', 'Queen', 'Arlong', 'Kefla', 'Bardock', 'Champa',
  'Vados', 'Granolah', 'Super 17', 'Baby', 'Gyutaro', 'Hantengu',
  'Kagaya Ubuyashiki', 'Michikatsu Tsugikuni', 'Hanami', 'Yuki Tsukumo',
  'Hajime Kashimo', 'Naoya Zenin', 'Naobito Zenin', 'Uraume', 'Higuruma Hiromi',
  'Ryu Ishigori', 'Eren Kruger', 'Karl Fritz', 'Mike Zacharias',
  'Bertolt Hoover', 'Sasori', 'Kisame Hoshigaki', 'Crocodile',
], 'rara');
downgrade([
  'Shino Aburame', 'Kankuro', 'Temari', 'Kushina Uzumaki', 'Konan', 'Hidan',
  'Kakuzu', 'Zabuza Momochi', 'Haku', 'Yamato', 'Perona', 'Moria', 'Vivi',
  'Koby', 'Tashigi', 'Sugar', 'Bon Clay', 'Toppo', 'Dyspo', 'Cabba',
  'Caulifla', 'Kale', 'Raditz', 'Dabura', 'Supreme Kai', 'Android 16',
  'King Kai', 'Rui', 'Enmu', 'Daki',
], 'comun');

// 3) bloco extra: espécies Pokémon restantes da Gen 1 + menores de OP/Naruto/DB/Bleach.
const EXTRA = [
  ["Farfetch'd", 'Pokémon', 'comun', 110], ['Doduo', 'Pokémon', 'comun', 90],
  ['Dodrio', 'Pokémon', 'rara', 260], ['Seel', 'Pokémon', 'comun', 90],
  ['Dewgong', 'Pokémon', 'rara', 260], ['Grimer', 'Pokémon', 'comun', 90],
  ['Muk', 'Pokémon', 'rara', 260], ['Shellder', 'Pokémon', 'comun', 90],
  ['Cloyster', 'Pokémon', 'rara', 260], ['Gastly', 'Pokémon', 'comun', 90],
  ['Haunter', 'Pokémon', 'comun', 110], ['Onix', 'Pokémon', 'rara', 260],
  ['Drowzee', 'Pokémon', 'comun', 90], ['Hypno', 'Pokémon', 'rara', 260],
  ['Krabby', 'Pokémon', 'comun', 90], ['Kingler', 'Pokémon', 'rara', 260],
  ['Voltorb', 'Pokémon', 'comun', 90], ['Electrode', 'Pokémon', 'rara', 260],
  ['Exeggcute', 'Pokémon', 'comun', 90], ['Exeggutor', 'Pokémon', 'rara', 260],
  ['Cubone', 'Pokémon', 'comun', 100], ['Marowak', 'Pokémon', 'rara', 260],
  ['Hitmonlee', 'Pokémon', 'rara', 260], ['Hitmonchan', 'Pokémon', 'rara', 260],
  ['Lickitung', 'Pokémon', 'comun', 110], ['Koffing', 'Pokémon', 'comun', 90],
  ['Weezing', 'Pokémon', 'rara', 260], ['Rhyhorn', 'Pokémon', 'comun', 100],
  ['Rhydon', 'Pokémon', 'epica', 900], ['Chansey', 'Pokémon', 'rara', 280],
  ['Tangela', 'Pokémon', 'comun', 110], ['Kangaskhan', 'Pokémon', 'epica', 900],
  ['Horsea', 'Pokémon', 'comun', 90], ['Seadra', 'Pokémon', 'comun', 110],
  ['Goldeen', 'Pokémon', 'comun', 90], ['Seaking', 'Pokémon', 'comun', 110],
  ['Staryu', 'Pokémon', 'comun', 100], ['Starmie', 'Pokémon', 'rara', 280],
  ['Mr. Mime', 'Pokémon', 'rara', 260], ['Scyther', 'Pokémon', 'epica', 900],
  ['Jynx', 'Pokémon', 'rara', 260], ['Electabuzz', 'Pokémon', 'rara', 260],
  ['Magmar', 'Pokémon', 'rara', 260], ['Pinsir', 'Pokémon', 'epica', 900],
  ['Tauros', 'Pokémon', 'rara', 280], ['Magikarp', 'Pokémon', 'comun', 80],
  ['Ditto', 'Pokémon', 'rara', 280], ['Porygon', 'Pokémon', 'rara', 280],
  ['Omanyte', 'Pokémon', 'comun', 110], ['Omastar', 'Pokémon', 'rara', 280],
  ['Kabuto', 'Pokémon', 'comun', 110], ['Kabutops', 'Pokémon', 'epica', 900],
  ['Aerodactyl', 'Pokémon', 'epica', 900], ['Articuno', 'Pokémon', 'legendaria', 3000],
  ['Zapdos', 'Pokémon', 'legendaria', 3000], ['Moltres', 'Pokémon', 'legendaria', 3000],
  ['Dratini', 'Pokémon', 'comun', 120], ['Dragonair', 'Pokémon', 'rara', 280],
  ['Chess', 'One Piece', 'comun', 90], ['Kuromarimo', 'One Piece', 'comun', 90],
  ['Fullbody', 'One Piece', 'comun', 90], ['Pearl', 'One Piece', 'comun', 100],
  ['Fukaboshi', 'One Piece', 'comun', 120], ['Caribou', 'One Piece', 'comun', 120],
  ['Jora', 'One Piece', 'comun', 100], ['Lao G', 'One Piece', 'comun', 120],
  ['Dellinger', 'One Piece', 'comun', 120], ['Machvise', 'One Piece', 'comun', 120],
  ['Rebecca', 'One Piece', 'comun', 140], ['Kyros', 'One Piece', 'rara', 280],
  ['Viola', 'One Piece', 'rara', 260], ['Fisher Tiger', 'One Piece', 'epica', 900],
  ['Zeo', 'One Piece', 'comun', 90], ['Ikaros Much', 'One Piece', 'comun', 90],
  ['Dosun', 'One Piece', 'comun', 90], ['Daruma', 'One Piece', 'comun', 80],
  ['Hyouzou', 'One Piece', 'comun', 100], ['Vander Decken IX', 'One Piece', 'rara', 260],
  ['Coribou', 'One Piece', 'comun', 100], ['Cavendish', 'One Piece', 'rara', 300],
  ['Bartolomeo', 'One Piece', 'rara', 320], ['Don Chinjao', 'One Piece', 'rara', 260],
  ['Hajrudin', 'One Piece', 'comun', 140], ['Ideo', 'One Piece', 'comun', 120],
  ['Leo', 'One Piece', 'comun', 100], ['Mansherry', 'One Piece', 'comun', 110],
  ['Inuarashi', 'One Piece', 'rara', 260], ['Nekomamushi', 'One Piece', 'rara', 260],
  ['Pedro', 'One Piece', 'rara', 280], ['Kanjuro', 'One Piece', 'rara', 280],
  ['Raizo', 'One Piece', 'comun', 120], ['Momonosuke', 'One Piece', 'comun', 140],
  ['Sentomaru', 'One Piece', 'rara', 280], ['Hannyabal', 'One Piece', 'comun', 120],
  ['Shiryu', 'One Piece', 'epica', 1100], ['Jesus Burgess', 'One Piece', 'rara', 280],
  ['Tazuna', 'Naruto', 'comun', 80], ['Inari', 'Naruto', 'comun', 80],
  ['Tsunami', 'Naruto', 'comun', 90], ['Gato', 'Naruto', 'comun', 90],
  ['Yashamaru', 'Naruto', 'comun', 110], ['Karura', 'Naruto', 'comun', 100],
  ['Rasa', 'Naruto', 'epica', 850], ['Yagura', 'Naruto', 'epica', 850],
  ['Utakata', 'Naruto', 'rara', 280], ['Han', 'Naruto', 'rara', 260],
  ['Roshi', 'Naruto', 'rara', 260], ['Yugito Nii', 'Naruto', 'rara', 280],
  ['Mei Terumi', 'Naruto', 'epica', 900], ['Ao', 'Naruto', 'rara', 260],
  ['Chojuro', 'Naruto', 'rara', 280], ['Darui', 'Naruto', 'epica', 900],
  ['C', 'Naruto', 'comun', 110], ['Mabui', 'Naruto', 'comun', 110],
  ['Samui', 'Naruto', 'rara', 260], ['Atsui', 'Naruto', 'comun', 120],
  ['Karui', 'Naruto', 'comun', 120], ['Omoi', 'Naruto', 'comun', 120],
  ['Oolong', 'Dragon Ball', 'comun', 90], ['Puar', 'Dragon Ball', 'comun', 80],
  ['Bra', 'Dragon Ball', 'comun', 110], ['Marron', 'Dragon Ball', 'comun', 100],
  ['Garlic Jr.', 'Dragon Ball', 'rara', 260], ['Dr. Gero', 'Dragon Ball', 'rara', 280],
  ['Grand Kai', 'Dragon Ball', 'comun', 130], ['Giru', 'Dragon Ball', 'comun', 90],
  ['Ledgic', 'Dragon Ball', 'comun', 110],
  ['Chizuru Honsho', 'Bleach', 'comun', 100], ['Kanae Katagiri', 'Bleach', 'comun', 110],
  ['Ryunosuke Yuki', 'Bleach', 'comun', 100], ['Shino Madarame', 'Bleach', 'comun', 100],
];
const out = [...dedup, ...EXTRA.filter(([n]) => !seen.has(n))];
fs.writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`);
const c = { comun: 0, rara: 0, epica: 0, legendaria: 0, mitica: 0 };
for (const [, , r] of out) c[r]++;
console.log('total novos:', out.length, 'distribuicao:', c,
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, `${(100 * v / out.length).toFixed(1)}%`])));
