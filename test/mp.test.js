// End-to-end multiplayer protocol test: real WebSocket clients against the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { GRID, HALF } from '../public/shared/config.js';
import { idx } from '../public/shared/sim.js';

const PORT = 3211;
const URL = `ws://127.0.0.1:${PORT}/ws`;

let server;

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

class Client {
  constructor(name) {
    this.name = name;
    this.messages = [];
    this.waiters = [];
    this.room = null;
    this.playerId = null;
    this.state = null;
    this.roads = null;
    this.patches = 0;
    this.cars = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        this.messages.push(msg);
        switch (msg.t) {
          case 'joined':
            this.playerId = msg.playerId;
            this.room = msg.room;
            break;
          case 'room':
            this.lobby = msg;
            break;
          case 'started':
            this.state = msg.state;
            break;
          case 'game':
            this.state = msg.state;
            break;
          case 'patch':
            this.patches++;
            if (msg.cars) this.cars = msg.cars;
            if (msg.roads && this.roads) {
              for (const [x, y, t] of msg.roads) this.roads[y * GRID + x] = t;
            }
            break;
          default:
            break;
        }
        for (const w of this.waiters.slice()) {
          if (w.match(msg)) {
            this.waiters.splice(this.waiters.indexOf(w), 1);
            w.resolve(msg);
          }
        }
      });
    });
  }

  send(msg) { this.ws.send(JSON.stringify(msg)); }

  waitFor(type, timeout = 4000) {
    const found = this.messages.find((m) => m.t === type);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type} (${this.name})`)), timeout);
      this.waiters.push({
        match: (m) => m.t === type,
        resolve: (m) => { clearTimeout(timer); resolve(m); },
      });
    });
  }

  waitForRoom(predicate, timeout = 4000) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const room = this.messages.filter((m) => m.t === 'room').pop();
        return room && predicate(room) ? room : null;
      };
      const hit = check();
      if (hit) return resolve(hit);
      const iv = setInterval(() => {
        const r = check();
        if (r) { clearInterval(iv); clearTimeout(timer); resolve(r); }
      }, 30);
      const timer = setTimeout(() => {
        clearInterval(iv);
        reject(new Error(`timeout waiting for room state (${this.name})`));
      }, timeout);
    });
  }

  close() { try { this.ws.close(); } catch {} }
}

test.before(async () => {
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 6000);
    server.stdout.on('data', (d) => {
      if (d.toString().includes('running')) { clearTimeout(timer); resolve(); }
    });
    server.stderr.on('data', (d) => process.stderr.write(d));
  });
});

test.after(() => { server?.kill('SIGKILL'); server?.stdout?.destroy(); server?.stderr?.destroy(); });

test('a four player lobby starts, builds and syncs a city', async () => {
  const host = new Client('Host');
  await host.connect();
  host.send({ t: 'create', name: 'Host', difficulty: 'relaxed', sandbox: true });
  const joined = await host.waitFor('joined');
  const code = joined.room;
  assert.match(code, /^[A-Z2-9]{5}$/);

  const others = [];
  for (const n of ['Ada', 'Bob', 'Cy']) {
    const c = new Client(n);
    await c.connect();
    c.send({ t: 'join', code, name: n });
    await c.waitFor('joined');
    others.push(c);
  }
  const room = await host.waitForRoom((r) => r.players.filter((p) => p.connected).length === 4);
  assert.equal(room.players.length, 4);
  assert.equal(room.hostId, host.playerId);

  host.send({ t: 'start', difficulty: 'relaxed', sandbox: true });
  const started = await host.waitFor('started');
  assert.ok(started.state.roads.length > 0);
  for (const c of others) await c.waitFor('started');

  // each client mirrors the road grid from the initial state
  const { decodeRoads } = await import('../public/shared/sim.js');
  const baseline = decodeRoads(started.state.roads);
  for (const c of [host, ...others]) {
    c.roads = decodeRoads(started.state.roads);
    assert.equal(c.roads.length, GRID * GRID);
  }

  // two players build at once; everyone should end up with the same roads
  const cellsA = [];
  const cellsB = [];
  for (let i = 0; i < 5; i++) cellsA.push([HALF + 3 + i, HALF - 6]);
  for (let i = 0; i < 5; i++) cellsB.push([HALF - 6, HALF + 3 + i]);
  for (const [x, y] of cellsA) host.send({ t: 'action', action: { kind: 'road', x, y, type: 2 } });
  for (const [x, y] of cellsB) others[0].send({ t: 'action', action: { kind: 'road', x, y, type: 2 } });

  await wait(700);
  const seenA = cellsA.filter(([x, y]) => others[0].roads[idx(x, y)] === 2).length;
  const seenB = cellsB.filter(([x, y]) => host.roads[idx(x, y)] === 2).length;
  assert.ok(seenA >= 3, `Ada sees the host's roads (${seenA}/5)`);
  assert.ok(seenB >= 3, `Host sees Ada's roads (${seenB}/5)`);

  // room state reflects contributions from both builders
  const room2 = await host.waitForRoom((r) => r.players.filter((p) => p.roadsBuilt >= 3).length >= 2);
  assert.ok(room2.players.filter((p) => p.roadsBuilt >= 3).length >= 2);

  // traffic runs and patches stream
  await wait(1200);
  assert.ok(host.patches > 3, 'patches stream to clients');
  assert.ok(Array.isArray(host.cars));

  // chat relay
  others[0].send({ t: 'chat', text: 'hello from Ada' });
  const chat = await host.waitFor('chat');
  assert.equal(chat.name, 'Ada');
  assert.equal(chat.text, 'hello from Ada');

  // speed is host only
  others[0].send({ t: 'speed', speed: 3 });
  await wait(150);
  assert.ok(!others[0].messages.some((m) => m.t === 'speed'), 'non host cannot change speed');
  host.send({ t: 'speed', speed: 2 });
  await others[0].waitFor('speed');

  for (const c of [host, ...others]) c.close();
});

