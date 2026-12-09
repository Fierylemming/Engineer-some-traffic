/**
 * Renders the live rack-and-pinion drawing to artifacts/ with the sheet's real
 * blueprint colours, so the artwork can be reviewed without a browser.
 *
 * Boots the actual component in jsdom, then re-mounts its SVG with the ink
 * colours inlined (the browser gets these from CSS).
 */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { Resvg } from '@resvg/resvg-js';

const VIEWPORT = { width: 1440, height: 900 };
const RAIL = 160;
const BAR = 74;
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

for (const k of [
  'window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement',
  'NodeList', 'HTMLCollection', 'DocumentFragment', 'HTMLTemplateElement', 'Event',
]) global[k] = window[k];

global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 8);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
global.ResizeObserver = window.ResizeObserver = class {
  observe() {} unobserve() {} disconnect() {}
};
global.getComputedStyle = window.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static' });
Object.defineProperty(document, 'fonts', { value: { status: 'loaded', ready: Promise.resolve() }, configurable: true });
Object.defineProperty(window, 'innerWidth', { value: VIEWPORT.width, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: VIEWPORT.height, configurable: true });
Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5200, configurable: true });
let scrollY = 0;
Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
window.scrollTo = ({ top }) => { scrollY = top ?? 0; };
window.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width: RAIL, height: 900, right: RAIL, bottom: 900 });
Object.defineProperty(window.Element.prototype, 'clientWidth', { configurable: true, get() { return RAIL; } });
window.Element.prototype.setPointerCapture = () => {};

const { init } = await import('../src/app.js');
const api = init();

mkdirSync('artifacts', { recursive: true });

const INK = '#eef4fb';
const BLUE = '#0f3358';

/**
 * Recolour the built SVG for standalone rendering. In the browser these come
 * from CSS; here each class gets explicit paint so Resvg can draw it.
 */
const PAINT = {
  'rack__teeth': 'stroke-width="1.4" stroke-opacity="0.7"',
  'rack__spine': 'stroke-width="1" stroke-opacity="0.35"',
  'rack__ticks': 'stroke-width="0.7" stroke-opacity="0.2"',
  'rack__gear-outline': 'fill="rgba(10,36,64,0.35)" stroke-width="1.6" stroke-opacity="1"',
  'rack__gear-detail': 'stroke-width="1" stroke-opacity="0.7"',
  'rack__gear-hub': 'fill="#eef4fb" fill-opacity="0.14" stroke-width="1.2"',
  'rack__gear-bore': 'fill="#0f3358" stroke-width="1"',
  'rack__gear-cross': 'stroke-width="0.8" stroke-opacity="0.35"',
  'rack__station': 'fill="#eef4fb" fill-opacity="0.4" stroke="none" font-family="monospace" font-size="8"',
};

function renderRail(progress, name, { scale = 3 } = {}) {
  api.rack.setProgress(progress);
  const svg = document.getElementById('rack').querySelector('svg');

  // Strip class attributes (Resvg has no stylesheet) and inject explicit paint,
  // but never duplicate an attribute the element already carries.
  let inner = svg.innerHTML;
  for (const [cls, paint] of Object.entries(PAINT)) {
    const re = new RegExp(`class="${cls}"([^>]*)`, 'g');
    inner = inner.replace(re, (_m, rest) => {
      const extra = paint
        .split(/\s+(?=[a-z-]+=)/)
        .filter((attr) => {
          const name = attr.split('=')[0];
          return !new RegExp(`\\b${name}=`).test(rest);
        })
        .join(' ');
      return `${extra}${rest}`;
    });
  }
  // The carriage group carries role/tabindex; strip non-paint attributes Resvg dislikes.
  inner = inner.replace(/role="slider"/g, '').replace(/tabindex="0"/g, '')
               .replace(/aria-[a-z]+="[^"]*"/g, '');

  const geo = api.rack.geometry;
  const barX = geo.barLeft;
  const standalone = `<svg xmlns="http://www.w3.org/2000/svg" width="${RAIL}" height="${VIEWPORT.height}" viewBox="0 0 ${RAIL} ${VIEWPORT.height}">
  <rect width="${RAIL}" height="${VIEWPORT.height}" fill="${BLUE}"/>
  <rect x="${barX}" y="0" width="${RAIL - barX}" height="${VIEWPORT.height}" fill="#0a2440"/>
  <line x1="${barX}" y1="0" x2="${barX}" y2="${VIEWPORT.height}" stroke="#eef4fb" stroke-opacity="0.35"/>
  <line x1="${barX - 12}" y1="0" x2="${barX - 12}" y2="${VIEWPORT.height}" stroke="#eef4fb" stroke-opacity="0.12"/>
  <g stroke="${INK}" fill="none" stroke-linejoin="round">${inner}</g>
</svg>`;

  writeFileSync(`artifacts/${name}.png`, new Resvg(standalone, { fitTo: { mode: 'width', value: Math.round(RAIL * scale) } }).render().asPng());
  writeFileSync(`artifacts/${name}.svg`, standalone);
  console.log(name, `progress=${progress}`, `gear ${api.rack.geometry.gear.teeth}T`);
}

renderRail(0, 'rack-top');
renderRail(0.5, 'rack-middle');
renderRail(1, 'rack-bottom');
process.exit(0);
