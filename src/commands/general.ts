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

/** Etiqueta corta por categoría para la vista vieja de categoría. */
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

/**
 * Secciones del menú estilo FMA, en el orden exacto de la página del
 * menú del Xavison Bot (wabot.fmalab.app/menu?bot=56950413449), con sus
 * descripciones literales y sus marcas (grupos/admins). Son 23: la
 * sección "Economía" del FMA NO está — su nombre tapaba la categoría
 * economía del registro y /menu economia nunca la mostraba; /registro
 * (el único comando que quedaba ahí) vive en "Dinero rápido". Cada
 * comando del bot vive en UNA sola sección; los 5 de meta (/ping,
 * /info, /estado, /ayuda, /menu) van en la cabecera, fuera de las
 * secciones. La repartición sigue las descripciones del FMA: "Dinero
 * rápido" son los ingresos de un toque, "Banco y mercado" los créditos,
 * "Gacha" el comercio de cartas, "Cartas anime" el sorteo y la
 * colección, "Perfil y objetos" la tarjeta/tienda/tops y "Perfil" el
 * RPG clásico. Interacciones se deriva del registro (98 acciones).
 */
interface FmaMenuSection {
  name: string;
  emoji: string;
  badge?: 'grupos' | 'admins';
  desc: string;
  aliases: string[];
  commands: string[];
}

const INTERACCIONES_COMMANDS = (): string[] =>
  listCommands()
    .filter((c) => c.category === 'interacciones')
    .map((c) => c.name);

