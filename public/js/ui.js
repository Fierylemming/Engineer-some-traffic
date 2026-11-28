// DOM side of the game: HUD, toolbar, toasts, chat, minimap, overlays.

import { GRID, ROAD_TYPES, PLAYER_COLORS, STAGES, MAX_STAGE, DIFFICULTIES } from '../shared/config.js';

const $ = (id) => document.getElementById(id);

function fmtMoney(n) {
  return Math.round(n).toLocaleString('en-US');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export class UI {
  constructor(handlers = {}) {
    this.h = handlers;
    this.el = {
      hud: $('hud'),
      money: $('stat-money'),
      stage: $('stat-stage'),
      deliveries: $('stat-deliveries'),
      cars: $('stat-cars'),
      stageProgress: $('stage-progress'),
      stageProgressLabel: $('stage-progress-label'),
      jamFill: $('jam-fill'),
      jamLabel: $('jam-label'),
      toolbar: $('toolbar'),
      playerList: $('player-list'),
      roomCode: $('room-code'),
      toasts: $('toasts'),
      minimap: $('minimap'),
      chatPanel: $('chat-panel'),
      chatLog: $('chat-log'),
      chatForm: $('chat-form'),
      chatInput: $('chat-input'),
      roomCard: $('room-card'),
    };
    this.mmCtx = this.el.minimap.getContext('2d');
    this.toolbarKey = '';
    this.lastHudUpdate = 0;
    this.lastMinimap = 0;
    this.toastTimers = new Set();
    this._bind();
  }

  _bind() {
    this.el.toolbar.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool, .speed-btn');
      if (!btn) return;
      if (btn.classList.contains('speed-btn')) {
        this.h.onSpeed?.(Number(btn.dataset.speed));
        return;
      }
      if (btn.dataset.tool) this.h.onTool?.(btn.dataset.tool, Number(btn.dataset.type || 0));
    });

    this.el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.el.chatInput.value.trim();
      this.el.chatInput.value = '';
      if (text) this.h.onSay?.(text);
      this.el.chatInput.blur();
    });
    this.el.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        this.el.chatInput.blur();
        this.h.onChatClose?.();
      }
    });
  }

  // ---------------------------------------------------------------- screens

  showScreen(name) {
    $('screen-menu').classList.toggle('hidden', name !== 'menu');
    $('screen-lobby').classList.toggle('hidden', name !== 'lobby');
    this.el.hud.classList.toggle('hidden', name !== 'game');
    if (name !== 'game') {
      this.el.chatPanel.classList.add('hidden');
    }
  }

  setMenuError(msg, isOk = false) {
    const el = $('menu-error');
    el.textContent = msg || '';
    el.classList.toggle('error', !!msg && !isOk);
    el.classList.toggle('ok', !!msg && isOk);
  }

  // ---------------------------------------------------------------- toolbar

  buildToolbar(session) {
    const key = `${session.mode}:${session.stage}:${session.hasLights()}:${session.sandbox}`;
    if (key === this.toolbarKey) return;
    this.toolbarKey = key;
    const unlocked = new Set(session.getUnlockedRoadTypes());
    const parts = [];
    for (let i = 1; i <= 4; i++) {
      const t = ROAD_TYPES[i];
      const locked = !unlocked.has(i);
      parts.push(`
        <button class="tool ${locked ? 'locked' : ''}" data-tool="road" data-type="${i}" title="${t.name}${locked ? ` — unlocks at stage ${t.unlockStage}` : ''}">
          <span class="tool-key">${i}</span>
          <span class="tool-top">
            <span class="tool-swatch" style="background:${t.asphalt}"></span>
            <span class="tool-name">${t.name}</span>
          </span>
          <span class="tool-cost">${locked ? `Stage ${t.unlockStage}` : `$${t.cost}`}</span>
        </button>`);
    }
    parts.push('<div class="tool-sep"></div>');
    parts.push(`
      <button class="tool narrow" data-tool="bulldoze" title="Bulldoze roads (X)">
        <span class="tool-key">X</span>
        <span class="tool-top"><span class="tool-swatch" style="background:#ff6a5c"></span><span class="tool-name">Bulldoze</span></span>
      </button>`);
    const lightsLocked = !session.hasLights();
    parts.push(`
      <button class="tool narrow ${lightsLocked ? 'locked' : ''}" data-tool="light" title="Traffic lights${lightsLocked ? ' — unlock at stage 4' : ''} (T)">
        <span class="tool-key">T</span>
        <span class="tool-top"><span class="tool-swatch" style="background:#ffc451"></span><span class="tool-name">Signals</span></span>
      </button>`);
    parts.push(`
      <button class="tool narrow" data-tool="pan" title="Move the camera (V)">
        <span class="tool-key">V</span>
        <span class="tool-top"><span class="tool-swatch" style="background:#4ea1ff"></span><span class="tool-name">Move</span></span>
      </button>`);
    parts.push('<div class="tool-sep"></div>');
    const spe = [1, 2, 3].map((s) => `<button class="speed-btn" data-speed="${s}">${s}×</button>`).join('');
    parts.push(`<div class="speed-group" title="Simulation speed">${spe}</div>`);
    parts.push(`<button class="tool narrow" data-tool="pause" title="Pause / resume (Space)"><span class="tool-top"><span class="tool-name" id="pause-label">Pause</span></span></button>`);
    this.el.toolbar.innerHTML = parts.join('');
    this.setPaused(session.paused);
    this.setSpeed(session.speed);
  }

  setToolActive(tool, type) {
    for (const btn of this.el.toolbar.querySelectorAll('.tool')) {
      const isTool = btn.dataset.tool === tool;
      const isType = tool !== 'road' || Number(btn.dataset.type) === type;
      btn.classList.toggle('active', isTool && isType);
    }
  }

  setSpeed(speed) {
    for (const b of this.el.toolbar.querySelectorAll('.speed-btn')) {
      b.classList.toggle('active', Number(b.dataset.speed) === speed);
    }
  }

  setPaused(paused) {
    const el = $('pause-label');
    if (el) el.textContent = paused ? 'Resume' : 'Pause';
  }

  // ------------------------------------------------------------------ HUD

  updateHud(session, now, force = false) {
    if (!session) return;
    if (!force && now - this.lastHudUpdate < 120) return;
    this.lastHudUpdate = now;

    this.el.money.textContent = session.sandbox && session.money > 900000 ? '∞' : fmtMoney(session.money);
    this.el.stage.textContent = session.stage;
    this.el.deliveries.textContent = session.deliveries.toLocaleString('en-US');
    this.el.cars.textContent = session.getCars().length;

    const idx = Math.min(session.stage, MAX_STAGE) - 1;
    const cur = STAGES[idx];
    const nxt = STAGES[idx + 1];
    if (nxt) {
      const span = Math.max(1, nxt.deliveries - cur.deliveries);
      const pct = Math.max(0, Math.min(1, (session.deliveries - cur.deliveries) / span));
      this.el.stageProgress.style.width = `${(pct * 100).toFixed(1)}%`;
      this.el.stageProgressLabel.textContent = `${nxt.deliveries - session.deliveries} to stage ${nxt.stage}`;
    } else {
      this.el.stageProgress.style.width = '100%';
      this.el.stageProgressLabel.textContent = 'City complete';
    }

    // the bar measures progress towards *this difficulty's* gridlock limit, so
    // a full bar means "one jam window away from the end of the run"
    const diff = DIFFICULTIES[session.difficulty] || DIFFICULTIES.normal;
    const limit = session.sandbox ? 0.92 : diff.jamLimit;
    const jam = Math.max(0, Math.min(1, session.jam));
    const ratio = limit > 0 ? jam / limit : 0;
    this.el.jamFill.style.width = `${Math.min(100, ratio * 100).toFixed(1)}%`;
    let color = '#5fd68a';
    let label = 'Flowing';
    if (ratio > 0.5) { color = '#ffd166'; label = 'Busy'; }
    if (ratio > 0.75) { color = '#ff9f45'; label = 'Backing up'; }
    if (ratio > 0.9) { color = '#ff6a5c'; label = 'Gridlock risk'; }
    this.el.jamFill.style.background = color;
    this.el.jamFill.classList.toggle('danger', ratio > 0.9);
    this.el.jamLabel.textContent = label;
    this.el.jamLabel.style.color = color;
  }

  setRoomInfo({ code, isHost, players, localId, sandbox, difficulty }) {
    this.el.roomCode.textContent = code || 'SOLO';
    this.el.playerList.innerHTML = players.map((p) => {
      const color = PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length];
      const host = p.isHost ? ' ★' : '';
      const meta = p.connected === false ? 'away' : `${p.roadsBuilt || 0} roads`;
      return `<div class="player-row ${p.connected === false ? 'offline' : ''}" style="color:${color}">
        <span class="dot"></span>
        <span class="pname" style="color:${p.id === localId ? '#fff' : '#d7dee7'}">${escapeHtml(p.name)}${p.id === localId ? ' (you)' : ''}${host}</span>
        <span class="pmeta">${meta}</span>
      </div>`;
    }).join('');
  }

  toast(html, kind = '', ms = 3200) {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.innerHTML = html;
    this.el.toasts.appendChild(div);
    const timer = setTimeout(() => {
      div.classList.add('out');
      setTimeout(() => div.remove(), 320);
      this.toastTimers.delete(timer);
    }, ms);
    this.toastTimers.add(timer);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
  }

  clearToasts() {
    for (const t of this.toastTimers) clearTimeout(t);
    this.toastTimers.clear();
    this.el.toasts.innerHTML = '';
  }

  // ------------------------------------------------------------------ chat

  showChat(show) {
    this.el.chatPanel.classList.toggle('hidden', !show);
  }

  isChatOpen() {
    return !this.el.chatPanel.classList.contains('hidden');
  }

  focusChat() {
    this.showChat(true);
    this.el.chatInput.focus();
  }

  blurChat() {
    this.el.chatInput.blur();
  }

  addChat(msg, localId) {
    this._appendChatLine(this.el.chatLog, msg, localId);
    if ($('lobby-chat-log')) this._appendChatLine($('lobby-chat-log'), msg, localId);
  }

  _appendChatLine(log, msg, localId) {
    if (!log) return;
    const line = document.createElement('div');
    line.className = `chat-line ${msg.system ? 'system' : ''}`;
    if (msg.system) {
      line.textContent = msg.text;
    } else {
      const color = PLAYER_COLORS[(msg.colorIndex || 0) % PLAYER_COLORS.length];
      line.innerHTML = `<b style="color:${color}">${escapeHtml(msg.name)}</b> ${escapeHtml(msg.text)}`;
    }
    log.appendChild(line);
    while (log.children.length > 60) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  }

  clearChat() {
    this.el.chatLog.innerHTML = '';
    const l = $('lobby-chat-log');
    if (l) l.innerHTML = '';
  }

  // --------------------------------------------------------------- minimap

  drawMinimap(session, cam, now, force = false) {
    if (!session) return;
    if (!force && now - this.lastMinimap < 90) return;
    this.lastMinimap = now;
    const ctx = this.mmCtx;
    const size = this.el.minimap.width;
    const scale = size / GRID;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#16241a';
    ctx.fillRect(0, 0, size, size);

    const rect = session.getUnlockedRect();
    ctx.fillStyle = '#2c4632';
    ctx.fillRect(rect.x0 * scale, rect.y0 * scale, (rect.x1 - rect.x0) * scale, (rect.y1 - rect.y0) * scale);

    const roads = session.mode === 'solo' ? session.sim.roads : session.roads;
    const colors = [null, '#7d7259', '#5b5b63', '#4b4b54', '#3f3f48'];
    for (let type = 1; type <= 4; type++) {
      ctx.fillStyle = colors[type];
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          if (roads[y * GRID + x] !== type) continue;
          ctx.fillRect(x * scale, y * scale, scale + 0.4, scale + 0.4);
        }
      }
    }

    ctx.fillStyle = '#cfd6df';
    for (const b of session.buildings) {
      ctx.fillRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
    }

    ctx.fillStyle = '#ffe08a';
    for (const c of session.getCars()) {
      ctx.fillRect(c.x * scale - 0.7, c.z * scale - 0.7, 1.6, 1.6);
    }

    // viewport box
    const vw = cam.viewSize * (cam.aspect || 1);
    const vh = cam.viewSize;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(
      (cam.target.x - vw / 2) * scale,
      (cam.target.z - vh / 2) * scale,
      vw * scale,
      vh * scale
    );

    // corner vignette / border
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, size - 1, size - 1);
  }

  minimapToCell(clientX, clientY) {
    const rect = this.el.minimap.getBoundingClientRect();
    // a collapsed element has no meaningful coordinates — never hand NaN to the camera
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const x = ((clientX - rect.left) / rect.width) * GRID;
    const y = ((clientY - rect.top) / rect.height) * GRID;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.max(0, Math.min(GRID, x)), y: Math.max(0, Math.min(GRID, y)) };
  }

  // -------------------------------------------------------------- overlays

  showGameOver({ stats, isHost, multiplayer, reason }) {
    const grid = $('gameover-stats');
    const rows = [
      ['Deliveries', stats.deliveries],
      ['Stage', stats.stage],
      ['Money left', `$${fmtMoney(stats.money)}`],
      ['Buildings', stats.buildings],
      ['Roads', stats.roads],
      ['Time', formatTime(stats.time)],
    ];
    grid.innerHTML = rows.map(([k, v]) => `<div class="result"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    $('gameover-sub').textContent = reason || 'Traffic backed up across the network.';
    const restart = $('btn-restart');
    restart.textContent = multiplayer ? (isHost ? 'Rebuild the city' : 'Waiting for host to restart') : 'Rebuild the city';
    restart.disabled = multiplayer && !isHost;
    $('gameover-hint').textContent = multiplayer
      ? (isHost ? 'Everyone in the lobby restarts together.' : 'The host can start a fresh city.')
      : '';
    $('overlay-gameover').classList.remove('hidden');
  }

  hideGameOver() { $('overlay-gameover').classList.add('hidden'); }

  showHelp() { $('overlay-help').classList.remove('hidden'); }
  hideHelp() { $('overlay-help').classList.add('hidden'); }
  isHelpOpen() { return !$('overlay-help').classList.contains('hidden'); }

  showConnecting(title, sub) {
    $('conn-title').textContent = title;
    $('conn-sub').textContent = sub || '';
    $('overlay-conn').classList.remove('hidden');
  }
  hideConnecting() { $('overlay-conn').classList.add('hidden'); }

  // ----------------------------------------------------------------- lobby

  renderLobby({ code, players, hostId, localId, isHost, started, difficulty, sandbox }) {
    $('lobby-code').textContent = code;
    const slots = [];
    for (let i = 0; i < 4; i++) {
      const p = players[i];
      if (p) {
        const color = PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length];
        slots.push(`<div class="slot filled" style="color:${color}">
          <span class="dot"></span>
          <span>
            <span class="name" style="color:#eef3f8">${escapeHtml(p.name)} ${p.id === localId ? '<span class="you">you</span>' : ''}</span>
            <span class="sub">${p.connected === false ? 'reconnecting…' : 'Ready to build'}</span>
          </span>
          ${p.id === hostId ? '<span class="host-tag">Host</span>' : ''}
        </div>`);
      } else {
        slots.push('<div class="slot"><span class="empty-text">Waiting for a friend…</span></div>');
      }
    }
    $('lobby-slots').innerHTML = slots.join('');
    $('lobby-difficulty').value = difficulty;
    $('lobby-sandbox').checked = !!sandbox;
    $('lobby-difficulty').disabled = !isHost;
    $('lobby-sandbox').disabled = !isHost;
    const start = $('btn-start');
    start.disabled = !isHost;
    start.textContent = isHost ? (started ? 'Restart city' : 'Start city') : 'Waiting for host';
    $('lobby-hint').textContent = isHost
      ? 'Share the code or invite link. Start whenever you are ready — friends can also drop in mid-game.'
      : 'The host starts the city. You can join mid-game too.';
  }
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export { escapeHtml, fmtMoney, DIFFICULTIES };
