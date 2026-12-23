import type { CommandDef, CommandContext } from '../types';
import { ACTIONS, SELF_TEXTS, type InteractionAction, type InteractionKind } from '../interactions/actions';
import { downloadGif } from '../interactions/gif';
import {
  isInteractionsEnabled,
  recordInteraction,
  getVinculo,
  topActionsForPair,
  bondLevelName,
} from '../database/lote5';
import { pick, mentionOf, extractJidFromMention } from '../utils/text';

const KIND_LABEL: Record<InteractionKind, string> = {
  carino: '💕 Cariño (+vínculo)',
  pique: '😡 Pique (−vínculo)',
  neutro: '😐 Neutro',
};

const NOT_ENABLED_MSG =
  'nel, wey, las interacciones están apagadas en este grupo. un admin las prende con /activar interacciones on.';

/** Objetivo del gesto: mención, respuesta a un mensaje, o @número en el texto. Null = a uno mismo. */
function resolveTarget(ctx: CommandContext): string | null {
  if (ctx.mentionedJids.length > 0) return ctx.mentionedJids[0];
  const quotedParticipant = ctx.quoted?.key?.participant;
  if (quotedParticipant) return quotedParticipant;
  const fromText = extractJidFromMention(ctx.text);
  if (fromText) return fromText;
  return null;
}

function fill(template: string, a: string, b: string, label: string): string {
  return template.replaceAll('{a}', a).replaceAll('{b}', b).replaceAll('{label}', label);
}

async function handleInteraction(ctx: CommandContext, action: InteractionAction): Promise<void> {
  if (!ctx.isGroup || !ctx.groupId) {
    await ctx.reply('Ese comando solo funciona en grupos, wey.');
    return;
  }
  if (!isInteractionsEnabled(ctx.db, ctx.groupId)) {
    await ctx.reply(NOT_ENABLED_MSG);
    return;
  }
  const target = resolveTarget(ctx);
  const gif = await downloadGif(action);
  if (!gif) {
    await ctx.reply('alv, no pude buscar el GIF ahorita, wey. inténtalo en un rato.');
    return;
  }

  const a = mentionOf(ctx.senderJid);
  const mentions: string[] = [ctx.senderJid];
  let caption: string;
  let extra = '';

  if (target) {
    mentions.push(target);
    const b = mentionOf(target);
    caption = fill(pick(action.texts), a, b, action.label);
    const res = recordInteraction(ctx.db, ctx.groupId, ctx.senderJid, target, action.name, action.kind);
    if (res.reciprocated) {
      extra = '\n💞 ¡Correspondido! Te devolvió el mismo gesto. Vínculo +3.';
    }
  } else {
    caption = fill(pick(SELF_TEXTS[action.kind]), a, a, action.label);
    recordInteraction(ctx.db, ctx.groupId, ctx.senderJid, ctx.senderJid, action.name, action.kind);
  }

  await ctx.sock.sendMessage(
    ctx.chatId,
    { video: gif, caption: caption + extra, mimetype: 'video/mp4', gifPlayback: true, mentions },
    { quoted: ctx.msg },
  );
}

function interactionCommand(action: InteractionAction): CommandDef {
  const targetHint = action.kind === 'carino' ? 'de cariño' : action.kind === 'pique' ? 'de pique' : '';
  // /despertar hace doble trabajo: con el nombre de una carta despierta esa
  // carta (Lote 8, cartas: solo al tope Nv 50); sin nombre o con mención es
  // el gesto con GIF de siempre. Así conviven sin romper ninguna de las dos.
  const description =
    action.name === 'despertar'
      ? '⏰ Despertar a alguien (con GIF) — o /despertar <carta> para subirle una estrella a una carta al tope (Nv 50).'
      : `${action.emoji} ${action.name} ${targetHint} a alguien (con GIF). Menciónalo o responde a su mensaje.`;
  const usage = action.name === 'despertar' ? '/despertar [@persona] | /despertar <carta>' : `/${action.name} [@persona]`;
  return {
    name: action.name,
    description,
    usage,
    category: 'interacciones',
    groupOnly: true,
    handler: async (ctx) => {
      if (action.name === 'despertar' && ctx.text.trim() && !resolveTarget(ctx)) {
        const { handleDespertar } = await import('./cartas');
        await handleDespertar(ctx);
        return;
      }
      await handleInteraction(ctx, action);
    },
  };
}

