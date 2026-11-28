// Traffic Architect — co-op edition server.
// Serves the game and hosts multiplayer rooms (max 4 players) over WebSocket.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './rooms.js';
import { GRID, DIFFICULTIES } from '../public/shared/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const VENDOR_DIR = path.join(ROOT, 'node_modules', 'three', 'build');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function sendFile(res, filePath, { cache = false } = {}) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cache ? 'public, max-age=300' : 'no-cache',
    };
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

const manager = new RoomManager();

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400); res.end('Bad request'); return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405); res.end('Method not allowed'); return;
  }
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...manager.stats() }));
    return;
  }
  if (urlPath === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(manager.stats()));
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';

  // resolve inside an allowed root, no traversal
  const roots = [
    ['/vendor/', VENDOR_DIR],
    ['/', PUBLIC_DIR],
  ];
  for (const [prefix, dir] of roots) {
    if (!urlPath.startsWith(prefix)) continue;
    const rel = urlPath.slice(prefix.length);
    const filePath = path.normalize(path.join(dir, rel));
    if (!filePath.startsWith(dir)) break;
    if (!path.extname(filePath)) break; // SPA fallback below
    sendFile(res, filePath);
    return;
  }
  // SPA fallback: unknown paths render the game (also supports invite links)
  sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

const chatHistory = new Map();

function safeName(name) {
  return String(name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Driver';
}

function clampCursor(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(GRID, n));
}

function pushChat(room, msg) {
  let hist = chatHistory.get(room.code);
  if (!hist) { hist = []; chatHistory.set(room.code, hist); }
  hist.push(msg);
  if (hist.length > 30) hist.shift();
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.room = null;
  ws.player = null;
  ws.cursorBudget = 0;
  ws.actionBudget = 40;
  ws.chatBudget = 4;
  ws.on('pong', () => { ws.isAlive = true; });

  const limiter = setInterval(() => {
    ws.actionBudget = Math.min(60, ws.actionBudget + 10);
    ws.chatBudget = Math.min(4, ws.chatBudget + 1);
    ws.cursorBudget = 30;
  }, 100);
  ws.on('close', () => clearInterval(limiter));

  const reply = (msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'create': {
        if (ws.room) return reply({ t: 'error', message: 'You are already in a room' });
        const room = manager.createRoom();
        if (typeof msg.difficulty === 'string' && DIFFICULTIES[msg.difficulty]) room.difficulty = msg.difficulty;
        room.sandbox = !!msg.sandbox;
        room.addPlayer(ws, safeName(msg.name));
        room.broadcast(room.joinedLobbyState());
        break;
      }
      case 'join': {
        if (ws.room) return reply({ t: 'error', message: 'You are already in a room' });
        const room = manager.getRoom(msg.code);
        if (!room) return reply({ t: 'error', message: 'No lobby with that code — check the code and try again' });
        const player = room.addPlayer(ws, safeName(msg.name), msg.playerId ? String(msg.playerId) : undefined);
        if (player && player.error) {
          reply({ t: 'error', message: player.error });
          return;
        }
        room.lastActivity = Date.now();
        room.ensureLoop();
        const hist = chatHistory.get(room.code) || [];
        for (const m of hist) reply(m);
        reply(room.joinedLobbyState());
        if (room.sim) reply({ t: 'game', code: room.code, state: room.sim.staticState(), speed: room.speed, difficulty: room.difficulty, sandbox: room.sandbox, players: [...room.players.values()].map((p) => p.toJSON()), gameOver: room.sim.gameOver });
        break;
      }
      case 'leave': {
        const room = ws.room;
        const player = ws.player;
        if (!room || !player) return;
        room.removePlayer(player, { immediate: true });
        ws.room = null;
        ws.player = null;
        reply({ t: 'left' });
        break;
      }
      case 'start': {
        const room = ws.room;
        if (!room || !ws.player) return;
        if (room.hostId !== ws.player.id) return reply({ t: 'error', message: 'Only the host can start the game' });
        if (typeof msg.difficulty === 'string' && DIFFICULTIES[msg.difficulty]) room.difficulty = msg.difficulty;
        if (typeof msg.sandbox === 'boolean') room.sandbox = msg.sandbox;
        room.restart();
        break;
      }
      case 'restart': {
        const room = ws.room;
        if (!room || !ws.player) return;
        if (room.hostId !== ws.player.id) return reply({ t: 'error', message: 'Only the host can restart' });
        room.restart();
        room.broadcast({ t: 'toast', message: `${ws.player.name} restarted the city` });
        break;
      }
      case 'pause': {
        const room = ws.room;
        if (!room || !ws.player || room.hostId !== ws.player.id) return;
        room.setPaused(!!msg.paused);
        break;
      }
      case 'speed': {
        const room = ws.room;
        if (!room || !ws.player || room.hostId !== ws.player.id) return;
        const s = Number(msg.speed);
        if ([1, 2, 3].includes(s)) room.setSpeed(s);
        break;
      }
      case 'action': {
        const room = ws.room;
        if (!room || !ws.player) return;
        if (ws.actionBudget <= 0) return;
        ws.actionBudget--;
        const result = room.applyAction(ws.player, msg.action);
        if (!result || !result.ok) reply({ t: 'actionFailed', reason: (result && result.reason) || 'Not allowed', action: msg.action });
        else if (result.cost) reply({ t: 'spent', cost: result.cost, action: msg.action });
        break;
      }
      case 'cursor': {
        const room = ws.room;
        if (!room || !ws.player || ws.cursorBudget <= 0) return;
        ws.cursorBudget = 0;
        const x = clampCursor(msg.x), z = clampCursor(msg.z);
        if (x === null || z === null) return;
        ws.player.lastCursor = { x, z };
        room.broadcast({ t: 'cursor', id: ws.player.id, x, z, name: ws.player.name, colorIndex: ws.player.colorIndex }, ws.player.id);
        break;
      }
      case 'chat': {
        const room = ws.room;
        if (!room || !ws.player || ws.chatBudget <= 0) return;
        ws.chatBudget--;
        const text = String(msg.text ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 180);
        if (!text) return;
        const out = { t: 'chat', id: ws.player.id, name: ws.player.name, colorIndex: ws.player.colorIndex, text, ts: Date.now() };
        pushChat(room, out);
        room.broadcast(out);
        break;
      }
      case 'ping':
        reply({ t: 'pong', ts: Date.now(), client: msg.ts });
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    if (ws.room && ws.player) {
      ws.room.removePlayer(ws.player);
      ws.player = null;
    }
  });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 30_000);

server.listen(PORT, HOST, () => {
  console.log(`Traffic Architect co-op running at http://${HOST}:${PORT}`);
  console.log(`Static: ${PUBLIC_DIR}`);
});

process.on('SIGTERM', () => { server.close(); process.exit(0); });
process.on('SIGINT', () => { server.close(); process.exit(0); });
