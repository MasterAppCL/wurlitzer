// Panel del bar: aprobar, rechazar, reordenar y pasar a la siguiente canción
const $ = (id) => document.getElementById(id);
const PIN_KEY = `wz:pin:${slug}`;
let pin = sessionStorage.getItem(PIN_KEY);
let state = null;
const socket = io({ autoConnect: false });

function who(r) {
  return `${esc(r.name)}${r.table ? ` (mesa ${esc(r.table)})` : ''}`;
}

function render() {
  $('bar-name').textContent = state.bar.name;
  $('now').innerHTML = nowPlayingHtml(state.nowPlaying);
  tickProgress(state.nowPlaying);
  const sp = state.source === 'spotify';
  if (sp) {
    $('next').textContent = '⏭ Saltar canción en Spotify';
    $('next').disabled = !state.nowPlaying;
  } else {
    $('next').textContent = state.queue.length ? `▶ Siguiente: ${state.queue[0].song.title}` : state.nowPlaying ? '■ Terminar canción' : '▶ Siguiente canción';
    $('next').disabled = !state.queue.length && !state.nowPlaying;
  }
  renderSpotify();

  $('pending-count').textContent = state.pending.length ? `(${state.pending.length})` : '';
  $('pending').innerHTML = state.pending.length
    ? state.pending.map((r) => `<li class="row">
        ${thumb(r.song)}
        <div class="info"><div class="t">${esc(r.song.title)}</div><div class="a">${esc(r.song.artist)} · ${who(r)}</div></div>
        <div class="actions">
          <button class="ok" data-act="approve" data-id="${r.id}">Aprobar</button>
          <button class="bad" data-act="reject" data-id="${r.id}" aria-label="Rechazar">✕</button>
        </div></li>`).join('')
    : `<li class="empty">${state.settings.requireApproval ? 'No hay pedidos esperando.' : 'La aprobación está desactivada: los pedidos van directo a la cola.'}</li>`;

  $('queue-count').textContent = state.queue.length ? `(${state.queue.length})` : '';
  $('queue').innerHTML = state.queue.length
    ? state.queue.map((r, i) => `<li class="row">
        <div class="pos">${i + 1}</div>
        ${thumb(r.song)}
        <div class="info"><div class="t">${esc(r.song.title)}</div><div class="a">${esc(r.song.artist)} · ${who(r)} · ${fmtDuration(r.song.duration)}</div></div>
        ${r.sent ? '<span class="badge queued">En cola de Spotify</span>' : `<div class="actions">
          <button class="icon" data-act="up" data-id="${r.id}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
          <button class="icon" data-act="down" data-id="${r.id}" ${i === state.queue.length - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
          <button class="icon bad" data-act="reject" data-id="${r.id}" aria-label="Quitar">✕</button>
        </div>`}</li>`).join('')
    : '<li class="empty">La cola está vacía.</li>';

  const label = { played: 'Sonó', rejected: 'Rechazada' };
  $('history').innerHTML = state.history.length
    ? state.history.map((r) => `<li class="row">
        <div class="info"><div class="t">${esc(r.song.title)}</div><div class="a">${esc(r.song.artist)} · ${who(r)}</div></div>
        <span class="badge ${r.status}">${label[r.status] || r.status}</span></li>`).join('')
    : '<li class="empty">Todavía no hay historial.</li>';

  if (document.activeElement !== $('max-pending')) $('max-pending').value = state.settings.maxPendingPerClient;
  $('require-approval').checked = state.settings.requireApproval;
}

async function act(path, body) {
  try {
    return await api(`/api/bars/${slug}/admin${path}`, { method: 'POST', body: body || {}, pin });
  } catch (err) {
    if (err.status === 401) return logout();
    toast(err.message, 'error');
  }
}

function renderSpotify() {
  const s = state.spotify || {};
  let html;
  if (!s.configured) {
    html = '<p class="muted small" style="margin:0">Falta configurar las claves de Spotify en el servidor (SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET). Mientras tanto se usa el catálogo de prueba.</p>';
  } else if (!s.connected) {
    html = `<p class="muted small" style="margin-top:0">Conecta la cuenta Premium de Spotify del bar. Los clientes buscarán en Spotify y los pedidos aprobados se agregarán a la cola del reproductor.</p>
      <button class="primary" data-sp="login">Conectar Spotify</button>`;
  } else {
    html = `<div style="display:flex; justify-content:space-between; gap:12px; align-items:center; flex-wrap:wrap">
        <div><div class="t">✅ Conectado${s.account ? ` como <b>${esc(s.account.name)}</b>` : ''}</div>
        ${s.account && s.account.product !== 'premium' ? '<div class="small" style="color:var(--bad)">Esta cuenta no es Premium: Spotify no permitirá agregar canciones a la cola.</div>' : ''}
        <div class="muted small">Deja Spotify abierto y sonando en el equipo del bar.</div></div>
        <button class="small" data-sp="disconnect">Desconectar</button>
      </div>
      ${s.lastError ? `<p class="small" style="color:var(--bad); margin-bottom:0">⚠ ${esc(s.lastError)}</p>` : ''}`;
  }
  $('spotify').innerHTML = html;
}

$('spotify').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-sp]');
  if (!b) return;
  if (b.dataset.sp === 'login') {
    const res = await act('/spotify/login');
    if (res?.url) location.href = res.url;
  } else if (confirm('¿Desconectar Spotify? Se volverá al catálogo de prueba.')) {
    act('/spotify/disconnect');
  }
});

