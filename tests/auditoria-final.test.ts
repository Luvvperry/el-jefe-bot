/**
 * AUDITORIA FINAL — todos os 309 comandos, um por um.
 *
 * Invoca cada comando registrado com 3 variantes de contexto mockado
 * (sem args / com args+admin+menção+citado / com imagem citada) e registra
 * qualquer handler que LANÇAR exceção ou travar (timeout). Um comando que
 * responde "manda uma imagem" ou "uso: ..." NÃO é falha: executou e tratou
 * a entrada. Falha é só exceção não tratada ou timeout.
 *
 * Blindagens (para nunca matar a suíte nem tocar em produção):
 * - Banco SQLite temporário, config com dataDir/authDir/tempDir temporários.
 * - `process.exit` é interceptado: se um handler tentar desligar o processo,
 *   vira exceção registrada em vez de matar o runner.
 * - /apagar e /borrarbot nunca recebem o argumento "confirmar".
 * - Comandos de rede recebem termos inexistentes (falham rápido) e timeout
 *   maior; um timeout de rede é registrado como TIMEOUT, não como erro de
 *   código, mas ainda conta como falha da auditoria até ser investigado.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase } from '../src/database';
import { registerAllCommands, getCommand, listCommands, commandCount } from '../src/commands';
import { loadConfig } from '../src/config';
import type { CommandContext } from '../src/types';
import type { WAMessage } from '@whiskeysockets/baileys';

const U1 = '5210000000101@s.whatsapp.net';
const U2 = '5210000000102@s.whatsapp.net';
const U3 = '5210000000103@s.whatsapp.net';
const BOT = '56950413449@s.whatsapp.net';
const G1 = '111111@g.us';

const TIMEOUT_MS = 20_000;
/** Comandos que batem na rede de verdade: termo inexistente + timeout maior. */
const NETWORK_CMDS = new Set(['play', 'ytvideo', 'ig', 'tt', 'tw', 'yt', 'manga', 'mangadl', 'buscapack', 'sapro']);
const NETWORK_TIMEOUT_MS = 90_000;
/**
 * /play baixa o áudio de verdade (o yt-dlp interno tem teto de 180s):
 * a busca sempre acha algum vídeo e o download pode ser lento nesta rede,
 * então o teto da auditoria cobre o pior caso (180s + busca/info). Não é
 * bug do comando — verificado fora da suíte: completa em ~22s ou responde
 * "Não consegui baixar" com elegância quando o download falha.
 */
const LONG_TIMEOUT_CMDS: Record<string, number> = { play: 300_000 };
/** Args "realistas" baratos e seguros por comando (o resto usa ['teste']). */
const SMART_ARGS: Record<string, { args: string[]; text: string }> = {
  premio: { args: ['CHAKA-AAAAAA'], text: 'CHAKA-AAAAAA' },
  calcular: { args: ['2+2'], text: '2+2' },
  manga: { args: ['zzzznonexistentqqq'], text: 'zzzznonexistentqqq' },
  mangadl: { args: ['zzzznonexistentqqq', '999'], text: 'zzzznonexistentqqq 999' },
  buscapack: { args: ['zzzznonexistentqqq'], text: 'zzzznonexistentqqq' },
  play: { args: ['zzzznonexistentqqq song'], text: 'zzzznonexistentqqq song' },
  ig: { args: ['https://example.invalid/x'], text: 'https://example.invalid/x' },
  tt: { args: ['https://example.invalid/x'], text: 'https://example.invalid/x' },
  tw: { args: ['https://example.invalid/x'], text: 'https://example.invalid/x' },
  yt: { args: ['https://example.invalid/x'], text: 'https://example.invalid/x' },
  ytvideo: { args: ['https://example.invalid/x'], text: 'https://example.invalid/x' },
  sapro: { args: ['zzzznonexistentqqq'], text: 'zzzznonexistentqqq' },
};

interface Failure {
  command: string;
  variant: string;
  kind: 'THROW' | 'TIMEOUT' | 'EXIT';
  error: string;
}

