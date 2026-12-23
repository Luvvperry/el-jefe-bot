/**
 * Catálogo local de personajes anime para el sistema de cartas/gacha.
 *
 * Fuente: nombres, series y popularidad de personajes conocidos. Los valores
 * en créditos son del balance interno de EL JEFE (no hay precio oficial).
 * NO depende de ninguna API externa: todo está en este archivo.
 *
 * Imágenes: cada personaje tiene su arte oficial en
 * `src/data/character-images.json` (mapa nombre → URL de imagen, buscado en
 * los wikis de Fandom; ver `scripts/fetch-character-images.mjs`). El render
 * (`src/cards/render.ts`) descarga el arte bajo demanda con cache en disco
 * (`data/card-art-cache/`, fuera de git) y compone la carta con sharp; si
 * no hay URL o la descarga falla, usa un fallback visual por rareza.
 */

export type Rarity = 'comun' | 'rara' | 'epica' | 'legendaria' | 'mitica';

export interface CharacterDef {
  id: string;
  name: string;
  series: string;
  rarity: Rarity;
  /** Valor base en créditos (nivel 1, 1 estrella). */
  baseValue: number;
}

export const RARITY_META: Record<Rarity, { label: string; emoji: string; weight: number; stars: number; bg: [string, string] }> = {
  comun: { label: 'Común', emoji: '⚪', weight: 55, stars: 1, bg: ['#3a3f4a', '#23262e'] },
  rara: { label: 'Rara', emoji: '🔵', weight: 25, stars: 2, bg: ['#1d4ed8', '#0f2a6b'] },
  epica: { label: 'Épica', emoji: '🟣', weight: 12, stars: 3, bg: ['#7c3aed', '#3b0764'] },
  legendaria: { label: 'Legendaria', emoji: '🟡', weight: 6, stars: 4, bg: ['#d97706', '#78350f'] },
  mitica: { label: 'Mítica', emoji: '🔴', weight: 2, stars: 5, bg: ['#dc2626', '#450a0a'] },
};