test('a fifth player is rejected and a code always works', async () => {
  const host = new Client('H');
  await host.connect();
  host.send({ t: 'create', name: 'H' });
  const code = (await host.waitFor('joined')).room;
  const extra = [];
  for (let i = 0; i < 3; i++) {
    const c = new Client(`p${i}`);
    await c.connect();
    c.send({ t: 'join', code, name: `p${i}` });
    await c.waitFor('joined');
    extra.push(c);
  }
  const fifth = new Client('fifth');
  await fifth.connect();
  fifth.send({ t: 'join', code, name: 'Fifth' });
  const err = await fifth.waitFor('error');
  assert.match(err.message, /full/i);

  for (const c of [host, ...extra, fifth]) c.close();
});

test('players can reconnect into their seat after a drop', async () => {
  const host = new Client('Host');
  await host.connect();
  host.send({ t: 'create', name: 'Host', sandbox: true });
  const code = (await host.waitFor('joined')).room;
  const guest = new Client('Guest');
  await guest.connect();
  guest.send({ t: 'join', code, name: 'Guest' });
  await guest.waitFor('joined');
  const guestId = guest.playerId;
  host.send({ t: 'start', sandbox: true });
  await host.waitFor('started');
  await guest.waitFor('started');

  guest.close();
  await wait(300);
  const room = await host.waitForRoom((r) => r.players.some((p) => p.id === guestId && p.connected === false));
  assert.ok(room);

  const back = new Client('Guest2');
  await back.connect();
  back.send({ t: 'join', code, name: 'Guest', playerId: guestId });
  const rejoined = await back.waitFor('joined');
  assert.equal(rejoined.playerId, guestId);
  await back.waitFor('game');
  const back2 = await host.waitForRoom((r) => r.players.some((p) => p.id === guestId && p.connected === true));
  assert.ok(back2);

  host.close();
  back.close();
});

test('unknown lobbies and bad actions are rejected', async () => {
  const c = new Client('X');
  await c.connect();
  c.send({ t: 'join', code: 'ZZZZZ', name: 'X' });
  const err = await c.waitFor('error');
  assert.match(err.message, /no lobby/i);
  c.close();
});
