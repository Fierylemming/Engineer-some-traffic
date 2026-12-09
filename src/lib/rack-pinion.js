/**
 * Rack-and-pinion geometry.
 *
 * One relationship governs this whole feature:
 *
 *     rolling:    θ (radians) = travel / pitchRadius
 *
 * A gear of pitch radius r rolling along a rack turns through `travel / r`
 * radians. Everything else here is about (a) cutting teeth that actually mesh
 * with the rack and (b) picking a rack pitch that divides the page height
 * evenly, so tooth positions stay whole numbers no matter how tall the page is.
 *
 * This is a scroll *indicator* only. The real browser scrollbar stays visible
 * beside it, so the handle can never become a scroll trap.
 */

/* Standard full-depth tooth proportions, expressed in modules. */
export const ADDENDUM = 1; // tooth height outside the pitch circle
export const DEDENDUM = 1.25; // tooth depth inside the pitch circle
export const PINION_TEETH = 11;

/** Angular size of one tooth cycle. */
export const toothStep = (teeth) => (360 / teeth) * (Math.PI / 180);

/**
 * A gear and a rack mesh when their tooth pitches are equal:
 *
 *     π · gearModule = rackPitch        (rackModule = rackPitch / π)
 *
 * Given a gear's module and its pitch radius, work out how many teeth fit
 * around it, snapped to a whole number, then return the corrected pitch radius
 * so the drawing and the rolling maths agree exactly.
 */
export function pinion({ module, targetRadius }) {
  const exact = (2 * targetRadius) / module;
  const teeth = Math.max(8, Math.round(exact));
  const pitchRadius = (module * teeth) / 2;
  const tipRadius = pitchRadius + module * ADDENDUM;
  const rootRadius = pitchRadius - module * DEDENDUM;
  return {
    module,
    teeth,
    pitchRadius,
    tipRadius,
    rootRadius,
    step: toothStep(teeth),
    /** Rack tooth pitch that meshes with this gear. */
    rackPitch: Math.PI * module,
  };
}

/**
 * Build the rack as tooth-space data rather than a long path string.
 *
 * Teeth are drawn as a repeating pattern inside a single <pattern>, so the rack
 * can fill any height without generating thousands of path segments.
 */
export function rackPattern({ module, pitch, thickness = 1 }) {
  const addendum = module * 1; // tooth height above the pitch line
  const dedendum = module * 1.1; // body depth below the pitch line
  const halfTooth = pitch * 0.25; // tooth thickness at the pitch line
  const halfRoot = pitch * 0.31;
  const unit = { w: pitch * thickness, h: pitch };
  return { addendum, dedendum, halfTooth, halfRoot, unit, pitch };
}

/**
 * The gear's outline in its own local space, one tooth pointing at -90°
 * (12 o'clock) so the meshing phase is a simple rotation offset.
 */
export function gearOutline(gear, { pressure = 0.5, tipTaper = 0.72 } = {}) {
  const { teeth, tipRadius, rootRadius, pitchRadius } = gear;
  const step = (Math.PI * 2) / teeth;
  const halfPitch = step / 2;
  const pitchHalf = halfPitch * pressure;
  const tipHalf = pitchHalf * tipTaper;
  const rootHalf = halfPitch * 0.88;
  const points = [];

  for (let i = 0; i < teeth; i++) {
    const c = -Math.PI / 2 + i * step;
    points.push(point(rootRadius, c - rootHalf));
    points.push(point(pitchRadius, c - pitchHalf));
    points.push(point(tipRadius, c - tipHalf));
    points.push(point(tipRadius, c + tipHalf));
    points.push(point(pitchRadius, c + pitchHalf));
    points.push(point(rootRadius, c + rootHalf));
  }
  return points;
}

const point = (r, a) => [r * Math.cos(a), r * Math.sin(a)];

/** Polygon path data in local coordinates. */
export function outlinePath(points, close = true) {
  const fmt = (v) => {
    const n = Math.round(v * 100) / 100;
    return Object.is(n, -0) ? '0' : String(n);
  };
  return `M ${points.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' L ')}${close ? ' Z' : ''}`;
}

/** Circle path data in local coordinates. */
export function circlePath(r) {
  const n = (v) => Math.round(v * 100) / 100;
  return `M ${n(-r)} 0 A ${n(r)} ${n(r)} 0 1 0 ${n(r)} 0 A ${n(r)} ${n(r)} 0 1 0 ${n(-r)} 0 Z`;
}

/* -------------------------------------------------------------------------
   Layout: where every part of the mechanism sits on the rail
   ---------------------------------------------------------------------- */

