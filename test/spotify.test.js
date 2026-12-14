const test = require('node:test');
const assert = require('node:assert');
const { Bar } = require('../lib/bar');
const { createApp } = require('../server');

const track = (n, duration = 200) => ({ id: `spotify:track:${'a'.repeat(20)}${n}`, title: `T${n}`, artist: 'A', album: '', duration });

test('Spotify: se manda un pedido a la vez y se sincroniza lo que suena', () => {
  const b = new Bar({ slug: 't', name: 'T', pin: '1' });
  b.updateSettings({ requireApproval: false });
  const r1 = b.addRequest({ song: track(1), clientId: 'a', name: 'Ana' });
  const r2 = b.addRequest({ song: track(2), clientId: 'b', name: 'Beto' });

  assert.equal(b.nextToSend().id, r1.id);
  b.markSent(r1.id);
  assert.equal(b.nextToSend(), null, 'no manda otro mientras haya uno enviado');
  assert.throws(() => b.move(r1.id, 1), /Spotify/);
  assert.throws(() => b.reject(r1.id), /Spotify/);

  // Suena música del bar (no pedida)
  assert.equal(b.syncPlaying({ track: track(9), progress: 10 }), true);
  assert.equal(b.nowPlaying.external, true);
  // Empieza el pedido enviado
  b.syncPlaying({ track: track(1), progress: 1 });
  assert.equal(b.nowPlaying.id, r1.id);
  assert.equal(b.history.length, 0, 'la música del bar no va al historial');
  assert.equal(b.nextToSend().id, r2.id);
  // Termina y vuelve la lista del bar
  b.syncPlaying({ track: track(9), progress: 0 });
  assert.equal(b.history[0].id, r1.id);
  assert.equal(b.history[0].status, 'played');
});

test('Spotify: pedido enviado que nunca sonó se descarta', () => {
  const b = new Bar({ slug: 't', name: 'T', pin: '1' });
  b.updateSettings({ requireApproval: false });
  const r = b.addRequest({ song: track(1, 100), clientId: 'a', name: 'Ana' });
  b.markSent(r.id);
  b.syncPlaying(null, Date.now() + 20 * 60 * 1000);
  assert.equal(b.queue().length, 0);
});

test('Spotify: flujo completo con la API simulada', async (t) => {
  process.env.SPOTIFY_CLIENT_ID = 'cid';
  process.env.SPOTIFY_CLIENT_SECRET = 'secret';
  t.after(() => { delete process.env.SPOTIFY_CLIENT_ID; delete process.env.SPOTIFY_CLIENT_SECRET; });

  const calls = [];
  let playing = null;
  const item = { uri: 'spotify:track:abcdefghij1234567890', name: 'Canción', duration_ms: 180000, artists: [{ name: 'Artista' }], album: { name: 'Disco', images: [{ url: 'https://i/x.jpg' }] } };
  const json = (body, status = 200) => new Response(body == null ? null : JSON.stringify(body), { status });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || 'GET'} ${u.pathname}`);
    if (u.pathname === '/api/token') return json({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 });
    if (u.pathname === '/v1/me') return json({ id: 'bar', display_name: 'Bar Demo', product: 'premium' });
    if (u.pathname === '/v1/search') return json({ tracks: { items: [item] } });
    if (u.pathname === '/v1/me/player/queue') { playing = item; return new Response('xwoT5VZb09abc', { status: 200 }); }
    if (u.pathname === '/v1/me/player/currently-playing') return playing ? json({ item: playing, progress_ms: 1000, is_playing: true, currently_playing_type: 'track' }) : json(null, 204);
    return json({ error: { message: 'no' } }, 404);
  };

  const { server, pump, bars } = createApp({ bars: [{ slug: 'x', name: 'X', pin: '9' }], fetchImpl, poll: false });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, pin) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(pin ? { 'x-bar-pin': pin } : {}) }, body: JSON.stringify(body || {}) });

  const login = await (await post('/api/bars/x/admin/spotify/login', {}, '9')).json();
  const state = new URL(login.url).searchParams.get('state');
  assert.match(login.url, /redirect_uri=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fauth%2Fspotify%2Fcallback/);
  const cb = await fetch(`${base}/auth/spotify/callback?code=C&state=${state}`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /spotify=ok/);

  const results = await (await fetch(`${base}/api/bars/x/search?q=cancion`)).json();
  assert.equal(results[0].id, item.uri);
  assert.equal(results[0].image, 'https://i/x.jpg');

  const { id } = await (await post('/api/bars/x/requests', { songId: item.uri, clientId: 'c', name: 'Ana' })).json();
  await post(`/api/bars/x/admin/requests/${id}/approve`, {}, '9');
  await new Promise((r) => setTimeout(r, 50));
  const st = await (await fetch(`${base}/api/bars/x/state`)).json();
  assert.ok(calls.includes('POST /v1/me/player/queue'), calls.join(', '));
  assert.equal(st.source, 'spotify');
  assert.equal(st.queue[0].sent, true);
  // El siguiente ciclo ve que empezó a sonar
  await pump(bars.get('x'));
  const st2 = await (await fetch(`${base}/api/bars/x/state`)).json();
  assert.equal(st2.nowPlaying.id, id);
});
