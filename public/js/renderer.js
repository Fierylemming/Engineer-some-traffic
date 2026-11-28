// Three.js view of the city: instanced roads, buildings, trees and cars,
// an angled orthographic camera and build previews.

import * as THREE from 'three';
import { GRID, HALF, ROAD_TYPES, BUILDING_TYPES, PLAYER_COLORS, CAR_COLORS } from '../shared/config.js';

const GROUND_COLOR = '#4e7339';
const CITY_GRASS = '#8cbb64';
const FOREST_COLOR = '#3d5c2c';
const SIDEWALK_COLOR = '#a9a596';
const MARKING_COLOR = '#e6e2cf';
const MEDIAN_COLOR = '#5f8a45';

const Y = new THREE.Vector3(0, 1, 0);

function colorVar(hex, amount) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, amount);
  return c;
}

function makeFacadeTexture() {
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);
  // floor bands
  for (let y = 6; y < size; y += 10) {
    g.fillStyle = 'rgba(20,24,32,0.34)';
    g.fillRect(0, y, size, 4);
  }
  // vertical mullions
  g.fillStyle = 'rgba(255,255,255,0.14)';
  for (let x = 0; x < size; x += 16) g.fillRect(x, 0, 2, size);
  // slight top-to-bottom shade
  const grad = g.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(0,0,0,0.06)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anonymous = true;
  return tex;
}

