/**
 * The first real project: the twin-boom camera plane.
 *
 * Kept out of projects.js because this one has a full sheet of its own —
 * drawings, notes and a spec table — rather than a row in the index.
 *
 * Every figure here is either measured off the mesh in the Drive archive or
 * stated by the builder. The derived ones say how they were derived, so they
 * can be re-checked if the model changes.
 */
import { assembled, exploded } from '../assets/plane/drawings.js';

export const plane = {
  id: 'twin-boom-plane',
  title: 'Twin-boom camera plane',
  subtitle: 'Remote-piloted camera platform · 1:1',
  year: '2026',

  /**
   * One drawing, not two. Every part is its own group with a travel vector,
   * so the sheet opens out by moving those groups — no second set of paths,
   * and the drawing at "assembled" is genuinely every part in place.
   *
   * `exploded` is kept only as a reference for the proofs in artifacts/.
   */
  drawing: {
    svg: assembled,
    caption: 'General arrangement — three-quarter view, orthographic.',
    /** Written per slider position, so the label is never a lie. */
    states: [
      { at: 0.0, label: 'Assembled — every part in position.' },
      { at: 0.45, label: 'Opening out along each part’s assembly axis.' },
      { at: 0.999, label: 'Fully separated. Dashed leaders run back to each part’s seat.' },
    ],
  },

  notes: [
    'A twin-boom pusher built to carry a camera without the propellers ever entering the frame. The booms put the tail outboard of the fuselage, so the wing is unobstructed and the lens has a clean forward view.',
    'The section is Clark Y — a flat undersurface from about 30% chord back, which makes the wing forgiving at low speed and easy to jig flat on the bench.',
    'The fuselage is the part that carries all the constraint: the battery bay decides the nose length, and the nose length decides where the wing sits relative to the centre of gravity.',
  ],

  /**
   * Grouped the way a drawing note would group them: what it is, what it
   * weighs, and the numbers that fall out of those two.
   */
  specs: [
    {
      group: 'Airframe',
      rows: [
        ['Span', '534 mm'],
        ['Length', '400 mm'],
        ['Section', 'Clark Y'],
        ['Materials', 'Balsa, lite-ply, 3D-printed nacelles'],
      ],
    },
    {
      group: 'Mass',
      rows: [
        ['All-up weight', '650 g'],
        ['Electronics', '270 g'],
        ['Airframe', '380 g'],
      ],
    },
    {
      group: 'Power',
      rows: [
        ['Motors', '2 × A2212 930KV'],
        ['Battery', '3S 850 mAh LiPo'],
        ['Receiver', 'R86C'],
        ['Static thrust', '≈ 1.6 kg combined'],
      ],
    },
  ],

  /**
   * Derived figures, with the arithmetic shown. These are the numbers that
   * make the design defensible rather than decorative.
   */
  calculated: [
    {
      label: 'Wing loading',
      value: '153 g/dm²',
      note: '650 g over 0.0424 m² of measured wing planform',
    },
    {
      label: 'Aspect ratio',
      value: '6.75',
      note: '534 mm span against the same planform area',
    },
    {
      label: 'Thrust to weight',
      value: '2.5 : 1',
      note: '≈1.6 kg static thrust against 650 g all-up',
    },
    {
      label: 'Power loading',
      value: '≈ 550 W/kg',
      note: 'two 180 W motors at full throttle',
    },
    {
      label: 'Endurance',
      value: '≈ 3–4 min',
      note: '850 mAh at a 12–16 A cruise draw',
    },
  ],
};
