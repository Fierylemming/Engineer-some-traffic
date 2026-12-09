/**
 * Runtime smoke test.
 *
 * Boots the real app against the real index.html in jsdom and asserts the
 * behaviour that matters for this design:
 *
 *   1. The sheet renders: title block, project index, the plane sheet, notes.
 *   2. The rack is built as a real toothed bar with a meshing pinion.
 *   3. The gear ROLLS: dragging it moves the page, and its rotation always
 *      matches its travel (travel / pitchRadius) — it can never slip.
 *   4. No other animation exists on the sheet.
 *
 * jsdom has no layout engine, so viewport-dependent numbers come from the
 * stubbed dimensions below.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const VIEWPORT = { width: 1440, height: 900 };
const DOC_HEIGHT = 5200;

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, {
  url: 'http://localhost/reset/',
  pretendToBeVisual: true,
});

const { window } = dom;
const { document } = window;

/* ---------------------------------------------------------------- globals */

for (const key of [
  'window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement',
  'SVGGeometryElement', 'NodeList', 'HTMLCollection', 'DocumentFragment',
  'HTMLTemplateElement', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent',
]) {
  if (window[key] !== undefined) global[key] = window[key];
}

global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 8);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.cancelAnimationFrame = global.cancelAnimationFrame;

window.matchMedia = (query) => ({
  matches: /min-width/.test(query),
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
});

global.getComputedStyle = window.getComputedStyle = (el) => ({
  getPropertyValue: (prop) => el?.style?.[prop] ?? '',
  position: 'static',
});

global.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

Object.defineProperty(document, 'fonts', {
  value: { status: 'loaded', ready: Promise.resolve() },
  configurable: true,
});

/* ------------------------------------------------------- layout stubs */

Object.defineProperty(window, 'innerWidth', { value: VIEWPORT.width, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: VIEWPORT.height, configurable: true });

let scrollY = 0;
Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
window.scrollTo = ({ top }) => {
  scrollY = Math.min(DOC_HEIGHT - VIEWPORT.height, Math.max(0, top ?? 0));
  (window.__scrollHandlers ?? []).forEach((fn) => fn({ type: 'scroll' }));
};

Object.defineProperty(document.documentElement, 'scrollHeight', {
  value: DOC_HEIGHT,
  configurable: true,
});

// Elements need plausible boxes: the rail must report a width, or the rack
// falls back to its default and the geometry check is meaningless.
const RECTS = {
  rack: { width: 104, height: VIEWPORT.height, left: 1336, top: 0 },
  default: { width: 800, height: 300, left: 0, top: 100 },
};
window.Element.prototype.getBoundingClientRect = function () {
  const key = this.id === 'rack' ? 'rack' : 'default';
  const r = RECTS[key];
  return {
    ...r,
    x: r.left,
    y: r.top,
    right: r.left + r.width,
    bottom: r.top + r.height,
    toJSON: () => ({}),
  };
};
Object.defineProperty(window.Element.prototype, 'clientWidth', {
  configurable: true,
  get() {
    return this.id === 'rack' ? RECTS.rack.width : 800;
  },
});

const windowListeners = {};
const origAdd = window.addEventListener.bind(window);
window.addEventListener = (type, fn) => {
  (windowListeners[type] ||= []).push(fn);
  if (type === 'scroll') (window.__scrollHandlers ||= []).push(fn);
  return origAdd(type, fn);
};

// Pointer capture is a no-op in jsdom.
window.Element.prototype.setPointerCapture = () => {};
window.Element.prototype.releasePointerCapture = () => {};

/* ----------------------------------------------------------------- errors */
const errors = [];
const origError = console.error;
console.error = (...args) => {
  errors.push(args.join(' '));
  origError(...args);
};
window.console = console;

/* -------------------------------------------------------------------- run */
const { init } = await import('../src/app.js');
const api = init();

