import { makeGear, circlePath, polygonPath, polar } from '../lib/gear-math.js';

/**
 * Exploded-view schematics.
 *
 * Every figure uses the same structure:
 *
 *   <g class="part" data-anchor="translate(x y)">    static placement
 *     <g class="part-move">                          animated translate/rotate/scale
 *       ...geometry, local coordinates...
 *     </g>
 *   </g>
 *
 * The moving group starts at identity, so the authored pose IS the assembled
 * pose and the scroll timeline only adds offsets. That keeps the animation and
 * the offline preview in exact agreement.
 *
 * The public builders return { svg, parts, calloutLayer, dimLayer }:
 *   parts[i].move     group to animate
 *   parts[i].explode  { x, y, r, s } target offset
 */

const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, String(v));
  return node;
};

/** Viewbox. Every figure is authored inside this box with a 26px safe margin. */
export const VIEW = { w: 400, h: 330 };

const MONO = "'JetBrains Mono', ui-monospace, monospace";
const labelAttrs = (fill = '#8b95a1') => ({
  'font-family': MONO,
  'font-size': '7.2px',
  'letter-spacing': '0.14em',
  fill,
});

const PALETTE = {
  brass: ['#e6ad6d', '#a9662f', '#63380f'],
  steel: ['#eaf2f9', '#93a1ad', '#4b545d'],
  iron: ['#7d8792', '#464f58', '#1e2429'],
  dark: ['#4f5861', '#2b3238', '#101418'],
  hot: ['#ffbe8c', '#ff6b1a', '#9c3a05'],
};

function gradient(defs, id, stops, angle = 38) {
  const rad = (angle * Math.PI) / 180;
  const g = el('linearGradient', {
    id,
    x1: 0.5 - Math.cos(rad) / 2,
    y1: 0.5 - Math.sin(rad) / 2,
    x2: 0.5 + Math.cos(rad) / 2,
    y2: 0.5 + Math.sin(rad) / 2,
  });
  g.appendChild(el('stop', { offset: '0', 'stop-color': stops[0] }));
  g.appendChild(el('stop', { offset: '0.52', 'stop-color': stops[1] }));
  g.appendChild(el('stop', { offset: '1', 'stop-color': stops[2] }));
  defs.appendChild(g);
  return `url(#${id})`;
}

/** Hex bolt head centred on the local origin. */
function bolt(r = 5, fill = 'url(#p-steel)') {
  const g = el('g');
  const hex = Array.from({ length: 6 }, (_, i) => polar(r, i * 60 + 30));
  g.appendChild(
    el('path', {
      d: polygonPath(hex),
      fill,
      stroke: '#c7d3de',
      'stroke-width': 0.75,
      'stroke-linejoin': 'round',
    }),
  );
  g.appendChild(el('circle', { r: (r * 0.4).toFixed(2), fill: '#15191d', stroke: '#93a1ac', 'stroke-width': 0.55 }));
  return g;
}

/** Leader line + numbered caption. */
function callout({ from, to, index, name, anchor = 'start' }) {
  const g = el('g', { class: 'callout' });
  const elbow = to.x + (anchor === 'start' ? 11 : -11);
  g.appendChild(
    el('path', {
      class: 'callout__line',
      d: `M ${from.x} ${from.y} L ${to.x} ${to.y} L ${elbow} ${to.y}`,
      fill: 'none',
      stroke: '#3f4a54',
      'stroke-width': 0.8,
    }),
  );
  g.appendChild(el('circle', { cx: from.x, cy: from.y, r: 1.9, class: 'callout__dot', fill: '#ff6b1a' }));
  const dy = from.y > to.y ? -7 : 10;
  const num = el('text', { x: elbow + (anchor === 'start' ? 3 : -3), y: to.y + dy, 'text-anchor': anchor, ...labelAttrs('#ff8a3d') });
  num.textContent = index;
  g.appendChild(num);
  const label = el('text', { x: elbow + (anchor === 'start' ? 16 : -16), y: to.y + dy, 'text-anchor': anchor, ...labelAttrs() });
  label.textContent = name;
  g.appendChild(label);
  return g;
}

