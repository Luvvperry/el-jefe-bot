import type { CommandContext } from '../types';

/** Mensajes de error estándar. */

export function notGroup(ctx: CommandContext): Promise<void> {
  return ctx.reply('Este comando solo funciona en grupos. Aquí no vale.');
}

export function notAdmin(ctx: CommandContext): Promise<void> {
  return ctx.reply('No. Este comando es solo para los administradores del grupo.');
}

export function botNotAdmin(ctx: CommandContext): Promise<void> {
  return ctx.reply('No puedo hacer eso porque no soy admin del grupo. Hazme admin primero.');
}

export function needArgs(ctx: CommandContext, usage: string): Promise<void> {
  return ctx.reply(`Falta algo. Uso: ${usage}`);
}

/** Verifica permisos de admin. Devuelve true si todo está en orden. */
export async function requireGroupAdmin(ctx: CommandContext, needBotAdmin = false): Promise<boolean> {
  if (!ctx.isGroup) {
    await notGroup(ctx);
    return false;
  }
  if (!ctx.isSenderAdmin) {
    await notAdmin(ctx);
    return false;
  }
  if (needBotAdmin && !ctx.isBotAdmin) {
    await botNotAdmin(ctx);
    return false;
  }
  return true;
}
