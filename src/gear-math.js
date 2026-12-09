/**
 * Gear geometry.
 *
 * Everything the site knows about a gear lives here: tooth profile maths,
 * idle-distance solving for a meshing train, and the SVG data strings.
 *
 * Coordinate convention: every gear is drawn in its own local space, centred on
 * (0, 0), with one tooth pointing at -90deg (12 o'clock). Placing a gear at a
 * bearing position is therefore just a translate, and meshing is a rotation
 * offset solved by `meshAngle()`.
 */

const TAU = Math.PI * 2;

/** Convert a polar coordinate to a Cartesian point. */
export const polar = (r, deg, cx = 0, cy = 0) => ({
  x: cx + r * Math.cos((deg * Math.PI) / 180),
  y: cy + r * Math.sin((deg * Math.PI) / 180),
});

/** Rounded number formatting keeps the generated path data compact. */
const n = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};

const pt = (p) => `${n(p.x)} ${n(p.y)}`;

/**
 * The tooth outline, alternating between the root circle and the tip circle.
 *
 * At the pitch circle each tooth occupies `360 / teeth` degrees, split evenly
 * between tooth and gap. The flanks are drawn shorter than the pitch slots so
 * the tips and roots read as machined flats rather than a saw blade.
 */
export function toothRing({ teeth, pitchRadius, tipRadius, rootRadius, pressure = 0.5 }) {
  const step = 360 / teeth;
  const halfPitch = step / 2;
  const flank = halfPitch * pressure;
  const points = [];

  for (let i = 0; i < teeth; i++) {
    const c = -90 + i * step;
    points.push([rootRadius, c - halfPitch + flank * 0.28]);
    points.push([tipRadius, c - flank]);
    points.push([tipRadius, c + flank]);
    points.push([rootRadius, c + halfPitch - flank * 0.28]);
  }

  return points.map(([r, deg]) => polar(r, deg));
}

export function polygonPath(points, close = true) {
  if (!points.length) return '';
  return `M ${pt(points[0])} ${points
    .slice(1)
    .map((p) => `L ${pt(p)}`)
    .join(' ')}${close ? ' Z' : ''}`;
}

export function circlePath(r, cx = 0, cy = 0) {
  return `M ${n(cx - r)} ${n(cy)} A ${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)} A ${n(
    r,
  )} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)} Z`;
}

const ringPath = (outer, inner) =>
  `${circlePath(outer)} ${circlePath(inner).replace('M', 'M')}`;

/**
 * A lightening hole placed between two spokes of a wheel.
 */
function spokeHoles({ count, ringIn, ringOut, cx = 0, cy = 0 }) {
  const paths = [];
  const mid = (ringIn + ringOut) / 2;
  const width = (TAU * mid) / count;
  const rx = Math.min((ringOut - ringIn) / 2, width * 0.32);
  const ry = (ringOut - ringIn) / 2;
  for (let i = 0; i < count; i++) {
    const a = -90 + (360 / count) * i + 360 / count / 2;
    const p = polar(mid, a, cx, cy);
    paths.push(
      `M ${n(p.x - rx)} ${n(p.y)} A ${n(rx)} ${n(ry)} 0 1 0 ${n(p.x + rx)} ${n(p.y)} A ${n(
        rx,
      )} ${n(ry)} 0 1 0 ${n(p.x - rx)} ${n(p.y)} Z`,
    );
  }
  return paths;
}

/**
 * Describe a gear.
 *
 * `module` is the tooth size: pitch radius = module * teeth / 2. Two gears with
 * the same module mesh, and their centre distance is the sum of pitch radii.
 */
export function makeGear({
  teeth,
  module = 8,
  thickness = 0.34, // (tip - pitch) as a fraction of the module
  rootDepth = 0.9, // (pitch - root) as a fraction of the module
  spokes = 0,
  hubRatio = 0.26,
  boreRatio = 0.13,
  id,
} = {}) {
  const pitchRadius = (module * teeth) / 2;
  const tipRadius = pitchRadius + module * thickness;
  const rootRadius = pitchRadius - module * rootDepth;
  const boreRadius = Math.max(2.2, pitchRadius * boreRatio);
  const hubRadius = Math.max(boreRadius * 1.55, rootRadius * hubRatio);
  const rimInner = rootRadius * 0.78;
  const gear = {
    id: id ?? `gear-${teeth}`,
    teeth,
    module,
    pitchRadius,
    tipRadius,
    rootRadius,
    boreRadius,
    hubRadius,
    rimInner,
    spokes,
    /** Angular size of one tooth cycle, in degrees. */
    step: 360 / teeth,
  };
  gear.path = gearPath(gear);
  return gear;
}

export function gearPath(gear) {
  const { teeth, pitchRadius, tipRadius, rootRadius, spokes, hubRadius, rimInner } = gear;
  if (spokes > 0) {
    return `${polygonPath(toothRing(generalised(gear)))} ${circlePath(rimInner)} ${[
      ...spokeHoles({ count: spokes, ringIn: hubRadius, ringOut: rimInner }),
    ].join(' ')}`;
  }
  // Solid wheels are a filled tooth ring with the bore punched out by fill-rule.
  return `${polygonPath(toothRing(generalised(gear)))} ${circlePath(gear.boreRadius)}`;
}

const generalised = (g) => ({
  teeth: g.teeth,
  pitchRadius: g.pitchRadius,
  tipRadius: g.tipRadius,
  rootRadius: g.rootRadius,
  pressure: g.pressure ?? 0.5,
});

/**
 * How far apart two meshing gears must sit.
 */
export const meshDistance = (a, b) => (a.module * (a.teeth + b.teeth)) / 2;

/**
 * Angle (degrees) a driven gear must be rotated to, given its driver's angle.
 *
 * A gear of `teeth` teeth turns `-driverTeeth / teeth` of the driver's rotation.
 * The extra `180 / teeth` is the half tooth-pitch phase shift, because a tooth
 * of the driver sits in a gap of the driven gear rather than against a tooth.
 * The direction the idle gear sits is folded in by the `dir` term so the same
 * helper works for gears placed on either side.
 */
export function meshAngle(driver, driven, driverAngle, dir = 1) {
  const ratio = driver.teeth / driven.teeth;
  return dir * 180 / driven.teeth - ratio * driverAngle - 180 / driven.teeth + 180 / driven.teeth;
}

/**
 * Solve a rotation phase that makes a driven gear's teeth fall into the gaps of
 * its driver, for any placement direction. Derived numerically-free: teeth are
 * evenly spaced, so aligning the pitch ellipse phase is enough.
 */
export function phaseFor(driver, driven, dir = 1) {
  // Driver tooth centres at -90 + k*stepD. Driven tooth centres at -90 + k*stepD
  // rotated by its own offset. For contact along `dir`, the driven gear needs a
  // half-step offset in its own tooth cycle.
  return (180 / driven.teeth) * dir;
}

/** Signed meshing ratio: `driver` rotation that produces one turn of `driven`. */
export const gearRatio = (driver, driven) => driver.teeth / driven.teeth;

export const rand = (min, max) => min + Math.random() * (max - min);

export const degToRad = (d) => (d * Math.PI) / 180;
export const radToDeg = (r) => (r * 180) / Math.PI;
