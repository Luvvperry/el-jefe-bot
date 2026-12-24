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
  carino: '💕 Carinho (+vínculo)',
  pique: '😡 Pique (−vínculo)',
  neutro: '😐 Neutro',
};

const NOT_ENABLED_MSG =
  'no, las interacciones están desactivadas en este grupo. Un admin las activa con /activar interacciones on.';

/** Alvo del gesto: mención, respuesta la una mensaje, o @número en el texto. Null = para si mismo. */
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
    await ctx.reply('Ese comando solo funciona en grupos.');
    return;
  }
  if (!isInteractionsEnabled(ctx.db, ctx.groupId)) {
    await ctx.reply(NOT_ENABLED_MSG);
    return;
  }
  const target = resolveTarget(ctx);
  const gif = await downloadGif(action);
  if (!gif) {
    await ctx.reply('uy, no pude buscar el GIF ahora. Intenta en un rato.');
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
      extra = '\n💞 Correspondido! Devolveu el mismo gesto. Vínculo +3.';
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
  const targetHint = action.kind === 'carino' ? 'de carinho' : action.kind === 'pique' ? 'de pique' : '';
  // /despertar hace trabajo duplo: con el nombre de una carta despierta ella
  // (Lote 8, cartas: solo en el top Nv 50); sin nombre o con mención es
  // el gesto con GIF de siempre. Así conviven sin quebrar ninguna de las dos.
  const description =
    action.name === 'despertar'
      ? '⏰ Despertar alguien (con GIF) — o /despertar <carta> para subir una estrella en una carta en el top (Nv 50).'
      : `${action.emoji} ${action.name} ${targetHint} en alguien (con GIF). Menciona o responde al mensaje de esa persona.`;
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
    description: 'Lista completa de las 96 ações de interacción con GIF.',
    usage: '/interacciones',
    category: 'interacciones',
    groupOnly: true,
    handler: async (ctx) => {
      const enabled = ctx.groupId ? isInteractionsEnabled(ctx.db, ctx.groupId) : false;
      const lines: string[] = [
        `💞 *INTERACCIONES (96)* — ${enabled ? 'activadas ✅' : 'desactivadas ❌'}`,
        '/beso @persona (o responde al mensaje de esa persona) · sin mención, es para ti mismo.',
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
    description: 'La historia de ustedes: nivel del vínculo, lo que más hacen y cuántas veces.',
    usage: '/vinculo @persona',
    category: 'interacciones',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.isGroup || !ctx.groupId) {
        await ctx.reply('Ese comando solo funciona en grupos.');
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
        await ctx.reply('no, contigo mismo no 😅');
        return;
      }
      const row = getVinculo(ctx.db, ctx.groupId, ctx.senderJid, target);
      const a = mentionOf(ctx.senderJid);
      const b = mentionOf(target);
      if (!row || row.total === 0) {
        await ctx.reply(`💞 ${a} y ${b} aún no tienen historia. manda un /beso o un /bonk para empezar.`);
        return;
      }
      const top = topActionsForPair(ctx.db, ctx.groupId, ctx.senderJid, target, 3);
      const lines = [
        `💞 *VÍNCULO: ${a} e ${b}*`,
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
        ? 'Ustedes ya son casi algo, ¿eh? 😏'
        : row.level <= 9
          ? 'Vaya, ustedes se odian con ganas 😂'
          : 'Continúa así que el vínculo sube solo.');
      await ctx.sock.sendMessage(ctx.chatId, { text: lines.join('\n'), mentions: [ctx.senderJid, target] }, { quoted: ctx.msg });
    },
  },
];
