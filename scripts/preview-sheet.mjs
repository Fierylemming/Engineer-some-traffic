/**
 * Renders a design proof of the sheet with the page's real typefaces, colours
 * and measured CSS rhythm.
 *
 * Why this exists: the sandbox cannot run a browser (Chromium downloads are
 * blocked), and Resvg has no CSS layout engine. So this script re-implements
 * the page's *flow* — paddings, type sizes and line-heights read from
 * src/styles/main.css — and draws the real generated rack alongside it.
 * It is a design proof, not a pixel-accurate screenshot.
 */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { Resvg } from '@resvg/resvg-js';

/* ------------------------------------------------------------------ tokens */
const css = readFileSync(new URL('../src/styles/main.css', import.meta.url), 'utf8');
const token = (name) => css.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
const BLUE = token('blue-1');
const BLUE_DEEP = token('blue-0');
const INK = token('ink');
const MAXW = parseInt(token('maxw'), 10);
const RAIL = parseInt(token('rail'), 10);
const ink = (a) => `rgba(238,244,251,${a})`;

const VW = 1440;
const VH = 900;
const FRAME = 40; // clamp(16px, 3vw, 40px) at 1440

// clamp() evaluation for viewport-relative sizes
const clamp = (min, vw, max) => Math.min(max, Math.max(min, (VW * vw) / 100));

const T = {
  display: 'Oswald',
  body: 'IBM Plex Sans',
  mono: 'JetBrains Mono',
};

/* ------------------------------------------------------------- boot the app */
const VIEWPORT = { width: VW, height: VH };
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
global.ResizeObserver = window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
global.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static' });
Object.defineProperty(document, 'fonts', { value: { status: 'loaded', ready: Promise.resolve() }, configurable: true });
Object.defineProperty(window, 'innerWidth', { value: VIEWPORT.width, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: VIEWPORT.height, configurable: true });
Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5200, configurable: true });
let scrollY = 0;
Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
window.scrollTo = ({ top }) => { scrollY = top ?? 0; };
window.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width: RAIL, height: VH, right: RAIL, bottom: VH });
Object.defineProperty(window.Element.prototype, 'clientWidth', { configurable: true, get() { return RAIL; } });
window.Element.prototype.setPointerCapture = () => {};

const { init } = await import('../src/app.js');
const api = init();
const { projects, plane } = api;
const barWidth = api.rack.geometry.barWidth || 74;

mkdirSync('artifacts', { recursive: true });

/* --------------------------------------------------------- the rack drawing */
api.rack.setProgress(0.24);
const rackSvg = document.getElementById('rack').querySelector('svg');
const PAINT = {
  'rack__spine': 'stroke-width="1" stroke-opacity="0.35"',
  'rack__ticks': 'stroke-width="0.7" stroke-opacity="0.2"',
  'rack__teeth': 'stroke-width="1.35" stroke-opacity="0.72"',
  'rack__gear-outline': `fill="${BLUE_DEEP}" stroke-width="1.5" stroke-opacity="1"`,
  'rack__gear-detail': 'stroke-width="0.9" stroke-opacity="0.6"',
  'rack__gear-hub': 'fill="#eef4fb" fill-opacity="0.14" stroke-width="1.3"',
  'rack__gear-bore': `fill="${BLUE_DEEP}" stroke-width="1"`,
  'rack__gear-cross': 'stroke-width="0.8" stroke-opacity="0.35"',
  'rack__station': 'fill="#eef4fb" fill-opacity="0.34" stroke="none" font-family="JetBrains Mono" font-size="8"',
};
let rackInner = rackSvg.innerHTML;
for (const [cls, paint] of Object.entries(PAINT)) {
  const re = new RegExp(`class="${cls}"([^>]*)`, 'g');
  rackInner = rackInner.replace(re, (_m, rest) => {
    const extra = paint
      .split(/\s+(?=[a-z-]+=)/)
      .filter((a) => !new RegExp(`\\b${a.split('=')[0]}=`).test(rest))
      .join(' ');
    return `${extra}${rest}`;
  });
}
rackInner = rackInner.replace(/role="slider"/g, '').replace(/tabindex="0"/g, '').replace(/aria-[a-z]+="[^"]*"/g, '');

/* ------------------------------------------------------------- flow helpers */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const parts = [];
let y = FRAME;