export const FMA_MENU_SECTIONS: FmaMenuSection[] = [
  {
    name: 'Juegos en el chat',
    emoji: '🎲',
    desc: 'Partidas para varios jugadores con tableros en imagen.',
    aliases: ['juegos'],
    commands: ['ttt', 'c4', 'duelo', 'ahorcado', 'anagrama', 'completa', 'distinto', 'adivinapj', 'adivina', 'mayormenor', 'impostor', 'uno', 'mafia', 'damas', 'naval', 'wordle', 'aceptar', 'rendirse', 'respuesta', 'juego', 'adivinanza', 'mates', '8ball', 'frase', 'meme', 'reto', 'roast', 'ship'],
  },
  {
    name: 'Minijuegos rápidos',
    emoji: '⚡',
    desc: 'Trivia, piedra, papel o tijera y Chat con el Bot',
    aliases: ['minijuegos'],
    commands: ['trivia', 'triviagrupo', 'ppt'],
  },
  {
    name: 'La Torre',
    emoji: '🗼',
    desc: 'Acción 3D en el navegador: 100 pisos con el equipo que ganas en el chat',
    aliases: [],
    commands: ['torre'],
  },
  {
    name: 'Arcade 3D',
    emoji: '🕹️',
    desc: 'Cinco juegos 3D en el navegador con premios en créditos',
    aliases: ['arcade'],
    commands: ['arcade', 'carrera', 'aterriza', 'prisma', 'ritmo', 'rebote', 'premio'],
  },
  {
    name: 'Cartas anime',
    emoji: '🃏',
    badge: 'grupos',
    desc: 'Saca personajes de anime, colecciónalos y juega en la arena web',
    aliases: ['cartas'],
    commands: ['rw', 'c', 'coleccion', 'carta', 'album', 'arena', 'personajes', 'favorita', 'deseos'],
  },
  {
    name: 'Aldea de cartas',
    emoji: '🏡',
    desc: 'Pon a tus cartas a trabajar mientras no estás y cobra monedas y XP',
    aliases: ['aldea'],
    commands: ['aldea', 'cosechar'],
  },
  {
    name: 'Dinero rápido',
    emoji: '💸',
    desc: 'Trabaja, roba, pesca o arriésgate: un comando, una historia y ganas o pierdes',
    aliases: ['dinero'],
    commands: ['trabajar', 'robar', 'pescar', 'minar', 'crimen', 'hackear', 'cazar', 'aventura', 'mendigar', 'streamear', 'prostituirse', 'apostar', 'registro'],
  },
  {
    name: 'Perfil y objetos',
    emoji: '🎒',
    desc: 'Tu tarjeta de perfil, tienda, objetos y tops',
    aliases: ['objetos'],
    commands: ['perfil', 'editarperfil', 'setbio', 'setcolor', 'setfondo', 'tienda', 'comprar', 'inventario', 'usar', 'ranking'],
  },
  {
    name: 'Ciudad Neón',
    emoji: '🌆',
    badge: 'grupos',
    desc: 'Mapa interactivo y misión cooperativa del grupo',
    aliases: ['ciudad'],
    commands: ['ciudad', 'contrato'],
  },
  {
    name: 'Banco y mercado',
    emoji: '🏦',
    badge: 'grupos',
    desc: 'Guarda tus créditos y compra o vende a otros jugadores',
    aliases: ['banco', 'mercado'],
    commands: ['banco', 'depositar', 'retirar', 'transferir'],
  },
  {
    name: 'Robos y policía',
    emoji: '🚔',
    desc: 'Roba créditos ficticios, protégete o sal de patrulla',
    aliases: ['robos', 'policia'],
    commands: ['blindaje', 'botin', 'casos', 'defensa', 'investigar', 'patrullar', 'policia', 'riesgo'],
  },
  {
    name: 'Casino',
    emoji: '🎰',
    desc: 'Ruleta 3D, blackjack y bote del grupo',
    aliases: [],
    commands: ['ruleta', 'blackjack', 'bj', 'bote', 'entrarbote', 'verificarbote', 'tragamonedas'],
  },
  {
    name: 'Gacha',
    emoji: '🎴',
    desc: 'RPG clásico: saca personajes, reclámalos, vota y comercia',
    aliases: [],
    commands: ['mercado', 'vender', 'oferta', 'compraroferta', 'cancelaroferta', 'regalar', 'secuestrar', 'subasta', 'mejorar', 'liberar', 'cambio', 'aceptarcambio'],
  },
  // Sin sección "Economía": su nombre tapaba la categoría economía del
  // registro y /menu economia nunca la mostraba. /registro vive en
  // "Dinero rápido" y /menu economia abre la categoría (29 comandos).
  {
    name: 'Perfil',
    emoji: '👤',
    desc: 'RPG clásico: nivel, cumpleaños, pareja, amigos e insignias',
    aliases: [],
    commands: ['diario', 'apodo'],
  },
  {
    name: 'Stickers',
    emoji: '🎨',
    desc: 'Stickers normales, con sonido o listos en un paso',
    aliases: [],
    commands: ['sticker', 'stickeranimado', 'stickertexto', 'audio30', 'sp', 'pack', 'buscapack', 'reaccionsticker', 'wm', 'sapro'],
  },
  {
    name: 'Editar vídeo y audio',
    emoji: '🎬',
    desc: 'Quitar franjas, recortar, subir el volumen y pasar a MP3, MP4 o imagen',
    aliases: ['editar', 'video'],
    commands: ['cortar', 'sinfranjas', 'volumen', 'tomp3', 'tomp4', 'quality', 'rezise', 'toimg', 'tomedia'],
  },
  {
    name: 'Descargas y herramientas',
    emoji: '⬇️',
    desc: 'Vídeos de TikTok, Instagram, X y YouTube, manga y utilidades rápidas',
    aliases: ['descargas', 'herramientas'],
    commands: ['tt', 'ig', 'tw', 'yt', 'manga', 'mangadl', 'play', 'ytvideo', 'calcular', 'hora', 'formato', 'dado', 'moneda', 'ia', 'explicar', 'ocr', 'prompts', 'reset', 'resumir', 'traducir', 'transcribir'],
  },
  {
    name: 'Grupo y participantes',
    emoji: '👥',
    badge: 'grupos',
    desc: 'Registro, reglas, AFK, encuestas y reportes',
    aliases: ['grupo'],
    commands: ['registrar', 'reglas', 'afk', 'encuesta', 'reportar', 'grupo', 'admins', 'wallpaper'],
  },
  {
    name: 'Interacciones',
    emoji: '💞',
    badge: 'grupos',
    desc: 'Besos, abrazos, bonks y más con GIF, y el vínculo entre miembros',
    aliases: [],
    commands: [],
  },
  {
    name: 'Control',
    emoji: '🛡️',
    badge: 'admins',
    desc: 'Antispam, antiporno, antirrobo, filtros, roles y actividad',
    aliases: [],
    commands: ['activar', 'desactivar', 'antispam', 'antilink', 'antiraid', 'antiporno', 'noporn', 'filtro', 'apagar', 'configurar', 'autoresp', 'mute', 'unmute', 'mutados', 'inactivos', 'analiticas', 'horario', 'borrarbot', 'actividad'],
  },
  {
    name: 'Moderación',
    emoji: '🔨',
    badge: 'admins',
    desc: 'Advertencias, expulsiones, reportes, antibots y radar',
    aliases: ['moderacion'],
    commands: ['warn', 'unwarn', 'warnings', 'advertencias', 'ban', 'radar', 'reportes', 'gestion', 'resolver', 'aprobar', 'cerrar', 'abrir', 'borrar', 'promover', 'antibots', 'reportarfallo'],
  },
  {
    name: 'Organización',
    emoji: '📋',
    badge: 'admins',
    desc: 'Reglas, bienvenidas, avisos, menciones y eventos',
    aliases: ['organizacion'],
    commands: ['bienvenida', 'despedida', 'aviso', 'evento', 'notificar', 'todos', 'setnombre', 'setdesc', 'setfoto', 'setrules', 'recibido'],
  },
  {
    name: 'Tu propio bot',
    emoji: '🤖',
    desc: 'Convierte tu número en un bot y personalízalo desde una web',
    aliases: [],
    commands: ['botpublico', 'premium', 'subbots', 'migrupo'],
  },
];

