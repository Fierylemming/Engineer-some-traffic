// Deterministic traffic-city simulation shared by the browser (solo play) and the
// Node server (authoritative multiplayer). No DOM, no three.js — pure logic.
//
// Model overview
// --------------
// * The city is a GRID x GRID lattice. A cell is either empty, a building, or a road.
// * Roads are two-lane, right-hand traffic. A car drives cell to cell along a smooth
//   quadratic Bézier through each cell, offset to the right-hand lane.
// * Each car occupies one cell at a time. Entering a cell requires that no conflicting
//   traversal is inside it, which naturally produces queuing, blocked intersections and
//   gridlock. Opposite-direction straight traffic may share a cell.
// * Buildings appear on their own, generate trips to other connected buildings, and pay
//   on delivery. If a building has no adjacent road, it is disconnected and produces
//   nothing until you reach it.

import {
  GRID, HALF, START_MONEY, MAX_CARS, MAX_BUILDINGS, ROAD_TYPES, BUILDING_TYPES, BUILDING_KINDS,
  STAGES, DIFFICULTIES, deliveryIncome,
} from './config.js';

const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
const DIRS = 4;

export const idx = (x, y) => y * GRID + x;
export const cellX = (i) => i % GRID;
export const cellY = (i) => (i / GRID) | 0;
export const cellCX = (i) => (i % GRID) + 0.5;
export const cellCZ = (i) => ((i / GRID) | 0) + 0.5;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Right-hand side vector for a cardinal direction (x, z).
const rightX = (d) => -DZ[d];
const rightZ = (d) => DX[d];

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

class MinHeap {
  constructor() { this.nodes = []; this.costs = []; }
  get size() { return this.nodes.length; }
  clear() { this.nodes.length = 0; this.costs.length = 0; }
  push(node, cost) {
    const n = this.nodes, c = this.costs;
    n.push(node); c.push(cost);
    let i = n.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (c[p] <= c[i]) break;
      [n[p], n[i]] = [n[i], n[p]];
      [c[p], c[i]] = [c[i], c[p]];
      i = p;
    }
  }
  pop() {
    const n = this.nodes, c = this.costs;
    const top = n[0];
    const lastN = n.pop(), lastC = c.pop();
    if (n.length) {
      n[0] = lastN; c[0] = lastC;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let best = i;
        if (l < n.length && c[l] < c[best]) best = l;
        if (r < n.length && c[r] < c[best]) best = r;
        if (best === i) break;
        [n[best], n[i]] = [n[i], n[best]];
        [c[best], c[i]] = [c[i], c[best]];
        i = best;
      }
    }
    return top;
  }
}

export function bytesToBase64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  }
  return btoa(s);
}

export function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeRoads(roads) {
  const out = [];
  let i = 0;
  while (i < roads.length) {
    const v = roads[i];
    let run = 1;
    while (i + run < roads.length && roads[i + run] === v && run < 255) run++;
    out.push(v, run);
    i += run;
  }
  return bytesToBase64(Uint8Array.from(out));
}

export function decodeRoads(b64) {
  const bytes = base64ToBytes(b64);
  const roads = new Uint8Array(GRID * GRID);
  let p = 0;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const v = bytes[i], run = bytes[i + 1];
    if (v) roads.fill(v, p, Math.min(roads.length, p + run));
    p += run;
  }
  return roads;
}

const BUILDING_PALETTE = [
  '#d8d3c7', '#cfd6dc', '#e0c9a6', '#c7cbd1', '#d9b8a5',
  '#bfc9b2', '#d6c4d8', '#c9c1b1', '#b9c6cf', '#dcc9b0',
];

let CAR_SEQ = 1;

export class Sim {
  constructor({ seed = 12345, difficulty = 'normal', sandbox = false } = {}) {
    this.seed = seed >>> 0;
    this.rng = mulberry32(this.seed);
    this.difficultyKey = DIFFICULTIES[difficulty] ? difficulty : 'normal';
    this.difficulty = DIFFICULTIES[this.difficultyKey];
    this.sandbox = !!sandbox;

    const n = GRID * GRID;
    this.roads = new Uint8Array(n);
    this.bldAt = new Int16Array(n).fill(-1);
    /** @type {Map<number, {phase:number, t:number}>} */
    this.lights = new Map();

    /** @type {object[]} */
    this.buildings = [];
    /** @type {object[]} */
    this.cars = [];
    this.buckets = new Map();

    this.money = this.sandbox ? 999999 : START_MONEY;
    this.stage = 1;
    this.deliveries = 0;
    this.time = 0;
    this.gameOver = false;
    this.gameOverReason = '';
    this.jam = 0;
    this.flow = 1;
    this.jamTimer = 0;
    this.stuckCount = 0;
    this.nextCarId = CAR_SEQ;
    this.nextBldId = 1;
    this.spawnTimer = 2.5;
    this.roadVersion = 1;
    this.dirtyRoads = new Set();
    this.dirtyLights = true;
    this.events = [];
    this.releaseCursor = 0;
    this.buildingVersion = 1;

    // additive tracks for network diffs
    this.addedBuildings = [];
    this.removedBuildingIds = [];
    this.buildingStatusDirty = new Set();

    // scratch for pathfinding
    this._g = null; this._parent = null; this._hin = null; this._closed = null;
    this._heap = new MinHeap();

    this._seedCity();
  }

