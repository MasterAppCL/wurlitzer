// Página del cliente: buscar, pedir y ver la cola en tiempo real
const store = {
  get clientId() {
    let id = localStorage.getItem('wz:clientId');
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
      localStorage.setItem('wz:clientId', id);
    }
    return id;
  },
  get profile() {
    return JSON.parse(localStorage.getItem('wz:profile') || 'null');
  },
  set profile(p) {
    localStorage.setItem('wz:profile', JSON.stringify(p));
  },
  get mine() {
    return JSON.parse(localStorage.getItem(`wz:mine:${slug}`) || '[]');
  },
  addMine(id) {
    const list = [id, ...this.mine].slice(0, 30);
    localStorage.setItem(`wz:mine:${slug}`, JSON.stringify(list));
  },
};

let state = null;
let pendingSongId = null;
const $ = (id) => document.getElementById(id);

// ---------- Nombre ----------
function askName(thenSongId) {
  pendingSongId = thenSongId || null;
  const p = store.profile || {};
  $('name').value = p.name || '';
  $('table').value = p.table || '';
  $('name-modal').classList.remove('hidden');
  $('name').focus();
}

$('name-form').addEventListener('submit', (e) => {
  e.preventDefault();
  store.profile = { name: $('name').value.trim(), table: $('table').value.trim() };
  $('name-modal').classList.add('hidden');
  renderWho();
  if (pendingSongId) requestSong(pendingSongId);
});

function renderWho() {
  const p = store.profile;
  $('who').textContent = p ? `👤 ${p.name}${p.table ? ` · Mesa ${p.table}` : ''}` : 'Poner mi nombre';
}
$('who').addEventListener('click', () => askName());

// ---------- Pestañas ----------
function showTab(which) {
  $('tab-search').classList.toggle('active', which === 'search');
  $('tab-queue').classList.toggle('active', which === 'queue');
  $('view-search').classList.toggle('hidden', which !== 'search');
  $('view-queue').classList.toggle('hidden', which !== 'queue');
}
$('tab-search').addEventListener('click', () => showTab('search'));
$('tab-queue').addEventListener('click', () => showTab('queue'));

// ---------- Búsqueda ----------
let searchTimer;
let lastResults = [];
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 200);
});

async function runSearch() {
  const q = $('q').value.trim();
  $('results-title').textContent = q ? 'Resultados' : state?.source === 'spotify' ? 'Busca en Spotify' : 'Sugerencias';
  try {
    lastResults = await api(`/api/bars/${slug}/search?q=${encodeURIComponent(q)}`);
    renderResults();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function songStatus(songId) {
  if (!state) return null;
  if (state.nowPlaying?.song.id === songId) return 'Sonando';
  if (state.queue.some((r) => r.song.id === songId)) return 'En cola';
  if (state.pending.some((r) => r.song.id === songId)) return 'Pedida';
  return null;
}

function renderResults() {
  const ul = $('results');
  if (!lastResults.length) {
    ul.innerHTML = $('q').value.trim()
      ? '<li class="empty">No encontramos esa canción.</li>'
      : '<li class="empty">Escribe el nombre de una canción o artista.</li>';
    return;
  }
  ul.innerHTML = lastResults
    .map((s) => {
      const st = songStatus(s.id);
      return `<li class="row">
        ${thumb(s)}
        <div class="info">
          <div class="t">${esc(s.title)}${s.explicit ? ' <span class="badge">E</span>' : ''}</div>
          <div class="a">${esc(s.artist)} · ${fmtDuration(s.duration)}</div>
        </div>
        ${st ? `<span class="badge">${st}</span>` : `<button class="primary" data-song="${esc(s.id)}">Pedir</button>`}
      </li>`;
    })
    .join('');
}

$('results').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-song]');
  if (btn) requestSong(btn.dataset.song, btn);
});

