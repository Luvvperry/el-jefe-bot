import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import type { CommandDef } from '../types';
import { listCommands } from './registry';
import { getBotState, formatUptime } from '../bot/state';
import { getXpInfo, topUsers, getCredits, getProfileFields, setProfileField } from '../database';
import { mentionOf, sanitize, shortJid } from '../utils/text';
import { downloadQuotedOrOwnMedia } from './helpers';

/** Colores por nombre (español) para la tarjeta de perfil. */
const COLOR_NAMES: Record<string, string> = {
  rojo: '#E53935',
  azul: '#1E88E5',
  verde: '#43A047',
  morado: '#8E24AA',
  violeta: '#8E24AA',
  rosa: '#EC407A',
  dorado: '#F9A825',
  oro: '#F9A825',
  amarillo: '#FDD835',
  naranja: '#FB8C00',
  negro: '#212121',
  blanco: '#FAFAFA',
  gris: '#78909C',
  celeste: '#29B6F6',
  turquesa: '#00ACC1',
  cafe: '#6D4C41',
  marron: '#6D4C41',
  lima: '#7CB342',
  coral: '#FF7043',
};

/** Gradientes con nombre para el fondo de la tarjeta. */
const GRADIENT_NAMES = new Set(['atardecer', 'neon', 'neón', 'mar', 'bosque', 'fuego', 'noche', 'dulce', 'selva']);

/** Resuelve un nombre de color o un hex (#RRGGBB o RRGGBB) a hex normalizado, o null. */
export function resolveColor(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/.test(v)) return `#${v.toUpperCase()}`;
  const named = COLOR_NAMES[raw.trim().toLowerCase()];
  return named ?? null;
}

const CATEGORY_NAMES: Record<string, string> = {
  general: '📋 GENERAL',
  ia: '🤖 INTELIGENCIA ARTIFICIAL',
  stickers: '🎨 STICKERS',
  juegos: '🎲 JUEGOS',
  social: '👥 SOCIAL',
  admin: '🛡️ ADMINISTRACIÓN',
  musica: '🎵 MÚSICA',
  descargas: '⬇️ DESCARGAS',
  economia: '💰 ECONOMÍA Y CASINO',
  cartas: '🃏 CARTAS ANIME',
  interacciones: '💞 INTERACCIONES',
  utilidades: '🔧 HERRAMIENTAS',
  grupo: '👥 GRUPO',
  policia: '🚔 ROBOS Y POLICÍA',
};

function buildMenu(prefix: string): string {
  const cmds = listCommands();
  const byCat = new Map<string, CommandDef[]>();
  for (const c of cmds) {
    const list = byCat.get(c.category) ?? [];
    list.push(c);
    byCat.set(c.category, list);
  }
  const lines: string[] = [
    '╔══ *EL JEFE* ══╗',
    'El bot que manda en el grupo 🇲🇽',
    '',
    `Usa ${prefix}ayuda <comando> para ver cómo se usa cada uno.`,
    '',
  ];
  for (const [cat, list] of byCat) {
    lines.push(`*${CATEGORY_NAMES[cat] ?? cat.toUpperCase()}*`);
    for (const c of list) {
      lines.push(`  ${prefix}${c.name} — ${c.description}`);
    }
    lines.push('');
  }
  lines.push('Tip: mencióname (@EL JEFE) o respóndeme un mensaje para platicar con la IA.');
  return lines.join('\n');
}

