import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim, idx, cellX, cellY, encodeRoads, decodeRoads } from '../public/shared/sim.js';
import { GRID, ROAD_TYPES } from '../public/shared/config.js';

function connectAll(sim, type = 2) {
  // crude autoplayer: draw an L to the nearest existing road for every disconnected building
  for (const b of sim.buildings.filter((x) => !x.connected)) {
    const door = { x: b.x + Math.floor(b.w / 2), y: b.y + b.h };
    // walk down/right until we hit a road
    let x = door.x, y = door.y;
    for (let k = 0; k < 24; k++) {
      if (y < GRID && !sim.roads[idx(x, y)]) sim.placeRoad(x, y, type);
      if (sim.roads[idx(x, y)]) break;
      y++;
      if (y >= GRID) break;
    }
    y = Math.min(y, GRID - 1);
    for (let k = 0; k < 24; k++) {
      if (!sim.roads[idx(x, y)]) sim.placeRoad(x, y, type);
      if (sim.roads[idx(Math.min(x + 1, GRID - 1), y)]) break;
      x = Math.min(x + 1, GRID - 1);
    }
  }
}

test('roads can be built and bulldozed', () => {
  const sim = new Sim({ seed: 3, sandbox: true });
  const before = sim.money;
  assert.ok(sim.placeRoad(24, 24, 2).ok);
  assert.equal(sim.roads[idx(24, 24)], 2);
  assert.ok(sim.bulldoze(24, 24).ok);
  assert.equal(sim.roads[idx(24, 24)], 0);
  // cannot build outside the unlocked square
  assert.equal(sim.placeRoad(0, 0, 2).ok, false);
  assert.ok(sim.money >= before - 1000);
});

test('road encoding round-trips', () => {
  const sim = new Sim({ seed: 9 });
  for (let i = 0; i < 200; i++) sim.placeRoad(20 + (i % 9), 20 + ((i / 9) | 0), 2);
  const round = decodeRoads(encodeRoads(sim.roads));
  assert.deepEqual(Array.from(round), Array.from(sim.roads));
});

test('cars drive, deliver and pay', () => {
  const sim = new Sim({ seed: 11, sandbox: true, difficulty: 'relaxed' });
  const start = sim.money;
  for (let t = 0; t < 180; t++) {
    for (let i = 0; i < 30; i++) sim.step(1 / 30);
    if (t % 3 === 0) connectAll(sim);
  }
  assert.ok(sim.buildings.length > 5, 'buildings spawn');
  assert.ok(sim.deliveries > 10, `deliveries happened (got ${sim.deliveries})`);
  assert.ok(sim.money > start, 'deliveries pay');
  for (const c of sim.cars) {
    assert.ok(c.x > 0 && c.x < GRID && c.z > 0 && c.z < GRID, `car ${c.id} at ${c.x},${c.z}`);
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.z) && Number.isFinite(c.yaw));
  }
});

test('simulation stays fast with a busy city', () => {
  const sim = new Sim({ seed: 21, sandbox: true, difficulty: 'hard' });
  for (let t = 0; t < 120; t++) {
    for (let i = 0; i < 30; i++) sim.step(1 / 30);
    connectAll(sim);
  }
  const t0 = performance.now();
  for (let i = 0; i < 120; i++) sim.step(1 / 30);
  const ms = (performance.now() - t0) / 120;
  console.log(`step cost: ${ms.toFixed(3)} ms with ${sim.cars.length} cars, ${sim.buildings.length} buildings`);
  assert.ok(ms < 8, `step too slow: ${ms}ms`);
});

test('gridlock triggers game over in normal mode', () => {
  const sim = new Sim({ seed: 4, difficulty: 'hard' });
  // build one giant cul-de-sac so traffic can only crawl
  for (let x = 24; x < 32; x++) sim.placeRoad(x, 28, 2);
  for (let t = 0; t < 900; t++) {
    for (let i = 0; i < 30; i++) sim.step(1 / 30);
    if (sim.gameOver) break;
  }
  assert.ok(sim.gameOver, 'gridlock ends the run');
});

test('stage unlocks grow the map and the toolset', () => {
  const sim = new Sim({ seed: 2, sandbox: true });
  const r1 = sim.stageRadius();
  sim.deliveries = 400;
  sim._checkStage();
  assert.ok(sim.stage > 1);
  assert.ok(sim.stageRadius() > r1);
  sim.deliveries = 500;
  sim._checkStage();
  assert.ok(sim.unlockedRoadTypes().includes(4));
});