function dimension({ x1, y1, x2, y2, text }) {
  const g = el('g');
  g.appendChild(el('line', { x1, y1, x2, y2, stroke: '#46525c', 'stroke-width': 0.7, 'stroke-dasharray': '4 3', fill: 'none' }));
  g.appendChild(
    el('path', {
      d: `M ${x1} ${y1 - 5} L ${x1} ${y1 + 5} M ${x2} ${y2 - 5} L ${x2} ${y2 + 5}`,
      stroke: '#46525c',
      'stroke-width': 0.9,
      fill: 'none',
    }),
  );
  const t = el('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, 'text-anchor': 'middle', ...labelAttrs('#6b7884') });
  t.textContent = text;
  g.appendChild(t);
  return g;
}

function scene(project, build) {
  const svg = el('svg', {
    class: 'project__svg',
    viewBox: `0 0 ${VIEW.w} ${VIEW.h}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': `${project.title} — exploded view`,
  });
  const defs = el('defs');
  svg.appendChild(defs);
  const pal = {};
  for (const [key, stops] of Object.entries(PALETTE)) pal[key] = gradient(defs, `p-${key}`, stops);

  const parts = [];
  const part = (anchor, id, explode, draw) => {
    const outer = el('g', { class: 'part', transform: `translate(${anchor.x} ${anchor.y})`, 'data-part': id });
    const move = el('g', { class: 'part-move' });
    draw(move, pal);
    outer.appendChild(move);
    svg.appendChild(outer);
    parts.push({ move, explode, id });
    return outer;
  };

  const dimLayer = el('g', { class: 'dims', opacity: 0 });
  const calloutLayer = el('g', { class: 'callouts', opacity: 0 });
  build({ part, pal, dimLayer, calloutLayer });

  svg.appendChild(dimLayer);
  svg.appendChild(calloutLayer);
  return { svg, parts, calloutLayer, dimLayer };
}

const revolve = (gear, fill, edge, extra = {}) =>
  el('path', {
    d: gear.body,
    fill,
    'fill-rule': 'evenodd',
    stroke: edge,
    'stroke-width': 0.9,
    'stroke-linejoin': 'round',
    ...extra,
  });

/* ==========================================================================
   01 · GEARBOX — planetary reducer, stack pulled up-right along its axis.
   Assembled it reads as concentric hardware; exploded it becomes a shaft line.
   ========================================================================== */

export function gearboxExploded(project) {
  const module = 4.1;
  const ring = makeGear({ teeth: 34, module, fill: 'spoked', spokes: 6, hubRatio: 0.46, boreRatio: 0.26 });
  const planet = makeGear({ teeth: 11, module, fill: 'solid', boreRatio: 0.26 });
  const sun = makeGear({ teeth: 12, module, fill: 'solid', boreRatio: 0.4 });

  const A = { x: 178, y: 200 }; // assembled stack centre — every stage is concentric here
  const u = { x: 0.58, y: -0.815 }; // explosion direction, mostly upward so the right edge stays free for labels
  const S = 46; // spacing between stages once exploded

  // Assembled, every stage sits on the same axis; only the explode offset
  // separates them, which is what the scroll timeline animates.
  const at = () => A;

  const result = scene(project, ({ part, dimLayer, calloutLayer }) => {
    // Mounting bracket (fixed, but drawn behind the stack).
    part({ x: A.x, y: A.y }, '0-bracket', { x: 0, y: 0 }, (g, pal) => {
      g.appendChild(el('rect', { x: -88, y: 74, width: 176, height: 11, rx: 2, fill: pal.dark, stroke: '#69747e', 'stroke-width': 0.8 }));
      g.appendChild(el('rect', { x: -46, y: 58, width: 92, height: 17, rx: 2, fill: pal.iron, stroke: '#93a1ac', 'stroke-width': 0.7 }));
      for (const x of [-78, 78]) {
        const b = bolt(3.2);
        b.setAttribute('transform', `translate(${x} 79.5)`);
        g.appendChild(b);
      }
    });

    // 01 ring gear
    part(A, '01-ring', { x: u.x * S * 0, y: u.y * S * 0, r: 0 }, (g, pal) => {
      g.appendChild(revolve(ring, pal.iron, '#c3d0da'));
      g.appendChild(el('path', { d: ring.rimCircle, fill: 'none', stroke: '#12161a', 'stroke-width': 1.8, opacity: 0.75 }));
      g.appendChild(el('path', { d: ring.pitchCircle, fill: 'none', stroke: '#ff6b1a', 'stroke-width': 0.55, 'stroke-dasharray': '3 4', opacity: 0.7 }));
    });

    // 02 planet carrier
    part(at(1), '02-carrier', { x: u.x * S, y: u.y * S, r: 15 }, (g, pal) => {
      const orbit = ring.pitchRadius - planet.pitchRadius;
      g.appendChild(el('path', { d: circlePath(orbit), fill: 'none', stroke: '#93a1ac', 'stroke-width': 1.1 }));
      for (const a of [0, 120, 240]) {
        const p = polar(orbit, a - 90);
        const pg = el('g', { transform: `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})` });
        pg.appendChild(revolve(planet, pal.brass, '#f5d0a4'));
        pg.appendChild(el('circle', { r: planet.boreRadius, fill: '#0b0d0f', stroke: '#f5d0a4', 'stroke-width': 0.55 }));
        const b = bolt(2.4);
        pg.appendChild(b);
        g.appendChild(pg);
      }
      g.appendChild(el('circle', { r: 11, fill: pal.dark, stroke: '#c3d0da', 'stroke-width': 0.8 }));
      g.appendChild(el('circle', { r: 5, fill: '#0b0d0f', stroke: '#93a1ac', 'stroke-width': 0.6 }));
    });

    // 03 sun gear
    part(at(2), '03-sun', { x: u.x * S * 2, y: u.y * S * 2, r: 38 }, (g, pal) => {
      g.appendChild(revolve(sun, pal.hot, '#ffd6b5'));
      g.appendChild(el('circle', { r: sun.boreRadius, fill: '#150c05', stroke: '#ffd6b5', 'stroke-width': 0.55 }));
    });

    // 04 output shaft boss
    part(at(3), '04-shaft', { x: u.x * S * 3, y: u.y * S * 3, r: 0 }, (g, pal) => {
      g.appendChild(el('circle', { r: 19, fill: pal.steel, stroke: '#eef5fc', 'stroke-width': 0.85 }));
      g.appendChild(el('circle', { r: 11, fill: 'none', stroke: '#5a646d', 'stroke-width': 0.65 }));
      g.appendChild(el('circle', { r: 7, fill: '#0b0d0f' }));
      g.appendChild(el('path', { d: 'M -19 0 L 19 0 M 0 -19 L 0 19', stroke: '#7d8994', 'stroke-width': 0.4, opacity: 0.5 }));
    });

    // 05 bearing cap
    part(at(4), '05-cap', { x: u.x * S * 4, y: u.y * S * 4, r: 22 }, (g, pal) => {
      g.appendChild(el('circle', { r: 23, fill: pal.dark, stroke: '#c3d0da', 'stroke-width': 0.85 }));
      g.appendChild(el('circle', { r: 14, fill: 'none', stroke: '#7d8994', 'stroke-width': 0.6, 'stroke-dasharray': '2 2.5' }));
      for (let i = 0; i < 6; i++) {
        const p = polar(18, i * 60 + 30);
        const b = bolt(2.3);
        b.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`);
        g.appendChild(b);
      }
    });

    // Axis line, drawn between stages so the exploded stack still reads as one shaft.
    const axisLine = el('line', {
      x1: A.x - u.x * 22, y1: A.y - u.y * 22,
      x2: A.x + u.x * (S * 4 + 18), y2: A.y + u.y * (S * 4 + 18),
      stroke: '#7c8791', 'stroke-width': 0.55, 'stroke-dasharray': '5 4', opacity: 0, 'data-axis': 'true',
    });
    dimLayer.appendChild(axisLine);

    dimLayer.appendChild(dimension({ x1: 62, y1: 312, x2: 238, y2: 312, text: 'Ø 139 mm' }));
    dimLayer.appendChild(
      (() => {
        const t = el('text', { x: 274, y: 308, ...labelAttrs('#ff8a3d') });
        t.textContent = 'RATIO 34:1';
        return t;
      })(),
    );

    // Callout anchors are derived from the exploded positions, and both the
    // sources and the label targets are ordered down the page, so leaders can
    // never cross one another.
    const stage = (i, dx = 0, dy = 0) => ({ x: A.x + u.x * S * i + dx, y: A.y + u.y * S * i + dy });
    calloutLayer.appendChild(callout({ from: { x: A.x - 62, y: A.y + 56 }, to: { x: 16, y: 288 }, index: '01', name: 'RING GEAR' }));
    calloutLayer.appendChild(callout({ from: { x: 214, y: 240 }, to: { x: 380, y: 236 }, index: '02', name: 'PLANET SET', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: stage(2, 22, 10), to: { x: 380, y: 174 }, index: '03', name: 'SUN GEAR', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: stage(3, 16, 2), to: { x: 380, y: 130 }, index: '04', name: 'SHAFT BOSS', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: stage(4, 20, 16), to: { x: 380, y: 86 }, index: '05', name: 'BEARING CAP', anchor: 'end' }));
  });

  result.explosionAxis = u;
  return result;
}

