/**
 * SVG transform drivers.
 *
 * anime.js animates CSS `transform` on HTML beautifully, but for SVG nodes that
 * is a trap: the CSS origin is the view-box corner, so a `rotate` on a gear
 * spins it around the drawing origin instead of its bearing. And `style.transform`
 * is not uniformly read back on SVG elements.
 *
 * So for anything inside an SVG we animate a plain JS state object with
 * anime.js (keeping its timeline, easing and stagger machinery) and write a
 * `transform` *attribute* from the object on each frame. Attributes are
 * unambiguous, and the pivot is explicit.
 */

/** State for a part that translates, rotates about its own pivot, and scales. */
export function createPartState(node, { pivot = [0, 0] } = {}) {
  const state = {
    node,
    dx: 0,
    dy: 0,
    rot: 0,
    scale: 1,
    px: pivot[0],
    py: pivot[1],
  };
  applyPart(state);
  return state;
}

export function applyPart(state) {
  const { node, dx, dy, rot, scale, px, py } = state;
  node.setAttribute(
    'transform',
    `translate(${round(dx)} ${round(dy)}) rotate(${round(rot)} ${round(px)} ${round(py)}) scale(${round(scale)})`,
  );
}

/** State for a rotor that only ever spins about its own centre. */
export function createRotorState(node) {
  const state = { node, angle: 0 };
  applyRotor(state);
  return state;
}

export function applyRotor(state) {
  state.node.setAttribute('transform', `rotate(${round(state.angle)})`);
}

const round = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

export { round as roundTransform };
