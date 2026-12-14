// Conexión con la cuenta de Spotify del bar (Authorization Code flow).
// Solo el dueño del bar inicia sesión: los clientes nunca tocan Spotify.
const crypto = require('crypto');

const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';
const SCOPES = ['user-read-private', 'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing'];

class SpotifyError extends Error {
  constructor(message, { status, reason } = {}) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

// Lee una clave desde una variable de entorno o, si no está, desde un Secret File de Render
function readSetting(name) {
  if (process.env[name]) return process.env[name].trim();
  try {
    return require('fs').readFileSync(`/etc/secrets/${name}`, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

function config() {
  const clientId = readSetting('SPOTIFY_CLIENT_ID');
  const clientSecret = readSetting('SPOTIFY_CLIENT_SECRET');
  return { clientId, clientSecret, configured: Boolean(clientId && clientSecret) };
}

function authorizeUrl({ redirectUri, state }) {
  const { clientId } = config();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES.join(' '),
    redirect_uri: redirectUri,
    state,
    show_dialog: 'true',
  });
  return `${ACCOUNTS}/authorize?${params}`;
}

async function tokenRequest(body, fetchImpl = fetch) {
  const { clientId, clientSecret } = config();
  const res = await fetchImpl(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
    },
    body: new URLSearchParams(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SpotifyError(
      data.error === 'invalid_grant'
        ? 'La sesión de Spotify expiró. Vuelve a conectar Spotify desde el panel.'
        : `Spotify rechazó el inicio de sesión (${data.error || res.status}).`,
      { status: res.status, reason: data.error }
    );
  }
  return data;
}

function mapTrack(t) {
  return {
    id: t.uri, // spotify:track:...
    title: t.name,
    artist: (t.artists || []).map((a) => a.name).join(', '),
    album: t.album?.name || '',
    duration: Math.round((t.duration_ms || 0) / 1000),
    image: t.album?.images?.at(-1)?.url || t.album?.images?.[0]?.url || null,
    explicit: Boolean(t.explicit),
  };
}

// Una sesión de Spotify por bar
class SpotifySession {
  constructor({ fetchImpl } = {}) {
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.accessToken = null;
    this.refreshToken = null;
    this.expiresAt = 0;
    this.account = null;
    this.lastError = null;
  }

  get connected() {
    return Boolean(this.refreshToken);
  }

  async connect({ code, redirectUri }) {
    const data = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, this.fetch);
    this.setTokens(data);
    const me = await this.api('GET', '/me');
    this.account = { name: me.display_name || me.id, product: me.product };
    this.lastError = null;
  }

  disconnect() {
    this.accessToken = null;
    this.refreshToken = null;
    this.expiresAt = 0;
    this.account = null;
    this.lastError = null;
  }

  setTokens(data) {
    this.accessToken = data.access_token;
    if (data.refresh_token) this.refreshToken = data.refresh_token;
    this.expiresAt = Date.now() + (data.expires_in || 3600) * 1000 - 60_000;
  }

  async token() {
    if (!this.connected) throw new SpotifyError('Spotify no está conectado.');
    if (Date.now() >= this.expiresAt) {
      try {
        this.setTokens(await tokenRequest({ grant_type: 'refresh_token', refresh_token: this.refreshToken }, this.fetch));
      } catch (err) {
        if (err.reason === 'invalid_grant') this.disconnect();
        throw err;
      }
    }
    return this.accessToken;
  }

  async api(method, path, { query, retry = true } = {}) {
    const url = new URL(API + path);
    if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await this.fetch(url, { method, headers: { authorization: `Bearer ${await this.token()}` } });
    if (res.status === 401 && retry) {
      this.expiresAt = 0;
      return this.api(method, path, { query, retry: false });
    }
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text; // algunas respuestas de Spotify (p. ej. agregar a la cola) no son JSON
    }
    if (!res.ok) {
      const reason = data?.error?.reason;
      let msg = `Error de Spotify (${res.status}).`;
      if (reason === 'NO_ACTIVE_DEVICE' || res.status === 404) {
        msg = 'No hay un reproductor de Spotify activo. Abre Spotify en el equipo del bar y pon algo a sonar.';
      } else if (reason === 'PREMIUM_REQUIRED' || res.status === 403) {
        msg = 'Spotify no permitió la acción (la cuenta del bar debe ser Premium y tener los permisos aceptados).';
      } else if (res.status === 429) {
        msg = 'Spotify pidió esperar un momento (demasiadas solicitudes).';
      }
      const raw = data?.error?.message;
      if (raw && raw !== msg) msg += ` (Spotify: ${raw})`;
      throw new SpotifyError(msg, { status: res.status, reason });
    }
    return data;
  }

  async search(q) {
    const data = await this.api('GET', '/search', { query: { q, type: 'track', limit: 10, market: 'from_token' } });
    return (data?.tracks?.items || []).filter(Boolean).map(mapTrack);
  }

  async track(uri) {
    const id = String(uri).split(':').pop();
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return null;
    return mapTrack(await this.api('GET', `/tracks/${id}`, { query: { market: 'from_token' } }));
  }

  async addToQueue(uri) {
    await this.api('POST', '/me/player/queue', { query: { uri } });
  }

  async skip() {
    await this.api('POST', '/me/player/next');
  }

  // { track, progress, isPlaying } o null si no suena nada
  async currentlyPlaying() {
    const data = await this.api('GET', '/me/player/currently-playing', { query: { market: 'from_token' } });
    if (!data?.item || data.currently_playing_type !== 'track') return null;
    return { track: mapTrack(data.item), progress: Math.round((data.progress_ms || 0) / 1000), isPlaying: data.is_playing };
  }

  status() {
    return { configured: config().configured, connected: this.connected, account: this.account, lastError: this.lastError };
  }
}

function newState() {
  return crypto.randomBytes(16).toString('hex');
}

module.exports = { SpotifySession, SpotifyError, authorizeUrl, config, newState, mapTrack, SCOPES };
