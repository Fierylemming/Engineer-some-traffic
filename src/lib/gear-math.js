/**
 * Gear geometry and meshing maths.
 *
 * Coordinate convention for every gear:
 *   - it is drawn in its own local space, centred on (0, 0)
 *   - one tooth axis points at -90deg (12 o'clock) before rotation
 *   - it is placed in the world by translating to its centre and rotating content
 *     about the local origin, so meshing is purely a phase problem.
 *
 * Angle 0deg points along +x, angles grow clockwise on screen (SVG y-down).
 */

const TAU = Math.PI * 2;

export const mod = (v, m) => ((v % m) + m) % m;
export const polar = (r, deg) => ({
  x: r * Math.cos((deg * Math.PI) / 180),
  y: r * Math.sin((deg * Math.PI) / 180),
});

/** Compact number formatting keeps generated path data small. */
const n = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};
const ptX = (p) => `${n(p.x)} ${n(p.y)}`;

/**
 * Outline of the toothed ring: alternately touching the root and tip circles.
 *
 * Each tooth owns `360 / teeth` degrees. `pressure` is the fraction of that slot
 * taken by the tooth tip; the flanks are drawn inside the slot so tips and roots
 * read as machined flats instead of a saw blade.
 */
export function toothRing({
  teeth,
  tipRadius,
  rootRadius,
  pitchRadius,
  pressure = 0.38, // tooth thickness at the pitch circle, as a fraction of the slot
  tipTaper = 0.5, // extra narrowing of the flank towards the tip
  rootWidth = 0.78, // tooth width at the root, as a fraction of the slot
}) {
  const step = 360 / teeth;
  const halfPitch = step / 2;
  const pitchHalf = halfPitch * pressure; // half thickness at pitch circle
  const tipHalf = pitchHalf * tipTaper; // half thickness at the tip
  const rootHalf = halfPitch * rootWidth; // half thickness where it meets the root
  const points = [];

  for (let i = 0; i < teeth; i++) {
    const c = -90 + i * step;
    // Root fillet -> flank -> tip (machined flat) -> flank -> root fillet.
    points.push(polar(rootRadius, c - rootHalf));
    points.push(polar(pitchRadius, c - pitchHalf));
    points.push(polar(tipRadius, c - tipHalf));
    points.push(polar(tipRadius, c + tipHalf));
    points.push(polar(pitchRadius, c + pitchHalf));
    points.push(polar(rootRadius, c + rootHalf));
    // Gap: run along the root circle to the next tooth.
    points.push(polar(rootRadius, c + halfPitch - rootHalf * 0.5));
  }

  return points;
}

/**
 * Radial distance from the gear centre to its outline at local angle `a` (rad).
 * Mirrors `toothRing` so collision checks and the rendered outline agree.
 */
export function radiusAt(gear, a) {
  const { teeth, tipRadius, rootRadius, pitchRadius, pressure = 0.38, tipTaper = 0.5, rootWidth = 0.78 } = gear;
  const step = (Math.PI * 2) / teeth;
  let local = mod(a + Math.PI / 2, step); // 0 at a tooth centre
  if (local > step / 2) local -= step;
  const pitchHalf = (step / 2) * pressure;
  const tipHalf = pitchHalf * tipTaper;
  const rootHalf = (step / 2) * rootWidth;
  const d = Math.abs(local);

  if (d <= tipHalf) return tipRadius;
  if (d >= rootHalf) return rootRadius;
  // Flank: linear in angle between tip flat and root fillet, through pitch.
  if (d <= pitchHalf) {
    const t = (d - tipHalf) / (pitchHalf - tipHalf);
    return tipRadius + (pitchRadius - tipRadius) * t;
  }
  const t = (d - pitchHalf) / (rootHalf - pitchHalf);
  return pitchRadius + (rootRadius - pitchRadius) * t;
}

export function polygonPath(points, close = true) {
  if (!points.length) return '';
  const head = `M ${ptX(points[0])}`;
  const rest = points.map((p) => `L ${ptX(p)}`).join(' ');
  return `${head} ${rest}${close ? ' Z' : ''}`;
}

export function circlePath(r) {
  return `M ${n(-r)} 0 A ${n(r)} ${n(r)} 0 1 0 ${n(r)} 0 A ${n(r)} ${n(r)} 0 1 0 ${n(-r)} 0 Z`;
}

/**
 * One lightening window between the hub and the rim, as a rounded slot.
 */