/* ==========================================================================
   02 · LINKAGE — four-bar sweep, exploded off its ground pivots.
   ========================================================================== */

export function linkageExploded(project) {
  const result = scene(project, ({ part, dimLayer, calloutLayer }) => {
    // Fixed backplate
    part({ x: 200, y: 168 }, '0-plate', { x: 0, y: 0 }, (g) => {
      g.appendChild(el('rect', { x: -148, y: -104, width: 296, height: 208, rx: 4, fill: 'none', stroke: '#39434c', 'stroke-width': 0.9, 'stroke-dasharray': '7 5' }));
      for (const [x, y] of [[-136, -92], [136, -92], [-136, 92], [136, 92]]) {
        const b = bolt(3.2);
        b.setAttribute('transform', `translate(${x} ${y})`);
        g.appendChild(b);
      }
      // ground pivots for the linkage
      g.appendChild(el('circle', { cx: -90, cy: 42, r: 4.2, fill: '#0d1114', stroke: '#8d9aa5', 'stroke-width': 0.9 }));
      g.appendChild(el('circle', { cx: 98, cy: 46, r: 4.2, fill: '#0d1114', stroke: '#8d9aa5', 'stroke-width': 0.9 }));
    });

    // 01 crank, pinned to the left ground pivot
    part({ x: 110, y: 210 }, '01-crank', { x: -46, y: 20, r: -16 }, (g, pal) => {
      g.appendChild(el('path', { d: 'M 0 0 L 44 -40 L 58 -29 L 14 11 Z', fill: pal.brass, stroke: '#f5d0a4', 'stroke-width': 0.85, 'stroke-linejoin': 'round' }));
      g.appendChild(el('circle', { r: 13, fill: pal.dark, stroke: '#dbe6ef', 'stroke-width': 0.85 }));
      const b = bolt(4.2);
      g.appendChild(b);
      g.appendChild(el('circle', { cx: 51, cy: -35, r: 5.2, fill: '#0d1114', stroke: '#dbe6ef', 'stroke-width': 0.85 }));
    });

    // 02 coupler
    part({ x: 168, y: 163 }, '02-coupler', { x: 2, y: -50, r: 6 }, (g, pal) => {
      g.appendChild(el('path', { d: 'M -8 -7 L 104 -5 L 108 8 L -4 6 Z', fill: pal.steel, stroke: '#edf4fa', 'stroke-width': 0.85, 'stroke-linejoin': 'round' }));
      g.appendChild(el('circle', { cx: 2, cy: 0, r: 5.6, fill: '#0d1114', stroke: '#cfdae4', 'stroke-width': 0.85 }));
      g.appendChild(el('circle', { cx: 100, cy: 1, r: 5.6, fill: '#0d1114', stroke: '#cfdae4', 'stroke-width': 0.85 }));
    });

    // 03 rocker, pinned to the right ground pivot
    part({ x: 298, y: 214 }, '03-rocker', { x: 32, y: 18, r: 10 }, (g, pal) => {
      g.appendChild(el('path', { d: 'M 0 0 L 14 -66 L 30 -62 L 18 4 Z', fill: pal.brass, stroke: '#f5d0a4', 'stroke-width': 0.85, 'stroke-linejoin': 'round' }));
      g.appendChild(el('circle', { r: 11, fill: pal.dark, stroke: '#dbe6ef', 'stroke-width': 0.85 }));
      const b = bolt(3.6);
      g.appendChild(b);
      g.appendChild(el('path', { d: 'M 6 -64 L 38 -71 L 41 -57 L 10 -50 Z', fill: pal.iron, stroke: '#c3d0da', 'stroke-width': 0.75, 'stroke-linejoin': 'round' }));
    });

    // 04 sensor head
    part({ x: 316, y: 130 }, '04-sensor', { x: -46, y: -84, r: -10 }, (g, pal) => {
      g.appendChild(el('rect', { x: -25, y: -16, width: 50, height: 32, rx: 3, fill: pal.dark, stroke: '#c3d0da', 'stroke-width': 0.85 }));
      g.appendChild(el('circle', { r: 8, fill: 'none', stroke: '#ff6b1a', 'stroke-width': 1.2 }));
      g.appendChild(el('circle', { r: 3.1, fill: '#ff6b1a' }));
      g.appendChild(el('line', { x1: -17, y1: 9, x2: 17, y2: 9, stroke: '#7d8994', 'stroke-width': 0.55 }));
    });

    // Sweep arc: the mechanism's actual travel, revealed on explode.
    const arc = el('g');
    arc.appendChild(el('path', { d: 'M 344 96 A 118 118 0 0 0 352 206', fill: 'none', stroke: '#ff6b1a', 'stroke-width': 0.75, 'stroke-dasharray': '4 5', opacity: 0.8 }));
    const sweep = el('text', { x: 340, y: 84, 'text-anchor': 'end', ...labelAttrs('#ff8a3d') });
    sweep.textContent = 'SWEEP 110°';
    arc.appendChild(sweep);
    dimLayer.appendChild(arc);

    calloutLayer.appendChild(callout({ from: { x: 132, y: 198 }, to: { x: 42, y: 168 }, index: '01', name: 'CRANK' }));
    calloutLayer.appendChild(callout({ from: { x: 214, y: 162 }, to: { x: 206, y: 86 }, index: '02', name: 'COUPLER' }));
    calloutLayer.appendChild(callout({ from: { x: 306, y: 176 }, to: { x: 372, y: 246 }, index: '03', name: 'ROCKER', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: { x: 284, y: 66 }, to: { x: 372, y: 40 }, index: '04', name: 'SENSOR HEAD', anchor: 'end' }));
  });

  return result;
}

