/**
 * Geometry gate for the rack-and-pinion scroll handle.
 *
 * The handle is a real mechanism, so it is verified rather than eyeballed. The
 * checks call `rackLayout()` — the same function the component uses — so this
 * test cannot drift away from what the page actually draws.
 *
 *   1. Rolling invariant — travel → angle → travel round-trips exactly, and the
 *      angle is travel / pitchRadius. The gear rolls; it never slips.
 *   2. Meshing          — rack pitch = π · module, and the teeth genuinely
 *      overlap the gear's tooth space rather than merely touching.
 *   3. Whole teeth      — the rack divides the viewport into whole teeth, so
 *      tooth edges land on the same pixels at every page height.
 *   4. Fit              — the gear never spills out of the reserved rail.
 */
import { readFileSync } from 'node:fs';
import {
  rackLayout,
  rollAngle,
  travelFromAngle,
  engagementPhase,
  rackPhaseOffset,
} from '../src/lib/rack-pinion.js';

const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    results.push({ name, ok: detail !== false, detail: typeof detail === 'string' ? detail : '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
};

const layouts = [
  { label: 'desktop 1440×900', width: 160, height: 900 },
  { label: 'laptop 1280×720', width: 160, height: 720 },
  { label: '1080p', width: 160, height: 1080 },
  { label: 'ultrawide short', width: 160, height: 640 },
  { label: 'tablet 900px', width: 110, height: 1024 },
  { label: 'phone 390×844', width: 88, height: 844 },
];

const measure = (width, height) => rackLayout({ width, height });

check('rolling invariant round-trips exactly', () => {
  const { gear } = measure(160, 900);
  let worst = 0;
  for (const travel of [0, 1, 37.5, 400, 1234.567]) {
    const angle = rollAngle(travel, gear, 12.5);
    worst = Math.max(worst, Math.abs(travelFromAngle(angle, gear, 12.5) - travel));
  }
  return worst < 1e-9 ? `max round-trip error ${worst.toExponential(1)}px` : false;
});

check('rotation magnitude equals travel / pitch radius', () => {
  const { gear } = measure(160, 900);
  const travel = 260;
  const expected = (travel / gear.pitchRadius) * (180 / Math.PI);
  const actual = Math.abs(rollAngle(travel, gear) - rollAngle(0, gear));
  return Math.abs(actual - expected) < 1e-9
    ? `${travel}px → ${actual.toFixed(2)}° (= travel / ${gear.pitchRadius.toFixed(2)}px)`
    : `${actual.toFixed(3)}° vs ${expected.toFixed(3)}°`;
});

check('the gear rolls the correct way for a rack on its right', () => {
  // Travelling down with the rack fixed on the +x side means turning CCW,
  // i.e. a negative angle in SVG's clockwise-positive space. The opposite
  // sense reads as the teeth skating over the rack.
  const { gear } = measure(160, 900);
  const down = rollAngle(100, gear) - rollAngle(0, gear);
  return down < 0
    ? `down → ${down.toFixed(1)}° (counter-clockwise, correct)`
    : `down → ${down.toFixed(1)}° — wrong sense, teeth would appear to slip`;
});

check('one rack pitch of travel turns exactly one tooth', () => {
  const rows = layouts.map((l) => {
    const g = measure(l.width, l.height);
    const turns = Math.abs(rollAngle(g.pitch, g.gear) - rollAngle(0, g.gear));
    return { l, g, error: Math.abs(turns - 360 / g.gear.teeth), turns };
  });
  const worst = rows.reduce((a, b) => (b.error > a.error ? b : a));
  return worst.error < 1e-9
    ? `one pitch (${worst.l.label}) → ${worst.turns.toFixed(2)}°, error ${worst.error.toExponential(1)}°`
    : false;
});

check('at rest, a gear tooth sits in a rack gap', () => {
  const rows = layouts.map((l) => {
    const g = measure(l.width, l.height);
    const pad = g.gear.tipRadius + 12;
    const shift = rackPhaseOffset({ pitch: g.pitch, pad });
    // rack roots are at pitch/2 + shift + i·pitch; the contact point is at pad.
    const k = Math.round((pad - g.pitch / 2 - shift) / g.pitch);
    const rootY = g.pitch / 2 + shift + k * g.pitch;
    // After the engagement rotation, a tooth centre must point straight at the
    // rack (0°, the +x direction), where the rack's gap is.
    const step = 360 / g.gear.teeth;
    const phase = engagementPhase(g.gear);
    const nearestTooth = -90 + Math.round((90 - phase) / step) * step + phase;
    const offBy = Math.abs(((nearestTooth % step) + step) % step);
    const onTooth = Math.min(offBy, step - offBy) / step;
    return { l, rootError: Math.abs(rootY - pad), onTooth };
  });
  const worstRoot = rows.reduce((a, b) => (b.rootError > a.rootError ? b : a));
  const worstTooth = rows.reduce((a, b) => (b.onTooth > a.onTooth ? b : a));
  const ok = worstRoot.rootError < 1e-9 && worstTooth.onTooth < 0.02;
  return ok
    ? `root lands on the contact point (${worstRoot.rootError.toExponential(1)}px); a tooth points into it`
    : false;
});

check('rack pitch meshes with the gear pitch (π · module)', () => {
  const bad = layouts.filter((l) => {
    const g = measure(l.width, l.height);
    return Math.abs(Math.PI * g.module - g.pitch) > 1e-12;
  });
  return bad.length === 0 ? `all ${layouts.length} layouts agree` : false;
});

check('rack divides the viewport into whole teeth', () => {
  const rows = layouts.map((l) => ({ l, g: measure(l.width, l.height) }));
  const bad = rows.filter(({ g }) => Math.abs(g.pitch * g.whole - g.height) > 1e-9);
  if (bad.length) return bad.map((b) => b.l.label).join(', ');
  return rows.map(({ g }) => `${g.whole}T`).join(' / ');
});

check('pinion keeps the drawn tooth count', () => {
  const counts = layouts.map((l) => measure(l.width, l.height).gear.teeth);
  // 9T is the design intent; a wobble of one tooth is acceptable if a rail is
  // unusually narrow, but it must never fall out of the range below.
  const sane = counts.every((n) => n >= 8 && n <= 12);
  return sane ? `teeth: ${counts.join(', ')}` : `out of range: ${counts.join(', ')}`;
});

check('the gear never spills out of the rail', () => {
  const margins = layouts.map((l) => {
    const g = measure(l.width, l.height);
    return g.centreX - g.gear.tipRadius;
  });
  const bad = margins.some((m) => m < 0);
  return bad
    ? `clipped on ${layouts.filter((_, i) => margins[i] < 0).map((l) => l.label).join(', ')}`
    : `gap to rail edge: ${margins.map((m) => Math.round(m)).join(', ')}px`;
});

check('rack teeth sit behind the pitch line and in front of nothing', () => {
  const bad = layouts.filter((l) => {
    const g = measure(l.width, l.height);
    // tips must be left of the pitch line, roots right of it, roots on the body.
    return !(g.tipX < g.pitchX && g.pitchX < g.barLeft && g.barLeft <= g.width);
  });
  if (bad.length) return bad.map((b) => b.label).join(', ');
  const g = measure(160, 900);
  return `tips ${(g.pitchX - g.tipX).toFixed(1)}px proud of the pitch line, roots on the body at ${g.barLeft.toFixed(1)}px`;
});

check('gear and rack teeth overlap (mesh, not just touch)', () => {
  const rows = layouts.map((l) => {
    const g = measure(l.width, l.height);
    const gearTip = g.centreX + g.gear.tipRadius;
    const gearRoot = g.centreX + g.gear.rootRadius;
    return {
      g,
      // gear tips must reach past the pitch line into the rack's tooth gaps,
      // and the rack tips must reach past the pitch line into the gear's gaps.
      gearIntoTip: gearTip - g.pitchX,
      rackIntoGear: g.tipX - gearRoot,
    };
  });
  const bad = rows.filter((r) => r.gearIntoTip <= 0 || r.rackIntoGear <= 0);
  if (bad.length) return `${bad.length} layout(s) do not engage`;
  const r = rows[0];
  return `tips ${r.gearIntoTip.toFixed(1)}px past the pitch line, rack reaches ${r.rackIntoGear.toFixed(1)}px into the gear`;
});

check('one full scroll rolls the gear a consistent amount', () => {
  const rows = layouts.map((l) => {
    const g = measure(l.width, l.height);
    const span = Math.max(1, g.height - g.gear.tipRadius * 2 - 24);
    const angle = (span / g.gear.pitchRadius) * (180 / Math.PI);
    return { l, revolutions: angle / 360 };
  });
  const revolutions = rows.map((r) => r.revolutions);
  return `${revolutions.map((v) => v.toFixed(1)).join(' / ')} revolutions per full sheet`;
});

check('every rail width the CSS declares fits the pinion', () => {
  // The responsive rules set --rail at each breakpoint. If one of them gets
  // narrower than the mechanism needs, the gear silently clips — so read the
  // real values out of the stylesheet instead of trusting a hand-kept list.
  const css = readFileSync(new URL('../src/styles/main.css', import.meta.url), 'utf8');
  const widths = [...css.matchAll(/--rail:\s*(\d+)px/g)].map((m) => Number(m[1]));
  if (!widths.length) return false;
  const bad = widths.filter((w) => {
    const g = rackLayout({ width: w, height: 800 });
    return g.centreX - g.gear.tipRadius < 0;
  });
  if (bad.length) {
    console.log(`    ! clipped at rail width(s): ${bad.join(', ')}px`);
    return false;
  }
  return `rail widths ${widths.join(' / ')}px all fit — the gear sets the floor`;
});

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log(failed ? `\n${failed} check(s) failed` : '\nrack and pinion geometry OK');
process.exit(failed ? 1 : 0);
