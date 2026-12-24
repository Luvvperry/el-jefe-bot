import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAllCommands, listCommands, getCommand, parseCommand, commandCount } from '../src/commands';
import { listCommands as registryList } from '../src/commands/registry';

registerAllCommands();

const EXPECTED_COMMANDS = [
  'menu', 'ayuda', 'ping', 'info', 'estado', 'perfil', 'grupo', 'admins', 'reglas',
  'ia', 'reset', 'traducir', 'resumir', 'transcribir', 'explicar', 'ocr', 'prompts',
  'sticker', 's', 'toimg', 'tomedia', 'stickertexto', 'stickeranimado',
  'audio30', 'stickerconaudio', 'pack',
  'diario',
  'juego', 'dado', 'moneda', '8ball', 'ppt', 'adivinanza', 'ship', 'roast',
  'frase', 'reto', 'meme', 'encuesta', 'apodo', 'tragamonedas', 'slots',
  'activar', 'desactivar', 'bienvenida', 'despedida', 'antispam', 'antilink', 'antiraid', 'autoresp',
  'mute', 'unmute', 'ban', 'warn', 'warnings', 'unwarn', 'setrules', 'mutados',
];

test('todos los comandos del spec están registrados', () => {
  const missing = EXPECTED_COMMANDS.filter((name) => !getCommand(name));
  assert.deepEqual(missing, [], `Comandos faltantes: ${missing.join(', ')}`);
});

test('cada comando tiene handler, descripción y uso', () => {
  for (const cmd of listCommands()) {
    assert.equal(typeof cmd.handler, 'function', `/${cmd.name} sin handler`);
    assert.ok(cmd.description.length > 3, `/${cmd.name} sin descripción`);
    assert.ok(cmd.usage.length > 1, `/${cmd.name} sin uso`);
    assert.ok(cmd.category, `/${cmd.name} sin categoría`);
  }
});

test('no hay comandos duplicados en el registro', () => {
  const names = listCommands().map((c) => c.name);
  assert.equal(new Set(names).size, names.length, 'Nombres de comando duplicados');
});

test('el registro coincide con la lista pública', () => {
  assert.equal(commandCount(), registryList().length);
  // 58 comandos únicos (la lista EXPECTED incluye 3 alias: s, stickerconaudio, slots).
  assert.ok(commandCount() >= 55, `Solo ${commandCount()} comandos únicos`);
});

test('parseCommand: prefijo, nombre, args y texto', () => {
  assert.deepEqual(parseCommand('/ia hola wey', '/'), { name: 'ia', args: ['hola', 'wey'], text: 'hola wey' });
  assert.deepEqual(parseCommand('/dado', '/'), { name: 'dado', args: [], text: '' });
  assert.equal(parseCommand('hola grupo', '/'), null);
  assert.equal(parseCommand('/', '/'), null);
  assert.equal(parseCommand('/8ball ¿qué pasa?', '/')?.name, '8ball');
});

test('alias /s resuelve a /sticker (y /rank ya no existe: /top fue removido, queda /ranking)', () => {
  assert.equal(getCommand('s')?.name, 'sticker');
  assert.equal(getCommand('rank'), undefined);
  assert.equal(getCommand('top'), undefined);
  assert.equal(getCommand('stickerconaudio')?.name, 'audio30');
});
