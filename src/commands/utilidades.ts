import type { CommandDef } from '../types';
import { calculate, formatResult } from '../utils/calc';
import { incrementCounter } from '../database';
import { sanitize } from '../utils/text';

const ZONE_ALIASES: Record<string, string> = {
  mexico: 'America/Mexico_City',
  cdmx: 'America/Mexico_City',
  df: 'America/Mexico_City',
  argentina: 'America/Argentina/Buenos_Aires',
  buenosaires: 'America/Argentina/Buenos_Aires',
  espana: 'Europe/Madrid',
  españa: 'Europe/Madrid',
  madrid: 'Europe/Madrid',
  brasil: 'America/Sao_Paulo',
  brazil: 'America/Sao_Paulo',
  saopaulo: 'America/Sao_Paulo',
  chile: 'America/Santiago',
  santiago: 'America/Santiago',
  colombia: 'America/Bogota',
  bogota: 'America/Bogota',
  peru: 'America/Lima',
  lima: 'America/Lima',
  ecuador: 'America/Guayaquil',
  venezuela: 'America/Caracas',
  usa: 'America/New_York',
  nuevayork: 'America/New_York',
  losangeles: 'America/Los_Angeles',
  londres: 'Europe/London',
  paris: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  tokio: 'Asia/Tokyo',
  japon: 'Asia/Tokyo',
  corea: 'Asia/Seoul',
  china: 'Asia/Shanghai',
  india: 'Asia/Kolkata',
  rusia: 'Europe/Moscow',
  moscu: 'Europe/Moscow',
  utc: 'UTC',
};

const DEFAULT_ZONES = ['America/Sao_Paulo', 'America/Mexico_City', 'America/Argentina/Buenos_Aires', 'Europe/Madrid'];

function formatInZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      timeZone: zone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
  } catch {
    return null;
  }
}

function zoneLabel(zone: string): string {
  return zone.replace('America/', '').replace('Europe/', '').replace('Asia/', '').replace(/_/g, ' ');
}

export const utilidadesCommands: CommandDef[] = [
  {
    name: 'calcular',
    aliases: ['calc'],
    description: 'Calcular una expressão matemática (sin eval, segura).',
    usage: '/calcular [expressão, ex: (2+3)*4]',
    category: 'utilidades',
    handler: async (ctx) => {
      const expr = sanitize(ctx.text, 200);
      if (!expr) {
        await ctx.reply('Lo que yo calculo? Uso: /calcular (2+3)*4');
        return;
      }
      try {
        const result = calculate(expr);
        await ctx.reply(`🧮 *${expr}* = *${formatResult(result)}*`);
      } catch (err) {
        const e = err as Error;
        await ctx.reply(`no, no conseguí calcular eso. (${e.message})`);
      }
    },
  },
  {
    name: 'hora',
    description: 'Ver la hora en cualquier zona (ej.: America/Sao_Paulo o "brasil").',
    usage: '/hora [zona]',
    category: 'utilidades',
    handler: async (ctx) => {
      const raw = sanitize(ctx.args.join(' '), 100);
      if (!raw) {
        const lines = DEFAULT_ZONES.map((z) => `• ${zoneLabel(z)}: ${formatInZone(z)}`);
        await ctx.reply(`🕐\n${lines.join('\n')}\n/hora <zona> · ex: brasil, tokio`);
        return;
      }
      const key = raw.toLowerCase().replace(/[\s_]/g, '');
      const zone = ZONE_ALIASES[key] ?? (raw.includes('/') ? raw : null);
      if (!zone) {
        await ctx.reply('no, no reconocí esa zona. intenta /hora brasil, tokio o America/Sao_Paulo.');
        return;
      }
      const formatted = formatInZone(zone);
      if (!formatted) {
        await ctx.reply('no, esa zona no existe. /hora brasil');
        return;
      }
      await ctx.reply(`🕐 ${zoneLabel(zone)}: ${formatted}`);
    },
  },
  {
    name: 'formato',
    description: 'Formatar un texto para WhatsApp (negrito, itálico, mono...).',
    usage: '/formato [texto]',
    category: 'utilidades',
    handler: async (ctx) => {
      const text = sanitize(ctx.text, 500).replace(/[*_~`]/g, '');
      if (!text) {
        await ctx.reply('Escribe el texto. Uso: /formato Hola grupo');
        return;
      }
      await ctx.reply(
        `✍️ *Formato:*\n` +
          `Negrito: *${text}*\n` +
          `Itálico: _${text}_\n` +
          `Riscado: ~${text}~\n` +
          `Monoespaçado: \`\`\`${text}\`\`\`\n` +
          `Combinado: *${text}*`,
      );
    },
  },
  {
    name: 'contador',
    description: 'Contador global del grupo: soma 1 cada vez que alguien chama.',
    usage: '/contador',
    category: 'utilidades',
    handler: async (ctx) => {
      const value = incrementCounter(ctx.db, 'global');
      await ctx.reply(`🔢 contador global: ${value}`);
    },
  },
];
