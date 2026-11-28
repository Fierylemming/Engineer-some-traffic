import test from 'node:test';
import assert from 'node:assert/strict';
import { SoloSession, MpSession, CarsView } from '../public/js/session.js';
import { GRID, HALF } from '../public/shared/config.js';
import { encodeRoads } from '../public/shared/sim.js';

function fakeNet() {
  return { sent: [], send(m) { this.sent.push(m); return true; } };
}

test('solo session builds, pays and restarts', () => {
  const s = new SoloSession({ seed: 42, difficulty: 'relaxed', sandbox: false });
  const startMoney = s.money;
  const res = s.action({ kind: 'road', x: HALF + 2, y: HALF + 2, type: 2 });
  assert.ok(res.ok);
  assert.equal(s.sim.roads[(HALF + 2) * GRID + HALF + 2], 2);
  assert.ok(s.money < startMoney, 'road costs money');
  assert.equal(s.action({ kind: 'road', x: 2, y: 2, type: 2 }).ok, false, 'outside limits');
  assert.equal(s.canPreview(HALF + 2, HALF + 2, 'road', 2), false, 'already built');
  const before = s.sim;
  s.restart();
  assert.notEqual(s.sim, before);
  assert.equal(s.sim.stage, 1);
});

// walk outward from every unconnected building and lay dirt paths until we
// hit an existing road — the same thing a player does with the mouse
function hookUp(session) {
  let built = 0;
  for (const b of session.buildings) {
    if (b.connected || built > 60) continue;
    const starts = [
      [b.x + (b.w >> 1), b.y + b.h, 0, 1],
      [b.x + b.w, b.y + (b.h >> 1), 1, 0],
      [b.x + (b.w >> 1), b.y - 1, 0, -1],
      [b.x - 1, b.y + (b.h >> 1), -1, 0],
    ];
    for (const [sx, sy, dx, dy] of starts) {
      const path = [];
      let x = sx, y = sy, ok = false;
      for (let k = 0; k < 12; k++, x += dx, y += dy) {
        if (x < 1 || y < 1 || x >= GRID - 1 || y >= GRID - 1) break;
        if (session.sim.roads[y * GRID + x]) { ok = true; break; }
        path.push([x, y]);
      }
      if (!ok) continue;
      for (const [px, py] of path) { session.action({ kind: 'road', x: px, y: py, type: 1 }); built++; }
      break;
    }
  }
}

test('solo session runs traffic and reports cars', () => {
  const s = new SoloSession({ seed: 5, difficulty: 'relaxed', sandbox: true });
  for (let i = 0; i < 60 * 90; i++) {
    s.update(1 / 60);
    if (i % 300 === 0) hookUp(s);
  }
  assert.ok(s.buildings.length > 3);
  assert.ok(s.getCars().length > 0, 'cars are running');
  assert.ok(s.deliveries > 0, 'deliveries happen');
  const cars = s.getCars();
  assert.ok(cars.every((c) => Number.isFinite(c.x) && Number.isFinite(c.z)));
  assert.ok(cars.every((c) => c.x >= 0 && c.x <= GRID && Number.isFinite(c.yaw)));
});

test('mp session applies snapshots, deltas and interpolates cars', () => {
  const rooms = encodeRoads(new Uint8Array(GRID * GRID).fill(0));
  const net = fakeNet();
  const s = new MpSession({ net, code: 'ABCDE', localId: 'p1', name: 'Me', speed: 1 });
  s.applyGame({
    state: {
      roads: rooms,
      buildings: [{ id: 1, x: HALF, y: HALF, w: 1, h: 1, kind: 'house', color: 1, height: 1, waiting: 0, connected: true }],
      lights: [],
      money: 500, stage: 3, deliveries: 4, jam: 0.1,
    },
    speed: 2,
    difficulty: 'normal',
    sandbox: false,
  });
  assert.equal(s.stage, 3);
  assert.equal(s.buildings.length, 1);

  s.applyPatch({
    roads: [[HALF + 1, HALF + 1, 2]],
    bld: { added: [{ id: 2, x: HALF + 3, y: HALF + 3, w: 1, h: 1, kind: 'shop', color: 2, height: 1, waiting: 1, connected: true }], status: [[1, 2, 1]] },
    money: 480,
    stage: 4,
    deliveries: 5,
    jam: 0.2,
    cars: [[7, 10, 10, 0, 0, 3], [8, 12, 10, 1.5, 2, 4]],
  });
  assert.equal(s.roads[(HALF + 1) * GRID + HALF + 1], 2);
  assert.equal(s.buildings.length, 2);
  assert.equal(s.money, 480);
  assert.equal(s.stage, 4);
  assert.equal(s.buildings.find((b) => b.id === 1).waiting, 2);
  assert.equal(s.getCars().length, 2);
  const car = s.getCars()[0];
  const x0 = car.x;
  s.update(0.05);
  assert.ok(car.x >= x0 - 1e-6);
  // tap-to-build sends to the server
  s.action({ kind: 'road', x: 1, y: 1, type: 2 });
  assert.deepEqual(net.sent.at(-1), { t: 'action', action: { kind: 'road', x: 1, y: 1, type: 2 } });
  // preview validation mirrors the server rules
  assert.equal(s.canPreview(2, 2, 'road', 2), false, 'outside unlocked area at stage 4?');
  assert.equal(s.canPreview(HALF, HALF, 'road', 2), false, 'building in the way');
  assert.equal(s.canPreview(HALF + 1, HALF + 1, 'road', 2), false, 'already a road');
});

test('cars view interpolates between snapshots and drops stale cars', () => {
  const view = new CarsView();
  view.onSnapshot([[1, 0, 0, 0, 0, 0]]);
  assert.equal(view.list.length, 1);
  view.onSnapshot([[1, 10, 0, 0, 0, 0]]);
  view.interpolate(0.055);
  const c = view.list[0];
  assert.ok(c.x > 0 && c.x < 10, `interpolating (${c.x})`);
  view.interpolate(0.5);
  assert.ok(Math.abs(c.x - 10) < 1e-6, 'reaches the target');
  view.onSnapshot([[2, 4, 4, 0, 0, 0]]);
  assert.equal(view.list.length, 1);
  assert.equal(view.list[0].id, 2);
});
