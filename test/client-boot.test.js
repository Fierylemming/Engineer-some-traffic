// Boots the real client (public/js/main.js) inside a simulated browser — jsdom
// plus a fake WebGL2 context — and plays it: menu, solo build, HUD, bulldoze,
// pause, help, game over, restart, and a full multiplayer lobby round trip
// against the real server. This catches the runtime errors a rasteriser test
// can't see.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { bootClient, loadClient, clientForCell } from './helpers/fake-browser.js';
import { HALF, GRID } from '../public/shared/config.js';
import { hookUp } from './helpers/play.js';

const MP_PORT = 3344;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function roadCount(sim) {
  let n = 0;
  for (let i = 0; i < sim.roads.length; i++) if (sim.roads[i]) n++;
  return n;
}

async function waitFor(fn, label, { timeout = 6000, env, step = 3 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (fn()) return true;
    if (env) env.frames(step);
    await sleep(16);
  }
  throw new Error(`timed out waiting for ${label}`);
}

test('client boots into the menu with a live backdrop city', async () => {
  const env = bootClient();
  try {
    await loadClient('boot-menu');
    env.frames(4);
    const dbg = env.window.__taDebug;
    assert.ok(dbg, 'debug handle is exposed');
    assert.equal(dbg.app.screen, 'menu');
    assert.ok(!env.document.getElementById('screen-menu').classList.contains('hidden'), 'menu is visible');
    assert.ok(env.stats.draws > 0, 'renderer drew something');

    // the backdrop city spawns buildings by itself
    env.frames(120);
    assert.ok(dbg.app.backdrop, 'backdrop session exists');
    assert.ok(dbg.app.backdrop.sim.buildings.length > 0, 'backdrop city has buildings');
    assert.equal(dbg.app.backdrop.session ?? null, null);
    assert.equal(env.visible('hud'), false, 'hud hidden in the menu');
  } finally {
    env.restore();
  }
});

test('solo game: building, hud, tools, pause, game over and restart', async () => {
  const env = bootClient();
  try {
    await loadClient('boot-solo');
    env.frames(2);
    env.click('btn-solo');
    env.frames(10);

    const dbg = env.window.__taDebug;
    const app = dbg.app;
    assert.equal(app.screen, 'game');
    assert.equal(app.session.mode, 'solo');
    assert.ok(env.visible('hud'), 'hud visible in game');
    assert.equal(env.visible('chat-panel'), false, 'no chat panel in solo');
    // the first ever solo run explains the controls
    assert.ok(env.visible('overlay-help'), 'help shows on the first run');
    env.key('Escape');
    assert.ok(!env.visible('overlay-help'), 'and can be dismissed');
    assert.equal(env.textOf('stat-money'), '280', 'starting money shown');

    const before = roadCount(app.session.sim);
    const moneyBefore = app.session.money;

    // drag a straight road three cells long
    const from = clientForCell(env, 32.5, 26.5);
    const to = clientForCell(env, 32.5, 30.5);
    env.fire(env.canvas, 'pointerdown', from);
    env.fire(env.canvas, 'pointermove', to);
    env.frames(1);
    env.fire(env.canvas, 'pointerup', to);
    env.frames(12);

    const after = roadCount(app.session.sim);
    assert.ok(after > before, `roads were built (${before} -> ${after})`);
    assert.ok(app.session.money < moneyBefore, 'building costs money');
    assert.equal(env.textOf('stat-money'), String(app.session.money), 'hud money follows the session');

    // the sim advances and the hud tracks it
    const timeBefore = app.session.sim.time;
    env.frames(120);
    assert.ok(app.session.sim.time > timeBefore, 'simulation time advances');
    assert.equal(env.textOf('stat-stage'), String(app.session.stage));

    // bulldoze the last cell we built
    const sim = app.session.sim;
    let target = null;
    for (let i = 0; i < sim.roads.length; i++) if (sim.roads[i] === 2) { target = i; break; }
    assert.ok(target !== null, 'there is a street to remove');
    env.key('x');
    assert.equal(dbg.input.tool, 'bulldoze');
    const moneyBeforeDoze = app.session.money;
    const cell = { x: target % GRID, y: Math.floor(target / GRID) };
    const pt = clientForCell(env, cell.x + 0.5, cell.y + 0.5);
    env.fire(env.canvas, 'pointerdown', pt);
    env.frames(1);
    env.fire(env.canvas, 'pointerup', pt);
    env.frames(12);
    assert.equal(sim.roads[target], 0, 'that road is gone');
    assert.ok(app.session.money > moneyBeforeDoze, 'bulldozing refunds');

    // road tool keys switch the active tool
    env.key('2');
    assert.equal(dbg.input.tool, 'road');
    assert.equal(dbg.input.roadType, 2);

    // camera controls: wheel zooms, Q rotates, minimap click recentres
    const renderer = env.window.__taDebug.renderer;
    const viewBefore = renderer.viewSize;
    const wheel = new env.window.WheelEvent('wheel', { deltaY: -220, bubbles: true, cancelable: true });
    env.canvas.dispatchEvent(wheel);
    env.frames(6);
    assert.ok(renderer.viewSize < viewBefore, `wheel zooms in (${viewBefore} -> ${renderer.viewSize})`);
    const azBefore = renderer.azimuthTarget;
    env.key('q');
    assert.notEqual(renderer.azimuthTarget, azBefore, 'Q rotates the camera');
    const targetBefore = { x: renderer.target.x, z: renderer.target.z };
    env.rect('minimap', 220, 220);
    env.fire(env.rect('minimap'), 'click', { clientX: 20, clientY: 200 });
    assert.ok(renderer.target.x !== targetBefore.x || renderer.target.z !== targetBefore.z, 'minimap click moves the camera');
    env.window.dispatchEvent(new env.window.Event('resize'));
    env.frames(2);

    // a locked road type is refused, with a toast explaining why
    env.key('3');
    assert.equal(dbg.input.roadType, 2, 'a locked avenue cannot be selected');
    const toastText = env.document.getElementById('toasts').textContent;
    assert.ok(/unlock/i.test(toastText), `locked toast shown (${toastText.trim()})`);
    assert.ok(!app.session.sim.roads.includes(3), 'no avenue exists in a stage 1 city');
    env.key('2');

    // help overlay opens and closes
    env.key('h');
    assert.ok(env.visible('overlay-help'), 'help opens with H');
    env.key('Escape');
    assert.ok(!env.visible('overlay-help'), 'help closes with Escape');

    // pause toggles
    env.key(' ');
    assert.equal(app.session.paused, true);
    env.frames(4);
    assert.equal(env.textOf('pause-label'), 'Resume');
    env.key(' ');
    assert.equal(app.session.paused, false);

    // leaving the city returns to the menu
    env.key('h');
    env.click('btn-quit');
    env.frames(4);
    assert.equal(app.screen, 'menu');
    assert.equal(app.session, null);

    // start again and force a gridlock ending
    env.click('btn-solo');
    env.frames(4);
    const session2 = env.window.__taDebug.app.session;
    session2.sim.gameOver = true;
    session2.sim.gameOverReason = 'The city gridlocked';
    env.frames(3);
    assert.ok(env.visible('overlay-gameover'), 'game over overlay appears');
    assert.ok(env.textOf('gameover-sub').length > 0, 'game over has a reason');
    assert.ok(/\d/.test(env.textOf('gameover-stats')), 'game over shows stats');

    const beforeRestart = env.window.__taDebug.app.session.sim;
    env.click('btn-restart');
    env.frames(4);
    assert.notEqual(env.window.__taDebug.app.session.sim, beforeRestart, 'restart builds a new city');
    assert.ok(!env.visible('overlay-gameover'), 'overlay closes on restart');
    assert.equal(env.window.__taDebug.app.session.stage, 1);
  } finally {
    env.restore();
  }
});

