const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../server');

test('API: pedir, aprobar con PIN y siguiente', async (t) => {
  const { server } = createApp({ bars: [{ slug: 'x', name: 'X', pin: '9' }] });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, pin) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(pin ? { 'x-bar-pin': pin } : {}) }, body: JSON.stringify(body || {}) });

  const r = await post('/api/bars/x/requests', { songId: 'demo-1', clientId: 'c', name: 'Ana' });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.equal((await post(`/api/bars/x/admin/requests/${id}/approve`, {}, 'mal')).status, 401);
  assert.equal((await post(`/api/bars/x/admin/requests/${id}/approve`, {}, '9')).status, 200);
  assert.equal((await post('/api/bars/x/admin/next', {}, '9')).status, 200);
  const st = await (await fetch(base + '/api/bars/x/state')).json();
  assert.equal(st.nowPlaying.song.id, 'demo-1');
  assert.equal((await fetch(base + '/b/x/qr.svg')).headers.get('content-type').includes('svg'), true);
  assert.equal((await fetch(base + '/b/nope')).status, 404);
});