function bondBar(level: number): string {
  const filled = Math.round(level / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

export const interaccionesCommands: CommandDef[] = [
  ...ACTIONS.map(interactionCommand),
  {
    name: 'interacciones',
    description: 'Lista completa de las 96 acciones de interacción con GIF.',
    usage: '/interacciones',
    category: 'interacciones',
    groupOnly: true,
    handler: async (ctx) => {
      const enabled = ctx.groupId ? isInteractionsEnabled(ctx.db, ctx.groupId) : false;
      const lines: string[] = [
        `💞 *INTERACCIONES (96)* — ${enabled ? 'activadas ✅' : 'desactivadas ❌'}`,
        '/beso @persona (o responde a su mensaje) · sin mención, es para ti solito.',
        'Si te devuelven el mismo gesto en 3 min: correspondido 💞 (+vínculo).',
        '',
      ];
      for (const kind of ['carino', 'pique', 'neutro'] as InteractionKind[]) {
        lines.push(`*${KIND_LABEL[kind]}*`);
        const list = ACTIONS.filter((a) => a.kind === kind);
        lines.push(list.map((a) => `/${a.name}`).join(' '));
        lines.push('');
      }
      lines.push('Tu historia con alguien: /vinculo @persona');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'vinculo',
    description: 'La historia de ustedes: nivel del vínculo, qué hacen más y cuántas veces.',
    usage: '/vinculo @persona',
    category: 'interacciones',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.isGroup || !ctx.groupId) {
        await ctx.reply('Ese comando solo funciona en grupos, wey.');
        return;
      }
      if (!isInteractionsEnabled(ctx.db, ctx.groupId)) {
        await ctx.reply(NOT_ENABLED_MSG);
        return;
      }
      const target = resolveTarget(ctx);
      if (!target) {
        await ctx.reply('uso: /vinculo @persona');
        return;
      }
      if (target === ctx.senderJid) {
        await ctx.reply('nel, wey, contigo mismo no 😅');
        return;
      }
      const row = getVinculo(ctx.db, ctx.groupId, ctx.senderJid, target);
      const a = mentionOf(ctx.senderJid);
      const b = mentionOf(target);
      if (!row || row.total === 0) {
        await ctx.reply(`💞 ${a} y ${b} todavía no tienen historia. tírense un /beso o un /bonk para empezar.`);
        return;
      }
      const top = topActionsForPair(ctx.db, ctx.groupId, ctx.senderJid, target, 3);
      const lines = [
        `💞 *VÍNCULO: ${a} y ${b}*`,
        `${bondLevelName(row.level)} — nivel ${row.level}/100 ${bondBar(row.level)}`,
        `gestos: ${row.total} · 💕 ${row.carino} · 😡 ${row.pique} · 💞 correspondidos: ${row.reciprocated}`,
        '',
      ];
      if (top.length > 0) {
        lines.push('Lo que más hacen:');
        for (const t of top) {
          const action = ACTIONS.find((x) => x.name === t.action);
          lines.push(`• /${t.action} ${action?.emoji ?? ''} ×${t.count}`);
        }
      }
      lines.push('', row.level >= 85
        ? 'Ustedes ya son casi algo, eh 😏'
        : row.level <= 9
          ? 'Órale, ustedes se odian con ganas 😂'
          : 'Sigan así y el vínculo sube solito.');
      await ctx.sock.sendMessage(ctx.chatId, { text: lines.join('\n'), mentions: [ctx.senderJid, target] }, { quoted: ctx.msg });
    },
  },
];
