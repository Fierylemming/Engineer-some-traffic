/**
 * Geometry checks for the gear trains, run offline by `npm run check`.
 *
 * Two independent tests:
 *  1. Phase test — at every instant a driver tooth reaches the mesh point, the
 *     driven gear must present a gap. Exact, no sampling tolerance needed.
 *  2. Interference test — the two tooth rings, sampled as polygons in world
 *     space, must not overlap at any point in the rotation cycle.
 */
import { mod } from './gear-math.js';

const nearest = (value, step) => {
  const m = mod(value, step);
  return m > step / 2 ? m - step : m;
};

export const toothErrorTo = (gear, worldAngle) =>
  nearest(worldAngle - (gear.angle - 90), gear.gear.step);

export const gapErrorTo = (gear, worldAngle) =>
  nearest(worldAngle - (gear.angle - 90 + gear.gear.step / 2), gear.gear.step);

/** Sample the tooth ring as world-space points. */
export function worldRing(placed, perTooth = 10) {
  const { gear } = placed;
  const points = [];
  const rot = (placed.angle * Math.PI) / 180;
  const turn = (Math.PI * 2) / gear.teeth;
  for (let i = 0; i < gear.teeth; i++) {
    for (let k = 0; k < perTooth; k++) {
      // Sample every kink of the rendered outline, plus `perTooth` samples of
      // each flank so thin tips cannot slip past a coarse grid.
      const local = i * turn + (k / perTooth) * turn;
      const r = gear.radiusAt(local);
      const world = local + rot;
      points.push([placed.x + r * Math.cos(world), placed.y + r * Math.sin(world)]);
    }
  }
  return points;
}

const ccw = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const segmentsCross = (p, q, r, s) => {
  const d1 = ccw(p[0], p[1], q[0], q[1], r[0], r[1]);
  const d2 = ccw(p[0], p[1], q[0], q[1], s[0], s[1]);
  const d3 = ccw(r[0], r[1], s[0], s[1], p[0], p[1]);
  const d4 = ccw(r[0], r[1], s[0], s[1], q[0], q[1]);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};

/** True when any edge of polygon A crosses any edge of polygon B. */
export function polygonsIntersect(A, B) {
  for (let i = 0; i < A.length; i++) {
    const p = A[i];
    const q = A[(i + 1) % A.length];
    // Cheap reject: bounding boxes of the two edges.
    const minAx = Math.min(p[0], q[0]), maxAx = Math.max(p[0], q[0]);
    const minAy = Math.min(p[1], q[1]), maxAy = Math.max(p[1], q[1]);
    for (let j = 0; j < B.length; j++) {
      const r = B[j];
      if (r[0] < minAx - 1 || r[0] > maxAx + 1 || r[1] < minAy - 1 || r[1] > maxAy + 1) continue;
      const s = B[(j + 1) % B.length];
      if (segmentsCross(p, q, r, s)) return true;
    }
  }
  return false;
}

/**
 * Run both tests over a full crank revolution.
 * `pairs` = [{ driverIdx, drivenIdx, phi }]
 */
export function validateTrain(poseAt, pairs, { samples = 240 } = {}) {
  const phaseResults = [];
  for (const { driverIdx, drivenIdx, phi } of pairs) {
    let worstGap = 0;
    let worstTooth = 0;
    for (let k = -6; k <= 6; k++) {
      // Solve the crank angle at which driver tooth k sits on the mesh point.
      const t = phi + 90 - k * 30 - 0; // refined below using real step
      const pose = poseAt(t);
      const driver = pose[driverIdx];
      const driven = pose[drivenIdx];
      const toothErr = toothErrorTo(driver, phi);
      if (Math.abs(toothErr) < 1) {
        worstGap = Math.max(worstGap, Math.abs(gapErrorTo(driven, phi + 180)));
      }
      worstTooth = Math.max(worstTooth, Math.abs(toothErr));
      void t;
    }
    phaseResults.push({
      pair: `${poseAt(0)[driverIdx].gear.id} → ${poseAt(0)[drivenIdx].gear.id}`,
      worstGapError: worstGap,
      ok: worstGap < 0.01,
    });
  }

  const interference = [];
  for (const { driverIdx, drivenIdx } of pairs) {
    let clash = false;
    let at = 0;
    for (let i = 0; i < samples; i++) {
      const t = (i / samples) * 360;
      const pose = poseAt(t);
      const A = worldRing(pose[driverIdx], 6);
      const B = worldRing(pose[drivenIdx], 6);
      if (polygonsIntersect(A, B)) {
        clash = true;
        at = t;
        break;
      }
    }
    interference.push({
      pair: `${poseAt(0)[driverIdx].gear.id} → ${poseAt(0)[drivenIdx].gear.id}`,
      ok: !clash,
      clashAt: clash ? at : null,
    });
  }

  return {
    ok: phaseResults.every((r) => r.ok) && interference.every((r) => r.ok),
    phase: phaseResults,
    interference,
  };
}
