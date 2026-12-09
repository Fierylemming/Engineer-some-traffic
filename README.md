# [Your Name] — Mechanical Engineering Portfolio

A dark, machined-looking portfolio site for a mechanical engineer. A live gear
train drives the hero, project assemblies explode into their component parts as
you scroll, and every animated passage of the page is a mechanism rather than a
decorative flourish.

**Stack:** Vite 8 · vanilla ES modules · [anime.js v5](https://animejs.com) · self-hosted fonts.
No framework, no build-time CSS magic — just `src/`.

---

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm run build      # → dist/ (static, deploy anywhere)
npm run preview    # serve the production build
```

## Checks

The artwork is engineering, so it is verified rather than eyeballed:

```bash
npm run check          # both suites below
npm run check:mesh     # gear trains mesh: phases + polygon interference
npm run check:smoke    # boots index.html in jsdom and asserts the live DOM
npm run art            # re-render schematics to artifacts/*.png for review
```

`check:mesh` proves two things about the hero train:

1. **Phasing** — at every instant a driver tooth reaches the mesh point, the
   driven gear presents a gap (error measured at 0.0000°).
2. **No interference** — the tooth polygons of each meshing pair never overlap
   through a full crank revolution.

`check:smoke` boots the actual page and asserts that the train is built, that
the gear ratios hold through the animation (measured 1.385 vs 18/13), that each
project schematic has its parts, callouts and dimensions, that card timelines
are scroll-linked and scrubbable, and that the slider-crank's stroke tracks the
crank angle.

## Make it yours

| What | Where |
| --- | --- |
| Name, role, email, location | `index.html` (search for `[YOUR`) and `src/data/projects.js` |
| Projects — titles, specs, tags | `src/data/projects.js` |
| Exploded-view artwork | `src/components/exploded.js` |
| Hero gear train (sizes, counts, ratios) | `src/scenes/train.js` |
| Colours, type scale, spacing | `src/styles/main.css` (`:root`) |
| Bio copy, portrait, capability list | `index.html` |

Project cards are generated from `src/data/projects.js` — add an object and a
card appears. All three placeholder projects use real exploded-view drawings
(`gearbox`, `linkage`, `mount`); pick one per project with `exploded.kind`.

## How the motion works

- **Hero train** — one anime.js timeline animates a shared `crank` value; each
  wheel writes a `rotate` attribute from that value at its own tooth ratio, so
  the train can never drift out of phase. Shift+scroll changes the speed.
- **Exploded views** — the assembled pose is authored in the SVG; scroll adds
  offsets to a `.part-move` group per component. One timeline per card, linked
  with `onScroll({ sync })`, so the drawing dismantles exactly as fast as you
  scroll.
- **Sparks** — a burst fires the first time each assembly fully opens, and when
  you click the hero crank.
- **Reduced motion** — everything degrades to a static, fully visible page.

SVG transforms are written as `transform` attributes (not CSS `transform`)
because CSS transforms on SVG nodes rotate about the view-box origin, not the
part's own pivot — see `src/lib/svg-transform.js`.

## Layout

```
src/
  app.js                 page logic & animation timelines
  main.js                entry: fonts, CSS, boot
  styles/main.css        the whole design system
  data/projects.js       ← edit this first
  scenes/train.js        hero drive train definition (pure data)
  components/gears.js    gear SVG rendering
  components/exploded.js the three exploded-view figures
  lib/gear-math.js       tooth profiles, meshing phases, ratios
  lib/mesh-check.js      interference + phase validation
  lib/svg-transform.js   attribute-based SVG transform drivers
  lib/sparks.js          spark bursts
scripts/                 validation + offline art rendering
artifacts/               rendered PNG/SVG previews of the drawings
```

## Deploying

### GitHub Pages (free hosting, automated)

`.github/workflows/deploy.yml` builds the site and publishes it on every push to
`main`. It runs the meshing and DOM checks first, so a broken gear train cannot
reach production.

**One-time switch** — set the Pages source to GitHub Actions, once per repo:

```bash
gh api -X POST repos/Fierylemming/Engineer-some-traffic/pages -f build_type=workflow
```

Or in the browser: **Settings → Pages → Build and deployment → Source → GitHub Actions**.
After that, the site appears at:

**https://fierylemming.github.io/Engineer-some-traffic/**

Push to `main` (or run the workflow manually from the Actions tab) to deploy. The
first run after enabling Pages takes a minute; the URL goes live when the deploy
job finishes.

`vite.config.js` sets `base: './'`, so the same build works under the project
subpath and on a custom domain without changes.

### Anywhere else

`npm run build` emits a fully static `dist/` — drop it on Netlify, Vercel,
Cloudflare Pages, or any static host.

## Verified, not vibed

`npm run check` runs four gates: meshing maths, a jsdom smoke test of the real
page, a production build, and a boot of the built bundle. Current state:

```
phase crank → idler   worst gap error 0.0000°  OK
phase idler → pinion  worst gap error 0.0000°  OK
teeth crank → idler   no interference
teeth idler → pinion  no interference
20/20 DOM + animation assertions pass
built bundle boots with 3 gears, 3 project cards, 0 errors
```