// content box: sheet padding is FRAME left, FRAME right of the rail
const contentLeft = FRAME + Math.max(0, (VW - RAIL - FRAME * 2 - MAXW) / 2);
const contentRight = contentLeft + Math.min(MAXW, VW - RAIL - FRAME * 2);
const CW = contentRight - contentLeft;

const text = (x, baseline, str, o = {}) => {
  const {
    font = T.body, size = 16, fill = INK, weight = 400,
    spacing = 0, anchor = 'start', upper = false, opacity = 1,
  } = o;
  parts.push(
    `<text x="${x.toFixed(1)}" y="${baseline.toFixed(1)}" font-family="${font}" font-size="${size}"` +
    ` font-weight="${weight}" fill="${fill}"${spacing ? ` letter-spacing="${spacing}"` : ''}` +
    `${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}` +
    `${opacity !== 1 ? ` fill-opacity="${opacity}"` : ''}>` +
    `${esc(upper ? String(str).toUpperCase() : str)}</text>`,
  );
};
const rule = (x1, yy, x2, opacity = 0.18, w = 1) =>
  parts.push(`<line x1="${x1.toFixed(1)}" y1="${yy.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${ink(opacity)}" stroke-width="${w}"/>`);

/* ------------------------------------------------------------ title block */
{
  const idSize = 10, nameSize = clamp(24, 3, 34);
  text(contentLeft, y + 11, 'SHEET 01 — PORTFOLIO · REV C', { font: T.mono, size: idSize, fill: ink(0.52), spacing: 3 });
  const nameBaseline = y + 11 + 8 + nameSize * 0.76;
  text(contentLeft, nameBaseline, '[YOUR NAME]', { font: T.display, size: nameSize * 1.3, fill: INK, spacing: 2 });

  // meta block, right aligned, baselines sitting on the name's baseline
  const meta = [['DRAWN', '2026'], ['UNITS', 'mm'], ['SCALE', '1:1']];
  let mx = contentRight;
  for (const [dt, dd] of [...meta].reverse()) {
    text(mx, nameBaseline - 14, dt, { font: T.mono, size: 9, fill: ink(0.34), anchor: 'end', spacing: 1 });
    text(mx, nameBaseline, dd, { font: T.mono, size: 10.5, fill: ink(0.9), anchor: 'end', spacing: 1 });
    mx -= 74;
  }
  y = nameBaseline + 8 + 12;
  rule(contentLeft, y, contentRight, 0.7, 1.5);
}

/* ------------------------------------------------------------------- hero */
{
  y += clamp(40, 8, 84); // .hero padding-top
  const eyebrow = 10.5;
  y += eyebrow * 0.75;
  parts.push(`<line x1="${contentLeft}" y1="${(y - 3).toFixed(1)}" x2="${contentLeft + 46}" y2="${(y - 3).toFixed(1)}" stroke="${ink(0.7)}"/>`);
  text(contentLeft + 60, y, 'MECHANICAL ENGINEER · [YOUR CITY]', { font: T.mono, size: eyebrow, fill: ink(0.52), spacing: 3 });

  y += clamp(18, 3, 30) + 10.5 * 0.3;
  const titleSize = clamp(40, 6.6, 92);
  const lead = titleSize * 0.94;
  y += titleSize * 0.75;
  text(contentLeft - 2, y, 'MECHANISMS,', { font: T.display, size: titleSize, fill: INK, spacing: 0.5 });
  y += lead;
  text(contentLeft - 2, y, 'DRAWN & BUILT.', { font: T.display, size: titleSize, fill: ink(0.52), spacing: 0.5 });

  y += titleSize * 0.25 + clamp(20, 3.2, 32);
  const ledeSize = clamp(15, 1.15, 16.5);
  const ledger = ledeSize * 1.6;
  y += ledeSize * 0.78;
  text(contentLeft, y, 'I design and build things that move — gear trains, fixtures and hardware,', { size: ledeSize, fill: ink(0.7) });
  y += ledger;
  text(contentLeft, y, 'taken from a sketch on paper to a part that holds load and turns true.', { size: ledeSize, fill: ink(0.7) });

  y += clamp(22, 3.2, 32) + 14;
  rule(contentLeft, y - 12, contentRight, 0.18);
  y += 10;
  const caps = ['MECHANISM DESIGN', 'ANALYSIS', 'DRAWING & GD&T', 'PROTOTYPE BUILD'];
  let cx = contentLeft + 14;
  for (const c of caps) {
    parts.push(`<rect x="${cx.toFixed(1)}" y="${(y - 4).toFixed(1)}" width="5" height="5" fill="none" stroke="${ink(0.52)}" transform="rotate(45 ${(cx + 2.5).toFixed(1)} ${(y - 1.5).toFixed(1)})"/>`);
    text(cx + 15, y, c, { font: T.mono, size: 10, fill: ink(0.7), spacing: 1 });
    cx += 15 + c.length * 7.6 + 20;
  }
  y += clamp(32, 5, 56) * 0.4;
}

