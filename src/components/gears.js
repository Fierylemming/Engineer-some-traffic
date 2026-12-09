import { makeGear } from '../lib/gear-math.js';

/**
 * Visual definitions for the three gear materials used across the site.
 * The SVG is built from the same gear description the maths uses, so what you
 * see is exactly what the meshing check validated.
 */
export const TONES = {
  bronze: {
    body: '#a9662f',
    bodyDeep: '#7c4620',
    face: '#c07c3d',
    edge: '#f0c08a',
    hub: '#8a5228',
    hubEdge: '#e2b183',
    shadow: 'rgba(0,0,0,0.45)',
  },
  iron: {
    body: '#454d55',
    bodyDeep: '#2c3339',
    face: '#525b64',
    edge: '#a5b2bd',
    hub: '#2f363c',
    hubEdge: '#93a1ac',
    shadow: 'rgba(0,0,0,0.5)',
  },
  steel: {
    body: '#79828c',
    bodyDeep: '#4e565e',
    face: '#8b949e',
    edge: '#e2eaf1',
    hub: '#525a62',
    hubEdge: '#cdd8e1',
    shadow: 'rgba(0,0,0,0.5)',
  },
};

const SVGNS = 'http://www.w3.org/2000/svg';

const el = (name, attrs = {}) => {
  const node = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
};

/**
 * Static "machined" detail for one gear. Returns a <g> that should be rotated
 * by the animation loop; everything that must turn with the gear lives inside.
 */
export function gearGraphic(gear, { tone = 'bronze', id = 'g', handle = false } = {}) {
  const t = TONES[tone] ?? TONES.bronze;
  const g = el('g', { class: `gear gear--${tone}`, 'data-gear': gear.id });

  // Soft cast shadow under the wheel.
  g.appendChild(
    el('ellipse', {
      cx: 0,
      cy: gear.module * 1.2,
      rx: gear.tipRadius * 1.01,
      ry: gear.tipRadius * 0.99,
      fill: t.shadow,
      opacity: 0.55,
      filter: `url(#${id}-blur)`,
    }),
  );

  // Body silhouette: teeth + bore + lightening windows, even-odd.
  g.appendChild(
    el('path', {
      d: gear.body,
      fill: `url(#${id}-${tone}-face)`,
      'fill-rule': 'evenodd',
      stroke: t.edge,
      'stroke-width': 1.5,
      'stroke-linejoin': 'round',
    }),
  );

  // Inner contour shading: a ring just inside the root circle reads as the
  // face turning down towards the rim.
  if (gear.fill === 'spoked') {
    g.appendChild(
      el('path', {
        d: gear.rimCircle,
        fill: 'none',
        stroke: t.bodyDeep,
        'stroke-width': Math.max(1.5, gear.module * 0.3),
        opacity: 0.85,
      }),
    );
    g.appendChild(
      el('path', {
        d: gear.hubCircle,
        fill: t.hub,
        stroke: t.hubEdge,
        'stroke-width': 1.2,
      }),
    );
  } else {
    g.appendChild(
      el('circle', {
        r: gear.hubRadius,
        fill: t.hub,
        stroke: t.hubEdge,
        'stroke-width': 1.2,
      }),
    );
  }

  // Bore + keyway.
  g.appendChild(
    el('circle', {
      r: gear.boreRadius,
      fill: '#0b0d0f',
      stroke: t.edge,
      'stroke-width': 1.1,
    }),
  );
  const keyW = gear.boreRadius * 0.55;
  g.appendChild(
    el('rect', {
      x: -keyW / 2,
      y: -gear.boreRadius - gear.module * 0.16,
      width: keyW,
      height: gear.module * 0.34,
      fill: '#0b0d0f',
      stroke: t.edge,
      'stroke-width': 1,
    }),
  );

  // Hub bolts, so the wheels read as assemblies rather than discs.
  const boltCount = gear.fill === 'spoked' ? 6 : 0;
  for (let i = 0; i < boltCount; i++) {
    const a = ((i * 360) / boltCount + 15) * (Math.PI / 180);
    const br = gear.hubRadius * 0.72;
    g.appendChild(
      el('circle', {
        cx: (Math.cos(a) * br).toFixed(2),
        cy: (Math.sin(a) * br).toFixed(2),
        r: Math.max(1.6, gear.module * 0.28).toFixed(2),
        fill: t.bodyDeep,
        stroke: t.hubEdge,
        'stroke-width': 0.7,
        opacity: 0.95,
      }),
    );
  }

  // A crank handle, keyed to the shaft, so the input is obvious.
  if (handle) {
    const armLen = gear.tipRadius * 0.86;
    g.appendChild(
      el('rect', {
        x: 0,
        y: -gear.module * 0.42,
        width: armLen,
        height: gear.module * 0.84,
        rx: gear.module * 0.4,
        fill: t.hub,
        stroke: t.hubEdge,
        'stroke-width': 1.1,
      }),
    );
    g.appendChild(
      el('circle', {
        cx: armLen,
        cy: 0,
        r: gear.module * 1.05,
        fill: t.face,
        stroke: t.edge,
        'stroke-width': 1.2,
      }),
    );
    g.appendChild(
      el('circle', { cx: armLen, cy: 0, r: gear.module * 0.42, fill: '#0b0d0f', stroke: t.edge, 'stroke-width': 0.9 }),
    );
  }

  // Machined face highlight: a thin arc at the top-left catches the light.
  g.appendChild(
    el('path', {
      d: arcPath(gear.rootRadius * 0.72, 196, 268),
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': 1,
      opacity: 0.16,
      'stroke-linecap': 'round',
    }),
  );

  return g;
}

