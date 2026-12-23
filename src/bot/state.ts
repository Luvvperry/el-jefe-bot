/** Estado global del bot en memoria (para /estado y el panel). */

export interface BotState {
  connected: boolean;
  /** JID del número conectado (ej: 56950413449@s.whatsapp.net), null si aún no conecta. */
  botJid: string | null;
  startedAt: Date;
  lastDisconnectAt: Date | null;
  lastDisconnectReason: string | null;
  qrAvailable: boolean;
  messagesProcessed: number;
  commandsExecuted: number;
  aiCalls: number;
  stickersCreated: number;
  groupsJoined: number;
}

const state: BotState = {
  connected: false,
  botJid: null,
  startedAt: new Date(),
  lastDisconnectAt: null,
  lastDisconnectReason: null,
  qrAvailable: false,
  messagesProcessed: 0,
  commandsExecuted: 0,
  aiCalls: 0,
  stickersCreated: 0,
  groupsJoined: 0,
};

export function getBotState(): BotState {
  return state;
}

export function setConnected(v: boolean): void {
  state.connected = v;
  if (!v) {
    state.lastDisconnectAt = new Date();
  }
}

export function setBotJid(jid: string | null): void {
  state.botJid = jid;
}

export function setDisconnectReason(reason: string): void {
  state.lastDisconnectReason = reason;
}

export function setQrAvailable(v: boolean): void {
  state.qrAvailable = v;
}

export function bump(counter: keyof Pick<BotState, 'messagesProcessed' | 'commandsExecuted' | 'aiCalls' | 'stickersCreated'>): void {
  state[counter] += 1;
}

export function uptimeSeconds(): number {
  return Math.floor((Date.now() - state.startedAt.getTime()) / 1000);
}

export function formatUptime(): string {
  const s = uptimeSeconds();
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
