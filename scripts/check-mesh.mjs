import { buildTrain } from '../src/scenes/train.js';
import { validateTrain } from '../src/lib/mesh-check.js';

const train = buildTrain();
const report = validateTrain(train.poseAt, train.pairs);

console.log(`train: ${train.gears.map((g) => `${g.gear.id} ${g.gear.teeth}T`).join(' | ')}`);
console.log(`ratios: crank→idler ${train.ratios.crankToIdler.toFixed(3)}, idler→pinion ${train.ratios.idlerToPinion.toFixed(3)}`);
for (const r of report.phase) {
  console.log(`  phase ${r.pair.padEnd(18)} worst gap error ${r.worstGapError.toFixed(4)}° ${r.ok ? 'OK' : 'FAIL'}`);
}
for (const r of report.interference) {
  console.log(`  teeth ${r.pair.padEnd(18)} ${r.ok ? 'no interference' : `CLASH at crank ${r.clashAt.toFixed(1)}°`}`);
}
console.log(report.ok ? 'MESH OK' : 'MESH FAILED');
process.exit(report.ok ? 0 : 1);
