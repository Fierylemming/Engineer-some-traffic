import { projects } from './data/projects.js';
import { plane } from './data/plane.js';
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
   PROJECT SHEET — the plane, assembled first, exploded on request
   ========================================================================== */

function renderPlane() {
  const stage = document.getElementById('plane-stage');
  if (!stage) return null;

  const subtitle = document.getElementById('plane-subtitle');
  const caption = document.getElementById('plane-caption');
  const notes = document.getElementById('plane-notes');
  const specs = document.getElementById('plane-specs');
  const calc = document.getElementById('plane-calc');

  if (subtitle) subtitle.textContent = plane.subtitle;

  const show = (view) => {
    const drawing = plane.drawings[view];
    stage.innerHTML = drawing.svg;
    const svg = stage.querySelector('svg');
    if (svg) {
      svg.setAttribute('aria-label', `${plane.title}, ${view.toLowerCase()} view`);
      // The drawing carries its own viewBox; let CSS size it.
      svg.removeAttribute('width');
      svg.removeAttribute('height');
    }
    if (caption) caption.textContent = drawing.caption;
    for (const btn of document.querySelectorAll('[data-view]')) {
      const on = btn.dataset.view === view;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  };

  for (const btn of document.querySelectorAll('[data-view]')) {
    btn.addEventListener('click', () => show(btn.dataset.view));
  }

  if (notes) {
    notes.innerHTML = plane.notes.map((p) => `<p>${p}</p>`).join('');
  }

  if (specs) {
    // A <dl> cannot legally wrap rows in a <div>, so this is a plain list of
    // rows. Markup validity here matters: an invalid nesting gets reparented
    // by the parser and the styling silently falls apart.
    specs.innerHTML = plane.specs
      .map(
        (group) => `
        <div class="spec-list__group">
          <p class="spec-list__group-name">${group.group}</p>
          <ul class="spec-list__rows">
            ${group.rows
              .map(([k, v]) => `<li><span class="spec-list__key">${k}</span><span class="spec-list__val">${v}</span></li>`)
              .join('')}
          </ul>
        </div>`,
      )
      .join('');
  }

  if (calc) {
    calc.innerHTML = `
      <p class="calc__label">Derived from the drawing</p>
      <ul class="calc__grid">
        ${plane.calculated
          .map(
            (c) => `<li>
              <span class="calc__value">${c.value}</span>
              <span class="calc__name">${c.label}</span>
              <span class="calc__note">${c.note}</span>
            </li>`,
          )
          .join('')}
      </ul>`;
  }

  show('assembled'); // assembled is the default drawing
  return { show };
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
  const project = renderPlane();
  const rack = initRackPinion();

  window.sheet = { rack, projects, plane, project };
  return window.sheet;
}
