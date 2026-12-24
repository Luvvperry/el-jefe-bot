/**
 * Páginas web del Lote 4 (públicas, como /arena): La Torre, Bazar Neón
 * (arcade) y Ciudad Neón. Los juegos son canvas 2D jugables con teclado o
 * toque. El FMA los tiene en 3D; CHAKA BOT los entrega en 2D y lo dice
 * claro en el README — no se finge que sean 3D.
 */
import type Database from 'better-sqlite3';
import { getTorreProgress, groupEconomy, getActiveBote, getActiveContract, listContribs, listRecentContracts } from '../database/lote4';
import { bossOfFloor, TORRE_MAX_PISO } from '../social/torre';
import { ARCADE_GAMES, arcadeGame } from '../social/arcade';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const SHELL_STYLE = `
body{font-family:sans-serif;background:#0d0916;color:#f2eefc;max-width:760px;margin:0 auto;padding:20px}
h1{color:#b4ff39}h2{color:#ffd700}a{color:#b4ff39}
.brand{font-weight:800;letter-spacing:2px;font-size:13px;background:linear-gradient(90deg,#b4ff39,#ffd700,#ff2e88);-webkit-background-clip:text;background-clip:text;color:transparent}
.card{background:#1a1226;border:1px solid #3a2a5e;border-radius:12px;padding:16px;margin:12px 0}
button{background:#b4ff39;color:#12081f;border:0;border-radius:8px;padding:12px 20px;font-size:16px;font-weight:bold;cursor:pointer;margin:4px}
button:disabled{opacity:.4}
canvas{background:#07040d;border:2px solid #b4ff39;border-radius:8px;display:block;margin:12px auto;touch-action:none}
.code{font-size:28px;letter-spacing:2px;color:#ffd700;font-weight:bold}
.small{color:#a293c4;font-size:13px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.loc{background:#1a1226;border:1px solid #3a2a5e;border-radius:12px;padding:14px;text-decoration:none;color:#f2eefc;display:block}
.loc b{color:#ffd700}
`;