/* ----------------------------------------------------------- section head */
const sectionHead = (num, title) => {
  const size = clamp(20, 2.2, 28);
  y += clamp(34, 5.5, 60);
  rule(contentLeft, y, contentRight, 0.18);
  y += 6 + size * 0.78;
  text(contentLeft, y - 4, String(num), { font: T.mono, size: 10.5, fill: ink(0.34), spacing: 2 });
  text(contentLeft + 52, y, title.toUpperCase(), { font: T.display, size, fill: INK, spacing: 2.6 });
  y += clamp(16, 2.6, 26);
};

/* ----------------------------------------------------------- project index */
sectionHead(2, 'Project index');
{
  rule(contentLeft, y, contentRight, 0.34);
  const numSize = 11;
  const titleSize = clamp(17, 1.7, 22);
  projects.forEach((p) => {
    y += 16;
    const titleBaseline = y + titleSize * 0.8;
    text(contentLeft + 4, titleBaseline, p.index, { font: T.mono, size: numSize, fill: ink(0.34), spacing: 1 });
    text(contentLeft + 42, titleBaseline, p.title, { font: T.display, size: titleSize, fill: INK, spacing: 0.4 });
    text(contentRight, titleBaseline, p.year, { font: T.mono, size: 10.5, fill: ink(0.34), anchor: 'end', spacing: 1.5 });

    y = titleBaseline + 5 + 13.5 * 0.78;
    // wrap the summary at the content measure
    const words = p.summary.split(' ');
    const maxChars = 96;
    let line = '';
    const lines = [];
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) { lines.push(line.trim()); line = w; } else line += ' ' + w;
    }
    if (line.trim()) lines.push(line.trim());
    for (const l of lines.slice(0, 2)) {
      text(contentLeft + 42, y, l, { size: 13.5, fill: ink(0.52) });
      y += 13.5 * 1.55;
    }
    y += 2;
    text(contentLeft + 42, y + 8, p.specs.map((s) => `${s.label.toUpperCase()}  ${s.value}`).join('    ·    '), {
      font: T.mono, size: 10, fill: ink(0.52), spacing: 0.6,
    });
    y += 8 + 16;
    rule(contentLeft, y, contentRight, 0.18);
  });
  y += clamp(34, 5.5, 60) * 0.4;
}

