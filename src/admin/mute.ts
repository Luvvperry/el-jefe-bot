import type Database from 'better-sqlite3';

/** Usuarios silenciados por grupo, guardados en group_settings como muted_<jid> = expiración ISO. */

export function muteUser(db: Database.Database, groupId: string, userJid: string, minutes: number): Date {
  const until = new Date(Date.now() + minutes * 60_000);
  db.prepare(
    `INSERT INTO group_settings (group_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value`,
  ).run(groupId, `muted_${userJid}`, until.toISOString());
  return until;
}

export function unmuteUser(db: Database.Database, groupId: string, userJid: string): boolean {
  const info = db.prepare('DELETE FROM group_settings WHERE group_id = ? AND key = ?').run(groupId, `muted_${userJid}`);
  return info.changes > 0;
}

export function isMuted(db: Database.Database, groupId: string, userJid: string): boolean {
  const row = db.prepare('SELECT value FROM group_settings WHERE group_id = ? AND key = ?').get(groupId, `muted_${userJid}`) as { value: string } | undefined;
  if (!row) return false;
  const until = new Date(row.value);
  if (Number.isNaN(until.getTime())) return false;
  if (until.getTime() <= Date.now()) {
    // Expiró: limpiar.
    db.prepare('DELETE FROM group_settings WHERE group_id = ? AND key = ?').run(groupId, `muted_${userJid}`);
    return false;
  }
  return true;
}

export function listMuted(db: Database.Database, groupId: string): { jid: string; until: string }[] {
  const rows = db.prepare("SELECT key, value FROM group_settings WHERE group_id = ? AND key LIKE 'muted_%'").all(groupId) as { key: string; value: string }[];
  return rows
    .map((r) => ({ jid: r.key.replace('muted_', ''), until: r.value }))
    .filter((r) => new Date(r.until).getTime() > Date.now());
}
