// A tiny fake browser for the client tests: jsdom for the DOM, a Proxy-based
// WebGL2 context for three.js, a controllable requestAnimationFrame clock and
// a no-op 2D context. Enough to boot public/js/main.js and drive it like a
// player would.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const GL_CONST = {
  VERSION: 0x1f02, VENDOR: 0x1f00, RENDERER: 0x1f01, SHADING_LANGUAGE_VERSION: 0x8b8c,
  MAX_TEXTURE_IMAGE_UNITS: 0x8872, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d, MAX_TEXTURE_SIZE: 0x0d33,
  MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c, MAX_VERTEX_ATTRIBS: 0x8869,
  MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb, MAX_VARYING_VECTORS: 0x8dfc,
  MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd, MAX_SAMPLES: 0x8d57,
  MAX_VIEWPORT_DIMS: 0x0d3a, MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
  MAX_3D_TEXTURE_SIZE: 0x8073, MAX_RENDERBUFFER_SIZE: 0x84e8,
  COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82, VALIDATE_STATUS: 0x8b83,
  ACTIVE_UNIFORMS: 0x8b86, ACTIVE_ATTRIBUTES: 0x8b89,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0,
  UNPACK_FLIP_Y_WEBGL: 0x9240, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff,
};

const GL_PARAMS = {
  [GL_CONST.VERSION]: 'WebGL 2.0 (fake)',
  [GL_CONST.VENDOR]: 'Fake',
  [GL_CONST.RENDERER]: 'FakeGL',
  [GL_CONST.SHADING_LANGUAGE_VERSION]: 'WebGL GLSL ES 3.00 (fake)',
  [GL_CONST.MAX_TEXTURE_IMAGE_UNITS]: 16,
  [GL_CONST.MAX_VERTEX_TEXTURE_IMAGE_UNITS]: 16,
  [GL_CONST.MAX_COMBINED_TEXTURE_IMAGE_UNITS]: 32,
  [GL_CONST.MAX_TEXTURE_SIZE]: 4096,
  [GL_CONST.MAX_CUBE_MAP_TEXTURE_SIZE]: 4096,
  [GL_CONST.MAX_VERTEX_ATTRIBS]: 16,
  [GL_CONST.MAX_VERTEX_UNIFORM_VECTORS]: 1024,
  [GL_CONST.MAX_VARYING_VECTORS]: 30,
  [GL_CONST.MAX_FRAGMENT_UNIFORM_VECTORS]: 1024,
  [GL_CONST.MAX_SAMPLES]: 4,
  [GL_CONST.MAX_ARRAY_TEXTURE_LAYERS]: 256,
  [GL_CONST.MAX_3D_TEXTURE_SIZE]: 256,
  [GL_CONST.MAX_RENDERBUFFER_SIZE]: 4096,
  [GL_CONST.MAX_VIEWPORT_DIMS]: [4096, 4096],
};

function fakeGL(canvas, stats) {
  const base = {
    canvas,
    drawingBufferWidth: 1280,
    drawingBufferHeight: 720,
    getContextAttributes: () => ({
      alpha: false, depth: true, stencil: true, antialias: true,
      premultipliedAlpha: true, preserveDrawingBuffer: false,
      powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false,
    }),
    isContextLost: () => false,
    getError: () => 0,
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getParameter: (p) => (p in GL_PARAMS ? GL_PARAMS[p] : 1),
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    getProgramParameter: (prog, p) => {
      if (p === GL_CONST.LINK_STATUS || p === GL_CONST.VALIDATE_STATUS) return true;
      return 0; // no active uniforms/attributes: three then skips the lookups
    },
    getProgramInfoLog: () => '',
    getUniformLocation: () => null,
    getAttribLocation: () => -1,
    getActiveUniform: () => ({ name: 'u', size: 1, type: 0 }),
    getActiveAttrib: () => ({ name: 'a', size: 1, type: 0 }),
    checkFramebufferStatus: () => GL_CONST.FRAMEBUFFER_COMPLETE,
    readPixels: () => {},
    createShader: () => ({ kind: 'shader' }),
    createProgram: () => ({ kind: 'program' }),
    createBuffer: () => ({ kind: 'buffer' }),
    createTexture: () => ({ kind: 'texture' }),
    createFramebuffer: () => ({ kind: 'framebuffer' }),
    createRenderbuffer: () => ({ kind: 'renderbuffer' }),
    createVertexArray: () => ({ kind: 'vao' }),
    createSampler: () => ({ kind: 'sampler' }),
    createQuery: () => ({ kind: 'query' }),
    drawArrays: () => { stats.draws++; },
    drawElements: () => { stats.draws++; },
    drawArraysInstanced: () => { stats.draws++; },
    drawElementsInstanced: () => { stats.draws++; },
  };

  return new Proxy(base, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'string' && key in GL_CONST) return GL_CONST[key];
      if (typeof key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(key)) return 0;
      return () => {};
    },
    has: () => true,
  });
}