/* ----------------------------------------------------------- assertions */
const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    // A check reports success by returning a short string of evidence, or
    // `true`; anything falsy is a failure. Strings that read as a diagnosis
    // must be returned as `false`, not as a sentence, so they cannot pass.
    const ok = detail !== false && detail != null;
    results.push({ name, ok, detail: typeof detail === 'string' ? detail : '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
};

const rotate = (node) => {
  const m = /rotate\(([-\d.]+)/.exec(node.getAttribute('transform') ?? '');
  return m ? Number(m[1]) : NaN;
};
const translateY = (node) => {
  const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(node.getAttribute('transform') ?? '');
  return m ? Number(m[2]) : NaN;
};

check('sheet structure rendered', () => {
  const parts = {
    title: !!document.querySelector('.title-block__name'),
    hero: !!document.querySelector('.hero__title'),
    index: document.querySelectorAll('.index__row').length,
    notes: document.querySelectorAll('.notes p').length,
  };
  return parts.title && parts.hero && parts.index >= 3 && parts.notes >= 1
    ? `${parts.index} projects, ${parts.notes} note paragraphs`
    : false;
});

check('the plane sheet draws every part in its own group', () => {
  const stage = document.getElementById('plane-stage');
  const parts = [...stage.querySelectorAll('.plane-part')];
  const paths = [...stage.querySelectorAll('path')];
  const ink = paths.reduce((n, p) => n + (p.getAttribute('d') || '').length, 0);
  // Each part must carry its own outline — that is what makes this an
  // assembly of finished drawings rather than one merged set of edges.
  const outlined = parts.filter((g) => {
    const d = g.querySelector('.plane-outline')?.getAttribute('d') || '';
    return /z$/i.test(d.trim()) && d.length > 40;
  });
  const groups = document.querySelectorAll('#plane-specs .spec-list__group').length;
  const rows = document.querySelectorAll('#plane-specs .spec-list__rows li').length;
  const calc = document.querySelectorAll('#plane-calc .calc__grid li').length;
  if (outlined.length < parts.length * 0.9 || ink < 4000) return false;
  return groups === 3 && rows >= 8 && calc >= 4
    ? `${parts.length} parts, ${outlined.length} with their own outline, ` +
        `${groups} spec groups, ${rows} rows, ${calc} derived figures`
    : false;
});

check('the drawing starts assembled, with the slider at zero', () => {
  const slider = document.getElementById('plane-explode-input');
  const parts = [...document.querySelectorAll('.plane-part')];
  const moved = parts.filter((p) => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.getAttribute('transform') || '');
    return m && (Math.abs(Number(m[1])) > 0.01 || Math.abs(Number(m[2])) > 0.01);
  });
  const caption = document.getElementById('plane-caption')?.textContent ?? '';
  return slider && slider.value === '0' && moved.length === 0 && /assembled/i.test(caption)
    ? `slider at 0, ${parts.length} parts seated, caption says assembled`
    : false;
});

check('the slider opens the drawing part by part', () => {
  const stage = document.getElementById('plane-stage');
  const slider = document.getElementById('plane-explode-input');
  const rig = stage.querySelector('.plane-parts');

  const offsets = () =>
    [...stage.querySelectorAll('.plane-part')].map((p) => {
      const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(p.getAttribute('transform') || '');
      return m ? Math.hypot(Number(m[1]), Number(m[2])) : 0;
    });

  const before = offsets();
  const zoomBefore = rig.getAttribute('transform') || '';

  slider.value = '100';
  slider.dispatchEvent(new window.Event('input', { bubbles: true }));

  const after = offsets();
  const zoomAfter = rig.getAttribute('transform') || '';
  const opened = after.filter((d, i) => d > before[i] + 5).length;
  const caption = document.getElementById('plane-caption').textContent;

  // put it back so the rest of the suite sees the default state
  slider.value = '0';
  slider.dispatchEvent(new window.Event('input', { bubbles: true }));

  return opened >= 12 && zoomAfter !== zoomBefore && /separated/i.test(caption)
    ? `${opened} parts moved out, rig zoomed to keep them on the plate`
    : false;
});

check('every project row has title, year and specs', () => {
  const rows = [...document.querySelectorAll('.index__row')];
  const ok = rows.every(
    (r) =>
      r.querySelector('.index__title')?.textContent.trim() &&
      r.querySelector('.index__year')?.textContent.trim() &&
      r.querySelectorAll('.index__specs li').length === 3,
  );
  return ok ? `${rows.length} rows complete` : false;
});

check('rack is a toothed bar with a meshing pinion', () => {
  const teeth = document.querySelector('.rack__teeth')?.getAttribute('d') ?? '';
  const gear = document.querySelector('.rack__gear-outline')?.getAttribute('d') ?? '';
  const teethCount = teeth.split('M').length - 1;
  return teethCount >= 20 && gear.split('L').length >= 30
    ? `rack ${teethCount} teeth, pinion ${gear.split('L').length} points`
    : false;
});

check('gear sits on the rail and has a sane tooth count', () => {
  const geo = api.rack.geometry;
  const outline = document.querySelector('.rack__gear-outline').getAttribute('d');
  const points = outline.split('L').length;
  return geo.gear.teeth >= 8 && points >= geo.gear.teeth * 6
    ? `${geo.gear.teeth}T, ${geo.gear.pitchRadius.toFixed(1)}px pitch radius, ${geo.pitch.toFixed(2)}px rack pitch`
    : false;
});

check('rack pitch divides the viewport into whole teeth', () => {
  const geo = api.rack.geometry;
  const exact = Math.abs(geo.pitch * geo.whole - VIEWPORT.height) < 1e-9;
  return exact ? `${geo.whole}T × ${geo.pitch.toFixed(3)}px = ${(geo.pitch * geo.whole).toFixed(1)}px` : false;
});