  // ---------------------------------------------------------------- geometry

  stageInfo() { return STAGES[this.stage - 1] || STAGES[STAGES.length - 1]; }

  stageRadius() { return this.stageInfo().radius; }

  isUnlocked(x, y) {
    const r = this.stageRadius();
    return x >= HALF - r && x < HALF + r && y >= HALF - r && y < HALF + r;
  }

  unlockedRect() {
    const r = this.stageRadius();
    return { x0: HALF - r, y0: HALF - r, x1: HALF + r, y1: HALF + r };
  }

  unlockedForStage(stage) {
    const r = (STAGES[stage - 1] || STAGES[STAGES.length - 1]).radius;
    return { x0: HALF - r, y0: HALF - r, x1: HALF + r, y1: HALF + r };
  }

  unlockedRoadTypes() {
    return ROAD_TYPES.filter((t) => t && t.unlockStage <= this.stage).map((t) => t.id);
  }

  hasLightsUnlocked() { return this.stage >= 4; }

  roadCost(typeId) { return this.sandbox ? 0 : (ROAD_TYPES[typeId]?.cost ?? 0); }

  // ------------------------------------------------------------------ setup

  _seedCity() {
    // A short starter road through the middle of the map so the first buildings
    // have something to latch onto.
    const c = HALF;
    for (let x = c - 4; x <= c + 4; x++) this._setRoad(x, c, 2);
    for (let y = c - 3; y <= c + 3; y++) this._setRoad(c, y, 2);
    this._recomputeAccess();
    this.roadVersion++;
    // a few buildings already waiting for a road — the opening objective
    for (let i = 0; i < 4; i++) this.trySpawnBuilding();
  }

  _setRoad(x, y, type) {
    const i = idx(x, y);
    this.roads[i] = type;
    this.bldAt[i] = -1;
    this.dirtyRoads.add(i);
  }

  // ------------------------------------------------------------------ roads

  canPlaceRoad(x, y, type) {
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return { ok: false, reason: 'Out of bounds' };
    if (!ROAD_TYPES[type]) return { ok: false, reason: 'Unknown road type' };
    if (!this.isUnlocked(x, y)) return { ok: false, reason: 'Outside your city limits' };
    if (this.stage < ROAD_TYPES[type].unlockStage) return { ok: false, reason: `${ROAD_TYPES[type].name} is locked` };
    const i = idx(x, y);
    if (this.bldAt[i] !== -1) return { ok: false, reason: 'A building is in the way' };
    if (this.roads[i] === type) return { ok: false, reason: 'Already built' };
    const cost = this.roadCost(type);
    if (this.money < cost) return { ok: false, reason: 'Not enough money' };
    return { ok: true, cost, replacing: this.roads[i] };
  }

  placeRoad(x, y, type) {
    const check = this.canPlaceRoad(x, y, type);
    if (!check.ok) return check;
    const i = idx(x, y);
    const prev = this.roads[i];
    this.money -= check.cost;
    this.roads[i] = type;
    this.dirtyRoads.add(i);
    if (this.lights.has(i) && this._degree(i) < 3) this.lights.delete(i);
    this.roadVersion++;
    this._recomputeAccess();
    return { ok: true, cost: check.cost, prev, cell: i };
  }

  canBulldoze(x, y) {
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return false;
    const i = idx(x, y);
    if (!this.roads[i]) return false;
    if (!this.isUnlocked(x, y)) return false;
    return true;
  }

  bulldoze(x, y) {
    if (!this.canBulldoze(x, y)) return { ok: false, reason: 'Nothing to remove' };
    const i = idx(x, y);
    const prev = this.roads[i];
    const refund = this.sandbox ? 0 : Math.round(ROAD_TYPES[prev].cost * 0.4);
    this.money += refund;
    this.roads[i] = 0;
    this.lights.delete(i);
    this.dirtyRoads.add(i);
    this.roadVersion++;
    this._recomputeAccess();
    return { ok: true, refund, prev, cell: i };
  }

  _degree(i) {
    const x = cellX(i), y = cellY(i);
    let d = 0;
    for (let k = 0; k < DIRS; k++) {
      const nx = x + DX[k], ny = y + DZ[k];
      if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
      if (this.roads[idx(nx, ny)]) d++;
    }
    return d;
  }

