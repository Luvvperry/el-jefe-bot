import type { AiClient } from '../ai/gemini';

/**
 * Transcripción de audios con Gemini.
 * Si no hay clave de IA, devuelve null y el llamador debe decirlo claro:
 * la transcripción EN EL está disponible sin clave. Nunca se inventa una transcripción.
 */
export async function transcribeVoice(
  ai: AiClient | null,
  audio: Buffer,
  mimeType: string,
): Promise<{ text: string | null; reason?: string }> {
  if (!ai || !ai.available) {
    return { text: null, reason: 'no-key' };
  }
  const text = await ai.transcribeAudio(audio, mimeType);
  if (!text) return { text: null, reason: 'failed' };
  return { text };
}

/**
 * Extraer texto de una imagen (OCR) usando la visión de Gemini.
 * Sin clave de IA no hay OCR: se dice claro, no se inventa texto.
 */
export async function extractTextFromImage(
  ai: AiClient | null,
  image: Buffer,
  mimeType: string,
): Promise<{ text: string | null; reason?: string }> {
  if (!ai || !ai.available) {
    return { text: null, reason: 'no-key' };
  }
  const text = await ai.explainImage(
    image,
    mimeType,
    'Extrae TODO el texto visible en esta imagen, tal cual, sin explicaciones. Si no hay texto, responde exactamente: SIN_TEXTO',
  );
  if (!text || text.trim() === 'SIN_TEXTO') return { text: null, reason: 'no-text' };
  return { text };
}