/**
 * Derives the whole mechanism from the rail width and viewport height.
 *
 * Everything is expressed in modules, so the assembly scales as one unit. The
 * rail is laid out right to left:
 *
 *     |  gear tip … gear centre … pitch line | rack roots | body | margin
 *
 * and the module is the largest that still leaves the gear on the rail. The
 * rack pitch is then forced to divide `height` into whole teeth, and the gear
 * is rebuilt from that final module so both sides share one pitch.
 *
 * This lives here, as a pure function, so the component and the geometry test
 * cannot drift apart — the bug that made the teeth detach in the first place.
 */
export function rackLayout({ width, height, margin = 5 }) {
  const barWidth = Math.max(34, Math.min(74, width * 0.42));
  const barLeft = width - barWidth;

  // gear tip + gear dia + dedendum, all in modules
  const spanInModules = PINION_TEETH + ADDENDUM + DEDENDUM;
  const maxModule = Math.max(2, (barLeft - margin) / spanInModules);

  // Snap the rack to whole teeth first (a hair under the max), then derive.
  const whole = Math.max(10, Math.round(height / (Math.PI * maxModule * 0.985)));
  const pitch = height / whole;
  const module = pitch / Math.PI;

  const gear = pinion({ module, targetRadius: (PINION_TEETH * module) / 2 });
  const pitchX = barLeft - DEDENDUM * module; // rack pitch line
  const tipX = pitchX - ADDENDUM * module; // rack tooth tips
  const centreX = pitchX - gear.pitchRadius; // gear centre, tangent to pitch line
  const barRight = width;

  // A 20° pressure angle is the standard for this kind of drive, and it is
  // what makes a rack read as machined rather than as a saw blade:
  //
  //   tooth thickness at the pitch line = pitch/2
  //   flanks lean by tan(20°) over the addendum / dedendum
  //
  // so the tip is narrower than pitch/2 and the root gap narrower again.
  const grade = Math.tan((20 * Math.PI) / 180); // 0.364
  const flankOut = ADDENDUM * module * grade; // horizontal run, pitch line → tip
  const flankIn = DEDENDUM * module * grade; // horizontal run, pitch line → root

  // Half-widths of one tooth, measured from its centre line. Tooth thickness
  // at the pitch line is pitch/2 by definition; the flanks lean from there.
  const toothGeometry = {
    rootHalf: pitch / 4 + flankIn,
    tipHalf: Math.max(pitch * 0.06, pitch / 4 - flankOut),
    /** Clear space between two teeth at the root face. */
    rootGap: pitch - 2 * (pitch / 4 + flankIn),
  };

  return {
    width,
    height,
    pitch,
    whole,
    module,
    gear,
    barWidth,
    barLeft,
    barRight,
    pitchX,
    tipX,
    centreX,
    /** Teeth across one rack tooth cycle, for the drawing. */
    toothGeometry,
  };
}

/**
 * Rotation (degrees) for a gear that has rolled `travel` px down a rack.
 *
 * Sense matters. The rack is fixed to the viewport and sits to the gear's
 * right, so as the gear travels *down* it must turn *counter*-clockwise (SVG
 * negative) to roll without slipping. Turning the other way looks like the
 * teeth are skating over the rack.
 *
 *     ω = −travel / pitchRadius
 */
export function rollAngle(travel, gear, phase = 0) {
  return phase - (travel / gear.pitchRadius) * (180 / Math.PI);
}

/** Inverse of `rollAngle`. Used to clamp and to verify round-tripping. */
export function travelFromAngle(angle, gear, phase = 0) {
  return ((phase - angle) * Math.PI) / 180 * gear.pitchRadius;
}

/**
 * The rotation that puts a tooth centre on the +x axis, where the gear meets
 * the rack. Tooth centres sit at −90° + i·(360/teeth) in local space, so this
 * is the smallest positive angle that lands one of them on the contact line —
 * a gear tooth pointing straight into a rack tooth space.
 */
export function engagementPhase(gear) {
  const step = 360 / gear.teeth;
  const raw = 90 % step; // 90° = −90° reversed onto +x
  return raw;
}

/**
 * How far to shift the rack drawing down so that the pinion starts with a
 * tooth sitting in a rack root, rather than straddling two teeth.
 *
 * Because rack pitch and gear pitch are equal, this alignment then holds for
 * every scroll position: one rack pitch of travel turns the gear exactly one
 * tooth.
 */
export function rackPhaseOffset({ pitch, pad }) {
  // Rack roots sit at pitch/2 + shift + i·pitch; the gear's contact point is at
  // `pad` when the sheet is at the top. Solve for shift.
  const shift = (pad - pitch / 2) % pitch;
  return shift < 0 ? shift + pitch : shift;
}
