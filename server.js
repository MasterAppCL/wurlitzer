const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Bar, RequestError } = require('./lib/bar');
const catalog = require('./lib/catalog');
const spotify = require('./lib/spotify');

const POLL_MS = 5000;

function createApp({ bars: barConfigs, fetchImpl, poll = true } = {}) {
  const configs = barConfigs || [
    {
      slug: process.env.BAR_SLUG || 'demo',
      name: process.env.BAR_NAME || 'Bar Demo',
      pin: process.env.BAR_PIN || '1234',
    },
  ];
  const bars = new Map(configs.map((c) => [c.slug, new Bar(c)]));
  for (const bar of bars.values()) {
    bar.spotify = new spotify.SpotifySession({ fetchImpl });
    bar.trackCache = new Map();
  }
  const oauthStates = new Map(); // state -> { slug, at }

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const pub = path.join(__dirname, 'public');

  app.set('trust proxy', 1); // detrás del proxy de Render: links y QR con https
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(pub, { index: false }));

  function getBar(req, res, next) {
    const bar = bars.get(req.params.slug);
    if (!bar) return res.status(404).json({ error: 'Bar no encontrado.' });
    req.bar = bar;
    next();
  }

  function requirePin(req, res, next) {
    if (req.get('x-bar-pin') !== req.bar.pin) return res.status(401).json({ error: 'PIN incorrecto.' });
    next();
  }

  function broadcast(bar) {
    io.to(`bar:${bar.slug}`).emit('state', bar.publicState());
    io.to(`admin:${bar.slug}`).emit('admin-state', bar.adminState());
  }

  function handle(fn) {
    return async (req, res) => {
      try {
        const out = await fn(req, res);
        broadcast(req.bar);
        res.json(out ?? { ok: true });
      } catch (err) {
        if (err instanceof RequestError) {
          const status = { not_found: 404, limit: 429, duplicate: 409 }[err.code] || 400;
          return res.status(status).json({ error: err.message, code: err.code });
        }
        if (err instanceof spotify.SpotifyError) {
          if (req.bar) {
            req.bar.spotify.lastError = err.message;
            broadcast(req.bar);
          }
          return res.status(502).json({ error: err.message, code: 'spotify' });
        }
        console.error(err);
        res.status(500).json({ error: 'Error inesperado.' });
      }
    };
  }

  // Páginas
  app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));
  app.get('/b/:slug', getBar, (req, res) => res.sendFile(path.join(pub, 'client.html')));
  app.get('/b/:slug/panel', getBar, (req, res) => res.sendFile(path.join(pub, 'panel.html')));
  app.get('/b/:slug/qr.svg', getBar, async (req, res) => {
    const url = `${req.protocol}://${req.get('host')}/b/${req.bar.slug}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 320 });
    res.type('image/svg+xml').send(svg);
  });

  // API pública (clientes)
  app.get('/api/bars', (req, res) =>
    res.json([...bars.values()].map((b) => ({ slug: b.slug, name: b.name })))
  );
  app.get('/api/bars/:slug/state', getBar, (req, res) => res.json(req.bar.publicState()));
  app.get('/api/bars/:slug/search', getBar, async (req, res) => {
    const bar = req.bar;
    if (!bar.usesSpotify) return res.json(catalog.search(req.query.q));
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return res.json([]);
    try {
      const tracks = await bar.spotify.search(q);
      tracks.forEach((t) => bar.trackCache.set(t.id, t));
      if (bar.trackCache.size > 2000) bar.trackCache.clear();
      res.json(tracks);
    } catch (err) {
      console.error('Spotify search', err.status, err.reason, err.message);
      bar.spotify.lastError = err.message;
      broadcast(bar);
      res.status(502).json({ error: 'No pudimos buscar en Spotify. Intenta de nuevo en un momento.' });
    }
  });

  async function findSong(bar, songId) {
    if (bar.usesSpotify && String(songId).startsWith('spotify:track:')) {
      return bar.trackCache.get(songId) || (await bar.spotify.track(songId));
    }
    return bar.usesSpotify ? null : catalog.getSong(songId);
  }

  app.post(
    '/api/bars/:slug/requests',
    getBar,
    handle(async (req, res) => {
      const { songId, clientId, name, table } = req.body || {};
      const song = await findSong(req.bar, songId);
      const created = req.bar.addRequest({ song, clientId, name, table });
      if (req.bar.usesSpotify) pumpSoon(req.bar);
      res.status(201);
      return { id: created.id, status: created.status };
    })
  );

  // API del panel del bar (requiere PIN)
  const admin = express.Router({ mergeParams: true });
  admin.use(getBar, requirePin);
  admin.get('/state', (req, res) => res.json(req.bar.adminState()));
  admin.post('/requests/:id/approve', handle((req) => { req.bar.approve(req.params.id); pumpSoon(req.bar); }));
  admin.post('/requests/:id/reject', handle((req) => { req.bar.reject(req.params.id); }));
  admin.post('/requests/:id/move', handle((req) => { req.bar.move(req.params.id, Number(req.body?.dir)); }));
  admin.post('/next', handle(async (req) => {
    const bar = req.bar;
    if (!bar.usesSpotify) return { nowPlaying: bar.playNext() };
    await bar.spotify.skip();
    setTimeout(() => pump(bar), 800); // dar tiempo a Spotify para cambiar de canción
    return { ok: true };
  }));

  // Spotify: conectar / desconectar la cuenta del bar
  function redirectUri(req) {
    const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    return `${base.replace(/\/$/, '')}/auth/spotify/callback`;
  }
  admin.post('/spotify/login', (req, res) => {
    if (!spotify.config().configured) {
      return res.status(400).json({ error: 'Faltan SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET en el servidor.' });
    }
    const state = spotify.newState();
    oauthStates.set(state, { slug: req.bar.slug, at: Date.now() });
    res.json({ url: spotify.authorizeUrl({ redirectUri: redirectUri(req), state }) });
  });
  admin.post('/spotify/disconnect', handle((req) => {
    req.bar.spotify.disconnect();
    req.bar.trackCache.clear();
    req.bar.requests.forEach((r) => { r.sent = false; });
  }));

  admin.post('/settings', handle((req) => req.bar.updateSettings(req.body || {})));
  app.use('/api/bars/:slug/admin', admin);

  app.get('/auth/spotify/callback', async (req, res) => {
    const { code, state, error } = req.query;
    const entry = oauthStates.get(state);
    oauthStates.delete(state);
    if (!entry || Date.now() - entry.at > 10 * 60 * 1000) return res.status(400).send('Enlace vencido. Vuelve al panel y conecta Spotify otra vez.');
    const bar = bars.get(entry.slug);
    const back = (q) => res.redirect(`/b/${encodeURIComponent(bar.slug)}/panel?${q}`);
    if (error || !code) return back('spotify=cancelado');
    try {
      await bar.spotify.connect({ code: String(code), redirectUri: redirectUri(req) });
      bar.trackCache.clear();
      broadcast(bar);
      pump(bar);
      back('spotify=ok');
    } catch (err) {
      console.error('Spotify connect', err.message);
      back(`spotify=error&msg=${encodeURIComponent(err.message)}`);
    }
  });

  // Ciclo de sincronización con Spotify: qué suena y qué pedido mandar a su cola
  const pumping = new Set();
  async function pump(bar) {
    if (!bar.usesSpotify || pumping.has(bar.slug)) return;
    pumping.add(bar.slug);
    let changed = false;
    try {
      const current = await bar.spotify.currentlyPlaying();
      changed = bar.syncPlaying(current);
      const next = bar.nextToSend();
      if (next) {
        await bar.spotify.addToQueue(next.song.id);
        bar.markSent(next.id);
        changed = true;
      }
      if (bar.spotify.lastError) {
        bar.spotify.lastError = null;
        changed = true;
      }
    } catch (err) {
      if (bar.spotify.lastError !== err.message) {
        changed = true;
        console.error('Spotify sync', err.status, err.reason, err.message);
      }
      bar.spotify.lastError = err.message;
    } finally {
      pumping.delete(bar.slug);
    }
    if (changed) broadcast(bar);
  }
  function pumpSoon(bar) {
    if (bar.usesSpotify) setImmediate(() => pump(bar));
  }
  let timer = null;
  if (poll) {
    timer = setInterval(() => bars.forEach((b) => pump(b)), POLL_MS);
    timer.unref();
  }
  server.on('close', () => clearInterval(timer));

  // Tiempo real
  io.on('connection', (socket) => {
    socket.on('join', ({ slug } = {}, ack) => {
      const bar = bars.get(slug);
      if (!bar) return ack?.({ error: 'Bar no encontrado.' });
      socket.join(`bar:${slug}`);
      ack?.({ state: bar.publicState() });
    });
    socket.on('join-admin', ({ slug, pin } = {}, ack) => {
      const bar = bars.get(slug);
      if (!bar) return ack?.({ error: 'Bar no encontrado.' });
      if (String(pin) !== bar.pin) return ack?.({ error: 'PIN incorrecto.' });
      socket.join(`admin:${slug}`);
      ack?.({ state: bar.adminState() });
    });
  });

  return { app, server, io, bars, pump };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server, bars } = createApp();
  server.listen(port, () => {
    console.log(`Wurlitzer escuchando en http://localhost:${port}`);
    for (const b of bars.values()) {
      console.log(`  Clientes: http://localhost:${port}/b/${b.slug}`);
      console.log(`  Panel:    http://localhost:${port}/b/${b.slug}/panel  (PIN ${b.pin})`);
    }
  });
}

module.exports = { createApp };