function windowPath({ rIn, rOut, startDeg, endDeg, round = 4 }) {
  const outer = polar(rOut, startDeg);
  const outerEnd = polar(rOut, endDeg);
  const inner = polar(rIn, endDeg);
  const innerEnd = polar(rIn, startDeg);
  const corner = (p, q) => polar(q, 0);
  // Keep the path simple: four points joined by arcs that bow slightly outward.
  return [
    `M ${ptX(outer)}`,
    `A ${n(rOut)} ${n(rOut)} 0 0 1 ${ptX(outerEnd)}`,
    `Q ${ptX(polar((rOut + rIn) / 2 + round, endDeg))} ${ptX(inner)}`,
    `A ${n(rIn)} ${n(rIn)} 0 0 0 ${ptX(innerEnd)}`,
    `Q ${ptX(polar((rOut + rIn) / 2 - round, startDeg))} ${ptX(outer)}`,
    'Z',
  ].join(' ');
}

/**
 * Describe a gear. `module` is the tooth size, so the pitch radius is
 * `module * teeth / 2` and two gears of equal module mesh at the sum of their
 * pitch radii.
 */
export function makeGear({
  teeth,
  module = 8,
  thickness = 0.3,
  rootDepth = 0.95,
  pressure = 0.38,
  tipTaper = 0.5,
  rootWidth = 0.78,
  fill = 'solid', // 'solid' | 'spoked'
  spokes = 5,
  hubRatio = 0.34,
  boreRatio = 0.16,
  id,
} = {}) {
  const pitchRadius = (module * teeth) / 2;
  const tipRadius = pitchRadius + module * thickness;
  const rootRadius = Math.max(pitchRadius * 0.4, pitchRadius - module * rootDepth);
  const boreRadius = Math.max(2.4, pitchRadius * boreRatio);
  const hubRadius = Math.max(boreRadius * 1.6, rootRadius * hubRatio);
  const rimInner = rootRadius * 0.8;

  const gear = {
    id: id ?? `g${teeth}`,
    teeth,
    module,
    pitchRadius,
    tipRadius,
    rootRadius,
    boreRadius,
    hubRadius,
    rimInner,
    fill,
    spokes,
    pressure,
    tipTaper,
    rootWidth,
    step: 360 / teeth,
  };
  gear.radiusAt = (a) => radiusAt(gear, a);
  Object.assign(gear, buildPaths(gear));
  return gear;
}

function buildPaths(gear) {
  const ring = polygonPath(
    toothRing({
      teeth: gear.teeth,
      tipRadius: gear.tipRadius,
      rootRadius: gear.rootRadius,
      pitchRadius: gear.pitchRadius,
      pressure: gear.pressure,
      tipTaper: gear.tipTaper,
      rootWidth: gear.rootWidth,
    }),
  );
  const parts = [ring, circlePath(gear.boreRadius)];
  if (gear.fill === 'spoked') {
    const gap = Math.min((gear.rimInner - gear.hubRadius) * 0.22, gear.module * 0.9);
    const rOut = gear.rimInner - gap;
    const rIn = gear.hubRadius + gap * 0.6;
    const slot = (360 / gear.spokes) * 0.62;
    for (let i = 0; i < gear.spokes; i++) {
      const mid = -90 + (360 / gear.spokes) * (i + 0.5);
      parts.push(
        windowPath({
          rIn,
          rOut,
          startDeg: mid - slot / 2,
          endDeg: mid + slot / 2,
          round: (rOut - rIn) * 0.16,
        }),
      );
    }
  }
  return {
    // Single even-odd silhouette: teeth + bore + lightening windows.
    body: parts.join(' '),
    outline: ring,
    pitchCircle: circlePath(gear.pitchRadius),
    rimCircle: circlePath(gear.rimInner),
    hubCircle: circlePath(gear.hubRadius),
    boreCircle: circlePath(gear.boreRadius),
  };
}

/** Centre distance for two meshing gears of the same module. */
export const meshDistance = (a, b) => (a.module * (a.teeth + b.teeth)) / 2;

/**
 * Phase for a driven gear so its teeth fall into the driver's gaps.
 *
 * `phi` is the direction, in degrees, from the driver's centre to the driven
 * gear's centre. `driverPhase` is the driver's current rotation in degrees.
 * A driver tooth arrives at `phi` when `driverPhase === phi + 90 (mod step)`.
 * At that instant the driven gear needs a *gap* pointing back at the driver.
 */
export function childPhase(driver, child, phi, driverPhase = 0) {
  const stepC = 360 / child.teeth;
  const ratio = driver.teeth / child.teeth;
  const raw =
    phi + 270 - stepC / 2 + ratio * (phi + 90 - driverPhase);
  return mod(raw, stepC);
}

/**
 * Angular speed of a driven gear, given its driver's speed in deg/s.
 * External gears turn in the opposite direction, at the inverse tooth ratio.
 */
export const childSpeed = (driver, child, speed) => -speed * (child.step / driver.step);

/** Teeth ratio as a readable string, e.g. "3.50:1". */
export const ratioLabel = (driver, driven) =>
  `${(driver.teeth / driven.teeth).toFixed(2)}:1`;

export const degToRad = (d) => (d * Math.PI) / 180;
export const radToDeg = (r) => (r * 180) / Math.PI;
export const TAU_ = TAU;
