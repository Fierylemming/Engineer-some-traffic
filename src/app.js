import { animate, createTimeline, stagger, splitText, scrambleText, onScroll } from 'animejs';
import { buildTrain } from './scenes/train.js';
import { gearDefs, placeGear, miniGearPath } from './components/gears.js';
import { buildExploded, VIEW } from './components/exploded.js';
import { projects } from './data/projects.js';
import { burst, centreOf } from './lib/sparks.js';
import { createRotorState, applyRotor, createPartState, applyPart } from './lib/svg-transform.js';

const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ==========================================================================
   1 · HERO DRIVE TRAIN
   The train is one anime.js timeline; every gear's rotation is a child tween
   tied to a shared `crankAngle` object, so the ratios stay exact forever.
   ========================================================================== */

function initTrain() {
  const svg = document.getElementById('train');
  if (!svg) return null;

  const train = buildTrain();
  const { bounds } = train;
  const pad = 26;
  svg.setAttribute(
    'viewBox',
    `${bounds.x0 - pad} ${bounds.y0 - pad} ${bounds.x1 - bounds.x0 + pad * 2} ${bounds.y1 - bounds.y0 + pad * 2}`,
  );

  svg.appendChild(gearDefs('t'));
  const rotors = [];
  const placed = train.poseAt(0);

  for (const [i, p] of placed.entries()) {
    const { node, rotor } = placeGear(p, { tone: p.tone, defsId: 't', handle: i === 0 });
    // Bearing post behind each wheel.
    const post = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    post.setAttribute('r', String(p.gear.boreRadius * 0.55));
    post.setAttribute('fill', '#0b0d0f');
    post.setAttribute('stroke', '#4f5a64');
    post.setAttribute('stroke-width', '1');
    post.setAttribute('transform', `translate(${p.x} ${p.y})`);
    svg.appendChild(post);
    svg.appendChild(node);
    rotor.dataset.index = String(i);
    rotors.push(rotor);
  }

  // Engagement ring: a scribed circle that spins up with the crank.
  const crank = placed[0];
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  ring.setAttribute('cx', String(placed[1].x));
  ring.setAttribute('cy', String(placed[1].y));
  ring.setAttribute('r', String(placed[1].gear.tipRadius + 16));
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', '#ff6b1a');
  ring.setAttribute('stroke-width', '0.8');
  ring.setAttribute('stroke-dasharray', '5 9');
  ring.setAttribute('opacity', '0.4');
  svg.appendChild(ring);

  // Shared crank state. Each gear reads it through its own rotor state object,
  // and the rotor writes a transform attribute every frame (see svg-transform.js).
  const state = { crank: 0 };
  const [crankG, idleG, pinionG] = placed;
  const speeds = train.gears.map((g) => g.speed / train.gears[0].speed);
  const rotorsState = [
    createRotorState(rotors[0]),
    createRotorState(rotors[1]),
    createRotorState(rotors[2]),
  ];

  const DURATION = 28000;
  const sync = () => {
    rotorsState[0].angle = crankG.phase + state.crank;
    rotorsState[1].angle = idleG.phase + state.crank * speeds[1];
    rotorsState[2].angle = pinionG.phase + state.crank * speeds[2];
    rotorsState.forEach(applyRotor);
  };
  sync();

  const loop = createTimeline({ loop: true, defaults: { ease: 'linear' } });
  loop.add(state, { crank: 360, duration: DURATION, onUpdate: sync, loop: true }, 0);
  loop.play();

  // Slow the rig down when the hero is off screen (saves battery, no jank).
  const io = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) loop.play();
      else loop.pause();
    },
    { threshold: 0.05 },
  );
  io.observe(svg);

  // Live HUD readouts driven by the same clock.
  const hud = {
    out: document.querySelector('[data-train="out"]'),
    ratio: document.querySelector('[data-train="ratio"]'),
    progress: document.querySelector('[data-train="progress"]'),
  };
  if (hud.ratio) hud.ratio.textContent = (train.ratios.idlerToPinion * train.ratios.crankToIdler).toFixed(2);
  if (hud.out) hud.out.textContent = Math.abs(train.gears[2].speed).toFixed(1);

  loop.onUpdate = (self) => {
    if (hud.progress) hud.progress.style.transform = `scaleX(${self.progress.toFixed(3)})`;
  };

  // Speed dial: shift + scroll adjusts the train speed like a gearbox selector.
  const speedsList = [0.5, 1, 2];
  let speedIndex = 1;
  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.shiftKey) return;
      e.preventDefault();
      speedIndex = (speedIndex + (e.deltaY > 0 ? 1 : -1) + speedsList.length) % speedsList.length;
      loop.speed = speedsList[speedIndex];
      const rpm = document.querySelector('[data-train="rpm"]');
      if (rpm) rpm.textContent = (13 * speedsList[speedIndex]).toFixed(1);
    },
    { passive: false },
  );

  // Crank click: a burst at the crank centre, and a kick to the whole train.
  const machine = document.querySelector('.hero__machine');
  machine?.addEventListener('click', () => {
    burst(centreOf(rotors[0]), { count: 18, spread: 120, intensity: 1 });
    animate(rotors, { scale: [1, 1.04], duration: 220, ease: 'outQuad', alternate: true, loop: 2 });
  });

  return { ...train, loop, svg };
}

