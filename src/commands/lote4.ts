import type { CommandDef, CommandContext } from '../types';
import {
  addCredits,
  getCredits,
  logTransaction,
} from '../database';
import {
  BOLETO_PRICE,
  BOTE_DRAW_AT,
  getOrCreateBote,
  countBoletos,
  listBoletos,
  findBoteByCode,
  buyBoleto,
  getTorreProgress,
  saveTorreProgress,
  redeemArcadeCode,
  groupEconomy,
  getActiveContract,
  createContract,
  contributeContract,
  joinContract,
  listContribs,
  listRecentContracts,
} from '../database/lote4';
import {
  resolveFloor,
  applyFloorWin,
  applyFloorLoss,
  mejorarCost,
  applyMejorar,
  repeatReward,
  bossOfFloor,
  TORRE_MAX_PISO,
} from '../social/torre';
import { ARCADE_GAMES, arcadeGame } from '../social/arcade';
import { shortJid } from '../utils/text';

function panelBase(ctx: CommandContext): string {
  // En Render el panel vive en la URL pública (RENDER_EXTERNAL_URL); en
  // local, http://localhost:<puerto>. Antes era siempre localhost y los
  // links del arcade, la torre y la ciudad no abrían para nadie en el grupo.
  const pub = process.env.RENDER_EXTERNAL_URL ?? process.env.PUBLIC_URL;
  if (pub) return pub.replace(/\/$/, '');
  return `http://localhost:${ctx.config.panelPort}`;
}

function nameOf(ctx: CommandContext, jid: string): string {
  return jid === ctx.senderJid ? ctx.senderName : `@${shortJid(jid)}`;
}

function roll14(): number {
  return Math.floor(Math.random() * 15);
}

function torreLink(ctx: CommandContext): string {
  return `${panelBase(ctx)}/torre?group=${encodeURIComponent(ctx.groupId ?? '')}&user=${encodeURIComponent(ctx.senderJid)}`;
}

function arcadeLink(ctx: CommandContext, game = ''): string {
  const base = game ? `${panelBase(ctx)}/arcade/${game}` : `${panelBase(ctx)}/arcade`;
  return `${base}?group=${encodeURIComponent(ctx.groupId ?? '')}&user=${encodeURIComponent(ctx.senderJid)}`;
}