  canPlaceLight(x, y) {
    if (!this.hasLightsUnlocked()) return { ok: false, reason: 'Traffic lights unlock at stage 4' };
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return { ok: false, reason: 'Out of bounds' };
    const i = idx(x, y);
    if (!this.roads[i]) return { ok: false, reason: 'Place a light on a junction' };
    if (this._degree(i) < 3) return { ok: false, reason: 'Needs a 3 or 4 way junction' };
    if (this.lights.has(i)) return { ok: false, reason: 'Already has a light' };
    return { ok: true };
  }

  placeLight(x, y) {
    const check = this.canPlaceLight(x, y);
    if (!check.ok) return check;
    const i = idx(x, y);
    const cost = this.sandbox ? 0 : 35;
    if (this.money < cost) return { ok: false, reason: 'Not enough money' };
    this.money -= cost;
    this.lights.set(i, { phase: 0, t: 0 });
    this.dirtyLights = true;
    return { ok: true, cost, cell: i };
  }

  removeLight(x, y) {
    const i = idx(x, y);
    if (!this.lights.has(i)) return { ok: false, reason: 'No light here' };
    this.lights.delete(i);
    if (!this.sandbox) this.money += 15;
    this.dirtyLights = true;
    return { ok: true };
  }

  // -------------------------------------------------------------- buildings

  _recomputeAccess() {
    for (const b of this.buildings) this._recomputeAccessFor(b);
  }

  _buildingKindForStage() {
    const pool = BUILDING_KINDS.filter((k) => BUILDING_TYPES[k].stage <= this.stage);
    let total = 0;
    for (const k of pool) total += BUILDING_TYPES[k].weight;
    let r = this.rng() * total;
    for (const k of pool) {
      r -= BUILDING_TYPES[k].weight;
      if (r <= 0) return k;
    }
    return pool[0];
  }

  _footprintFree(x, y, w, h) {
    if (x < 0 || y < 0 || x + w > GRID || y + h > GRID) return false;
    for (let yy = y - 1; yy <= y + h; yy++) {
      for (let xx = x - 1; xx <= x + w; xx++) {
        if (xx < 0 || yy < 0 || xx >= GRID || yy >= GRID) continue;
        const i = idx(xx, yy);
        const inside = xx >= x && xx < x + w && yy >= y && yy < y + h;
        if (this.bldAt[i] !== -1) return false;
        // roads may touch a building (that is how it connects) but not sit inside it
        if (inside && this.roads[i]) return false;
      }
    }
    return true;
  }

  trySpawnBuilding(forcedKind) {
    if (this.buildings.length >= MAX_BUILDINGS) return null;
    const r = this.stageRadius();
    const x0 = HALF - r, y0 = HALF - r;
    for (let attempt = 0; attempt < 40; attempt++) {
      const kind = forcedKind || this._buildingKindForStage();
      const t = BUILDING_TYPES[kind];
      const x = x0 + Math.floor(this.rng() * (r * 2 - t.w));
      const y = y0 + Math.floor(this.rng() * (r * 2 - t.h));
      if (!this._footprintFree(x, y, t.w, t.h)) continue;
      // avoid spawning right on the player's starter cross
      if (Math.abs(x + t.w / 2 - HALF) < 1.6 && Math.abs(y + t.h / 2 - HALF) < 1.6) continue;
      const b = {
        id: this.nextBldId++,
        kind,
        x, y, w: t.w, h: t.h,
        color: Math.floor(this.rng() * BUILDING_PALETTE.length),
        height: t.minH + this.rng() * (t.maxH - t.minH),
        timer: 2 + this.rng() * t.interval,
        interval: t.interval,
        value: t.value,
        waiting: 0,
        connected: false,
        entrances: [],
        trips: 0,
      };
      for (let yy = y; yy < y + t.h; yy++) {
        for (let xx = x; xx < x + t.w; xx++) this.bldAt[idx(xx, yy)] = b.id;
      }
      this.buildings.push(b);
      b.index = this.buildings.length - 1;
      this._recomputeAccessFor(b);
      this.addedBuildings.push(this.serializeBuilding(b));
      this.buildingVersion++;
      this.events.push({ type: 'building', x: x + t.w / 2, z: y + t.h / 2 });
      return b;
    }
    return null;
  }

  _recomputeAccessFor(b) {
    const entrances = [];
    for (let x = b.x - 1; x <= b.x + b.w; x++) {
      for (let y = b.y - 1; y <= b.y + b.h; y++) {
        const onRing = (x === b.x - 1 || x === b.x + b.w || y === b.y - 1 || y === b.y + b.h);
        const insideX = x >= b.x && x < b.x + b.w;
        const insideY = y >= b.y && y < b.y + b.h;
        if (!onRing || (insideX && insideY)) continue;
        if (x < 0 || y < 0 || x >= GRID || y >= GRID) continue;
        const i = idx(x, y);
        if (!this.roads[i]) continue;
        let d;
        if (x === b.x - 1 && insideY) d = 3;
        else if (x === b.x + b.w && insideY) d = 1;
        else if (y === b.y - 1 && insideX) d = 0;
        else if (y === b.y + b.h && insideX) d = 2;
        else continue; // corner cells don't count as access
        let dx, dz;
        if (d === 3) { dx = b.x; dz = y + 0.5; }
        else if (d === 1) { dx = b.x + b.w; dz = y + 0.5; }
        else if (d === 0) { dx = x + 0.5; dz = b.y; }
        else { dx = x + 0.5; dz = b.y + b.h; }
        entrances.push({ cell: i, d, x: dx, z: dz });
      }
    }
    b.entrances = entrances;
    const connected = entrances.length > 0;
    if (connected !== b.connected) {
      b.connected = connected;
      this.buildingStatusDirty.add(b.id);
	    this.buildingVersion++;
    }
  }