export const generalCommands: CommandDef[] = [
  {
    name: 'menu',
    description: 'Mostrar el menú completo de comandos.',
    usage: '/menu',
    category: 'general',
    handler: async (ctx) => {
      await ctx.reply(buildMenu(ctx.config.commandPrefix));
    },
  },
  {
    name: 'ayuda',
    aliases: ['help'],
    description: 'Explicar cómo usar el bot o un comando.',
    usage: '/ayuda [comando]',
    category: 'general',
    handler: async (ctx) => {
      const target = ctx.args[0]?.toLowerCase();
      if (!target) {
        await ctx.reply(
          'Órale, wey. Así se usa EL JEFE:\n\n' +
            '• Escribe /menu para ver todos los comandos.\n' +
            '• Los comandos empiezan con / (ej: /dado, /sticker).\n' +
            '• Para stickers, manda una foto y responde a ella con /sticker.\n' +
            '• Para platicar con la IA, usa /ia <mensaje> o mencióname.\n' +
            '• Para ver cómo se usa un comando: /ayuda <comando> (ej: /ayuda ship).\n\n' +
            '¿Algo no jala? Habla con un admin del grupo.',
        );
        return;
      }
      const cmds = listCommands();
      const found = cmds.find((c) => c.name === target || c.aliases?.includes(target));
      if (!found) {
        await ctx.reply(`Nel, ese comando no existe, wey. Escribe /menu para ver los que sí hay.`);
        return;
      }
      await ctx.reply(
        `*${ctx.config.commandPrefix}${found.name}*\n${found.description}\n\nUso: ${found.usage}` +
          (found.aliases?.length ? `\nAlias: ${found.aliases.map((a) => ctx.config.commandPrefix + a).join(', ')}` : '') +
          (found.adminOnly ? '\n⚠️ Solo administradores.' : '') +
          (found.groupOnly ? '\n⚠️ Solo en grupos.' : ''),
      );
    },
  },
  {
    name: 'ping',
    description: 'Mostrar la latencia real del bot.',
    usage: '/ping',
    category: 'general',
    handler: async (ctx) => {
      const start = Date.now();
      const msgTs = Number(ctx.msg.messageTimestamp ?? 0) * 1000;
      const latency = msgTs > 0 ? Math.max(0, start - msgTs) : 0;
      await ctx.reply(`🏓 ¡Pong, wey!\nLatencia del mensaje: ${latency} ms\nLlevo despierto: ${formatUptime()}`);
    },
  },
  {
    name: 'info',
    description: 'Mostrar información del bot.',
    usage: '/info',
    category: 'general',
    handler: async (ctx) => {
      const state = getBotState();
      await ctx.reply(
        `*EL JEFE* 🇲🇽\n\n` +
          `El bot que manda en el grupo.\n` +
          `• Versión: 1.0.0\n` +
          `• Comandos: ${listCommands().length}\n` +
          `• IA: ${ctx.ai?.available ? 'Gemini activa ✅' : 'sin configurar (falta GEMINI_API_KEY)'}\n` +
          `• Conexión: ${state.connected ? 'en línea ✅' : 'desconectado ❌'}\n` +
          `• Tiempo activo: ${formatUptime()}\n\n` +
          `Hecho con Baileys (WhatsApp Web, no oficial). Úsalo con un número secundario.`,
      );
    },
  },
  {
    name: 'estado',
    description: 'Mostrar el estado de la conexión.',
    usage: '/estado',
    category: 'general',
    handler: async (ctx) => {
      const state = getBotState();
      await ctx.reply(
        `*Estado de EL JEFE*\n\n` +
          `• WhatsApp: ${state.connected ? 'conectado ✅' : 'desconectado ❌'}\n` +
          `• Tiempo activo: ${formatUptime()}\n` +
          `• Mensajes procesados: ${state.messagesProcessed}\n` +
          `• Comandos ejecutados: ${state.commandsExecuted}\n` +
          `• Llamadas a IA: ${state.aiCalls}\n` +
          `• Stickers creados: ${state.stickersCreated}\n` +
          (state.lastDisconnectReason ? `• Última desconexión: ${state.lastDisconnectReason}\n` : '') +
          (state.qrAvailable ? `• Hay un QR esperando ser escaneado (revisa la terminal o el panel).\n` : ''),
      );
    },
  },
  {
    name: 'perfil',
    description: 'Mostrar tu perfil: XP, nivel, créditos, bio, color y fondo.',
    usage: '/perfil [@usuario]',
    category: 'general',
    handler: async (ctx) => {
      const targetJid = ctx.mentionedJids[0] ?? ctx.senderJid;
      const targetName = targetJid === ctx.senderJid ? ctx.senderName : mentionOf(targetJid);
      const info = getXpInfo(ctx.db, targetJid);
      const { countWarnings } = await import('../database');
      const warns = ctx.isGroup ? countWarnings(ctx.db, ctx.chatId, targetJid) : 0;
      const credits = getCredits(ctx.db, targetJid);
      const { listAchievements } = await import('../database');
      const achievements = listAchievements(ctx.db, targetJid);
      const rank = topUsers(ctx.db, 1000).findIndex((u) => u.jid === targetJid) + 1;
      const profile = getProfileFields(ctx.db, targetJid);
      const profileLines = [
        profile.bio ? `• 📝 Bio: ${profile.bio}` : null,
        profile.color ? `• 🎨 Color: ${profile.color}` : null,
        profile.background ? `• 🖼️ Fondo: ${profile.background}` : null,
      ].filter(Boolean);
      await ctx.reply(
        `*Perfil de ${targetName}*\n\n` +
          `• Nivel: ${info.level}\n` +
          `• XP: ${info.xp} (faltan ${info.xpForNextLevel - info.xp} para el nivel ${info.level + 1})\n` +
          `• Créditos: ${credits} 🪙\n` +
          `• Ranking del grupo: ${rank > 0 ? `#${rank}` : 'sin clasificar'}\n` +
          `• Advertencias: ${warns}\n` +
          `• Logros: ${achievements.length > 0 ? achievements.join(', ') : 'ninguno todavía, échale ganas'}` +
          (profileLines.length > 0 ? `\n${profileLines.join('\n')}` : '') +
          (targetJid === ctx.senderJid ? `\n\nPersonaliza tu tarjeta con /editarperfil.` : ''),
      );
    },
  },
  {
    name: 'setbio',
    description: 'Poner tu biografía en la tarjeta de perfil (máx. 150 caracteres).',
    usage: '/setbio <texto>',
    category: 'general',
    handler: async (ctx) => {
      const bio = sanitize(ctx.text, 150);
      if (!bio) {
        await ctx.reply('Escribe tu bio, wey. Uso: /setbio Soy el jefe del grupo 😎');
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'bio', bio);
      await ctx.reply(`📝 *Bio guardada, wey.*\n\n"${bio}"\n\nMírala con /perfil.`);
    },
  },
  {
    name: 'setcolor',
    description: 'Cambiar el color de tu tarjeta de perfil (nombre o código hex).',
    usage: '/setcolor <color|#hex>',
    category: 'general',
    handler: async (ctx) => {
      const hex = resolveColor(ctx.args[0] ?? '');
      if (!hex) {
        await ctx.reply(
          'Nel, ese color no lo conozco, wey. Uso: /setcolor rojo o /setcolor #FF5733\n\nColores: rojo, azul, verde, morado, rosa, dorado, amarillo, naranja, negro, blanco, gris, celeste, turquesa, café, lima, coral.',
        );
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'color', hex);
      await ctx.reply(`🎨 *Color guardado, wey.*\n\nTu tarjeta ahora es ${hex}. Mírala con /perfil.`);
    },
  },
  {
    name: 'setfondo',
    description: 'Cambiar el fondo de tu tarjeta: color, gradiente o responde a una imagen.',
    usage: '/setfondo <color|gradiente|#hex>',
    category: 'general',
    handler: async (ctx) => {
      // Si responde a una imagen (o manda una con el comando), esa imagen es el fondo.
      const media = await downloadQuotedOrOwnMedia(ctx);
      if (media && media.kind === 'image') {
        try {
          const dir = path.join(ctx.config.dataDir, 'profile-bg');
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, `${shortJid(ctx.senderJid)}.jpg`);
          await sharp(media.buffer, { failOnError: false }).resize(800, 450, { fit: 'cover' }).jpeg({ quality: 80 }).toFile(file);
          setProfileField(ctx.db, ctx.senderJid, 'background', 'imagen');
          await ctx.reply('🖼️ *Fondo guardado, wey.*\n\nTu tarjeta ahora usa esa imagen de fondo. Mírala con /perfil.');
          return;
        } catch {
          await ctx.reply('Nel, wey, no pude usar esa imagen de fondo. Manda otra o usa un color: /setfondo atardecer');
          return;
        }
      }
      const raw = (ctx.args[0] ?? '').toLowerCase().trim();
      if (!raw) {
        await ctx.reply(
          '¿Qué fondo quieres, wey? Uso: /setfondo <color|gradiente> o responde a una imagen con /setfondo\n\nGradientes: atardecer, neón, mar, bosque, fuego, noche, dulce, selva.\nColores: rojo, azul, verde, morado, rosa, dorado... o un código #FF5733.',
        );
        return;
      }
      const hex = resolveColor(raw);
      const fondo = GRADIENT_NAMES.has(raw) ? raw : hex;
      if (!fondo) {
        await ctx.reply('Nel, ese fondo no lo conozco, wey. Prueba un gradiente (atardecer, neón, mar...) o un color (#FF5733).');
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'background', fondo);
      await ctx.reply(`🖼️ *Fondo guardado, wey.*\n\nTu tarjeta ahora usa el fondo "${fondo}". Mírala con /perfil.`);
    },
  },
  {
    name: 'editarperfil',
    description: 'Personalizar tu tarjeta: bio, color y fondo.',
    usage: '/editarperfil [bio|color|fondo] <valor>',
    category: 'general',
    handler: async (ctx) => {
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const rest = ctx.args.slice(1).join(' ');
      const profile = getProfileFields(ctx.db, ctx.senderJid);
      if (sub === 'bio') {
        const bio = sanitize(rest, 150);
        if (!bio) {
          await ctx.reply('Escribe tu bio, wey. Uso: /editarperfil bio Soy el jefe del grupo 😎');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'bio', bio);
        await ctx.reply(`📝 *Bio guardada, wey.*\n\n"${bio}"`);
        return;
      }
      if (sub === 'color') {
        const hex = resolveColor(ctx.args[1] ?? '');
        if (!hex) {
          await ctx.reply('Nel, ese color no lo conozco, wey. Uso: /editarperfil color rojo o /editarperfil color #FF5733');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'color', hex);
        await ctx.reply(`🎨 *Color guardado, wey.*\n\nTu tarjeta ahora es ${hex}.`);
        return;
      }
      if (sub === 'fondo') {
        const raw = (ctx.args[1] ?? '').toLowerCase().trim();
        const fondo = GRADIENT_NAMES.has(raw) ? raw : resolveColor(raw);
        if (!fondo) {
          await ctx.reply('Nel, ese fondo no lo conozco, wey. Uso: /editarperfil fondo atardecer (o responde a una imagen con /setfondo).');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'background', fondo);
        await ctx.reply(`🖼️ *Fondo guardado, wey.*\n\nTu tarjeta ahora usa el fondo "${fondo}".`);
        return;
      }
      await ctx.reply(
        `✏️ *Editar tu perfil, ${ctx.senderName}*\n\n` +
          `• 📝 Bio: ${profile.bio ?? 'sin bio todavía'}\n` +
          `• 🎨 Color: ${profile.color ?? 'sin color todavía'}\n` +
          `• 🖼️ Fondo: ${profile.background ?? 'sin fondo todavía'}\n\n` +
          `Para cambiar algo:\n` +
          `• /editarperfil bio <texto> — tu biografía (máx. 150 caracteres)\n` +
          `• /editarperfil color <color|#hex> — ej: rojo, azul, #FF5733\n` +
          `• /editarperfil fondo <gradiente|color> — ej: atardecer, neón, mar\n` +
          `• /setfondo — responde a una imagen para usarla de fondo\n\n` +
          `Atajos: /setbio, /setcolor, /setfondo. Míralo con /perfil.`,
      );
    },
  },
  {
    name: 'grupo',
    description: 'Mostrar información del grupo.',
    usage: '/grupo',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
      const settings = (await import('../database')).getGroupSettings(ctx.db, ctx.groupId);
      await ctx.reply(
        `*${meta.subject}*\n\n` +
          `• Integrantes: ${meta.participants.length}\n` +
          `• Admins: ${admins.length}\n` +
          `• Creado: ${meta.creation ? new Date(meta.creation * 1000).toLocaleDateString('es-MX') : 'no sé'}\n` +
          `• Bot activado aquí: ${settings.enabled ? 'sí ✅' : 'no ❌ (un admin debe usar /activar)'}\n` +
          `• Bienvenida: ${settings.welcome ? 'sí' : 'no'} | Despedida: ${settings.goodbye ? 'sí' : 'no'}\n` +
          `• Antispam: ${settings.antispam ? 'sí' : 'no'} | Antilink: ${settings.antilink ? 'sí' : 'no'} | Antiraid: ${settings.antiraid ? 'sí' : 'no'}\n` +
          `• IA conversacional: ${settings.aiChat ? 'sí' : 'no'}`,
      );
    },
  },
  {
    name: 'admins',
    description: 'Mostrar los administradores del grupo.',
    usage: '/admins',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
      if (admins.length === 0) {
        await ctx.reply('Este grupo no tiene admins visibles, qué raro.');
        return;
      }
      const mentions = admins.map((a) => a.id);
      const lines = admins.map((a) => `• @${a.id.split('@')[0]}${a.admin === 'superadmin' ? ' (creador)' : ''}`);
      await ctx.sock.sendMessage(ctx.chatId, { text: `*Admins de este grupo:*\n\n${lines.join('\n')}`, mentions });
    },
  },
  {
    name: 'reglas',
    description: 'Mostrar las reglas del grupo.',
    usage: '/reglas',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const settings = (await import('../database')).getGroupSettings(ctx.db, ctx.groupId);
      if (!settings.rules) {
        await ctx.reply('Este grupo todavía no tiene reglas. Un admin puede ponerlas con /setrules <reglas>.');
        return;
      }
      await ctx.reply(`*Reglas del grupo:*\n\n${settings.rules}`);
    },
  },
];
