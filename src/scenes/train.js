import {
  makeGear,
  meshDistance,
  childPhase,
  childSpeed,
  polar,
  mod,
} from '../lib/gear-math.js';

/**
 * The hero drive train.
 *
 * A bronze crank wheel drives a cast-iron idler, which drives a chromed pinion.
 * One input (the crank) sets the whole rig spinning, with real tooth ratios:
 * the crank is deliberately small so the output spins 2.3x faster.
 */
export function buildTrain() {
  const module = 8.4;

  const driver = makeGear({
    id: 'crank',
    teeth: 18,
    module,
    fill: 'spoked',
    spokes: 6,
    hubRatio: 0.44,
    boreRatio: 0.22,
  });
  const idle = makeGear({
    id: 'idler',
    teeth: 31,
    module,
    fill: 'spoked',
    spokes: 5,
    hubRatio: 0.4,
    boreRatio: 0.16,
  });
  const pinion = makeGear({
    id: 'pinion',
    teeth: 13,
    module,
    fill: 'spoked',
    spokes: 4,
    hubRatio: 0.46,
    boreRatio: 0.2,
  });

  // Driver at the origin, idler up-right, pinion below the idler.
  const phiDriverIdle = -38;
  const idlePos = polar(meshDistance(driver, idle), phiDriverIdle);

  const phiIdlePinion = 58;
  const pinionPos = {
    x: idlePos.x + polar(meshDistance(idle, pinion), phiIdlePinion).x,
    y: idlePos.y + polar(meshDistance(idle, pinion), phiIdlePinion).y,
  };

  const crankSpeed = 13; // deg/s at the input
  const idleSpeed = childSpeed(driver, idle, crankSpeed);
  const pinionSpeed = childSpeed(idle, pinion, idleSpeed);

  const gears = [
    { gear: driver, x: 0, y: 0, speed: crankSpeed, tone: 'bronze', label: 'CRANK · 18T' },
    { gear: idle, x: idlePos.x, y: idlePos.y, speed: idleSpeed, tone: 'iron', label: 'IDLER · 31T' },
    { gear: pinion, x: pinionPos.x, y: pinionPos.y, speed: pinionSpeed, tone: 'steel', label: 'PINION · 13T' },
  ];

  // Solve the meshing phase at t = 0.
  const crankPhase = mod(-9, driver.step);
  gears[0].phase = crankPhase;
  gears[1].phase = childPhase(driver, idle, phiDriverIdle, crankPhase);
  gears[2].phase = childPhase(idle, pinion, phiIdlePinion, gears[1].phase);

  /**
   * Pose of every gear for a given crank rotation (degrees).
   */
  const poseAt = (crankDeg) => {
    const idleDeg = childSpeed(driver, idle, crankDeg);
    const pinionDeg = childSpeed(idle, pinion, idleDeg);
    return [
      { ...gears[0], angle: gears[0].phase + crankDeg },
      { ...gears[1], angle: gears[1].phase + idleDeg },
      { ...gears[2], angle: gears[2].phase + pinionDeg },
    ];
  };

  const bounds = gears.reduce(
    (box, g) => {
      const r = g.gear.tipRadius + 18;
      return {
        x0: Math.min(box.x0, g.x - r),
        y0: Math.min(box.y0, g.y - r),
        x1: Math.max(box.x1, g.x + r),
        y1: Math.max(box.y1, g.y + r),
      };
    },
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
  );

  return {
    module,
    gears,
    poseAt,
    bounds,
    pairs: [
      { driverIdx: 0, drivenIdx: 1, phi: phiDriverIdle },
      { driverIdx: 1, drivenIdx: 2, phi: phiIdlePinion },
    ],
    ratios: {
      crankToIdler: driver.teeth / idle.teeth,
      idlerToPinion: idle.teeth / pinion.teeth,
      total: driver.teeth / pinion.teeth,
    },
  };
}
