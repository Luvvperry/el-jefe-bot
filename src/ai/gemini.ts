import { GoogleGenerativeAI, type GenerativeModel } from '@google/generative-ai';
import { JEFE_SYSTEM_PROMPT, SUMMARIZE_PROMPT, TRANSLATE_PROMPT, TRANSCRIBE_PROMPT, EXPLAIN_MEME_PROMPT, PROMPT_GENERATION_INSTRUCTION } from './prompts';

export interface AiClient {
  /** ¿Hay clave configurada? */
  available: boolean;
  /** Respuesta de chat con historial limitado. */
  chat: (history: { role: string; content: string }[], message: string) => Promise<string>;
  /** Resumir mensajes de grupo. */
  summarize: (lines: string[]) => Promise<string>;
  /** Traducir texto. */
  translate: (text: string, targetLang: string) => Promise<string>;
  /** Transcribir audio (bytes + mime). */
  transcribeAudio: (audio: Buffer, mimeType: string) => Promise<string | null>;
  /** Explicar una imagen (meme/foto) con visión. */
  explainImage: (image: Buffer, mimeType: string, question?: string) => Promise<string | null>;
  /** Generar un prompt de foto ultra-realista a partir de una idea. */
  generatePhotoPrompt: (idea: string) => Promise<string>;
  /**
   * Clasificación antiporno por visión: 'explicit' si la imagen muestra
   * contenido sexual explícito, 'safe' si no, 'unknown' si no se pudo
   * decidir (sin clave o error). Nunca inventa: sin clave devuelve 'unknown'.
   */
  checkExplicit: (image: Buffer, mimeType: string) => Promise<'explicit' | 'safe' | 'unknown'>;
}

const MODEL = 'gemini-3.5-flash-lite';

function clean(text: string): string {
  return text.trim().slice(0, 4000);
}

/** Cliente de Gemini. Si no hay clave, devuelve un cliente "no disponible" que nunca inventa respuestas. */
export function createAiClient(geminiApiKey: string | null): AiClient {
  if (!geminiApiKey) {
    const unavailable = async (): Promise<never> => {
      throw new Error('AI_NO_KEY');
    };
    return {
      available: false,
      chat: unavailable,
      summarize: unavailable,
      translate: unavailable,
      transcribeAudio: async () => null,
      explainImage: async () => null,
      generatePhotoPrompt: unavailable,
      checkExplicit: async () => 'unknown' as const,
    };
  }

  const genAI = new GoogleGenerativeAI(geminiApiKey);
  const model: GenerativeModel = genAI.getGenerativeModel({
    model: MODEL,
    systemInstruction: JEFE_SYSTEM_PROMPT,
  });
  // Modelo aparte para /prompts: sin la personalidad de EL JEFE, para que
  // devuelva solo el párrafo del prompt en inglés, sin slang ni chistes.
  // maxOutputTokens alto para que el párrafo largo (150-200 palabras) salga completo.
  const promptModel: GenerativeModel = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: { maxOutputTokens: 2048 },
  });

  return {
    available: true,

    async chat(history, message) {
      const chat = model.startChat({
        history: history.slice(-10).map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }],
        })),
      });
      const result = await chat.sendMessage(message);
      return clean(result.response.text() || 'Nmms, me quedé en blanco, wey. Inténtalo de nuevo.');
    },

    async summarize(lines) {
      const prompt = `${SUMMARIZE_PROMPT}\n\nMensajes:\n${lines.join('\n')}`;
      const result = await model.generateContent(prompt);
      return clean(result.response.text() || 'No había mucho que resumir, compa.');
    },

    async translate(text, targetLang) {
      const result = await model.generateContent([
        { text: TRANSLATE_PROMPT(targetLang) },
        { text },
      ]);
      return clean(result.response.text() || text);
    },

    async transcribeAudio(audio, mimeType) {
      try {
        const result = await model.generateContent([
          { text: TRANSCRIBE_PROMPT },
          { inlineData: { data: audio.toString('base64'), mimeType } },
        ]);
        const text = result.response.text()?.trim();
        return text ? clean(text) : null;
      } catch {
        return null;
      }
    },

    async explainImage(image, mimeType, question) {
      try {
        const result = await model.generateContent([
          { text: question || EXPLAIN_MEME_PROMPT },
          { inlineData: { data: image.toString('base64'), mimeType } },
        ]);
        const text = result.response.text()?.trim();
        return text ? clean(text) : null;
      } catch {
        return null;
      }
    },

    async generatePhotoPrompt(idea) {
      const result = await promptModel.generateContent(PROMPT_GENERATION_INSTRUCTION(idea));
      const text = result.response.text()?.trim();
      if (!text) throw new Error('PROMPT_EMPTY');
      // Límite propio de 6000 caracteres: un prompt de 150-200 palabras son
      // ~1500 caracteres, así que nunca se trunca; el clean() general (4000)
      // se queda para el resto de comandos.
      return text.slice(0, 6000);
    },

    async checkExplicit(image, mimeType) {
      try {
        const result = await model.generateContent([
          {
            text: 'Responde con una sola palabra, SI o NO, sin nada más: ¿esta imagen muestra contenido sexual explícito o pornografía (desnudos explícitos o actos sexuales)? Un desnudo artístico, una foto en traje de baño, un meme o una foto normal NO cuentan: responde NO.',
          },
          { inlineData: { data: image.toString('base64'), mimeType } },
        ]);
        const text = (result.response.text() ?? '').trim().toUpperCase();
        if (text.startsWith('SI') || text.startsWith('SÍ')) return 'explicit';
        if (text.startsWith('NO')) return 'safe';
        return 'unknown';
      } catch {
        return 'unknown';
      }
    },
  };
}

/** Mensaje estándar cuando falta la clave de IA. */
export const AI_MISSING_KEY_MESSAGE =
  'Órale, wey, todavía no tengo cerebro 🤖 La IA no está configurada: falta la GEMINI_API_KEY en el archivo .env. Consigue una gratis en https://aistudio.google.com/app/apikey y reinicia el bot.';
