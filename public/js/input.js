// Mouse, touch and keyboard control: camera, tools and road dragging.

import { GRID, ROAD_TYPES } from '../shared/config.js';

export class Input {
  constructor({ canvas, renderer, getSession, callbacks = {} }) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.getSession = getSession;
    this.cb = callbacks;

    this.tool = 'road';
    this.roadType = 2;
    this.hover = null;
    this.dragStart = null;
    this.dragEnd = null;
    this.dragging = false;
    this.panning = false;
    this.panLast = null;
    this.pointer = { x: 0, y: 0, inside: false };
    this.keys = new Set();
    this.paused = false;
    this.enabled = false;

    this._bind();
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) {
      this.dragging = false;
      this.dragStart = this.dragEnd = null;
      this.renderer.setPreview([]);
      this.renderer.setHover(null);
    }
  }

  setTool(tool, type = this.roadType) {
    this.tool = tool;
    if (tool === 'road' && ROAD_TYPES[type]) this.roadType = type;
    this.dragging = false;
    this.dragStart = this.dragEnd = null;
    this.cb.onToolChange?.(this.tool, this.roadType);
  }

  currentActionAt(x, y) {
    if (this.tool === 'road') return { kind: 'road', x, y, type: this.roadType };
    if (this.tool === 'bulldoze') return { kind: 'bulldoze', x, y };
    if (this.tool === 'light') {
      const session = this.getSession();
      const cell = y * GRID + x;
      if (session.lights && session.lights.has(cell)) return { kind: 'unlight', x, y };
      return { kind: 'light', x, y };
    }
    return null;
  }

  _validAt(x, y) {
    const session = this.getSession();
    if (!session) return false;
    return session.canPreview(x, y, this.tool, this.roadType);
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    c.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      c.setPointerCapture?.(e.pointerId);
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.inside = true;
      if (e.button === 2 || e.button === 1 || this.tool === 'pan' || e.shiftKey) {
        this.panning = true;
        this.panLast = { x: e.clientX, y: e.clientY };
        c.style.cursor = 'grabbing';
        return;
      }
      const cell = this.renderer.screenToCell(e.clientX, e.clientY);
      if (!cell) return;
      this.dragStart = cell;
      this.dragEnd = cell;
      this.dragging = true;
      this.cb.onBuildStart?.(this.tool);
    });

    c.addEventListener('pointermove', (e) => {
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.inside = true;
      if (this.panning && this.panLast) {
        this.renderer.panByPixels(e.clientX - this.panLast.x, e.clientY - this.panLast.y);
        this.panLast = { x: e.clientX, y: e.clientY };
        return;
      }
      if (this.dragging) {
        const cell = this.renderer.screenToCell(e.clientX, e.clientY);
        if (cell) this.dragEnd = cell;
      }
    });

    const endPointer = (e) => {
      if (this.panning) {
        this.panning = false;
        this.panLast = null;
        c.style.cursor = '';
      }
      if (this.dragging) {
        this.dragging = false;
        this._commitDrag();
      }
    };
    c.addEventListener('pointerup', endPointer);
    c.addEventListener('pointercancel', endPointer);
    c.addEventListener('pointerleave', () => { this.pointer.inside = false; });
    c.addEventListener('pointerenter', () => { this.pointer.inside = true; });

    c.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.renderer.zoomBy(e.deltaY);
    }, { passive: false });

    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  _onKeyDown(e) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    this.keys.add(k);

    if (!this.enabled) {
      if (k === 'escape') this.cb.onEscape?.();
      return;
    }
    const session = this.getSession();
    if (!session) return;

    if (['1', '2', '3', '4'].includes(k)) {
      const type = Number(k);
      if (session.getUnlockedRoadTypes().includes(type)) {
        this.setTool('road', type);
      } else {
        this.cb.onLocked?.(ROAD_TYPES[type]);
      }
      return;
    }
    switch (k) {
      case 'x': this.setTool('bulldoze'); break;
      case 't': this.setTool('light'); break;
      case 'v': this.setTool('pan'); break;
      case 'escape':
        if (this.cb.onEscape?.()) return;
        this.setTool('road', this.roadType);
        break;
      case ' ':
        e.preventDefault();
        this.cb.onPause?.();
        break;
      case 'h':
      case '?':
        this.cb.onHelp?.();
        break;
      case 'm':
        this.cb.onMute?.();
        break;
      case 'q': this.renderer.rotateStep(-1); break;
      case 'e': this.renderer.rotateStep(1); break;
      case 'enter':
        e.preventDefault();
        this.cb.onChatFocus?.();
        break;
      case '+':
      case '=':
        this.renderer.zoomBy(-120);
        break;
      case '-':
        this.renderer.zoomBy(120);
        break;
      default:
        break;
    }
  }

  _pathCells(a, b) {
    const cells = [];
    const push = (x, y) => {
      if (cells.length && cells[cells.length - 1].x === x && cells[cells.length - 1].y === y) return;
      cells.push({ x, y });
    };
    const dx = b.x - a.x, dy = b.y - a.y;
    const horizFirst = Math.abs(dx) >= Math.abs(dy);
    if (horizFirst) {
      const stepX = Math.sign(dx);
      for (let x = a.x; x !== b.x + stepX && stepX !== 0; x += stepX) push(x, a.y);
      if (stepX === 0) push(a.x, a.y);
      const stepY = Math.sign(dy);
      for (let y = a.y + stepY; stepY !== 0 && y !== b.y + stepY; y += stepY) push(b.x, y);
    } else {
      const stepY = Math.sign(dy);
      for (let y = a.y; y !== b.y + stepY && stepY !== 0; y += stepY) push(a.x, y);
      if (stepY === 0) push(a.x, a.y);
      const stepX = Math.sign(dx);
      for (let x = a.x + stepX; stepX !== 0 && x !== b.x + stepX; x += stepX) push(x, b.y);
    }
    return cells.slice(0, 160);
  }

  _commitDrag() {
    if (!this.dragStart || !this.dragEnd) return;
    const session = this.getSession();
    if (!session) return;
    if (this.tool === 'light') {
      const a = this.dragStart;
      const action = this.currentActionAt(a.x, a.y);
      if (action && session.canPreview(a.x, a.y, this.tool, this.roadType)) this.cb.onAction?.(action);
      return;
    }
    if (this.tool === 'pan') return;
    const cells = this._pathCells(this.dragStart, this.dragEnd);
    let failures = 0;
    let reason = '';
    let count = 0;
    for (const cell of cells) {
      if (!session.canPreview(cell.x, cell.y, this.tool, this.roadType)) { failures++; continue; }
      const action = this.currentActionAt(cell.x, cell.y);
      if (!action) continue;
      const res = this.cb.onAction?.(action);
      if (res && res.ok === false) {
        failures++;
        reason = res.reason;
      } else {
        count++;
      }
    }
    if (count === 0 && failures > 0 && reason) this.cb.onActionError?.(reason);
    this.cb.onDragEnd?.(count);
  }

  update() {
    if (!this.enabled) return;
    const session = this.getSession();
    if (!session) return;

    // keyboard camera panning
    const speed = this.renderer.viewSize * 0.9;
    const dt = 1 / 60;
    let kx = 0, kz = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) kx -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) kx += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) kz -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) kz += 1;
    if (kx || kz) {
      this.renderer.panByPixels(-kx * speed * dt, -kz * speed * dt);
    }

    if (!this.pointer.inside && !this.dragging) {
      this.renderer.setHover(null);
      this.renderer.setPreview([]);
      this.hover = null;
      return;
    }

    const cell = this.renderer.screenToCell(this.pointer.x, this.pointer.y);
    this.hover = cell;
    if (!cell) {
      this.renderer.setHover(null);
      return;
    }
    const valid = this._validAt(cell.x, cell.y);
    this.renderer.setHover(cell, valid, this.tool);

    if (this.dragging && this.dragStart && this.dragEnd) {
      const cells = this._pathCells(this.dragStart, this.dragEnd);
      let total = 0;
      const preview = cells.map((c) => {
        const ok = this._validAt(c.x, c.y);
        if (ok && this.tool === 'road') total += ROAD_TYPES[this.roadType].cost;
        return { x: c.x, y: c.y, ok };
      });
      if (!session.sandbox && this.tool === 'road' && total > session.money) {
        let spent = 0;
        for (const p of preview) {
          if (!p.ok) continue;
          spent += ROAD_TYPES[this.roadType].cost;
          if (spent > session.money) p.ok = false;
        }
      }
      this.renderer.setPreview(preview);
    } else {
      this.renderer.setPreview([{ x: cell.x, y: cell.y, ok: valid }]);
    }
  }
}
