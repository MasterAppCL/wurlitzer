const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Bar, RequestError } = require('./lib/bar');
const catalog = require('./lib/catalog');

function createApp({ bars: barConfigs } = {}) {
  const configs = barConfigs || [
    {
      slug: process.env.BAR_SLUG || 'demo',
      name: process.env.BAR_NAME || 'Bar Demo',
      pin: process.env.BAR_PIN || '1234',
    },
  ];
  const bars = new Map(configs.map((c) => [c.slug, new Bar(c)]));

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
    return (req, res) => {
      try {
        const out = fn(req, res);
        broadcast(req.bar);
        res.json(out ?? { ok: true });
      } catch (err) {
        if (err instanceof RequestError) {
          const status = { not_found: 404, limit: 429, duplicate: 409 }[err.code] || 400;
          return res.status(status).json({ error: err.message, code: err.code });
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
  app.get('/api/bars/:slug/search', getBar, (req, res) => res.json(catalog.search(req.query.q)));
  app.post(
    '/api/bars/:slug/requests',
    getBar,
    handle((req, res) => {
      const { songId, clientId, name, table } = req.body || {};
      const created = req.bar.addRequest({ song: catalog.getSong(songId), clientId, name, table });
      res.status(201);
      return { id: created.id, status: created.status };
    })
  );

  // API del panel del bar (requiere PIN)
  const admin = express.Router({ mergeParams: true });
  admin.use(getBar, requirePin);
  admin.get('/state', (req, res) => res.json(req.bar.adminState()));
  admin.post('/requests/:id/approve', handle((req) => { req.bar.approve(req.params.id); }));
  admin.post('/requests/:id/reject', handle((req) => { req.bar.reject(req.params.id); }));
  admin.post('/requests/:id/move', handle((req) => { req.bar.move(req.params.id, Number(req.body?.dir)); }));
  admin.post('/next', handle((req) => ({ nowPlaying: req.bar.playNext() })));
  admin.post('/settings', handle((req) => req.bar.updateSettings(req.body || {})));
  app.use('/api/bars/:slug/admin', admin);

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

  return { app, server, io, bars };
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
