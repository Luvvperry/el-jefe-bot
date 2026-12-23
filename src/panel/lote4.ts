/**
 * Páginas web del Lote 4 (públicas, como /arena): La Torre, Bazar Neón
 * (arcade) y Ciudad Neón. Los juegos son canvas 2D jugables con teclado o
 * toque. El FMA los tiene en 3D; EL JEFE los entrega en 2D y lo dice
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
body{font-family:sans-serif;background:#0b0b14;color:#eee;max-width:760px;margin:0 auto;padding:20px}
h1{color:#0ff}h2{color:#ffd700}a{color:#0ff}
.card{background:#171724;border:1px solid #333;border-radius:12px;padding:16px;margin:12px 0}
button{background:#0ff;color:#000;border:0;border-radius:8px;padding:12px 20px;font-size:16px;font-weight:bold;cursor:pointer;margin:4px}
button:disabled{opacity:.4}
canvas{background:#05050f;border:2px solid #0ff;border-radius:8px;display:block;margin:12px auto;touch-action:none}
.code{font-size:28px;letter-spacing:2px;color:#ffd700;font-weight:bold}
.small{color:#999;font-size:13px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.loc{background:#171724;border:1px solid #333;border-radius:12px;padding:14px;text-decoration:none;color:#eee;display:block}
.loc b{color:#ffd700}
`;

function shell(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — EL JEFE</title><style>${SHELL_STYLE}</style></head>
<body>${body}<p class="small">EL JEFE — juegos web del panel. Ábrelos desde el link que te manda el bot en el grupo.</p></body></html>`;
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
  return shell('La Torre — EL JEFE', `
<h1>🗼 La Torre</h1>
<p>Sube los 100 pisos, wey. Jefes en el 3 (Leviatán), 4 (Coloso), 5 (Cérvido) y 6 (Gavial), y un Guardián cada 10 pisos.</p>
<div class="card">
<b>Tu progreso</b><br>
Piso actual: <b>${p.piso}</b> / 100 &nbsp;·&nbsp; Mejor piso: ${p.best_piso}<br>
⚔️ Equipo nivel ${p.equipo} &nbsp;·&nbsp; 💠 Esencia: ${p.esencia} &nbsp;·&nbsp; 🔥 Brasas: ${p.brasas} &nbsp;·&nbsp; ✨ Maná: ${p.mana} (desde el piso 2)
</div>
${nextFloor > TORRE_MAX_PISO ? '<div class="card">👑 <b>¡Ya coronaste la torre, leyenda!</b> Eres de los pocos que llegaron al piso 100.</div>' : `
<div class="card">
<b>Próximo piso: ${nextFloor}${boss ? ` — 👹 JEFE: ${boss}` : ''}</b><br>
<span class="small">Esquiva las rocas que caen y llega arriba. Mueve con ← → o arrastrando el dedo. 3 vidas.</span><br>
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
  msg.textContent = won ? '🎉 ¡Piso superado! Cobrando recompensa…' : '💥 Te tumbaron las rocas… cobrando tu brasa de consolación…';
  try {
    const res = await fetch('/api/torre/result', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: GROUP, user: USER, mode, won }) });
    const data = await res.json();
    if (!res.ok) { msg.textContent = 'Nel: ' + (data.error || 'algo falló'); return; }
    if (data.win) {
      msg.innerHTML = '🎉 <b>¡Piso ' + data.floor + ' superado!</b>' + (data.boss ? ' 👹 Jefe vencido: <b>' + data.boss + '</b>' : '') +
        '<br>💰 +' + data.credits + ' créditos · 💠 +' + data.esencia + ' esencia' + (data.mana ? ' · ✨ +' + data.mana + ' maná' : '') +
        '<br>Ahora estás en el piso ' + data.piso + '. Cobra tus créditos con /perfil en el grupo.';
    } else if (data.repeat) {
      msg.innerHTML = '🔁 Repetición del piso ' + data.floor + ': +' + data.brasas + ' brasas' + (data.esencia ? ' · 💠 +' + data.esencia + ' esencia' : '') + ' · 💰 +' + data.credits + ' créditos.';
    } else {
      msg.innerHTML = '💥 Perdiste el piso ' + data.floor + '. +1 🔥 brasa de consolación. ¡Échale otra vez, wey!';
    }
  } catch (e) {
    msg.textContent = 'No se pudo cobrar la recompensa, wey. Inténtalo de nuevo.';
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
  return shell('Bazar Neón — EL JEFE', `
<h1>🎮 Bazar Neón</h1>
<p>El arcade de Ciudad Neón, wey. Juega, saca puntaje y al final te doy un código: lo cobras en el grupo con <b>/premio JEFE-XXXXXX</b>.</p>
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
  box.innerHTML = '⏳ Cobrando tu partida…';
  try {
    const res = await fetch('/api/arcade/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: ${JSON.stringify(gameId)}, group: GROUP, user: USER, score }) });
    const data = await res.json();
    if (!res.ok) { box.innerHTML = 'Nel: ' + (data.error || 'no se pudo generar tu código'); return; }
    box.innerHTML = '🎉 <b>¡Partida terminada!</b><br>Puntaje: <b>' + data.score + '</b> · Premio: <b>' + data.credits + ' créditos</b><br>Tu código:<br><span class="code">' + data.code + '</span><br>Cobra en el grupo con <b>/premio ' + data.code + '</b>';
  } catch (e) { box.innerHTML = 'No se pudo generar el código, wey. Inténtalo de nuevo.'; }
}
</script>`;
}

export function arcadeGameHtml(gameId: string): string {
  const game = arcadeGame(gameId);
  if (!game) return shell('Juego no encontrado', '<h1>Nel, wey</h1><p>Ese juego no existe. <a href="/arcade">Volver al Bazar Neón</a>.</p>');
  const body = ARCADE_GAME_BODIES[game.id];
  return shell(`${game.title} — EL JEFE`, `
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
<button id="startBtn" onclick="startCarrera()">🏁 ¡Arrancar!</button>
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
<p style="text-align:center">Puntaje: <b id="score">0</b> &nbsp;·&nbsp; Notas: <span id="notes">0</span>/20</p>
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
      Meta: ${contract.progress.toLocaleString('es-MX')} / ${contract.target.toLocaleString('es-MX')} créditos aportados<br>
      Recompensa: ${contract.reward.toLocaleString('es-MX')} créditos (se reparte entre los que aportan)<br>
      Participantes: ${contribs.filter((c) => c.amount > 0).length} · Vence: ${new Date(contract.expires_at).toLocaleString('es-MX')}<br>
      <span class="small">Aporta en el grupo con /contrato aportar &lt;cantidad&gt; · únete con /contrato unirse</span></div>`
    : `<div class="card">📜 <b>Sin contrato activo.</b> Crea uno en el grupo con <b>/contrato crear &lt;meta&gt; &lt;recompensa&gt; &lt;título&gt;</b> — la recompensa se reparte entre los que aporten.</div>`;
  const recentRows = recent
    .map((c) => `<li>${esc(c.title)} — ${c.status === 'activo' ? 'en curso' : c.status === 'completado' ? '✅ completado' : '⌛ vencido'} (${c.progress}/${c.target})</li>`)
    .join('\n');
  return shell('Ciudad Neón — EL JEFE', `
<h1>🌆 Ciudad Neón</h1>
<p>Grupo: <b>${esc(groupName ?? groupId)}</b> — la ciudad del grupo, wey. Toca un lugar para entrar.</p>
<div class="card">
<b>💰 Economía del grupo</b><br>
Créditos en circulación: <b>${eco.totalCredits.toLocaleString('es-MX')}</b> entre ${eco.members} miembros<br>
🏦 Tesoro de la ciudad: <b>${eco.treasury.toLocaleString('es-MX')}</b> créditos<br>
🎰 Bote actual: <b>${eco.botePot.toLocaleString('es-MX')}</b> créditos ${bote ? `(código ${esc(bote.code)})` : '(sin bote)'}
</div>
<div class="grid">
${loc('🏦', 'Banco', 'Guarda tus créditos con /depositar y sácalos con /retirar. La bóveda te protege de /robar.', '#')}
${loc('🛒', 'Mercado', 'Compra pociones, escudos y más con /tienda y /comprar. Vende tu pez con /usar pez.', '#')}
${loc('🎰', 'Casino', `Bote: ${eco.botePot} créditos. Entra con /entrarbote ${bote ? esc(bote.code) : 'CÓDIGO'} · Blackjack con /blackjack · Ruleta con /ruleta.`, '#')}
${loc('🗼', 'La Torre', 'Sube 100 pisos, vence jefes y gana esencia y maná.', `/torre?group=${encodeURIComponent(groupId)}`)}
${loc('🎮', 'Bazar Neón', 'Arcade: Turbina GT, Gravimuela, Prisma Lab, Órbita Beat y Rebote Zero. Cada partida da un código de premio.', `/arcade?group=${encodeURIComponent(groupId)}`)}
${loc('⚔️', 'Arena', 'Pelea con tus cartas anime y sube en el ranking de poder.', `/arena?group=${encodeURIComponent(groupId)}`)}
</div>
${contractBlock}
<div class="card"><b>📜 Contratos recientes</b><ul>${recentRows || '<li>Sin contratos todavía.</li>'}</ul></div>
<p class="small">Los lugares con # se juegan en el chat con sus comandos; la Torre y el Arcade se juegan en esta web.</p>`);
}
