import type Database from 'better-sqlite3';
import type { WASocket, WAMessage } from '@whiskeysockets/baileys';
import type { BotConfig } from './config';
import type { AiClient } from './ai/gemini';

/** Contexto que recibe cada comando. */
export interface CommandContext {
  sock: WASocket;
  db: Database.Database;
  ai: AiClient | null;
  config: BotConfig;
  /** Mensaje original de Baileys. */
  msg: WAMessage;
  /** JID del grupo o del chat. */
  chatId: string;
  /** null cuando es chat privado. */
  groupId: string | null;
  isGroup: boolean;
  /** JID del que envió el mensaje. */
  senderJid: string;
  senderName: string;
  /** ¿El que envió es admin del grupo? */
  isSenderAdmin: boolean;
  /** ¿El bot es admin del grupo? */
  isBotAdmin: boolean;
  /** JID del bot. */
  botJid: string;
  /** Argumentos después del comando. */
  args: string[];
  /** Texto completo después del comando. */
  text: string;
  /** JIDs mencionados en el mensaje. */
  mentionedJids: string[];
  /** Mensaje citado (si el usuario respondió a un mensaje). */
  quoted: WAMessage | null;
  /** Responder en el mismo chat (cita el mensaje original). */
  reply: (text: string) => Promise<void>;
  /** Enviar texto sin citar. */
  send: (text: string) => Promise<void>;
}

export interface CommandDef {
  name: string;
  aliases?: string[];
  description: string;
  usage: string;
  category: 'general' | 'ia' | 'stickers' | 'juegos' | 'social' | 'admin' | 'musica' | 'descargas' | 'economia' | 'utilidades' | 'cartas' | 'interacciones' | 'grupo' | 'policia';
  /** Solo administradores del grupo. */
  adminOnly?: boolean;
  /** Solo funciona en grupos. */
  groupOnly?: boolean;
  /** Solo funciona si el bot es admin del grupo. */
  requiresBotAdmin?: boolean;
  handler: (ctx: CommandContext) => Promise<void>;
}

export interface GroupSettings {
  enabled: boolean;
  welcome: boolean;
  welcomeText: string;
  goodbye: boolean;
  goodbyeText: string;
  antispam: boolean;
  antilink: boolean;
  antiraid: boolean;
  aiChat: boolean;
  xpEnabled: boolean;
  /** Interacciones con GIF (Lote 5): /beso, /abrazo, /bonk... Solo si un admin las activó. */
  interactions: boolean;
  maxWarns: number;
  warnAction: 'kick' | 'mute' | 'none';
  rules: string;
}

export const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  enabled: false,
  welcome: true,
  welcomeText: '¡Órale, {nombre}! Bienvenido al grupo {grupo} 🎉 Pásale, aquí se cotorrea chido. Escribe /menu para ver lo que puedo hacer.',
  goodbye: true,
  goodbyeText: 'Se nos fue {nombre}... ni modo, compa. Que te vaya bien 👋',
  antispam: true,
  antilink: false,
  antiraid: false,
  aiChat: false,
  xpEnabled: true,
  interactions: false,
  maxWarns: 3,
  warnAction: 'kick',
  rules: '',
};

export interface XpInfo {
  xp: number;
  level: number;
  xpForNextLevel: number;
  xpIntoLevel: number;
}
