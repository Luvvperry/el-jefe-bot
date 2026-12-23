import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

export interface BotConfig {
  geminiApiKey: string | null;
  openaiApiKey: string | null;
  panelEnabled: boolean;
  panelPort: number;
  panelPassword: string;
  botName: string;
  commandPrefix: string;
  aiChatEnabled: boolean;
  aiRateLimitPerHour: number;
  dataDir: string;
  authDir: string;
  tempDir: string;
  logDir: string;
  maxImageBytes: number;
  maxVideoBytes: number;
  maxAudioSeconds: number;
  /** Número secundario del bot (solo dígitos, con código de país, ej. 5215544443333).
   *  Si está configurado y no hay sesión guardada, el bot pide un código de
   *  vinculación de 8 caracteres en vez de (además de) mostrar el QR. */
  pairingPhone: string | null;
}

function envInt(name: string, fallback: number): number {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const v = (process.env[name] ?? '').trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'si' || v === 'sí') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return fallback;
}

export function loadConfig(): BotConfig {
  const root = process.cwd();
  const resolve = (p: string) => (path.isAbsolute(p) ? p : path.join(root, p));
  return {
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    openaiApiKey: process.env.OPENAI_API_KEY?.trim() || null,
    panelEnabled: envBool('PANEL_ENABLED', true),
    panelPort: envInt('PORT', envInt('PANEL_PORT', 3000)),
    panelPassword: process.env.PANEL_PASSWORD?.trim() || 'cambia-esta-clave',
    botName: (process.env.BOT_NAME || 'EL JEFE').trim(),
    commandPrefix: (process.env.COMMAND_PREFIX || '/').trim() || '/',
    aiChatEnabled: envBool('AI_CHAT_ENABLED', false),
    aiRateLimitPerHour: envInt('AI_RATE_LIMIT_PER_HOUR', 20),
    dataDir: resolve(process.env.DATA_DIR || './data'),
    authDir: resolve(process.env.AUTH_DIR || './auth'),
    tempDir: resolve(process.env.TEMP_DIR || './assets/temp'),
    logDir: resolve(process.env.LOG_DIR || './logs'),
    maxImageBytes: envInt('MAX_IMAGE_BYTES', 10 * 1024 * 1024),
    maxVideoBytes: envInt('MAX_VIDEO_BYTES', 16 * 1024 * 1024),
    maxAudioSeconds: envInt('MAX_AUDIO_SECONDS', 30),
    pairingPhone: (process.env.PAIRING_PHONE ?? '').replace(/\D/g, '') || null,
  };
}
