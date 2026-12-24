import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import type { CommandDef } from '../types';
import { listCommands } from './registry';
import { getBotState, formatUptime } from '../bot/state';
import { getXpInfo, topUsers, getCredits, getProfileFields, setProfileField } from '../database';
import { mentionOf, sanitize, shortJid } from '../utils/text';
import { downloadQuotedOrOwnMedia } from './helpers';
import { renderMenuBanner, renderProfileCard, fetchAvatar, replyImage } from '../media/visual';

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

/** Etiqueta corta por categoría para el menú compacto. */
const CATEGORY_SHORT: Record<string, string> = {
  general: '📋 general',
  ia: '🤖 ia',
  stickers: '🎨 stickers',
  juegos: '🎲 juegos',
  social: '👥 social',
  admin: '🛡️ admin',
  musica: '🎵 música',
  descargas: '⬇️ descargas',
  economia: '💰 economía',
  cartas: '🃏 cartas',
  interacciones: '💞 interacciones',
  utilidades: '🔧 utilidades',
  policia: '🚔 policía',
};

/** Orden fijo de las categorías en el menú. */
const CATEGORY_ORDER = ['economia', 'cartas', 'juegos', 'interacciones', 'general', 'ia', 'stickers', 'social', 'admin', 'musica', 'descargas', 'utilidades', 'policia'];

/** Etiqueta sin emoji por categoría (para el banner del menú: en SVG no salen emojis). */
const CATEGORY_LABEL: Record<string, string> = {
  general: 'general',
  ia: 'ia',
  stickers: 'stickers',
  juegos: 'juegos',
  social: 'social',
  admin: 'admin',
  musica: 'música',
  descargas: 'descargas',
  economia: 'economía',
  cartas: 'cartas',
  interacciones: 'interacciones',
  utilidades: 'utilidades',
  policia: 'policía',
};

/** Comandos por página en la vista de categoría. */
const MENU_PAGE_SIZE = 25;

function normalizeCat(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Menú inicial: solo categorías con conteo — cabe en una pantalla. */
export function buildMenuCompact(prefix: string): string {
  const cmds = listCommands();
  const counts = new Map<string, number>();
  for (const c of cmds) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
  const lines: string[] = [`🤖 *CHAKA BOT* — ${cmds.length} comandos`, `${prefix}menu <categoria> para ver`, ''];
  for (const cat of CATEGORY_ORDER) {
    const n = counts.get(cat);
    if (n) lines.push(`${CATEGORY_SHORT[cat] ?? cat} (${n})`);
  }
  // Categorías fuera del orden fijo, por si aparece una nueva.
  for (const [cat, n] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!CATEGORY_ORDER.includes(cat)) lines.push(`${CATEGORY_SHORT[cat] ?? cat} (${n})`);
  }
  return lines.join('\n');
}

