// Traffic Architect — Co-op Edition. App bootstrap, screens, net glue, game loop.

import { Renderer } from './renderer.js';
import { UI } from './ui.js';
import { Input } from './input.js';
import { Net } from './net.js';
import { SoloSession, MpSession } from './session.js';
import { Audio } from './audio.js';
import { GRID, HALF } from '../shared/config.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene');

const renderer = new Renderer(canvas);
const audio = new Audio();

let ui;
let input;

const app = {
  screen: 'menu',
  mode: null,
  session: null,
  backdrop: null,
  net: null,
  room: { code: null, hostId: null, players: [], localId: null, difficulty: 'normal', sandbox: false, started: false, speed: 1, paused: false },
  tool: { name: 'road', type: 2 },
  cursors: new Map(),
  gameOverShown: false,
  lastGameOver: null,
  pending: null,
  autoplayTimer: 0,
  lastCursorSent: 0,
  lastDeliverySound: 0,
};

// ─────────────────────────────────────────────────────────── small helpers

function getName() {
  const raw = ($('name-input').value || '').trim().replace(/[<>\u0000-\u001f]/g, '').slice(0, 16);
  return raw || 'Player';
}

function loadPrefs() {
  const name = localStorage.getItem('ta.name');
  if (name) $('name-input').value = name;
  const diff = localStorage.getItem('ta.difficulty');
  if (diff) $('difficulty-select').value = diff;
  $('sandbox-toggle').checked = localStorage.getItem('ta.sandbox') === '1';
  $('name-input').addEventListener('change', () => localStorage.setItem('ta.name', getName()));
  $('difficulty-select').addEventListener('change', () => localStorage.setItem('ta.difficulty', $('difficulty-select').value));
  $('sandbox-toggle').addEventListener('change', () => localStorage.setItem('ta.sandbox', $('sandbox-toggle').checked ? '1' : '0'));
}

function setScreen(name) {
  app.screen = name;
  ui.showScreen(name);
  input.setEnabled(name === 'game');
  canvas.style.cursor = name === 'game' ? 'crosshair' : 'default';
}

function copyInvite() {
  const code = app.room.code;
  if (!code) return;
  const url = `${location.origin}/?room=${code}`;
  const done = () => ui.toast('Invite link copied — send it to your friends', 'good');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
  } else {
    fallbackCopy(url, done);
  }
}

function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch {}
  ta.remove();
}

// ─────────────────────────────────────────────────────────── menu backdrop

function buildBackdropCity(sim) {
  sim.stage = 6;
  sim.money = 999999;
  const lo = 14, hi = 42;
  for (let x = lo; x <= hi; x += 4) {
    for (let y = lo; y <= hi; y++) {
      const type = x === 26 || x === 30 ? 4 : 2;
      sim.placeRoad(x, y, type);
    }
  }
  for (let y = lo; y <= hi; y += 4) {
    for (let x = lo; x <= hi; x++) {
      if (sim.roads[y * GRID + x]) continue;
      const type = y === 26 || y === 30 ? 3 : 2;
      sim.placeRoad(x, y, type);
    }
  }
  sim.money = 999999;
  for (let i = 0; i < 26; i++) sim.trySpawnBuilding();
  sim.money = 999999;
}

function startBackdrop() {
  const seed = (Math.random() * 0xffffffff) >>> 0;
  const session = new SoloSession({ seed, difficulty: 'relaxed', sandbox: true, name: 'City' });
  buildBackdropCity(session.sim);
  app.backdrop = session;
  renderer.setStage(session.stage, session.getUnlockedRect());
  renderer.setRoads(session.sim.roads);
  renderer.setBuildings(session.sim.buildings);
  renderer.setLights(session.sim.lights);
  renderer.focusOn(HALF, HALF);
  renderer.viewSize = 44;
  renderer.azimuthTarget = Math.PI * 0.25;
  renderer.azimuth = Math.PI * 0.25;
  renderer.setPreview([]);
  renderer.setHover(null);
  renderer.setPlayerCursors([]);
}

