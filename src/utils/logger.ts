import fs from 'fs';
import path from 'path';
import pino from 'pino';

let loggerInstance: pino.Logger | null = null;

/** Logger estructurado. Escribe a consola y, si se indica, a archivo. */
export function getLogger(logDir?: string): pino.Logger {
  if (loggerInstance) return loggerInstance;
  if (logDir) {
    try {
      fs.mkdirSync(logDir, { recursive: true });
      const dest = pino.destination(path.join(logDir, 'el-jefe.log'));
      loggerInstance = pino({ level: process.env.LOG_LEVEL || 'info' }, dest);
      return loggerInstance;
    } catch {
      // Si no se puede escribir el archivo, seguir solo con consola.
    }
  }
  loggerInstance = pino({ level: process.env.LOG_LEVEL || 'info' });
  return loggerInstance;
}

/** Errores recientes en memoria para el panel. */
const recentErrors: { time: string; message: string }[] = [];

export function recordError(message: string): void {
  recentErrors.unshift({ time: new Date().toISOString(), message: message.slice(0, 500) });
  if (recentErrors.length > 50) recentErrors.length = 50;
}

export function getRecentErrors(): { time: string; message: string }[] {
  return [...recentErrors];
}