/* ==========================================================================
   2 · HERO TEXT, COUNTERS, BUTTON MAGNETISM
   ========================================================================== */

function initHeroIntro() {
  const lines = [...document.querySelectorAll('[data-split]')];
  const splits = lines.map((line) =>
    splitText(line.querySelector('.hero__line-inner') ?? line, { chars: true }),
  );

  const tl = createTimeline({ defaults: { ease: 'outExpo' } });

  if (!prefersReducedMotion()) {
    // Mask the headline: each line slides up out of its clip.
    tl.add('.hero__line-inner', {
      translateY: ['110%', '0%'],
      duration: 1150,
      delay: stagger(90),
      ease: 'outExpo',
    }, 100);

    splits.forEach((s, i) => {
      if (!s.chars.length) return;
      tl.add(s.chars, {
        translateY: ['0.62em', '0em'],
        opacity: [0, 1],
        rotate: [8, 0],
        duration: 900,
        delay: stagger(15, { start: 140 * i }),
        ease: 'outExpo',
      }, 180);
    });

    tl.add('.eyebrow', { opacity: [0, 1], translateX: [-14, 0], duration: 800 }, 60)
      .add('.hero__lede', { opacity: [0, 1], translateY: [18, 0], duration: 900 }, 420)
      .add('.hero__cta > *', { opacity: [0, 1], translateY: [22, 0], duration: 800, delay: stagger(80) }, 520)
      .add('.hero__stats .stat', { opacity: [0, 1], translateY: [20, 0], duration: 760, delay: stagger(70) }, 640)
      .add('.hero__machine', { opacity: [0, 1], scale: [0.94, 1], duration: 1400, ease: 'outExpo' }, 260)
      .add('.train__hud', { opacity: [0, 1], translateY: [12, 0], duration: 700 }, 1100)
      .add('.topbar', { opacity: [0, 1], translateY: [-16, 0], duration: 700 }, 0);
  } else {
    tl.set('.hero__line-inner', { translateY: '0%' });
  }

  // Counters
  document.querySelectorAll('[data-count]').forEach((node) => {
    const target = Number(node.dataset.count);
    const decimals = Number(node.dataset.decimals ?? 0);
    const value = { n: 0 };
    animate(value, {
      n: target,
      duration: 1500,
      delay: 750,
      ease: 'outExpo',
      onUpdate: () => {
        node.textContent = value.n.toFixed(decimals).padStart(decimals ? 4 : 2, '0');
      },
    });
  });

  // Magnetic buttons — a small parallax towards the cursor.
  if (!prefersReducedMotion()) {
    document.querySelectorAll('[data-magnetic]').forEach((node) => {
      node.addEventListener('pointermove', (e) => {
        const r = node.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
        const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        animate(node, {
          translateX: dx * 12,
          translateY: dy * 8,
          duration: 420,
          ease: 'outQuad',
        });
      });
      node.addEventListener('pointerleave', () => {
        animate(node, { translateX: 0, translateY: 0, duration: 620, ease: 'outElastic(1, .5)' });
      });
    });
  }
}

