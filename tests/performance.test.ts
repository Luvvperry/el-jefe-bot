import test from 'node:test';
import assert from 'node:assert/strict';
import type { WAMessage } from '@whiskeysockets/baileys';
import { WAMessageStubType } from '@whiskeysockets/baileys';
import { createMessageDispatcher } from '../src/bot/dispatcher';
import { recordDecryptFailure, getDecryptStats } from '../src/bot/decrypt-diag';
import type { RouterDeps } from '../src/events/message';

const DEPS = {} as unknown as RouterDeps;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const uniq = (tag: string) => `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function fakeMsg(chatId: string, id = `m-${Math.random().toString(36).slice(2, 8)}`): WAMessage {
  return {
    key: { remoteJid: chatId, id, fromMe: false },
    message: { conversation: 'hola' },
  } as unknown as WAMessage;
}

function fakeCiphertextStub(chatId: string, error: string): WAMessage {
  return {
    key: { remoteJid: chatId, id: `stub-${Math.random().toString(36).slice(2, 8)}`, fromMe: false },
    messageStubType: WAMessageStubType.CIPHERTEXT,
    messageStubParameters: [error],
  } as unknown as WAMessage;
}

async function waitForDrain(d: { activeCount(): number; pendingCount(): number }, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (d.activeCount() === 0 && d.pendingCount() === 0) return;
    await sleep(10);
  }
  throw new Error(`el dispatcher no se vació en ${timeoutMs}ms (active=${d.activeCount()}, pending=${d.pendingCount()})`);
}

function groupCount(stats: ReturnType<typeof getDecryptStats>, groupId: string): number {
  return stats.byGroup.find((g) => g.groupId === groupId)?.count ?? 0;
}

test('performance: mensagens de chats diferentes rodam em paralelo', async () => {
  const starts: Record<string, number> = {};
  const ends: Record<string, number> = {};
  const d = createMessageDispatcher({
    maxConcurrent: 4,
    handle: async (_deps, msg) => {
      const chat = msg.key.remoteJid as string;
      starts[chat] = Date.now();
      await sleep(400);
      ends[chat] = Date.now();
    },
  });
  const t0 = Date.now();
  d.dispatch(DEPS, fakeMsg('111111@g.us'));
  d.dispatch(DEPS, fakeMsg('222222@g.us'));
  await waitForDrain(d);
  const elapsed = Date.now() - t0;
  // Sequencial seriam ~800 ms; em paralelo, ~400 ms.
  assert.ok(elapsed < 700, `dois handlers lentos em chats diferentes deveriam rodar em paralelo, levaram ${elapsed}ms`);
  // Sobreposição real: o segundo começou antes do primeiro terminar.
  assert.ok(Math.max(starts['111111@g.us'], starts['222222@g.us']) < Math.min(ends['111111@g.us'], ends['222222@g.us']), 'os handlers deveriam se sobrepor no tempo');
});

test('performance: mensagens do mesmo chat mantêm a ordem', async () => {
  const events: { id: string; at: number; kind: 'start' | 'end' }[] = [];
  const d = createMessageDispatcher({
    maxConcurrent: 4,
    handle: async (_deps, msg) => {
      const id = msg.key.id as string;
      events.push({ id, at: Date.now(), kind: 'start' });
      await sleep(200);
      events.push({ id, at: Date.now(), kind: 'end' });
    },
  });
  const chat = '333333@g.us';
  d.dispatch(DEPS, fakeMsg(chat, 'primeira'));
  d.dispatch(DEPS, fakeMsg(chat, 'segunda'));
  await waitForDrain(d);
  const startOrder = events.filter((e) => e.kind === 'start').map((e) => e.id);
  assert.deepEqual(startOrder, ['primeira', 'segunda'], 'o mesmo chat deve processar em ordem de chegada');
  const endPrimeira = events.find((e) => e.id === 'primeira' && e.kind === 'end')!.at;
  const startSegunda = events.find((e) => e.id === 'segunda' && e.kind === 'start')!.at;
  assert.ok(startSegunda >= endPrimeira, 'a segunda mensagem do chat só pode começar depois que a primeira termina');
});

test('performance: composing antes do trabalho e paused depois', async () => {
  const presence: { phase: 'composing' | 'paused'; chatId: string; at: number }[] = [];
  let handlerStart = 0;
  let handlerEnd = 0;
  const d = createMessageDispatcher({
    handle: async () => {
      handlerStart = Date.now();
      await sleep(150);
      handlerEnd = Date.now();
    },
    composing: (chatId) => presence.push({ phase: 'composing', chatId, at: Date.now() }),
    composingDone: (chatId) => presence.push({ phase: 'paused', chatId, at: Date.now() }),
  });
  d.dispatch(DEPS, fakeMsg('444444@g.us'));
  await waitForDrain(d);
  assert.equal(presence.length, 2, `deveria haver composing + paused, houve: ${JSON.stringify(presence)}`);
  assert.equal(presence[0].phase, 'composing');
  assert.equal(presence[0].chatId, '444444@g.us');
  assert.ok(presence[0].at <= handlerStart, 'composing deve acontecer antes do handler começar');
  assert.equal(presence[1].phase, 'paused');
  assert.ok(presence[1].at >= handlerEnd, 'paused deve acontecer depois do handler terminar');
});

test('performance: backpressure global descarta em vez de explodir a fila', async () => {
  let releaseBlocker: () => void = () => {};
  const blocker = new Promise<void>((r) => {
    releaseBlocker = r;
  });
  let handled = 0;
  let first = true;
  const d = createMessageDispatcher({
    maxConcurrent: 1,
    maxPending: 3,
    maxPerChat: 10,
    handle: async () => {
      handled += 1;
      if (first) {
        first = false;
        await blocker;
      } else {
        await sleep(10);
      }
    },
  });
  for (let i = 0; i < 5; i++) d.dispatch(DEPS, fakeMsg(`5${i}55555@g.us`));
  await sleep(50);
  assert.equal(d.droppedCount(), 2, 'com fila global cheia, 2 das 5 mensagens deveriam ser descartadas');
  assert.equal(d.activeCount(), 1, 'só um handler pode rodar com maxConcurrent=1');
  releaseBlocker();
  await waitForDrain(d);
  assert.equal(handled, 3, 'só as 3 mensagens aceitas deveriam ser processadas');
});

test('performance: backpressure por chat descarta flood de um só grupo', async () => {
  let handled = 0;
  const d = createMessageDispatcher({
    maxConcurrent: 4,
    maxPending: 100,
    maxPerChat: 2,
    handle: async () => {
      handled += 1;
      await sleep(50);
    },
  });
  const chat = '666666@g.us';
  for (let i = 0; i < 4; i++) d.dispatch(DEPS, fakeMsg(chat, `flood-${i}`));
  await waitForDrain(d);
  assert.equal(d.droppedCount(), 2, 'um chat só pode enfileirar 2 mensagens; o resto é descartado');
  assert.equal(handled, 2, 'só as 2 mensagens aceitas deveriam ser processadas');
});

test('performance: handler que falha não quebra a cadeia do chat', async () => {
  const handled: string[] = [];
  const d = createMessageDispatcher({
    handle: async (_deps, msg) => {
      const id = msg.key.id as string;
      if (id === 'quebra') throw new Error('boom simulado');
      handled.push(id);
    },
  });
  const chat = '777777@g.us';
  d.dispatch(DEPS, fakeMsg(chat, 'quebra'));
  d.dispatch(DEPS, fakeMsg(chat, 'depois'));
  await waitForDrain(d);
  assert.deepEqual(handled, ['depois'], 'a mensagem seguinte do mesmo chat deve rodar mesmo que a anterior falhe');
  assert.equal(d.activeCount(), 0);
  assert.equal(d.pendingCount(), 0);
});

test('performance: mensagens próprias e status não ocupam a fila', async () => {
  let handled = 0;
  const d = createMessageDispatcher({
    handle: async () => {
      handled += 1;
    },
  });
  const own = fakeMsg('888888@g.us', 'propria');
  (own.key as { fromMe: boolean }).fromMe = true;
  d.dispatch(DEPS, own);
  d.dispatch(DEPS, fakeMsg('status@broadcast', 'st'));
  await waitForDrain(d);
  assert.equal(handled, 0, 'mensagem própria e status@broadcast não devem chegar ao handler');
});

test('decrypt-diag: contador por grupo, total e último erro', () => {
  const groupA = `${uniq('diag-a')}@g.us`;
  const groupB = `${uniq('diag-b')}@g.us`;
  const before = getDecryptStats();
  recordDecryptFailure(groupA, 'no sender key record');
  recordDecryptFailure(groupA, 'no sender key record');
  recordDecryptFailure(groupB, 'invalid message');
  const after = getDecryptStats();
  assert.equal(after.total - before.total, 3, 'o total deve subir 3');
  assert.equal(groupCount(after, groupA) - groupCount(before, groupA), 2);
  assert.equal(groupCount(after, groupB) - groupCount(before, groupB), 1);
  assert.equal(after.lastError, 'invalid message', 'lastError é o último erro registrado');
  const statA = after.byGroup.find((g) => g.groupId === groupA)!;
  assert.ok(statA.lastAt > 0 && statA.lastAt <= Date.now(), 'lastAt deve ser um epoch ms válido');
  assert.ok(after.byGroup[0].count >= after.byGroup[after.byGroup.length - 1].count, 'byGroup deve vir ordenado por count desc');
});

test('decrypt-diag: stub CIPHERTEXT registra a falha e não chama o handler', async () => {
  const group = `${uniq('diag-stub')}@g.us`;
  let handled = 0;
  const d = createMessageDispatcher({
    handle: async () => {
      handled += 1;
    },
  });
  const before = getDecryptStats();
  d.dispatch(DEPS, fakeCiphertextStub(group, 'no sender key record'));
  await waitForDrain(d);
  const after = getDecryptStats();
  assert.equal(handled, 0, 'o stub CIPHERTEXT não deve chegar ao router/handler');
  assert.equal(groupCount(after, group) - groupCount(before, group), 1, 'o stub deve contar como 1 falha do grupo');
  assert.equal(after.lastError, 'no sender key record');
});