function makeLabel(text, colorHex) {
  const pad = 12;
  const font = '600 30px Inter, system-ui, sans-serif';
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  g.font = font;
  const w =Math.ceil(g.measureText(text).width) + pad * 2;
  const h = 44;
  cv.width = w; cv.height = h;
  const c2 = cv.getContext('2d');
  c2.font = font;
  c2.fillStyle = 'rgba(12,16,22,0.78)';
  const r = 12;
  c2.beginPath();
  c2.moveTo(r, 0); c2.lineTo(w - r, 0); c2.quadraticCurveTo(w, 0, w, r);
  c2.lineTo(w, h - r); c2.quadraticCurveTo(w, h, w - r, h);
  c2.lineTo(r, h); c2.quadraticCurveTo(0, h, 0, h - r);
  c2.lineTo(0, r); c2.quadraticCurveTo(0, 0, r, 0);
  c2.closePath(); c2.fill();
  c2.fillStyle = colorHex;
  c2.fillText(text, pad, 30);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, aspect: w / h };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.02;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c7e0ee');
    this.scene.fog = new THREE.Fog('#c7e0ee', 110, 200);

    this.viewSize = 30;
    this.minView = 7;
    this.maxView = 64;
    this.target = new THREE.Vector3(HALF, 0, HALF);
    this.azimuth = Math.PI * 0.25;
    this.azimuthTarget = this.azimuth;
    this.elevation = 0.96;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    this.camera.position.set(0, 50, 0);

    this._setupLights();
    this._setupGround();
    this._setupRoads();
    this._setupBuildings();
    this._setupTrees();
    this._setupCars();
    this._setupSignals();
    this._setupMarkers();
    this._setupOverlays();

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._tmpVec = new THREE.Vector3();
    this._tmpM = new THREE.Matrix4();
    this._tmpQ = new THREE.Quaternion();
    this._tmpS = new THREE.Vector3();
    this._tmpP = new THREE.Vector3();
    this.cursorMarkers = new Map();
    this.stage = 0;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight('#dff1ff', '#5b7f45', 1.55);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff3dc', 2.1);
    sun.position.set(38, 54, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = 40;
    sun.shadow.camera.left = -s;
    sun.shadow.camera.right = s;
    sun.shadow.camera.top = s;
    sun.shadow.camera.bottom = -s;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 160;
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.02;
    sun.target.position.set(HALF, 0, HALF);
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
    const fill = new THREE.DirectionalLight('#cfe3ff', 0.35);
    fill.position.set(-30, 20, -25);
    this.scene.add(fill);
  }

  _setupGround() {
    const groundGeo = new THREE.PlaneGeometry(320, 320).rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshLambertMaterial({ color: GROUND_COLOR });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(HALF, -0.02, HALF);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const cityGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.cityPlane = new THREE.Mesh(cityGeo, new THREE.MeshLambertMaterial({ color: CITY_GRASS }));
    this.cityPlane.position.set(HALF, 0.002, HALF);
    this.cityPlane.receiveShadow = true;
    this.scene.add(this.cityPlane);

    // forest ring: darker ground just outside the city limits
    this.forestRing = new THREE.Mesh(
      new THREE.RingGeometry(1, 1.12, 64).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: FOREST_COLOR, transparent: true, opacity: 0.5 })
    );
    this.forestRing.visible = false;
    this.scene.add(this.forestRing);

    this.gridHelper = null;
  }

  _setupRoads() {
    this.roadGroups = new Map();
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const asphaltCap = 9000;
    const shoulderCap = 4200;
    const dashCap = 3200;
    const centerCap = 3400;

    for (let type = 1; type <= 4; type++) {
      const cfg = ROAD_TYPES[type];
      const g = {};
      const asymMat = new THREE.MeshLambertMaterial({ color: cfg.asphalt });
      asymMat.polygonOffset = true;
      asymMat.polygonOffsetFactor = -1;

      g.asphalt = new THREE.InstancedMesh(flat, asymMat, asphaltCap);
      g.asphalt.count = 0;
      g.asphalt.receiveShadow = true;
      g.asphalt.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(g.asphalt);

      if (cfg.sidewalk) {
        g.shoulder = new THREE.InstancedMesh(
          flat,
          new THREE.MeshLambertMaterial({ color: SIDEWALK_COLOR }),
          shoulderCap
        );
        g.shoulder.count = 0;
        g.shoulder.receiveShadow = true;
        this.scene.add(g.shoulder);
      }

      if (cfg.markings) {
        g.dash = new THREE.InstancedMesh(
          flat,
          new THREE.MeshBasicMaterial({ color: MARKING_COLOR, transparent: true, opacity: 0.85 }),
          dashCap
        );
        g.dash.count = 0;
        this.scene.add(g.dash);
      }
      if (cfg.median) {
        g.median = new THREE.InstancedMesh(
          flat,
          new THREE.MeshLambertMaterial({ color: MEDIAN_COLOR }),
          centerCap
        );
        g.median.count = 0;
        this.scene.add(g.median);
      }
      g.flat = flat;
      this.roadGroups.set(type, g);
    }
  }

  _setupBuildings() {
    this.buildingCap = 220;
    const facade = makeFacadeTexture();
    this.buildingBody = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ map: facade }),
      this.buildingCap
    );
    this.buildingBody.count = 0;
    this.buildingBody.castShadow = true;
    this.buildingBody.receiveShadow = true;
    this.scene.add(this.buildingBody);

    this.buildingRoof = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: '#5c6470' }),
      this.buildingCap
    );
    this.buildingRoof.count = 0;
    this.buildingRoof.castShadow = true;
    this.scene.add(this.buildingRoof);

    this.buildingCount = 0;
    this._bcolor = new THREE.Color();

    this.driveways = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: '#918d80' }),
      1200
    );
    this.driveways.count = 0;
    this.driveways.receiveShadow = true;
    this.scene.add(this.driveways);
  }

  _setupTrees() {
    this.treeCap = 900;
    const trunkGeo = new THREE.CylinderGeometry(0.045, 0.06, 1, 5).translate(0, 0.5, 0);
    const leafGeo = new THREE.ConeGeometry(0.34, 1, 7).translate(0, 0.5, 0);
    this.trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#6b4a32' }), this.treeCap);
    this.leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color: '#3f7a39' }), this.treeCap);
    this.trunks.count = 0;
    this.leaves.count = 0;
    this.trunks.castShadow = true;
    this.leaves.castShadow = true;
    this.leaves.receiveShadow = true;
    this.leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.trunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._leafTones = [new THREE.Color('#3f7a39'), new THREE.Color('#4b8a3f'), new THREE.Color('#35702f'), new THREE.Color('#568f42')];
    this.scene.add(this.trunks, this.leaves);
    this.treeCount = 0;
  }

  _setupCars() {
    this.carCap = 620;
    const body = new THREE.BoxGeometry(1, 1, 1);
    this.carBody = new THREE.InstancedMesh(
      body,
      new THREE.MeshLambertMaterial({ color: '#ffffff' }),
      this.carCap
    );
    this.carBody.count = 0;
    this.carBody.castShadow = true;
    this.carBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.carBody);

    this.carCab = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: '#20242c' }),
      this.carCap
    );
    this.carCab.count = 0;
    this.carCab.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.carCab);
    this._carColor = new THREE.Color();
  }

  _setupSignals() {
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.signalPoles = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({ color: '#2c3138' }), 400);
    this.signalPoles.count = 0;
    this.signalPoles.castShadow = false;
    this.signalGreen = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: '#57e08a' }), 400);
    this.signalGreen.count = 0;
    this.signalRed = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: '#ff5a4d' }), 400);
    this.signalRed.count = 0;
    this.scene.add(this.signalPoles, this.signalGreen, this.signalRed);
  }

  setLights(lights) {
    if (!this.signalPoles) return;
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    let poles = 0, green = 0, red = 0;
    const put = (x, z, isGreen) => {
      p.set(x, 0.24, z);
      s.set(0.05, 0.48, 0.05);
      m.compose(p, q, s);
      if (poles < 400) this.signalPoles.setMatrixAt(poles++, m);
      p.set(x, 0.5, z);
      s.set(0.15, 0.15, 0.15);
      m.compose(p, q, s);
      if (isGreen) { if (green < 400) this.signalGreen.setMatrixAt(green++, m); }
      else if (red < 400) this.signalRed.setMatrixAt(red++, m);
    };
    for (const [cell, phase] of lights) {
      const cx = (cell % GRID) + 0.5;
      const cz = ((cell / GRID) | 0) + 0.5;
      const ox = 0.33, oz = 0.33;
      const vGreen = phase === 0;
      put(cx - ox, cz - oz, vGreen);
      put(cx + ox, cz + oz, !vGreen);
    }
    this.signalPoles.count = poles;
    this.signalGreen.count = green;
    this.signalRed.count = red;
    this.signalPoles.instanceMatrix.needsUpdate = true;
    this.signalGreen.instanceMatrix.needsUpdate = true;
    this.signalRed.instanceMatrix.needsUpdate = true;
  }

  _setupMarkers() {
    this.markerCap = 260;
    this.markers = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.16, 0),
      new THREE.MeshBasicMaterial({ color: '#ff5a4d' }),
      this.markerCap
    );
    this.markers.count = 0;
    this.scene.add(this.markers);
    this.markerPositions = [];
  }

  _setupOverlays() {
    this.previewGroup = new THREE.Group();
    this.scene.add(this.previewGroup);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.previewOkMat = new THREE.MeshBasicMaterial({
      color: '#7ef0a5', transparent: true, opacity: 0.42, depthWrite: false,
    });
    this.previewBadMat = new THREE.MeshBasicMaterial({
      color: '#ff6a5c', transparent: true, opacity: 0.42, depthWrite: false,
    });
    this.previewPool = [];
    for (let i = 0; i < 160; i++) {
      const m = new THREE.Mesh(geo, this.previewOkMat);
      m.visible = false;
      m.renderOrder = 5;
      this.previewGroup.add(m);
      this.previewPool.push(m);
    }

    this.hoverMarker = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, depthWrite: false })
    );
    this.hoverMarker.visible = false;
    this.hoverMarker.renderOrder = 4;
    this.scene.add(this.hoverMarker);

    const edge = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 0, -0.5),
      new THREE.Vector3(0.5, 0, 0.5), new THREE.Vector3(-0.5, 0, 0.5),
      new THREE.Vector3(-0.5, 0, -0.5),
    ]);
    this.hoverOutline = new THREE.Line(edge, new THREE.LineBasicMaterial({ color: '#ffffff' }));
    this.hoverMarker.add(this.hoverOutline);

    this.cursorGroup = new THREE.Group();
    this.scene.add(this.cursorGroup);
  }

  // ------------------------------------------------------------------ static

  setStage(stage, unlockedRect) {
    this.stage = stage;
    this._lastRect = unlockedRect;
    const w = unlockedRect.x1 - unlockedRect.x0;
    this.cityPlane.scale.set(w, 1, w);
    this.cityPlane.position.set((unlockedRect.x0 + unlockedRect.x1) / 2, 0.002, (unlockedRect.y0 + unlockedRect.y1) / 2);
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      this.gridHelper.material.dispose();
    }
    const grid = new THREE.GridHelper(w, w, '#a8c98a', '#a8c98a');
    grid.material.transparent = true;
    grid.material.opacity = 0.16;
    grid.material.depthWrite = false;
    grid.position.set((unlockedRect.x0 + unlockedRect.x1) / 2, 0.0035, (unlockedRect.y0 + unlockedRect.y1) / 2);
    this.scene.add(grid);
    this.gridHelper = grid;

    if (this.border) {
      this.scene.remove(this.border);
      this.border.geometry.dispose();
      this.border.material.dispose();
    }
    const y = 0.04;
    const pts = [
      new THREE.Vector3(unlockedRect.x0, y, unlockedRect.y0),
      new THREE.Vector3(unlockedRect.x1, y, unlockedRect.y0),
      new THREE.Vector3(unlockedRect.x1, y, unlockedRect.y1),
      new THREE.Vector3(unlockedRect.x0, y, unlockedRect.y1),
    ];
    this.border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: '#eaf6d8', transparent: true, opacity: 0.55 })
    );
    this.scene.add(this.border);
    this._scatterTrees();
  }

  _scatterTrees() {
    const rect = this._lastRect || { x0: HALF - 8, y0: HALF - 8, x1: HALF + 8, y1: HALF + 8 };
    const rand = mulberry(Math.floor(Math.random() * 1e9));
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    let i = 0;
    let guard = 0;
    const counts = { inside: 0 };
    while (i < this.treeCap && guard++ < this.treeCap * 30) {
      const x = rand() * (GRID + 26) - 13;
      const z = rand() * (GRID + 26) - 13;
      const inside = x > rect.x0 - 0.4 && x < rect.x1 + 0.4 && z > rect.y0 - 0.4 && z < rect.y1 + 0.4;
      // forest outside the city is denser
      const edgeDist = Math.min(
        Math.abs(x - rect.x0), Math.abs(x - rect.x1),
        Math.abs(z - rect.y0), Math.abs(z - rect.y1)
      );
      const keep = inside ? false : (edgeDist < 3 ? rand() < 0.55 : rand() < 0.16);
      if (!keep) continue;
      const h = 1.1 + rand() * 1.5;
      const spread = 0.85 + rand() * 0.5;
      p.set(x, 0, z);
      s.set(1, h * 0.55, 1);
      m.compose(p, q, s);
      this.trunks.setMatrixAt(i, m);
      s.set(spread, h, spread);
      p.set(x, h * 0.4, z);
      m.compose(p, q, s);
      this.leaves.setMatrixAt(i, m);
      this.leaves.setColorAt(i, this._leafTones[i % this._leafTones.length]);
      i++;
      counts.inside++;
    }
    this.treeCount = i;
    this.trunks.count = i;
    this.leaves.count = i;
    this.trunks.instanceMatrix.needsUpdate = true;
    this.leaves.instanceMatrix.needsUpdate = true;
    if (this.leaves.instanceColor) this.leaves.instanceColor.needsUpdate = true;
  }

  setRoads(roads) {
    this.roads = roads;
    this._rebuildRoads();
  }

  applyRoadCells(cells) {
    if (!this.roads) return;
    for (const [x, y, t] of cells) this.roads[y * GRID + x] = t;
    this._rebuildRoads();
  }

  _rebuildRoads() {
    const roads = this.roads;
    if (!roads) return;
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    const counts = new Map();
    for (let type = 1; type <= 4; type++) counts.set(type, { asphalt: 0, shoulder: 0, dash: 0, median: 0 });
    const isRoad = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && roads[y * GRID + x] > 0;

    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const type = roads[y * GRID + x];
        if (!type) continue;
        const cfg = ROAD_TYPES[type];
        const g = this.roadGroups.get(type);
        const c = counts.get(type);
        const cx = x + 0.5, cz = y + 0.5;
        const hw = cfg.halfWidth;
        const n = isRoad(x, y - 1), e = isRoad(x + 1, y), so = isRoad(x, y + 1), w = isRoad(x - 1, y);

        if (g.shoulder && c.shoulder < 4200) {
          p.set(cx, 0.008, cz);
          s.set(1, 1, 1);
          m.compose(p, q, s);
          g.shoulder.setMatrixAt(c.shoulder++, m);
        }
        // centre patch hides the notch at corners
        if (c.asphalt < 9000) {
          p.set(cx, 0.022, cz);
          s.set(hw * 2, 1, hw * 2);
          m.compose(p, q, s);
          g.asphalt.setMatrixAt(c.asphalt++, m);
        }
        const arm = (ox, oz, sx, sz) => {
          if (c.asphalt >= 9000) return;
          p.set(cx + ox, 0.02, cz + oz);
          s.set(sx, 1, sz);
          m.compose(p, q, s);
          g.asphalt.setMatrixAt(c.asphalt++, m);
        };
        if (n) arm(0, -0.25, hw * 2, 0.5);
        if (e) arm(0.25, 0, 0.5, hw * 2);
        if (so) arm(0, 0.25, hw * 2, 0.5);
        if (w) arm(-0.25, 0, 0.5, hw * 2);

        const straightV = n && so && !e && !w;
        const straightH = e && w && !n && !so;
        const straight = straightV || straightH;
        if (g.dash && straight && c.dash < 3200) {
          p.set(cx, 0.032, cz);
          if (straightV) s.set(0.05, 1, 0.28); else s.set(0.28, 1, 0.05);
          m.compose(p, q, s);
          g.dash.setMatrixAt(c.dash++, m);
        }
        if (g.median && straight && c.median < 3400) {
          p.set(cx, 0.028, cz);
          if (straightV) s.set(0.14, 1, 1); else s.set(1, 1, 0.14);
          m.compose(p, q, s);
          g.median.setMatrixAt(c.median++, m);
        }
      }
    }

    for (let type = 1; type <= 4; type++) {
      const g = this.roadGroups.get(type);
      const c = counts.get(type);
      g.asphalt.count = c.asphalt;
      g.asphalt.instanceMatrix.needsUpdate = true;
      if (g.shoulder) {
        g.shoulder.count = c.shoulder;
        g.shoulder.instanceMatrix.needsUpdate = true;
      }
      if (g.dash) {
        g.dash.count = c.dash;
        g.dash.instanceMatrix.needsUpdate = true;
      }
      if (g.median) {
        g.median.count = c.median;
        g.median.instanceMatrix.needsUpdate = true;
      }
    }
    if (this.buildingList) this._rebuildDriveways();
  }

  setBuildings(buildings) {
    this.buildingList = buildings || [];
    this._rebuildDriveways();
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    let i = 0;
    this.markerPositions.length = 0;
    const list = buildings || [];
    for (const b of list) {
      if (i >= this.buildingCap) break;
      const cfg = BUILDING_TYPES[b.kind] || { minH: 1 };
      const h = b.height || 1;
      const w = b.w * 0.84;
      const d = b.h * 0.84;
      p.set(b.x + b.w / 2, h / 2, b.y + b.h / 2);
      s.set(w, h, d);
      m.compose(p, q, s);
      this.buildingBody.setMatrixAt(i, m);
      this._bcolor.set('#ffffff').multiply(new THREE.Color(paletteColor(b.color)));
      this.buildingBody.setColorAt(i, this._bcolor);

      p.set(b.x + b.w / 2, h + 0.04, b.y + b.h / 2);
      s.set(w * 1.06, 0.1, d * 1.06);
      m.compose(p, q, s);
      this.buildingRoof.setMatrixAt(i, m);
      this.buildingRoof.setColorAt(i, this._bcolor.clone().multiplyScalar(0.55));

      if (!b.connected) {
        this.markerPositions.push([b.x + b.w / 2, h + 0.75, b.y + b.h / 2]);
      }
      i++;
    }
    this.buildingBody.count = i;
    this.buildingRoof.count = i;
    this.buildingBody.instanceMatrix.needsUpdate = true;
    this.buildingRoof.instanceMatrix.needsUpdate = true;
    if (this.buildingBody.instanceColor) this.buildingBody.instanceColor.needsUpdate = true;
    if (this.buildingRoof.instanceColor) this.buildingRoof.instanceColor.needsUpdate = true;
    this.buildingCount = i;
    this.markers.count = Math.min(this.markerPositions.length, this.markerCap);
    this.markers.instanceMatrix.needsUpdate = true;
  }

  // little paved driveways from every connected building door to the road
  _rebuildDriveways() {
    if (!this.driveways || !this.roads || !this.buildingList) return;
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    const roads = this.roads;
    const isRoad = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && roads[y * GRID + x] > 0;
    let n = 0;
    for (const b of this.buildingList) {
      const startX = b.x - 1;
      const endX = b.x + b.w;
      const startY = b.y - 1;
      const endY = b.y + b.h;
      for (let y = startY; y <= endY; y++) {
        for (let x = startX; x <= endX; x++) {
          if (!isRoad(x, y)) continue;
          const insideX = x >= b.x && x < b.x + b.w;
          const insideY = y >= b.y && y < b.y + b.h;
          let ox = 0, oz = 0, sx = 0, sz = 0, dx = 0, dz = 0;
          if (x === startX && insideY) { dx = -0.25; dz = 0; sx = 0.5; sz = 0.2; ox = b.x; oz = y + 0.5; }
          else if (x === endX && insideY) { dx = 0.25; dz = 0; sx = 0.5; sz = 0.2; ox = b.x + b.w; oz = y + 0.5; }
          else if (y === startY && insideX) { dx = 0; dz = -0.25; sx = 0.2; sz = 0.5; ox = x + 0.5; oz = b.y; }
          else if (y === endY && insideX) { dx = 0; dz = 0.25; sx = 0.2; sz = 0.5; ox = x + 0.5; oz = b.y + b.h; }
          else continue;
          if (n >= 1200) break;
          p.set(ox + dx, 0.026, oz + dz);
          s.set(sx, 1, sz);
          m.compose(p, q, s);
          this.driveways.setMatrixAt(n++, m);
        }
      }
    }
    this.driveways.count = n;
    this.driveways.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------------ frame

  render(cars, dt, timeSec) {
    this._updateCamera(dt);
    this._updateCars(cars);
    this._updateMarkers(timeSec);
    this._updateCursors();
    this.gl.render(this.scene, this.camera);
  }

  _updateCamera(dt) {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    if (this.gl.domElement.width !== Math.floor(w * this.gl.getPixelRatio()) ||
        this.gl.domElement.height !== Math.floor(h * this.gl.getPixelRatio())) {
      this.resize();
    }
    this.azimuth += (this.azimuthTarget - this.azimuth) * Math.min(1, dt * 12);
    const aspect = w / h;
    const halfH = this.viewSize / 2;
    const halfW = halfH * aspect;
    const cam = this.camera;
    if (Math.abs(cam.right - halfW) > 1e-6 || Math.abs(cam.top - halfH) > 1e-6) {
      cam.left = -halfW; cam.right = halfW; cam.top = halfH; cam.bottom = -halfH;
      cam.updateProjectionMatrix();
    }
    const dist = 90;
    const ce = Math.cos(this.elevation), se = Math.sin(this.elevation);
    cam.position.set(
      this.target.x + Math.sin(this.azimuth) * dist * ce,
      dist * se,
      this.target.z + Math.cos(this.azimuth) * dist * ce
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
    this.sun.target.position.set(this.target.x, 0, this.target.z);
    this.sun.position.set(this.target.x + 38, 54, this.target.z + 18);
    this.sun.target.updateMatrixWorld();
  }

  _updateCars(cars) {
    const m = this._tmpM;
    const q = this._tmpQ;
    const s = this._tmpS;
    const p = this._tmpP;
    let i = 0;
    const n = Math.min(cars.length, this.carCap);
    for (let k = 0; k < n; k++) {
      const c = cars[k];
      if (!c || c.hidden) continue;
      const rawKind = c.kind;
      const kind = typeof rawKind === 'string'
        ? (rawKind === 'truck' ? 2 : rawKind === 'van' ? 1 : 0)
        : (rawKind || 0);
      const w = kind === 2 ? 0.4 : kind === 1 ? 0.36 : 0.33;
      const hgt = kind === 2 ? 0.42 : kind === 1 ? 0.34 : 0.27;
      const len = kind === 2 ? 0.92 : kind === 1 ? 0.72 : 0.62;
      q.setFromAxisAngle(Y, c.yaw);
      p.set(c.x, 0.06 + hgt / 2, c.z);
      s.set(w, hgt, len);
      m.compose(p, q, s);
      this.carBody.setMatrixAt(i, m);
      this._carColor.set(CAR_COLORS[c.color % CAR_COLORS.length]);
      this.carBody.setColorAt(i, this._carColor);

      p.set(c.x - Math.sin(c.yaw) * 0.04, 0.06 + hgt + 0.06, c.z - Math.cos(c.yaw) * 0.04);
      s.set(w * 0.72, hgt * 0.5, len * 0.42);
      m.compose(p, q, s);
      this.carCab.setMatrixAt(i, m);
      i++;
    }
    this.carBody.count = i;
    this.carCab.count = i;
    this.carBody.instanceMatrix.needsUpdate = true;
    this.carCab.instanceMatrix.needsUpdate = true;
    if (this.carBody.instanceColor) this.carBody.instanceColor.needsUpdate = true;
  }

  _updateMarkers(timeSec) {
    const m = this._tmpM;
    const q = this._tmpQ.identity();
    const s = this._tmpS;
    const p = this._tmpP;
    const n = Math.min(this.markerPositions.length, this.markerCap);
    const bob = Math.sin(timeSec * 3.4) * 0.09;
    for (let i = 0; i < n; i++) {
      const mp = this.markerPositions[i];
      p.set(mp[0], mp[1] + bob, mp[2]);
      const sc = 1 + Math.sin(timeSec * 3.4 + 0.6) * 0.08;
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      this.markers.setMatrixAt(i, m);
    }
    this.markers.count = n;
    this.markers.instanceMatrix.needsUpdate = true;
  }

  _updateCursors() {
    for (const [, marker] of this.cursorMarkers) {
      marker.ring.rotation.z = 0;
      marker.pulse = (marker.pulse + 0.02) % 1;
      const k = 1 + Math.sin(performance.now() / 320) * 0.06;
      marker.ring.scale.set(k, k, 1);
    }
  }

  setPlayerCursors(cursors) {
    const seen = new Set();
    for (const c of cursors) {
      seen.add(c.id);
      let marker = this.cursorMarkers.get(c.id);
      const color = PLAYER_COLORS[c.colorIndex % PLAYER_COLORS.length];
      if (!marker) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.3, 0.46, 24),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.05;
        const group = new THREE.Group();
        group.add(ring);
        const label = makeLabel(c.name, color);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: label.tex, transparent: true, depthTest: false, depthWrite: false,
        }));
        sprite.scale.set(0.45 * label.aspect, 0.45, 1);
        sprite.position.y = 1.5;
        sprite.renderOrder = 20;
        group.add(sprite);
        group.userData.ring = ring;
        this.cursorGroup.add(group);
        marker = { group, ring, sprite, pulse: 0, lastSeen: 0 };
        this.cursorMarkers.set(c.id, marker);
      }
      marker.group.visible = true;
      marker.group.position.set(c.x, 0, c.z);
      marker.lastSeen = performance.now();
    }
    for (const [id, marker] of this.cursorMarkers) {
      if (!seen.has(id)) {
        marker.group.visible = false;
      }
    }
  }

  setHover(cell, valid = true, tool = 'road') {
    if (!cell) {
      this.hoverMarker.visible = false;
      return;
    }
    this.hoverMarker.visible = true;
    this.hoverMarker.position.set(cell.x + 0.5, 0.05, cell.y + 0.5);
    const col = tool === 'bulldoze' ? '#ff8a6a' : valid ? '#eafbe8' : '#ff6a5c';
    this.hoverMarker.material.color.set(col);
    this.hoverMarker.material.opacity = valid ? 0.3 : 0.36;
    this.hoverOutline.material.color.set(valid ? '#ffffff' : '#ffb0a6');
  }

  setPreview(cells) {
    const n = Math.min(cells.length, this.previewPool.length);
    for (let i = 0; i < n; i++) {
      const c = cells[i];
      const mesh = this.previewPool[i];
      mesh.visible = true;
      mesh.position.set(c.x + 0.5, 0.045, c.y + 0.5);
      mesh.material = c.ok ? this.previewOkMat : this.previewBadMat;
    }
    for (let i = n; i < this.previewPool.length; i++) this.previewPool[i].visible = false;
  }

  screenToCell(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this._tmpVec);
    if (!hit) return null;
    const x = Math.floor(hit.x);
    const y = Math.floor(hit.z);
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return null;
    return { x, y, wx: hit.x, wz: hit.z };
  }

  panByPixels(dx, dy) {
    const h = this.canvas.clientHeight || 1;
    const wpp = this.viewSize / h;
    // use the camera's real basis so panning always matches the screen
    const e = this.camera.matrixWorld.elements;
    let rx = e[0], rz = e[2];
    let ux = e[4], uz = e[6];
    const rl = Math.hypot(rx, rz) || 1;
    const ul = Math.hypot(ux, uz) || 1;
    rx /= rl; rz /= rl;
    ux /= ul; uz /= ul;
    this.target.x += (-dx * rx + dy * ux) * wpp;
    this.target.z += (-dx * rz + dy * uz) * wpp;
    this._clampTarget();
  }

  _clampTarget() {
    const pad = 6;
    this.target.x = Math.max(-pad, Math.min(GRID + pad, this.target.x));
    this.target.z = Math.max(-pad, Math.min(GRID + pad, this.target.z));
  }

  zoomBy(deltaY) {
    const factor = Math.exp(deltaY * 0.0012);
    this.viewSize = Math.max(this.minView, Math.min(this.maxView, this.viewSize * factor));
  }

  rotateStep(dir) {
    this.azimuthTarget += dir * Math.PI / 4;
  }

  focusOn(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    this.target.x = x;
    this.target.z = z;
    this._clampTarget();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.gl.setSize(w, h, false);
  }
}

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE = [
  '#d8d3c7', '#cfd6dc', '#e0c9a6', '#c7cbd1', '#d9b8a5',
  '#bfc9b2', '#d6c4d8', '#c9c1b1', '#b9c6cf', '#dcc9b0',
];

export function paletteColor(i) {
  return PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length];
}