async function requestSong(songId, btn) {
  const p = store.profile;
  if (!p?.name) return askName(songId);
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/bars/${slug}/requests`, {
      method: 'POST',
      body: { songId, clientId: store.clientId, name: p.name, table: p.table },
    });
    store.addMine(res.id);
    toast(res.status === 'pending' ? '¡Pedido enviado! El bar lo revisará pronto.' : '¡Listo! Tu canción está en la cola.', 'success');
    await refresh();
  } catch (err) {
    toast(err.message, 'error');
    if (btn) btn.disabled = false;
  }
}

// ---------- Cola ----------
function requestRow(r, i) {
  const mine = store.mine.includes(r.id);
  return `<li class="row ${mine ? 'mine' : ''}">
    ${i != null ? `<div class="pos">${i + 1}</div>` : ''}
    ${thumb(r.song)}
    <div class="info">
      <div class="t">${esc(r.song.title)}</div>
      <div class="a">${esc(r.song.artist)} · ${esc(r.name)}${r.table ? ` (mesa ${esc(r.table)})` : ''}</div>
    </div>
    ${mine ? '<span class="badge">Tuya</span>' : ''}
  </li>`;
}

const STATUS_LABEL = { pending: 'Esperando aprobación', queued: 'En cola', playing: 'Sonando', played: 'Ya sonó', rejected: 'No aprobada' };

function renderQueue() {
  $('now').innerHTML = nowPlayingHtml(state.nowPlaying);
  tickProgress(state.nowPlaying);
  $('bar-name').textContent = state.bar.name;
  document.title = `${state.bar.name} · Wurlitzer`;
  $('queue-count').textContent = state.queue.length ? `(${state.queue.length})` : '';

  $('queue').innerHTML = state.queue.length
    ? state.queue.map(requestRow).join('')
    : '<li class="empty">La cola está vacía. ¡Pide algo!</li>';

  $('pending-block').classList.toggle('hidden', !state.pending.length);
  $('pending').innerHTML = state.pending.map((r) => requestRow(r)).join('');

  // Estado de mis pedidos
  const all = new Map();
  state.recent.forEach((r) => all.set(r.id, r.status));
  state.pending.forEach((r) => all.set(r.id, r));
  state.queue.forEach((r, i) => all.set(r.id, { ...r, pos: i + 1 }));
  if (state.nowPlaying) all.set(state.nowPlaying.id, state.nowPlaying);

  const mine = store.mine.filter((id) => all.has(id)).slice(0, 5);
  $('mine-block').classList.toggle('hidden', !mine.length);
  $('mine').innerHTML = mine
    .map((id) => {
      const v = all.get(id);
      const status = typeof v === 'string' ? v : v.status;
      const song = typeof v === 'object' ? v.song : null;
      const label = v.pos ? `#${v.pos} en la cola` : STATUS_LABEL[status] || status;
      return `<li class="row mine">
        <div class="info"><div class="t">${song ? esc(song.title) : 'Tu pedido'}</div>
        ${song ? `<div class="a">${esc(song.artist)}</div>` : ''}</div>
        <span class="badge ${status}">${label}</span>
      </li>`;
    })
    .join('');

  renderResults();
}

async function refresh() {
  state = await api(`/api/bars/${slug}/state`);
  renderQueue();
}

// ---------- Tiempo real ----------
const socket = io();
socket.on('connect', () => {
  socket.emit('join', { slug }, (res) => {
    if (res?.error) return toast(res.error, 'error');
    const sourceChanged = state?.source !== res.state.source;
    state = res.state;
    renderQueue();
    if (sourceChanged) runSearch();
  });
});
socket.on('state', (s) => {
  const before = state;
  state = s;
  renderQueue();
  if (before && before.source !== s.source) runSearch(); // el bar conectó o desconectó Spotify
  // Aviso cuando empieza a sonar una canción mía
  if (s.nowPlaying && s.nowPlaying.id !== before?.nowPlaying?.id && store.mine.includes(s.nowPlaying.id)) {
    toast(`🎶 ¡Está sonando tu canción: ${s.nowPlaying.song.title}!`, 'success');
  }
});
setInterval(() => state && tickProgress(state.nowPlaying), 1000);

renderWho();
runSearch();
