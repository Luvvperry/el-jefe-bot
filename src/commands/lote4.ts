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
    description: 'Ver el bote del grupo: pote acumulado, participantes y código del sorteo.',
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
        `💰 Pote: *${bote.pot.toLocaleString('es-MX')} créditos*`,
        `🎟️ Boletos vendidos: ${total} (de ${BOTE_DRAW_AT} para sortear)`,
        `👥 Participantes: ${unique.length}`,
        `🔑 Código del sorteo: *${bote.code}*`,
        '',
        `Cada boleto cuesta ${BOLETO_PRICE} créditos: /entrarbote ${bote.code}`,
        `Al llegar a ${BOTE_DRAW_AT} boletos se sortea en el acto y un participante se lleva TODO el pote.`,
      ];
      if (unique.length > 0) {
        lines.push('', 'Participando: ' + unique.slice(0, 10).map((j) => nameOf(ctx, j)).join(', ') + (unique.length > 10 ? '…' : ''));
      }
      lines.push('', `Comprueba un sorteo con /verificarbote ${bote.code}`);
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'entrarbote',
    description: 'Comprar un boleto del bote del grupo (50 créditos, va al pote).',
    usage: '/entrarbote <código>',
    category: 'economia',
    groupOnly: true,
    handler: async (ctx) => {
      const groupId = ctx.groupId as string;
      const code = (ctx.args[0] ?? '').trim().toUpperCase();
      if (!code) {
        const bote = getOrCreateBote(ctx.db, groupId);
        await ctx.reply(`Uso: /entrarbote <código>\nEl bote actual es *${bote.code}* — pote de ${bote.pot} créditos. Cada boleto cuesta ${BOLETO_PRICE} créditos.`);
        return;
      }
      const res = buyBoleto(ctx.db, groupId, ctx.senderJid, code);
      if (!res.ok) {
        if (res.error === 'sin_saldo') {
          await ctx.reply(`Nel, wey, no te alcanza: el boleto cuesta ${BOLETO_PRICE} créditos y tienes ${getCredits(ctx.db, ctx.senderJid)}. Cobra tu /diario o /trabajar.`);
        } else {
          await ctx.reply(`Ese código no es el bote activo, wey. Revisa el código con /bote.`);
        }
        return;
      }
      const lines = [
        `🎟️ *¡Boleto comprado!*`,
        ``,
        `Bote *${res.bote?.code}*: pote de ${res.bote?.pot.toLocaleString('es-MX')} créditos (${res.boletos}/${BOTE_DRAW_AT} boletos).`,
        `💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`,
      ];
      if (res.draw) {
        lines.push('', `🎉 *¡SE SORTEÓ EL BOTE!*`, ``, `El ganador es ${nameOf(ctx, res.draw.winnerJid)} y se lleva *${res.draw.prize.toLocaleString('es-MX')} créditos*. ¡Felicidades, crack!`, ``, `Ya hay bote nuevo, wey. Míralo con /bote.`);
      }
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'verificarbote',
    description: 'Comprobar un sorteo del bote: quién ganó, cuándo y cuánto.',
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
        await ctx.reply(`No hay ningún sorteo con el código ${code}, wey. Revisa el código con /bote.`);
        return;
      }
      if (bote.status === 'activo') {
        const total = countBoletos(ctx.db, bote.group_id, bote.code);
        await ctx.reply(
          `🎰 *Bote ${bote.code}* — todavía NO se sortea.\n\n💰 Pote: ${bote.pot.toLocaleString('es-MX')} créditos\n🎟️ Boletos: ${total}/${BOTE_DRAW_AT}\n\nSe sortea solo al llegar a ${BOTE_DRAW_AT} boletos. Entra con /entrarbote ${bote.code}.`,
        );
        return;
      }
      await ctx.reply(
        `🎰 *Sorteo ${bote.code} — VERIFICADO ✅*\n\n🏆 Ganador: ${nameOf(ctx, bote.winner_jid ?? '')}\n💰 Premio: ${(bote.prize ?? 0).toLocaleString('es-MX')} créditos\n🕐 Sorteado: ${bote.drawn_at ? new Date(bote.drawn_at).toLocaleString('es-MX') : 'sin fecha'}\n\nEl premio ya se pagó al ganador. El bote nuevo está en /bote.`,
      );
    },
  },

  /* ---------------- LA TORRE ---------------- */
  {
    name: 'torre',
    description: 'La Torre: sube 100 pisos, vence jefes y gana esencia, maná y créditos. /torre subir · /torre mejorar.',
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
            `⚔️ *Mejorar equipo (nivel ${p.equipo})*\n\nTe falta feria, wey. Cuesta 💠 ${cost.esencia} esencia y 🔥 ${cost.brasas} brasas.\nTienes: 💠 ${p.esencia} esencia · 🔥 ${p.brasas} brasas.\n\nGana esencia subiendo pisos y brasas repitiendo pisos con /torre repetir.`,
          );
          return;
        }
        saveTorreProgress(ctx.db, next);
        await ctx.reply(
          `⚔️ *¡Equipo mejorado!*\n\nNivel ${p.equipo} → *${next.equipo}* (poder +5).\nPagaste 💠 ${cost.esencia} esencia y 🔥 ${cost.brasas} brasas.\nTe quedan: 💠 ${next.esencia} esencia · 🔥 ${next.brasas} brasas.\n\nAhora sí, a subir: /torre subir.`,
        );
        return;
      }

      if (sub === 'subir' || sub === 'repetir') {
        const isRepeat = sub === 'repetir';
        const floor = isRepeat ? p.piso : p.piso + 1;
        if (floor <= 0) {
          await ctx.reply('Nel, wey, todavía no superas ningún piso. Empieza con /torre subir.');
          return;
        }
        if (floor > TORRE_MAX_PISO) {
          await ctx.reply('👑 ¡Ya coronaste la torre, leyenda! Llegaste al piso 100, no hay más arriba.');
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
              ? `🔁 *Repetición del piso ${floor} superada*${boss ? ` — 👹 ${boss}` : ''}.\n\nFarmeaste: 🔥 +${reward.brasas} brasas · 💠 +${reward.esencia} esencia · 💰 +${reward.credits} créditos.\n\n💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`
              : `🔁 *Repetición del piso ${floor} fallida.*\n\nTe llevas 🔥 +1 brasa de consolación. Échale otra vez con /torre repetir.`,
          );
          return;
        }
        if (res.win) {
          const next = applyFloorWin(p, res);
          saveTorreProgress(ctx.db, next);
          addCredits(ctx.db, ctx.senderJid, res.credits);
          logTransaction(ctx.db, ctx.senderJid, groupId, 'ganancia', res.credits, `Piso ${floor} de La Torre${boss ? ` (jefe ${boss})` : ''}`);
          await ctx.reply(
            `🗼 *¡Piso ${floor} superado!*${boss ? `\n👹 Jefe vencido: *${boss}*` : ''}\n\n💰 +${res.credits} créditos · 💠 +${res.esencia} esencia${res.mana ? ` · ✨ +${res.mana} maná` : ''}\nAhora estás en el piso *${next.piso}* / 100.\n\nSigue con /torre subir o juega el piso en la web: ${link}`,
          );
        } else {
          const next = applyFloorLoss(p, res);
          saveTorreProgress(ctx.db, next);
          await ctx.reply(
            `🗼 *Piso ${floor}: te tumbaron, wey.*${boss ? `\n👹 El jefe ${boss} te puso en tu lugar.` : ''}\n\nPoder tuyo: ${res.playerPower} vs enemigo: ${res.enemyPower}.\nTe llevas 🔥 +1 brasa de consolación. Mejora tu equipo con /torre mejorar o inténtalo de nuevo con /torre subir.`,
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
          `Piso actual: *${p.piso}* / 100 · Mejor piso: ${p.best_piso}\n` +
          `⚔️ Equipo nivel ${p.equipo} · 💠 Esencia: ${p.esencia} · 🔥 Brasas: ${p.brasas} · ✨ Maná: ${p.mana}\n` +
          `${nextFloor <= TORRE_MAX_PISO ? `Próximo piso: ${nextFloor}${boss ? ` — 👹 JEFE: ${boss}` : ''}\n` : '👑 ¡Torre coronada!\n'}` +
          `\n` +
          `• /torre subir — juega el próximo piso\n` +
          `• /torre repetir — repite tu piso para farmear brasas\n` +
          `• /torre mejorar — sube tu equipo (cuesta 💠 ${cost.esencia} esencia + 🔥 ${cost.brasas} brasas)\n` +
          `\n🌐 Juega la torre en la web: ${link}\n(La página vive en el panel del bot; ábrela donde corre el bot.)`,
      );
    },
  },

  /* ---------------- ARCADE 3D (Bazar Neón) ---------------- */
  {
    name: 'arcade',
    description: 'Bazar Neón: los 5 juegos del arcade web. Cada partida da un código para cobrar con /premio.',
    usage: '/arcade',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const lines: string[] = ['🎮 *BAZAR NEÓN*', '', 'El arcade de Ciudad Neón. Cada partida te da un código: lo cobras con /premio JEFE-XXXXXX.', ''];
      for (const g of ARCADE_GAMES) {
        lines.push(`• /${g.id} — ${g.name} (hasta ${g.maxCredits} créditos)`);
      }
      lines.push('', `🌐 Bazar web: ${arcadeLink(ctx)}`, '(La página vive en el panel del bot; ábrela donde corre el bot.)');
      await ctx.reply(lines.join('\n'));
    },
  },
  ...(['carrera', 'aterriza', 'prisma', 'ritmo', 'rebote'] as const).map(
    (gameId): CommandDef => {
      const game = arcadeGame(gameId) as NonNullable<ReturnType<typeof arcadeGame>>;
      return {
        name: gameId,
        description: `${game.title}: juego web del Bazar Neón. Gana puntos y cobra con /premio.`,
        usage: `/${gameId}`,
        category: 'juegos',
        groupOnly: true,
        handler: async (ctx) => {
          await ctx.reply(
            `🎮 *${game.title}*\n\n${game.description}\n\n🌐 Juega aquí: ${arcadeLink(ctx, gameId)}\n\nAl terminar te doy un código: cóbralo en el grupo con /premio JEFE-XXXXXX (hasta ${game.maxCredits} créditos).\n(La página vive en el panel del bot; ábrela donde corre el bot.)`,
          );
        },
      };
    },
  ),
  {
    name: 'premio',
    description: 'Cobrar el código de una partida del arcade (Bazar Neón).',
    usage: '/premio <código>',
    category: 'juegos',
    groupOnly: true,
    handler: async (ctx) => {
      const code = (ctx.args[0] ?? '').trim().toUpperCase();
      if (!code) {
        await ctx.reply('Uso: /premio <código>\nJuega en el Bazar Neón con /arcade y al final te doy un código JEFE-XXXXXX.');
        return;
      }
      const res = redeemArcadeCode(ctx.db, code, ctx.senderJid, ctx.groupId);
      if (!res.ok) {
        if (res.error === 'no_existe') {
          await ctx.reply(`Ese código no existe, wey. Revisa que lo hayas copiado bien (formato JEFE-XXXXXX).`);
        } else if (res.error === 'ya_cobrado') {
          await ctx.reply(`Ese código ya se cobró, wey. Cada código vale una sola vez.`);
        } else {
          await ctx.reply(`Ese código no es tuyo, wey. Solo quien jugó la partida lo puede cobrar.`);
        }
        return;
      }
      const c = res.code as NonNullable<typeof res.code>;
      await ctx.reply(
        `🎉 *¡PREMIO COBRADO!*\n\n🎮 Juego: ${c.game}\n🏆 Puntaje: ${c.score}\n💰 Premio: *${c.credits} créditos*\n\n💰 Saldo actual: ${res.balance} créditos.`,
      );
    },
  },

  /* ---------------- CIUDAD NEÓN ---------------- */
  {
    name: 'ciudad',
    description: 'Ciudad Neón: mapa web del grupo y estado de su economía.',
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
        `💰 Créditos en circulación: *${eco.totalCredits.toLocaleString('es-MX')}* entre ${eco.members} miembros`,
        `🏦 Tesoro de la ciudad: *${eco.treasury.toLocaleString('es-MX')}* créditos`,
        `🎰 Bote actual: *${eco.botePot.toLocaleString('es-MX')}* créditos`,
      ];
      if (contract) {
        lines.push(`📜 Contrato activo: *${contract.title}* — ${contract.progress}/${contract.target} (recompensa ${contract.reward})`);
      } else {
        lines.push('📜 Sin contrato activo — crea uno con /contrato crear <meta> <recompensa> <título>');
      }
      lines.push('', 'Lugares: 🏦 Banco · 🛒 Mercado · 🎰 Casino · 🗼 La Torre · 🎮 Bazar Neón · ⚔️ Arena', '', `🌐 Mapa interactivo: ${url}`, '(La página vive en el panel del bot; ábrela donde corre el bot.)');
      await ctx.reply(lines.join('\n'));
    },
  },
  {
    name: 'contrato',
    description: 'Misión cooperativa del grupo: aporta créditos a la meta y reparte la recompensa. /contrato crear|aportar|unirse.',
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
          await ctx.reply('Uso: /contrato crear <meta en créditos> <recompensa en créditos> <título>\nEj: /contrato crear 500 200 Arreglar el casino\nLa recompensa sale de tu bolsillo y queda en custodia hasta que se cumpla la meta (24 h).');
          return;
        }
        const res = createContract(ctx.db, groupId, ctx.senderJid, title, Math.floor(target), Math.floor(reward));
        if (!res.ok) {
          if (res.error === 'ya_hay') await ctx.reply('Nel, wey, ya hay un contrato activo. Termínenlo o esperen a que venza (24 h). Míralo con /contrato.');
          else if (res.error === 'sin_saldo') await ctx.reply(`No te alcanza para la recompensa, wey: tienes ${getCredits(ctx.db, ctx.senderJid)} créditos.`);
          else await ctx.reply('Nel, wey: la meta y la recompensa tienen que ser números mayores a 0.');
          return;
        }
        const c = res.contract as NonNullable<typeof res.contract>;
        await ctx.reply(
          `📜 *¡NUEVO CONTRATO!*\n\n*${c.title}*\n🎯 Meta: juntar *${c.target.toLocaleString('es-MX')} créditos* entre todos\n💰 Recompensa: *${c.reward.toLocaleString('es-MX')} créditos* (la puso ${ctx.senderName}, queda en custodia)\n⏰ Vence en 24 h\n\nAporta con /contrato aportar <cantidad> y únete con /contrato unirse. Al cumplir la meta, la recompensa se reparte entre los que aportaron.`,
        );
        return;
      }

      if (sub === 'aportar') {
        const amount = Math.floor(Number(ctx.args[1]));
        if (!Number.isFinite(amount) || amount <= 0) {
          await ctx.reply('Uso: /contrato aportar <cantidad>\nEj: /contrato aportar 100');
          return;
        }
        const res = contributeContract(ctx.db, groupId, ctx.senderJid, amount);
        if (!res.ok) {
          if (res.error === 'sin_contrato') await ctx.reply('Nel, wey, no hay contrato activo. Crea uno con /contrato crear <meta> <recompensa> <título>.');
          else if (res.error === 'sin_saldo') await ctx.reply(`No tienes ${amount} créditos, wey. Tu saldo es ${getCredits(ctx.db, ctx.senderJid)}.`);
          else await ctx.reply('Nel, wey: la cantidad tiene que ser mayor a 0.');
          return;
        }
        const c = res.contract as NonNullable<typeof res.contract>;
        if (!res.completed) {
          await ctx.reply(
            `📜 *Aporte al contrato: ${c.title}*\n\nAportaste *${amount} créditos*. Progreso: ${c.progress}/${c.target}.\n💰 Saldo: ${getCredits(ctx.db, ctx.senderJid)} créditos.`,
          );
          return;
        }
        const lines = [
          `🎉 *¡CONTRATO CUMPLIDO: ${c.title}!*`,
          ``,
          `Meta de ${c.target} créditos alcanzada. Recompensa repartida entre los que aportaron:`,
        ];
        for (const p of res.payouts ?? []) {
          lines.push(`• ${nameOf(ctx, p.user_jid)} — ${p.amount} créditos`);
        }
        if (res.treasuryFee) lines.push(`🏦 ${res.treasuryFee} créditos al tesoro de Ciudad Neón.`);
        lines.push('', '¿Otro? Crea el siguiente con /contrato crear <meta> <recompensa> <título>.');
        await ctx.reply(lines.join('\n'));
        return;
      }

      if (sub === 'unirse') {
        const c = joinContract(ctx.db, groupId, ctx.senderJid);
        if (!c) {
          await ctx.reply('Nel, wey, no hay contrato activo. Crea uno con /contrato crear <meta> <recompensa> <título>.');
          return;
        }
        await ctx.reply(`📜 *Te uniste al contrato: ${c.title}*\n\nMeta: ${c.progress}/${c.target} créditos · Recompensa: ${c.reward} créditos.\nAporta con /contrato aportar <cantidad> para llevarte tu parte.`);
        return;
      }

      // Sin subcomando: estado del contrato activo.
      const contract = getActiveContract(ctx.db, groupId);
      if (!contract) {
        const recent = listRecentContracts(ctx.db, groupId, 3);
        const lines = [
          '📜 *CONTRATOS DEL GRUPO*',
          '',
          'No hay contrato activo, wey.',
          '',
          'Crea uno: /contrato crear <meta> <recompensa> <título>',
          'Ej: /contrato crear 500 200 Arreglar el casino',
          '',
          'La recompensa sale de tu bolsillo, queda en custodia 24 h y se reparte entre los que aporten a la meta.',
        ];
        if (recent.length > 0) {
          lines.push('', 'Últimos contratos:');
          for (const r of recent) {
            lines.push(`• ${r.title} — ${r.status === 'completado' ? '✅ cumplido' : '⌛ vencido'} (${r.progress}/${r.target})`);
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
        `🎯 Meta: ${contract.progress.toLocaleString('es-MX')} / ${contract.target.toLocaleString('es-MX')} créditos`,
        `[${'█'.repeat(bar)}${'░'.repeat(10 - bar)}] ${Math.floor((contract.progress / contract.target) * 100)}%`,
        `💰 Recompensa: ${contract.reward.toLocaleString('es-MX')} créditos (se reparte entre los que aportan)`,
        `⏰ Vence en ~${hoursLeft} h · Creado por ${nameOf(ctx, contract.creator_jid)}`,
        '',
        'Participantes:',
      ];
      const givers = contribs.filter((c) => c.amount > 0);
      if (givers.length === 0) lines.push('Nadie ha aportado todavía, wey. ¡Sé el primero!');
      for (const c of givers.slice(0, 10)) {
        lines.push(`• ${nameOf(ctx, c.user_jid)} — ${c.amount} créditos`);
      }
      lines.push('', 'Aporta con /contrato aportar <cantidad> · únete con /contrato unirse');
      await ctx.reply(lines.join('\n'));
    },
  },
];
