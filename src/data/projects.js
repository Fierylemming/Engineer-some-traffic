/**
 * Project data — the single place to edit when the real write-ups land.
 *
 * Each project needs:
 *   title, category, year        — text
 *   summary                      — 1–2 sentences
 *   specs                        — exactly three { label, value } pairs
 *   tags                         — short tool/technique labels
 *   exploded                     — how the exploded view is assembled
 *
 * `exploded` fields:
 *   kind      'gearbox' | 'linkage' | 'mount'  (which schematic to draw)
 *   parts     number of separated components (drives the explosion depth)
 *   axis      'x' | 'y' | 'diag'               (direction of the explosion)
 *   accent    css colour used for the highlight parts
 *
 * All copy below is placeholder scaffold — replace it, the layout will follow.
 */
export const projects = [
  {
    id: 'planetary',
    index: '01',
    title: 'Two-stage planetary reduction',
    category: 'Transmission · Student design project',
    year: '2025',
    summary:
      "A compact 34:1 reducer for a mobile robot's drive wheel. Sun, three planets and a ring gear per stage, sized so the ring gear bolts into the existing hub.",
    specs: [
      { label: 'RATIO', value: '34:1' },
      { label: 'OUTPUT', value: '18 Nm' },
      { label: 'MASS', value: '2.4 kg' },
    ],
    tags: ['Gear design', 'FEA', 'SolidWorks'],
    exploded: { kind: 'gearbox', parts: 5, axis: 'diag', accent: '#ff6b1a' },
    link: '#',
  },
  {
    id: 'cam-rig',
    index: '02',
    title: 'Four-bar sweep mechanism',
    category: 'Mechanism · Test fixture',
    year: '2024',
    summary:
      'A linkage that carries a sensor head through a fixed 110° arc at constant angular speed. Grashof-compliant, driven from a single geared stepper.',
    specs: [
      { label: 'SWEEP', value: '110°' },
      { label: 'REPEAT', value: '±0.05°' },
      { label: 'CYCLE', value: '2.1 s' },
    ],
    tags: ['Kinematics', 'GD&T', 'Python'],
    exploded: { kind: 'linkage', parts: 4, axis: 'x', accent: '#e8b27a' },
    link: '#',
  },
  {
    id: 'bracket',
    index: '03',
    title: 'Load-bearing sensor mount',
    category: 'Structural · Production part',
    year: '2023',
    summary:
      'A machined bracket carrying a 6 kg sensor on a vibrating chassis. Stiffened to push the first mode well above the excitation band, with a 3x fatigue margin.',
    specs: [
      { label: 'LOAD', value: '620 N' },
      { label: 'MODE 1', value: '412 Hz' },
      { label: 'MARGIN', value: '3.1x' },
    ],
    tags: ['FEA', 'Fatigue', 'CNC'],
    exploded: { kind: 'mount', parts: 4, axis: 'y', accent: '#9fb0c0' },
    link: '#',
  },
];

/** Small copy tweaks live here so nothing drifts between components. */
export const site = {
  name: '[YOUR NAME]',
  role: 'MECHANICAL ENGINEER',
  email: 'hello@example.com',
  location: '[Your city, country]',
  year: new Date().getFullYear(),
};