// keep a menu city alive: connect stray buildings so traffic keeps flowing
function autoplayOnce() {
  const sim = app.backdrop?.sim;
  if (!sim) return;
  const target = sim.buildings.find((b) => !b.connected);
  if (!target) return;
  // walk out from the building to the nearest road in a straight-ish line
  const start = { x: target.x + Math.floor(target.w / 2), y: target.y + target.h };
  let best = null;
  for (let r = 1; r <= 14 && !best; r++) {
    for (let d = 0; d < r * 8; d++) {
      const ang = (d / (r * 8)) * Math.PI * 2;
      const x = Math.round(start.x + Math.cos(ang) * r);
      const y = Math.round(start.y + Math.sin(ang) * r);
      if (x < 1 || y < 1 || x >= GRID - 1 || y >= GRID - 1) continue;
      if (sim.roads[y * GRID + x]) { best = { x, y }; break; }
    }
  }
  if (!best) return;
  let x = start.x, y = start.y;
  let guard = 0;
  const step = () => {
    if (guard++ > 24) return;
    if (sim.roads[y * GRID + x]) return;
    sim.placeRoad(x, y, 2);
    if (x !== best.x) x += Math.sign(best.x - x);
    else if (y !== best.y) y += Math.sign(best.y - y);
    if (x === best.x && y === best.y) return;
    step();
  };
  step();
}

// ─────────────────────────────────────────────────────────── networking

function ensureNet() {
  if (app.net) return app.net;
  app.net = new Net({
    onMessage: handleMessage,
    onOpen: () => {
      ui.hideConnecting();
      if (app.pending) {
        app.net.send(app.pending);
        app.pending = null;
        return;
      }
      if (app.room.code && app.room.localId) {
        app.net.send({ t: 'join', code: app.room.code, name: getName(), playerId: app.room.localId });
      }
    },
    onClose: () => {
      if (!app.room.code) {
        // never made it into a room: keep the spinner but say what's happening
        if (app.net && app.net.attempts > 1) {
          ui.setMenuError('The lobby server is not answering — retrying. Solo play works without it.');
        }
        return;
      }
      ui.showConnecting('Reconnecting…', 'Holding your seat in the city.');
    },
    onStatus: (status) => {
      if (status !== 'failed') return;
      if (app.room.code && app.session) {
        ui.showConnecting('Connection lost', 'The lobby is unreachable. You can go back to the menu and play solo.');
      } else {
        if (app.room.code) leaveRoom(true);
        else ui.hideConnecting();
        ui.setMenuError('Could not reach the lobby server. Online play needs an open WebSocket — solo still works.');
      }
    },
  });
  return app.net;
}

function createLobby() {
  const name = getName();
  localStorage.setItem('ta.name', name);
  ui.setMenuError('');
  const net = ensureNet();
  const msg = {
    t: 'create',
    name,
    difficulty: $('difficulty-select').value,
    sandbox: $('sandbox-toggle').checked,
  };
  if (net.open) net.send(msg);
  else { app.pending = msg; net.connect(); }
  ui.showConnecting('Creating lobby…', 'Setting up your city.');
}

function joinLobby() {
  const code = ($('join-code').value || '').trim().toUpperCase();
  if (code.length < 5) {
    ui.setMenuError('Lobby codes are 5 characters — check with your host.');
    return;
  }
  const name = getName();
  localStorage.setItem('ta.name', name);
  ui.setMenuError('');
  const net = ensureNet();
  const msg = { t: 'join', code, name };
  app.room.localId = null;
  if (net.open) net.send(msg);
  else { app.pending = msg; net.connect(); }
  ui.showConnecting('Joining lobby…', `Looking for ${code}.`);
}

function leaveRoom(silent = false) {
  if (app.net && app.room.code) app.net.send({ t: 'leave' });
  app.room = { code: null, hostId: null, players: [], localId: null, difficulty: 'normal', sandbox: false, started: false, speed: 1, paused: false };
  app.cursors.clear();
  app.session = null;
  app.mode = null;
  app.gameOverShown = false;
  ui.hideGameOver();
  ui.hideConnecting();
  ui.clearToasts();
  ui.clearChat();
  ui.setMenuError('');
  $('join-code').value = '';
  startBackdrop();
  setScreen('menu');
  if (!silent) ui.toast('Left the lobby');
}