/* ==========================================================================
   3 · MARQUEE + STATUS + SPARSE CHROME
   ========================================================================== */

function initChrome() {
  const year = document.querySelector('[data-year]');
  if (year) year.textContent = String(new Date().getFullYear());

  const topbar = document.querySelector('.topbar');
  const onScrollTop = () => topbar?.classList.toggle('is-stuck', window.scrollY > 40);
  window.addEventListener('scroll', onScrollTop, { passive: true });
  onScrollTop();

  // Section highlighting in the nav.
  const links = [...document.querySelectorAll('.nav a')];
  const targets = links
    .map((a) => ({ a, section: document.querySelector(a.getAttribute('href')) }))
    .filter((x) => x.section);
  const spy = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        links.forEach((l) => l.classList.remove('is-active'));
        const hit = targets.find((t) => t.section === entry.target);
        hit?.a.classList.add('is-active');
      }
    },
    { rootMargin: '-45% 0px -45% 0px' },
  );
  targets.forEach((t) => spy.observe(t.section));

  // Spec dock
  const dock = document.getElementById('spec-dock');
  const toggle = document.querySelector('.dock-toggle');
  const close = document.querySelector('.dock__close');
  const setDock = (open) => {
    dock?.classList.toggle('is-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
  };
  toggle?.addEventListener('click', () => setDock(!dock?.classList.contains('is-open')));
  close?.addEventListener('click', () => setDock(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDock(false);
  });

  // Scramble the assembly serial on load — the machine "booting up".
  const serial = document.querySelector('[data-train="serial"]');
  if (serial && !prefersReducedMotion()) {
    animate(serial, {
      text: scrambleText({ chars: 'A-Z0-9', duration: 900, revealDelay: 120 }),
      duration: 1300,
    });
  }
}

/* ==========================================================================
   4 · PROJECT CARDS — explode on scroll, spark on first detonation
   ========================================================================== */

function projectCard(project) {
  const card = document.createElement('article');
  card.className = 'project';
  if (Number(project.index) % 2 === 0) card.classList.add('project--reverse');
  card.dataset.project = project.id;

  card.innerHTML = `
    <div class="project__stage"></div>
    <div class="project__meta">
      <p class="project__index">${project.index} <span>/ ${project.year}</span></p>
      <p class="project__cat">${project.category}</p>
      <h3 class="project__title">${project.title}</h3>
      <p class="project__desc">${project.summary}</p>
      <ul class="project__specs">
        ${project.specs
          .map((s) => `<li><span>${s.label}</span><strong>${s.value}</strong></li>`)
          .join('')}
      </ul>
      <ul class="project__tags">
        ${project.tags.map((t) => `<li>${t}</li>`).join('')}
      </ul>
      <div class="project__foot">
        <a class="project__link" href="${project.link}">
          <span>Open case study</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </a>
        <span class="project__hint">SCROLL TO EXPLODE</span>
      </div>
    </div>
  `;

  const stage = card.querySelector('.project__stage');
  const figure = buildExploded(project);
  stage.appendChild(figure.svg);

  // Cursor-follow glow.
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    card.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  });

  return { card, figure, project };
}

