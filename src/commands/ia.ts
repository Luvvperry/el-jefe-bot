import type { CommandDef, CommandContext } from '../types';
import { AI_MISSING_KEY_MESSAGE } from '../ai/gemini';
import { saveAiMessage, getAiHistory, clearAiContext } from '../database';
import { HourlyLimiter } from '../utils/rateLimit';
import { sanitize } from '../utils/text';
import { bump } from '../bot/state';
import { messageText, downloadQuotedOrOwnMedia } from './helpers';
import { transcribeVoice, extractTextFromImage } from '../media/transcribe';

const aiLimiter = new HourlyLimiter(20);

const LANGUAGES: Record<string, string> = {
  en: 'inglés',
  es: 'español',
  pt: 'portugués',
  fr: 'francés',
  de: 'alemán',
  it: 'italiano',
  zh: 'chino',
  ja: 'japonés',
  nah: 'náhuatl',
};

export async function askAi(ctx: CommandContext, prompt: string): Promise<boolean> {
  if (!ctx.ai || !ctx.ai.available) {
    await ctx.reply(AI_MISSING_KEY_MESSAGE);
    return false;
  }
  if (!aiLimiter.allow(ctx.senderJid)) {
    await ctx.reply('espera, ya pediste demasiado en esta hora. deja que la IA descanse un poco.');
    return false;
  }
  try {
    const history = getAiHistory(ctx.db, ctx.senderJid, 10);
    const answer = await ctx.ai.chat(history, prompt);
    saveAiMessage(ctx.db, ctx.senderJid, ctx.groupId, 'user', prompt);
    saveAiMessage(ctx.db, ctx.senderJid, ctx.groupId, 'assistant', answer);
    bump('aiCalls');
    await ctx.reply(answer);
    return true;
  } catch (err) {
    const e = err as Error;
    if (e.message === 'AI_NO_KEY') {
      await ctx.reply(AI_MISSING_KEY_MESSAGE);
      return false;
    }
    await ctx.reply('joder, la IA me dejó en el vacío. inténtalo de nuevo en un rato.');
    return false;
  }
}