function makeSock() {
  const sent: Array<{ chatId: string; content: unknown }> = [];
  const participants = [
    { id: U1, admin: 'admin' as const, lid: null },
    { id: U2, admin: null, lid: null },
    { id: U3, admin: null, lid: null },
    { id: BOT, admin: 'admin' as const, lid: null },
  ];
  const sock = {
    user: { id: BOT },
    sent,
    sendMessage: async (chatId: string, content: unknown) => {
      sent.push({ chatId, content });
      return { key: { id: 'mock-msg-id', remoteJid: chatId } };
    },
    sendPresenceUpdate: async () => {},
    groupMetadata: async (jid: string) => ({
      id: jid,
      subject: 'Grupo Teste',
      desc: '',
      participants,
      owner: U1,
      creation: Math.floor(Date.now() / 1000),
      ephemeralDuration: 0,
      address: null,
      restrict: false,
      announce: false,
      isCommunity: false,
      isCommunityAnnounce: false,
      joinApprovalMode: false,
      memberAddMode: false,
      author: null,
      descId: null,
      linkedParent: null,
      participantVersionId: null,
    }),
    groupParticipantsUpdate: async () => [{ status: '200', jid: U2 }],
    groupSettingUpdate: async () => {},
    groupUpdateSubject: async () => {},
    groupUpdateDescription: async () => {},
    groupRequestParticipantsUpdate: async () => [],
    groupRequestParticipantsList: async () => [],
    groupFetchAllParticipating: async () => ({}),
    updateProfilePicture: async () => {},
    updateMediaMessage: async () => {},
    profilePictureUrl: async () => 'https://example.invalid/pic.jpg',
    logout: async () => {},
  };
  return sock;
}

function makeMsg(text: string, quoted: WAMessage | null): WAMessage {
  const base: Record<string, unknown> = { conversation: text };
  if (quoted) {
    base.extendedTextMessage = {
      text,
      contextInfo: {
        quotedMessage: quoted.message,
        stanzaId: quoted.key.id,
        participant: quoted.key.participant,
        mentionedJid: [U2],
      },
    };
  }
  return {
    key: { id: 'test-msg', remoteJid: G1, participant: U1, fromMe: false },
    message: base as WAMessage['message'],
  } as WAMessage;
}

function quotedTextMsg(): WAMessage {
  return {
    key: { id: 'quoted-1', remoteJid: G1, participant: U2, fromMe: false },
    message: { conversation: 'oi mano tudo bem' },
  } as WAMessage;
}

function quotedImageMsg(): WAMessage {
  return {
    key: { id: 'quoted-2', remoteJid: G1, participant: U2, fromMe: false },
    message: { imageMessage: { caption: 'foto citada', mimetype: 'image/jpeg' } },
  } as WAMessage;
}

