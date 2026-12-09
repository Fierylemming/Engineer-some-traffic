import { JSDOM } from 'jsdom';
import { writeFileSync, mkdirSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { projects } from '../src/data/projects.js';
import { buildExploded } from '../src/components/exploded.js';

const dom = new JSDOM('<!doctype html><body></body>');
global.document = dom.window.document;
global.window = dom.window;
global.SVGElement = dom.window.SVGElement;
global.Element = dom.window.Element;

mkdirSync('artifacts', { recursive: true });

const render = (svg, name) => {
  const standalone = svg.outerHTML
    .replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="660"`)
    .replace('opacity="0"', 'opacity="1"');
  writeFileSync(`artifacts/${name}.svg`, standalone);
  writeFileSync(`artifacts/${name}.png`, new Resvg(standalone, { fitTo: { mode: 'width', value: 800 } }).render().asPng());
};

for (const project of projects) {
  const { svg, parts } = buildExploded(project);

  // 1. Assembled pose
  render(svg, `assembled-${project.id}`);

  // 2. Exploded pose: same transforms the timeline will use.
  for (const p of parts) {
    const e = p.explode;
    p.move.setAttribute(
      'transform',
      `translate(${(e.x || 0).toFixed(1)} ${(e.y || 0).toFixed(1)}) rotate(${e.r || 0}) scale(${e.s || 1})`,
    );
  }
  svg.querySelectorAll('.callouts, .dims').forEach((n) => n.setAttribute('opacity', '1'));
  render(svg, `exploded-${project.id}`);
  console.log(project.id, 'parts', parts.length);
}
