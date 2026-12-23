import type { CommandContext } from '../types';

/** Mensajes de error estándar, en español mexicano. */

export function notGroup(ctx: CommandContext): Promise<void> {
  return ctx.reply('Ese comando solo funciona en grupos, wey. Aquí no aplica.');
}

export function notAdmin(ctx: CommandContext): Promise<void> {
  return ctx.reply('Nel, compa. Ese comando es solo para administradores del grupo.');
}

export function botNotAdmin(ctx: CommandContext): Promise<void> {
  return ctx.reply('No puedo hacer eso porque no soy admin del grupo. Háganme admin primero y luego hablamos.');
}

export function needArgs(ctx: CommandContext, usage: string): Promise<void> {
  return ctx.reply(`Te faltó algo, wey. Uso: ${usage}`);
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