export const iaCommands: CommandDef[] = [
  {
    name: 'ia',
    description: 'Pregunta una cosa a la inteligencia artificial.',
    usage: '/ia [mensaje]',
    category: 'ia',
    handler: async (ctx) => {
      const prompt = sanitize(ctx.text, 1000);
      if (!prompt) {
        await ctx.reply('Dime lo que quieres saber. Uso: /ia por qué el cielo es azul?');
        return;
      }
      await askAi(ctx, prompt);
    },
  },
  {
    name: 'reset',
    description: 'Apaga tu contexto de conversación con la IA.',
    usage: '/reset',
    category: 'ia',
    handler: async (ctx) => {
      clearAiContext(ctx.db, ctx.senderJid);
      await ctx.reply('listo. esqueci de todo 🧠');
    },
  },
  {
    name: 'traducir',
    description: 'Traduce un texto para otro idioma.',
    usage: '/traducir [idioma] [texto]',
    category: 'ia',
    handler: async (ctx) => {
      const langArg = ctx.args[0]?.toLowerCase();
      const text = sanitize(ctx.args.slice(1).join(' '), 1000);
      if (!langArg || !text) {
await ctx.reply('Falta algo. /traducir en Hola, ¿todo bien? (en, es, pt, fr, de, it, zh, ja)');
        return;
      }
      const target = LANGUAGES[langArg] ?? langArg;
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      try {
        const translated = await ctx.ai.translate(text, target);
        bump('aiCalls');
        await ctx.reply(`🌐 Traducción para ${target}:\n\n${translated}`);
      } catch {
        await ctx.reply('No conseguí traducir eso ahora. Intenta después.');
      }
    },
  },
  {
    name: 'resumir',
    description: 'Resume la conversación recente del grupo.',
    usage: '/resumir [número de mensajes]',
    category: 'ia',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      const count = Math.min(Math.max(Number.parseInt(ctx.args[0] ?? '', 10) || 20, 5), 50);
      // Nota honesta: el bot solo puede resumir lo que ha visto desde que está
      // en el grupo y quedó registrado; no tiene acceso al historial completo
      // de WhatsApp.
      const history = getAiHistory(ctx.db, ctx.senderJid, 5).map((h) => `${h.role}: ${h.content}`);
      const lines = [
        ...history,
        `${ctx.senderName}: ${messageText(ctx.msg)} (pidió un resumen de los últimos ${count} mensajes)`,
      ];
      try {
        const summary = await ctx.ai.summarize(lines);
        bump('aiCalls');
await ctx.reply(`📝 *Resumen:*\n${summary}`);
      } catch {
        await ctx.reply('No se pudo resumir ahora. Intenta después.');
      }
    },
  },
  {
    name: 'transcribir',
    description: 'Transcribe un audio o nota de voz para texto.',
    usage: '/transcribir (respondiendo a un audio)',
    category: 'ia',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'audio') {
        await ctx.reply('Responde un audio o nota de voz con /transcribir.');
        return;
      }
      if (media.buffer.length > 5 * 1024 * 1024) {
        await ctx.reply('Ese audio está demasiado pesado para transcribir (máx. 5 MB).');
        return;
      }
      const result = await transcribeVoice(ctx.ai, media.buffer, media.mime);
      if (result.reason === 'no-key') {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      if (!result.text) {
        await ctx.reply('No conseguí transcribir ese audio. Intenta otro.');
        return;
      }
      bump('aiCalls');
      await ctx.reply(`🎙️ *Transcripción:*\n\n${result.text}`);
    },
  },
  {
    name: 'explicar',
    description: 'Explica un meme o imagen con la IA (usa visión de verdad).',
    usage: '/explicar (respondiendo a una imagen)',
    category: 'ia',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || (media.kind !== 'image' && media.kind !== 'sticker')) {
        await ctx.reply('Responde una imagen o sticker con /explicar.');
        return;
      }
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      const text = await ctx.ai.explainImage(media.buffer, media.mime);
      if (!text) {
        await ctx.reply('No conseguí ver esa imagen. Inténtalo de nuevo.');
        return;
      }
      bump('aiCalls');
      await ctx.reply(text);
    },
  },
  {
    name: 'ocr',
    description: 'Puxa el texto de una imagen.',
    usage: '/ocr (respondiendo a una imagen)',
    category: 'ia',
    handler: async (ctx) => {
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (!media || media.kind !== 'image') {
        await ctx.reply('Responde una imagen con /ocr.');
        return;
      }
      const result = await extractTextFromImage(ctx.ai, media.buffer, media.mime);
      if (result.reason === 'no-key') {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      if (!result.text) {
        await ctx.reply('No encontré texto en esa imagen.');
        return;
      }
      bump('aiCalls');
      await ctx.reply(`📝 *Texto de la imagen:*\n\n${result.text}`);
    },
  },
  {
    name: 'prompts',
    description: 'Gera un prompt de foto ultra-realista la partir de la tu idea.',
    usage: '/prompts [idea en español]',
    category: 'ia',
    handler: async (ctx) => {
      const idea = sanitize(ctx.text, 500);
      if (!idea) {
        await ctx.reply('Dime la idea. Uso: /prompts en la playa con una cerveza');
        return;
      }
      if (!ctx.ai || !ctx.ai.available) {
        await ctx.reply(AI_MISSING_KEY_MESSAGE);
        return;
      }
      if (!aiLimiter.allow(ctx.senderJid)) {
        await ctx.reply('espera, ya pediste demasiado en esta hora. deja que la IA descanse un poco.');
        return;
      }
      try {
        const prompt = await ctx.ai.generatePhotoPrompt(idea);
        bump('aiCalls');
        await ctx.reply(`📸 *Tu prompt:*\n\n${prompt}`);
      } catch (err) {
        const e = err as Error;
        if (e.message === 'AI_NO_KEY') {
          await ctx.reply(AI_MISSING_KEY_MESSAGE);
          return;
        }
        await ctx.reply('joder, no conseguí montar ese prompt ahora.');
      }
    },
  },
];

/** Reutilizable desde el router: responder con IA a menciones/respuestas. */
export async function handleAiTrigger(ctx: CommandContext, prompt: string): Promise<void> {
  await askAi(ctx, prompt);
}