/* ==========================================================================
   03 · MOUNT — stiffened bracket, exploded upwards off the chassis rail.
   ========================================================================== */

export function mountExploded(project) {
  const result = scene(project, ({ part, dimLayer, calloutLayer }) => {
    // Chassis rail (fixed)
    part({ x: 200, y: 296 }, '0-rail', { x: 0, y: 0 }, (g, pal) => {
      g.appendChild(el('rect', { x: -150, y: -10, width: 300, height: 20, rx: 2, fill: pal.iron, stroke: '#93a1ac', 'stroke-width': 0.85 }));
      for (let x = -126; x <= 126; x += 42) {
        const b = bolt(3.3);
        b.setAttribute('transform', `translate(${x} 0)`);
        g.appendChild(b);
      }
    });

    // 01 base flange
    part({ x: 200, y: 274 }, '01-flange', { x: 0, y: 2 }, (g, pal) => {
      g.appendChild(el('rect', { x: -80, y: -9, width: 160, height: 16, rx: 2, fill: pal.steel, stroke: '#eef5fb', 'stroke-width': 0.85 }));
      g.appendChild(el('rect', { x: -80, y: -9, width: 160, height: 3.5, fill: '#cdd8e2', opacity: 0.45 }));
      for (const x of [-60, 60]) {
        const b = bolt(3.5);
        b.setAttribute('transform', `translate(${x} 0)`);
        g.appendChild(b);
      }
    });

    // 02 upright web
    part({ x: 200, y: 198 }, '02-web', { x: 0, y: -42 }, (g, pal) => {
      g.appendChild(
        el('path', {
          d: 'M -62 68 L -46 -54 L 46 -54 L 62 68 Z',
          fill: pal.iron,
          stroke: '#aab7c2',
          'stroke-width': 0.85,
          'stroke-linejoin': 'round',
        }),
      );
      g.appendChild(
        el('path', {
          d: 'M -32 56 L -24 -6 L 24 -6 L 32 56 Z',
          fill: '#0c0f12',
          stroke: '#6b7681',
          'stroke-width': 0.65,
          'stroke-linejoin': 'round',
        }),
      );
      g.appendChild(el('path', { d: 'M -50 -46 L 50 -46', stroke: '#c3d0da', 'stroke-width': 1 }));
      g.appendChild(el('path', { d: 'M -48 -54 L 48 -54', stroke: '#eef5fb', 'stroke-width': 1.1 }));
    });

    // 03 gusset ribs, flaring out to each side
    part({ x: 200, y: 198 }, '03-gusset', { x: 0, y: -16, s: 1.05 }, (g, pal) => {
      for (const s of [-1, 1]) {
        g.appendChild(
          el('path', {
            d: `M ${s * 62} 68 L ${s * 62} 2 L ${s * 92} 68 Z`,
            fill: pal.iron,
            stroke: '#aab7c2',
            'stroke-width': 0.75,
            'stroke-linejoin': 'round',
          }),
        );
        g.appendChild(
          el('path', {
            d: `M ${s * 68} 60 L ${s * 68} 26 L ${s * 82} 60 Z`,
            fill: '#0c0f12',
            stroke: '#5f6a74',
            'stroke-width': 0.55,
          }),
        );
      }
    });

    // 04 payload
    part({ x: 200, y: 108 }, '04-payload', { x: 0, y: -34 }, (g, pal) => {
      g.appendChild(el('rect', { x: -44, y: -28, width: 88, height: 56, rx: 3, fill: pal.dark, stroke: '#c3d0da', 'stroke-width': 0.85 }));
      g.appendChild(el('rect', { x: -34, y: -19, width: 68, height: 20, rx: 2, fill: 'none', stroke: '#7d8994', 'stroke-width': 0.65 }));
      g.appendChild(el('circle', { cx: 0, cy: 10, r: 8.5, fill: 'none', stroke: '#ff6b1a', 'stroke-width': 1.2 }));
      g.appendChild(el('circle', { cx: 0, cy: 10, r: 3, fill: '#ff6b1a' }));
    });

    // 05 bolts, floating free
    part({ x: 200, y: 150 }, '05-bolts', { x: 0, y: -62 }, (g) => {
      for (const x of [-56, 56]) {
        const b = bolt(4.8);
        b.setAttribute('transform', `translate(${x} 0)`);
        g.appendChild(b);
      }
    });

    // stress contour
    const contour = el('g');
    contour.appendChild(el('path', { d: 'M 152 132 L 248 132 L 256 218 L 144 218 Z', fill: '#ff6b1a', opacity: 0.13 }));
    for (const [d, o] of [
      ['M 158 146 Q 200 132 242 146', 0.85],
      ['M 152 176 Q 200 162 248 176', 0.55],
      ['M 148 204 Q 200 192 252 204', 0.3],
    ]) {
      contour.appendChild(el('path', { d, fill: 'none', stroke: '#ff8a3d', 'stroke-width': 0.65, 'stroke-dasharray': '3 3', opacity: o }));
    }
    const fea = el('text', { x: 200, y: 326, 'text-anchor': 'middle', ...labelAttrs('#ff8a3d') });
    fea.textContent = 'σmax 118 MPa · MODE 1 412 Hz';
    contour.appendChild(fea);
    dimLayer.appendChild(contour);

    calloutLayer.appendChild(callout({ from: { x: 258, y: 272 }, to: { x: 380, y: 268 }, index: '01', name: 'BASE FLANGE', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: { x: 150, y: 214 }, to: { x: 22, y: 178 }, index: '02', name: 'WEB' }));
    calloutLayer.appendChild(callout({ from: { x: 276, y: 236 }, to: { x: 380, y: 206 }, index: '03', name: 'GUSSET', anchor: 'end' }));
    calloutLayer.appendChild(callout({ from: { x: 240, y: 104 }, to: { x: 380, y: 96 }, index: '04', name: 'PAYLOAD', anchor: 'end' }));
  });

  return result;
}

const BUILDERS = {
  gearbox: gearboxExploded,
  linkage: linkageExploded,
  mount: mountExploded,
};

export function buildExploded(project) {
  const build = BUILDERS[project.exploded?.kind] ?? gearboxExploded;
  return build(project);
}
