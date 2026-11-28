// Room management for 1–4 player online co-op cities.
//
// The server is authoritative: one Sim per room, stepped at a fixed rate, with
// compact per-tick patches broadcast to every player in the room.

import { Sim } from '../public/shared/sim.js';
import { PLAYER_COLORS, GRID } from '../public/shared/config.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1
const MAX_PLAYERS = 4;
const DISCONNECT_GRACE_MS = 90_000;
const TICK_MS = 33;
const BROADCAST_MS = 100;

let nextPlayerNum = 1;

function makeCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

function cleanName(name, fallback) {
  const n = String(name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return n || fallback;
}

function safeInt(v) {
  return Number.isFinite(v) ? Math.round(v) : NaN;
}

export class Player {
  constructor(name, colorIndex) {
    this.id = `p${nextPlayerNum++}_${Math.random().toString(36).slice(2, 8)}`;
    this.name = cleanName(name, `Driver ${nextPlayerNum - 1}`);
    this.colorIndex = colorIndex;
    this.ws = null;
    this.connected = false;
    this.roadsBuilt = 0;
    this.roadsRemoved = 0;
    this.disconnectedAt = 0;
    this.lastCursor = null;
  }
  toJSON() {
    return {
      id: this.id, name: this.name, colorIndex: this.colorIndex,
      connected: this.connected, roadsBuilt: this.roadsBuilt, roadsRemoved: this.roadsRemoved,
    };
  }
}

export class Room {
  constructor(code, manager) {
    this.code = code;
    this.manager = manager;
    this.players = new Map();
    this.hostId = null;
    this.started = false;
    this.difficulty = 'normal';
    this.sandbox = false;
    this.speed = 1;
    this.sim = null;
    this.acc = 0;
    this.tickTimer = null;
    this.broadcastTimer = null;
    this.connectivity = false; // sim paused when nobody is connected
    this.lastActivity = Date.now();
    this.paused = false;
  }

  joinedLobbyState() {
    return {
      t: 'room',
      code: this.code,
      hostId: this.hostId,
      players: [...this.players.values()].map((p) => p.toJSON()),
      started: this.started,
      difficulty: this.difficulty,
      sandbox: this.sandbox,
      speed: this.speed,
      paused: this.paused,
      maxPlayers: MAX_PLAYERS,
      gameOver: this.sim ? this.sim.gameOver : false,
    };
  }

  broadcast(msg, exceptId = null) {
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.id === exceptId) continue;
      if (p.ws && p.ws.readyState === 1) p.ws.send(data);
    }
  }

  send(player, msg) {
    if (player.ws && player.ws.readyState === 1) player.ws.send(JSON.stringify(msg));
  }

  freeColorIndex() {
    const used = new Set([...this.players.values()].map((p) => p.colorIndex));
    for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i;
    return 0;
  }

  addPlayer(ws, name, playerId) {
    // reconnect into an existing slot
    if (playerId) {
      for (const p of this.players.values()) {
        if (p.id === playerId) {
          p.ws = ws;
          p.connected = true;
          p.disconnectedAt = 0;
          ws.player = p;
          ws.room = this;
          this.send(p, { t: 'joined', playerId: p.id, room: this.code });
          this.sendGameState(p);
          this.broadcast(this.joinedLobbyState());
          return p;
        }
      }
    }
    if (this.players.size >= MAX_PLAYERS) return { error: 'Lobby is full (4 players max)' };
    const player = new Player(name, this.freeColorIndex());
    player.ws = ws;
    player.connected = true;
    this.players.set(player.id, player);
    if (!this.hostId) this.hostId = player.id;
    ws.player = player;
    ws.room = this;
    this.send(player, { t: 'joined', playerId: player.id, room: this.code });
    if (this.started) this.sendGameState(player);
    this.broadcast(this.joinedLobbyState());
    return player;
  }

  removePlayer(player, { immediate = false } = {}) {
    if (!this.players.has(player.id)) return;
    if (immediate) {
      this.players.delete(player.id);
    } else {
      player.connected = false;
      player.disconnectedAt = Date.now();
      player.ws = null;
    }
    if (this.hostId === player.id) {
      const next = [...this.players.values()].find((p) => p.connected) || [...this.players.values()][0];
      this.hostId = next ? next.id : null;
    }
    this.broadcast(this.joinedLobbyState());
    this.lastActivity = Date.now();
  }

  startGame() {
    this.started = true;
    this.sim = new Sim({
      seed: (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0,
      difficulty: this.difficulty,
      sandbox: this.sandbox,
    });
    this.acc = 0;
    this.broadcast({ t: 'started', state: this.sim.staticState(), speed: this.speed });
    this.broadcast(this.joinedLobbyState());
    this.ensureLoop();
  }

  restart() {
    this.startGame();
  }

  sendGameState(player) {
    if (!this.sim) return;
    this.send(player, {
      t: 'game',
      code: this.code,
      state: this.sim.staticState(),
      speed: this.speed,
      paused: this.paused,
      difficulty: this.difficulty,
      sandbox: this.sandbox,
      players: [...this.players.values()].map((p) => p.toJSON()),
      gameOver: this.sim.gameOver,
    });
  }

  ensureLoop() {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    this.broadcastTimer = setInterval(() => this.broadcastPatch(), BROADCAST_MS);
  }

  stopLoop() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    this.tickTimer = null;
    this.broadcastTimer = null;
  }

  tick() {
    const sim = this.sim;
    // reap disconnected players whose grace period expired
    const now = Date.now();
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > DISCONNECT_GRACE_MS) {
        this.players.delete(p.id);
        this.broadcast(this.joinedLobbyState());
      }
    }
    if (!sim || sim.gameOver || this.paused) return;
    const anyConnected = [...this.players.values()].some((p) => p.connected);
    if (!anyConnected) {
      this.manager.sweepDisconnected(this);
      return;
    }
    this.acc += TICK_MS / 1000 * this.speed;
    let steps = 0;
    while (this.acc >= 1 / 30 && steps < 6) {
      sim.step(1 / 30);
      this.acc -= 1 / 30;
      steps++;
    }
    for (const ev of sim.drainEvents()) {
      if (ev.type === 'stage' || ev.type === 'gameover') {
        this.broadcast({ t: 'event', e: ev });
      }
    }
    if (sim.gameOver) {
      this.broadcast({ t: 'gameover', reason: sim.gameOverReason, stats: this.stats() });
    }
  }

  stats() {
    if (!this.sim) return {};
    return {
      deliveries: this.sim.deliveries,
      stage: this.sim.stage,
      money: Math.round(this.sim.money),
      time: Math.round(this.sim.time),
      buildings: this.sim.buildings.length,
      roads: this.sim.roads.reduce((a, v) => a + (v ? 1 : 0), 0),
    };
  }

  broadcastDeltas() {
    const sim = this.sim;
    if (!sim) return;
    const msg = { t: 'patch', stage: sim.stage, money: Math.round(sim.money), deliveries: sim.deliveries };
    const roads = sim.takeRoadChanges();
    if (roads) msg.roads = roads;
    const bld = sim.takeBuildingChanges();
    if (bld) msg.bld = bld;
    if (sim.lights.size) {
      msg.lights = [...sim.lights.entries()].map(([cell, l]) => [cell, l.phase]);
    }
    this.broadcast(msg);
  }

  broadcastPatch() {
    const sim = this.sim;
    if (!sim) return;
    const msg = { t: 'patch', time: Math.round(sim.time * 10) / 10, stage: sim.stage, money: Math.round(sim.money), deliveries: sim.deliveries, jam: Math.round(sim.jam * 100) / 100, over: sim.gameOver, cars: sim.carState() };
    const roads = sim.takeRoadChanges();
    if (roads) msg.roads = roads;
    const bld = sim.takeBuildingChanges();
    if (bld) msg.bld = bld;
    if (sim.lights.size) {
      msg.lights = [...sim.lights.entries()].map(([cell, l]) => [cell, l.phase]);
    }
    this.broadcast(msg);
    // keep player cards (road counts, host, presence) fresh at a gentle rate
    const now = Date.now();
    if (!this._lastRoomTick || now - this._lastRoomTick > 900) {
      this._lastRoomTick = now;
      this.broadcast(this.joinedLobbyState());
    }
  }

  setSpeed(speed) {
    this.speed = speed;
    this.broadcast({ t: 'speed', speed });
  }

  setPaused(paused) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.broadcast({ t: 'paused', paused });
  }

  applyAction(player, action) {
    const sim = this.sim;
    if (!sim || sim.gameOver) return { ok: false, reason: 'The city is gridlocked — restart to play again' };
    if (!action || typeof action !== 'object') return { ok: false, reason: 'Bad action' };
    const x = safeInt(action.x), y = safeInt(action.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= GRID || y >= GRID) {
      return { ok: false, reason: 'Out of bounds' };
    }
    let result;
    switch (action.kind) {
      case 'road': {
        const type = safeInt(action.type);
        result = sim.placeRoad(x, y, type);
        if (result.ok) player.roadsBuilt++;
        break;
      }
      case 'bulldoze':
        result = sim.bulldoze(x, y);
        if (result.ok) player.roadsRemoved++;
        break;
      case 'light':
        result = sim.placeLight(x, y);
        break;
      case 'unlight':
        result = sim.removeLight(x, y);
        break;
      default:
        return { ok: false, reason: 'Unknown action' };
    }
    if (result.ok) {
      this.lastActivity = Date.now();
      // push just the deltas immediately for snappy feedback, then fan out the
      // player list at most a few times a second
      this.broadcastDeltas();
      const now = Date.now();
      if (!this._lastRoomBcast || now - this._lastRoomBcast > 450) {
        this._lastRoomBcast = now;
        this.broadcast(this.joinedLobbyState());
      }
    }
    return result;
  }
}

export class RoomManager {
  constructor() {
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    this.sweepTimer = setInterval(() => this.sweep(), 15_000);
  }

  createRoom() {
    let code = makeCode();
    let guard = 0;
    while (this.rooms.has(code) && guard++ < 100) code = makeCode();
    const room = new Room(code, this);
    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    return this.rooms.get(String(code || '').toUpperCase().trim());
  }

  sweepDisconnected(room) {
    const now = Date.now();
    let changed = false;
    for (const p of [...room.players.values()]) {
      if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > DISCONNECT_GRACE_MS) {
        room.players.delete(p.id);
        changed = true;
      }
    }
    if (changed) room.broadcast(room.joinedLobbyState());
  }

  sweep() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const anyConnected = [...room.players.values()].some((p) => p.connected);
      if (!anyConnected && now - room.lastActivity > 120_000) {
        room.stopLoop();
        this.rooms.delete(code);
        continue;
      }
      if (room.players.size === 0) {
        room.stopLoop();
        this.rooms.delete(code);
      }
    }
  }

  stats() {
    let players = 0;
    for (const r of this.rooms.values()) players += r.players.size;
    return { rooms: this.rooms.size, players };
  }
}