function shell(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — CHAKA BOT</title><style>${SHELL_STYLE}</style></head>
<body><p class="brand">⚡ CHAKA BOT</p>${body}<p class="small">⚡ CHAKA BOT — juegos web del panel. Ábrelos con el enlace que el bot manda en el grupo.</p></body></html>`;
}

/* ============================== LA TORRE ============================== */

export function torreHtml(db: Database.Database, groupId: string, userJid: string): string {
  const p = getTorreProgress(db, userJid, groupId);
  const nextFloor = p.piso + 1;
  const boss = bossOfFloor(nextFloor);
  const floors = Array.from({ length: TORRE_MAX_PISO }, (_, i) => i + 1)
    .map((f) => {
      const b = bossOfFloor(f);
      const cls = f <= p.piso ? '✅' : f === nextFloor ? '👉' : b ? '👹' : '·';
      return `<span title="Piso ${f}${b ? ' — jefe: ' + b : ''}">${cls}${f}${b ? '👹' : ''}</span>`;
    })
    .join(' ');
  return shell('La Torre', `
<h1>🗼 La Torre</h1>
<p>Sube los 100 pisos. Jefes en el 3 (Leviatán), 4 (Coloso), 5 (Cérvido) y 6 (Gavial), y un Guardián cada 10 pisos.</p>
<div class="card">
<b>Tu progreso</b><br>
Piso actual: <b>${p.piso}</b> / 100 &nbsp;·&nbsp; Mejor piso: ${p.best_piso}<br>
⚔️ Equipo nivel ${p.equipo} &nbsp;·&nbsp; 💠 Esencia: ${p.esencia} &nbsp;·&nbsp; 🔥 Brasas: ${p.brasas} &nbsp;·&nbsp; ✨ Maná: ${p.mana} (desde el piso 2)
</div>
${nextFloor > TORRE_MAX_PISO ? '<div class="card">👑 <b>¡Ya coronaste la torre, leyenda!</b> Eres de los pocos que llegaron al piso 100.</div>' : `
<div class="card">
<b>Próximo piso: ${nextFloor}${boss ? ` — 👹 CHEFE: ${boss}` : ''}</b><br>
<span class="small">Esquiva las piedras que caen y llega arriba. Muévete con ← → o arrastrando el dedo. 3 vidas.</span><br>
<button onclick="startGame('subir')">🧗 Subir al piso ${nextFloor}</button>
${p.piso > 0 ? `<button onclick="startGame('repetir')">🔁 Repetir piso ${p.piso} (farmea brasas)</button>` : ''}
</div>`}
<div class="card" id="gameBox" style="display:none">
<canvas id="cv" width="360" height="480"></canvas>
<p id="gameMsg" style="text-align:center"></p>
<p style="text-align:center"><button id="againBtn" style="display:none" onclick="location.reload()">Jugar de nuevo</button></p>
</div>
<div class="card"><b>Mapa de la torre</b><br><span class="small">${floors}</span></div>
<p><a href="/arcade?group=${encodeURIComponent(groupId)}&user=${encodeURIComponent(userJid)}">🎮 Bazar Neón</a> · <a href="/ciudad?group=${encodeURIComponent(groupId)}">🌆 Ciudad Neón</a></p>
<script>
const GROUP = ${JSON.stringify(groupId)};
const USER = ${JSON.stringify(userJid)};
let mode = 'subir';
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
let raf = null, player = null, rocks = [], keys = {}, running = false, lives = 3, climbed = 0, lastSpawn = 0;

function startGame(m) {
  mode = m;
  document.getElementById('gameBox').style.display = 'block';
  document.getElementById('gameMsg').textContent = '';
  player = { x: 180, y: 430, w: 26, h: 26 };
  rocks = []; lives = 3; climbed = 0; running = true; lastSpawn = 0;
  document.getElementById('againBtn').style.display = 'none';
  cv.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (raf) cancelAnimationFrame(raf);
  let last = performance.now();
  const loop = (t) => {
    if (!running) return;
    const dt = Math.min(50, t - last); last = t;
    update(dt, t); draw();
    if (running) raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

function update(dt, t) {
  const speed = 2.6;
  if (keys['ArrowLeft'] || keys['a']) player.x -= 4.2;
  if (keys['ArrowRight'] || keys['d']) player.x += 4.2;
  player.x = Math.max(14, Math.min(346, player.x));
  player.y -= dt * 0.045; // sube solo, tú esquivas
  climbed = Math.max(climbed, 430 - player.y);
  if (t - lastSpawn > 700) {
    lastSpawn = t;
    rocks.push({ x: 20 + Math.random() * 320, y: -20, r: 10 + Math.random() * 12, vy: 2.2 + Math.random() * 1.6 + climbed / 220 });
  }
  for (const r of rocks) r.y += r.vy * (dt / 16);
  rocks = rocks.filter((r) => r.y < 500);
  for (const r of rocks) {
    const dx = r.x - player.x, dy = r.y - player.y;
    if (dx * dx + dy * dy < (r.r + 12) * (r.r + 12)) {
      lives--; player.y += 90; rocks.splice(rocks.indexOf(r), 1);
      if (lives <= 0) return endGame(false);
      break;
    }
  }
  if (player.y < 40) return endGame(true);
}

function draw() {
  ctx.fillStyle = '#05050f'; ctx.fillRect(0, 0, 360, 480);
  ctx.fillStyle = '#222'; ctx.fillRect(0, 0, 360, 40);
  ctx.fillStyle = '#0ff'; ctx.font = 'bold 15px sans-serif';
  ctx.fillText('🏁 META', 10, 26);
  ctx.fillStyle = '#ffd700'; ctx.fillText('❤'.repeat(lives), 280, 26);
  ctx.fillStyle = '#333';
  for (let y = 60; y < 480; y += 40) ctx.fillRect(0, y, 360, 3);
  for (const r of rocks) {
    ctx.fillStyle = '#888'; ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, 7); ctx.fill();
    ctx.fillStyle = '#555'; ctx.beginPath(); ctx.arc(r.x - 3, r.y - 3, r.r * 0.4, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#0ff'; ctx.fillRect(player.x - 13, player.y - 13, 26, 26);
  ctx.fillStyle = '#000'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('🧗', player.x - 10, player.y + 6);
  ctx.fillStyle = '#eee'; ctx.font = '13px sans-serif';
  ctx.fillText('Altura: ' + Math.floor(climbed) + ' m', 10, 465);
}

async function endGame(won) {
  running = false;
  const msg = document.getElementById('gameMsg');
  msg.textContent = won ? '🎉 ¡Piso superado! Recibiendo recompensa…' : '💥 Las piedras te tumbaron… recibiendo tu brasa de consolación…';
  try {
    const res = await fetch('/api/torre/result', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: GROUP, user: USER, mode, won }) });
    const data = await res.json();
    if (!res.ok) { msg.textContent = 'Error: ' + (data.error || 'algo salió mal'); return; }
    if (data.win) {
      msg.innerHTML = '🎉 <b>¡Piso ' + data.floor + ' superado!</b>' + (data.boss ? ' 👹 Jefe vencido: <b>' + data.boss + '</b>' : '') +
        '<br>💰 +' + data.credits + ' créditos · 💠 +' + data.esencia + ' esencia' + (data.mana ? ' · ✨ +' + data.mana + ' maná' : '') +
        '<br>Ahora estás en el piso ' + data.piso + '. Cobra tus créditos con /perfil en el grupo.';
    } else if (data.repeat) {
      msg.innerHTML = '🔁 Repetición del piso ' + data.floor + ': +' + data.brasas + ' brasas' + (data.esencia ? ' · 💠 +' + data.esencia + ' esencia' : '') + ' · 💰 +' + data.credits + ' créditos.';
    } else {
      msg.innerHTML = '💥 Perdiste el piso ' + data.floor + '. +1 🔥 brasa de consolación. ¡Intenta de nuevo!';
    }
  } catch (e) {
    msg.textContent = 'No se pudo recibir la recompensa. Intenta de nuevo.';
  }
  document.getElementById('againBtn').style.display = 'inline-block';
}

addEventListener('keydown', (e) => { keys[e.key] = true; if (['ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault(); });
addEventListener('keyup', (e) => { keys[e.key] = false; });
cv.addEventListener('pointermove', (e) => {
  const rect = cv.getBoundingClientRect();
  player.x = ((e.clientX - rect.left) / rect.width) * 360;
});
</script>`);
}

/* ============================== ARCADE (Bazar Neón) ============================== */

export function arcadeHubHtml(groupId: string, userJid: string): string {
  const cards = ARCADE_GAMES.map((g) => `
<a class="loc" href="/arcade/${g.id}?group=${encodeURIComponent(groupId)}&user=${encodeURIComponent(userJid)}">
<b>${esc(g.name)}</b><br>${esc(g.title)}<br><span class="small">${esc(g.description)}</span>
</a>`).join('\n');
  return shell('Bazar Neón', `
<h1>🎮 Bazar Neón</h1>
<p>El arcade de Ciudad Neón. Juega, haz puntos y al final te doy un código: lo cobras en el grupo con <b>/premio CHAKA-XXXXXX</b>.</p>
<div class="grid">${cards}</div>
<p class="small">Cada partida vale créditos ficticios (máx. 250–300 por juego). El código solo lo puede cobrar quien jugó, una sola vez.</p>
<p><a href="/torre?group=${encodeURIComponent(groupId)}&user=${encodeURIComponent(userJid)}">🗼 La Torre</a> · <a href="/ciudad?group=${encodeURIComponent(groupId)}">🌆 Ciudad Neón</a></p>`);
}

function arcadeFinishScript(gameId: string): string {
  return `<script>
const GROUP = new URLSearchParams(location.search).get('group') || '';
const USER = new URLSearchParams(location.search).get('user') || '';
async function finish(score) {
  const box = document.getElementById('result');
  if (!USER) {
    box.innerHTML = '🎉 <b>¡Partida terminada!</b><br>Puntuación: <b>' + score + '</b><br><span class="small">Para cobrar tu código con /premio, juega con el enlace que el bot manda en el grupo.</span>';
    return;
  }
  box.innerHTML = '⏳ Recibiendo tu partida…';
  try {
    const res = await fetch('/api/arcade/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: ${JSON.stringify(gameId)}, group: GROUP, user: USER, score }) });
    const data = await res.json();
    if (!res.ok) { box.innerHTML = 'Error: ' + (data.error || 'no se pudo generar tu código'); return; }
    box.innerHTML = '🎉 <b>¡Partida terminada!</b><br>Puntuación: <b>' + data.score + '</b> · Premio: <b>' + data.credits + ' créditos</b><br>Tu código:<br><span class="code">' + data.code + '</span><br>Cóbralo en el grupo con <b>/premio ' + data.code + '</b>';
  } catch (e) { box.innerHTML = 'No se pudo generar el código. Intenta de nuevo.'; }
}
</script>`;
}

export function arcadeGameHtml(gameId: string): string {
  const game = arcadeGame(gameId);
  if (!game) return shell('Juego no encontrado', '<h1>No</h1><p>Este juego no existe. <a href="/arcade">Volver al Bazar Neón</a>.</p>');
  const body = ARCADE_GAME_BODIES[game.id];
  return shell(game.title, `
<h1>🎮 ${esc(game.title)}</h1>
<p>${esc(game.description)}</p>
<div class="card">
${body}
<p id="result" style="text-align:center"></p>
<p style="text-align:center"><button id="againBtn" style="display:none" onclick="location.reload()">Jugar de nuevo</button></p>
</div>
<p><a href="/arcade">← Volver al Bazar Neón</a></p>
${arcadeFinishScript(game.id)}`);
}

/* Cada juego: canvas + JS. Todos terminan llamando a finish(puntaje). */
const ARCADE_GAME_BODIES: Record<string, string> = {
  carrera: `
<canvas id="cv" width="360" height="520"></canvas>
<p style="text-align:center">⏱️ <span id="time">30</span>s &nbsp;·&nbsp; 📏 <span id="dist">0</span> m &nbsp;·&nbsp; ❤️ <span id="lives">3</span></p>
<button id="startBtn" onclick="startCarrera()">🏁 ¡Vamos!</button>
<script>
let cRunning=false, cX=180, cDist=0, cLives=3, cTime=30, cCars=[], cKeys={}, cRaf=null, cLast=0, cSpawn=0;
const ccv=document.getElementById('cv'), cctx=ccv.getContext('2d');
function startCarrera(){
  cRunning=true; cX=180; cDist=0; cLives=3; cTime=30; cCars=[]; cSpawn=0;
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  cLast=performance.now();
  const loop=(t)=>{
    if(!cRunning) return;
    const dt=Math.min(50,t-cLast); cLast=t;
    cTime-=dt/1000; cDist+=dt*0.045;
    if(cKeys['ArrowLeft']||cKeys['a']) cX-=5;
    if(cKeys['ArrowRight']||cKeys['d']) cX+=5;
    cX=Math.max(40,Math.min(320,cX));
    if(t-cSpawn>650){ cSpawn=t; cCars.push({x:50+Math.random()*260,y:-60,w:44,h:70,vy:3.2+Math.random()*1.5+cDist/400}); }
    for(const o of cCars) o.y+=o.vy*(dt/16);
    cCars=cCars.filter(o=>o.y<560);
    for(const o of cCars){
      if(Math.abs(o.x-cX)<42 && Math.abs(o.y-430)<66){
        cLives--; cCars.splice(cCars.indexOf(o),1);
        if(cLives<=0){ endCarrera(); return; }
        break;
      }
    }
    document.getElementById('time').textContent=Math.max(0,Math.ceil(cTime));
    document.getElementById('dist').textContent=Math.floor(cDist);
    document.getElementById('lives').textContent=cLives;
    cctx.fillStyle='#111'; cctx.fillRect(0,0,360,520);
    cctx.fillStyle='#222'; cctx.fillRect(30,0,300,520);
    cctx.fillStyle='#ffd700';
    for(let y=(cDist*2)%60;y<520;y+=60){ cctx.fillRect(118,y,6,30); cctx.fillRect(238,y,6,30); }
    for(const o of cCars){ cctx.fillStyle='#e33'; cctx.fillRect(o.x-o.w/2,o.y-o.h/2,o.w,o.h); cctx.fillStyle='#fff'; cctx.fillRect(o.x-o.w/2+6,o.y-o.h/2+8,o.w-12,14); }
    cctx.fillStyle='#0ff'; cctx.fillRect(cX-22,395,44,70);
    cctx.fillStyle='#000'; cctx.fillRect(cX-16,405,32,16);
    if(cTime<=0){ endCarrera(); return; }
    cRaf=requestAnimationFrame(loop);
  };
  cRaf=requestAnimationFrame(loop);
}
function endCarrera(){ cRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish(Math.floor(cDist)); }
addEventListener('keydown',e=>{ cKeys[e.key]=true; if(['ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault(); });
addEventListener('keyup',e=>{ cKeys[e.key]=false; });
ccv.addEventListener('pointermove',e=>{ const r=ccv.getBoundingClientRect(); cX=((e.clientX-r.left)/r.width)*360; });
</script>`,
  aterriza: `
<canvas id="cv" width="360" height="520"></canvas>
<p style="text-align:center">⛽ Combustible: <span id="fuel">100</span> &nbsp;·&nbsp; 📉 Velocidad: <span id="vy">0</span></p>
<p style="text-align:center">Mantén pulsado ESPACIO o la pantalla para encender el propulsor.</p>
<button id="startBtn" onclick="startAterriza()">🚀 ¡Despegar!</button>
<script>
let aRunning=false, aY=60, aVy=0, aFuel=100, aThrust=false, aRaf=null, aLast=0;
const acv=document.getElementById('cv'), actx=acv.getContext('2d');
const PAD_X=140, PAD_W=90, PAD_Y=470;
function startAterriza(){
  aRunning=true; aY=60; aVy=0; aFuel=100; aThrust=false;
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  aLast=performance.now();
  const loop=(t)=>{
    if(!aRunning) return;
    const dt=Math.min(50,t-aLast); aLast=t;
    aVy+=0.045*(dt/16);
    if(aThrust && aFuel>0){ aVy-=0.11*(dt/16); aFuel-=0.35*(dt/16); }
    aVy=Math.max(-3,Math.min(4.5,aVy));
    aY+=aVy*(dt/16)*2;
    document.getElementById('fuel').textContent=Math.max(0,Math.floor(aFuel));
    document.getElementById('vy').textContent=aVy.toFixed(1);
    actx.fillStyle='#05050f'; actx.fillRect(0,0,360,520);
    actx.fillStyle='#888';
    for(let i=0;i<40;i++){ actx.fillRect((i*73)%360,(i*47)%300,2,2); }
    actx.fillStyle='#ffd700'; actx.fillRect(PAD_X,PAD_Y,PAD_W,12);
    actx.fillStyle='#0ff'; actx.fillRect(PAD_X+8,PAD_Y-8,PAD_W-16,8);
    actx.fillStyle='#0ff'; actx.beginPath(); actx.moveTo(180,aY-14); actx.lineTo(168,aY+10); actx.lineTo(192,aY+10); actx.closePath(); actx.fill();
    if(aThrust && aFuel>0){ actx.fillStyle='#f80'; actx.beginPath(); actx.moveTo(174,aY+10); actx.lineTo(180,aY+28); actx.lineTo(186,aY+10); actx.closePath(); actx.fill(); }
    if(aY>=PAD_Y-14){
      aRunning=false;
      const soft=Math.max(0,Math.round(100-aVy*22));
      const score=Math.round(soft*0.8+Math.max(0,aFuel)*0.7);
      document.getElementById('againBtn').style.display='inline-block';
      finish(Math.max(0,score));
      return;
    }
    if(aY>520){ aRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish(0); return; }
    aRaf=requestAnimationFrame(loop);
  };
  aRaf=requestAnimationFrame(loop);
}
addEventListener('keydown',e=>{ if(e.code==='Space'){ aThrust=true; e.preventDefault(); } });
addEventListener('keyup',e=>{ if(e.code==='Space') aThrust=false; });
acv.addEventListener('pointerdown',()=>{ aThrust=true; });
addEventListener('pointerup',()=>{ aThrust=false; });
</script>`,
  prisma: `
<p style="text-align:center">Toca las casillas para cambiar su color y copiar el patrón. Toques: <b id="clicks">0</b></p>
<div id="target" style="display:grid;grid-template-columns:repeat(4,44px);gap:4px;justify-content:center;margin:8px"></div>
<div id="grid" style="display:grid;grid-template-columns:repeat(4,44px);gap:4px;justify-content:center;margin:8px"></div>
<p style="text-align:center" class="small">⬆️ Patrón objetivo &nbsp;·&nbsp; ⬇️ Tu tablero</p>
<button id="startBtn" onclick="startPrisma()">🧩 ¡Empezar!</button>
<script>
const PCOLORS=['#e33','#0c6','#36f'];
let pTarget=[], pGrid=[], pClicks=0, pDone=false;
function renderPrisma(){
  const t=document.getElementById('target'); t.innerHTML='';
  pTarget.forEach(c=>{ const d=document.createElement('div'); d.style.cssText='width:44px;height:44px;background:'+PCOLORS[c]+';border-radius:6px'; t.appendChild(d); });
  const g=document.getElementById('grid'); g.innerHTML='';
  pGrid.forEach((c,i)=>{ const d=document.createElement('div'); d.style.cssText='width:44px;height:44px;background:'+PCOLORS[c]+';border-radius:6px;cursor:pointer'; d.onclick=()=>{ if(pDone) return; pGrid[i]=(pGrid[i]+1)%3; pClicks++; document.getElementById('clicks').textContent=pClicks; renderPrisma(); if(pGrid.every((v,j)=>v===pTarget[j])){ pDone=true; document.getElementById('againBtn').style.display='inline-block'; finish(Math.max(5,125-pClicks*3)); } }; g.appendChild(d); });
}
function startPrisma(){
  pTarget=Array.from({length:16},()=>Math.floor(Math.random()*3));
  pGrid=Array.from({length:16},()=>Math.floor(Math.random()*3));
  pClicks=0; pDone=false;
  document.getElementById('clicks').textContent='0';
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  renderPrisma();
}
</script>`,
  ritmo: `
<canvas id="cv" width="360" height="360"></canvas>
<p style="text-align:center">Puntuación: <b id="score">0</b> &nbsp;·&nbsp; Notas: <span id="notes">0</span>/20</p>
<p style="text-align:center">Toca la pantalla o pulsa ESPACIO cuando el círculo toque el aro.</p>
<button id="startBtn" onclick="startRitmo()">🥁 ¡Empezar!</button>
<script>
let rRunning=false, rNotes=[], rScore=0, rHit=0, rSpawned=0, rRaf=null, rLast=0, rStart=0;
const rcv=document.getElementById('cv'), rctx=rcv.getContext('2d');
function startRitmo(){
  rRunning=true; rNotes=[]; rScore=0; rHit=0; rSpawned=0; rStart=performance.now();
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  document.getElementById('score').textContent='0';
  rLast=performance.now();
  const loop=(t)=>{
    if(!rRunning) return;
    const dt=Math.min(50,t-rLast); rLast=t;
    const elapsed=t-rStart;
    if(rSpawned<20 && elapsed>rSpawned*900){ rSpawned++; rNotes.push({r:150,angle:Math.random()*Math.PI*2,dead:false}); }
    for(const n of rNotes){ n.r-=0.09*(dt/16)*8; if(n.r<30 && !n.dead){ n.dead=true; } }
    rNotes=rNotes.filter(n=>n.r>20);
    rctx.fillStyle='#05050f'; rctx.fillRect(0,0,360,360);
    rctx.strokeStyle='#0ff'; rctx.lineWidth=4; rctx.beginPath(); rctx.arc(180,180,60,0,7); rctx.stroke();
    rctx.fillStyle='#ffd700'; rctx.beginPath(); rctx.arc(180,180,10,0,7); rctx.fill();
    for(const n of rNotes){
      const x=180+Math.cos(n.angle)*n.r, y=180+Math.sin(n.angle)*n.r;
      rctx.fillStyle=Math.abs(n.r-60)<12?'#0f0':'#f0f';
      rctx.beginPath(); rctx.arc(x,y,14,0,7); rctx.fill();
    }
    if(rSpawned>=20 && rNotes.length===0){ rRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish(rScore); return; }
    rRaf=requestAnimationFrame(loop);
  };
  rRaf=requestAnimationFrame(loop);
}
function hitRitmo(){
  if(!rRunning) return;
  let best=null, bestD=1e9;
  for(const n of rNotes){ const d=Math.abs(n.r-60); if(d<bestD){ bestD=d; best=n; } }
  if(!best || bestD>26) return;
  best.dead=true; rNotes.splice(rNotes.indexOf(best),1);
  rHit++;
  rScore+=bestD<10?15:8;
  document.getElementById('score').textContent=rScore;
  document.getElementById('notes').textContent=rHit;
}
addEventListener('keydown',e=>{ if(e.code==='Space'){ hitRitmo(); e.preventDefault(); } });
rcv.addEventListener('pointerdown',hitRitmo);
</script>`,
  rebote: `
<canvas id="cv" width="360" height="480"></canvas>
<p style="text-align:center">💎 Cristales: <b id="crystals">0</b>/50 &nbsp;·&nbsp; ❤️ Vidas: <span id="lives">3</span></p>
<p style="text-align:center">Mueve la paleta con ← → o el dedo.</p>
<button id="startBtn" onclick="startRebote()">🧱 ¡A romper!</button>
<script>
let bRunning=false, bPx=180, bBx=180, bBy=400, bVx=2.4, bVy=-3.2, bLives=3, bBricks=[], bKeys={}, bRaf=null, bLast=0;
const bcv=document.getElementById('cv'), bctx=bcv.getContext('2d');
function newBricks(){
  bBricks=[];
  for(let r=0;r<5;r++) for(let c=0;c<10;c++) bBricks.push({x:12+c*34,y:40+r*24,alive:true});
}
function startRebote(){
  bRunning=true; bPx=180; bBx=180; bBy=400; bVx=2.4; bVy=-3.2; bLives=3; newBricks();
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  bLast=performance.now();
  const loop=(t)=>{
    if(!bRunning) return;
    const dt=Math.min(50,t-bLast); bLast=t;
    const step=dt/16;
    if(bKeys['ArrowLeft']||bKeys['a']) bPx-=5*step;
    if(bKeys['ArrowRight']||bKeys['d']) bPx+=5*step;
    bPx=Math.max(40,Math.min(320,bPx));
    bBx+=bVx*step; bBy+=bVy*step;
    if(bBx<8||bBx>352) bVx*=-1;
    if(bBy<8) bVy*=-1;
    if(bBy>440 && bBy<452 && Math.abs(bBx-bPx)<42){ bVy=-Math.abs(bVy); bVx+=(bBx-bPx)*0.03; }
    for(const br of bBricks){
      if(!br.alive) continue;
      if(bBx>br.x&&bBx<br.x+30&&bBy>br.y&&bBy<br.y+20){ br.alive=false; bVy*=-1; break; }
    }
    const left=bBricks.filter(b=>b.alive).length;
    document.getElementById('crystals').textContent=50-left;
    document.getElementById('lives').textContent=bLives;
    bctx.fillStyle='#05050f'; bctx.fillRect(0,0,360,480);
    for(const br of bBricks){ if(!br.alive) continue; bctx.fillStyle='#0ff'; bctx.fillRect(br.x,br.y,30,20); }
    bctx.fillStyle='#ffd700'; bctx.fillRect(bPx-42,452,84,12);
    bctx.fillStyle='#fff'; bctx.beginPath(); bctx.arc(bBx,bBy,7,0,7); bctx.fill();
    if(bBy>480){
      bLives--;
      if(bLives<=0){ bRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish((50-left)*2); return; }
      bBx=bPx; bBy=400; bVx=2.4; bVy=-3.2;
    }
    if(left===0){ bRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish(100); return; }
    bRaf=requestAnimationFrame(loop);
  };
  bRaf=requestAnimationFrame(loop);
}
addEventListener('keydown',e=>{ bKeys[e.key]=true; if(['ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault(); });
addEventListener('keyup',e=>{ bKeys[e.key]=false; });
bcv.addEventListener('pointermove',e=>{ const r=bcv.getBoundingClientRect(); bPx=((e.clientX-r.left)/r.width)*360; });
</script>`,
  memoria: `
<p style="text-align:center">🃏 Pares: <b id="pairs">0</b>/6 &nbsp;·&nbsp; 👆 Intentos: <span id="tries">0</span></p>
<div id="memgrid" style="display:grid;grid-template-columns:repeat(4,64px);gap:8px;justify-content:center;margin:8px"></div>
<button id="startBtn" onclick="startMemoria()">🃏 ¡A jugar!</button>
<script>
const MEMOJI=['🌮','🔥','💰','🎮','⚽','👑'];
let mDeck=[], mOpen=[], mPairs=0, mTries=0, mLock=false, mDone=false;
function renderMemoria(){
  const g=document.getElementById('memgrid'); g.innerHTML='';
  mDeck.forEach((c,i)=>{
    const d=document.createElement('div');
    const shown=c.matched||mOpen.includes(i);
    d.textContent=shown?c.e:'❓';
    d.style.cssText='width:64px;height:64px;display:flex;align-items:center;justify-content:center;font-size:32px;background:'+(shown?'#2a1f45':'#b4ff39')+';border-radius:10px;cursor:pointer';
    d.onclick=()=>{ if(mLock||mDone||c.matched||mOpen.includes(i)) return;
      mOpen.push(i); renderMemoria();
      if(mOpen.length===2){ mTries++; document.getElementById('tries').textContent=mTries;
        const a=mOpen[0], b=mOpen[1];
        if(mDeck[a].e===mDeck[b].e){ mDeck[a].matched=mDeck[b].matched=true; mPairs++; document.getElementById('pairs').textContent=mPairs; mOpen=[];
          if(mPairs===6){ mDone=true; document.getElementById('againBtn').style.display='inline-block'; finish(60); }
          else renderMemoria();
        } else { mLock=true; setTimeout(()=>{ mOpen=[]; mLock=false; renderMemoria(); },750); }
      }
    };
    g.appendChild(d);
  });
}
function startMemoria(){
  mDeck=[...MEMOJI,...MEMOJI].map(e=>({e:e,matched:false})).sort(()=>Math.random()-0.5);
  mOpen=[]; mPairs=0; mTries=0; mLock=false; mDone=false;
  document.getElementById('pairs').textContent='0';
  document.getElementById('tries').textContent='0';
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  renderMemoria();
}
</script>`,
  culebrita: `
<canvas id="cv" width="360" height="360"></canvas>
<p style="text-align:center">🌮 Tacos: <b id="tacos">0</b> &nbsp;·&nbsp; Puntuación: <b id="score">0</b></p>
<p style="text-align:center"><button onclick="setDir(0,-1)">▲</button><br><button onclick="setDir(-1,0)">◀</button> <button onclick="setDir(0,1)">▼</button> <button onclick="setDir(1,0)">▶</button></p>
<button id="startBtn" onclick="startSnake()">🐍 ¡A comer tacos!</button>
<script>
const CELL=20, COLS=18, ROWS=18;
let sRunning=false, sSnake=[], sDir={x:1,y:0}, sNext={x:1,y:0}, sFood=null, sScore=0, sTimer=null;
const scv=document.getElementById('cv'), sctx=scv.getContext('2d');
function setDir(x,y){ if(sRunning){ if(x===-sDir.x&&y===-sDir.y) return; sNext={x:x,y:y}; } }
function placeFood(){ let p; do{ p={x:Math.floor(Math.random()*COLS),y:Math.floor(Math.random()*ROWS)}; }while(sSnake.some(s=>s.x===p.x&&s.y===p.y)); sFood=p; }
function drawSnake(){
  sctx.fillStyle='#07040d'; sctx.fillRect(0,0,360,360);
  sctx.font='16px sans-serif'; sctx.fillText('🌮', sFood.x*CELL+1, sFood.y*CELL+16);
  sSnake.forEach((s,i)=>{ sctx.fillStyle=i===0?'#b4ff39':'#5da700'; sctx.fillRect(s.x*CELL+1,s.y*CELL+1,CELL-2,CELL-2); });
}
function stepSnake(){
  if(!sRunning) return;
  sDir=sNext;
  const head={x:sSnake[0].x+sDir.x, y:sSnake[0].y+sDir.y};
  if(head.x<0||head.y<0||head.x>=COLS||head.y>=ROWS||sSnake.some(s=>s.x===head.x&&s.y===head.y)){ endSnake(); return; }
  sSnake.unshift(head);
  if(head.x===sFood.x&&head.y===sFood.y){ sScore+=10; document.getElementById('tacos').textContent=sScore/10; document.getElementById('score').textContent=sScore; if(sScore>=300){ endSnake(); return; } placeFood(); }
  else sSnake.pop();
  drawSnake();
}
function startSnake(){
  sSnake=[{x:9,y:9},{x:8,y:9},{x:7,y:9}]; sDir={x:1,y:0}; sNext={x:1,y:0}; sScore=0; sRunning=true;
  document.getElementById('tacos').textContent='0'; document.getElementById('score').textContent='0';
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  placeFood(); drawSnake();
  clearInterval(sTimer); sTimer=setInterval(stepSnake, 140);
}
function endSnake(){ sRunning=false; clearInterval(sTimer); document.getElementById('againBtn').style.display='inline-block'; finish(sScore); }
addEventListener('keydown',e=>{ if(e.key==='ArrowUp') setDir(0,-1); if(e.key==='ArrowDown') setDir(0,1); if(e.key==='ArrowLeft') setDir(-1,0); if(e.key==='ArrowRight') setDir(1,0); if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault(); });
let sTouch=null;
scv.addEventListener('touchstart',e=>{ sTouch={x:e.touches[0].clientX,y:e.touches[0].clientY}; },{passive:true});
scv.addEventListener('touchend',e=>{ if(!sTouch) return; const dx=e.changedTouches[0].clientX-sTouch.x, dy=e.changedTouches[0].clientY-sTouch.y; if(Math.abs(dx)>Math.abs(dy)) setDir(dx>0?1:-1,0); else setDir(0,dy>0?1:-1); sTouch=null; },{passive:true});
</script>`,
  quiz: `
<div id="quizBox" style="text-align:left"></div>
<p style="text-align:center">✅ Aciertos: <b id="hits">0</b>/10 &nbsp;·&nbsp; ❓ Pregunta: <span id="qnum">0</span>/10</p>
<button id="startBtn" onclick="startQuiz()">🧠 ¡Empezar el quiz!</button>
<script>
const QUIZ=[
 {q:'¿Cuántos pisos tiene La Torre?', o:['50','100','10'], a:1},
 {q:'¿Con qué comando se cobra el código de una partida del arcade?', o:['/premio','/pagar','/cobrar'], a:0},
 {q:'¿A qué nivel tiene que llegar una carta para despertar?', o:['Nivel 30','Nivel 40','Nivel 50'], a:2},
 {q:'¿En qué juego esquivas el tráfico por 30 segundos?', o:['Turbina GT','Gravimuela','Rebote Zero'], a:0},
 {q:'¿Con qué moneda se compra en la tienda?', o:['Pesos','Créditos','Diamantes'], a:1},
 {q:'¿Cada cuántos boletos se sortea el bote?', o:['5','10','20'], a:1},
 {q:'¿Desde qué piso de La Torre ganas maná?', o:['Piso 1','Piso 2','Piso 10'], a:1},
 {q:'¿Con qué comando desafías a alguien en la Arena?', o:['/arena @persona','/pelea','/reto'], a:0},
 {q:'¿Qué hace repetir un piso en La Torre?', o:['Farmea brasas','Borra tu progreso','Te da un jefe'], a:0},
 {q:'¿Cómo se llama el arcade de Ciudad Neón?', o:['Bazar Neón','Mercado Chaka','Feria del Chaka'], a:0},
];
let qIdx=0, qHits=0, qDone=false;
function showQuiz(){
  const box=document.getElementById('quizBox');
  if(qIdx>=QUIZ.length){ qDone=true; document.getElementById('againBtn').style.display='inline-block'; finish(qHits*10); return; }
  const item=QUIZ[qIdx];
  document.getElementById('qnum').textContent=qIdx+1;
  box.innerHTML='<p><b>'+(qIdx+1)+'. '+item.q+'</b></p>'+item.o.map((o,i)=>'<button style="display:block;width:100%;text-align:left;margin:6px 0" onclick="answerQuiz('+i+')">'+o+'</button>').join('');
}
function answerQuiz(i){
  if(qDone) return;
  if(i===QUIZ[qIdx].a){ qHits++; document.getElementById('hits').textContent=qHits; }
  qIdx++; showQuiz();
}
function startQuiz(){
  qIdx=0; qHits=0; qDone=false;
  document.getElementById('hits').textContent='0';
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  showQuiz();
}
</script>`,
  atrapa: `
<canvas id="cv" width="360" height="480"></canvas>
<p style="text-align:center">🌮 Tacos: <b id="tacos">0</b> &nbsp;·&nbsp; ⏱️ <span id="time">45</span>s &nbsp;·&nbsp; ❤️ <span id="lives">3</span></p>
<button id="startBtn" onclick="startAtrapa()">🧺 ¡A atrapar!</button>
<script>
let tRunning=false, tX=180, tItems=[], tScore=0, tLives=3, tTime=45, tRaf=null, tLast=0, tSpawn=0, tKeys={};
const tcv=document.getElementById('cv'), tctx=tcv.getContext('2d');
function startAtrapa(){
  tRunning=true; tX=180; tItems=[]; tScore=0; tLives=3; tTime=45; tSpawn=0;
  document.getElementById('startBtn').style.display='none';
  document.getElementById('againBtn').style.display='none';
  document.getElementById('result').textContent='';
  tLast=performance.now();
  const loop=(t)=>{
    if(!tRunning) return;
    const dt=Math.min(50,t-tLast); tLast=t;
    tTime-=dt/1000;
    if(tKeys['ArrowLeft']||tKeys['a']) tX-=5.5*(dt/16);
    if(tKeys['ArrowRight']||tKeys['d']) tX+=5.5*(dt/16);
    tX=Math.max(40,Math.min(320,tX));
    if(t-tSpawn>620){ tSpawn=t; tItems.push({x:20+Math.random()*320,y:-20,kind:Math.random()<0.18?'💣':'🌮',vy:2.4+Math.random()*1.4}); }
    for(const it of tItems) it.y+=it.vy*(dt/16);
    for(const it of tItems){
      if(it.y>430&&it.y<470&&Math.abs(it.x-tX)<44){
        if(it.kind==='🌮'){ tScore+=10; }
        else { tLives--; if(tLives<=0){ endAtrapa(); return; } }
        tItems.splice(tItems.indexOf(it),1);
      }
    }
    tItems=tItems.filter(it=>it.y<500);
    document.getElementById('tacos').textContent=tScore/10;
    document.getElementById('time').textContent=Math.max(0,Math.ceil(tTime));
    document.getElementById('lives').textContent=tLives;
    tctx.fillStyle='#07040d'; tctx.fillRect(0,0,360,480);
    tctx.font='22px sans-serif';
    for(const it of tItems) tctx.fillText(it.kind,it.x-11,it.y);
    tctx.font='34px sans-serif'; tctx.fillText('🧺',tX-17,462);
    if(tTime<=0){ endAtrapa(); return; }
    tRaf=requestAnimationFrame(loop);
  };
  tRaf=requestAnimationFrame(loop);
}
function endAtrapa(){ tRunning=false; document.getElementById('againBtn').style.display='inline-block'; finish(tScore); }
addEventListener('keydown',e=>{ tKeys[e.key]=true; if(['ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault(); });
addEventListener('keyup',e=>{ tKeys[e.key]=false; });
tcv.addEventListener('pointermove',e=>{ const r=tcv.getBoundingClientRect(); tX=((e.clientX-r.left)/r.width)*360; });
</script>`,
};

/* ============================== CIUDAD NEÓN ============================== */

export function ciudadHtml(db: Database.Database, groupId: string, groupName: string | null): string {
  const eco = groupEconomy(db, groupId);
  const bote = getActiveBote(db, groupId);
  const contract = getActiveContract(db, groupId);
  const contribs = contract ? listContribs(db, contract.id) : [];
  const recent = listRecentContracts(db, groupId, 5);
  const loc = (emoji: string, name: string, desc: string, href: string): string =>
    `<a class="loc" href="${href}"><b>${emoji} ${name}</b><br><span class="small">${desc}</span></a>`;
  const contractBlock = contract
    ? `<div class="card"><b>📜 Contrato activo: ${esc(contract.title)}</b><br>
      Meta: ${contract.progress.toLocaleString('es')} / ${contract.target.toLocaleString('es')} créditos aportados<br>
      Recompensa: ${contract.reward.toLocaleString('es')} créditos (se reparte entre quienes aportan)<br>
      Participantes: ${contribs.filter((c) => c.amount > 0).length} · Vence: ${new Date(contract.expires_at).toLocaleString('es')}<br>
      <span class="small">Aporta en el grupo con /contrato aportar &lt;cantidad&gt; · entra con /contrato unirse</span></div>`
    : `<div class="card">📜 <b>Sin contrato activo.</b> Crea uno en el grupo con <b>/contrato crear &lt;meta&gt; &lt;recompensa&gt; &lt;título&gt;</b> — la recompensa se reparte entre quienes aporten.</div>`;
  const recentRows = recent
    .map((c) => `<li>${esc(c.title)} — ${c.status === 'activo' ? 'en curso' : c.status === 'completado' ? '✅ completado' : '⌛ vencido'} (${c.progress}/${c.target})</li>`)
    .join('\n');
  return shell('Ciudad Neón', `
<h1>🌆 Ciudad Neón</h1>
<p>Grupo: <b>${esc(groupName ?? groupId)}</b> — la ciudad del grupo. Toca un lugar para entrar.</p>
<div class="card">
<b>💰 Economía del grupo</b><br>
Créditos en circulación: <b>${eco.totalCredits.toLocaleString('es')}</b> entre ${eco.members} miembros<br>
🏦 Tesoro de la ciudad: <b>${eco.treasury.toLocaleString('es')}</b> créditos<br>
🎰 Bote actual: <b>${eco.botePot.toLocaleString('es')}</b> créditos ${bote ? `(código ${esc(bote.code)})` : '(sin bote)'}
</div>
<div class="grid">
${loc('🏦', 'Banco', 'Guarda tus créditos con /depositar y sácalos con /retirar. La caja fuerte te protege de /robar.', '#')}
${loc('🛒', 'Mercado', 'Compra pociones, escudos y más con /tienda y /comprar. Vende tu pez con /usar pez.', '#')}
${loc('🎰', 'Casino', `Bote: ${eco.botePot} créditos. Entra con /entrarbote ${bote ? esc(bote.code) : 'CÓDIGO'} · Blackjack con /blackjack · Ruleta con /ruleta.`, '#')}
${loc('🗼', 'La Torre', 'Sube 100 pisos, vence jefes y gana esencia y maná.', `/torre?group=${encodeURIComponent(groupId)}`)}
${loc('🎮', 'Bazar Neón', 'Arcade: Turbina GT, Gravimuela, Prisma Lab, Órbita Beat, Rebote Zero, Memoria Chaka, Culebrita, Quiz Chaka y Atrapa Tacos. Cada partida da un código de premio.', `/arcade?group=${encodeURIComponent(groupId)}`)}
${loc('⚔️', 'Arena', 'Lucha con tus cartas anime y sube en el ranking de poder.', `/arena?group=${encodeURIComponent(groupId)}`)}
</div>
${contractBlock}
<div class="card"><b>📜 Contratos recientes</b><ul>${recentRows || '<li>Sin contratos aún.</li>'}</ul></div>
<p class="small">Los lugares con # se juegan en el chat con sus comandos; La Torre y el Arcade se juegan en esta web.</p>`);
}
