/**
 * Fidelidad FMA — rodada urgente 2026-12-24:
 * - /menu con las secciones del menú web del FMA (mismo orden y nombres).
 * - Reacción ⏳ estilo FMA en los comandos largos (sin texto de estado).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAllCommands, listCommands } from '../src/commands';
import {
  buildMenuCompact,
  buildMenuSection,
  buildMenuCategory,
  findFmaSection,
  fmaSectionCommands,
  FMA_MENU_SECTIONS,
  MENU_META_COMMANDS,
} from '../src/commands/general';
import { panelBase } from '../src/commands/cartas';
import { reactWorking, reactDone, reactError, messageText } from '../src/commands/helpers';
import type { CommandContext } from '../src/types';

const FMA_SECTION_NAMES = [
  'Juegos en el chat',
  'Minijuegos rápidos',
  'La Torre',
  'Arcade 3D',
  'Cartas anime',
  'Aldea de cartas',
  'Dinero rápido',
  'Perfil y objetos',
  'Ciudad Neón',
  'Banco y mercado',
  'Robos y policía',
  'Casino',
  'Gacha',
  'Perfil',
  'Stickers',
  'Editar vídeo y audio',
  'Descargas y herramientas',
  'Grupo y participantes',
  'Interacciones',
  'Control',
  'Moderación',
  'Organización',
  'Tu propio bot',
];

test('fidelidad-fma: /menu lista las 23 secciones del FMA en su orden', () => {
  registerAllCommands();
  assert.deepEqual(
    FMA_MENU_SECTIONS.map((s) => s.name),
    FMA_SECTION_NAMES,
  );
  const text = buildMenuCompact('/');
  assert.match(text, /CHAKA BOT.*309 comandos/);
  // Orden por líneas (no por indexOf: "Perfil" es substring de "Perfil y objetos").
  const lines = text.split('\n');
  let lastLine = -1;
  for (const name of FMA_SECTION_NAMES) {
    const idx = lines.findIndex((l) => l.includes(`${name} (`));
    assert.ok(idx > lastLine, `${name} debe aparecer en orden en el menú`);
    lastLine = idx;
  }
  // Marcas del FMA: grupos y admins donde la página las pone.
  assert.match(text, /Cartas anime \(9\) · grupos/);
  assert.match(text, /Control \(\d+\) · admins/);
  assert.match(text, /Moderación \(\d+\) · admins/);
  assert.match(text, /Organización \(\d+\) · admins/);
});

test('fidelidad-fma: cada comando vive en UNA sola sección (+ 5 de meta)', () => {
  registerAllCommands();
  const all = listCommands().map((c) => c.name);
  const seen = new Map<string, string>();
  const registered = new Set(all);
  for (const section of FMA_MENU_SECTIONS) {
    for (const name of fmaSectionCommands(section)) {
      // Estricto: ningún nombre muerto en las listas (la auditoría
      // enxuta quitó 14 comandos; si uno vuelve a la lista sin existir,
      // el test lo caza aquí, no lo esconde).
      assert.ok(registered.has(name), `/${name} está en ${section.name} pero no existe en el registro`);
      assert.ok(!seen.has(name), `/${name} está en ${seen.get(name)} y en ${section.name}`);
      seen.set(name, section.name);
    }
  }
  for (const name of MENU_META_COMMANDS) {
    assert.ok(!seen.has(name), `/${name} (meta) no debe estar en ninguna sección`);
    seen.set(name, '(meta)');
  }
  assert.equal(seen.size, all.length, `secciones+meta: ${seen.size}, comandos: ${all.length}`);
  for (const name of all) assert.ok(seen.has(name), `/${name} no está en ninguna sección del menú`);
});

test('fidelidad-fma: vista de sección con la descripción literal del FMA', () => {
  registerAllCommands();
  const cartas = findFmaSection('cartas anime');
  assert.ok(cartas);
  assert.equal(cartas?.name, 'Cartas anime');
  const text = buildMenuSection('/', cartas!, 1);
  assert.match(text, /Saca personajes de anime, colecciónalos y juega en la arena web/);
  assert.match(text, /\/rw — /);
  assert.match(text, /\/c — /);
  // Alias cortos y sin acentos.
  assert.equal(findFmaSection('cartas')?.name, 'Cartas anime');
  assert.equal(findFmaSection('dinero')?.name, 'Dinero rápido');
  assert.equal(findFmaSection('moderacion')?.name, 'Moderación');
  assert.equal(findFmaSection('descargas')?.name, 'Descargas y herramientas');
  assert.equal(findFmaSection('noexiste'), null);
  // Interacciones pagina (98 acciones, 25 por página).
  const inter = findFmaSection('interacciones')!;
  assert.match(buildMenuSection('/', inter, 1), /pág\. 1\/4/);
  assert.match(buildMenuSection('/', inter, 4), /pág\. 4\/4/);
});

test('fidelidad-fma: /menu economia abre la categoría (29 comandos), no una sección FMA', () => {
  registerAllCommands();
  // Sin sección "Economía" en el FMA: su nombre tapaba la categoría y
  // /menu economia solo mostraba /registro. /registro vive ahora en
  // "Dinero rápido".
  assert.equal(findFmaSection('economia'), null);
  assert.equal(findFmaSection('dinero')?.name, 'Dinero rápido');
  assert.match(buildMenuSection('/', findFmaSection('dinero rápido')!, 1), /\/registro — /);
  const cat = buildMenuCategory('/', 'economia', 1);
  assert.ok(cat);
  assert.match(cat!, /economía \(29\)/);
  assert.match(cat!, /\/registro — /);
  assert.match(buildMenuCategory('/', 'economia', 2)!, /pág\. 2\/2/);
  assert.match(buildMenuCategory('/', 'economia', 2)!, /\/trabajar — /);
});

test('fidelidad-fma: /arena usa la URL pública del panel en Render, localhost solo en local', () => {
  const fakeCtx = { config: { panelPort: 3000 } } as unknown as CommandContext;
  const prevRender = process.env.RENDER_EXTERNAL_URL;
  const prevPublic = process.env.PUBLIC_URL;
  try {
    process.env.RENDER_EXTERNAL_URL = 'https://el-jefe-bot.onrender.com/';
    delete process.env.PUBLIC_URL;
    assert.equal(panelBase(fakeCtx), 'https://el-jefe-bot.onrender.com');
    delete process.env.RENDER_EXTERNAL_URL;
    process.env.PUBLIC_URL = 'https://otro.example.com/';
    assert.equal(panelBase(fakeCtx), 'https://otro.example.com');
    delete process.env.PUBLIC_URL;
    assert.equal(panelBase(fakeCtx), 'http://localhost:3000');
  } finally {
    if (prevRender === undefined) delete process.env.RENDER_EXTERNAL_URL;
    else process.env.RENDER_EXTERNAL_URL = prevRender;
    if (prevPublic === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = prevPublic;
  }
});

/** Contexto falso mínimo para probar las reacciones. */
function fakeReactCtx(sent: unknown[], throwing = false): CommandContext {
  return {
    sock: {
      sendMessage: async (_chatId: string, msg: unknown) => {
        if (throwing) throw new Error('socket caído');
        sent.push(msg);
        return {} as never;
      },
    } as unknown as CommandContext['sock'],
    chatId: '123@g.us',
    msg: { key: { id: 'ABC123', remoteJid: '123@g.us', fromMe: false } } as unknown as CommandContext['msg'],
  } as unknown as CommandContext;
}