function handleMessage(msg) {
  switch (msg.t) {
    case 'joined':
      app.room.localId = msg.playerId;
      app.room.code = msg.room;
      ui.hideConnecting();
      break;
    case 'room':
      applyRoom(msg);
      break;
    case 'started':
      onStarted(msg);
      break;
    case 'game':
      onGameState(msg);
      break;
    case 'patch':
      if (app.session?.mode === 'mp') {
        app.session.applyPatch(msg);
        if (msg.over && !app.gameOverShown) showGameOver();
      }
      break;
    case 'event':
      handleGameEvent(msg.e);
      break;
    case 'gameover':
      app.lastGameOver = msg.stats;
      if (app.session?.mode === 'mp') showGameOver(msg.reason);
      break;
    case 'cursor':
      app.cursors.set(msg.id, {
        id: msg.id, name: msg.name, colorIndex: msg.colorIndex,
        x: msg.x, z: msg.z, ts: performance.now(),
      });
      break;
    case 'chat':
      ui.addChat(msg, app.room.localId);
      if (msg.id !== app.room.localId) audio.chat();
      break;
    case 'toast':
      ui.toast(msg.message, 'gold');
      break;
    case 'speed':
      app.room.speed = msg.speed;
      if (app.session) { app.session.speed = msg.speed; ui.setSpeed(msg.speed); }
      break;
    case 'paused':
      app.room.paused = msg.paused;
      if (app.session) { app.session.paused = msg.paused; ui.setPaused(msg.paused); }
      if (msg.paused) ui.toast('Paused by the host');
      break;
    case 'actionFailed':
      ui.toast(msg.reason || 'Not allowed', 'bad');
      audio.error();
      break;
    case 'spent':
      break;
    case 'left':
      break;
    case 'error':
      ui.hideConnecting();
      app.pending = null;
      if (app.session) {
        ui.toast(msg.message, 'bad');
        leaveRoom(true);
      } else {
        // lobby level failure (full lobby, bad code…)
        app.room.code = null;
        app.room.localId = null;
        app.room.players = [];
        setScreen('menu');
        ui.setMenuError(msg.message);
      }
      break;
    default:
      break;
  }
}

function applyRoom(msg) {
  app.room.code = msg.code || app.room.code;
  app.room.hostId = msg.hostId;
  app.room.players = msg.players || [];
  app.room.started = !!msg.started;
  app.room.difficulty = msg.difficulty || app.room.difficulty;
  app.room.sandbox = !!msg.sandbox;
  app.room.speed = msg.speed || 1;
  app.room.paused = !!msg.paused;

  ui.hideConnecting();
  if (app.screen === 'menu' || !app.session) {
    if (app.screen !== 'game') {
      setScreen('lobby');
      renderLobby();
    }
  }
  if (app.screen === 'game') {
    ui.setPaused(app.room.paused);
    ui.setSpeed(app.room.speed);
  }
  updateRoomInfo();
  if (app.session && app.session.mode === 'mp') {
    app.session.players = app.room.players;
    app.session.speed = app.room.speed;
  }
}

function renderLobby() {
  const players = app.room.players.map((p) => ({ ...p }));
  // put local player first
  players.sort((a, b) => (a.id === app.room.localId ? -1 : b.id === app.room.localId ? 1 : 0));
  ui.renderLobby({
    code: app.room.code,
    players,
    hostId: app.room.hostId,
    localId: app.room.localId,
    isHost: app.room.hostId === app.room.localId,
    started: app.room.started,
    difficulty: app.room.difficulty,
    sandbox: app.room.sandbox,
  });
}

function updateRoomInfo() {
  if (!app.session) return;
  const isSolo = app.session.mode === 'solo';
  const players = isSolo
    ? app.session.players
    : app.room.players.map((p) => ({ ...p, isHost: p.id === app.room.hostId }));
  ui.setRoomInfo({
    code: isSolo ? 'SOLO' : app.room.code,
    isHost: isSolo || app.room.hostId === app.room.localId,
    players,
    localId: app.room.localId || 'solo',
    sandbox: app.session.sandbox,
    difficulty: app.session.difficulty,
  });
}

// ─────────────────────────────────────────────────────────── game lifecycle

function onStarted(msg) {
  app.gameOverShown = false;
  app.lastGameOver = null;
  ui.hideGameOver();
  const session = new MpSession({
    net: app.net,
    code: app.room.code,
    localId: app.room.localId,
    name: getName(),
    players: app.room.players,
    speed: msg.speed || 1,
    difficulty: app.room.difficulty,
    sandbox: app.room.sandbox,
  });
  session.applyGame({
    state: msg.state,
    speed: msg.speed || 1,
    difficulty: app.room.difficulty,
    sandbox: app.room.sandbox,
    players: app.room.players,
  });
  beginGame(session);
  ui.toast('City started — build roads to connect the buildings', 'good');
}