/** [nombre, serie, rareza, valor base] — 200 personajes. */
const RAW: [string, string, Rarity, number][] = [
  // ---- Naruto (20) ----
  ['Naruto Uzumaki', 'Naruto', 'legendaria', 3500],
  ['Sasuke Uchiha', 'Naruto', 'legendaria', 3400],
  ['Sakura Haruno', 'Naruto', 'rara', 350],
  ['Kakashi Hatake', 'Naruto', 'epica', 1200],
  ['Hinata Hyuga', 'Naruto', 'rara', 300],
  ['Itachi Uchiha', 'Naruto', 'mitica', 9000],
  ['Madara Uchiha', 'Naruto', 'mitica', 10000],
  ['Jiraiya', 'Naruto', 'epica', 1100],
  ['Minato Namikaze', 'Naruto', 'legendaria', 3000],
  ['Obito Uchiha', 'Naruto', 'epica', 1300],
  ['Gaara', 'Naruto', 'epica', 1000],
  ['Rock Lee', 'Naruto', 'rara', 280],
  ['Shikamaru Nara', 'Naruto', 'rara', 320],
  ['Tsunade', 'Naruto', 'epica', 950],
  ['Orochimaru', 'Naruto', 'epica', 900],
  ['Kurama', 'Naruto', 'legendaria', 4500],
  ['Boruto Uzumaki', 'Naruto', 'rara', 400],
  ['Sarada Uchiha', 'Naruto', 'rara', 380],
  ['Choji Akimichi', 'Naruto', 'comun', 120],
  ['Ino Yamanaka', 'Naruto', 'comun', 130],
  // ---- One Piece (20) ----
  ['Monkey D. Luffy', 'One Piece', 'legendaria', 4000],
  ['Roronoa Zoro', 'One Piece', 'epica', 1400],
  ['Nami', 'One Piece', 'rara', 350],
  ['Sanji', 'One Piece', 'epica', 1100],
  ['Usopp', 'One Piece', 'comun', 150],
  ['Tony Tony Chopper', 'One Piece', 'rara', 300],
  ['Nico Robin', 'One Piece', 'epica', 900],
  ['Franky', 'One Piece', 'rara', 320],
  ['Brook', 'One Piece', 'rara', 280],
  ['Jinbe', 'One Piece', 'epica', 850],
  ['Portgas D. Ace', 'One Piece', 'legendaria', 2800],
  ['Shanks', 'One Piece', 'mitica', 9500],
  ['Dracule Mihawk', 'One Piece', 'legendaria', 3200],
  ['Trafalgar Law', 'One Piece', 'epica', 1300],
  ['Kaido', 'One Piece', 'mitica', 11000],
  ['Big Mom', 'One Piece', 'legendaria', 4200],
  ['Buggy', 'One Piece', 'comun', 100],
  ['Boa Hancock', 'One Piece', 'epica', 1000],
  ['Sabo', 'One Piece', 'epica', 1200],
  ['Monkey D. Garp', 'One Piece', 'legendaria', 2600],
  // ---- Dragon Ball (20) ----
  ['Goku', 'Dragon Ball', 'mitica', 12000],
  ['Vegeta', 'Dragon Ball', 'legendaria', 4200],
  ['Gohan', 'Dragon Ball', 'epica', 1300],
  ['Piccolo', 'Dragon Ball', 'epica', 1000],
  ['Krillin', 'Dragon Ball', 'comun', 140],
  ['Bulma', 'Dragon Ball', 'rara', 250],
  ['Trunks', 'Dragon Ball', 'epica', 1100],
  ['Frieza', 'Dragon Ball', 'legendaria', 3800],
  ['Cell', 'Dragon Ball', 'legendaria', 3000],
  ['Majin Buu', 'Dragon Ball', 'epica', 1400],
  ['Beerus', 'Dragon Ball', 'mitica', 13000],
  ['Whis', 'Dragon Ball', 'mitica', 14000],
  ['Broly', 'Dragon Ball', 'legendaria', 4500],
  ['Androide 18', 'Dragon Ball', 'rara', 400],
  ['Jiren', 'Dragon Ball', 'legendaria', 4800],
  ['Goku Black', 'Dragon Ball', 'epica', 1500],
  ['Maestro Roshi', 'Dragon Ball', 'comun', 160],
  ['Yamcha', 'Dragon Ball', 'comun', 90],
  ['Tien', 'Dragon Ball', 'comun', 130],
  ['Chiaotzu', 'Dragon Ball', 'comun', 80],
  // ---- Demon Slayer (20) ----
  ['Tanjiro Kamado', 'Demon Slayer', 'epica', 1200],
  ['Nezuko Kamado', 'Demon Slayer', 'epica', 1300],
  ['Zenitsu Agatsuma', 'Demon Slayer', 'rara', 350],
  ['Inosuke Hashibira', 'Demon Slayer', 'rara', 320],
  ['Kyojuro Rengoku', 'Demon Slayer', 'legendaria', 2600],
  ['Giyu Tomioka', 'Demon Slayer', 'epica', 1100],
  ['Shinobu Kocho', 'Demon Slayer', 'rara', 380],
  ['Muzan Kibutsuji', 'Demon Slayer', 'mitica', 10000],
  ['Mitsuri Kanroji', 'Demon Slayer', 'epica', 900],
  ['Muichiro Tokito', 'Demon Slayer', 'epica', 950],
  ['Sanemi Shinazugawa', 'Demon Slayer', 'epica', 1000],
  ['Obanai Iguro', 'Demon Slayer', 'rara', 420],
  ['Kanao Tsuyuri', 'Demon Slayer', 'rara', 300],
  ['Genya Shinazugawa', 'Demon Slayer', 'comun', 150],
  ['Akaza', 'Demon Slayer', 'legendaria', 2800],
  ['Doma', 'Demon Slayer', 'epica', 1400],
  ['Kokushibo', 'Demon Slayer', 'legendaria', 3200],
  ['Sakonji Urokodaki', 'Demon Slayer', 'comun', 140],
  ['Tamayo', 'Demon Slayer', 'rara', 280],
  ['Yoriichi Tsugikuni', 'Demon Slayer', 'mitica', 15000],
  // ---- Jujutsu Kaisen (20) ----
  ['Yuji Itadori', 'Jujutsu Kaisen', 'epica', 1100],
  ['Megumi Fushiguro', 'Jujutsu Kaisen', 'rara', 400],
  ['Nobara Kugisaki', 'Jujutsu Kaisen', 'rara', 350],
  ['Satoru Gojo', 'Jujutsu Kaisen', 'mitica', 11000],
  ['Ryomen Sukuna', 'Jujutsu Kaisen', 'mitica', 12000],
  ['Kento Nanami', 'Jujutsu Kaisen', 'epica', 900],
  ['Maki Zenin', 'Jujutsu Kaisen', 'epica', 850],
  ['Toge Inumaki', 'Jujutsu Kaisen', 'rara', 380],
  ['Yuta Okkotsu', 'Jujutsu Kaisen', 'legendaria', 3000],
  ['Suguru Geto', 'Jujutsu Kaisen', 'epica', 1200],
  ['Toji Fushiguro', 'Jujutsu Kaisen', 'legendaria', 2800],
  ['Mahito', 'Jujutsu Kaisen', 'epica', 1300],
  ['Panda', 'Jujutsu Kaisen', 'comun', 150],
  ['Choso', 'Jujutsu Kaisen', 'rara', 420],
  ['Mei Mei', 'Jujutsu Kaisen', 'rara', 360],
  ['Kenjaku', 'Jujutsu Kaisen', 'legendaria', 3400],
  ['Shoko Ieiri', 'Jujutsu Kaisen', 'comun', 120],
  ['Utahime Iori', 'Jujutsu Kaisen', 'comun', 130],
  ['Aoi Todo', 'Jujutsu Kaisen', 'epica', 800],
  ['Jogo', 'Jujutsu Kaisen', 'epica', 900],
  // ---- Attack on Titan (20) ----
  ['Eren Yeager', 'Attack on Titan', 'legendaria', 3600],
  ['Mikasa Ackerman', 'Attack on Titan', 'epica', 1300],
  ['Armin Arlert', 'Attack on Titan', 'rara', 380],
  ['Levi Ackerman', 'Attack on Titan', 'legendaria', 3200],
  ['Erwin Smith', 'Attack on Titan', 'epica', 1000],
  ['Historia Reiss', 'Attack on Titan', 'rara', 300],
  ['Sasha Braus', 'Attack on Titan', 'comun', 150],
  ['Connie Springer', 'Attack on Titan', 'comun', 120],
  ['Jean Kirstein', 'Attack on Titan', 'rara', 280],
  ['Reiner Braun', 'Attack on Titan', 'epica', 1100],
  ['Annie Leonhart', 'Attack on Titan', 'epica', 950],
  ['Zeke Yeager', 'Attack on Titan', 'epica', 1200],
  ['Hange Zoe', 'Attack on Titan', 'rara', 350],
  ['Ymir', 'Attack on Titan', 'comun', 140],
  ['Pieck Finger', 'Attack on Titan', 'rara', 320],
  ['Gabi Braun', 'Attack on Titan', 'comun', 130],
  ['Falco Grice', 'Attack on Titan', 'comun', 110],
  ['Kenny Ackerman', 'Attack on Titan', 'epica', 900],
  ['Grisha Yeager', 'Attack on Titan', 'rara', 300],
  ['Ymir Fritz', 'Attack on Titan', 'mitica', 9000],
  // ---- My Hero Academia (20) ----
  ['Izuku Midoriya', 'My Hero Academia', 'epica', 1200],
  ['Katsuki Bakugo', 'My Hero Academia', 'epica', 1300],
  ['Shoto Todoroki', 'My Hero Academia', 'epica', 1100],
  ['Ochaco Uraraka', 'My Hero Academia', 'rara', 320],
  ['All Might', 'My Hero Academia', 'legendaria', 3800],
  ['Shota Aizawa', 'My Hero Academia', 'epica', 900],
  ['Eijiro Kirishima', 'My Hero Academia', 'rara', 300],
  ['Tenya Iida', 'My Hero Academia', 'rara', 280],
  ['Momo Yaoyorozu', 'My Hero Academia', 'rara', 350],
  ['Kyoka Jiro', 'My Hero Academia', 'comun', 150],
  ['Tsuyu Asui', 'My Hero Academia', 'rara', 260],
  ['Fumikage Tokoyami', 'My Hero Academia', 'rara', 300],
  ['Denki Kaminari', 'My Hero Academia', 'comun', 140],
  ['Tomura Shigaraki', 'My Hero Academia', 'legendaria', 3000],
  ['Dabi', 'My Hero Academia', 'epica', 1200],
  ['Hawks', 'My Hero Academia', 'epica', 1100],
  ['Mirio Togata', 'My Hero Academia', 'epica', 1000],
  ['Endeavor', 'My Hero Academia', 'epica', 1000],
  ['Mina Ashido', 'My Hero Academia', 'comun', 130],
  ['Kai Chisaki', 'My Hero Academia', 'epica', 950],
  // ---- Bleach (20) ----
  ['Ichigo Kurosaki', 'Bleach', 'legendaria', 3400],
  ['Rukia Kuchiki', 'Bleach', 'epica', 1000],
  ['Orihime Inoue', 'Bleach', 'rara', 300],
  ['Yasutora Sado', 'Bleach', 'comun', 150],
  ['Uryu Ishida', 'Bleach', 'epica', 900],
  ['Byakuya Kuchiki', 'Bleach', 'epica', 1200],
  ['Kenpachi Zaraki', 'Bleach', 'legendaria', 3000],
  ['Toshiro Hitsugaya', 'Bleach', 'epica', 1100],
  ['Sosuke Aizen', 'Bleach', 'mitica', 10000],
  ['Yoruichi Shihoin', 'Bleach', 'epica', 1100],
  ['Kisuke Urahara', 'Bleach', 'epica', 1000],
  ['Renji Abarai', 'Bleach', 'rara', 350],
  ['Genryusai Yamamoto', 'Bleach', 'legendaria', 3800],
  ['Gin Ichimaru', 'Bleach', 'epica', 950],
  ['Ulquiorra Cifer', 'Bleach', 'legendaria', 2800],
  ['Grimmjow Jaegerjaquez', 'Bleach', 'epica', 1000],
  ['Nelliel Tu Odelschwanck', 'Bleach', 'rara', 280],
  ['Kon', 'Bleach', 'comun', 90],
  ['Isshin Kurosaki', 'Bleach', 'epica', 850],
  ['Mayuri Kurotsuchi', 'Bleach', 'rara', 320],
  // ---- Death Note + One Punch Man (20) ----
  ['Light Yagami', 'Death Note', 'legendaria', 2800],
  ['L', 'Death Note', 'legendaria', 3000],
  ['Ryuk', 'Death Note', 'mitica', 8500],
  ['Misa Amane', 'Death Note', 'rara', 300],
  ['Near', 'Death Note', 'rara', 280],
  ['Mello', 'Death Note', 'rara', 260],
  ['Rem', 'Death Note', 'epica', 900],
  ['Soichiro Yagami', 'Death Note', 'comun', 120],
  ['Touta Matsuda', 'Death Note', 'comun', 100],
  ['Teru Mikami', 'Death Note', 'epica', 800],
  ['Saitama', 'One Punch Man', 'mitica', 15000],
  ['Genos', 'One Punch Man', 'epica', 1200],
  ['King', 'One Punch Man', 'legendaria', 2600],
  ['Garou', 'One Punch Man', 'legendaria', 3200],
  ['Tatsumaki', 'One Punch Man', 'legendaria', 3000],
  ['Fubuki', 'One Punch Man', 'epica', 900],
  ['Boros', 'One Punch Man', 'legendaria', 3400],
  ['Bang', 'One Punch Man', 'epica', 1000],
  ['Metal Bat', 'One Punch Man', 'rara', 350],
  ['Watchdog Man', 'One Punch Man', 'epica', 800],
  // ---- Hunter x Hunter + Fullmetal + Chainsaw + varios (20) ----
  ['Gon Freecss', 'Hunter x Hunter', 'epica', 1100],
  ['Killua Zoldyck', 'Hunter x Hunter', 'epica', 1200],
  ['Kurapika', 'Hunter x Hunter', 'epica', 1000],
  ['Leorio Paradinight', 'Hunter x Hunter', 'comun', 150],
  ['Hisoka Morow', 'Hunter x Hunter', 'legendaria', 3200],
  ['Chrollo Lucilfer', 'Hunter x Hunter', 'legendaria', 3000],
  ['Isaac Netero', 'Hunter x Hunter', 'mitica', 9500],
  ['Meruem', 'Hunter x Hunter', 'mitica', 11000],
  ['Edward Elric', 'Fullmetal Alchemist', 'epica', 1300],
  ['Alphonse Elric', 'Fullmetal Alchemist', 'epica', 1100],
  ['Roy Mustang', 'Fullmetal Alchemist', 'legendaria', 2600],
  ['Winry Rockbell', 'Fullmetal Alchemist', 'comun', 150],
  ['Scar', 'Fullmetal Alchemist', 'epica', 1000],
  ['Father', 'Fullmetal Alchemist', 'mitica', 9000],
  ['Denji', 'Chainsaw Man', 'epica', 1100],
  ['Power', 'Chainsaw Man', 'epica', 1000],
  ['Makima', 'Chainsaw Man', 'mitica', 10000],
  ['Pochita', 'Chainsaw Man', 'legendaria', 3000],
  ['Frieren', 'Frieren', 'legendaria', 3200],
  ['Sung Jinwoo', 'Solo Leveling', 'mitica', 12000],
];