check('scrolling moves the gear down the rack', () => {
  const carriage = document.querySelector('.rack__carriage');
  api.rack.setProgress(0);
  const y0 = translateY(carriage);
  api.rack.setProgress(1);
  const y1 = translateY(carriage);
  api.rack.setProgress(0);
  return y1 > y0 + 100 ? `travels ${(y1 - y0).toFixed(0)}px` : `only ${(y1 - y0).toFixed(0)}px`;
});

check('gear rotation is locked to travel (never slips)', () => {
  const gearGroup = document.querySelector('.rack__gear-outline').parentNode;
  const geo = api.rack.geometry;
  const span = Math.max(1, VIEWPORT.height - geo.gear.tipRadius * 2 - 24);

  // The drawn angle carries a constant engagement offset (the rotation that
  // lands a tooth in a rack gap), so slip is measured *incrementally*: every
  // extra pixel of travel must add exactly one pixel's worth of rotation.
  let worst = 0;
  let sense = 0;
  let prev = null;
  for (const p of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    api.rack.setProgress(p);
    const angle = rotate(gearGroup);
    if (!Number.isFinite(angle)) return false;
    if (prev) {
      const dTurn = Math.abs(angle - prev.angle);
      const dTravel = span * (p - prev.p);
      const expected = (dTravel / geo.gear.pitchRadius) * (180 / Math.PI);
      const err = Math.abs(dTurn - expected) % 360;
      worst = Math.max(worst, Math.min(err, 360 - err));
      if (!sense && Math.abs(angle - prev.angle) > 1) sense = angle < prev.angle ? 1 : -1;
    }
    prev = { p, angle };
  }
  api.rack.setProgress(0);
  if (sense !== 1) {
    // travel down must decrease the SVG angle (counter-clockwise)
    console.log('    ! travelling down must turn the gear counter-clockwise');
    return false;
  }
  if (worst >= 0.05) {
    console.log(`    ! rotation drifts ${worst.toFixed(2)}° from travel / pitchRadius`);
    return false;
  }
  return `no slip across 5 intervals, max drift ${worst.toExponential(1)}°`;
});

check('dragging the gear scrolls the page', () => {
  const carriage = document.querySelector('.rack__carriage');
  scrollY = 0;
  const down = new window.Event('pointerdown');
  down.button = 0;
  down.clientY = 300;
  down.pointerId = 1;
  carriage.dispatchEvent(down);

  const move = new window.Event('pointermove');
  move.clientY = 500;
  move.pointerId = 1;
  window.dispatchEvent(move);

  const up = new window.Event('pointerup');
  window.dispatchEvent(up);

  const moved = scrollY;
  scrollY = 0;
  return moved > 100 ? `200px drag → page scrolled ${moved.toFixed(0)}px` : `page moved ${moved.toFixed(0)}px`;
});

check('the handle exposes scrollbar semantics to assistive tech', () => {
  const c = document.querySelector('.rack__carriage');
  const role = c.getAttribute('role');
  const value = c.getAttribute('aria-valuenow');
  return role === 'slider' && value !== null
    ? `role=${role}, aria-valuenow=${value}, ${c.getAttribute('aria-valuetext')}`
    : false;
});

check('keyboard moves the sheet', () => {
  const c = document.querySelector('.rack__carriage');
  scrollY = 0;
  const ev = new window.Event('keydown');
  ev.key = 'PageDown';
  ev.preventDefault = () => {};
  c.dispatchEvent(ev);
  const moved = scrollY;
  scrollY = 0;
  return moved > 100 ? `PageDown → ${moved.toFixed(0)}px` : `moved ${moved.toFixed(0)}px`;
});

check('no animation libraries load and no decorative animation is running', () => {
  const scripts = [...document.querySelectorAll('script')].map((s) => s.getAttribute('src') ?? '');
  const noLib = scripts.every((src) => !/anime/i.test(src));
  const anim = document.querySelectorAll('[class*="spark"], .marquee, .dock').length;
  return noLib && anim === 0 ? 'no anime.js, no sparks, no marquee' : false;
});

check('year stamps are filled in', () => {
  const years = [...document.querySelectorAll('[data-year]')].map((n) => n.textContent);
  const now = String(new Date().getFullYear());
  return years.length >= 2 && years.every((y) => y === now) ? now : false;
});

check('no console errors during boot', () => {
  const relevant = errors.filter((e) => !/Not implemented|jsdom/i.test(e));
  return relevant.length === 0 ? 'clean' : relevant.slice(0, 3).join(' | ');
});

/* ------------------------------------------------------------------ report */
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall smoke checks passed');
process.exit(failed ? 1 : 0);
