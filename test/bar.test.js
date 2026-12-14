const test = require('node:test');
const assert = require('node:assert');
const { Bar } = require('../lib/bar');
const { getSong, search } = require('../lib/catalog');

const mk = () => new Bar({ slug: 't', name: 'Test', pin: '1' });
const s = (n) => getSong(`demo-${n}`);

test('búsqueda ignora tildes y mayúsculas', () => {
  assert.ok(search('cancion animal').some((x) => x.title === 'De Música Ligera'));
  assert.ok(search('PRISIONEROS').length >= 2);
});

test('pedido pendiente, aprobación y reproducción', () => {
  const b = mk();
  const r = b.addRequest({ song: s(1), clientId: 'a', name: 'Ana' });
  assert.equal(r.status, 'pending');
  b.approve(r.id);
  assert.equal(b.queue().length, 1);
  b.playNext();
  assert.equal(b.nowPlaying.id, r.id);
  b.playNext();
  assert.equal(b.nowPlaying, null);
  assert.equal(b.history[0].status, 'played');
});

test('sin aprobación, va directo a la cola', () => {
  const b = mk();
  b.updateSettings({ requireApproval: false });
  assert.equal(b.addRequest({ song: s(1), clientId: 'a', name: 'Ana' }).status, 'queued');
});

test('límite por persona y duplicados', () => {
  const b = mk();
  b.addRequest({ song: s(1), clientId: 'a', name: 'Ana' });
  b.addRequest({ song: s(2), clientId: 'a', name: 'Ana' });
  assert.throws(() => b.addRequest({ song: s(3), clientId: 'a', name: 'Ana' }), { code: 'limit' });
  assert.throws(() => b.addRequest({ song: s(1), clientId: 'b', name: 'Beto' }), { code: 'duplicate' });
});

test('reordenar y rechazar', () => {
  const b = mk();
  b.updateSettings({ requireApproval: false });
  const r1 = b.addRequest({ song: s(1), clientId: 'a', name: 'Ana' });
  const r2 = b.addRequest({ song: s(2), clientId: 'b', name: 'Beto' });
  b.move(r2.id, -1);
  assert.deepEqual(b.queue().map((r) => r.id), [r2.id, r1.id]);
  b.reject(r2.id);
  assert.deepEqual(b.queue().map((r) => r.id), [r1.id]);
  // el rechazo libera el cupo
  b.addRequest({ song: s(3), clientId: 'b', name: 'Beto' });
});

test('el estado público no expone clientId', () => {
  const b = mk();
  b.addRequest({ song: s(1), clientId: 'secreto', name: 'Ana' });
  assert.ok(!JSON.stringify(b.publicState()).includes('secreto'));
});
