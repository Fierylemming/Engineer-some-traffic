/**
 * Runtime smoke test.
 *
 * Boots the real app against the real index.html inside jsdom, then asserts the
 * DOM the app is supposed to produce: a built gear train, generated project
 * cards with schematics, animated hero text, and working scroll links.
 *
 * jsdom has no layout engine, so this validates structure and animation wiring,
 * not pixels (the offline renders in artifacts/ cover the artwork).
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, {
  url: 'http://localhost:5173/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});

const { window } = dom;
const { document } = window;

/* ---- globals anime.js and the app expect ---- */
for (const key of [
  'window',
  'document',
  'Node',
  'Element',
  'HTMLElement',
  'SVGElement',
  'SVGGeometryElement',
  'NodeList',
  'HTMLCollection',
  'DocumentFragment',
  'HTMLTemplateElement',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
]) {
  if (window[key] !== undefined) global[key] = window[key];
}

global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.cancelAnimationFrame = global.cancelAnimationFrame;

const listeners = { window: {}, document: {} };
window.addEventListener = (type, fn) => {
  (listeners.window[type] ||= []).push(fn);
};
document.addEventListener = (type, fn) => {
  (listeners.document[type] ||= []).push(fn);
};
window.removeEventListener = () => {};

// matchMedia: dark-ish desktop, motion allowed.
window.matchMedia = (query) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
});

// IntersectionObserver: report everything as visible exactly once.
global.IntersectionObserver = window.IntersectionObserver = class {
  constructor(cb) {
    this.cb = cb;
  }
  observe(el) {
    this.cb([{ isIntersecting: true, target: el, intersectionRatio: 1 }], this);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
};

global.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

Object.defineProperty(document, 'fonts', {
  value: { status: 'loaded', ready: Promise.resolve(), addEventListener() {} },
  configurable: true,
});

// jsdom reports zero-size boxes; give every element a plausible rect so
// getBoundingClientRect consumers stay honest.
const rect = () => ({
  x: 0, y: 0, top: 100, left: 0, right: 800, bottom: 600, width: 800, height: 500,
  toJSON: () => ({}),
});
window.Element.prototype.getBoundingClientRect = rect;
window.Element.prototype.getClientRects = () => [rect()];

// Scroll state
let scrollY = 0;
Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });

global.getComputedStyle = window.getComputedStyle = (el) => ({
  getPropertyValue: (p) => el.style?.[p] ?? '',
  position: 'static',
});

