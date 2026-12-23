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

const DEFAULT_ZONES = ['America/Mexico_City', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'Europe/Madrid'];

function formatInZone(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('es-MX', {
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
    description: 'Calcular una expresión matemática (sin eval, segura).',
    usage: '/calcular [expresión, ej: (2+3)*4]',
    category: 'utilidades',
    handler: async (ctx) => {
      const expr = sanitize(ctx.text, 200);
      if (!expr) {
        await ctx.reply('¿Qué calculo, wey? Uso: /calcular (2+3)*4');
        return;
      }
      try {
        const result = calculate(expr);
        await ctx.reply(`🧮 *${expr}* = *${formatResult(result)}*`);
      } catch (err) {
        const e = err as Error;
        await ctx.reply(`Nel, no pude calcular eso, wey. (${e.message})\nUso: /calcular (2+3)*4`);
      }
    },
  },
  {
    name: 'hora',
    description: 'Ver la hora en cualquier zona (ej: America/Mexico_City o "mexico").',
    usage: '/hora [zona]',
    category: 'utilidades',
    handler: async (ctx) => {
      const raw = sanitize(ctx.args.join(' '), 100);
      if (!raw) {
        const lines = DEFAULT_ZONES.map((z) => `• ${zoneLabel(z)}: ${formatInZone(z)}`);
        await ctx.reply(
          `🕐 *¿Qué hora es, wey?*\n\n${lines.join('\n')}\n\nPide una zona: /hora mexico, /hora America/Argentina/Buenos_Aires, /hora tokio...`,
        );
        return;
      }
      const key = raw.toLowerCase().replace(/[\s_]/g, '');
      const zone = ZONE_ALIASES[key] ?? (raw.includes('/') ? raw : null);
      if (!zone) {
        await ctx.reply(
          'Nel, no reconocí esa zona, wey. Prueba: /hora mexico, /hora argentina, /hora españa, /hora tokio o una zona IANA como America/Mexico_City.',
        );
        return;
      }
      const formatted = formatInZone(zone);
      if (!formatted) {
        await ctx.reply('Nel, esa zona no existe, wey. Prueba con /hora mexico o /hora America/Mexico_City.');
        return;
      }
      await ctx.reply(`🕐 *Hora en ${zoneLabel(zone)}:*\n\n${formatted}`);
    },
  },
  {
    name: 'formato',
    description: 'Darle formato a un texto para WhatsApp (negrita, cursiva, mono...).',
    usage: '/formato [texto]',
    category: 'utilidades',
    handler: async (ctx) => {
      const text = sanitize(ctx.text, 500).replace(/[*_~`]/g, '');
      if (!text) {
        await ctx.reply('Escribe el texto, wey. Uso: /formato Hola grupo');
        return;
      }
      await ctx.reply(
        `✍️ *Formato para tu texto:*\n\n` +
          `Negrita: *${text}*\n` +
          `Cursiva: _${text}_\n` +
          `Tachado: ~${text}~\n` +
          `Monoespaciado: \`\`\`${text}\`\`\`\n` +
          `Combinado: *${text}*`,
      );
    },
  },
  {
    name: 'contador',
    description: 'Contador global del grupo: suma 1 cada vez que alguien lo llama.',
    usage: '/contador',
    category: 'utilidades',
    handler: async (ctx) => {
      const value = incrementCounter(ctx.db, 'global');
      await ctx.reply(`🔢 *Contador global: ${value}*\n\nCada vez que alguien escribe /contador, suma 1, wey.`);
    },
  },
];
