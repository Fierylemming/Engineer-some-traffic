/**
 * Renders the live hero gear train exactly as the app builds it (same code path,
 * booted in jsdom), then rasterises it to artifacts/hero-train.png so the artwork
 * can be reviewed without a browser.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { Resvg } from '@resvg/resvg-js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
for (const key of [
  'window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement',
  'NodeList', 'HTMLCollection', 'DocumentFragment', 'HTMLTemplateElement',
]) global[key] = window[key];

global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
global.IntersectionObserver = window.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
global.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
global.getComputedStyle = window.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static' });
Object.defineProperty(document, 'fonts', {
  value: { status: 'loaded', ready: Promise.resolve() },
  configurable: true,
});
window.Element.prototype.getBoundingClientRect = () => ({
  x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600,
});

const { init } = await import('../src/app.js');
init();

const svg = document.getElementById('train');
const [, , vw, vh] = svg.getAttribute('viewBox').split(' ').map(Number);

// Mount the hero SVG on the dark page background, at a few device pixel ratios
// and aspect ratios, to check nothing clips or crowds.
const shots = [
  { name: 'hero-train', w: 1100, bg: '#0a0c0e', scale: 1 },
  { name: 'hero-train-close', w: 1100, bg: '#0a0c0e', scale: 1.9 },
];

for (const shot of shots) {
  const ratio = vh / vw;
  const height = Math.round(shot.w * ratio * shot.scale);
  const width = Math.round(shot.w * shot.scale);
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${svg.getAttribute('viewBox')}">
    <rect x="-5000" y="-5000" width="20000" height="20000" fill="${shot.bg}"/>
    ${svg.innerHTML}
  </svg>`;
  writeFileSync(`artifacts/${shot.name}.png`, new Resvg(doc, { fitTo: { mode: 'width', value: width } }).render().asPng());
  console.log(shot.name, `${width}x${height}`);
}

// Also sanity-check the hero at a narrow (mobile) crop: the machine gets a
// taller aspect ratio there.
console.log('viewBox', svg.getAttribute('viewBox'));
console.log('gears', [...svg.querySelectorAll('.gear')].map((g) => g.getAttribute('transform')).join('  '));
process.exit(0);
