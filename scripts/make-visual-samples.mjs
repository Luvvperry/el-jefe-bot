/**
 * Genera muestras de las tarjetas visuales (src/media/visual.ts) en
 * /home/hatch/tmp/visual-samples/ para revisión visual.
 * Uso: npm run build && node scripts/make-visual-samples.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  renderMenuBanner,
  renderProfileCard,
  renderBankCard,
  renderResultCard,
  renderSlots,
  renderBlackjack,
  renderHangman,
  renderWelcome,
  renderDuel,
} from '../dist/src/media/visual.js';

const outDir = '/home/hatch/tmp/visual-samples';
fs.mkdirSync(outDir, { recursive: true });

const write = (name, buf) => {
  const f = path.join(outDir, name);
  fs.writeFileSync(f, buf);
  console.log(name, buf.length, 'bytes');
};

const chips = [
  'economía (30)', 'cartas (12)', 'juegos (35)', 'interacciones (98)',
  'general (14)', 'ia (8)', 'stickers (10)', 'social (22)',
  'admin (49)', 'música (6)', 'descargas (9)', 'utilidades (18)', 'policía (12)',
];

await write('menu-banner.png', await renderMenuBanner(323, chips));

await write(
  'profile-card.png',
  await renderProfileCard({
    name: 'Compa Test',
    level: 12,
    xp: 1234,
    xpForNextLevel: 2000,
    xpIntoLevel: 234,
    credits: 5678,
    rank: 3,
    warns: 0,
    achievements: ['primero', 'rico', 'jugador'],
    bio: 'Soy el jefe del grupo, sin discusión.',
    color: '#F9A825',
    background: 'atardecer',
    avatar: null,
    bgImage: null,
  }),
);

await write(
  'profile-card-long.png',
  await renderProfileCard({
    name: 'UnNombreMuyLargoDeUsuarioQueNoCabeEnLaTarjeta',
    level: 1,
    xp: 5,
    xpForNextLevel: 100,
    xpIntoLevel: 5,
    credits: 0,
    rank: null,
    warns: 2,
    achievements: [],
    bio: 'Una bio larguísima que tampoco cabe y tiene que cortarse sola sin romper el diseño de la tarjeta de perfil.',
    color: null,
    background: null,
    avatar: null,
    bgImage: null,
  }),
);

await write('bank-card.png', await renderBankCard({ name: 'Compa Test', wallet: 1250, vault: 5000, total: 6250 }));
await write(
  'result-win.png',
  await renderResultCard({ title: '¡GANASTE!', subtitle: 'salió cara · apostaste cara', amount: 100, balance: 650, outcome: 'win' }),
);
await write(
  'result-lose.png',
  await renderResultCard({ title: 'PERDISTE', subtitle: 'salió cruz · apostaste cara', amount: -50, balance: 450, outcome: 'lose' }),
);
await write('slots-jackpot.png', await renderSlots(['💎', '💎', '💎'], 'jackpot', 50, 250, 800));
await write('slots-lose.png', await renderSlots(['🍒', '🍋', '🍇'], 'lose', 50, 0, 750));
await write('blackjack-start.png', await renderBlackjack({ player: [0, 25], dealer: [13, 51], hideHole: true }));
await write('blackjack-final.png', await renderBlackjack({ player: [0, 25, 8], dealer: [13, 51], hideHole: false }));
await write('hangman-0.png', await renderHangman({ word: 'tacos', guessed: [], wrong: 0, startedBy: 'x' }));
await write('hangman-3.png', await renderHangman({ word: 'tacos', guessed: ['a', 'e', 'o'], wrong: 3, startedBy: 'x' }));
await write('hangman-6.png', await renderHangman({ word: 'tacos', guessed: ['a', 'e', 'o', 'i', 'u', 'x'], wrong: 6, startedBy: 'x' }));
await write(
  'welcome.png',
  await renderWelcome({ name: '5210000000101', groupName: 'Grupo de Prueba', memberCount: 42, kind: 'welcome', avatar: null }),
);
await write(
  'goodbye.png',
  await renderWelcome({ name: '5210000000101', groupName: 'Grupo de Prueba', memberCount: 41, kind: 'goodbye', avatar: null }),
);
await write(
  'duel.png',
  await renderDuel({ names: ['@5210000000101', '@5210000000102'], hp: [87, 34], pot: 200, turnName: '@5210000000102' }),
);

console.log('listo en', outDir);
void fileURLToPath;