export const lote4Commands: CommandDef[] = [
  /* ---------------- BOTE (casino) ---------------- */
  {
    name: 'bote',
    description: 'Ve el pote del grupo: acumulado, participantes y código del sorteo.',
    usage: '/bote',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const bote = getOrCreateBote(ctx.db, groupId);
      const total = countBoletos(ctx.db, groupId, bote.code);
      const tickets = listBoletos(ctx.db, groupId, bote.code);
      const unique = [...new Set(tickets.map((t) => t.user_jid))];
      const lines: string[] = [
        '🎰 *EL BOTE DEL GRUPO*',
        '',
        `💰 Pote: *${bote.pot.toLocaleString('es-ES')} créditos*`,
        `🎟️ Bilhetes vendidos: ${total} (de ${BOTE_DRAW_AT} para sortear)`,
        `👥 Participantes: ${unique.length}`,
        `🔑 Código del sorteo: *${bote.code}*`,
        '',
        `Cada boleto cuesta ${BOLETO_PRICE} créditos: /entrarbote ${bote.code}`,
        `Cuando lleguen los ${BOTE_DRAW_AT} billetes se sortean en el momento y un participante lleva TODO el pote.`,
      ];
      if (unique.length > 0) {
        lines.push('', 'Participando: ' + unique.slice(0, 10).map((j) => nameOf(ctx, j)).join(', ') + (unique.length > 10 ? '…' : ''));
      }
      lines.push('', `Verifica un sorteo con /verificarbote ${bote.code}`);
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'entrarbote',
    description: 'Compra un boleto del pote del grupo (50 créditos, va para el pote).',
    usage: '/entrarbote <código>',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const code = (ctx.args[0] ?? '').trim().toUpperCase();
      if (!code) {
        const bote = getOrCreateBote(ctx.db, groupId);
        await ctx.reply(`Uso: /entrarbote <código>\nEl pote actual es *${bote.code}* — pote de ${bote.pot} créditos. Cada boleto cuesta ${BOLETO_PRICE} créditos.`);
        return;
      }
      const res = buyBoleto(ctx.db, groupId, ctx.senderJid, code);
      if (!res.ok) {
        if (res.error === 'sin_saldo') {
          await ctx.reply(`No, no se puede: el boleto cuesta ${BOLETO_PRICE} créditos y tienes ${getCredits(ctx.db, ctx.senderJid)}. Gana con /diario o /trabajar.`);
        } else {
          await ctx.reply(`Ese código no es el bote activo. Verifica el código con /bote.`);
        }
        return;
      }
      const lines = [
        `🎟️ *Boleto comprado!*`,
        ``,
        `Pote *${res.bote?.code}*: pote de ${res.bote?.pot.toLocaleString('es-ES')} créditos (${res.boletos}/${BOTE_DRAW_AT} bilhetes).`,
        `💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`,
      ];
      if (res.draw) {
        lines.push('', `🎉 *¡SE SORTEÓ EL POTE!*`, ``, `El ganador es ${nameOf(ctx, res.draw.winnerJid)} y lleva *${res.draw.prize.toLocaleString('es-ES')} créditos*. Felicidades, crack!`, ``, `Ya tiene pote nuevo. Ve con /bote.`);
      }
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'verificarbote',
    description: 'Verifica un sorteo del pote: quién ganó, cuándo y cuánto.',
    usage: '/verificarbote <código>',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const code = (ctx.args[0] ?? '').trim().toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /verificarbote <código>\nEl código del bote actual lo ves con /bote.');
        return;
      }
      const bote = findBoteByCode(ctx.db, ctx.groupId, code);
      if (!bote) {
        await ctx.reply(`No hay ningún sorteo con el código ${code}. Verifica el código con /bote.`);
        return;
      }
      if (bote.status === 'activo') {
        const total = countBoletos(ctx.db, bote.group_id, bote.code);
        await ctx.reply(
          `🎰 *Pote ${bote.code}* — aún no sorteou.\n💰 pote: ${bote.pot.toLocaleString('es-ES')} 🪙 · 🎟️ bilhetes: ${total}/${BOTE_DRAW_AT}\nsorteia cuando llegar la ${BOTE_DRAW_AT}. /entrarbote ${bote.code}.`,
        );
        return;
      }
      await ctx.reply(
        `🎰 *Sorteo ${bote.code} — VERIFICADO ✅*\n🏆 ganador: ${nameOf(ctx, bote.winner_jid ?? '')} · 💰 premio: ${(bote.prize ?? 0).toLocaleString('es-ES')} 🪙 · 🕐 ${bote.drawn_at ? new Date(bote.drawn_at).toLocaleString('es-ES') : 'sin data'}\npremio pago. pote nuevo en /bote.`,
      );
    },
  },

  /* ---------------- LA TORRE ---------------- */
  {
    name: 'torre',
    description: 'La Torre: sube 100 andares, vence jefes y gana esencia, mana y créditos. /torre subir · /torre mejorar.',
    usage: '/torre [subir|mejorar|repetir]',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const sub = (ctx.args[0] ?? '').toLowerCase();
      const p = getTorreProgress(ctx.db, ctx.senderJid, groupId);
      const link = torreLink(ctx);

      if (sub === 'mejorar') {
        const cost = mejorarCost(p.equipo);
        const next = applyMejorar(p);
        if (!next) {
          await ctx.reply(
            `⚔️ *Mejorar equipo (nivel ${p.equipo})* — te faltan créditos.\ncuesta 💠 ${cost.esencia} esencia · 🔥 ${cost.brasas} brasas · tienes 💠 ${p.esencia} · 🔥 ${p.brasas}\n/torre subir para esencia, /torre repetir para brasas.`,
          );
          return;
        }
        saveTorreProgress(ctx.db, next);
        await ctx.reply(
          `⚔️ *Equipo mejorado!* ${p.equipo} → *${next.equipo}* (poder +5) · pagó 💠 ${cost.esencia} · 🔥 ${cost.brasas} · quedan 💠 ${next.esencia} · 🔥 ${next.brasas}\n/torre subir.`,
        );
        return;
      }

      if (sub === 'subir' || sub === 'repetir') {
        const isRepeat = sub === 'repetir';
        const floor = isRepeat ? p.piso : p.piso + 1;
        if (floor <= 0) {
          await ctx.reply('No, todavía no pasaste ningún andar. Empieza con /torre subir.');
          return;
        }
        if (floor > TORRE_MAX_PISO) {
          await ctx.reply('👑 ¡Ya coronaste la torre, leyenda! Llegaste al piso 100, no hay más para arriba.');
          return;
        }
        const res = resolveFloor(p, floor, roll14());
        const boss = bossOfFloor(floor);
        if (isRepeat) {
          const reward = repeatReward(floor, res.win);
          const next: typeof p = {
            ...p,
            esencia: p.esencia + reward.esencia,
            brasas: p.brasas + reward.brasas,
          };
          saveTorreProgress(ctx.db, next);
          if (reward.credits > 0) {
            addCredits(ctx.db, ctx.senderJid, reward.credits);
            logTransaction(ctx.db, ctx.senderJid, groupId, 'ganancia', reward.credits, `Repetición piso ${floor} de La Torre`);
          }
          await ctx.reply(
            res.win
              ? `🔁 *Repetición del andar ${floor} superada*${boss ? ` — 👹 ${boss}` : ''}.\n\nGanaste: 🔥 +${reward.brasas} brasas · 💠 +${reward.esencia} esencia · 💰 +${reward.credits} créditos.\n\n💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`
              : `🔁 *Repetición del piso ${floor} fallida.*\n\nTe llevas 🔥 +1 brasa de consuelo. Inténtalo de nuevo con /torre repetir.`,
          );
          return;
        }
        if (res.win) {
          const next = applyFloorWin(p, res);
          saveTorreProgress(ctx.db, next);
          addCredits(ctx.db, ctx.senderJid, res.credits);
          logTransaction(ctx.db, ctx.senderJid, groupId, 'ganancia', res.credits, `Piso ${floor} de La Torre${boss ? ` (jefe ${boss})` : ''}`);
          await ctx.reply(
            `🗼 *Andar ${floor} vencido!*${boss ? `\n👹 Jefe vencido: *${boss}*` : ''}\n\n💰 +${res.credits} créditos · 💠 +${res.esencia} esencia${res.mana ? ` · ✨ +${res.mana} mana` : ''}\nAhora estás en el andar *${next.piso}* / 100.\n\nSigue con /torre subir o juega el andar en la web: ${link}`,
          );
        } else {
          const next = applyFloorLoss(p, res);
          saveTorreProgress(ctx.db, next);
          await ctx.reply(
            `🗼 *Andar ${floor}: te derribaron.*${boss ? `\n👹 El jefe ${boss} te puso en tu lugar.` : ''}\n\nTu poder: ${res.playerPower} vs enemigo: ${res.enemyPower}.\nLlevas 🔥 +1 brasa de consuelo. Mejora tu equipo con /torre mejorar o inténtalo de nuevo con /torre subir.`,
          );
        }
        return;
      }

      // Sin subcomando: estado + link web.
      const nextFloor = p.piso + 1;
      const boss = nextFloor <= TORRE_MAX_PISO ? bossOfFloor(nextFloor) : null;
      const cost = mejorarCost(p.equipo);
      await ctx.reply(
        `🗼 *LA TORRE*\n\n` +
          `Andar actual: *${p.piso}* / 100 · Mejor andar: ${p.best_piso}\n` +
          `⚔️ Equipo nivel ${p.equipo} · 💠 Esencia: ${p.esencia} · 🔥 Brasas: ${p.brasas} · ✨ Mana: ${p.mana}\n` +
          `${nextFloor <= TORRE_MAX_PISO ? `Próximo andar: ${nextFloor}${boss ? ` — 👹 JEFE: ${boss}` : ''}\n` : '👑 Torre coroada!\n'}` +
          `\n` +
          `• /torre subir — juega el próximo andar\n` +
          `• /torre repetir — repete tu andar para farmar brasas\n` +
          `• /torre mejorar — sube tu equipo (cuesta 💠 ${cost.esencia} esencia + 🔥 ${cost.brasas} brasas)\n` +
          `\n🌐 Juega la torre en la web: ${link}\n(La página vive en el panel del bot; ábrela donde el bot está corriendo.)`,
      );
    },
  },

  /* ---------------- ARCADE 3D (Bazar Neón) ---------------- */
  {
    name: 'arcade',
    description: 'Bazar Neón: los 9 juegos del arcade web. Cada partida da un código para agarrar con /premio.',
    usage: '/arcade',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const lines: string[] = ['🎮 *BAZAR NEÓN*', '', 'El arcade de la Ciudad Neón. Cada partida te da un código: lo agarras con /premio CHAKA-XXXXXX.', ''];
      for (const g of ARCADE_GAMES) {
        lines.push(`• /${g.id} — ${g.name} (hasta ${g.maxCredits} créditos)`);
      }
      lines.push('', `🌐 Bazar web: ${arcadeLink(ctx)}`, '(La página vive en el panel del bot; ábrela donde el bot está corriendo.)');
      await ctx.reply(lines.join('\n'));
    },
  },
  ...(['carrera', 'aterriza', 'prisma', 'ritmo', 'rebote'] as const).map(
    (gameId): CommandDef => {
      const game = arcadeGame(gameId) as NonNullable<ReturnType<typeof arcadeGame>>;
      return {
        name: gameId,
        description: `${game.title}: juego web del Bazar Neón. Gana puntos y agarra con /premio.`,
        usage: `/${gameId}`,
        category: 'juegos',
        groupOnly: true,
        handler: async (ctx) => {
          await ctx.reply(
            `🎮 *${game.title}*\n${game.description}\n🌐 ${arcadeLink(ctx, gameId)}\nal final te doy un código: /premio CHAKA-XXXXXX (hasta ${game.maxCredits} 🪙).`,
          );
        },
      };
    },
  ),
  {
    name: 'premio',
    description: 'Agarra el código de una partida del arcade (Bazar Neón).',
    usage: '/premio <código>',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const code = (ctx.args[0] ?? '').trim().toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /premio <código>\nJuega en el Bazar Neón con /arcade y al final te doy un código CHAKA-XXXXXX.');
        return;
      }
      const res = redeemArcadeCode(ctx.db, code, ctx.senderJid, ctx.groupId);
      if (!res.ok) {
        if (res.error === 'no_existe') {
          await ctx.reply(`Ese código no existe. Verifica si lo copiaste bien (formato CHAKA-XXXXXX).`);
        } else if (res.error === 'ya_cobrado') {
          await ctx.reply(`Ese código ya fue usado. Cada código vale una sola vez.`);
        } else {
          await ctx.reply(`Ese código no es tuyo. Solo quien jugó la partida puede cobrarlo.`);
        }
        return;
      }
      const c = res.code as NonNullable<typeof res.code>;
      await ctx.reply(
        `🎉 *PREMIO ATRAPADO!*\n\n🎮 Juego: ${c.game}\n🏆 Puntos: ${c.score}\n💰 Premio: *${c.credits} créditos*\n\n💰 Saldo ahora: ${res.balance} créditos.`,
      );
    },
  },

  /* ---------------- CIUDAD NEÓN ---------------- */
  {
    name: 'ciudad',
    description: 'Ciudad Neón: mapa web del grupo y el status de la economia.',
    usage: '/ciudad',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const eco = groupEconomy(ctx.db, groupId);
      const contract = getActiveContract(ctx.db, groupId);
      const url = `${panelBase(ctx)}/ciudad?group=${encodeURIComponent(groupId)}`;
      const lines: string[] = [
        '🌆 *CIUDAD NEÓN*',
        '',
        `💰 Créditos en circulación: *${eco.totalCredits.toLocaleString('es-ES')}* entre ${eco.members} miembros`,
        `🏦 Tesoro de la ciudad: *${eco.treasury.toLocaleString('es-ES')}* créditos`,
        `🎰 Pote actual: *${eco.botePot.toLocaleString('es-ES')}* créditos`,
      ];
      if (contract) {
        lines.push(`📜 Contrato activo: *${contract.title}* — ${contract.progress}/${contract.target} (recompensa ${contract.reward})`);
      } else {
        lines.push('📜 Sin contrato activo — crea uno con /contrato crear <meta> <recompensa> <título>');
      }
      lines.push('', 'Lugares: 🏦 Banco · 🛒 Mercado · 🎰 Casino · 🗼 La Torre · 🎮 Bazar Neón · ⚔️ Arena', '', `🌐 Mapa interactivo: ${url}`, '(La página vive en el panel del bot; ábrela donde el bot está corriendo.)');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'contrato',
    description: 'Misión cooperativa del grupo: bota créditos en la meta y divide la recompensa. /contrato crear|aportar|unirse.',
    usage: '/contrato [crear <meta> <recompensa> <título>|aportar <cantidad>|unirse]',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const sub = (ctx.args[0] ?? '').toLowerCase();

      if (sub === 'crear') {
        const target = Number(ctx.args[1]);
        const reward = Number(ctx.args[2]);
        const title = ctx.args.slice(3).join(' ').trim();
        if (!Number.isFinite(target) || !Number.isFinite(reward) || !title) {
          await ctx.reply('Uso: /contrato crear <meta en créditos> <recompensa en créditos> <título>\nEj.: /contrato crear 500 200 Arreglar el casino\nLa recompensa sale de tu bolsillo y queda guardada hasta cumplir la meta (24 h).');
          return;
        }
        const res = createContract(ctx.db, groupId, ctx.senderJid, title, Math.floor(target), Math.floor(reward));
        if (!res.ok) {
          if (res.error === 'ya_hay') await ctx.reply('no, ya tienes un contrato activo. /contrato (vence en 24 h).');
          else if (res.error === 'sin_saldo') await ctx.reply(`no, no se puede recompensa: tienes ${getCredits(ctx.db, ctx.senderJid)} 🪙.`);
          else await ctx.reply('No: la meta y la recompensa tienen que ser números mayores que 0.');
          return;
        }
        const c = res.contract as NonNullable<typeof res.contract>;
        await ctx.reply(
          `📜 *NUEVO CONTRATO!* *${c.title}*\n🎯 meta: *${c.target.toLocaleString('es-ES')} 🪙* entre todos · 💰 recompensa: *${c.reward.toLocaleString('es-ES')} 🪙* (botou ${ctx.senderName}) · ⏰ vence en 24 h\n/contrato aportar <cantidad> · /contrato unirse.`,
        );
        return;
      }

      if (sub === 'aportar') {
        const amount = Math.floor(Number(ctx.args[1]));
        if (!Number.isFinite(amount) || amount <= 0) {
          await ctx.reply('uso: /contrato aportar 100');
          return;
        }
        const res = contributeContract(ctx.db, groupId, ctx.senderJid, amount);
        if (!res.ok) {
          if (res.error === 'sin_contrato') await ctx.reply('No, no tienes contrato activo. Crea uno con /contrato crear <meta> <recompensa> <título>.');
          else if (res.error === 'sin_saldo') await ctx.reply(`No tienes ${amount} créditos. Tu saldo es ${getCredits(ctx.db, ctx.senderJid)}.`);
          else await ctx.reply('No: la cantidad tiene que ser mayor que 0.');
          return;
        }
        const c = res.contract as NonNullable<typeof res.contract>;
        if (!res.completed) {
          await ctx.reply(
            `📜 *Aporte no contrato: ${c.title}*\n\nTu botou *${amount} créditos*. Progresso: ${c.progress}/${c.target}.\n💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`,
          );
          return;
        }
        const lines = [
          `🎉 *CONTRATO CUMPRIDO: ${c.title}!*`,
          ``,
          `Meta de ${c.target} créditos batida. Recompensa dividida entre quién botou:`,
        ];
        for (const p of res.payouts ?? []) {
          lines.push(`• ${nameOf(ctx, p.user_jid)} — ${p.amount} créditos`);
        }
        if (res.treasuryFee) lines.push(`🏦 ${res.treasuryFee} créditos para el tesoro de la Ciudad Neón.`);
        lines.push('', 'Otro? Crea el próximo con /contrato crear <meta> <recompensa> <título>.');
        await ctx.reply(lines.join('\n'));
        return;
      }

      if (sub === 'unirse') {
        const c = joinContract(ctx.db, groupId, ctx.senderJid);
        if (!c) {
          await ctx.reply('No, no tienes contrato activo. Crea uno con /contrato crear <meta> <recompensa> <título>.');
          return;
        }
        await ctx.reply(`📜 *Entraste en el contrato: ${c.title}*\n\nMeta: ${c.progress}/${c.target} créditos · Recompensa: ${c.reward} créditos.\nAporta con /contrato aportar <cantidad> para llevar tu parte.`);
        return;
      }

      // Sin subcomando: estado del contrato activo.
      const contract = getActiveContract(ctx.db, groupId);
      if (!contract) {
        const recent = listRecentContracts(ctx.db, groupId, 3);
        const lines = [
          '📜 *CONTRATOS DEL GRUPO*',
          '',
          'No tienes contrato activo.',
          '',
          'Crea un: /contrato crear <meta> <recompensa> <título>',
          'Ej.: /contrato crear 500 200 Arreglar el casino',
          '',
          'La recompensa sale del tu bolso, queda guardada 24 h y es dividida entre quién botar en la meta.',
        ];
        if (recent.length > 0) {
          lines.push('', 'Últimos contratos:');
          for (const r of recent) {
            lines.push(`• ${r.title} — ${r.status === 'completado' ? '✅ cumprido' : '⌛ vencido'} (${r.progress}/${r.target})`);
          }
        }
        await ctx.reply(lines.join('\n'));
        return;
      }
      const contribs = listContribs(ctx.db, contract.id);
      const hoursLeft = Math.max(0, Math.ceil((contract.expires_at - Date.now()) / 3600000));
      const bar = Math.min(10, Math.floor((contract.progress / contract.target) * 10));
      const lines = [
        `📜 *CONTRATO: ${contract.title}*`,
        '',
        `🎯 Meta: ${contract.progress.toLocaleString('es-ES')} / ${contract.target.toLocaleString('es-ES')} créditos`,
        `[${'█'.repeat(bar)}${'░'.repeat(10 - bar)}] ${Math.floor((contract.progress / contract.target) * 100)}%`,
        `💰 Recompensa: ${contract.reward.toLocaleString('es-ES')} créditos (divide entre quién bota)`,
        `⏰ Vence en ~${hoursLeft} h · Creado por ${nameOf(ctx, contract.creator_jid)}`,
        '',
        'Participantes:',
      ];
      const givers = contribs.filter((c) => c.amount > 0);
      if (givers.length === 0) lines.push('Nadie botou aún. Sea el primero!');
      for (const c of givers.slice(0, 10)) {
        lines.push(`• ${nameOf(ctx, c.user_jid)} — ${c.amount} créditos`);
      }
      lines.push('', 'Bota con /contrato aportar <cantidad> · entra con /contrato unirse');
      await ctx.reply(lines.join('\n'));
    },
  },
];