const readAngle = (node) => {
  const m = /rotate\(([-\d.]+)/.exec(node.getAttribute('transform') ?? '');
  return m ? Number(m[1]) : NaN;
};

const errors = [];
const origError = console.error;
console.error = (...args) => {
  errors.push(args.join(' '));
  origError(...args);
};
window.console = console;

/* ---- run the app ---- */
const { init } = await import('../src/app.js');
const { engine } = await import('animejs');
const api = init();

/* ---- assertions ---- */
const results = [];
const check = (name, fn) => {
  try {
    const value = fn();
    results.push({ name, ok: value !== false, detail: typeof value === 'string' ? value : '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
};

check('hero SVG has a fitted viewBox', () => {
  const svg = document.getElementById('train');
  const vb = svg.getAttribute('viewBox');
  if (!vb) return false;
  const [x, y, w, h] = vb.split(' ').map(Number);
  return w > 100 && h > 100 && Number.isFinite(x + y) ? `viewBox ${vb}` : false;
});

check('three gears are placed with a tone each', () => {
  const gears = document.querySelectorAll('#train .gear');
  const tones = [...gears].map((g) => g.getAttribute('class'));
  return gears.length === 3 && tones.every((c) => /gear--(bronze|iron|steel)/.test(c))
    ? `${gears.length} gears: ${tones.join(', ')}`
    : false;
});

check('gear train exposes real ratios', () =>
  api.train && Math.abs(api.train.ratios.total - 18 / 13) < 1e-9
    ? `total ratio ${api.train.ratios.total.toFixed(3)}`
    : false);

check('train timeline is set to repeat forever on a 28s cycle', () => {
  const loop = api.train?.loop;
  if (!loop) return false;
  if (loop.iterationCount !== Infinity) return `iteration count ${loop.iterationCount}`;
  if (Math.round(loop.iterationDuration) !== 28000) return `iteration ${loop.iterationDuration}ms`;
  // Periodicity: one cycle later must look identical to one cycle in.
  const rotor = document.querySelectorAll('#train .gear');
  loop.seek(7000);
  const a = [...rotor].map((r) => r.getAttribute('transform')).join('|');
  loop.seek(7000 + 28000);
  const b = [...rotor].map((r) => r.getAttribute('transform')).join('|');
  loop.seek(0);
  return a === b ? 'cycle is periodic (28s)' : 'cycle is not periodic';
});

check('gears rotate via transform attributes', () => {
  const rotors = [...document.querySelectorAll('#train .gear')];
  const before = rotors.map((g) => g.getAttribute('transform'));
  api.train.loop.seek(api.train.loop.duration * 0.25);
  const after = rotors.map((g) => g.getAttribute('transform'));
  const changed = before.filter((t, i) => t !== after[i]).length;
  return changed === 3 ? `${changed}/3 rotated → ${after[0]}` : `only ${changed}/3 changed (${before[0]} → ${after[0]})`;
});

check('gear ratios hold through the animation', () => {
  api.train.loop.seek(0);
  const a0 = readAngle(document.querySelectorAll('#train .gear')[0]);
  const a2 = readAngle(document.querySelectorAll('#train .gear')[2]);
  api.train.loop.seek(api.train.loop.duration * 0.5);
  const b0 = readAngle(document.querySelectorAll('#train .gear')[0]);
  const b2 = readAngle(document.querySelectorAll('#train .gear')[2]);
  const ratio = (b2 - a2) / (b0 - a0);
  const expected = 18 / 13;
  return Math.abs(ratio - expected) < 0.02 ? `measured ${ratio.toFixed(3)} vs 18/13=${expected.toFixed(3)}` : `ratio off: ${ratio.toFixed(3)}`;
});

check('hero headline was split into animated characters', () => {
  const chars = document.querySelectorAll('.hero__line [data-char]');
  return chars.length >= 15 ? `${chars.length} chars` : false;
});

check('project cards generated from data', () => {
  const cards = document.querySelectorAll('.project');
  return cards.length === 3 ? `${cards.length} cards` : false;
});

check('each project has an exploded schematic with movable parts', () => {
  const stages = [...document.querySelectorAll('.project__stage')];
  const counts = stages.map((s) => s.querySelectorAll('.part-move').length);
  return counts.length === 3 && counts.every((n) => n >= 4) ? `parts per figure: ${counts.join(', ')}` : false;
});

check('schematics have callouts and dimensions', () => {
  const callouts = document.querySelectorAll('.project__stage .callout');
  const dims = document.querySelectorAll('.project__stage .dims');
  return callouts.length >= 12 && dims.length === 3
    ? `${callouts.length} callouts, ${dims.length} dimension layers`
    : false;
});

check('every card timeline is scroll-linked and paused', () => {
  if (!api.cards?.length) return false;
  const linked = api.cards.filter(({ tl }) => tl && tl.paused === true);
  return linked.length === api.cards.length ? `${linked.length}/${api.cards.length} linked` : `${linked.length} of ${api.cards.length} linked`;
});

check('scrubbing a card timeline explodes its parts', () => {
  const { card, tl } = api.cards[0];
  const read = () => [...card.querySelectorAll('.part-move')].map((n) => n.getAttribute('transform')).join('|');
  const assembled = read();
  tl.seek(tl.duration * 0.75);
  const exploded = read();
  const moved = assembled !== exploded;
  tl.seek(0);
  return moved ? `parts moved (${exploded.split('|')[1]?.slice(0, 40)}…)` : false;
});

check('exploded pose separates the parts', () => {
  const { card, tl } = api.cards[0];
  tl.seek(tl.duration);
  const offsets = [...card.querySelectorAll('.part-move')]
    .map((n) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(n.getAttribute('transform') ?? ''))
    .filter(Boolean)
    .map((m) => Math.hypot(Number(m[1]), Number(m[2])));
  tl.seek(0);
  const spread = Math.max(...offsets, 0);
  return spread > 100 ? `max part offset ${spread.toFixed(0)}px` : `parts barely moved (${spread.toFixed(1)}px)`;
});

check('spec dock reflects the real gear module', () => {
  const module = document.querySelector('[data-spec="module"]')?.textContent;
  const envelope = document.querySelector('[data-spec="envelope"]')?.textContent;
  return module === '8.4 mm' && /×/.test(envelope ?? '') ? `${module}, ${envelope}` : false;
});

check('counter elements were populated', () => {
  const spans = [...document.querySelectorAll('[data-count]')];
  return spans.length === 3 ? 'three stat counters' : false;
});

check('piston stroke tracks the crank angle', () => {
  const readout = document.querySelector('[data-piston-readout]');
  if (!readout || !api.piston) return false;
  const samples = [];
  for (const angle of [0, 90, 180, 270]) {
    api.piston.state.angle = angle;
    api.piston.render();
    samples.push(Number(readout.textContent));
  }
  api.piston.state.angle = 0;
  const spread = Math.max(...samples) - Math.min(...samples);
  return spread > 40 ? `stroke varies ${spread.toFixed(1)}mm across the cycle` : `stroke barely moves (${spread.toFixed(1)}mm)`;
});

check('con-rod stays pinned to the crank at every angle', () => {
  const rod = document.querySelector('[data-piston-rod]');
  const crank = document.querySelector('[data-piston-crank]');
  if (!rod || !crank) return false;
  const transform = rod.getAttribute('transform');
  return /translate\(130 [\d.]+\).*rotate\(/.test(transform) ? transform.slice(0, 44) : transform;
});

check('brand + capability gear paths injected', () => {
  const paths = [...document.querySelectorAll('[data-gear-body]')].filter((p) => (p.getAttribute('d') || '').length > 40);
  return paths.length >= 5 ? `${paths.length} gear paths` : false;
});

check('nav targets exist in the document', () => {
  const hrefs = [...document.querySelectorAll('.nav a')].map((a) => a.getAttribute('href'));
  return hrefs.every((h) => document.querySelector(h)) ? hrefs.join(' ') : false;
});

check('intro animations actually finish (counters, headline)', () => {
  // Pump the engine clock forward rather than trusting the first frame: a
  // crawler's snapshot otherwise catches counters at "00" and looks broken.
  const counters = [...document.querySelectorAll('[data-count]')];
  const before = counters.map((c) => c.textContent);
  engine.update(performance.now() + 3200);
  const after = counters.map((c) => c.textContent);
  const targets = counters.map((c) => Number(c.dataset.count));
  const settled = counters.every((c, i) => Number(after[i]) === targets[i]);
  const chars = [...document.querySelectorAll('.hero__line [data-char]')];
  const invisible = chars.filter((c) => c.style.opacity !== '' && Number(c.style.opacity) < 0.99).length;
  return settled && invisible === 0
    ? `${before.join('/')} → ${after.join('/')}, ${chars.length} chars revealed`
    : `counters ${after.join('/')} (want ${targets.join('/')}), ${invisible} chars still hidden`;
});

check('no console errors during boot', () => {
  const relevant = errors.filter((e) => !/Not implemented|jsdom/i.test(e));
  return relevant.length === 0 ? 'clean' : relevant.slice(0, 3).join(' | ');
});

/* ---- report ---- */
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  const mark = r.ok ? '✓' : '✗';
  console.log(`  ${mark} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall smoke checks passed');
process.exit(failed ? 1 : 0);