test('a busy solo session runs for a minute without throwing', async () => {
  const env = bootClient();
  try {
    await loadClient('boot-long');
    env.frames(2);
    env.check('sandbox-toggle', true); // free roads, no gridlock: exercise the busy path
    env.click('btn-solo');
    env.frames(6);
    const app = env.window.__taDebug.app;

    // lay a lattice of streets and avenues around the crossroads, like a player
    const session = app.session;
    for (let x = HALF - 7; x <= HALF + 7; x++) {
      for (const y of [HALF - 5, HALF, HALF + 5]) {
        session.action({ kind: 'road', x, y, type: x % 4 === 0 ? 3 : 2 });
      }
    }
    for (let y = HALF - 7; y <= HALF + 7; y++) {
      for (const x of [HALF - 5, HALF, HALF + 5]) {
        session.action({ kind: 'road', x, y, type: 2 });
      }
    }
    env.frames(4);

    // lights on a couple of junctions
    session.action({ kind: 'light', x: HALF, y: HALF });
    session.action({ kind: 'light', x: HALF - 6, y: HALF });
    env.frames(4);

    const roads = session.sim.roads.reduce((n, v) => n + (v ? 1 : 0), 0);
    assert.ok(roads > 40, `lattice built (${roads} cells)`);

    // one minute of play: 3600 frames
    let error = null;
    let maxCars = 0;
    let sample = [];
    try {
      for (let i = 0; i < 3600; i += 60) {
        env.frames(60);
        if (i % 300 === 0) hookUp(session); // keep new buildings connected, like a player
        const live = session.getCars();
        if (live.length > maxCars) { maxCars = live.length; sample = live.map((c) => ({ ...c })); }
      }
    } catch (e) {
      error = e;
    }
    assert.equal(error, null, `no exceptions in the frame loop: ${error && error.message}`);

    assert.ok(session.deliveries > 20, `deliveries happened (${session.deliveries})`);
    assert.ok(session.stage > 1, `stage advanced (${session.stage})`);
    assert.ok(session.money > 0, 'the city is earning');
    assert.ok(maxCars > 0, 'cars shared the road');
    assert.ok(sample.every((c) => Number.isFinite(c.x) && Number.isFinite(c.z)), 'car positions are finite');
    assert.ok(sample.every((c) => c.x >= 0 && c.x <= GRID), 'cars stay on the map');
    assert.equal(env.visible('overlay-gameover'), false, 'the city is still alive');
    // the HUD reflects the run
    env.window.__taDebug.ui.updateHud(session, env.now(), true);
    assert.equal(env.textOf('stat-deliveries').replace(/,/g, ''), String(session.deliveries));
  } finally {
    env.restore();
  }
});

