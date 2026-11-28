// A simple "player": connect every unconnected building to the nearest road
// with a short straight spur. Used by the tests to build cities that actually
// flow, without hand-placing hundreds of cells.

import { GRID } from '../../public/shared/config.js';

export function hookUp(session, limit = 60) {
  let built = 0;
  for (const b of session.buildings) {
    if (b.connected || built > limit) continue;
    const starts = [
      [b.x + (b.w >> 1), b.y + b.h, 0, 1],
      [b.x + b.w, b.y + (b.h >> 1), 1, 0],
      [b.x + (b.w >> 1), b.y - 1, 0, -1],
      [b.x - 1, b.y + (b.h >> 1), -1, 0],
    ];
    let best = null;
    for (const [sx, sy, dx, dy] of starts) {
      const path = [];
      let x = sx;
      let y = sy;
      let ok = false;
      for (let k = 0; k < 12; k++, x += dx, y += dy) {
        if (x < 1 || y < 1 || x >= GRID - 1 || y >= GRID - 1) break;
        if (session.sim.roads[y * GRID + x]) { ok = true; break; }
        path.push([x, y]);
      }
      if (ok && (!best || path.length < best.length)) best = path;
    }
    if (!best) continue;
    for (const [px, py] of best) {
      session.action({ kind: 'road', x: px, y: py, type: 1 });
      built++;
    }
  }
  return built;
}