/** Vista de una categoría: solo sus comandos, paginada. */
export function buildMenuCategory(prefix: string, category: string, page: number): string | null {
  const cmds = listCommands().filter((c) => c.category === category);
  if (cmds.length === 0) return null;
  const pages = Math.max(1, Math.ceil(cmds.length / MENU_PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  const slice = cmds.slice((p - 1) * MENU_PAGE_SIZE, p * MENU_PAGE_SIZE);
  const lines: string[] = [`${CATEGORY_SHORT[category] ?? category} (${cmds.length})`];
  for (const c of slice) lines.push(`${prefix}${c.name} — ${c.description}`);
  if (pages > 1) lines.push('', p < pages ? `pág. ${p}/${pages} · ${prefix}menu ${category} ${p + 1}` : `pág. ${p}/${pages}`);
  return lines.join('\n');
}

export const generalCommands: CommandDef[] = [
  {
    name: 'menu',
    description: 'Muestra el menú: categorías o una categoría.',
    usage: '/menu [categoria] [página]',
    category: 'general',
    handler: async (ctx) => {
      const prefix = ctx.config.commandPrefix;
      const arg = ctx.args[0];
      if (!arg) {
        const text = buildMenuCompact(prefix);
        try {
          const counts = new Map<string, number>();
          for (const c of listCommands()) counts.set(c.category, (counts.get(c.category) ?? 0) + 1);
          const chips = [
            ...CATEGORY_ORDER.filter((cat) => counts.get(cat)).map((cat) => `${CATEGORY_LABEL[cat] ?? cat} (${counts.get(cat)})`),
            ...[...counts.entries()]
              .filter(([cat]) => !CATEGORY_ORDER.includes(cat))
              .sort((a, b) => a[0].localeCompare(b[0]))
              .map(([cat, n]) => `${CATEGORY_LABEL[cat] ?? cat} (${n})`),
          ];
          const img = await renderMenuBanner(listCommands().length, chips);
          await replyImage(ctx, img, text);
        } catch {
          await ctx.reply(text);
        }
        return;
      }
      const cat = [...new Set(listCommands().map((c) => c.category))].find((c) => normalizeCat(c) === normalizeCat(arg));
      if (!cat) {
        await ctx.reply(`no, esa categoría no existe. ${prefix}menu para verlas.`);
        return;
      }
      const page = Number.parseInt(ctx.args[1] ?? '1', 10) || 1;
      await ctx.reply(buildMenuCategory(prefix, cat, page) ?? 'no, esa categoría no existe.');
    },
  },
  {
    name: 'ayuda',
    aliases: ['help'],
    description: 'Explica cómo usar el bot o un comando.',
    usage: '/ayuda [comando]',
    category: 'general',
    handler: async (ctx) => {
      const target = ctx.args[0]?.toLowerCase();
      if (!target) {
        await ctx.reply(
          '/menu para ver los comandos, /ayuda <comando> para uno en concreto.\n' +
            'los comandos empiezan con / · para un sticker responde una foto con /sticker · para charlar usa /ia o mencióname.',
        );
        return;
      }
      const cmds = listCommands();
      const found = cmds.find((c) => c.name === target || c.aliases?.includes(target));
      if (!found) {
        await ctx.reply(`no, ese comando no existe. manda /menu para ver los que hay.`);
        return;
      }
      await ctx.reply(
        `*${ctx.config.commandPrefix}${found.name}* — ${found.description}\nUso: ${found.usage}` +
          (found.aliases?.length ? `\nAlias: ${found.aliases.map((a) => ctx.config.commandPrefix + a).join(', ')}` : '') +
          (found.adminOnly ? '\n⚠️ solo admins.' : '') +
          (found.groupOnly ? '\n⚠️ solo en grupos.' : ''),
      );
    },
  },
  {
    name: 'ping',
    description: 'Muestra la latencia real del bot.',
    usage: '/ping',
    category: 'general',
    handler: async (ctx) => {
      const start = Date.now();
      const msgTs = Number(ctx.msg.messageTimestamp ?? 0) * 1000;
      const latency = msgTs > 0 ? Math.max(0, start - msgTs) : 0;
      await ctx.reply(`🏓 pong · ${latency} ms · online: ${formatUptime()}`);
    },
  },
  {
    name: 'info',
    description: 'Muestra la info del bot.',
    usage: '/info',
    category: 'general',
    handler: async (ctx) => {
      const state = getBotState();
      await ctx.reply(
        `*CHAKA BOT* · v1.0.0 · ${listCommands().length} comandos\n` +
          `IA: ${ctx.ai?.available ? 'Gemini ✅' : 'sin configurar'}\n` +
          `Conexión: ${state.connected ? 'online ✅' : 'offline ❌'} · online: ${formatUptime()}`,
      );
    },
  },
  {
    name: 'estado',
    description: 'Muestra el estado de la conexión.',
    usage: '/estado',
    category: 'general',
    handler: async (ctx) => {
      const state = getBotState();
      await ctx.reply(
        `*Estado de CHAKA BOT*\n` +
          `WhatsApp: ${state.connected ? 'conectado ✅' : 'desconectado ❌'} · online: ${formatUptime()}\n` +
          `Mensajes: ${state.messagesProcessed} · comandos: ${state.commandsExecuted} · IA: ${state.aiCalls} · stickers: ${state.stickersCreated}` +
          (state.lastDisconnectReason ? `\nÚltima caída: ${state.lastDisconnectReason}` : '') +
          (state.qrAvailable ? `\nHay un QR esperando (mira la terminal).` : ''),
      );
    },
  },
  {
    name: 'perfil',
    description: 'Muestra tu perfil: XP, nivel, créditos, bio, color y fondo.',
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
      const caption =
        `*Perfil de ${targetName}*\n` +
        `nivel ${info.level} · XP ${info.xp} (faltan ${info.xpForNextLevel - info.xp} para el ${info.level + 1}) · 🪙 ${credits}\n` +
        `ranking: ${rank > 0 ? `#${rank}` : 'sin clasificación'} · ⚠️ ${warns} · logros: ${achievements.length > 0 ? achievements.join(', ') : 'ninguno'}` +
        (profileLines.length > 0 ? `\n${profileLines.join('\n')}` : '') +
        (targetJid === ctx.senderJid ? `\n/editarperfil para personalizar tu tarjeta.` : '');
      try {
        const avatar = await fetchAvatar(ctx.sock, targetJid);
        let bgImage: Buffer | undefined;
        if (profile.background === 'imagen') {
          try {
            const file = path.join(ctx.config.dataDir, 'profile-bg', `${shortJid(targetJid)}.jpg`);
            if (fs.existsSync(file)) bgImage = fs.readFileSync(file);
          } catch {
            /* sin fondo: se usa el gradiente */
          }
        }
        const img = await renderProfileCard({
          name: targetName.replace(/^@/, ''),
          level: info.level,
          xp: info.xp,
          xpForNextLevel: info.xpForNextLevel,
          xpIntoLevel: info.xpIntoLevel,
          credits,
          rank: rank > 0 ? rank : null,
          warns,
          achievements,
          bio: profile.bio,
          color: profile.color,
          background: profile.background,
          avatar,
          bgImage,
        });
        await replyImage(ctx, img, caption);
      } catch {
        await ctx.reply(caption);
      }
    },
  },
  {
    name: 'setbio',
    description: 'Pon tu bio en la tarjeta de perfil (máx. 150 caracteres).',
    usage: '/setbio <texto>',
    category: 'general',
    handler: async (ctx) => {
      const bio = sanitize(ctx.text, 150);
      if (!bio) {
        await ctx.reply('Escribe tu bio. Uso: /setbio Soy el mejor del grupo 😎');
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'bio', bio);
      await ctx.reply(`📝 bio guardada: "${bio}"`);
    },
  },
  {
    name: 'setcolor',
    description: 'Cambia el color de tu tarjeta de perfil (nombre o código hex).',
    usage: '/setcolor <color|#hex>',
    category: 'general',
    handler: async (ctx) => {
      const hex = resolveColor(ctx.args[0] ?? '');
      if (!hex) {
        await ctx.reply('no, ese color no existe. /setcolor rojo o /setcolor #FF5733');
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'color', hex);
      await ctx.reply(`🎨 color guardado: ${hex}`);
    },
  },
  {
    name: 'setfondo',
    description: 'Cambia el fondo de tu tarjeta: color, gradiente o responde una imagen.',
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
          await ctx.reply('🖼️ fondo guardado (esta imagen).');
          return;
        } catch {
          await ctx.reply('no, no pude usar esa imagen. prueba otra o /setfondo atardecer');
          return;
        }
      }
      const raw = (ctx.args[0] ?? '').toLowerCase().trim();
      if (!raw) {
        await ctx.reply('¿qué fondo? /setfondo <color|gradiente> o responde una imagen. gradientes: atardecer, neón, mar, bosque, fuego, noche, dulce, selva.');
        return;
      }
      const hex = resolveColor(raw);
      const fondo = GRADIENT_NAMES.has(raw) ? raw : hex;
      if (!fondo) {
        await ctx.reply('no, ese fondo no existe. prueba atardecer, neón, mar... o un color #FF5733.');
        return;
      }
      setProfileField(ctx.db, ctx.senderJid, 'background', fondo);
      await ctx.reply(`🖼️ fondo guardado: "${fondo}".`);
    },
  },
  {
    name: 'editarperfil',
    description: 'Personaliza tu tarjeta: bio, color y fondo.',
    usage: '/editarperfil [bio|color|fondo] <valor>',
    category: 'general',
    handler: async (ctx) => {
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const rest = ctx.args.slice(1).join(' ');
      const profile = getProfileFields(ctx.db, ctx.senderJid);
      if (sub === 'bio') {
        const bio = sanitize(rest, 150);
        if (!bio) {
          await ctx.reply('Escribe tu bio. Uso: /editarperfil bio Soy el mejor del grupo 😎');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'bio', bio);
        await ctx.reply(`📝 bio guardada: "${bio}"`);
        return;
      }
      if (sub === 'color') {
        const hex = resolveColor(ctx.args[1] ?? '');
        if (!hex) {
          await ctx.reply('no, ese color no existe. /editarperfil color rojo o #FF5733');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'color', hex);
        await ctx.reply(`🎨 color guardado: ${hex}`);
        return;
      }
      if (sub === 'fondo') {
        const raw = (ctx.args[1] ?? '').toLowerCase().trim();
        const fondo = GRADIENT_NAMES.has(raw) ? raw : resolveColor(raw);
        if (!fondo) {
          await ctx.reply('no, ese fondo no existe. /editarperfil fondo atardecer');
          return;
        }
        setProfileField(ctx.db, ctx.senderJid, 'background', fondo);
        await ctx.reply(`🖼️ fondo guardado: "${fondo}"`);
        return;
      }
      await ctx.reply(
        `✏️ *Tu perfil, ${ctx.senderName}*\n` +
          `📝 bio: ${profile.bio ?? 'sin bio'} · 🎨 color: ${profile.color ?? 'sin color'} · 🖼️ fondo: ${profile.background ?? 'sin fondo'}\n` +
          `/editarperfil bio <texto> · /editarperfil color <color|#hex> · /editarperfil fondo <gradiente|color> · /setfondo (responde una imagen)`,
      );
    },
  },
  {
    name: 'grupo',
    description: 'Muestra la info del grupo.',
    usage: '/grupo',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
      const settings = (await import('../database')).getGroupSettings(ctx.db, ctx.groupId);
      await ctx.reply(
        `*${meta.subject}*\n` +
          `miembros: ${meta.participants.length} · admins: ${admins.length} · creado: ${meta.creation ? new Date(meta.creation * 1000).toLocaleDateString('es') : 'no sé'}\n` +
          `bot: ${settings.enabled ? 'activado ✅' : 'desactivado ❌ (/activar)'} · bienvenida: ${settings.welcome ? 'sí' : 'no'} · despedida: ${settings.goodbye ? 'sí' : 'no'}\n` +
          `antispam: ${settings.antispam ? 'sí' : 'no'} · antilink: ${settings.antilink ? 'sí' : 'no'} · antiraid: ${settings.antiraid ? 'sí' : 'no'} · IA: ${settings.aiChat ? 'sí' : 'no'}`,
      );
    },
  },
  {
    name: 'admins',
    description: 'Muestra los admins del grupo.',
    usage: '/admins',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const meta = await ctx.sock.groupMetadata(ctx.groupId);
      const admins = meta.participants.filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
      if (admins.length === 0) {
        await ctx.reply('Este grupo no tiene admins visibles, raro.');
        return;
      }
      const mentions = admins.map((a) => a.id);
      const lines = admins.map((a) => `• @${a.id.split('@')[0]}${a.admin === 'superadmin' ? ' (criador)' : ''}`);
      await ctx.sock.sendMessage(ctx.chatId, { text: `*Admins:*\n${lines.join('\n')}`, mentions });
    },
  },
  {
    name: 'reglas',
    description: 'Muestra las reglas del grupo.',
    usage: '/reglas',
    category: 'general',
    groupOnly: true,
    handler: async (ctx) => {
      if (!ctx.groupId) return;
      const settings = (await import('../database')).getGroupSettings(ctx.db, ctx.groupId);
      if (!settings.rules) {
        await ctx.reply('sin reglas todavía. un admin las pone con /setrules <reglas>.');
        return;
      }
      await ctx.reply(`*Reglas:*\n${settings.rules}`);
    },
  },
];
