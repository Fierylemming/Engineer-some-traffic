// Client-side game sessions: one for local (solo) play and one driven by the
// authoritative multiplayer server.

import {
  GRID, STAGES, MAX_STAGE, ROAD_TYPES, PLAYER_COLORS, DIFFICULTIES,
} from '../shared/config.js';
import { Sim, decodeRoads, cellX, cellY } from '../shared/sim.js';

function lerp(a, b, t) { return a + (b - a) * t; }

function shortestAngle(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class CarsView {
  constructor() {
    this.map = new Map();
    this.list = [];
  }

  onSnapshot(rows) {
    const seen = new Set();
    const next = [];
    for (const row of rows) {
      const [id, x, z, yaw, kind, color] = row;
      let o = this.map.get(id);
      if (!o) {
        o = { id, x, z, yaw, fx: x, fz: z, fyaw: yaw, tx: x, tz: z, tyaw: yaw, t: 1, kind, color };
        this.map.set(id, o);
      } else {
        o.fx = o.x; o.fz = o.z; o.fyaw = o.yaw;
        o.tx = x; o.tz = z; o.tyaw = yaw;
        o.kind = kind; o.color = color;
        o.t = 0;
      }
      next.push(o);
      seen.add(id);
    }
    if (this.map.size !== next.length) {
      for (const id of this.map.keys()) if (!seen.has(id)) this.map.delete(id);
    }
    this.list = next;
  }

  interpolate(dt) {
    const k = Math.min(1, dt / 0.11);
    for (const o of this.list) {
      if (o.t < 1) {
        o.t = Math.min(1, o.t + k);
        o.x = lerp(o.fx, o.tx, o.t);
        o.z = lerp(o.fz, o.tz, o.t);
        o.yaw = o.fyaw + shortestAngle(o.fyaw, o.tyaw) * o.t;
      }
    }
    return this.list;
  }
}

export class SoloSession {
  constructor({ seed, difficulty = 'normal', sandbox = false, name = 'You' }) {
    this.mode = 'solo';
    this.sim = new Sim({ seed, difficulty, sandbox });
    this.paused = false;
    this.speed = 1;
    this.acc = 0;
    this.name = name;
    this.roomCode = null;
    this.localId = 'solo';
    this.players = [{ id: 'solo', name, colorIndex: 0, connected: true, roadsBuilt: 0, roadsRemoved: 0 }];
    this._seenStage = 0;
    this._seenRoadVersion = -1;
    this._seenBuildVersion = -1;
    this._lightTimer = 0;
    this._cars = [];
    this._events = [];
  }

  get buildings() { return this.sim.buildings; }
  get lights() { return this.sim.lights; }
  get roads() { return this.sim.roads; }
  get stage() { return this.sim.stage; }
  get money() { return this.sim.money; }
  get deliveries() { return this.sim.deliveries; }
  get jam() { return this.sim.jam; }
  get gameOver() { return this.sim.gameOver; }
  get gameOverReason() { return this.sim.gameOverReason; }
  get time() { return this.sim.time; }
  get sandbox() { return this.sim.sandbox; }
  get difficulty() { return this.sim.difficultyKey; }

  update(dt) {
    if (this.paused || this.sim.gameOver) return;
    this.acc += Math.min(dt, 0.1) * this.speed;
    let steps = 0;
    while (this.acc >= 1 / 30 && steps < 6) {
      this.sim.step(1 / 30);
      this.acc -= 1 / 30;
      steps++;
    }
    for (const ev of this.sim.drainEvents()) this._events.push(ev);
  }

  takeEvents() {
    if (!this._events.length) return [];
    const e = this._events;
    this._events = [];
    return e;
  }

  syncGraphics(r) {
    const sim = this.sim;
    if (this._seenStage !== sim.stage) {
      this._seenStage = sim.stage;
      r.setStage(sim.stage, sim.unlockedRect());
    }
    if (this._seenRoadVersion !== sim.roadVersion) {
      this._seenRoadVersion = sim.roadVersion;
      r.setRoads(sim.roads);
    }
    if (this._seenBuildVersion !== sim.buildingVersion) {
      this._seenBuildVersion = sim.buildingVersion;
      r.setBuildings(sim.buildings);
    }
    this._lightTimer -= 1 / 60;
    if (this._lightTimer <= 0) {
      this._lightTimer = 0.5;
      r.setLights(sim.lights);
    }
  }

  getCars() {
    const out = this._cars;
    out.length = 0;
    for (const c of this.sim.cars) if (!c.dead) out.push(c);
    return out;
  }

  action(action) {
    const sim = this.sim;
    if (sim.gameOver) return { ok: false, reason: 'The city is gridlocked' };
    let res;
    if (action.kind === 'road') res = sim.placeRoad(action.x, action.y, action.type);
    else if (action.kind === 'bulldoze') res = sim.bulldoze(action.x, action.y);
    else if (action.kind === 'light') res = sim.placeLight(action.x, action.y);
    else if (action.kind === 'unlight') res = sim.removeLight(action.x, action.y);
    else res = { ok: false, reason: 'Unknown action' };
    return res;
  }

  canPreview(x, y, tool, roadType) {
    const sim = this.sim;
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return false;
    if (tool === 'bulldoze') return sim.roads[y * GRID + x] > 0;
    if (tool === 'light') return sim.canPlaceLight(x, y).ok;
    if (tool === 'unlight') return sim.lights.has(y * GRID + x);
    if (tool === 'road') return sim.canPlaceRoad(x, y, roadType).ok;
    return false;
  }

  getUnlockedRect() { return this.sim.unlockedRect(); }
  getUnlockedRoadTypes() { return this.sim.unlockedRoadTypes(); }
  hasLights() { return this.sim.hasLightsUnlocked(); }
  stageInfo() { return this.sim.stageInfo(); }
  unlockedRoadCells() {
    let n = 0;
    for (let i = 0; i < this.sim.roads.length; i++) if (this.sim.roads[i]) n++;
    return n;
  }
  restart() {
    const seed = (Math.random() * 0xffffffff) >>> 0;
    this.sim = new Sim({ seed, difficulty: this.sim.difficultyKey, sandbox: this.sim.sandbox });
    this.acc = 0;
    this._seenStage = 0;
    this._seenRoadVersion = -1;
    this._seenBuildVersion = -1;
    this._events = [];
    this.players[0].roadsBuilt = 0;
  }
}

export class MpSession {
  constructor({ net, code, localId, name, players = [], speed = 1, difficulty = 'normal', sandbox = false }) {
    this.mode = 'mp';
    this.net = net;
    this.roomCode = code;
    this.localId = localId;
    this.name = name;
    this.players = players;
    this.speed = speed;
    this.paused = false;
    this.difficulty = difficulty;
    this.sandbox = sandbox;
    this.roads = new Uint8Array(GRID * GRID);
    this.buildingMap = new Map();
    this.buildingList = [];
    this.lights = new Map();
    this.buildingsDirty = true;
    this.carsView = new CarsView();
    this.money = 0;
    this.stage = 1;
    this.deliveries = 0;
    this.jam = 0;
    this.gameOver = false;
    this.gameOverReason = '';
    this.time = 0;
    this._seenStage = 0;
    this._events = [];
    this._lastStageUnlock = null;
  }

  get buildings() { return this.buildingList; }

  applyGame(msg) {
    const st = msg.state;
    this.roads = decodeRoads(st.roads);
    this.buildingMap.clear();
    for (const b of st.buildings) this.buildingMap.set(b.id, b);
    this._rebuildBuildingList();
    this.lights = new Map(st.lights || []);
    this.money = st.money;
    this.stage = st.stage;
    this.deliveries = st.deliveries;
    this.jam = st.jam;
    this.speed = msg.speed ?? this.speed;
    this.difficulty = msg.difficulty ?? this.difficulty;
    this.sandbox = !!msg.sandbox;
    this.gameOver = !!msg.gameOver;
    if (msg.players) this.players = msg.players;
    this._seenStage = 0;
    this._graphicsVersion = (this._graphicsVersion || 0) + 1;
    this.roadsDirty = true;
    return this;
  }

  _rebuildBuildingList() {
    this.buildingList = [...this.buildingMap.values()];
    this.buildingsDirty = true;
  }

  applyPatch(p) {
    if (p.roads) {
      for (const [x, y, t] of p.roads) this.roads[y * GRID + x] = t;
      this.roadsDirty = true;
    }
    if (p.bld) {
      let changed = false;
      for (const b of p.bld.added || []) { this.buildingMap.set(b.id, b); changed = true; }
      for (const id of p.bld.removed || []) { this.buildingMap.delete(id); changed = true; }
      for (const [id, waiting, connected] of p.bld.status || []) {
        const b = this.buildingMap.get(id);
        if (b) {
          if (b.waiting !== waiting || !!b.connected !== !!connected) {
            b.waiting = waiting;
            b.connected = !!connected;
            changed = true;
          }
        }
      }
      if (changed) this._rebuildBuildingList();
    }
    if (p.lights) {
      this.lights = new Map(p.lights);
      this.lightsDirty = true;
    }
    if (typeof p.money === 'number') this.money = p.money;
    if (typeof p.stage === 'number' && p.stage !== this.stage) {
      this.stage = p.stage;
      this.stageDirty = true;
    }
    if (typeof p.deliveries === 'number') this.deliveries = p.deliveries;
    if (typeof p.jam === 'number') this.jam = p.jam;
    if (typeof p.time === 'number') this.time = p.time;
    if (p.over) this.gameOver = true;
    if (p.cars) this.carsView.onSnapshot(p.cars);
  }

  update(dt) {
    this.carsView.interpolate(dt);
  }

  takeEvents() {
    if (!this._events.length) return [];
    const e = this._events;
    this._events = [];
    return e;
  }

  syncGraphics(r) {
    if (this.stageDirty || this._seenStage !== this.stage) {
      this.stageDirty = false;
      this._seenStage = this.stage;
      r.setStage(this.stage, this.getUnlockedRect());
    }
    if (this.roadsDirty) {
      this.roadsDirty = false;
      r.setRoads(this.roads);
    }
    if (this.buildingsDirty) {
      this.buildingsDirty = false;
      r.setBuildings(this.buildingList);
    }
    if (this.lightsDirty) {
      this.lightsDirty = false;
      r.setLights(this.lights);
    }
  }

  getCars() { return this.carsView.list; }

  action(action) {
    this.net.send({ t: 'action', action });
    return { ok: true, pending: true };
  }

  canPreview(x, y, tool, roadType) {
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return false;
    const i = y * GRID + x;
    if (tool === 'bulldoze') return this.roads[i] > 0;
    if (tool === 'light') {
      if (this.stage < 4 || !this.roads[i] || this.lights.has(i)) return false;
      return this._degree(i) >= 3;
    }
    if (tool === 'unlight') return this.lights.has(i);
    if (tool === 'road') {
      if (!ROAD_TYPES[roadType]) return false;
      if (this.stage < ROAD_TYPES[roadType].unlockStage) return false;
      const rect = this.getUnlockedRect();
      if (x < rect.x0 || y < rect.y0 || x >= rect.x1 || y >= rect.y1) return false;
      if (this.roads[i] === roadType) return false;
      for (const b of this.buildingMap.values()) {
        if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return false;
      }
      if (!this.sandbox && this.money < ROAD_TYPES[roadType].cost) return false;
      return true;
    }
    return false;
  }

  _degree(i) {
    const x = i % GRID, y = (i / GRID) | 0;
    let d = 0;
    if (x > 0 && this.roads[i - 1]) d++;
    if (x < GRID - 1 && this.roads[i + 1]) d++;
    if (y > 0 && this.roads[i - GRID]) d++;
    if (y < GRID - 1 && this.roads[i + GRID]) d++;
    return d;
  }

  getUnlockedRect() {
    const s = STAGES[Math.min(this.stage, MAX_STAGE) - 1];
    const r = s.radius;
    return { x0: GRID / 2 - r, y0: GRID / 2 - r, x1: GRID / 2 + r, y1: GRID / 2 + r };
  }

  getUnlockedRoadTypes() {
    return ROAD_TYPES.filter((t) => t && t.unlockStage <= this.stage).map((t) => t.id);
  }

  hasLights() { return this.stage >= 4; }
  stageInfo() {
    return STAGES[Math.min(this.stage, MAX_STAGE) - 1];
  }

  unlockedRoadCells() {
    let n = 0;
    for (let i = 0; i < this.roads.length; i++) if (this.roads[i]) n++;
    return n;
  }

  setPlayers(players) { this.players = players; }
}

export function nextStageInfo(stage) {
  const cur = STAGES[Math.min(stage, MAX_STAGE) - 1];
  const next = STAGES[Math.min(stage, MAX_STAGE)];
  return { cur, next, maxed: stage >= MAX_STAGE };
}

export { PLAYER_COLORS, DIFFICULTIES, ROAD_TYPES, STAGES, MAX_STAGE, cellX, cellY };