/* ------------------------------------------------------------ plane sheet */
sectionHead(3, 'Twin-boom camera plane');
{
  text(contentLeft, y + 10.5 * 0.78, plane.subtitle, {
    font: T.mono, size: 10.5, fill: ink(0.52), spacing: 1.9, upper: true,
  });
  y += 10.5 * 0.78 + clamp(20, 3, 30);

  // The drawing rides in as real markup: the page's drawing, not a redraw.
  const view = plane.drawing;
  // Swap the drawing's <svg> wrapper for one we place ourselves. Splitting on
  // the closing quote of the opening tag — not on `>` — is deliberate: `>`
  // occurs first inside `xmlns="http://www.w3.org/2000/svg"`.
  const openEnd = view.svg.indexOf('><') + 1;
  const inner = view.svg.slice(openEnd, view.svg.lastIndexOf('</svg>'))
    .replace(/currentColor/g, ink(1));
  const svgMarkup = view.svg;
  const gap = clamp(10, 1.8, 26);
  const plateW = CW;
  const vb = (svgMarkup.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) || [0, 1, 1]);
  const plateH = Math.round((plateW * Number(vb[2])) / Number(vb[1]));
  parts.push(`<rect x="${contentLeft}" y="${(y).toFixed(1)}" width="${plateW}" height="${plateH}" fill="${BLUE_DEEP}"/>`);
  parts.push(
    `<svg x="${(contentLeft + gap).toFixed(1)}" y="${(y + gap).toFixed(1)}" ` +
    `width="${plateW - gap * 2}" height="${plateH - gap * 2}" >` +
    inner +
    '</svg>',
  );
  y += plateH + 12;

  text(contentLeft, y + 9, view.caption.toUpperCase(), { font: T.mono, size: 9.5, fill: ink(0.34), spacing: 1 });
  // the explode slider, drawn as it renders: hairline track, square grip
  {
    const trackW = 168;
    const tx = contentRight - trackW;
    const ty = y + 12;
    text(contentRight, y + 4, '', { font: T.mono, size: 9.5 });
    text(tx - 12, ty + 3, 'EXPLODED', { font: T.mono, size: 9, fill: ink(0.34), anchor: 'end', spacing: 1.2 });
    rule(tx, ty, tx + trackW, 0.34);
    parts.push(`<rect x="${(tx - 4).toFixed(1)}" y="${(ty - 4).toFixed(1)}" width="9" height="9" fill="${INK}"/>`);
    text(tx + trackW + 10, ty + 3, '0%', { font: T.mono, size: 9, fill: ink(0.52), spacing: 1 });
  }
  y += 28 + clamp(20, 3, 32);

  // notes on the left, spec table on the right
  const leftW2 = Math.min(560, CW * 0.54);
  const rightX2 = contentLeft + leftW2 + 44;
  let ny = y;
  for (const para of plane.notes.slice(0, 2)) {
    const words = para.split(' ');
    let line = '';
    const maxC = Math.floor(leftW2 / 7.4);
    const lines = [];
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxC) { lines.push(line.trim()); line = w; } else line += ' ' + w;
    }
    if (line.trim()) lines.push(line.trim());
    for (const l of lines) {
      ny += 15 * 0.78;
      text(contentLeft, ny, l, { size: 15, fill: ink(0.7) });
      ny += 15 * 1.2;
    }
    ny += 10;
  }

  let sy = y;
  for (const group of plane.specs) {
    text(rightX2, sy + 9, group.group.toUpperCase(), {
      font: T.mono, size: 9.5, fill: ink(0.34), spacing: 2,
    });
    sy += 18;
    for (const [k, v] of group.rows) {
      text(rightX2, sy + 10, k.toUpperCase(), { font: T.mono, size: 9.5, fill: ink(0.52), spacing: 1.2 });
      text(rightX2 + 108, sy + 10, v, { font: T.mono, size: 11, fill: ink(0.9), spacing: 0.4 });
      sy += 26;
      rule(rightX2, sy - 6, contentRight, 0.18);
    }
    sy += 10;
  }
  y = Math.max(ny, sy) + clamp(10, 2, 18);
}

/* ------------------------------------------------------------------- notes */
sectionHead(4, 'Drawing notes');
{
  const colGap = 44;
  const leftW = Math.min(560, CW * 0.52);
  const rightX = contentLeft + leftW + colGap;
  const size = 15;
  const p1 = [
    "I'm a mechanical engineer working where a drawing becomes a part that",
    'actually spins — the bearing preload, the tolerance that lets a shaft',
    'turn without slop, the rig that catches the failure before a customer does.',
  ];
  const p2 = [
    'This is placeholder copy. Replace it with your own story, your',
    "schooling and the industries you've worked in.",
  ];
  let ny = y + size * 0.8;
  for (const l of p1) { text(contentLeft, ny, l, { size, fill: ink(0.7) }); ny += size * 1.65; }
  ny += size * 0.6;
  for (const l of p2) { text(contentLeft, ny, l, { size, fill: ink(0.7) }); ny += size * 1.65; }

  let sy = y;
  rule(rightX, sy, contentRight, 0.18);
  const specs = [
    ['FOCUS', 'Mechanisms · Rotordynamics · Test'],
    ['TOOLS', 'SolidWorks · Fusion 360 · ANSYS · Python'],
    ['BASED', '[Your city, country]'],
    ['STATUS', 'Open to opportunities'],
  ];
  for (const [dt, dd] of specs) {
    sy += 11 + 11 * 0.75;
    text(rightX, sy, dt, { font: T.mono, size: 9.5, fill: ink(0.34), spacing: 1.4 });
    text(rightX + 108, sy, dd, { font: T.mono, size: 11, fill: ink(0.9), spacing: 0.6 });
    sy += 11;
    rule(rightX, sy, contentRight, 0.18);
  }
  y = Math.max(ny, sy) + clamp(34, 5.5, 60) * 0.4;
}

/* The contact section was removed from the sheet. */

