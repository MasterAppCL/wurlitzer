// Utilidades compartidas entre la página del cliente y el panel del bar
const slug = decodeURIComponent(location.pathname.split('/')[2] || '');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function thumb(song) {
  return song?.image ? `<img class="thumb" src="${esc(song.image)}" alt="" loading="lazy">` : '';
}

function fmtDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

let toastTimer;
function toast(msg, kind = '') {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.className = `toast ${kind}`;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

async function api(url, { method = 'GET', body, pin } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (pin) headers['x-bar-pin'] = pin;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Error de conexión.'), { status: res.status });
  return data;
}

function nowPlayingHtml(np) {
  if (!np) return '<div class="label">Sonando ahora</div><div class="title muted">Nada por ahora</div><div class="muted small">Pide la primera canción de la noche.</div>';
  return `<div class="label">Sonando ahora</div>
    <div class="title">${esc(np.song.title)}</div>
    <div class="muted">${esc(np.song.artist)}${np.external ? '' : ` · pedida por ${esc(np.name)}${np.table ? ` (mesa ${esc(np.table)})` : ''}`}</div>
    <div class="progress"><div id="np-bar"></div></div>`;
}

// Barra de progreso simulada (en el prototipo no hay reproductor real)
function tickProgress(np) {
  const bar = document.getElementById('np-bar');
  if (!bar || !np?.startedAt) return;
  const pct = Math.min(100, ((Date.now() - np.startedAt) / 1000 / np.song.duration) * 100);
  bar.style.width = `${pct}%`;
}
