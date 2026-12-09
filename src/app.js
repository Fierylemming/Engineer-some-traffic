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

  const drawing = plane.drawing;
  stage.innerHTML = drawing.svg;

  const svg = stage.querySelector('svg');
  if (svg) {
    svg.setAttribute('aria-label', `${plane.title}, assembled drawing`);
    // The drawing carries its own viewBox; let CSS size it.
    svg.removeAttribute('width');
    svg.removeAttribute('height');
  }

  /* ------------------------------------------------------------------------
     EXPLODE

     Every part is already its own group with a travel vector baked in, so the
     slider only ever writes transforms — no paths are rebuilt as it moves,
     and dragging costs nothing beyond a style recalculation.

     Assembled is the default and must look like a finished drawing, so the
     art is framed tight around the closed aircraft. Opening out therefore
     zooms the whole rig *out* by `data-zoom`, which is the ratio between the
     opened and closed spans measured when the drawing was generated. That
     keeps the fully separated parts on the paper without the closed view
     sitting small in the middle of it.
     ---------------------------------------------------------------------- */

  const parts = [...stage.querySelectorAll('.plane-part')];
  const leaders = [...stage.querySelectorAll('.plane-leader')];
  const seats = [...stage.querySelectorAll('.plane-seat')];
  const rig = stage.querySelector('.plane-parts');
  const zoom = Number(rig?.dataset.zoom) || 1;
  const pivotX = Number(rig?.dataset.pivotX) || 0;
  const pivotY = Number(rig?.dataset.pivotY) || 0;

  const slider = document.getElementById('plane-explode-input');
  const readout = document.getElementById('plane-explode-value');

  const captionAt = (k) => {
    const state = [...drawing.states].reverse().find((s) => k >= s.at - 1e-6);
    return state ? state.label : drawing.states[0].label;
  };

  const setExplode = (k) => {
    const e = Math.min(1, Math.max(0, k));
    for (const part of parts) {
      const dx = Number(part.dataset.dx) * e;
      const dy = Number(part.dataset.dy) * e;
      part.setAttribute('transform', `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
    }
    for (const leader of leaders) {
      const hx = Number(leader.dataset.hx);
      const hy = Number(leader.dataset.hy);
      const dx = Number(leader.dataset.dx) * e;
      const dy = Number(leader.dataset.dy) * e;
      const a = 0.62;
      leader.setAttribute(
        'd',
        `M${(hx + dx * a).toFixed(2)} ${(hy + dy * a).toFixed(2)}L${hx.toFixed(2)} ${hy.toFixed(2)}`,
      );
      // A leader is only meaningful once there is a gap to run across.
      leader.style.opacity = String(Math.min(1, Math.max(0, (e - 0.08) / 0.2)));
    }
    for (const seat of seats) seat.style.opacity = String(Math.min(1, Math.max(0, (e - 0.05) / 0.15)));

    // Zoom out as the parts open, about the plate's centre.
    if (rig) {
      // 1 at assembled (the plate is framed tight on the closed aircraft),
      // falling to 1/zoom as the parts open out into a wider spread.
      const z = 1 - (1 - 1 / zoom) * e;
      rig.setAttribute(
        'transform',
        `translate(${pivotX.toFixed(1)} ${pivotY.toFixed(1)}) scale(${z.toFixed(4)}) ` +
          `translate(${(-pivotX).toFixed(1)} ${(-pivotY).toFixed(1)})`,
      );
    }

    if (readout) readout.textContent = `${Math.round(e * 100)}%`;
    if (caption) caption.textContent = captionAt(e);
    if (svg) {
      svg.setAttribute(
        'aria-label',
        `${plane.title}, ${e < 0.5 ? 'assembled drawing' : 'drawing opened out'}, ${Math.round(e * 100)}% exploded`,
      );
    }
  };

  if (slider) {
    const onInput = () => setExplode(Number(slider.value) / 100);
    slider.addEventListener('input', onInput);
    // Keyboard and programmatic changes both land on 'change'.
    slider.addEventListener('change', onInput);
    setExplode(Number(slider.value) / 100);
  } else {
    setExplode(0);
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

  return { setExplode };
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
