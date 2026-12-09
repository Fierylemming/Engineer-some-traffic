import { animate, stagger, random } from 'animejs';

/**
 * A small burst of sparks and an expanding shock ring.
 *
 * Used when a project explodes and when the hero's crank gear engages, so the
 * mechanical theme has a moment of violence rather than only rotation.
 *
 * @param {{x:number,y:number}} at      viewport coordinates (px)
 * @param {object} [opts]
 */
export function burst(at, { count = 16, spread = 150, accent = '#ff8a3d', intensity = 1 } = {}) {
  const layer = document.querySelector('.spark-layer');
  if (!layer) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return;

  const ring = document.createElement('span');
  ring.className = 'spark spark--ring';
  ring.style.left = `${at.x}px`;
  ring.style.top = `${at.y}px`;
  layer.appendChild(ring);
  animate(ring, {
    scale: [0.2, 4.2 * intensity],
    opacity: [0.9, 0],
    duration: 620,
    ease: 'outExpo',
    onComplete: () => ring.remove(),
  });

  const shards = [];
  for (let i = 0; i < count; i++) {
    const node = document.createElement('span');
    node.className = 'spark';
    node.style.left = `${at.x}px`;
    node.style.top = `${at.y}px`;
    layer.appendChild(node);
    shards.push(node);
  }

  animate(shards, {
    translateX: () => random(-spread, spread),
    translateY: () => random(-spread * 0.75, spread * 0.5),
    scale: [1, 0],
    opacity: [1, 0],
    duration: () => random(420, 900),
    ease: 'outQuad',
    delay: stagger(9, { from: 'center' }),
    onComplete: () => shards.forEach((s) => s.remove()),
  });
}

/** Screen-space centre of an element, clamped to the viewport. */
export function centreOf(node) {
  const r = node.getBoundingClientRect();
  return {
    x: Math.min(Math.max(r.left + r.width / 2, 20), window.innerWidth - 20),
    y: Math.min(Math.max(r.top + r.height / 2, 20), window.innerHeight - 20),
  };
}