function initProjects() {
  const host = document.getElementById('projects');
  if (!host) return [];
  const registered = [];
  const cards = projects.map(projectCard);
  cards.forEach(({ card }) => host.appendChild(card));

  for (const { card, figure } of cards) {
    const { parts, calloutLayer, dimLayer } = figure;
    const maxDistance = Math.max(
      ...parts.map((p) => Math.hypot(p.explode.x ?? 0, p.explode.y ?? 0)),
      1,
    );

    // One timeline per card, scrubbed by scroll. Assembled at the top of the
    // viewport, fully exploded when the card is centred.
    const tl = createTimeline({ autoplay: false, defaults: { ease: 'linear' } });

    const partStates = parts.map((p) => createPartState(p.move));

    parts.forEach((p, i) => {
      const e = p.explode;
      const st = partStates[i];
      const distance = Math.hypot(e.x ?? 0, e.y ?? 0) / maxDistance;
      const duration = 480 + distance * 420;
      tl.add(st, { dx: e.x ?? 0, dy: e.y ?? 0, duration, onUpdate: () => applyPart(st) }, 60 + i * 55)
        .add(st, { rot: e.r ?? 0, duration, onUpdate: () => applyPart(st) }, 60 + i * 55)
        .add(
          st,
          { scale: e.s ?? 1, duration, onUpdate: () => applyPart(st) },
          60 + i * 55,
        );
    });

    const labelFade = { callouts: 0, dims: 0 };
    tl.add(labelFade, { callouts: 1, duration: 320, ease: 'outQuad', onUpdate: () => calloutLayer.setAttribute('opacity', labelFade.callouts.toFixed(3)) }, 420)
      .add(labelFade, { dims: 1, duration: 360, ease: 'outQuad', onUpdate: () => dimLayer.setAttribute('opacity', labelFade.dims.toFixed(3)) }, 520);

    onScroll({
      target: card,
      enter: 'bottom top',
      leave: 'top bottom',
      sync: 0.55,
      repeat: true,
      debug: false,
    }).link(tl);

    // Detonation: one spark burst per card, the first time it fully opens.
    let fired = false;
    const check = () => {
      const r = card.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (!fired && mid < window.innerHeight * 0.62 && mid > 0) {
        fired = true;
        burst(centreOf(card.querySelector('.project__stage')), {
          count: 14,
          spread: 110,
          intensity: 0.8,
        });
        // A short mechanical "clunk" in the type: the index digit flickers.
        const idx = card.querySelector('.project__index');
        animate(idx, {
          opacity: [1, 0.35, 1],
          translateX: [0, -3, 0],
          duration: 420,
          ease: 'outQuad',
        });
      }
      if (r.top > window.innerHeight) fired = false;
    };
    window.addEventListener('scroll', check, { passive: true });
    check();
    registered.push({ card, tl });
  }

  return registered;
}

/* ==========================================================================
   5 · PISTON SECTION — a slider-crank, driven by scroll
   ========================================================================== */

