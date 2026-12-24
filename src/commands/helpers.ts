import { downloadMediaMessage, getInteractiveResponse } from '@whiskeysockets/baileys';
import type { WAMessage } from '@whiskeysockets/baileys';
import type { CommandContext } from '../types';
import { getLogger } from '../utils/logger';

export type MediaKind = 'image' | 'video' | 'audio' | 'sticker' | 'document' | null;

export interface DownloadedMedia {
  kind: Exclude<MediaKind, null>;
  buffer: Buffer;
  mime: string;
  /** Nombre de archivo si venía como documento. */
  fileName?: string;
  /** Segundos (audio/video) si se pudo detectar. */
  seconds?: number;
}

/** Texto visible de un mensaje (conversación, caption o texto extendido). */
export function messageText(msg: WAMessage): string {
  const m = msg.message as Record<string, unknown> | undefined;
  if (!m) return '';
  // Toques de botones interactivos (replyButtons del /play): el id del
  // botón ES el texto — p. ej. "/ytvideo <url>" — y el router lo trata
  // como un comando normal, sin tocar el router.
  try {
    const interactive = getInteractiveResponse(msg);
    if (interactive?.id) return interactive.id;
  } catch {
    /* leer los campos a mano abajo */
  }
  const tpl = m.templateButtonReplyMessage as { selectedId?: string } | undefined;
  if (tpl?.selectedId) return tpl.selectedId;
  const btns = m.buttonsResponseMessage as { selectedButtonId?: string } | undefined;
  if (btns?.selectedButtonId) return btns.selectedButtonId;
  const inter = m.interactiveResponseMessage as { body?: { text?: string } } | undefined;
  if (inter?.body?.text) return inter.body.text;
  if (typeof m.conversation === 'string') return m.conversation;
  const ext = m.extendedTextMessage as { text?: string } | undefined;
  if (ext?.text) return ext.text;
  const img = m.imageMessage as { caption?: string } | undefined;
  if (img?.caption) return img.caption;
  const vid = m.videoMessage as { caption?: string } | undefined;
  if (vid?.caption) return vid.caption;
  return '';
}

/** Tipo de medio del mensaje (propio o citado). */
export function mediaKindOf(msg: WAMessage): MediaKind {
  const m = msg.message as Record<string, unknown> | undefined;
  if (!m) return null;
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.audioMessage) return 'audio';
  if (m.stickerMessage) return 'sticker';
  if (m.documentMessage) return 'document';
  return null;
}

/** Mensaje citado dentro de un extendedTextMessage. */
export function quotedMessage(msg: WAMessage): WAMessage | null {
  const m = msg.message as Record<string, unknown> | undefined;
  const ext = m?.extendedTextMessage as { contextInfo?: { quotedMessage?: Record<string, unknown>; stanzaId?: string; participant?: string } } | undefined;
  const qm = ext?.contextInfo?.quotedMessage;
  if (!qm) return null;
  // Reconstruir un WAMessage mínimo con el contenido citado.
  return {
    key: {
      id: ext.contextInfo?.stanzaId ?? '',
      remoteJid: msg.key.remoteJid ?? '',
      participant: ext.contextInfo?.participant,
      fromMe: false,
    },
    message: qm as WAMessage['message'],
  } as WAMessage;
}

/**
 * Descarga el medio del mensaje citado (o del propio mensaje si trae medio).
 * Devuelve null si no hay medio descargable.
 */
export async function downloadQuotedOrOwnMedia(ctx: CommandContext): Promise<DownloadedMedia | null> {
  const logger = getLogger();
  const target = ctx.quoted ?? ctx.msg;
  const kind = mediaKindOf(target);
  if (!kind) return null;
  try {
    const buffer = (await downloadMediaMessage(
      target,
      'buffer',
      {},
      { logger, reuploadRequest: ctx.sock.updateMediaMessage },
    )) as Buffer;
    const inner = target.message as Record<string, { mimetype?: string; fileName?: string; seconds?: number }>;
    const content = inner[`${kind}Message` as keyof typeof inner] as { mimetype?: string; fileName?: string; seconds?: number } | undefined;
    return {
      kind,
      buffer,
      mime: content?.mimetype ?? 'application/octet-stream',
      fileName: content?.fileName,
      seconds: content?.seconds,
    };
  } catch (err) {
    logger.warn({ err }, 'No se pudo descargar el medio');
    return null;
  }
}

/** ¿El mensaje menciona al bot? */
export function mentionsBot(ctx: CommandContext): boolean {
  return ctx.mentionedJids.includes(ctx.botJid);
}

/**
 * Reacción estilo FMA: el bot NO manda texto de estado en los comandos
 * largos — reacciona al mensaje del usuario con ⏳ mientras trabaja y
 * cambia/quita la reacción al terminar. Nunca lanza: si la reacción
 * falla (p. ej. mensaje muy viejo), el comando sigue igual.
 *
 * - `reactWorking(ctx)`: ⏳ al empezar el trabajo largo.
 * - `reactDone(ctx)`: quita la reacción cuando el resultado ya llegó.
 * - `reactError(ctx)`: ❌ cuando falló (siempre con el texto del error).
 */
export async function reactWorking(ctx: CommandContext): Promise<void> {
  await setReaction(ctx, '⏳');
}

export async function reactDone(ctx: CommandContext): Promise<void> {
  await setReaction(ctx, '');
}

export async function reactError(ctx: CommandContext): Promise<void> {
  await setReaction(ctx, '❌');
}

async function setReaction(ctx: CommandContext, text: string): Promise<void> {
  try {
    await ctx.sock.sendMessage(ctx.chatId, { react: { text, key: ctx.msg.key } });
  } catch {
    /* reacción opcional: nunca rompe el comando */
  }
}

/** ¿El mensaje es una respuesta a un mensaje del bot? */
export function isReplyToBot(ctx: CommandContext): boolean {
  if (!ctx.quoted) return false;
  return ctx.quoted.key.fromMe === true;
}