function onGameState(msg) {
  if (app.session?.mode === 'mp') {
    app.session.applyGame(msg);
    app.session.syncGraphics(renderer);
    return;
  }
  const session = new MpSession({
    net: app.net,
    code: app.room.code,
    localId: app.room.localId,
    name: getName(),
    players: msg.players || app.room.players,
    speed: msg.speed || 1,
    difficulty: msg.difficulty || app.room.difficulty,
    sandbox: !!msg.sandbox,
  });
  session.applyGame(msg);
  beginGame(session);
  app.gameOverShown = false;
  ui.hideGameOver();
}

function startSolo() {
  const name = getName();
  localStorage.setItem('ta.name', name);
  const session = new SoloSession({
    seed: (Math.random() * 0xffffffff) >>> 0,
    difficulty: $('difficulty-select').value,
    sandbox: $('sandbox-toggle').checked,
    name,
  });
  beginGame(session);
}

function beginGame(session) {
  app.session = session;
  app.mode = session.mode;
  if (session.mode === 'mp') session.paused = !!app.room.paused;
  app.gameOverShown = false;
  app.lastGameOver = null;
  app.cursors.clear();
  setScreen('game');
  ui.hideGameOver();
  ui.hideHelp();
  ui.hideConnecting();
  ui.clearToasts();
  ui.showChat(session.mode === 'mp');
  ui.buildToolbar(session);
  ui.setPaused(session.paused);
  ui.setSpeed(session.speed);

  renderer.setStage(session.stage, session.getUnlockedRect());
  renderer.setRoads(session.mode === 'solo' ? session.sim.roads : session.roads);
  renderer.setBuildings(session.buildings);
  renderer.setLights(session.mode === 'solo' ? session.sim.lights : session.lights);
  renderer.setPreview([]);
  renderer.setHover(null);
  renderer.setPlayerCursors([]);
  renderer.focusOn(HALF, HALF);
  renderer.viewSize = 22;
  renderer.azimuthTarget = Math.PI * 0.25;
  renderer.azimuth = Math.PI * 0.25;
  if (session.mode === 'mp') {
    session.roadsDirty = false;
    session.buildingsDirty = false;
    session.lightsDirty = false;
  } else {
    session._seenRoadVersion = session.sim.roadVersion;
    session._seenBuildVersion = session.sim.buildingVersion;
    session._seenStage = session.sim.stage;
  }

  input.setTool('road', 2);
  input.setEnabled(true);
  ui.setToolActive('road', 2);
  // first ever run: show the controls instead of assuming people find H
  if (session.mode === 'solo' && !localStorage.getItem('ta.seenHelp')) {
    localStorage.setItem('ta.seenHelp', '1');
    ui.showHelp();
    input.keys.clear();
  }
  updateRoomInfo();
  ui.updateHud(session, performance.now(), true);
  ui.drawMinimap(session, { target: renderer.target, viewSize: renderer.viewSize, aspect: canvas.clientWidth / canvas.clientHeight }, performance.now(), true);
  canvas.focus?.();
}

function restartGame() {
  const session = app.session;
  if (!session) return;
  if (session.mode === 'solo') {
    session.restart();
    session.syncGraphics(renderer);
    app.gameOverShown = false;
    ui.hideGameOver();
    ui.clearToasts();
    ui.buildToolbar(session);
    ui.toast('Fresh city — good luck', 'good');
    renderer.focusOn(HALF, HALF);
    renderer.viewSize = 22;
  } else {
    if (app.room.hostId !== app.room.localId) {
      ui.toast('Only the host can restart', 'bad');
      return;
    }
    app.net.send({ t: 'restart' });
  }
}

function backToMenu() {
  if (app.mode === 'mp') leaveRoom(true);
  else {
    app.session = null;
    app.gameOverShown = false;
    ui.hideGameOver();
    ui.hideHelp();
    ui.clearToasts();
    startBackdrop();
    setScreen('menu');
  }
}

function showGameOver(reason) {
  if (app.gameOverShown) return;
  const session = app.session;
  if (!session) return;
  app.gameOverShown = true;
  audio.gameover();
  const isMp = session.mode === 'mp';
  let stats;
  if (!isMp) {
    const sim = session.sim;
    stats = {
      deliveries: sim.deliveries,
      stage: sim.stage,
      money: Math.round(sim.money),
      buildings: sim.buildings.length,
      roads: sim.roads.reduce((a, v) => a + (v ? 1 : 0), 0),
      time: sim.time,
    };
  } else {
    stats = app.lastGameOver || {
      deliveries: session.deliveries,
      stage: session.stage,
      money: session.money,
      buildings: session.buildings.length,
      roads: session.unlockedRoadCells(),
      time: session.time,
    };
  }
  ui.showGameOver({
    stats,
    isHost: !isMp || app.room.hostId === app.room.localId,
    multiplayer: isMp,
    reason: reason || session.gameOverReason || 'Traffic backed up across the network.',
  });
}

