/**
 * Declaraciones de tipos para `wa-sound-sticker` (paquete ESM sin tipos
 * incluidos). Solo se tipan las funciones que EL JEFE usa.
 */
declare module 'wa-sound-sticker' {
  export interface WhatsAppOpusResult {
    oggBuffer: Buffer;
    durationSec: number;
    seconds: number;
    soundSha256: string;
  }

  export interface SoundStickerResult {
    webpBuffer: Buffer;
    width: number;
    height: number;
    isAnimated: boolean;
    emojis: string[];
    exifMeta: Record<string, unknown>;
    audioBuffer: Buffer | null;
    audioSeconds: number | null;
    audioMimetype: string | null;
    soundSha256: string | null;
  }

  export interface WebpInfo {
    width: number;
    height: number;
    isAnimated: boolean;
    hasAlpha: boolean;
    hasExif: boolean;
    byteLength: number;
    exifMeta: Record<string, unknown> | null;
  }

  export function transcodeToWhatsAppOpus(
    inputPath: string,
    opts?: {
      startSec?: number;
      durationSec?: number | null;
      maxDurationSec?: number;
      ffmpegBin?: string;
      ffprobeBin?: string;
    },
  ): WhatsAppOpusResult;

  export function buildWhatsAppStickerMeta(opts?: {
    packId?: string;
    packName?: string;
    publisher?: string;
    emojis?: string[] | string;
    soundSha256?: string | null;
  }): Record<string, unknown>;

  export function injectWhatsAppExif(
    webpBuffer: Buffer,
    meta: Record<string, unknown>,
    opts?: { forceAnimatedDurationMs?: number },
  ): Buffer;

  export function parseWebpInfo(webpBuffer: Buffer): WebpInfo;

  export function extractWhatsAppExifMeta(webpBuffer: Buffer): Record<string, unknown> | null;

  export function createSoundSticker(opts: {
    filePath: string;
    audioPath?: string | null;
    audioUrl?: string | null;
    useVideoAudio?: boolean;
    emojis?: string[] | string | null;
    packName?: string;
    publisher?: string;
    fit?: string;
    startSec?: number;
    durationSec?: number | null;
    maxDurationSec?: number;
  }): Promise<SoundStickerResult>;

  export function sendSoundSticker(
    sock: unknown,
    jid: string,
    options?: Record<string, unknown>,
  ): Promise<{
    messageId: string;
    hasAudio: boolean;
    isAnimated: boolean;
    width: number;
    height: number;
    webpBytes: number;
    audioBytes: number;
    audioSeconds: number;
    soundSha256: string | null;
  }>;

  export function installSoundStickerCodec(proto: unknown): unknown;

  export function scanWireFields(buf: Buffer): Array<{
    fieldNum: number;
    wireType: number;
    start: number;
    end: number;
    val: Buffer;
    varintVal?: number;
  }>;

  export const MAX_SOUND_STICKER_WEBP_BYTES: number;
  export const MAX_PLAIN_ANIMATED_WEBP_BYTES: number;
  export const MAX_PLAIN_STATIC_WEBP_BYTES: number;
  export const MAX_STICKER_AUDIO_BYTES: number;
  export const DEFAULT_MAX_DURATION_SEC: number;
}