test('a dead lobby server reports an error instead of spinning for ever', async () => {
  // nothing is listening on this port
  const env = bootClient({ url: 'http://127.0.0.1:3399/' });
  try {
    await loadClient('boot-dead');
    env.frames(2);
    env.click('btn-create');
    await waitFor(
      () => /lobby server/i.test(env.textOf('menu-error')) , 'a menu error about the lobby server',
      { env, timeout: 15000, step: 5 }
    );
    assert.match(env.textOf('menu-error'), /lobby server/i);
    assert.equal(env.window.__taDebug.app.screen, 'menu', 'still on the menu');
  } finally {
    env.restore();
  }
});

test('multiplayer: create, join, start and play a shared city', async () => {
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(MP_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  const env = bootClient({ url: `http://127.0.0.1:${MP_PORT}/` });
  try {
    await sleep(400);
    await loadClient('boot-mp');
    env.frames(2);

    // create a lobby
    env.text('name-input', 'Tester');
    env.click('btn-create');
    await waitFor(() => env.window.__taDebug.app.screen === 'lobby', 'lobby screen', { env });
    const dbg = env.window.__taDebug;
    const code = env.textOf('lobby-code');
    assert.match(code, /^[A-Z2-9]{5}$/, 'lobby shows the join code');

    // a second player joins over a raw socket
    const ws = new WebSocket(`ws://127.0.0.1:${MP_PORT}/ws`);
    const seen = [];
    ws.on('message', (raw) => seen.push(JSON.parse(raw.toString())));
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    ws.send(JSON.stringify({ t: 'join', code, name: 'Friend' }));
    await waitFor(() => seen.some((m) => m.t === 'joined'), 'friend joined', { env });
    await waitFor(() => env.window.__taDebug.app.room.players.length === 2, 'two players listed', { env });

    const roster = env.textOf('lobby-slots') + env.document.getElementById('lobby-slots').textContent;
    assert.ok(env.textOf('btn-start').toUpperCase().includes('START'), 'host can start');

    // host starts the city
    env.click('btn-start');
    await waitFor(() => env.window.__taDebug.app.screen === 'game', 'game screen', { env });
    assert.equal(env.window.__taDebug.app.session.mode, 'mp');
    assert.equal(env.window.__taDebug.app.session.players.length, 2);

    // the server's cars and time reach the client through patches
    await waitFor(() => env.window.__taDebug.app.session.time > 0.5, 'first patches', { env, timeout: 8000 });
    env.frames(20);
    assert.ok(/^\d+$/.test(env.textOf('stat-money')), 'hud money is rendered');

    // the friend builds a road, and the host sees it
    const friendRoadsBefore = env.window.__taDebug.app.session.roads.reduce((n, v) => n + (v ? 1 : 0), 0);
    for (let x = 33; x <= 35; x++) {
      ws.send(JSON.stringify({ t: 'action', action: { kind: 'road', x, y: 29, type: 1 } }));
    }
    await waitFor(
      () => env.window.__taDebug.app.session.roads.reduce((n, v) => n + (v ? 1 : 0), 0) > friendRoadsBefore,
      'friend road appears for the host',
      { env, timeout: 8000 }
    );

    // chat round trip
    ws.send(JSON.stringify({ t: 'chat', text: 'hello from friend' }));
    await waitFor(() => env.textOf('chat-log').includes('hello from friend'), 'chat message', { env });

    // a dropped socket shows the reconnect overlay and quietly rejoins
    const net = env.window.__taDebug.app.net;
    const roomCode = env.window.__taDebug.app.room.code;
    const idBefore = env.window.__taDebug.app.room.localId;
    net.ws.close();
    await waitFor(() => env.visible('overlay-conn'), 'reconnecting overlay', { env, timeout: 8000 });
    await waitFor(
      () => !env.visible('overlay-conn') && env.window.__taDebug.app.room.localId === idBefore,
      'rejoined the same seat',
      { env, timeout: 12000 }
    );
    assert.equal(env.window.__taDebug.app.room.code, roomCode, 'same lobby after reconnect');
    const timeBeforeReconnect = env.window.__taDebug.app.session.time;
    await waitFor(() => env.window.__taDebug.app.session.time > timeBeforeReconnect, 'patches resume', { env, timeout: 8000 });

    // leaving the lobby tears the session down cleanly
    env.click('btn-quit');
    env.frames(4);
    assert.equal(env.window.__taDebug.app.mode, null, 'left the room');
    ws.close();
  } catch (e) {
    console.error('server log:\n' + serverLog);
    throw e;
  } finally {
    env.restore();
    server.kill('SIGKILL');
  }
});