export const CHARACTERS: CharacterDef[] = RAW.map(([name, series, rarity, baseValue], i) => ({
  id: `ch${String(i + 1).padStart(3, '0')}`,
  name,
  series,
  rarity,
  baseValue,
}));

/** Normaliza un nombre para búsquedas (sin acentos, minúsculas). */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Sorteo ponderado por rareza (común 55%, rara 25%, épica 12%, legendaria 6%, mítica 2%). */
export function randomCharacter(rng: () => number = Math.random): CharacterDef {
  const roll = rng() * 100;
  let acc = 0;
  let target: Rarity = 'comun';
  for (const r of ['comun', 'rara', 'epica', 'legendaria', 'mitica'] as Rarity[]) {
    acc += RARITY_META[r].weight;
    if (roll < acc) {
      target = r;
      break;
    }
  }
  const pool = CHARACTERS.filter((c) => c.rarity === target);
  return pool[Math.floor(rng() * pool.length)];
}

/** Valor actual de una carta según su nivel (nivel 1 = valor base). */
export function cardValue(baseValue: number, level: number): number {
  return Math.round(baseValue * (1 + 0.15 * (level - 1)));
}

/** Nivel máximo de una carta. Al llegar aquí ya no sube con /mejorar: solo /despertar le sube estrellas. */
export const CARD_MAX_LEVEL = 50;

/** Despertares máximos por carta (cada uno +1 estrella). */
export const MAX_AWAKENINGS = 3;

/** Tope absoluto de estrellas (5 por nivel + 3 despertares). */
export const CARD_MAX_STARS = 8;

/** Estrellas de una carta: base de rareza +1 cada 5 niveles, tope 5. */
export function cardStars(rarity: Rarity, level: number): number {
  return Math.min(5, RARITY_META[rarity].stars + Math.floor(level / 5));
}
