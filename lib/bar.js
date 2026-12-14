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
    this.spotify = null; // SpotifySession cuando el bar conecta su cuenta
  }

  get usesSpotify() {
    return Boolean(this.spotify?.connected);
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
    if (req.sent) {
      throw new RequestError('bad_state', 'Ya se envió a Spotify. Si no quieres que suene, sáltala cuando empiece.');
    }
    req.status = 'rejected';
    this.archive(req);
    return req;
  }

  // Mueve un pedido aprobado una posición arriba (-1) o abajo (+1) dentro de la cola
  move(id, dir) {
    const req = this.find(id);
    if (req.status !== 'queued') throw new RequestError('bad_state', 'Solo se mueven pedidos en cola.');
    if (req.sent) throw new RequestError('bad_state', 'Ya se envió a Spotify y no se puede mover.');
    const queue = this.queue();
    const i = queue.indexOf(req);
    const j = i + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= queue.length || queue[j].sent) return req;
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

  // ---- Modo Spotify ----

  // Próximo pedido a mandar a la cola de Spotify: solo uno a la vez, para que el resto se pueda reordenar
  nextToSend() {
    const queue = this.queue();
    if (queue.some((r) => r.sent)) return null;
    return queue[0] || null;
  }

  markSent(id) {
    const req = this.find(id);
    req.sent = true;
    req.sentAt = Date.now();
    return req;
  }

  // Actualiza "sonando ahora" con lo que reporta Spotify. Devuelve true si cambió algo visible.
  syncPlaying(current, now = Date.now()) {
    let changed = false;
    // Un pedido enviado que nunca sonó (por ejemplo, alguien vació la cola en Spotify) se da por perdido
    for (const r of this.queue()) {
      if (r.sent && now - r.sentAt > (r.song.duration + 15 * 60) * 1000) {
        r.status = 'played';
        this.archive(r);
        changed = true;
      }
    }
    if (!current) return changed;

    const uri = current.track.id;
    const startedAt = now - current.progress * 1000;
    if (this.nowPlaying && this.nowPlaying.song.id === uri) {
      const drift = Math.abs((this.nowPlaying.startedAt || 0) - startedAt);
      this.nowPlaying.startedAt = startedAt;
      return changed || drift > 5000;
    }

    if (this.nowPlaying && !this.nowPlaying.external) {
      this.nowPlaying.status = 'played';
      this.archive(this.nowPlaying);
    }
    const req = this.queue().find((r) => r.song.id === uri);
    if (req) {
      req.status = 'playing';
      this.requests = this.requests.filter((r) => r !== req);
      this.nowPlaying = req;
    } else {
      this.nowPlaying = { id: `ext:${uri}`, song: current.track, name: 'Música del bar', table: '', status: 'playing', external: true };
    }
    this.nowPlaying.startedAt = startedAt;
    return true;
  }

  archive(req) {
    if (req.external) return;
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
    const view = (r) => ({
      id: r.id, song: r.song, name: r.name, table: r.table, status: r.status,
      sent: Boolean(r.sent), external: Boolean(r.external),
    });
    return {
      bar: { slug: this.slug, name: this.name },
      source: this.usesSpotify ? 'spotify' : 'demo',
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
      spotify: this.spotify ? this.spotify.status() : { configured: false, connected: false },
      history: this.history.slice(0, 20).map((r) => ({
        id: r.id, song: r.song, name: r.name, table: r.table, status: r.status,
      })),
    };
  }
}

module.exports = { Bar, RequestError, DEFAULT_SETTINGS };
