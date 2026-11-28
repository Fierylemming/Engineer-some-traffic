// Headless preview of the real Three.js scene.
//
// There is no browser/WebGL in CI, so this harness swaps the WebGLRenderer for a
// stub and rasterises the resulting scene graph with a painter's algorithm using
// @napi-rs/canvas. It is a QA tool: it catches broken camera maths, roads or
// buildings in the wrong place, and scene-scale mistakes.
//
// usage: node test/render-preview.mjs [outDir]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createCanvas } from '@napi-rs/canvas';
import { Sim, idx } from '../public/shared/sim.js';
import { GRID, HALF, ROAD_TYPES } from '../public/shared/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || path.join(__dirname, '..', 'preview');
fs.mkdirSync(outDir, { recursive: true });

// ───────────────────────────────────────────── fake DOM (canvas 2d only)

function fakeContext() {
  const noop = () => {};
  return {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '10px sans-serif',
    fillRect: noop, strokeRect: noop, clearRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, quadrant: noop, quadraticCurveTo: noop, arc: noop,
    fill: noop, stroke: noop, fillText: noop, save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop, drawImage: noop, putImageData: noop,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createImageData: () => ({ data: new Uint8ClampedArray(4) }),
    measureText: (t) => ({ width: String(t).length * 7 }),
    createLinearGradient: () => ({ addColorStop: noop }),
  };
}

function fakeCanvas(w = 1200, h = 800) {
  const el = {
    width: w, height: h, clientWidth: w, clientHeight: h, style: {},
    getContext: () => fakeContext(),
    addEventListener() {}, removeEventListener() {}, focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: el.clientWidth, height: el.clientHeight }; },
  };
  return el;
}

globalThis.window = {
  devicePixelRatio: 1,
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.document = {
  createElement: () => fakeCanvas(64, 64),
  createElementNS: () => fakeCanvas(64, 64),
  body: { appendChild() {} },
};
globalThis.performance = globalThis.performance || { now: () => Date.now() };

// ───────────────────────────────────────── patch the renderer for headless use

const sourcePath = path.join(__dirname, '..', 'public', 'js', 'renderer.js');
let source = fs.readFileSync(sourcePath, 'utf8');
// the harness copy lives in test/, so point the shared imports at the real path
source = source.replace("'../shared/config.js'", "'../public/shared/config.js'");
source = source.replace(
  /this\.gl = new THREE\.WebGLRenderer\([^)]*\);/,
  `this.gl = {
    domElement: canvas,
    setPixelRatio() {},
    getPixelRatio() { return 1; },
    setSize(w, h) { canvas.width = w; canvas.height = h; },
    render() {},
    shadowMap: {},
    outputColorSpace: null,
    toneMapping: null,
    toneMappingExposure: 1,
  };`
);
const patchedPath = path.join(__dirname, '_renderer_headless.mjs');
fs.writeFileSync(patchedPath, source);
const { Renderer } = await import(`./_renderer_headless.mjs?t=${Date.now()}`);

// ───────────────────────────────────────── tiny software rasteriser

const LIGHT = new THREE.Vector3(0.45, 0.82, 0.35).normalize();

function shade(color, normal, basic) {
  const c = color.clone();
  if (basic) return c;
  const n = normal.clone().normalize();
  const d = Math.max(0, n.dot(LIGHT));
  const k = 0.42 + d * 0.78;
  c.multiplyScalar(Math.min(1.35, k));
  return c;
}