function togglePause() {
  const session = app.session;
  if (!session) return;
  if (session.mode === 'solo') {
    session.paused = !session.paused;
    ui.setPaused(session.paused);
    ui.toast(session.paused ? 'Paused' : 'Running', 'gold', 1200);
  } else {
    if (app.room.hostId !== app.room.localId) {
      ui.toast('Only the host can pause', 'bad');
      return;
    }
    app.net.send({ t: 'pause', paused: !app.room.paused });
  }
}

function setSpeed(speed) {
  const session = app.session;
  if (!session) return;
  if (session.mode === 'solo') {
    session.speed = speed;
    ui.setSpeed(speed);
  } else {
    if (app.room.hostId !== app.room.localId) {
      ui.toast('Only the host can change speed', 'bad');
      return;
    }
    app.net.send({ t: 'speed', speed });
  }
}

function handleGameEvent(ev) {
  if (!ev) return;
  if (ev.type === 'stage') {
    audio.stage();
    const unlocks = ev.unlocks && ev.unlocks.length ? ` — unlocked ${ev.unlocks.join(', ')}` : '';
    ui.toast(`Stage ${ev.stage}${unlocks}`, 'gold', 4200);
    if (app.session) ui.buildToolbar(app.session);
  } else if (ev.type === 'gameover') {
    showGameOver();
  }
}

// ─────────────────────────────────────────────────────────── input wiring

input = new Input({
  canvas,
  renderer,
  getSession: () => app.session,
  callbacks: {
    onToolChange: (tool, type) => {
      app.tool = { name: tool, type };
      ui.setToolActive(tool, type);
      canvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
      renderer.setPreview([]);
    },
    onAction: (action) => {
      const session = app.session;
      if (!session) return { ok: false };
      const res = session.action(action);
      if (session.mode === 'solo') {
        if (res && res.ok) {
          audio.build();
          if (action.kind === 'road') session.players[0].roadsBuilt++;
          updateRoomInfo();
        }
        return res;
      }
      // multiplayer: optimistic click, server confirms
      if (res.ok) audio.build();
      return res;
    },
    onActionError: (reason) => {
      ui.toast(reason || 'Not possible', 'bad', 2200);
      audio.error();
    },
    onDragEnd: (count) => {
      if (count > 4) ui.toast(`Laid ${count} road tiles`, '', 1400);
    },
    onLocked: (type) => {
      ui.toast(`${type.name} unlocks at stage ${type.unlockStage}`, 'gold', 2400);
    },
    onPause: togglePause,
    onHelp: () => {
      if (ui.isHelpOpen()) ui.hideHelp();
      else { ui.showHelp(); input.keys.clear(); }
    },
    onEscape: () => {
      if (ui.isChatOpen() && document.activeElement === $('chat-input')) {
        ui.blurChat();
        return true;
      }
      if (ui.isHelpOpen()) {
        ui.hideHelp();
        return true;
      }
      return false;
    },
    onMute: () => {
      audio.setMuted(!audio.muted);
      ui.toast(audio.muted ? 'Sound off' : 'Sound on', '', 1400);
    },
    onChatFocus: () => {
      if (app.session?.mode === 'mp') ui.focusChat();
      else ui.toast('Chat is for online games', '', 1600);
    },
  },
});

ui = new UI({
  onTool: (tool, type) => {
    if (tool === 'pause') { togglePause(); return; }
    input.setTool(tool, type || app.tool.type);
  },
  onSpeed: (speed) => setSpeed(speed),
  onSay: (text) => {
    if (app.session?.mode === 'mp') app.net.send({ t: 'chat', text });
  },
  onChatClose: () => { input.keys.clear(); },
});

// cursor broadcast
canvas.addEventListener('pointermove', (e) => {
  if (app.session?.mode !== 'mp') return;
  const now = performance.now();
  if (now - app.lastCursorSent < 70) return;
  app.lastCursorSent = now;
  const cell = renderer.screenToCell(e.clientX, e.clientY);
  if (!cell) return;
  app.net.send({ t: 'cursor', x: cell.wx, z: cell.wz });
});

