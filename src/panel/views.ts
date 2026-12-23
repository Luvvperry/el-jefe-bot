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
  .nav { margin-bottom:16px; font-size:14px; }
  .nav a { color:var(--accent); text-decoration:none; margin-right:4px; }
  .nav a:hover { text-decoration:underline; }
  select, input[type="text"] { background:var(--card); color:var(--text); border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:14px; }
  code { background:#0a0e13; padding:2px 6px; border-radius:6px; font-size:12px; }
</style>
</head>
<body>
  <h1>🇲🇽 EL JEFE — Panel de control</h1>
  <p class="sub">Bot de WhatsApp para grupos · Baileys (no oficial) · <span id="updated"></span></p>

  <p class="nav">
    <a href="/">🏠 Panel</a> · <a href="/comandos">⚙️ Comandos por grupo</a> · <a href="/estadisticas">📊 Estadísticas</a> ·
    <a id="link-arena" href="/arena">⚔️ Arena</a> · <a id="link-torre" href="/torre">🗼 Torre</a> · <a id="link-arcade" href="/arcade">🎮 Arcade</a> · <a id="link-ciudad" href="/ciudad">🌆 Ciudad</a>
  </p>

  <div class="grid">
    <div class="card"><div class="label">WhatsApp</div><div class="value" id="wa-status">…</div></div>
    <div class="card"><div class="label">Número conectado</div><div class="value" id="bot-number" style="font-size:16px">…</div></div>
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
    <thead><tr><th>Grupo</th><th>ID</th><th>Miembros*</th><th>Estado</th><th>Acción</th></tr></thead>
    <tbody id="groups-body"><tr><td colspan="5" class="muted">Cargando…</td></tr></tbody>
  </table><p class="muted">* Miembros registrados (los que ya usaron el bot en el grupo), no el total del grupo de WhatsApp.</p></div>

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
        document.getElementById('bot-number').textContent = d.botJid ? d.botJid.split('@')[0] : '—';
        document.getElementById('uptime').textContent = d.uptime;
        document.getElementById('groups').textContent = d.groups.filter(g => g.enabled).length + ' / ' + d.groups.length;
        document.getElementById('messages').textContent = d.persistent ? d.persistent.messagesProcessed : d.messagesProcessed;
        document.getElementById('commands').textContent = d.persistent ? d.persistent.commandsExecuted : d.commandsExecuted;
        document.getElementById('ai').textContent = d.aiCalls;
        document.getElementById('stickers').textContent = d.persistent ? d.persistent.stickersCreated : d.stickersCreated;
        document.getElementById('ai-status').textContent = d.aiAvailable ? 'Gemini ✅' : 'Sin clave';
        document.getElementById('updated').textContent = 'Actualizado: ' + new Date().toLocaleTimeString('es-MX');
        document.getElementById('qr-box').style.display = d.qrAvailable ? 'block' : 'none';

        // Las páginas de juegos necesitan el grupo: usar el primer grupo activo.
        const firstGroup = (d.groups.find(g => g.enabled) || d.groups[0]);
        if (firstGroup) {
          document.getElementById('link-arena').href = '/arena?group=' + encodeURIComponent(firstGroup.id);
          document.getElementById('link-torre').href = '/torre?group=' + encodeURIComponent(firstGroup.id) + '&user=';
          document.getElementById('link-arcade').href = '/arcade?group=' + encodeURIComponent(firstGroup.id) + '&user=';
          document.getElementById('link-ciudad').href = '/ciudad?group=' + encodeURIComponent(firstGroup.id);
        }

        const gb = document.getElementById('groups-body');
        if (d.groups.length === 0) {
          gb.innerHTML = '<tr><td colspan="5" class="muted">Sin grupos todavía. Agrega el bot a un grupo y usa /activar.</td></tr>';
        } else {
          gb.innerHTML = d.groups.map(g => '<tr><td>' + escapeHtml(g.name || '(sin nombre)') + '</td><td><code>' + escapeHtml(g.id) + '</code></td><td>' + (g.members || 0) + '</td><td>' + (g.enabled ? '<span class="ok">Activo</span>' : '<span class="bad">Inactivo</span>') + '</td><td><button class="' + (g.enabled ? 'off' : '') + '" onclick="toggleGroup(\\'' + g.id + '\\', ' + (!g.enabled) + ')">' + (g.enabled ? 'Desactivar' : 'Activar') + '</button></td></tr>').join('');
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

/** Página de comandos por grupo: prender/apagar cada comando en cada grupo. */
export function commandsHtml(): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Comandos por grupo — EL JEFE</title>
<style>
  :root { --bg:#0f1419; --card:#1a222c; --border:#2a3644; --text:#e6edf3; --muted:#8b98a5; --green:#25d366; --red:#f4212e; --accent:#1d9bf0; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif; padding:16px; }
  h1 { font-size:22px; margin-bottom:4px; }
  .sub { color:var(--muted); font-size:13px; margin-bottom:16px; }
  .nav { margin-bottom:16px; font-size:14px; }
  .nav a { color:var(--accent); text-decoration:none; margin-right:4px; }
  .nav a:hover { text-decoration:underline; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:14px; margin-bottom:16px; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--border); }
  th { color:var(--muted); font-size:12px; text-transform:uppercase; }
  button { background:var(--accent); color:#fff; border:none; border-radius:8px; padding:6px 12px; font-size:13px; cursor:pointer; }
  button.off { background:#536471; }
  .muted { color:var(--muted); font-size:13px; }
  .ok { color:var(--green); } .bad { color:var(--red); }
  select, input[type="text"] { background:var(--card); color:var(--text); border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:14px; }
  code { background:#0a0e13; padding:2px 6px; border-radius:6px; font-size:12px; }
</style>
</head>
<body>
  <h1>⚙️ Comandos por grupo</h1>
  <p class="sub">Prende o apaga cada comando en cada grupo. Cuando un comando está apagado en un grupo, el bot avisa que un admin lo desactivó. /activar y /desactivar nunca se pueden apagar.</p>
  <p class="nav"><a href="/">🏠 Panel</a> · <a href="/comandos">⚙️ Comandos por grupo</a> · <a href="/estadisticas">📊 Estadísticas</a></p>

  <div class="card">
    <label for="group-select">Grupo: </label>
    <select id="group-select"><option value="">Cargando grupos…</option></select>
    &nbsp; <input type="text" id="filter" placeholder="Buscar comando…" oninput="render()">
  </div>

  <div class="card"><table>
    <thead><tr><th>Comando</th><th>Categoría</th><th>Descripción</th><th>Estado</th><th>Acción</th></tr></thead>
    <tbody id="cmd-body"><tr><td colspan="5" class="muted">Cargando…</td></tr></tbody>
  </table></div>

  <script>
    let commands = [];
    let disabled = new Set();
    async function loadGroups() {
      const r = await fetch('/api/status');
      const d = await r.json();
      const sel = document.getElementById('group-select');
      if (d.groups.length === 0) {
        sel.innerHTML = '<option value="">Sin grupos todavía</option>';
        return;
      }
      sel.innerHTML = d.groups.map(g => '<option value="' + escapeHtml(g.id) + '">' + escapeHtml(g.name || g.id) + (g.enabled ? '' : ' (inactivo)') + '</option>').join('');
      sel.onchange = loadDisabled;
      await loadDisabled();
    }
    async function loadDisabled() {
      const gid = document.getElementById('group-select').value;
      if (!gid) return;
      const r = await fetch('/api/groups/' + encodeURIComponent(gid) + '/commands');
      const d = await r.json();
      disabled = new Set(d.disabled);
      render();
    }
    function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    function render() {
      const q = (document.getElementById('filter').value || '').toLowerCase();
      const body = document.getElementById('cmd-body');
      const list = commands.filter(c => !q || c.name.includes(q) || (c.description || '').toLowerCase().includes(q) || (c.category || '').includes(q));
      if (list.length === 0) {
        body.innerHTML = '<tr><td colspan="5" class="muted">Sin comandos para ese filtro.</td></tr>';
        return;
      }
      body.innerHTML = list.map(c => {
        const isOff = disabled.has(c.name);
        const prot = c.name === 'activar' || c.name === 'desactivar';
        return '<tr><td><code>/' + escapeHtml(c.name) + '</code></td><td>' + escapeHtml(c.category) + '</td><td>' + escapeHtml(c.description || '') + '</td><td>' + (isOff ? '<span class="bad">Apagado</span>' : '<span class="ok">Prendido</span>') + '</td><td>' + (prot ? '<span class="muted">Protegido</span>' : '<button class="' + (isOff ? '' : 'off') + '" onclick="toggleCmd(\\'' + c.name + '\\', ' + (!isOff) + ')">' + (isOff ? 'Prender' : 'Apagar') + '</button>') + '</td></tr>';
      }).join('');
    }
    async function toggleCmd(name, disable) {
      const gid = document.getElementById('group-select').value;
      const r = await fetch('/api/groups/' + encodeURIComponent(gid) + '/commands/' + encodeURIComponent(name) + '/toggle', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disabled: disable })
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        alert(d.error || 'No se pudo cambiar el comando, wey.');
        return;
      }
      await loadDisabled();
    }
    (async () => {
      const r = await fetch('/api/commands');
      commands = await r.json();
      await loadGroups();
      render();
    })();
  </script>
</body>
</html>`;
}

/** Página de estadísticas reales del bot. */
export function statsHtml(): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Estadísticas — EL JEFE</title>
<style>
  :root { --bg:#0f1419; --card:#1a222c; --border:#2a3644; --text:#e6edf3; --muted:#8b98a5; --green:#25d366; --red:#f4212e; --accent:#1d9bf0; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif; padding:16px; }
  h1 { font-size:22px; margin-bottom:4px; }
  .sub { color:var(--muted); font-size:13px; margin-bottom:16px; }
  .nav { margin-bottom:16px; font-size:14px; }
  .nav a { color:var(--accent); text-decoration:none; margin-right:4px; }
  .nav a:hover { text-decoration:underline; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:16px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:14px; }
  .card .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.5px; }
  .card .value { font-size:24px; font-weight:700; margin-top:4px; }
  h2 { font-size:16px; margin:18px 0 8px; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--border); }
  th { color:var(--muted); font-size:12px; text-transform:uppercase; }
  .muted { color:var(--muted); font-size:13px; }
  code { background:#0a0e13; padding:2px 6px; border-radius:6px; font-size:12px; }
</style>
</head>
<body>
  <h1>📊 Estadísticas de EL JEFE</h1>
  <p class="sub">Números reales de la base de datos (SQLite). Los totales son desde que se instaló el bot; lo de "esta sesión" se reinicia con cada arranque. <span id="updated"></span></p>
  <p class="nav"><a href="/">🏠 Panel</a> · <a href="/comandos">⚙️ Comandos por grupo</a> · <a href="/estadisticas">📊 Estadísticas</a></p>

  <div class="grid">
    <div class="card"><div class="label">Mensajes procesados (total)</div><div class="value" id="msg-total">…</div></div>
    <div class="card"><div class="label">Comandos ejecutados (total)</div><div class="value" id="cmd-total">…</div></div>
    <div class="card"><div class="label">Stickers creados (total)</div><div class="value" id="stk-total">…</div></div>
    <div class="card"><div class="label">Stickers con sonido (total)</div><div class="value" id="snd-total">…</div></div>
    <div class="card"><div class="label">Mensajes (esta sesión)</div><div class="value" id="msg-sesion">…</div></div>
    <div class="card"><div class="label">Comandos (esta sesión)</div><div class="value" id="cmd-sesion">…</div></div>
    <div class="card"><div class="label">Total de comandos</div><div class="value" id="cmd-count">…</div></div>
    <div class="card"><div class="label">Grupos</div><div class="value" id="groups">…</div></div>
  </div>

  <h2>Comandos más usados</h2>
  <div class="card"><table>
    <thead><tr><th>Comando</th><th>Usos</th></tr></thead>
    <tbody id="cmd-body"><tr><td colspan="2" class="muted">Sin datos todavía.</td></tr></tbody>
  </table></div>

  <h2>Top usuarios por XP</h2>
  <div class="card"><table>
    <thead><tr><th>#</th><th>Usuario</th><th>Nivel</th><th>XP</th></tr></thead>
    <tbody id="xp-body"><tr><td colspan="4" class="muted">Sin datos todavía.</td></tr></tbody>
  </table></div>

  <h2>Acciones recientes de admin</h2>
  <div class="card" id="admin-actions"><p class="muted">Sin acciones registradas.</p></div>

  <script>
    function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    async function load() {
      try {
        const r = await fetch('/api/status');
        const d = await r.json();
        document.getElementById('msg-total').textContent = d.persistent.messagesProcessed.toLocaleString('es-MX');
        document.getElementById('cmd-total').textContent = d.persistent.commandsExecuted.toLocaleString('es-MX');
        document.getElementById('stk-total').textContent = d.persistent.stickersCreated.toLocaleString('es-MX');
        document.getElementById('snd-total').textContent = d.persistent.soundStickers.toLocaleString('es-MX');
        document.getElementById('msg-sesion').textContent = d.messagesProcessed.toLocaleString('es-MX');
        document.getElementById('cmd-sesion').textContent = d.commandsExecuted.toLocaleString('es-MX');
        document.getElementById('cmd-count').textContent = d.totalCommands;
        document.getElementById('groups').textContent = d.groups.filter(g => g.enabled).length + ' / ' + d.groups.length;
        document.getElementById('updated').textContent = 'Actualizado: ' + new Date().toLocaleTimeString('es-MX');

        const cb = document.getElementById('cmd-body');
        cb.innerHTML = d.topCommands.length === 0
          ? '<tr><td colspan="2" class="muted">Sin datos todavía.</td></tr>'
          : d.topCommands.map(c => '<tr><td>/' + escapeHtml(c.command) + '</td><td>' + c.c.toLocaleString('es-MX') + '</td></tr>').join('');

        const xb = document.getElementById('xp-body');
        xb.innerHTML = (!d.topXpUsers || d.topXpUsers.length === 0)
          ? '<tr><td colspan="4" class="muted">Sin datos todavía.</td></tr>'
          : d.topXpUsers.map((u, i) => '<tr><td>' + (i + 1) + '</td><td>' + escapeHtml(u.name || u.jid.split('@')[0]) + '</td><td>' + u.level + '</td><td>' + u.xp.toLocaleString('es-MX') + '</td></tr>').join('');

        const ab = document.getElementById('admin-actions');
        ab.innerHTML = (!d.recentAdminActions || d.recentAdminActions.length === 0)
          ? '<p class="muted">Sin acciones registradas.</p>'
          : d.recentAdminActions.map(a => '<p>' + escapeHtml(a.created_at || '') + ' — ' + escapeHtml(a.action || '') + ' · ' + escapeHtml(a.group_id || '') + '</p>').join('');
      } catch (e) {
        document.getElementById('updated').textContent = 'Error al cargar las estadísticas.';
      }
    }
    load();
    setInterval(load, 10000);
  </script>
</body>
</html>`;
}