function collectTriangles(scene, camera) {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const view = new THREE.Matrix4().copy(camera.matrixWorld).invert();
  const viewProj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, view);
  const tris = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const vp = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];

  const pushGeometry = (geo, world, material, instanceColor) => {
    const pos = geo.attributes.position;
    if (!pos) return;
    const index = geo.index;
    const count = index ? index.count : pos.count;
    const basic = !!material.isMeshBasicMaterial;
    const baseColor = material.color ? material.color.clone() : new THREE.Color('#888');
    if (instanceColor) baseColor.copy(instanceColor);
    for (let i = 0; i < count; i += 3) {
      const i0 = index ? index.getX(i) : i;
      const i1 = index ? index.getX(i + 1) : i + 1;
      const i2 = index ? index.getX(i + 2) : i + 2;
      v[0].fromBufferAttribute(pos, i0).applyMatrix4(world);
      v[1].fromBufferAttribute(pos, i1).applyMatrix4(world);
      v[2].fromBufferAttribute(pos, i2).applyMatrix4(world);
      const normal = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0]));
      if (normal.lengthSq() < 1e-12) continue;
      normal.normalize();
      // cull triangles facing away from the camera (screen-space winding)
      const centroid = new THREE.Vector3().add(v[0]).add(v[1]).add(v[2]).multiplyScalar(1 / 3);
      const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      const camFwd = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
      const facing = normal.dot(camFwd) < 0 || normal.dot(camUp) > 0.999 ? true : normal.dot(camFwd) < 0.2;
      void facing;
      const project = (p, out) => {
        out.set(p.x, p.y, p.z, 1).applyMatrix4(viewProj);
        if (!Number.isFinite(out.x) || !Number.isFinite(out.y) || !Number.isFinite(out.z)) return null;
        return { x: out.x / out.w, y: out.y / out.w, z: out.z / out.w };
      };
      const p0 = project(v[0], vp[0]);
      const p1 = project(v[1], vp[1]);
      const p2 = project(v[2], vp[2]);
      if (!p0 || !p1 || !p2) continue;
      // view-space depth for the z buffer (orthographic: z is affine on screen)
      const z0 = v[0].clone().applyMatrix4(view).z;
      const z1 = v[1].clone().applyMatrix4(view).z;
      const z2 = v[2].clone().applyMatrix4(view).z;
      tris.push({
        p0, p1, p2, z0, z1, z2,
        depth: (z0 + z1 + z2) / 3,
        color: shade(baseColor, normal, basic),
        opacity: material.transparent ? material.opacity : 1,
      });
    }
  };

  const tmpM = new THREE.Matrix4();
  scene.traverse((obj) => {
    if (obj.isSprite || obj.isLine) return;
    if (obj.isInstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, tmpM);
        tmpM.premultiply(obj.matrixWorld);
        let color = null;
        if (obj.instanceColor) {
          color = new THREE.Color(
            obj.instanceColor.getX(i),
            obj.instanceColor.getY(i),
            obj.instanceColor.getZ(i)
          );
        }
        pushGeometry(obj.geometry, tmpM.clone(), obj.material, color);
      }
    } else if (obj.isMesh) {
      pushGeometry(obj.geometry, obj.matrixWorld.clone(), obj.material, null);
    }
  });
  tris.sort((a, b) => a.depth - b.depth);
  return tris;
}

function rasterise(renderer, file, width = 1280, height = 820) {
  const tris = collectTriangles(renderer.scene, renderer.camera);
  const img = new Uint8ClampedArray(width * height * 4);
  const depth = new Float32Array(width * height).fill(-Infinity);
  const sky = [199, 224, 238];
  for (let i = 0; i < width * height; i++) {
    img[i * 4] = sky[0]; img[i * 4 + 1] = sky[1]; img[i * 4 + 2] = sky[2]; img[i * 4 + 3] = 255;
  }
  const toScreen = (p) => ({ x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height });

  for (const t of tris) {
    const a = toScreen(t.p0), b = toScreen(t.p1), c = toScreen(t.p2);
    const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    if (minX > maxX || minY > maxY) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-9) continue;
    const inv = 1 / area;
    const col = [
      Math.min(255, Math.round(t.color.r * 255)),
      Math.min(255, Math.round(t.color.g * 255)),
      Math.min(255, Math.round(t.color.b * 255)),
    ];
    const alpha = t.opacity;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((b.x - px) * (c.y - py) - (c.x - px) * (b.y - py)) * inv;
        const w1 = ((c.x - px) * (a.y - py) - (a.x - px) * (c.y - py)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.0001 || w1 < -0.0001 || w2 < -0.0001) continue;
        const z = w0 * t.z0 + w1 * t.z1 + w2 * t.z2;
        const idx = y * width + x;
        if (z <= depth[idx] + 1e-5) continue;
        depth[idx] = z;
        if (alpha >= 0.99) {
          img[idx * 4] = col[0]; img[idx * 4 + 1] = col[1]; img[idx * 4 + 2] = col[2];
        } else {
          img[idx * 4] = img[idx * 4] * (1 - alpha) + col[0] * alpha;
          img[idx * 4 + 1] = img[idx * 4 + 1] * (1 - alpha) + col[1] * alpha;
          img[idx * 4 + 2] = img[idx * 4 + 2] * (1 - alpha) + col[2] * alpha;
        }
      }
    }
  }
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const id = ctx.createImageData(width, height);
  id.data.set(img);
  ctx.putImageData(id, 0, 0);
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
  console.log(`wrote ${file} (${tris.length} triangles)`);
}