  serializeBuilding(b) {
    return {
      id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, kind: b.kind,
      color: b.color, height: Math.round(b.height * 100) / 100,
      waiting: b.waiting, connected: b.connected,
    };
  }

  // -------------------------------------------------------------- pathfinding

  _astar(from, to) {
    if (from === to) return [from];
    if (!this.roads[from] || !this.roads[to]) return null;
    const size = GRID * GRID;
    if (!this._g) {
      this._g = new Float32Array(size);
      this._parent = new Int32Array(size);
      this._hin = new Int8Array(size);
      this._closed = new Uint8Array(size);
    }
    const g = this._g, parent = this._parent, closed = this._closed;
    g.fill(Infinity); closed.fill(0); parent.fill(-1);
    this._hin.fill(-1);
    const heap = this._heap;
    heap.clear();
    const tx = cellX(to), ty = cellY(to);
    const h = (i) => (Math.abs(cellX(i) - tx) + Math.abs(cellY(i) - ty)) / 9.2;
    g[from] = 0;
    heap.push(from, h(from));
    let guard = 0;
    while (heap.size > 0 && guard++ < 20000) {
      const cur = heap.pop();
      if (cur === to) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cellX(cur), cy = cellY(cur);
      const curDir = this._hin[cur];
      const gcur = g[cur];
      for (let d = 0; d < DIRS; d++) {
        const nx = cx + DX[d], ny = cy + DZ[d];
        if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
        const n = ny * GRID + nx;
        const rt = this.roads[n];
        if (!rt) continue;
        if (closed[n]) continue;
        let turn = 0;
        if (curDir >= 0 && curDir !== d) turn = curDir === ((d + 2) & 3) ? 20 : 0.85;
        const cost = gcur + 1 / ROAD_TYPES[rt].speed + turn;
        if (cost < g[n]) {
          g[n] = cost; parent[n] = cur; this._hin[n] = d;
          heap.push(n, cost + h(n));
        }
      }
    }
    if (!isFinite(g[to])) return null;
    const path = [];
    let c = to;
    let guard2 = 0;
    while (c !== -1 && guard2++ < 4000) { path.push(c); c = parent[c]; }
    path.reverse();
    return path.length > 1 ? path : null;
  }

  // ----------------------------------------------------------------- cars