const params = new URLSearchParams(location.search);
if (params.get('spotify') === 'ok') toast('Spotify conectado. 🎶', 'success');
if (params.get('spotify') === 'error') toast(params.get('msg') || 'No se pudo conectar Spotify.', 'error');
if (params.get('spotify') === 'cancelado') toast('Conexión con Spotify cancelada.', 'error');
if (params.has('spotify')) history.replaceState(null, '', location.pathname);

document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const { act: a, id } = b.dataset;
  if (a === 'approve') act(`/requests/${id}/approve`);
  if (a === 'reject') act(`/requests/${id}/reject`);
  if (a === 'up') act(`/requests/${id}/move`, { dir: -1 });
  if (a === 'down') act(`/requests/${id}/move`, { dir: 1 });
});
$('next').addEventListener('click', () => act('/next'));
$('require-approval').addEventListener('change', (e) => act('/settings', { requireApproval: e.target.checked }));
$('max-pending').addEventListener('change', (e) => act('/settings', { maxPendingPerClient: Number(e.target.value) }));

const clientUrl = `${location.origin}/b/${encodeURIComponent(slug)}`;
$('client-link').href = clientUrl;
$('client-link').textContent = clientUrl;
$('qr').src = `/b/${encodeURIComponent(slug)}/qr.svg`;
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(clientUrl); toast('Link copiado.', 'success'); }
  catch { toast('No se pudo copiar. Copia el link a mano.', 'error'); }
});

function login() {
  socket.emit('join-admin', { slug, pin }, (res) => {
    if (res?.error) {
      toast(res.error, 'error');
      return logout();
    }
    sessionStorage.setItem(PIN_KEY, pin);
    $('pin-modal').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('logout').classList.remove('hidden');
    state = res.state;
    render();
  });
}

function logout() {
  sessionStorage.removeItem(PIN_KEY);
  pin = null;
  $('app').classList.add('hidden');
  $('logout').classList.add('hidden');
  $('pin-modal').classList.remove('hidden');
  $('pin').value = '';
  $('pin').focus();
}
$('logout').addEventListener('click', logout);

$('pin-form').addEventListener('submit', (e) => {
  e.preventDefault();
  pin = $('pin').value.trim();
  if (!socket.connected) socket.connect();
  else login();
});

socket.on('connect', () => pin && login());
socket.on('admin-state', (s) => {
  const hadPending = state?.pending.length || 0;
  state = s;
  render();
  if (s.pending.length > hadPending) toast('🔔 Nuevo pedido por aprobar.');
});
setInterval(() => state && tickProgress(state.nowPlaying), 1000);

if (pin) socket.connect();
else logout();
