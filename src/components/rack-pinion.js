import {
  rackLayout,
  gearOutline,
  outlinePath,
  circlePath,
  rollAngle,
  engagementPhase,
  rackPhaseOffset,
} from '../lib/rack-pinion.js';

const NS = 'http://www.w3.org/2000/svg';

const el = (name, attrs = {}) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, String(v));
  return node;
};

/**
 * Mounts the rack-and-pinion scroll handle on the right edge of the page.
 *
 * Rules it obeys:
 *  - The gear rolls the rack: rotation is `travel / pitchRadius`, so teeth
 *    cannot slip. Both come from one scroll-progress value.
 *  - The rack pitch is chosen to divide the page height exactly, so teeth sit
 *    on whole pixels at any page length.
 *  - Dragging the gear drives the page; the browser's own scrollbar stays
 *    visible, so the handle is never the only way to scroll.
 *  - Keyboard: it is a slider (role="slider"), so arrows/PageUp/Home work.
 */
export function initRackPinion({ railWidth } = {}) {
  const mount = document.getElementById('rack');
  if (!mount) return null;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------------------------------------------------------- geometry */

  const measure = () =>
    rackLayout({
      width: mount.clientWidth || railWidth || 160,
      height: window.innerHeight,
    });

  let geo = measure();

  /* ------------------------------------------------------------------- build */

  const svg = el('svg', {
    class: 'rack__svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  mount.appendChild(svg);

  const defs = el('defs');
  svg.appendChild(defs);

  // The rack strip: a truly vertical rack, teeth cut on the right face.
  const bar = document.createElement('div');
  bar.className = 'rack__bar';
  mount.appendChild(bar);

  const spine = el('line', { class: 'rack__spine', 'stroke-width': 1 });
  const ticks = el('g', { class: 'rack__ticks', 'stroke-width': 0.7 });
  const teeth = el('path', { class: 'rack__teeth', 'stroke-width': 1.4, 'stroke-linejoin': 'round' });
  svg.append(spine, ticks, teeth);

  const carriage = el('g', {
    class: 'rack__carriage',
    role: 'slider',
    tabindex: '0',
    'aria-label': 'Scroll the sheet down the rack',
    'aria-orientation': 'vertical',
  });
  svg.appendChild(carriage);

  const gearGroup = el('g');
  carriage.appendChild(gearGroup);

  const outline = el('path', { class: 'rack__gear-outline' });
  const detail = el('path', { class: 'rack__gear-detail' });
  const hub = el('circle', { class: 'rack__gear-hub' });
  const bore = el('circle', { class: 'rack__gear-bore' });
  const cross = el('path', { class: 'rack__gear-cross' });
  gearGroup.append(outline, detail, hub, bore, cross);

  const readout = document.createElement('div');
  readout.className = 'rack__readout';
  mount.appendChild(readout);

  /* ---------------------------------------------------------------- drawing */

  /**
   * Cut rack teeth as one path. A rack tooth is a trapezoid repeated down the
   * bar; sampling is cheap and keeps the shape honest at any pitch.
   */
  const drawRack = () => {
    const { pitch } = geo;
    const tipX = geo.tipX; // tips: one addendum in front of the pitch line
    const rootX = geo.barLeft; // roots: the body face behind the pitch line

    // The pitch line, drawn as a faint datum straight through the pinion.
    spine.setAttribute('x1', geo.pitchX);
    spine.setAttribute('x2', geo.pitchX);
    spine.setAttribute('y1', 0);
    spine.setAttribute('y2', geo.height);

    // Rack teeth: flat tips on the tip line, flat roots on the body face, with
    // trapezoid flanks at 20° pressure-angle proportions.
    const { tipHalf, rootHalf } = geo.toothGeometry;
    // Shift the pattern so the pinion starts with a tooth in a gap, not
    // straddling two teeth. Equal pitches keep this true at every position.
    const shift = rackPhaseOffset({ pitch, pad: padTop() });
    const parts = [];
    for (let i = -1; i <= geo.whole; i++) {
      // One tooth, symmetric about its centre line: root face → rising flank →
      // tip → falling flank → root face. The gap between teeth is left open.
      const yc = i * pitch + shift;
      parts.push(
        `M ${rootX} ${yc - rootHalf}`,
        `L ${tipX} ${yc - tipHalf}`,
        `L ${tipX} ${yc + tipHalf}`,
        `L ${rootX} ${yc + rootHalf}`,
      );
    }
    // Long runout so the last tooth always closes off screen.
    parts.push(`M ${rootX} ${geo.height + pitch} L ${rootX} ${-pitch}`);
    teeth.setAttribute('d', parts.join(' '));

    // Dimension ticks down the inside of the body, every fifth tooth.
    ticks.innerHTML = '';
    for (let i = 0; i <= geo.whole; i += 5) {
      const y = i * pitch;
      const long = i % 25 === 0;
      const x2 = rootX + (long ? 16 : 9);
      ticks.appendChild(el('line', { x1: rootX + 3, x2, y1: y, y2: y }));
    }
  };

  const drawGear = () => {
    const { gear } = geo;
    outline.setAttribute('d', outlinePath(gearOutline(gear)));
    detail.setAttribute('d', circlePath(gear.pitchRadius * 0.995));
    hub.setAttribute('r', gear.pitchRadius * 0.42);
    bore.setAttribute('r', gear.pitchRadius * 0.17);
    cross.setAttribute(
      'd',
      `M ${-gear.pitchRadius * 0.42} 0 L ${gear.pitchRadius * 0.42} 0 M 0 ${-gear.pitchRadius * 0.42} L 0 ${gear.pitchRadius * 0.42}`,
    );
  };

  /* --------------------------------------------------------------- motion */

  const state = {
    /** 0..1 scroll progress of the document */
    progress: 0,
    /** rendered value, eased towards progress */
    shown: 0,
    /** px of rack travel covered at full scroll */
    travel: 0,
  };

  const maxScroll = () =>
    Math.max(1, document.documentElement.scrollHeight - window.innerHeight);

  const travelSpan = () => {
    const { height, gear } = geo;
    // Keep the wheel fully on-screen at both ends.
    return Math.max(1, height - gear.tipRadius * 2 - 24);
  };

  /** Top rest position of the gear's centre, in px from the viewport top. */
  const padTop = () => geo.gear.tipRadius + 12;

  /** Where the gear is along the rack, in px from the top of the viewport. */
  const carriageY = (p) => padTop() + travelSpan() * p;

  /**
   * The gear rolls, it does not slide: the angle comes from the distance it has
   * travelled. `phase` is the half-tooth offset that puts a gear tooth into a
   * rack gap.
   */
  const paint = () => {
    const { centreX } = geo;
    const y = carriageY(state.shown);
    const angle = rollAngle(travelSpan() * state.shown, geo.gear, engagementPhase(geo.gear));
    carriage.setAttribute('transform', `translate(${centreX} ${y})`);
    gearGroup.setAttribute('transform', `rotate(${angle})`);

    // Accessible + readable position readout.
    const pct = Math.round(state.shown * 100);
    readout.textContent = `RACK ${String(pct).padStart(3, '0')}% · ${geo.gear.teeth}T`;
    carriage.setAttribute('aria-valuenow', String(pct));
    carriage.setAttribute('aria-valuemin', '0');
    carriage.setAttribute('aria-valuemax', '100');
    carriage.setAttribute('aria-valuetext', `${pct} per cent down the sheet`);
  };

  /* ------------------------------------------------------------ scroll loop */

  let raf = 0;
  let settling = false;

  const tick = () => {
    raf = 0;
    const target = state.progress;
    // A little mechanical inertia: the wheel eases into its new station
    // instead of snapping. Skipped under reduced motion.
    const ease = reduced ? 1 : 0.18;
    state.shown += (target - state.shown) * ease;
    if (Math.abs(target - state.shown) < 0.0004) state.shown = target;
    paint();
    if (state.shown !== target) {
      raf = requestAnimationFrame(tick);
    } else {
      settling = false;
    }
  };

  const requestPaint = () => {
    if (raf) return;
    raf = requestAnimationFrame(tick);
    settling = true;
  };

  const readScroll = () => {
    state.progress = Math.min(1, Math.max(0, window.scrollY / maxScroll()));
    requestPaint();
  };

  window.addEventListener('scroll', readScroll, { passive: true });

  /* --------------------------------------------------------------- dragging */

  let drag = null;

  const startDrag = (event) => {
    if (event.button != null && event.button !== 0) return;
    const point = event.touches ? event.touches[0] : event;
    drag = {
      pointerId: event.pointerId,
      startY: point.clientY,
      startProgress: state.shown,
      span: travelSpan(),
    };
    state.shown = state.progress;
    document.body.classList.add('is-dragging');
    carriage.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  const moveDrag = (event) => {
    if (!drag) return;
    const point = event.touches ? event.touches[0] : event;
    const dy = point.clientY - drag.startY;
    // Convert a drag in px to a scroll fraction using the rack length, so the
    // gear keeps up with the pointer exactly.
    const next = Math.min(1, Math.max(0, drag.startProgress + dy / drag.span));
    state.progress = next;
    state.shown = next;
    paint();
    window.scrollTo({ top: next * maxScroll(), behavior: 'auto' });
    event.preventDefault();
  };

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    document.body.classList.remove('is-dragging');
    readScroll();
  };

  carriage.addEventListener('pointerdown', startDrag);
  window.addEventListener('pointermove', moveDrag, { passive: false });
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  // Keep the browser from panning while the handle is held on touch screens.
  carriage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  // Wheel over the handle scrolls the page, so it behaves like a scrollbar.
  mount.addEventListener(
    'wheel',
    (event) => {
      window.scrollBy({ top: event.deltaY, behavior: 'auto' });
      event.preventDefault();
    },
    { passive: false },
  );

  /* -------------------------------------------------------------- keyboard */

  carriage.addEventListener('keydown', (event) => {
    const step = 0.06;
    const keys = {
      ArrowDown: step,
      ArrowRight: step,
      ArrowUp: -step,
      ArrowLeft: -step,
      PageDown: 0.2,
      PageUp: -0.2,
      Home: -1,
      End: 1,
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = Math.min(1, Math.max(0, state.progress + keys[event.key]));
    window.scrollTo({ top: next * maxScroll(), behavior: reduced ? 'auto' : 'smooth' });
  });

  /* ------------------------------------------------------------ lifecycle */

  const rebuild = () => {
    geo = measure();
    drawRack();
    drawGear();
    document.documentElement.style.setProperty('--rack-bar', `${Math.round(geo.barWidth)}px`);
    readScroll();
    state.shown = state.progress;
    paint();
  };

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(rebuild, 160);
  });

  // The document height changes as fonts load and content reflows.
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => {
      if (drag) return;
      readScroll();
    });
    ro.observe(document.body);
  }

  // Publish the strip width so CSS and the drawing agree.
  document.documentElement.style.setProperty('--rack-bar', `${Math.round(geo.barWidth)}px`);

  rebuild();

  return {
    get geometry() {
      return geo;
    },
    get state() {
      return state;
    },
    /** Exposed for tests: set a scroll fraction and paint immediately. */
    setProgress(p) {
      state.progress = p;
      state.shown = p;
      paint();
    },
    paint,
    isSettling: () => settling,
  };
}
