import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import type { BotConfig } from '../config';
import { getBotState, formatUptime } from '../bot/state';
import { listAllGroups, commandStats, recentAdminActions, addCredits, topUsers, getCounter } from '../database';
import { arenaRanking, listArenaBattles } from '../database/cards';
import { isCommandDisabled, setCommandDisabled, listDisabledCommands, groupMemberCount } from '../database/lote8';
import {
  getTorreProgress,
  saveTorreProgress,
  issueArcadeCode,
} from '../database/lote4';
import { resolveFloor, applyFloorWin, applyFloorLoss, repeatReward, TORRE_MAX_PISO } from '../social/torre';
import { arcadeGame, creditsForScore, ARCADE_GAMES } from '../social/arcade';
import { torreHtml, arcadeHubHtml, arcadeGameHtml, ciudadHtml } from './lote4';
import { getRecentErrors } from '../utils/logger';
import { commandCount, listCommands } from '../commands/registry';
import { dashboardHtml, commandsHtml, statsHtml } from './views';
import { getDecryptStats } from '../bot/decrypt-diag';
import { getLogger } from '../utils/logger';

const log = getLogger();

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Página pública de la arena de un grupo: ranking de poder y últimas batallas. */
export function arenaHtml(groupId: string, groupName: string | null, db: Database.Database): string {
  const ranking = arenaRanking(db, groupId, 10);
  const battles = listArenaBattles(db, groupId, 10);
  const rows = ranking
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${escHtml(r.name ?? r.user_jid.split('@')[0])}</td><td>${r.power.toLocaleString('es')}</td><td>${r.cards}</td></tr>`,
    )
    .join('\n');
  const battleRows = battles
    .map(
      (b) =>
        `<li><b>${escHtml(b.winner_jid.split('@')[0])}</b> le ganó a <b>${escHtml(b.loser_jid.split('@')[0])}</b> (${b.winner_power.toLocaleString('es')} vs ${b.loser_power.toLocaleString('es')}) — ${escHtml(b.created_at.slice(0, 16).replace('T', ' '))}</li>`,
    )
    .join('\n');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Arena — CHAKA BOT</title>
<style>body{font-family:sans-serif;background:#0d0916;color:#f2eefc;max-width:720px;margin:0 auto;padding:24px}h1{color:#b4ff39}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #372a55;padding:8px;text-align:left}a{color:#b4ff39}</style></head>
<body><h1>⚔️ Arena de CHAKA BOT</h1><p>Grupo: <b>${escHtml(groupName ?? groupId)}</b></p>
<h2>Top de poder</h2>
${ranking.length === 0 ? '<p>Nadie tiene cartas todavía. Saca la primera con /rw!</p>' : `<table><tr><th>#</th><th>Jugador</th><th>Poder</th><th>Cartas</th></tr>${rows}</table>`}
<h2>Últimas batallas</h2>
${battles.length === 0 ? '<p>Sin batallas todavía. Reta a alguien con /arena @persona.</p>' : `<ul>${battleRows}</ul>`}
<p>El poder es la suma del valor de las 3 mejores cartas de cada jugador. Retos con /arena @persona en el grupo.</p>
</body></html>`;
}

/** Autenticación básica: usuario "admin" + PANEL_PASSWORD. */
function basicAuth(password: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization ?? '';
    const [scheme, encoded] = header.split(' ');
    if (scheme === 'Basic' && encoded) {
      const decoded = Buffer.from(encoded, 'base64').toString('utf-8');
      const sep = decoded.indexOf(':');
      const user = decoded.slice(0, sep);
      const pass = decoded.slice(sep + 1);
      if (user === 'admin' && pass === password) {
        next();
        return;
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="CHAKA BOT"');
    res.status(401).send('No. Pon la contraseña del panel.');
  };
}

export function createPanel(config: BotConfig, db: Database.Database, aiAvailable: boolean): Express {
  const app = express();
  app.use(express.json());

  // Health check público para o host (Render): responde 200 sem senha,
  // para o deploy saber que o processo está vivo.
  app.get('/healthz', (_req, res) => {
    res.status(200).send('ok');
  });

  // La arena es pública por diseño: solo muestra el ranking del grupo y las
  // batallas (nombres y poder), sin datos personales ni controles.
  app.get('/arena', (req, res) => {
    const groupId = String(req.query.group ?? '');
    if (!groupId) {
      res.status(400).send('Falta el grupo: /arena?group=<id del grupo>.');
      return;
    }
    const group = listAllGroups(db).find((g) => g.id === groupId);
    res.type('html').send(arenaHtml(groupId, group?.name ?? null, db));
  });

  // Lote 4 — páginas públicas de La Torre, Bazar Neón y Ciudad Neón.
  // Mismo modelo que /arena: solo muestran el estado del juego del grupo,
  // sin datos personales ni controles. Los juegos reportan su resultado y
  // el servidor valida piso/modo y calcula la recompensa.
  app.get('/torre', (req, res) => {
    const groupId = String(req.query.group ?? '');
    const userJid = String(req.query.user ?? '');
    if (!groupId || !userJid) {
      res.status(400).send('Falta el grupo o el usuario: abre el link que te manda el bot con /torre.');
      return;
    }
    res.type('html').send(torreHtml(db, groupId, userJid));
  });

  app.get('/arcade', (req, res) => {
    const groupId = String(req.query.group ?? '');
    const userJid = String(req.query.user ?? '');
    if (!groupId || !userJid) {
      res.status(400).send('Falta el grupo o el usuario: abre el link que te manda el bot con /arcade.');
      return;
    }
    res.type('html').send(arcadeHubHtml(groupId, userJid));
  });

  app.get('/arcade/:game', (req, res) => {
    const gameId = String(req.params.game ?? '');
    if (!arcadeGame(gameId)) {
      res.status(404).send('Ese juego no existe. Vuelve al Bazar Neón: /arcade.');
      return;
    }
    res.type('html').send(arcadeGameHtml(gameId));
  });

  app.get('/ciudad', (req, res) => {
    const groupId = String(req.query.group ?? '');
    if (!groupId) {
      res.status(400).send('Falta el grupo: /ciudad?group=<id del grupo>.');
      return;
    }
    const group = listAllGroups(db).find((g) => g.id === groupId);
    res.type('html').send(ciudadHtml(db, groupId, group?.name ?? null));
  });

  /** Resultado de un piso jugado en la web de La Torre. */
  app.post('/api/torre/result', (req, res) => {
    const groupId = String(req.body?.group ?? '');
    const userJid = String(req.body?.user ?? '');
    const mode = String(req.body?.mode ?? '');
    const won = req.body?.won === true;
    if (!groupId || !userJid || (mode !== 'subir' && mode !== 'repetir')) {
      res.status(400).json({ error: 'Datos incompletos.' });
      return;
    }
    const p = getTorreProgress(db, userJid, groupId);
    const floor = mode === 'subir' ? p.piso + 1 : p.piso;
    if (floor <= 0 || floor > TORRE_MAX_PISO) {
      res.status(400).json({ error: 'No hay piso que jugar.' });
      return;
    }
    // La recompensa se calcula en el servidor (el cliente solo reporta si
    // ganó o perdió el minijuego de canvas).
    const res2 = resolveFloor(p, floor, 99);
    if (mode === 'repetir') {
      const reward = repeatReward(floor, won);
      const next = { ...p, esencia: p.esencia + reward.esencia, brasas: p.brasas + reward.brasas };
      saveTorreProgress(db, next);
      if (reward.credits > 0) {
        addCredits(db, userJid, reward.credits);
      }
      res.json({ win: won, repeat: true, floor, credits: reward.credits, esencia: reward.esencia, brasas: reward.brasas, piso: next.piso });
      return;
    }
    if (won) {
      const next = applyFloorWin(p, res2);
      saveTorreProgress(db, next);
      addCredits(db, userJid, res2.credits);
      res.json({ win: true, floor, boss: res2.boss, credits: res2.credits, esencia: res2.esencia, mana: res2.mana, piso: next.piso });
    } else {
      const next = applyFloorLoss(p, res2);
      saveTorreProgress(db, next);
      res.json({ win: false, floor, boss: res2.boss, piso: next.piso });
    }
  });

  /** Fin de una partida del arcade: genera el código de premio. */
  app.post('/api/arcade/finish', (req, res) => {
    const gameId = String(req.body?.game ?? '');
    const groupId = String(req.body?.group ?? '') || null;
    const userJid = String(req.body?.user ?? '');
    const score = Number(req.body?.score);
    const game = arcadeGame(gameId);
    if (!game || !userJid || !Number.isFinite(score)) {
      res.status(400).json({ error: 'Datos incompletos.' });
      return;
    }
    const credits = creditsForScore(game, score);
    if (credits === null) {
      res.status(400).json({ error: 'Esa puntuación no es válida.' });
      return;
    }
    const code = issueArcadeCode(db, userJid, groupId, gameId, Math.floor(score), credits);
    res.json({ code: code.code, credits, score: Math.floor(score), game: gameId });
  });

  app.use(basicAuth(config.panelPassword));

  app.get('/', (_req, res) => {
    res.type('html').send(dashboardHtml());
  });

  /** Lista de comandos con ligar/desligar por grupo (Lote 8). */
  app.get('/comandos', (_req, res) => {
    res.type('html').send(commandsHtml());
  });

  /** Estadísticas reales del bot (Lote 8). */
  app.get('/estadisticas', (_req, res) => {
    res.type('html').send(statsHtml());
  });

  /** Catálogo de juegos web del Bazar Neón (para el panel). */
  app.get('/api/arcade/games', (_req, res) => {
    res.json(
      ARCADE_GAMES.map((g) => ({
        id: g.id,
        name: g.name,
        title: g.title,
        description: g.description,
        maxCredits: g.maxCredits,
        maxScore: g.maxScore,
      })),
    );
  });

  /** Catálogo de comandos para la página /comandos. */
  app.get('/api/commands', (_req, res) => {
    res.json(
      listCommands().map((c) => ({
        name: c.name,
        category: c.category,
        description: c.description,
        usage: c.usage,
        aliases: c.aliases ?? [],
      })),
    );
  });

  /** Comandos apagados de un grupo. */
  app.get('/api/groups/:id/commands', (req, res) => {
    const id = decodeURIComponent(req.params.id);
    res.json({ group: id, disabled: listDisabledCommands(db, id) });
  });

  /** Prende o apaga un comando en un grupo. /activar y /desactivar están protegidos. */
  app.post('/api/groups/:id/commands/:cmd/toggle', (req, res) => {
    const id = decodeURIComponent(req.params.id);
    const cmd = decodeURIComponent(req.params.cmd).toLowerCase();
    const disabled = req.body?.disabled === true;
    const ok = setCommandDisabled(db, id, cmd, disabled);
    if (!ok) {
      res.status(400).json({ ok: false, error: `/${cmd} no se puede apagar: el grupo quedaría trabado.` });
      return;
    }
    log.info(`Panel: comando /${cmd} en grupo ${id} ${disabled ? 'apagado' : 'prendido'}`);
    res.json({ ok: true, group: id, command: cmd, disabled });
  });

  /** Falhas de descriptografia (stubs CIPHERTEXT) registradas nesta sessão. */
  app.get('/api/decrypt-diag', (_req, res) => {
    res.json(getDecryptStats());
  });

  app.get('/qr', (_req, res) => {
    const qrPath = path.join(config.dataDir, 'qr.png');
    if (fs.existsSync(qrPath)) {
      res.sendFile(qrPath);
    } else {
      res.status(404).send('No hay QR pendiente. El bot ya está conectado o todavía no genera uno.');
    }
  });

  app.get('/api/status', (_req, res) => {
    const state = getBotState();
    const stats = commandStats(db);
    res.json({
      connected: state.connected,
      botJid: state.botJid,
      qrAvailable: state.qrAvailable,
      uptime: formatUptime(),
      startedAt: state.startedAt.toISOString(),
      messagesProcessed: state.messagesProcessed,
      commandsExecuted: state.commandsExecuted,
      aiCalls: state.aiCalls,
      stickersCreated: state.stickersCreated,
      // Contadores persistentes (SQLite, sobreviven al reinicio; los de
      // arriba son solo desde el arranque).
      persistent: {
        messagesProcessed: getCounter(db, 'messages_processed'),
        commandsExecuted: getCounter(db, 'commands_executed'),
        stickersCreated: getCounter(db, 'stickers_created'),
        soundStickers: getCounter(db, 'sound_stickers'),
      },
      aiAvailable,
      totalCommands: commandCount(),
      totalCommandUses: stats.total,
      topCommands: stats.byCommand,
      topXpUsers: topUsers(db, 10),
      groups: listAllGroups(db).map((g) => ({ ...g, members: groupMemberCount(db, g.id) })),
      recentAdminActions: recentAdminActions(db, 10),
      recentErrors: getRecentErrors(),
      lastDisconnect: state.lastDisconnectAt ? { at: state.lastDisconnectAt.toISOString(), reason: state.lastDisconnectReason } : null,
    });
  });

  app.post('/api/groups/:id/toggle', (req, res) => {
    const id = decodeURIComponent(req.params.id);
    const enabled = req.body?.enabled === true;
    const { setGroupEnabled } = require('../database');
    setGroupEnabled(db, id, enabled);
    log.info(`Panel: grupo ${id} ${enabled ? 'activado' : 'desactivado'}`);
    res.json({ ok: true, id, enabled });
  });

  return app;
}

export function startPanel(config: BotConfig, db: Database.Database, aiAvailable: boolean): ReturnType<Express['listen']> | null {
  if (!config.panelEnabled) {
    log.info('Panel web desactivado (PANEL_ENABLED=false).');
    return null;
  }
  const app = createPanel(config, db, aiAvailable);
  const server = app.listen(config.panelPort, () => {
    log.info(`Panel de CHAKA BOT en http://localhost:${config.panelPort} (usuario: admin, contraseña en PANEL_PASSWORD)`);
  });
  return server;
}
