/** Utilidades de texto: slang, azar, limpieza y formato. */

export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function pickMany<T>(arr: readonly T[], n: number): T[] {
  const copy = [...arr];
  const out: T[] = [];
  while (copy.length > 0 && out.length < n) {
    out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
  }
  return out;
}

/** Quita caracteres de control y recorta. Nunca confíes en texto crudo del usuario. */
export function sanitize(text: string, maxLen = 2000): string {
  return text
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Extrae el @usuario de un texto (solo dígitos del JID). */
export function extractJidFromMention(text: string): string | null {
  const m = text.match(/@(\d{6,20})/);
  return m ? `${m[1]}@s.whatsapp.net` : null;
}

/** Nombre corto para mostrar (sin dominio). */
export function shortJid(jid: string): string {
  return jid.split('@')[0];
}

/** Formatea un JID como @numero para menciones de WhatsApp. */
export function mentionOf(jid: string): string {
  return `@${shortJid(jid)}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return m > 0 ? `${m}m ${rest}s` : `${rest}s`;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Porcentaje de compatibilidad "aleatorio pero estable" entre dos JIDs. */
export function stablePercent(a: string, b: string): number {
  const key = [a, b].sort().join('|');
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 101;
}