function initPiston() {
  const root = document.querySelector('[data-piston]');
  if (!root) return;

  const crown = root.querySelector('[data-piston-crown]');
  const rod = root.querySelector('[data-piston-rod]');
  const crank = root.querySelector('[data-piston-crank]');
  const readout = document.querySelector('[data-piston-readout]');

  const crankR = 44; // crank radius (px)
  const rodL = 150; // con-rod length (px)
  const pin = { x: 130, y: 330 }; // crank centre

  const state = { angle: 0 };
  const render = () => {
    const a = (state.angle * Math.PI) / 180;
    // Crank pin position, then the wrist pin solved from the con-rod length.
    const pinX = pin.x + Math.cos(a) * crankR;
    const pinY = pin.y - Math.sin(a) * crankR;
    const wristY = pinY - Math.sqrt(Math.max(1, rodL * rodL - (pinX - pin.x) ** 2));

    crown.setAttribute('transform', `translate(0 ${(wristY - 103).toFixed(2)})`);
    crank.setAttribute('transform', `rotate(${(state.angle - 90).toFixed(2)} ${pin.x} ${pin.y})`);

    const topX = pin.x;
    const topY = wristY;
    const len = Math.hypot(pinX - topX, pinY - topY);
    const ang = (Math.atan2(pinY - topY, pinX - topX) * 180) / Math.PI;
    rod.setAttribute('transform', `translate(${topX} ${topY}) rotate(${(ang - 90).toFixed(2)})`);
    rod.querySelector('path')?.setAttribute('d', `M 0 0 L -11 ${len.toFixed(2)} L 11 ${len.toFixed(2)} Z`);

    // Stroke: 0 at top dead centre, 2 * crank radius at bottom dead centre.
    const travel = ((pin.y - Math.sin(a) * 0 + (crankR - Math.sin(a) * crankR)) - (pin.y - crankR + crankR)) + (crankR - Math.sin(a) * crankR) - crankR;
    void travel;
    const bdc = (pin.y + crankR) - (pin.y - crankR);
    const strokeMm = 84; // scale: full stroke shown as 84 mm
    const position = (bdc / 2 - Math.sin(a) * crankR) / bdc;
    if (readout) readout.textContent = (position * strokeMm).toFixed(1);
    void wristY;
  };

  // The slider-crank runs continuously; scroll speed sets the override, so the
  // mechanism reacts to reading pace without stacking animations.
  const spin = animate(state, {
    angle: 360,
    duration: 5200,
    loop: true,
    ease: 'linear',
    onUpdate: render,
  });
  render(); // paint the first frame before the engine's first tick

  onScroll({
    target: root,
    enter: 'bottom top',
    leave: 'top bottom',
    sync: 0.4,
    repeat: true,
    onUpdate: (self) => {
      spin.speed = 0.8 + self.progress * 1.8;
    },
  }).link(spin);

  return { spin, state, render };
}

/* ==========================================================================
   6 · SECTION REVEALS
   ========================================================================== */

function initReveals() {
  const items = [
    ...document.querySelectorAll(
      '.section-head > *, .capability__item, .about__text, .about .section-title, .kv li, .contact > *, .portrait-frame, .drivetrain__machine, .section-title',
    ),
  ];
  items.forEach((node) => node.setAttribute('data-reveal', ''));

  if (prefersReducedMotion()) {
    items.forEach((n) => n.classList.add('is-in'));
    document.querySelectorAll('.js [data-reveal]').forEach((n) => (n.style.opacity = '1'));
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      const batch = entries.filter((e) => e.isIntersecting);
      if (!batch.length) return;
      animate(
        batch.map((e) => e.target),
        {
          opacity: [0, 1],
          translateY: [26, 0],
          duration: 900,
          delay: stagger(70),
          ease: 'outExpo',
        },
      );
      batch.forEach((e) => {
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    },
    { threshold: 0.15, rootMargin: '0px 0px -8% 0px' },
  );
  items.forEach((node) => io.observe(node));
}

/* ==========================================================================
   7 · BRAND MARK + CAPABILITY GEARS (pure SVG paths from the gear maths)
   ========================================================================== */

function initMiniGears() {
  const path = miniGearPath(11, 3.4).body;
  document.querySelectorAll('[data-gear-body]').forEach((node) => {
    node.setAttribute('d', path);
  });
  const envelope = document.querySelector('[data-spec="envelope"]');
  if (envelope) {
    const train = buildTrain();
    const w = Math.round(train.bounds.x1 - train.bounds.x0);
    const h = Math.round(train.bounds.y1 - train.bounds.y0);
    envelope.textContent = `${w} × ${h} mm`;
    const module = document.querySelector('[data-spec="module"]');
    if (module) module.textContent = `${train.module} mm`;
  }
}

/* ==========================================================================
   BOOT
   ========================================================================== */

export function init() {
  initMiniGears();
  const train = initTrain();
  initHeroIntro();
  initChrome();
  const cards = initProjects();
  const piston = initPiston();
  initReveals();

  // Small diagnostics hook, handy in the console and for the smoke test.
  window.portfolio = { train, cards, piston, reducedMotion: prefersReducedMotion() };
  return window.portfolio;
}
