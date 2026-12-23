/** Panel web de EL JEFE: HTML oscuro, moderno y responsive. */

export function dashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>EL JEFE — Panel de control</title>
<style>
  :root { --bg:#0f1419; --card:#1a222c; --border:#2a3644; --text:#e6edf3; --muted:#8b98a5; --green:#25d366; --red:#f4212e; --accent:#1d9bf0; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif; padding:16px; }
  h1 { font-size:22px; margin-bottom:4px; }
  .sub { color:var(--muted); font-size:13px; margin-bottom:16px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:16px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:14px; }
  .card .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.5px; }
  .card .value { font-size:24px; font-weight:700; margin-top:4px; }
  .ok { color:var(--green); } .bad { color:var(--red); }
  h2 { font-size:16px; margin:18px 0 8px; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--border); }
  th { color:var(--muted); font-size:12px; text-transform:uppercase; }
  button { background:var(--accent); color:#fff; border:none; border-radius:8px; padding:6px 12px; font-size:13px; cursor:pointer; }
  button.off { background:#536471; }
  .qr { text-align:center; margin:12px 0; }
  .qr img { max-width:280px; border-radius:12px; border:1px solid var(--border); }
  .err { color:var(--red); font-size:13px; }
  .muted { color:var(--muted); font-size:13px; }
  code { background:#0a0e13; padding:2px 6px; border-radius:6px; font-size:12px; }
</style>
</head>
<body>
  <h1>🇲🇽 EL JEFE — Panel de control</h1>
  <p class="sub">Bot de WhatsApp para grupos · Baileys (no oficial) · <span id="updated"></span></p>

  <div class="grid">
    <div class="card"><div class="label">WhatsApp</div><div class="value" id="wa-status">…</div></div>
    <div class="card"><div class="label">Tiempo activo</div><div class="value" id="uptime">…</div></div>
    <div class="card"><div class="label">Grupos activos</div><div class="value" id="groups">…</div></div>
    <div class="card"><div class="label">Mensajes</div><div class="value" id="messages">…</div></div>
    <div class="card"><div class="label">Comandos</div><div class="value" id="commands">…</div></div>
    <div class="card"><div class="label">Llamadas IA</div><div class="value" id="ai">…</div></div>
    <div class="card"><div class="label">Stickers</div><div class="value" id="stickers">…</div></div>
    <div class="card"><div class="label">IA</div><div class="value" id="ai-status">…</div></div>
  </div>

  <div id="qr-box" class="card" style="display:none">
    <h2>📱 Escanea el QR con el número secundario</h2>
    <div class="qr"><img src="/qr" alt="QR de WhatsApp"></div>
    <p class="muted">WhatsApp → Dispositivos vinculados → Vincular un dispositivo.</p>
  </div>

  <h2>Grupos</h2>
  <div class="card"><table>
    <thead><tr><th>Grupo</th><th>ID</th><th>Estado</th><th>Acción</th></tr></thead>
    <tbody id="groups-body"><tr><td colspan="4" class="muted">Cargando…</td></tr></tbody>
  </table></div>

  <h2>Comandos más usados</h2>
  <div class="card"><table>
    <thead><tr><th>Comando</th><th>Usos</th></tr></thead>
    <tbody id="cmd-body"><tr><td colspan="2" class="muted">Sin datos todavía.</td></tr></tbody>
  </table></div>

  <h2>Errores recientes</h2>
  <div class="card" id="errors"><p class="muted">Sin errores. Qué chido.</p></div>

  <script>
    async function load() {
      try {
        const r = await fetch('/api/status');
        const d = await r.json();
        document.getElementById('wa-status').innerHTML = d.connected ? '<span class="ok">● En línea</span>' : '<span class="bad">● Desconectado</span>';
        document.getElementById('wa-status').className = 'value';
        document.getElementById('uptime').textContent = d.uptime;
        document.getElementById('groups').textContent = d.groups.filter(g => g.enabled).length + ' / ' + d.groups.length;
        document.getElementById('messages').textContent = d.messagesProcessed;
        document.getElementById('commands').textContent = d.commandsExecuted;
        document.getElementById('ai').textContent = d.aiCalls;
        document.getElementById('stickers').textContent = d.stickersCreated;
        document.getElementById('ai-status').textContent = d.aiAvailable ? 'Gemini ✅' : 'Sin clave';
        document.getElementById('updated').textContent = 'Actualizado: ' + new Date().toLocaleTimeString('es-MX');
        document.getElementById('qr-box').style.display = d.qrAvailable ? 'block' : 'none';

        const gb = document.getElementById('groups-body');
        if (d.groups.length === 0) {
          gb.innerHTML = '<tr><td colspan="4" class="muted">Sin grupos todavía. Agrega el bot a un grupo y usa /activar.</td></tr>';
        } else {
          gb.innerHTML = d.groups.map(g => '<tr><td>' + escapeHtml(g.name || '(sin nombre)') + '</td><td><code>' + escapeHtml(g.id) + '</code></td><td>' + (g.enabled ? '<span class="ok">Activo</span>' : '<span class="bad">Inactivo</span>') + '</td><td><button class="' + (g.enabled ? 'off' : '') + '" onclick="toggleGroup(\\'' + g.id + '\\', ' + (!g.enabled) + ')">' + (g.enabled ? 'Desactivar' : 'Activar') + '</button></td></tr>').join('');
        }

        const cb = document.getElementById('cmd-body');
        if (d.topCommands.length === 0) {
          cb.innerHTML = '<tr><td colspan="2" class="muted">Sin datos todavía.</td></tr>';
        } else {
          cb.innerHTML = d.topCommands.map(c => '<tr><td>/' + escapeHtml(c.command) + '</td><td>' + c.c + '</td></tr>').join('');
        }

        const eb = document.getElementById('errors');
        if (d.recentErrors.length === 0) {
          eb.innerHTML = '<p class="muted">Sin errores. Qué chido.</p>';
        } else {
          eb.innerHTML = d.recentErrors.map(e => '<p class="err">' + escapeHtml(e.time) + ' — ' + escapeHtml(e.message) + '</p>').join('');
        }
      } catch (e) {
        document.getElementById('updated').textContent = 'Error al cargar el estado.';
      }
    }
    function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    async function toggleGroup(id, enabled) {
      await fetch('/api/groups/' + encodeURIComponent(id) + '/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled })
      });
      load();
    }
    load();
    setInterval(load, 5000);
  </script>
</body>
</html>`;
}