// ───────────────────────────────────────── build a city worth looking at

function buildCity() {
  const sim = new Sim({ seed: 7, difficulty: 'relaxed', sandbox: true });
  sim.stage = 6; // unlock everything for the preview
  const lo = 15, hi = 41;
  for (let x = lo; x <= hi; x += 4) {
    for (let y = lo; y <= hi; y++) {
      sim.placeRoad(x, y, x === HALF ? 4 : x % 8 === 3 ? 3 : 2);
    }
  }
  for (let y = lo; y <= hi; y += 4) {
    for (let x = lo; x <= hi; x++) {
      if (sim.roads[idx(x, y)]) continue;
      sim.placeRoad(x, y, y === HALF ? 4 : 2);
    }
  }
  for (let i = 0; i < 40; i++) sim.trySpawnBuilding();
  // let the traffic build up so there are cars to draw
  for (let i = 0; i < 30 * 90; i++) sim.step(1 / 30);
  sim.placeLight(HALF, HALF);
  return sim;
}

const sim = buildCity();
console.log(`city: ${sim.buildings.length} buildings, ${sim.cars.length} cars, stage ${sim.stage}`);

const canvasEl = fakeCanvas(1280, 820);
const renderer = new Renderer(canvasEl);
renderer.setStage(sim.stage, sim.unlockedRect());
renderer.setRoads(sim.roads);
renderer.setBuildings(sim.buildings);
renderer.viewSize = 34;
renderer.focusOn(HALF, HALF);
renderer.render([], 1 / 60, 0);
renderer.setLights(sim.lights);
renderer.setCars?.(sim.cars);
const cars = sim.cars.filter((c) => !c.dead);
renderer.render(cars, 1 / 60, 3);
rasterise(renderer, path.join(outDir, 'city-overview.png'));

// zoomed in on the junction, with cars picked out
renderer.viewSize = 13;
renderer.focusOn(HALF + 4, HALF - 2);
renderer.render(cars, 1 / 60, 3);
rasterise(renderer, path.join(outDir, 'city-closeup.png'));

// rotated view + hover/preview overlay
renderer.azimuth = Math.PI * 0.75;
renderer.azimuthTarget = renderer.azimuth;
renderer.viewSize = 22;
Renderer.prototype.setHover.call(renderer, { x: HALF + 2, y: HALF + 2 }, true, 'road');
renderer.setPreview([{ x: HALF + 2, y: HALF + 2, ok: true }, { x: HALF + 3, y: HALF + 2, ok: false }]);
renderer.render(cars, 1 / 60, 3);
rasterise(renderer, path.join(outDir, 'city-rotated.png'));

// fresh start: stage 1, small city, default zoom
const fresh = new Sim({ seed: 99, difficulty: 'normal', sandbox: false });
for (let i = 0; i < 30 * 40; i++) fresh.step(1 / 30);
const freshCars = fresh.cars.filter((c) => !c.dead);
renderer.setStage(fresh.stage, fresh.unlockedRect());
renderer.setRoads(fresh.roads);
renderer.setBuildings(fresh.buildings);
renderer.setLights(fresh.lights);
renderer.azimuth = Math.PI * 0.25;
renderer.azimuthTarget = renderer.azimuth;
renderer.viewSize = 22;
renderer.focusOn(HALF, HALF);
renderer.setHover({ x: HALF + 1, y: HALF - 3 }, true, 'road');
renderer.setPreview([{ x: HALF + 1, y: HALF - 3, ok: true }, { x: HALF + 1, y: HALF - 2, ok: true }, { x: HALF + 1, y: HALF - 1, ok: true }]);
renderer.render(freshCars, 1 / 60, 3);
rasterise(renderer, path.join(outDir, 'start.png'));
console.log(`fresh city: ${fresh.buildings.length} buildings, ${freshCars.length} cars`);

fs.unlinkSync(patchedPath);
console.log('done');
