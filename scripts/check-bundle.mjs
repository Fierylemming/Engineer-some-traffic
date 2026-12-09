/**
 * Boots the *built* bundle (dist/) in jsdom to prove the production output
 * actually runs — not just that Vite emitted files.
 *
 * The dev-side smoke test exercises the source modules; this one catches
 * anything the bundler breaks (tree-shaking a needed export, a CSS import
 * that disappears, an asset path that only resolves in dev).
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8');
const jsFile = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1];
if (!jsFile) {
  console.error('✗ no bundled entry point found in dist/index.html');
  process.exit(1);
}

const VIEWPORT = { width: 1440, height: 900 };
const RAIL = 160;

const dom = new JSDOM(html, {
  url: 'http://localhost:4173/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const { window } = dom;
for (const k of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'NodeList', 'HTMLCollection', 'DocumentFragment', 'HTMLTemplateElement', 'Event']) {
  global[k] = window[k];
}
global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 8);
global.cancelAnimationFrame = (id) => clearTimeout(id);
window.requestAnimationFrame = global.requestAnimationFrame;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
global.ResizeObserver = window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
global.getComputedStyle = window.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static' });
Object.defineProperty(window.document, 'fonts', { value: { status: 'loaded', ready: Promise.resolve() }, configurable: true });
Object.defineProperty(window, 'innerWidth', { value: VIEWPORT.width, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: VIEWPORT.height, configurable: true });
Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5200, configurable: true });
let scrollY = 0;
Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
window.scrollTo = ({ top }) => { scrollY = top ?? 0; };
window.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: RAIL, bottom: VIEWPORT.height, width: RAIL, height: VIEWPORT.height });
Object.defineProperty(window.Element.prototype, 'clientWidth', { configurable: true, get() { return RAIL; } });
window.Element.prototype.setPointerCapture = () => {};

const errors = [];
console.error = (...a) => errors.push(a.join(' '));

window.eval(readFileSync(new URL(`assets/${jsFile}`, dist), 'utf8'));
window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
await new Promise((r) => setTimeout(r, 150));

const rows = document.querySelectorAll('.index__row');
const teeth = document.querySelector('.rack__teeth')?.getAttribute('d') ?? '';
const gear = document.querySelector('.rack__gear-outline')?.getAttribute('d') ?? '';
const carriage = document.querySelector('.rack__carriage');
const readout = document.querySelector('.rack__readout');

// The bundle minifies class names inside JS, so assert on rendered output.
const problems = [];
if (rows.length < 3) problems.push(`only ${rows.length} project rows`);
if (teeth.split('M').length - 1 < 20) problems.push('rack has no teeth');
if (gear.split('L').length < 30) problems.push('pinion outline missing');
if (!carriage) problems.push('scroll handle not mounted');
if (!readout?.textContent.includes('%')) problems.push('scroll readout empty');
if (errors.length) problems.push(`console errors: ${errors.slice(0, 2).join(' | ')}`);

console.log(`bundle ${jsFile}`);
console.log(`  project rows: ${rows.length}`);
console.log(`  rack teeth:   ${teeth.split('M').length - 1}`);
console.log(`  pinion:       ${gear.split('L').length} points`);
console.log(`  readout:      ${readout?.textContent.trim() ?? 'none'}`);
console.log(`  console:      ${errors.length ? errors.slice(0, 3) : 'clean'}`);

if (problems.length) {
  console.error(`\n✗ ${problems.join('; ')}`);
  process.exit(1);
}
console.log('\nproduction bundle boots clean');
process.exit(0);