/* ------------------------------------------------------------------ footer */
{
  y += clamp(34, 5.5, 60) * 0.6;
  rule(contentLeft, y, contentRight, 0.7, 1.5);
  y += 16;
  text(contentLeft, y, '[YOUR NAME] · PORTFOLIO · SHEET 01', { font: T.mono, size: 9.5, fill: ink(0.34), spacing: 1.8 });
  text(contentRight, y, 'DRAWN IN PLAIN HTML, CSS & SVG', { font: T.mono, size: 9.5, fill: ink(0.34), anchor: 'end', spacing: 1.8 });
  y += 14;
  text(contentRight, y, '© 2026', { font: T.mono, size: 9.5, fill: ink(0.34), anchor: 'end', spacing: 1.8 });
  y += FRAME;
}

/* --------------------------------------------------------------- assemble */
const SHEET_H = Math.ceil(y);
// The rack SVG is built in rail-local coordinates (0..RAIL), so it has to be
// translated to the rail's place at the right edge of the sheet.
const railX = VW - RAIL;
const barX = api.rack.geometry.barLeft; // local
const foldY = FRAME + VH; // where the first viewport ends

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${VW}" height="${SHEET_H}" viewBox="0 0 ${VW} ${SHEET_H}">
  <defs>
    <pattern id="grid" width="26" height="26" patternUnits="userSpaceOnUse">
      <path d="M 26 0 L 0 0 0 26" fill="none" stroke="${ink(0.09)}" stroke-width="1"/>
    </pattern>
    <pattern id="grid5" width="130" height="130" patternUnits="userSpaceOnUse">
      <path d="M 130 0 L 0 0 0 130" fill="none" stroke="${ink(0.05)}" stroke-width="1"/>
    </pattern>
    <radialGradient id="lamp" cx="20%" cy="-8%" r="85%">
      <stop offset="0" stop-color="#78beff" stop-opacity="0.15"/>
      <stop offset="1" stop-color="#78beff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="vignette" cx="50%" cy="115%" r="80%">
      <stop offset="0" stop-color="#020a14" stop-opacity="0.45"/>
      <stop offset="1" stop-color="#020a14" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="${VW}" height="${SHEET_H}" fill="${BLUE}"/>
  <rect width="${VW}" height="${SHEET_H}" fill="url(#lamp)"/>
  <rect width="${VW}" height="${SHEET_H}" fill="url(#grid)"/>
  <rect width="${VW}" height="${SHEET_H}" fill="url(#grid5)"/>
  <rect width="${VW}" height="${SHEET_H}" fill="url(#vignette)"/>

  <g transform="translate(${railX} 0)">
    <rect x="${barX}" y="0" width="${RAIL - barX}" height="${SHEET_H}" fill="${BLUE_DEEP}"/>
    <line x1="${barX}" y1="0" x2="${barX}" y2="${SHEET_H}" stroke="${ink(0.35)}"/>
    <line x1="${barX - 12}" y1="0" x2="${barX - 12}" y2="${SHEET_H}" stroke="${ink(0.12)}"/>
    <g stroke="${INK}" fill="none" stroke-linejoin="round">${rackInner}</g>
  </g>

  ${parts.join('\n  ')}

  <!-- where a 900px-tall viewport ends; annotation, not part of the page -->
  <line x1="0" y1="${foldY}" x2="14" y2="${foldY}" stroke="#ff9f6e" stroke-opacity="0.9" stroke-width="2"/>
  <text x="22" y="${foldY + 4}" font-family="JetBrains Mono" font-size="10" fill="#ff9f6e" fill-opacity="0.9">first screen ends here (design proof only)</text>
</svg>`;

writeFileSync('artifacts/sheet-mock.svg', svg);

const fontFiles = [
  '.cache/preview-fonts/Oswald-Regular.ttf',
  '.cache/preview-fonts/Oswald-SemiBold.ttf',
  '.cache/preview-fonts/IBMPlexSans-Regular.ttf',
  '.cache/preview-fonts/IBMPlexSans-Medium.ttf',
  '.cache/preview-fonts/JetBrainsMono-Regular.ttf',
  '.cache/preview-fonts/JetBrainsMono-Medium.ttf',
];
const png = new Resvg(svg, {
  fitTo: { mode: 'width', value: 1240 },
  font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'IBM Plex Sans' },
}).render().asPng();
writeFileSync('artifacts/sheet-mock.png', png);
console.log('sheet-mock', `${VW}x${SHEET_H}`, '→ page height', SHEET_H, 'px');
process.exit(0);
