import { projects } from './data/projects.js';
import { initRackPinion } from './components/rack-pinion.js';

/**
 * Blueprint sheet.
 *
 * Deliberately almost motionless: the rack-and-pinion handle is the only thing
 * that moves. Everything else is static type on a drawing, so the page reads
 * like a sheet rather than a slideshow.
 */

/* ==========================================================================
   PROJECT INDEX
   ========================================================================== */

function renderIndex() {
  const host = document.getElementById('index');
  if (!host) return [];

  const rows = projects.map((project) => {
    const li = document.createElement('li');
    li.className = 'index__row';
    li.dataset.project = project.id;

    li.innerHTML = `
      <span class="index__num">${project.index}</span>
      <h3 class="index__title"><a href="${project.link ?? '#'}">${project.title}</a></h3>
      <span class="index__year">${project.year}</span>
      <p class="index__summary">${project.summary}</p>
      <ul class="index__specs">
        ${project.specs
          .map((spec) => `<li><span>${spec.label}</span>${spec.value}</li>`)
          .join('')}
      </ul>
    `;
    host.appendChild(li);
    return li;
  });

  return rows;
}

/* ==========================================================================
   SMALL PRINTS
   ========================================================================== */

function stampYear() {
  const year = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((node) => {
    node.textContent = year;
  });
}

/* ==========================================================================
   BOOT
   ========================================================================== */

export function init() {
  stampYear();
  renderIndex();
  const rack = initRackPinion();

  window.sheet = { rack, projects };
  return window.sheet;
}