function makeCtx(
  db: ReturnType<typeof openDatabase>,
  sock: ReturnType<typeof makeSock>,
  config: ReturnType<typeof loadConfig>,
  opts: {
    args: string[];
    text: string;
    isAdmin: boolean;
    isBotAdmin: boolean;
    mentionedJids: string[];
    quoted: WAMessage | null;
    msgText: string;
  },
): { ctx: CommandContext; replies: string[] } {
  const replies: string[] = [];
  const ctx = {
    sock,
    db,
    ai: null,
    config,
    msg: makeMsg(opts.msgText, opts.quoted),
    chatId: G1,
    groupId: G1,
    isGroup: true,
    senderJid: U1,
    senderName: 'Compa Test',
    isSenderAdmin: opts.isAdmin,
    isBotAdmin: opts.isBotAdmin,
    botJid: BOT,
    args: opts.args,
    text: opts.text,
    mentionedJids: opts.mentionedJids,
    quoted: opts.quoted,
    reply: async (t: string) => {
      replies.push(t);
    },
    send: async (t: string) => {
      replies.push(t);
    },
  } as unknown as CommandContext;
  return { ctx, replies };
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_res, rej) => {
        timer = setTimeout(() => rej(new Error(`TIMEOUT após ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

test('auditoria-final: os 309 comandos executam sem lançar exceção', async () => {
  const realExit = process.exit;
  let exitAttempted = '';
  // Blindagem: nenhum handler pode matar o processo de teste.
  (process as unknown as { exit: (code?: number) => never }).exit = ((code?: number) => {
    exitAttempted = `process.exit(${code ?? ''}) tentado`;
    throw new Error(exitAttempted);
  }) as (code?: number) => never;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jefe-auditoria-'));
  const db = openDatabase(dir);
  const config = loadConfig();
  // Nunca tocar em data/, auth/ ou assets/ de produção.
  config.dataDir = path.join(dir, 'data');
  config.authDir = path.join(dir, 'auth');
  config.tempDir = path.join(dir, 'temp');
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.authDir, { recursive: true });
  fs.mkdirSync(config.tempDir, { recursive: true });

  const failures: Failure[] = [];
  const slow: Array<{ command: string; variant: string; ms: number }> = [];
  try {
    registerAllCommands();
    assert.equal(commandCount(), 309, 'a auditoria espera 309 comandos registrados');
    const commands = listCommands();

    for (const def of commands) {
      const cmd = getCommand(def.name);
      assert.ok(cmd, `/${def.name} não registrado`);
      const smart = SMART_ARGS[def.name];
      const timeout = LONG_TIMEOUT_CMDS[def.name] ?? (NETWORK_CMDS.has(def.name) ? NETWORK_TIMEOUT_MS : TIMEOUT_MS);
      const variants: Array<{ label: string; opts: Parameters<typeof makeCtx>[3] }> = [
        {
          label: 'bare',
          opts: { args: [], text: '', isAdmin: false, isBotAdmin: false, mentionedJids: [], quoted: null, msgText: `/${def.name}` },
        },
        {
          label: 'args+admin+mention+quoted',
          opts: {
            args: smart?.args ?? ['teste'],
            text: smart?.text ?? 'teste',
            isAdmin: true,
            isBotAdmin: true,
            mentionedJids: [U2],
            quoted: quotedTextMsg(),
            msgText: `/${def.name} ${smart?.text ?? 'teste'}`,
          },
        },
        {
          label: 'quoted-image',
          opts: { args: [], text: '', isAdmin: true, isBotAdmin: true, mentionedJids: [], quoted: quotedImageMsg(), msgText: `/${def.name}` },
        },
      ];
      for (const v of variants) {
        const sock = makeSock();
        const { ctx } = makeCtx(db, sock, config, v.opts);
        exitAttempted = '';
        const t0 = Date.now();
        try {
          await withTimeout(cmd!.handler(ctx), timeout);
          const ms = Date.now() - t0;
          if (ms > 5000) slow.push({ command: def.name, variant: v.label, ms });
        } catch (err) {
          const msg = (err as Error)?.message ?? String(err);
          const kind = msg.startsWith('TIMEOUT') ? 'TIMEOUT' : msg.includes('process.exit') ? 'EXIT' : 'THROW';
          failures.push({ command: def.name, variant: v.label, kind, error: msg.slice(0, 500) });
        }
      }
    }
  } finally {
    (process as unknown as { exit: (code?: number) => never }).exit = realExit as (code?: number) => never;
    db.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* tmp é descartável */
    }
  }

  if (slow.length > 0) {
    console.log('\n[auditoria] comandos lentos (>5s, mas concluíram):');
    for (const s of slow) console.log(`  /${s.command} [${s.variant}] ${s.ms}ms`);
  }
  if (failures.length > 0) {
    console.log(`\n[auditoria] FALHAS: ${failures.length}`);
    for (const f of failures) console.log(`  /${f.command} [${f.variant}] ${f.kind}: ${f.error}`);
  } else {
    console.log('\n[auditoria] 309/309 comandos executaram sem exceção nas 3 variantes (927 invocações).');
  }
  assert.equal(failures.length, 0, `comandos quebrados: ${failures.map((f) => `/${f.command}[${f.variant}] ${f.kind}`).join(', ')}`);
});
