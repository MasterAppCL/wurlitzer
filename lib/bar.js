const crypto = require('crypto');

const DEFAULT_SETTINGS = {
  requireApproval: true, // el bar aprueba cada pedido antes de que entre a la cola
  maxPendingPerClient: 2, // pedidos activos (pendientes o en cola) por persona
};

class RequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class Bar {
  constructor({ slug, name, pin }) {
    this.slug = slug;
    this.name = name;
    this.pin = String(pin);
    this.settings = { ...DEFAULT_SETTINGS };
    this.nowPlaying = null;
    this.requests = []; // orden del arreglo = orden de la cola
    this.history = [];
  }

  active() {
    return this.requests.filter((r) => r.status === 'pending' || r.status === 'queued');
  }

  addRequest({ song, clientId, name, table }) {
    if (!song) throw new RequestError('not_found', 'Esa canción no existe.');
    if (!clientId) throw new RequestError('bad_request', 'Falta el identificador del cliente.');
    const cleanName = String(name || '').trim().slice(0, 30);
    if (!cleanName) throw new RequestError('bad_request', 'Escribe tu nombre o mesa.');

    const dup =
      (this.nowPlaying && this.nowPlaying.song.id === song.id) ||
      this.active().some((r) => r.song.id === song.id);
    if (dup) throw new RequestError('duplicate', 'Esa canción ya está en la cola.');

    const mine = this.active().filter((r) => r.clientId === clientId).length;
    if (mine >= this.settings.maxPendingPerClient) {
      throw new RequestError(
        'limit',
        `Puedes tener máximo ${this.settings.maxPendingPerClient} pedidos activos. Espera a que suene uno.`
      );
    }

    const req = {
      id: crypto.randomUUID(),
      song,
      clientId,
      name: cleanName,
      table: String(table || '').trim().slice(0, 10),
      status: this.settings.requireApproval ? 'pending' : 'queued',
      createdAt: Date.now(),
    };
    this.requests.push(req);
    return req;
  }

  find(id) {
    const req = this.requests.find((r) => r.id === id);
    if (!req) throw new RequestError('not_found', 'Pedido no encontrado.');
    return req;
  }

  approve(id) {
    const req = this.find(id);
    if (req.status !== 'pending') throw new RequestError('bad_state', 'El pedido no está pendiente.');
    req.status = 'queued';
    // Lo dejamos al final de la cola aprobada
    this.requests = this.requests.filter((r) => r !== req);
    this.requests.push(req);
    return req;
  }

  reject(id) {
    const req = this.find(id);
    if (req.status !== 'pending' && req.status !== 'queued') {
      throw new RequestError('bad_state', 'El pedido ya no está activo.');
    }
    req.status = 'rejected';
    this.archive(req);
    return req;
  }

  // Mueve un pedido aprobado una posición arriba (-1) o abajo (+1) dentro de la cola
  move(id, dir) {
    const req = this.find(id);
    if (req.status !== 'queued') throw new RequestError('bad_state', 'Solo se mueven pedidos en cola.');
    const queue = this.queue();
    const i = queue.indexOf(req);
    const j = i + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= queue.length) return req;
    [queue[i], queue[j]] = [queue[j], queue[i]];
    const others = this.requests.filter((r) => r.status !== 'queued');
    this.requests = [...queue, ...others];
    return req;
  }

  // Termina la canción actual y pasa a la siguiente de la cola
  playNext() {
    if (this.nowPlaying) {
      this.nowPlaying.status = 'played';
      this.archive(this.nowPlaying);
    }
    const next = this.queue()[0] || null;
    if (next) {
      next.status = 'playing';
      next.startedAt = Date.now();
      this.requests = this.requests.filter((r) => r !== next);
    }
    this.nowPlaying = next;
    return next;
  }

  archive(req) {
    this.requests = this.requests.filter((r) => r !== req);
    this.history.unshift(req);
    this.history = this.history.slice(0, 50);
  }

  queue() {
    return this.requests.filter((r) => r.status === 'queued');
  }

  pending() {
    return this.requests.filter((r) => r.status === 'pending');
  }

  updateSettings(patch) {
    if (typeof patch.requireApproval === 'boolean') {
      this.settings.requireApproval = patch.requireApproval;
      if (!patch.requireApproval) this.pending().forEach((r) => (r.status = 'queued'));
    }
    const max = Number(patch.maxPendingPerClient);
    if (Number.isInteger(max) && max >= 1 && max <= 10) this.settings.maxPendingPerClient = max;
    return this.settings;
  }

  // Lo que ven los clientes: sin identificadores de otros clientes
  publicState() {
    const view = (r) => ({ id: r.id, song: r.song, name: r.name, table: r.table, status: r.status });
    return {
      bar: { slug: this.slug, name: this.name },
      settings: { ...this.settings },
      nowPlaying: this.nowPlaying ? { ...view(this.nowPlaying), startedAt: this.nowPlaying.startedAt } : null,
      queue: this.queue().map(view),
      pending: this.pending().map(view),
      recent: this.history.slice(0, 20).map((r) => ({ id: r.id, status: r.status })),
    };
  }

  adminState() {
    return {
      ...this.publicState(),
      history: this.history.slice(0, 20).map((r) => ({
        id: r.id, song: r.song, name: r.name, table: r.table, status: r.status,
      })),
    };
  }
}

module.exports = { Bar, RequestError, DEFAULT_SETTINGS };