// ─────────────────────────────────────────────────────────── DOM bindings

$('btn-solo').addEventListener('click', startSolo);
$('btn-create').addEventListener('click', createLobby);
$('btn-join').addEventListener('click', joinLobby);
$('join-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinLobby();
});
$('join-code').addEventListener('input', (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});
$('btn-start').addEventListener('click', () => {
  if (app.room.hostId !== app.room.localId) return;
  app.net.send({
    t: 'start',
    difficulty: $('lobby-difficulty').value,
    sandbox: $('lobby-sandbox').checked,
  });
});
$('btn-leave-lobby').addEventListener('click', () => leaveRoom());
$('btn-lobby-copy').addEventListener('click', copyInvite);
$('btn-copy').addEventListener('click', copyInvite);
$('btn-restart').addEventListener('click', restartGame);
$('btn-gameover-menu').addEventListener('click', backToMenu);
$('btn-quit').addEventListener('click', () => {
  ui.hideHelp();
  input.keys.clear();
  backToMenu();
});
$('btn-resume').addEventListener('click', () => {
  ui.hideHelp();
  input.keys.clear();
});
$('btn-conn-menu').addEventListener('click', () => {
  if (app.net) app.net.close();
  if (app.room.code) leaveRoom(true);
  else backToMenu();
});
$('lobby-chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('lobby-chat-input').value.trim();
  $('lobby-chat-input').value = '';
  if (text && app.net) app.net.send({ t: 'chat', text });
});
$('lobby-chat-input').addEventListener('keydown', (e) => e.stopPropagation());
$('minimap').addEventListener('click', (e) => {
  const cell = ui.minimapToCell(e.clientX, e.clientY);
  if (cell) renderer.focusOn(cell.x, cell.y);
});

window.addEventListener('beforeunload', () => {
  app.net?.close();
});

// ─────────────────────────────────────────────────────────── main loop

let lastFrame = performance.now();

function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;

  if (app.screen === 'game' && app.session) {
    const session = app.session;
    session.update(dt);
    session.syncGraphics(renderer);
    for (const ev of session.takeEvents()) {
      if (ev.type === 'stage' || ev.type === 'gameover') handleGameEvent(ev);
      else if (ev.type === 'delivery') {
        if (now - app.lastDeliverySound > 320) {
          app.lastDeliverySound = now;
          audio.delivery();
        }
      }
    }
    renderer.render(session.getCars(), dt, now / 1000);
    ui.updateHud(session, now);
    input.update();
    updateCursors(now);
    ui.drawMinimap(
      session,
      { target: renderer.target, viewSize: renderer.viewSize, aspect: canvas.clientWidth / Math.max(1, canvas.clientHeight) },
      now
    );
    if (session.gameOver && !app.gameOverShown) showGameOver();
  } else {
    const bg = app.backdrop;
    if (bg) {
      bg.update(dt);
      bg.syncGraphics(renderer);
      bg.takeEvents();
      renderer.render(bg.getCars(), dt, now / 1000);
      renderer.azimuthTarget += dt * 0.035;
      renderer.viewSize += (44 - renderer.viewSize) * Math.min(1, dt * 2);
      app.autoplayTimer -= dt;
      if (app.autoplayTimer <= 0) {
        app.autoplayTimer = 1.1;
        autoplayOnce();
      }
    } else {
      renderer.render([], dt, now / 1000);
    }
  }
  requestAnimationFrame(frame);
}

function updateCursors(now) {
  if (app.session?.mode !== 'mp') return;
  const live = [];
  for (const [id, c] of app.cursors) {
    if (now - c.ts > 20000) { app.cursors.delete(id); continue; }
    if (id === app.room.localId) continue;
    live.push(c);
  }
  renderer.setPlayerCursors(live);
}

// ─────────────────────────────────────────────────────────── boot

function boot() {
  loadPrefs();
  const params = new URLSearchParams(location.search);
  const roomParam = (params.get('room') || '').toUpperCase();
  if (roomParam) {
    $('join-code').value = roomParam;
    ui.setMenuError(`Invited to lobby ${roomParam} — press Join to enter.`, true);
  }
  startBackdrop();
  setScreen('menu');
  requestAnimationFrame(frame);
}

boot();

// exposed for debugging from the browser console (and used by the client tests)
window.__taDebug = {
  get app() { return app; },
  renderer,
  get ui() { return ui; },
  get input() { return input; },
};
