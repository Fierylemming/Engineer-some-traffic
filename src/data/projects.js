/**
 * Project data — the one file to edit when the real write-ups land.
 *
 * Each project needs:
 *   index    '01'…            shown in the left margin of the index
 *   title                     project name
 *   year                      completion year
 *   summary                   1–2 sentences
 *   specs                     three { label, value } pairs, drawn from the print
 *   link                      case study URL (or '#' until it exists)
 *
 * Add or remove an object here and the index follows — no markup changes.
 * All copy below is placeholder scaffold.
 */
export const projects = [
  {
    id: 'planetary',
    index: '01',
    title: 'Two-stage planetary reduction',
    category: 'Transmission',
    year: '2025',
    summary:
      "A compact 34:1 reducer for a mobile robot's drive wheel. Sun, three planets and a ring gear per stage, sized so the ring gear bolts into the existing hub.",
    specs: [
      { label: 'RATIO', value: '34:1' },
      { label: 'OUTPUT', value: '18 Nm' },
      { label: 'MASS', value: '2.4 kg' },
    ],
    link: '#',
  },
  {
    id: 'cam-rig',
    index: '02',
    title: 'Four-bar sweep mechanism',
    category: 'Mechanism',
    year: '2024',
    summary:
      'A linkage that carries a sensor head through a fixed 110° arc at constant angular speed. Grashof-compliant, driven from a single geared stepper.',
    specs: [
      { label: 'SWEEP', value: '110°' },
      { label: 'REPEAT', value: '±0.05°' },
      { label: 'CYCLE', value: '2.1 s' },
    ],
    link: '#',
  },
  {
    id: 'bracket',
    index: '03',
    title: 'Load-bearing sensor mount',
    category: 'Structure',
    year: '2023',
    summary:
      'A machined bracket carrying a 6 kg sensor on a vibrating chassis. Stiffened to push the first mode well above the excitation band, with a 3x fatigue margin.',
    specs: [
      { label: 'LOAD', value: '620 N' },
      { label: 'MODE 1', value: '412 Hz' },
      { label: 'MARGIN', value: '3.1x' },
    ],
    link: '#',
  },
  {
    id: 'testing',
    index: '04',
    title: 'Instrumented test rig',
    category: 'Validation',
    year: '2023',
    summary:
      'A rig that measures gearbox efficiency under load, with torque and temperature logged against a calibrated reference so a design claim can be checked.',
    specs: [
      { label: 'TORQUE', value: '±40 Nm' },
      { label: 'ACCURACY', value: '0.5%' },
      { label: 'CHANNELS', value: '12' },
    ],
    link: '#',
  },
];