  _makeSegment(p0x, p0z, d0, p2x, p2z, d2) {
    const d0x = DX[d0], d0z = DZ[d0];
    const d2x = DX[d2], d2z = DZ[d2];
    const cross = d0x * d2z - d0z * d2x;
    let p1x, p1z;
    if (Math.abs(cross) < 1e-6) {
      p1x = (p0x + p2x) / 2; p1z = (p0z + p2z) / 2;
    } else {
      const ex = p2x - p0x, ez = p2z - p0z;
      const t = clamp((ex * d2z - ez * d2x) / cross, 0, 2.5);
      p1x = p0x + d0x * t; p1z = p0z + d0z * t;
    }
    const N = 12;
    const xs = new Float32Array(N + 1);
    const zs = new Float32Array(N + 1);
    const cum = new Float32Array(N + 1);
    let len = 0;
    let px = p0x, pz = p0z;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const mt = 1 - t;
      const x = mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x;
      const z = mt * mt * p0z + 2 * mt * t * p1z + t * t * p2z;
      if (i > 0) len += Math.hypot(x - px, z - pz);
      xs[i] = x; zs[i] = z; cum[i] = len;
      px = x; pz = z;
    }
    return { xs, zs, cum, len: Math.max(len, 0.0001), n: N };
  }

  _segSample(seg, s, out) {
    const cum = seg.cum;
    const target = clamp(s, 0, seg.len);
    let i = 0;
    while (i < seg.n && cum[i + 1] < target) i++;
    const segLen = cum[i + 1] - cum[i];
    const f = segLen > 1e-6 ? (target - cum[i]) / segLen : 0;
    const x = seg.xs[i] + (seg.xs[i + 1] - seg.xs[i]) * f;
    const z = seg.zs[i] + (seg.zs[i + 1] - seg.zs[i]) * f;
    let dx = seg.xs[i + 1] - seg.xs[i];
    let dz = seg.zs[i + 1] - seg.zs[i];
    const dl = Math.hypot(dx, dz) || 1;
    out.x = x; out.z = z; out.dx = dx / dl; out.dz = dz / dl;
    return out;
  }

  _startCell(car) {
    const cell = car.route[car.i];
    const rt = this.roads[cell];
    if (!rt) { car.dead = true; return; }
    const lane = ROAD_TYPES[rt].lane;
    const cx = cellCX(cell), cz = cellCZ(cell);
    let outDir;
    if (car.i + 1 < car.route.length) {
      outDir = this._dirBetween(cell, car.route[car.i + 1]);
    } else {
      outDir = car.inDir;
    }
    const ox = cx + DX[outDir] * 0.5 + rightX(outDir) * lane;
    const oz = cz + DZ[outDir] * 0.5 + rightZ(outDir) * lane;

    let inX, inZ;
    if (car.enterX !== undefined) {
      inX = car.enterX; inZ = car.enterZ;
      car.enterX = undefined; car.enterZ = undefined;
    } else {
      inX = cx - DX[car.inDir] * 0.5 + rightX(car.inDir) * lane;
      inZ = cz - DZ[car.inDir] * 0.5 + rightZ(car.inDir) * lane;
    }
    car.outDir = outDir;
    car.curCell = cell;
    car.seg = this._makeSegment(inX, inZ, car.inDir, ox, oz, outDir);
    car.segStartX = inX; car.segStartZ = inZ;
    car.exitX = ox; car.exitZ = oz;
    car.turn = outDir !== car.inDir ? Math.abs(outDir - car.inDir) === 2 ? 1 : 0.62 : 1;
  }

  _dirBetween(a, b) {
    const ax = cellX(a), ay = cellY(a), bx = cellX(b), by = cellY(b);
    if (bx > ax) return 1;
    if (bx < ax) return 3;
    if (by > ay) return 2;
    return 0;
  }

  _laneOffset(cell) {
    const rt = this.roads[cell];
    return rt ? ROAD_TYPES[rt].lane : 0.18;
  }

  _entryPoint(cell, inDir) {
    const lane = this._laneOffset(cell);
    return {
      x: cellCX(cell) - DX[inDir] * 0.5 + rightX(inDir) * lane,
      z: cellCZ(cell) - DZ[inDir] * 0.5 + rightZ(inDir) * lane,
    };
  }

  _canEnterCell(cell, inDir, outDir, car = null) {
    const light = this.lights.get(cell);
    if (light) {
      const allRed = light.t > 10.5;
      if (allRed) return false;
      const vertical = inDir === 0 || inDir === 2;
      const green = light.phase === 0 ? vertical : !vertical;
      if (!green) {
        // right turns on red are allowed when the cell is empty — keeps cities moving
        const turnRight = ((inDir + 1) & 3) === outDir;
        if (!turnRight) return false;
      }
    }
    const list = this.buckets.get(cell);
    if (!list) return true;
    const entry = this._entryPoint(cell, inDir);
    const rx = rightX(inDir), rz = rightZ(inDir);
    for (const o of list) {
      if (o.dead) continue;
      const same = o.inDir === inDir && o.outDir === outDir;
      const opposite = o.inDir === ((inDir + 2) & 3) && o.outDir === ((outDir + 2) & 3);
      if (!same && !opposite) {
        // Crossing traffic may follow a car that is already leaving the cell, so
        // junctions behave like a pipeline instead of locking up for one car.
        const progress = o.seg ? o.s / o.seg.len : 0;
        // Two cars facing off inside each other's next cell would wait for ever.
        // After a long stall the lower id wins the stand-off deterministically.
        const standoff = car && car.stuck > 6 && o.stuck > 3 && car.id < o.id;
        if (progress < 0.5 && !standoff) return false;
      }
      const dx = o.x - entry.x, dz = o.z - entry.z;
      const fwd = dx * DX[inDir] + dz * DZ[inDir];
      const lat = dx * rx + dz * rz;
      if (Math.abs(lat) < 0.28 && fwd > -0.4 && fwd < 0.75) return false;
    }
    return true;
  }

  _spawnCar(fromB, toB) {
    if (!fromB.entrances.length || !toB.entrances.length) return false;
    const src = fromB.entrances[Math.floor(this.rng() * fromB.entrances.length)];
    const dst = toB.entrances[Math.floor(this.rng() * toB.entrances.length)];
    const route = this._astar(src.cell, dst.cell);
    if (!route) return false;

    const kindRoll = this.rng();
    const kind = fromB.kind === 'warehouse' || (toB.kind === 'warehouse' && kindRoll > 0.35) ? 'truck' : kindRoll > 0.82 ? 'van' : 'car';
    const car = {
      id: this.nextCarId++,
      kind,
      color: Math.floor(this.rng() * 10),
      fromBld: fromB.id,
      toBld: toB.id,
      route,
      i: 0,
      inDir: src.d, // travelling out of the building into the road cell
      curCell: route[0],
      outDir: src.d,
      seg: null,
      s: 0,
      v: 0,
      x: src.x, z: src.z, yaw: 0,
      enterX: src.x + rightX(src.d) * 0.06,
      enterZ: src.z + rightZ(src.d) * 0.06,
      destX: dst.x,
      destZ: dst.z,
      destDir: dst.d,
      distance: route.length,
      value: Math.max(3, Math.round(deliveryIncome(route.length, toB.value) * this.difficulty.incomeMul)),
      stuck: 0,
      age: 0,
      dead: false,
      arriving: false,
    };
    // vehicles entering the network must have a clear entry
    if (!this._canEnterCell(car.curCell, car.inDir, car.outDir, car)) return false;
    this._startCell(car);
    if (car.dead) return false;
    const p = this._segSample(car.seg, 0, { x: 0, z: 0, dx: 0, dz: 0 });
    car.x = p.x; car.z = p.z; car.yaw = Math.atan2(p.dx, p.dz);
    this.cars.push(car);
    this.bucketsAdd(car, car.curCell);
    return true;
  }

  bucketsAdd(car, cell) {
    let list = this.buckets.get(cell);
    if (!list) { list = []; this.buckets.set(cell, list); }
    list.push(car);
  }

  _gapAhead(car) {
    const tan = this._segSample(car.seg, car.s, { x: 0, z: 0, dx: 0, dz: 0 });
    const fx = tan.dx, fz = tan.dz;
    const rx = -fz, rz = fx;
    let best = Infinity;
    const cells = [car.curCell];
    if (car.i + 1 < car.route.length) cells.push(car.route[car.i + 1]);
    if (car.i + 2 < car.route.length) cells.push(car.route[car.i + 2]);
    for (const c of cells) {
      const list = this.buckets.get(c);
      if (!list) continue;
      for (const o of list) {
        if (o === car || o.dead) continue;
        // oncoming traffic is in its own lane — never brake for it
        const odot = Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz;
        if (odot < -0.25) continue;
        const dx = o.x - car.x, dz = o.z - car.z;
        const fwd = dx * fx + dz * fz;
        const lat = dx * rx + dz * rz;
        if (fwd > 0.02 && fwd < 2.4 && Math.abs(lat) < 0.33 && fwd < best) best = fwd;
      }
    }
    return best;
  }

  _advanceCell(car) {
    // Called when the current cell traversal is complete. Returns false when the
    // next cell refuses entry (the car waits at the stop line).
    if (car.i + 1 >= car.route.length) {
      if (!car.arriving) {
        car.arriving = true;
        car.seg = this._makeSegment(
          car.exitX, car.exitZ, car.outDir,
          car.destX, car.destZ, (car.destDir + 2) & 3
        );
        car.s = 0;
        return true;
      }
      car.dead = true;
      car.delivered = true;
      return true;
    }
    const next = car.route[car.i + 1];
    const inDir = car.outDir;
    const after = car.i + 2 < car.route.length ? this._dirBetween(next, car.route[car.i + 2]) : inDir;
    if (!this._canEnterCell(next, inDir, after, car)) return false;
    car.i++;
    car.inDir = inDir;
    const entry = this._entryPoint(next, inDir);
    car.enterX = entry.x;
    car.enterZ = entry.z;
    this._startCell(car);
    if (car.dead) return true;
    this.bucketsAdd(car, car.curCell);
    return true;
  }

  _updateCar(car, dt) {
    if (car.dead) return;
    if (car.stuck > 0 && car.v > 0.7) car.stuck = 0;

    // route invalidation after road edits
    if (car.routeVersion !== this.roadVersion) {
      car.routeVersion = this.roadVersion;
      if (!this.roads[car.curCell]) { car.dead = true; return; }
      const destCell = car.route[car.route.length - 1];
      const tail = this._astar(car.curCell, destCell);
      if (!tail) {
        const src = this.buildings.find((b) => b.id === car.fromBld);
        const alt = src && src.entrances.length ? src.entrances[0] : null;
        const back = alt ? this._astar(car.curCell, alt.cell) : null;
        if (back) {
          car.route = back;
          car.destX = alt.x; car.destZ = alt.z; car.destDir = alt.d;
          car.value = 2;
        } else {
          car.dead = true;
          return;
        }
      } else {
        car.route = tail;
      }
      car.i = 0;
      car.arriving = false;
      car.enterX = car.x;
      car.enterZ = car.z;
      car.s = 0;
      this._startCell(car);
      if (car.dead) return;
    }

    const rt = ROAD_TYPES[this.roads[car.curCell] || 1];
    const kindMul = car.kind === 'truck' ? 0.82 : car.kind === 'van' ? 0.92 : 1;
    const freeSpeed = Math.max(1.2, rt.speed * car.turn * kindMul);

    // car-following
    const gap = this._gapAhead(car);
    const v0 = car.v;
    const sStar = 0.62 + v0 * 0.42;
    let a;
    if (isFinite(gap)) {
      const ratio = sStar / Math.max(gap - 0.32, 0.08);
      a = Math.min(2.6, freeSpeed * (1 - Math.pow(v0 / freeSpeed, 4) - ratio * ratio));
    } else {
      a = Math.min(2.6, 2.6 * (1 - Math.pow(v0 / freeSpeed, 4)));
    }
    a = clamp(a, -16, 2.6);

    const remaining = car.seg.len - car.s;
    let canAdvance = true;
    if (remaining < 0.62 && !car.arriving && car.i + 1 < car.route.length) {
      const next = car.route[car.i + 1];
      const after = car.i + 2 < car.route.length ? this._dirBetween(next, car.route[car.i + 2]) : car.outDir;
      canAdvance = this._canEnterCell(next, car.outDir, after, car);
    }

    car.v = clamp(v0 + a * dt, 0, freeSpeed);
    if (!canAdvance) {
      const room = Math.max(0, remaining - 0.03);
      const maxV = Math.sqrt(Math.max(0, 2 * 6 * room));
      if (car.v > maxV) car.v = maxV;
      if (remaining < 0.1) {
        car.v = 0;
        car.s = Math.max(0, car.seg.len - 0.02);
      }
    }
    car.s += car.v * dt;

    if (car.s >= car.seg.len) {
      const gateOpen = canAdvance || car.arriving || car.i + 1 >= car.route.length;
      if (gateOpen) {
        const overflow = car.s - car.seg.len;
        const ok = this._advanceCell(car);
        if (car.dead && !car.arriving) return;
        if (car.dead) return;
        if (ok) car.s = Math.min(overflow, Math.max(0, car.seg.len - 0.001));
        else { car.s = car.seg.len - 0.001; car.v = 0; }
      } else {
        car.s = car.seg.len - 0.001;
        car.v = 0;
      }
    }

    const p = this._segSample(car.seg, car.s, { x: 0, z: 0, dx: 0, dz: 0 });
    car.x = p.x; car.z = p.z;
    car.yaw = Math.atan2(p.dx, p.dz);

    if (car.v < 0.15) car.stuck += dt;
    else car.stuck = Math.max(0, car.stuck - dt * 2);
    car.age += dt;

    if (car.arriving && car.s >= car.seg.len - 0.03 && car.v < 0.5) {
      car.dead = true;
      car.delivered = true;
      return;
    }

    // escape hatch: after a very long stall the driver gives up and leaves, so a
    // deadlocked city can never stay frozen for ever
    if (car.stuck > 38) {
      car.dead = true;
      car.abandoned = true;
    }
  }

  // ------------------------------------------------------------------ update

  step(dt) {
    if (this.gameOver) return;
    this.time += dt;

    // traffic light phases
    for (const light of this.lights.values()) {
      light.t += dt;
      if (light.t >= 12) { light.t = 0; light.phase ^= 1; }
    }

    // buckets rebuilt each tick (cheap, keeps lookups O(neighbours))
    this.buckets.clear();
    for (const car of this.cars) {
      if (!car.dead) this.bucketsAdd(car, car.curCell);
    }

    // cars
    for (const car of this.cars) this._updateCar(car, dt);

    // deliveries / cleanup
    let delivered = 0;
    let moneyGain = 0;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i];
      if (!car.dead) continue;
      if (car.delivered) {
        delivered++;
        moneyGain += car.value;
        this.events.push({ type: 'delivery', x: car.x, z: car.z, amount: car.value });
        const b = this.buildings.find((bb) => bb.id === car.toBld);
        if (b) b.deliveredCount = (b.deliveredCount || 0) + 1;
      }
      if (!car.dead) continue;
      const last = this.cars.pop();
      if (i < this.cars.length) this.cars[i] = last;
    }
    if (delivered) {
      this.deliveries += delivered;
      this.money += moneyGain;
      this._checkStage();
    }

    // new buildings trickle in
    if (!this.gameOver) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const base = Math.max(1.0, 4.6 - this.stage * 0.36);
        this.spawnTimer = base * (1.3 + this.rng() * 1.1) / this.difficulty.spawnMul;
        this.trySpawnBuilding();
      }
    }

    // buildings queue trips, and release a limited number per tick so a big
    // city doesn't stall the simulation (each release runs a path search)
    const nb = this.buildings.length;
    for (const b of this.buildings) {
      b.timer -= dt;
      if (!b.connected) continue;
      if (b.timer <= 0) {
        b.timer = b.interval * 0.8 * (0.85 + this.rng() * 0.5) / (this.difficulty.spawnMul * (1 + (this.stage - 1) * 0.05));
        if (b.waiting < 4) b.waiting++;
        this.buildingStatusDirty.add(b.id);
      }
    }
    if (this.cars.length < MAX_CARS && nb > 0) {
      let released = 0;
      const tries = Math.min(12, nb);
      for (let k = 0; k < tries && released < 6; k++) {
        const b = this.buildings[(this.releaseCursor + k) % nb];
        if (b.waiting > 0 && b.connected && this._tryRelease(b)) released++;
      }
      this.releaseCursor = (this.releaseCursor + tries) % nb;
    }

    // congestion: a durable "stuck" share drives the fail state, while a
    // smoothed average speed ratio gives the HUD an early warning
    let stuck = 0;
    let ratio = 0;
    for (const car of this.cars) {
      if (car.stuck > 8) stuck++;
      const rt = ROAD_TYPES[this.roads[car.curCell] || 1];
      ratio += Math.min(1, car.v / (rt ? rt.speed : 5));
    }
    const n = this.cars.length;
    this.stuckCount = stuck;
    const avg = n ? ratio / n : 1;
    this.flow += (avg - this.flow) * Math.min(1, dt * 1.8);
    const stuckShare = n >= 8 ? stuck / n : 0;
    const flowWarn = Math.min(0.5, Math.max(0, 1 - this.flow) * 0.42);
    this.jam = Math.max(stuckShare, flowWarn);

    // a young or tiny network is too noisy to fail on: give the player 90s and
    // at least 18 cars before gridlock can end the run (a total lock-up still can)
    const mature = this.time > 90 && n >= 18;
    const critical = stuckShare > 0.82;
    if (!this.sandbox && this.jam > this.difficulty.jamLimit && (mature || critical)) {
      this.jamTimer += dt;
      if (this.jamTimer > this.difficulty.jamTime) {
        this.gameOver = true;
        this.gameOverReason = 'The city gridlocked';
        this.events.push({ type: 'gameover' });
      }
    } else {
      this.jamTimer = Math.max(0, this.jamTimer - dt * 1.5);
    }
  }

  _tryRelease(b) {
    if (b.waiting <= 0 || !b.entrances.length) return false;
    if (this.cars.length >= MAX_CARS) return false;
    const others = this.buildings.filter((o) => o !== b && o.connected && o.id !== b.id);
    if (!others.length) return false;
    // prefer nearby destinations so early trips are short and profitable
    let dest = others[Math.floor(this.rng() * others.length)];
    if (this.rng() < 0.65) {
      let best = null, bestD = Infinity;
      for (let k = 0; k < 4; k++) {
        const o = others[Math.floor(this.rng() * others.length)];
        const d = Math.abs(o.x - b.x) + Math.abs(o.y - b.y);
        if (d < bestD) { bestD = d; best = o; }
      }
      if (best) dest = best;
    }
    if (this._spawnCar(b, dest)) {
      b.waiting--;
      b.trips++;
      b.timer = b.interval;
      this.buildingStatusDirty.add(b.id);
      return true;
    }
    return false;
  }

  _checkStage() {
    let target = this.stage;
    for (const s of STAGES) if (this.deliveries >= s.deliveries) target = Math.max(target, s.stage);
    if (target > this.stage) {
      this.stage = target;
      const unlock = ROAD_TYPES.filter((t) => t && t.unlockStage === this.stage).map((t) => t.name);
      if (this.stage === 4) unlock.push('Traffic lights');
      this.events.push({ type: 'stage', stage: this.stage, unlocks: unlock });
    }
  }

  // ------------------------------------------------------- network snapshot

  drainEvents() {
    if (!this.events.length) return [];
    const e = this.events;
    this.events = [];
    return e;
  }

  takeRoadChanges() {
    if (!this.dirtyRoads.size) return null;
    const list = [];
    for (const i of this.dirtyRoads) list.push([cellX(i), cellY(i), this.roads[i]]);
    this.dirtyRoads.clear();
    return list;
  }

  takeBuildingChanges() {
    const added = this.addedBuildings;
    const removed = this.removedBuildingIds;
    const status = [];
    for (const id of this.buildingStatusDirty) {
      const b = this.buildings.find((x) => x.id === id);
      if (b) status.push([id, b.waiting, b.connected ? 1 : 0]);
    }
    this.buildingStatusDirty.clear();
    if (!added.length && !removed.length && !status.length) return null;
    this.addedBuildings = [];
    this.removedBuildingIds = [];
    return { added: added.slice(), removed: removed.slice(), status };
  }

  serializeBuildingFull(b) { return this.serializeBuilding(b); }

  staticState() {
    return {
      roads: encodeRoads(this.roads),
      buildings: this.buildings.map((b) => this.serializeBuilding(b)),
      lights: [...this.lights.entries()].map(([cell, l]) => [cell, l.phase]),
      stage: this.stage,
      money: Math.round(this.money),
      deliveries: this.deliveries,
      jam: this.jam,
    };
  }

  carState() {
    const out = [];
    for (const c of this.cars) {
      if (c.dead) continue;
      out.push([c.id, Math.round(c.x * 100) / 100, Math.round(c.z * 100) / 100, Math.round(c.yaw * 100) / 100, c.kind === 'truck' ? 2 : c.kind === 'van' ? 1 : 0, c.color]);
    }
    return out;
  }
}