/** Helical-ish curved arc, used for highlight strokes. */
function arcPath(r, fromDeg, toDeg) {
  const a = (fromDeg * Math.PI) / 180;
  const b = (toDeg * Math.PI) / 180;
  const x1 = r * Math.cos(a);
  const y1 = r * Math.sin(a);
  const x2 = r * Math.cos(b);
  const y2 = r * Math.sin(b);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Gradients shared by every gear instance. */
export function gearDefs(id = 'g') {
  const defs = el('defs');

  const blur = el('filter', { id: `${id}-blur`, x: '-30%', y: '-30%', width: '160%', height: '160%' });
  blur.appendChild(el('feGaussianBlur', { stdDeviation: 6 }));
  defs.appendChild(blur);

  for (const [name, t] of Object.entries(TONES)) {
    const grad = el('radialGradient', {
      id: `${id}-${name}-face`,
      cx: '38%',
      cy: '30%',
      r: '78%',
    });
    grad.appendChild(el('stop', { offset: '0', 'stop-color': t.face }));
    grad.appendChild(el('stop', { offset: '0.55', 'stop-color': t.body }));
    grad.appendChild(el('stop', { offset: '1', 'stop-color': t.bodyDeep }));
    defs.appendChild(grad);
  }

  return defs;
}

/**
 * Build one complete gear <g>, translated to its bearing position.
 * Returns the group plus the inner rotating group so the caller can tween it.
 */
export function placeGear(placed, { tone, id = 'g', defsId = 'g', handle = false } = {}) {
  const outer = el('g', {
    class: 'gear-pos',
    transform: `translate(${placed.x} ${placed.y})`,
    'data-gear-id': placed.gear.id,
  });
  const rotor = gearGraphic(placed.gear, { tone, id: defsId, handle });
  outer.appendChild(rotor);
  return { node: outer, rotor };
}

/**
 * Small gear silhouette used for icons / the brand mark.
 */
export function miniGearPath(teeth = 10, module = 4) {
  return makeGear({ teeth, module, fill: 'solid', thickness: 0.4, rootDepth: 1.1, hubRatio: 0.5 });
}
