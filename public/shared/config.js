// Shared game configuration — imported by both the browser and the Node server.

export const GRID = 56;                 // map is GRID x GRID buildable cells
export const HALF = GRID / 2;
export const START_MONEY = 280;
export const MAX_CARS = 460;            // simulation budget (and render budget)
export const MAX_BUILDINGS = 150;       // the city stops growing here

export const ROAD_TYPES = [
  null,
  {
    id: 1, key: 'path', name: 'Dirt Path', cost: 9, speed: 3.2,
    halfWidth: 0.30, lane: 0.11, unlockStage: 1,
    asphalt: '#94876b', edge: '#7d7057', markings: false, median: false, sidewalk: false,
  },
  {
    id: 2, key: 'street', name: 'Street', cost: 22, speed: 5.6,
    halfWidth: 0.40, lane: 0.18, unlockStage: 1,
    asphalt: '#4a4a52', edge: '#6d6d76', markings: true, median: false, sidewalk: true,
  },
  {
    id: 3, key: 'avenue', name: 'Avenue', cost: 52, speed: 7.4,
    halfWidth: 0.46, lane: 0.21, unlockStage: 3,
    asphalt: '#3d3d46', edge: '#61616b', markings: true, median: false, sidewalk: true,
  },
  {
    id: 4, key: 'boulevard', name: 'Boulevard', cost: 115, speed: 9.2,
    halfWidth: 0.50, lane: 0.24, unlockStage: 5,
    asphalt: '#33333c', edge: '#57575f', markings: true, median: true, sidewalk: true,
  },
];

export function roadType(id) {
  return ROAD_TYPES[id] || null;
}

export function maxSpeedFor(id) {
  return id ? ROAD_TYPES[id].speed : 0;
}

// Building kinds. w/h are footprints in cells, interval is seconds between trips.
export const BUILDING_TYPES = {
  house:     { key: 'house',     name: 'House',     w: 1, h: 1, interval: 11.0, value: 1, minH: 0.55, maxH: 0.85, stage: 1, weight: 34 },
  shop:      { key: 'shop',      name: 'Shop',      w: 2, h: 1, interval: 9.0,  value: 2, minH: 0.8,  maxH: 1.15, stage: 1, weight: 26 },
  office:    { key: 'office',    name: 'Office',    w: 2, h: 2, interval: 7.0,  value: 3, minH: 1.2,  maxH: 2.3,  stage: 2, weight: 22 },
  tower:     { key: 'tower',     name: 'Tower',     w: 3, h: 3, interval: 5.5,  value: 5, minH: 2.4,  maxH: 4.2,  stage: 4, weight: 10 },
  warehouse: { key: 'warehouse', name: 'Depot',     w: 3, h: 2, interval: 8.0,  value: 4, minH: 0.9,  maxH: 1.5,  stage: 3, weight: 14 },
};

export const BUILDING_KINDS = Object.keys(BUILDING_TYPES);

// Income for a delivery: scales with trip length and destination value.
export function deliveryIncome(distanceCells, buildingValue) {
  return Math.max(3, Math.round(2 + distanceCells * 0.16 + buildingValue * 1.7));
}

// City growth stages. radius = half-extent (in cells) of the unlocked square.
export const STAGES = [
  { stage: 1,  deliveries: 0,   radius: 8  },
  { stage: 2,  deliveries: 12,  radius: 9  },
  { stage: 3,  deliveries: 34,  radius: 10 },
  { stage: 4,  deliveries: 68,  radius: 11 },
  { stage: 5,  deliveries: 112, radius: 13 },
  { stage: 6,  deliveries: 175, radius: 15 },
  { stage: 7,  deliveries: 260, radius: 17 },
  { stage: 8,  deliveries: 370, radius: 19 },
  { stage: 9,  deliveries: 510, radius: 22 },
  { stage: 10, deliveries: 700, radius: 26 },
];

export const STAGE_UNLOCKS = {
  1: ['path', 'street'],
  3: ['avenue'],
  4: ['lights'],
  5: ['boulevard'],
};

export const MAX_STAGE = STAGES.length;

export const DIFFICULTIES = {
  relaxed: { key: 'relaxed', name: 'Relaxed', spawnMul: 0.72, incomeMul: 1.25, jamLimit: 0.72, jamTime: 16, growthMul: 1.1 },
  normal:  { key: 'normal',  name: 'Normal',  spawnMul: 1.0,  incomeMul: 1.0,  jamLimit: 0.58, jamTime: 11, growthMul: 1.0 },
  hard:    { key: 'hard',    name: 'Rush Hour', spawnMul: 1.35, incomeMul: 0.85, jamLimit: 0.5, jamTime: 9,  growthMul: 0.95 },
};

export const PLAYER_COLORS = ['#4ea1ff', '#ff8a3d', '#7ee081', '#ff6b9d'];
export const PLAYER_COLOR_NAMES = ['Blue', 'Orange', 'Green', 'Pink'];

export const CAR_COLORS = [
  '#e8eaed', '#d64b3f', '#3b6fd4', '#e0b23c', '#4f9e6a',
  '#8b5cd6', '#c8cdd4', '#2f3640', '#e08a3c', '#5ac8c8',
];

export const MAP_SEED_SALT = 0x9e3779b9;