/** Comandos de una sección (Interacciones se deriva del registro). */
export function fmaSectionCommands(section: FmaMenuSection): string[] {
  return section.name === 'Interacciones' ? INTERACCIONES_COMMANDS() : section.commands;
}

/** Comandos de meta del bot, fuera de las secciones (van en la cabecera). */
export const MENU_META_COMMANDS = ['ping', 'info', 'estado', 'ayuda', 'menu'];

/** Comandos por página en la vista de categoría. */
const MENU_PAGE_SIZE = 25;

function normalizeCat(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Menú inicial: secciones del FMA con conteo — cabe en una pantalla. */
export function buildMenuCompact(prefix: string): string {
  const cmds = listCommands();
  const lines: string[] = [
    `🤖 *CHAKA BOT* — ${cmds.length} comandos`,
    `${prefix}menu <sección> para ver`,
    `⚡ ${MENU_META_COMMANDS.map((c) => `${prefix}${c}`).join(' · ')}`,
    '',
  ];
  for (const section of FMA_MENU_SECTIONS) {
    const n = fmaSectionCommands(section).length;
    if (n) lines.push(`${section.emoji} ${section.name} (${n})${section.badge ? ` · ${section.badge}` : ''}`);
  }
  return lines.join('\n');
}

/** Busca una sección del FMA por nombre o alias (sin acentos ni espacios). */
export function findFmaSection(raw: string): FmaMenuSection | null {
  const norm = normalizeCat(raw);
  return (
    FMA_MENU_SECTIONS.find(
      (s) => normalizeCat(s.name) === norm || s.aliases.some((a) => normalizeCat(a) === norm),
    ) ?? null
  );
}

/** Vista de una sección del FMA: sus comandos con descripción, paginada. */
export function buildMenuSection(prefix: string, section: FmaMenuSection, page: number): string {
  const all = listCommands();
  const names = fmaSectionCommands(section);
  const cmds = names
    .map((name) => all.find((c) => c.name === name))
    .filter((c): c is (typeof all)[number] => Boolean(c));
  const pages = Math.max(1, Math.ceil(cmds.length / MENU_PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  const slice = cmds.slice((p - 1) * MENU_PAGE_SIZE, p * MENU_PAGE_SIZE);
  const lines: string[] = [
    `${section.emoji} ${section.name} (${cmds.length})${section.badge ? ` · ${section.badge}` : ''}`,
    section.desc,
    '',
  ];
  for (const c of slice) lines.push(`${prefix}${c.name} — ${c.description}`);
  if (pages > 1) lines.push('', p < pages ? `pág. ${p}/${pages} · ${prefix}menu ${section.name} ${p + 1}` : `pág. ${p}/${pages}`);
  return lines.join('\n');
}

/** Vista vieja de una categoría del registro (compatibilidad: /menu general, /menu ia...). */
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
    description: 'Muestra el menú: secciones del FMA o una sección.',
    usage: '/menu [sección] [página]',
    category: 'general',
    handler: async (ctx) => {
      const prefix = ctx.config.commandPrefix;
      // Último argumento numérico = página; el resto es el nombre de la
      // sección (puede tener espacios: "cartas anime", "dinero rápido").
      const rawArgs = [...ctx.args];
      let page = 1;
      const last = rawArgs[rawArgs.length - 1];
      if (last && /^\d+$/.test(last) && rawArgs.length > 1) {
        page = Number.parseInt(last, 10) || 1;
        rawArgs.pop();
      }
      const sectionArg = rawArgs.join(' ');
      if (!sectionArg) {
        const text = buildMenuCompact(prefix);
        try {
          const chips = FMA_MENU_SECTIONS.filter((s) => fmaSectionCommands(s).length > 0).map(
            (s) => `${s.name} (${fmaSectionCommands(s).length})`,
          );
          const img = await renderMenuBanner(listCommands().length, chips);
          await replyImage(ctx, img, text);
        } catch {
          await ctx.reply(text);
        }
        return;
      }
      const section = findFmaSection(sectionArg);
      if (section) {
        await ctx.reply(buildMenuSection(prefix, section, page));
        return;
      }
      const cat = [...new Set(listCommands().map((c) => c.category))].find((c) => normalizeCat(c) === normalizeCat(sectionArg));
      if (!cat) {
        await ctx.reply(`no, esa sección no existe. ${prefix}menu para verlas.`);
        return;
      }
      await ctx.reply(buildMenuCategory(prefix, cat, page) ?? 'no, esa sección no existe.');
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
