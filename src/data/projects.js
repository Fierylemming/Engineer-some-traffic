/**
 * Project data — the one file to edit when a write-up changes.
 *
 * Each project needs:
 *   id, index, title, category, year, summary
 *   specs   three { label, value } pairs drawn from the drawing
 *   link    case study URL, or '#' until one exists
 *   page    optional extra detail rendered on its own sheet (see plane.js)
 *
 * Placeholder entries are marked `placeholder: true` while they are scaffold.
 */
export const projects = [
  {
    id: 'twin-boom-plane',
    index: '01',
    title: 'Twin-boom camera plane',
    category: 'Airframe',
    year: '2026',
    summary:
      'A 534 mm twin-boom airframe built to carry a camera steadily. Two brushless motors on the wing, a Clark Y section, and a fuselage designed around the battery bay.',
    specs: [
      { label: 'SPAN', value: '534 mm' },
      { label: 'AUW', value: '650 g' },
      { label: 'POWER', value: '2 × A2212' },
    ],
    link: '#work-twin-boom-plane',
  },
  {
    id: 'planetary',
    index: '02',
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
    placeholder: true,
  },
  {
    id: 'cam-rig',
    index: '03',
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
    placeholder: true,
  },
  {
    id: 'bracket',
    index: '04',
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
    placeholder: true,
  },
];