function fake2d(canvas) {
  const state = {
    canvas, font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000',
    lineWidth: 1, globalAlpha: 1, textBaseline: 'alphabetic', textAlign: 'start',
    lineCap: 'butt', lineJoin: 'miter', shadowBlur: 0, shadowColor: '#000',
    globalCompositeOperation: 'source-over', filter: 'none',
  };
  const methods = {
    measureText: (t) => ({ width: String(t).length * 8 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createConicGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
    getImageData: (x, y, w, h) => ({
      data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h,
    }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }),
    isPointInPath: () => false,
  };
  return new Proxy(state, {
    get(target, key) {
      if (key in methods) return methods[key];
      if (key in target) return target[key];
      return () => {};
    },
    set(target, key, value) { target[key] = value; return true; },
    has: () => true,
  });
}

export function bootClient({ url = 'http://localhost:3000/' } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const dom = new JSDOM(html, { url, pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;

  const stats = { draws: 0, frames: 0 };

  // WebGL everywhere three looks for it
  const origGetContext = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
    if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
      const gl = fakeGL(this, stats);
      this.__gl = gl;
      return gl;
    }
    if (type === '2d') return fake2d(this);
    return origGetContext ? origGetContext.call(this, type, ...rest) : null;
  };
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  window.HTMLCanvasElement.prototype.toBlob = (cb) => cb?.(null);
  for (const el of document.querySelectorAll('canvas')) {
    if (!el.getContext) continue;
  }
  window.Element.prototype.setPointerCapture = () => {};
  window.Element.prototype.releasePointerCapture = () => {};
  window.Element.prototype.hasPointerCapture = () => false;
  window.Element.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.focus = function focus() { this.__focused = true; };
  window.HTMLElement.prototype.blur = function blur() { this.__focused = false; };

  // sizes: jsdom reports 0 for everything
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 1280; } });
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 720; } });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 1280; } });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 720; } });
  window.innerWidth = 1280;
  window.innerHeight = 720;
  window.devicePixelRatio = 1;

  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));

  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; this.sampleRate = 48000; }
    createGain() { return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n, disconnect() {} }; }
    createOscillator() {
      return {
        type: 'sine', frequency: { value: 440, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        detune: { value: 0 }, connect: (n) => n, disconnect() {}, start() {}, stop() {},
      };
    }
    createBiquadFilter() { return { type: 'lowpass', frequency: { value: 400, setValueAtTime() {} }, Q: { value: 1 }, connect: (n) => n, disconnect() {} }; }
    createBuffer(c, length, rate) { return { getChannelData: () => new Float32Array(length), length, sampleRate: rate }; }
    createBufferSource() { return { buffer: null, loop: false, connect: (n) => n, disconnect() {}, start() {}, stop() {} }; }
    createDynamicsCompressor() { return { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 1 }, attack: { value: 0 }, release: { value: 0 }, connect: (n) => n, disconnect() {} }; }
    createStereoPanner() { return { pan: { value: 0 }, connect: (n) => n, disconnect() {} }; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  window.AudioContext = FakeAudioContext;
  window.webkitAudioContext = FakeAudioContext;

  // controllable frame clock
  let clock = 1000;
  let queue = [];
  window.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
  window.cancelAnimationFrame = () => {};
  window.__frame = (deltaMs = 16.7) => {
    clock += deltaMs;
    const due = queue;
    queue = [];
    stats.frames++;
    for (const cb of due) cb(clock);
    return clock;
  };
  window.__frames = (n, deltaMs = 16.7) => { for (let i = 0; i < n; i++) window.__frame(deltaMs); };
  window.__now = () => clock;

  // expose the jsdom globals the client expects
  const globals = {
    window, document, navigator: window.navigator, location: window.location,
    localStorage: window.localStorage, sessionStorage: window.sessionStorage,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
    DOMParser: window.DOMParser, Image: window.Image,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    ResizeObserver: window.ResizeObserver, matchMedia: window.matchMedia,
    AudioContext: FakeAudioContext, WebSocket: window.WebSocket,
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    performance: { now: () => clock, timeOrigin: 0 },
  };
  const saved = {};
  for (const [k, v] of Object.entries(globals)) {
    saved[k] = globalThis[k];
    try { Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); } catch { /* ignore */ }
  }
  // three needs these on the window-ish global as well
  globalThis.self = globalThis;
  globalThis.HTMLCanvasElement = window.HTMLCanvasElement;
  globalThis.HTMLMediaElement = window.HTMLMediaElement;
  globalThis.CanvasRenderingContext2D = window.CanvasRenderingContext2D;
  globalThis.WebGLRenderingContext = window.WebGLRenderingContext;
  globalThis.WebGL2RenderingContext = window.WebGL2RenderingContext;

  const canvas = document.getElementById('scene');
  Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => 1280 });
  Object.defineProperty(canvas, 'clientHeight', { configurable: true, get: () => 720 });
  Object.defineProperty(canvas, 'width', { configurable: true, writable: true, value: 1280 });
  Object.defineProperty(canvas, 'height', { configurable: true, writable: true, value: 720 });
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720, x: 0, y: 0,
  });

  // helpers used by the tests
  const fire = (el, type, props = {}) => {
    const ev = new window.MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: props.clientX ?? 0, clientY: props.clientY ?? 0,
      button: props.button ?? 0, buttons: props.buttons ?? 1, view: window,
    });
    for (const [k, v] of Object.entries(props)) {
      if (k === 'clientX' || k === 'clientY' || k === 'button' || k === 'buttons') continue;
      try { Object.defineProperty(ev, k, { value: v, configurable: true }); } catch { /* readonly */ }
    }
    el.dispatchEvent(ev);
    return ev;
  };

  const api = {
    dom, window, document, canvas, stats,
    fire,
    click(idOrEl) {
      const el = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
      if (!el) throw new Error(`no element ${idOrEl}`);
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return el;
    },
    key(key, opts = {}) {
      const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts });
      window.dispatchEvent(ev);
      const up = new window.KeyboardEvent('keyup', { key, bubbles: true });
      window.dispatchEvent(up);
      return ev;
    },
    // give an element a real box (jsdom reports 0x0 for everything)
    rect(idOrEl, width = 220, height = 220) {
      const el = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
      el.getBoundingClientRect = () => ({
        left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0,
      });
      return el;
    },
    check(id, on = true) {
      const el = document.getElementById(id);
      el.checked = !!on;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
      return el;
    },
    text(id, value) {
      const el = document.getElementById(id);
      el.value = value;
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
      return el;
    },
    frame: window.__frame,
    frames: window.__frames,
    now: window.__now,
    visible(id) {
      const el = document.getElementById(id);
      return !!el && !el.classList.contains('hidden');
    },
    textOf(id) { return document.getElementById(id)?.textContent?.trim() ?? ''; },
    restore() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete globalThis[k];
        else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
      }
      dom.window.close();
    },
  };
  return api;
}

// project a world cell to canvas coordinates through the live camera
export function clientForCell(env, x, y) {
  const cam = env.window.__taDebug.renderer.camera;
  const v = env.window.__taDebug.renderer._tmpVec.set(x, 0, y);
  v.applyMatrix4(cam.matrixWorldInverse);
  // orthographic: ignore z, scale by the projection matrix x/y terms
  const m = cam.projectionMatrix.elements;
  const nx = m[0] * v.x;
  const ny = m[5] * v.y;
  return { clientX: (nx * 0.5 + 0.5) * 1280, clientY: (-ny * 0.5 + 0.5) * 720 };
}

export async function loadClient(tag = '') {
  // a query string busts the module cache so each test gets a fresh app
  return import(`../../public/js/main.js${tag ? `?${tag}` : ''}`);
}