test('fidelidad-fma: reacción ⏳ al trabajar, quitar al terminar, ❌ al fallar', async () => {
  const sent: unknown[] = [];
  const ctx = fakeReactCtx(sent);
  await reactWorking(ctx);
  assert.deepEqual(sent[0], { react: { text: '⏳', key: { id: 'ABC123', remoteJid: '123@g.us', fromMe: false } } });
  await reactDone(ctx);
  assert.deepEqual((sent[1] as { react: { text: string } }).react.text, '');
  await reactError(ctx);
  assert.deepEqual((sent[2] as { react: { text: string } }).react.text, '❌');
});

test('fidelidad-fma: si la reacción falla, el comando sigue (nunca lanza)', async () => {
  const sent: unknown[] = [];
  const ctx = fakeReactCtx(sent, true);
  await reactWorking(ctx);
  await reactDone(ctx);
  await reactError(ctx);
  assert.equal(sent.length, 0);
});

test('fidelidad-fma: tocar un botón del /play llega al router como el comando (sin tocar el router)', () => {
  const tap = (message: unknown): string =>
    messageText({ key: { id: 'x', remoteJid: '123@g.us' }, message } as never);
  // Respuesta de botón nativo (templateButtonReplyMessage).
  assert.equal(
    tap({ templateButtonReplyMessage: { selectedId: '/ytvideo https://music.youtube.com/watch?v=abc', selectedDisplayText: '🎬 Video' } }),
    '/ytvideo https://music.youtube.com/watch?v=abc',
  );
  // Respuesta de botones vieja (buttonsResponseMessage).
  assert.equal(
    tap({ buttonsResponseMessage: { selectedButtonId: '/play https://music.youtube.com/watch?v=abc', selectedDisplayText: '🎧 Audio' } }),
    '/play https://music.youtube.com/watch?v=abc',
  );
  // Un mensaje normal sigue igual.
  assert.equal(tap({ conversation: '/play dakiti' }), '/play dakiti');
  assert.equal(tap({ extendedTextMessage: { text: 'hola' } }), 'hola');
});
