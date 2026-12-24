import fs from 'fs';
import { loadConfig } from './config';
import { getLogger } from './utils/logger';
import { openDatabase } from './database';
import { createAiClient } from './ai/gemini';
import { registerAllCommands, commandCount } from './commands';
import { startBot } from './bot/connection';
import { checkLote6Schedules } from './bot/schedule';
import { startPanel } from './panel/server';
import { cleanupTempDir } from './utils/files';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  const config = loadConfig();
  const log = getLogger(config.logDir);

  // Crear directorios necesarios.
  for (const dir of [config.dataDir, config.authDir, config.tempDir, config.logDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = openDatabase(config.dataDir);
  const ai = createAiClient(config.geminiApiKey);
  registerAllCommands();

  log.info(
    {
      commands: commandCount(),
      aiAvailable: ai.available,
      panelEnabled: config.panelEnabled,
      dryRun,
    },
    'CHAKA BOT arrancando...',
  );

  if (dryRun) {
    console.log('CHAKA BOT — DRY RUN OK');
    console.log(`Comandos cargados: ${commandCount()}`);
    console.log(`IA (Gemini): ${ai.available ? 'configurada' : 'sin clave (GEMINI_API_KEY no definida)'}`);
    console.log(`Base de datos: ${config.dataDir}/el-jefe.db`);
    console.log('Sin conexión a WhatsApp en modo --dry-run. Todo bien.');
    db.close();
    process.exit(0);
  }

  // Panel web de control.
  const panel = startPanel(config, db, ai.available);

  // Bot de WhatsApp (Baileys).
  const bot = await startBot(config, db, ai);

  // Limpieza de archivos temporales cada hora.
  const cleanupTimer = setInterval(() => {
    const removed = cleanupTempDir(config.tempDir, 60 * 60 * 1000);
    if (removed > 0) log.info(`Limpieza: ${removed} archivos temporales borrados.`);
  }, 60 * 60 * 1000);
  cleanupTimer.unref();

  // Revisión del Lote 6 cada minuto: horarios de grupo, recordatorios de
  // eventos y patrullas vencidas. Solo actúa si el socket está conectado.
  const lote6Timer = setInterval(() => {
    const sock = bot.getSock();
    if (sock) void checkLote6Schedules(db, sock);
  }, 60 * 1000);
  lote6Timer.unref();

  const shutdown = async (signal: string): Promise<void> => {
    log.info(`Señal ${signal} recibida. Apagando CHAKA BOT...`);
    clearInterval(cleanupTimer);
    clearInterval(lote6Timer);
    await bot.stop();
    panel?.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    log.error({ reason }, 'Promesa rechazada sin manejar');
  });
  process.on('uncaughtException', (err) => {
    log.error({ err }, 'Excepción no capturada (el bot sigue corriendo)');
  });

  log.info('CHAKA BOT está corriendo. Escanea el QR si es la primera vez.');
}

main().catch((err) => {
  console.error('Error fatal al arrancar CHAKA BOT:', err);
  process.exit(1);
});
