import { MAPS, MAP_ORDER, normalizeMapId } from './maps.js';

export { MAPS, MAP_ORDER, normalizeMapId };
export const ARENA_HALF = 28;
export const WALL_HEIGHT = 7;

let activeMapId = 'compound';
let activeHalf = ARENA_HALF;
let activeWallHeight = WALL_HEIGHT;

export function getActiveMapId() {
  return activeMapId;
}

export function getArenaHalf(mapId = null) {
  return mapId ? getMapData(mapId).half : activeHalf;
}

export function getWallHeight(mapId = null) {
  return mapId ? getMapData(mapId).wallHeight : activeWallHeight;
}

export const MAP_CALLOUTS = [...MAPS.compound.callouts];
export const DESTRUCTIBLE_PROPS = [];

function buildDestructibleProps(boxes) {
  const out = [];
  let idx = 0;
  for (const b of boxes) {
    if (b.style !== 'cover' || idx >= 8) continue;
    const isGlass = idx % 2 === 1;
    const sx = isGlass ? 1.4 : 0.78;
    const sy = isGlass ? 1.15 : 0.78;
    const sz = isGlass ? 0.08 : 0.78;
    const cx = b.center[0] + (idx % 4 < 2 ? b.size[0] * 0.5 + 0.45 : -(b.size[0] * 0.5 + 0.45));
    const cy = isGlass ? b.max[1] + sy * 0.5 : b.min[1] + sy * 0.5;
    const cz = b.center[2];
    out.push({
      id: `dest_${idx}`,
      kind: isGlass ? 'glass' : 'wood',
      maxHp: isGlass ? 25 : 70,
      center: [cx, cy, cz],
      size: [sx, sy, sz],
      min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
    });
    idx += 1;
  }
  return out;
}

export const PLAYER_RADIUS = 0.48;
export const PLAYER_HEIGHT = 1.85;
export const PLAYER_HEIGHT_CROUCH = 1.15;
export const PLAYER_HEIGHT_PRONE = 0.72;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_EYE_CROUCH = 0.98;
export const PLAYER_EYE_PRONE = 0.45;
export const HEAD_RADIUS = 0.28;

export const DOMINATION_ZONES = [
  { id: 'A', label: 'A', x: -16, y: 0, z: -12, radius: 4.0 },
  { id: 'B', label: 'B', x: 0, y: 3.4, z: 0, radius: 4.2 },
  { id: 'C', label: 'C', x: 16, y: 0, z: 12, radius: 4.0 },
];

export const BOMB_SITES = [
  { id: 'A', label: 'SITE A', x: -16, y: 0, z: -12, radius: 3.6 },
  { id: 'B', label: 'SITE B', x: 16, y: 0, z: 12, radius: 3.6 },
];

function box(id, cx, cy, cz, sx, sy, sz, style = 'cover') {
  return {
    id,
    center: [cx, cy, cz],
    size: [sx, sy, sz],
    min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
    max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
    style,
  };
}

export const ARENA_BOXES = [

  box('wall_n', 0, WALL_HEIGHT / 2, -ARENA_HALF - 0.5, ARENA_HALF * 2 + 2, WALL_HEIGHT, 1, 'wall'),
  box('wall_s', 0, WALL_HEIGHT / 2, ARENA_HALF + 0.5, ARENA_HALF * 2 + 2, WALL_HEIGHT, 1, 'wall'),
  box('wall_w', -ARENA_HALF - 0.5, WALL_HEIGHT / 2, 0, 1, WALL_HEIGHT, ARENA_HALF * 2, 'wall'),
  box('wall_e', ARENA_HALF + 0.5, WALL_HEIGHT / 2, 0, 1, WALL_HEIGHT, ARENA_HALF * 2, 'wall'),

  box('center_deck', 0, 3.2, 0, 9, 0.7, 9, 'bridge'),
  box('center_pillar_nw', -3.6, 1.425, -3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_ne', 3.6, 1.425, -3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_sw', -3.6, 1.425, 3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_se', 3.6, 1.425, 3.6, 1.4, 2.85, 1.4, 'pillar'),

  box('center_cover_n', 0, 4.15, -3.7, 3.8, 1.2, 0.6, 'cover'),
  box('center_cover_s', 0, 4.15, 3.7, 3.8, 1.2, 0.6, 'cover'),

  box('plat_w', -20, 3.2, 0, 7, 0.7, 16, 'platform'),
  box('plat_e', 20, 3.2, 0, 7, 0.7, 16, 'platform'),

  box('balc_col_w1', -20, 1.425, -6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_w2', -20, 1.425, 6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_e1', 20, 1.425, -6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_e2', 20, 1.425, 6.5, 1.6, 2.85, 1.6, 'pillar'),

  box('step_w1', -20, 0.4, -11.5, 4.2, 0.8, 1.0, 'ramp'),
  box('step_w2', -20, 0.8, -10.5, 4.2, 1.6, 1.0, 'ramp'),
  box('step_w3', -20, 1.2, -9.5, 4.2, 2.4, 1.0, 'ramp'),
  box('step_w4', -20, 1.575, -8.5, 4.2, 3.15, 1.0, 'ramp'),
  box('step_e1', 20, 0.4, 11.5, 4.2, 0.8, 1.0, 'ramp'),
  box('step_e2', 20, 0.8, 10.5, 4.2, 1.6, 1.0, 'ramp'),
  box('step_e3', 20, 1.2, 9.5, 4.2, 2.4, 1.0, 'ramp'),
  box('step_e4', 20, 1.575, 8.5, 4.2, 3.15, 1.0, 'ramp'),

  box('bridge_w', -10.5, 3.2, 0, 12, 0.55, 2.8, 'bridge'),
  box('bridge_e', 10.5, 3.2, 0, 12, 0.55, 2.8, 'bridge'),

  box('cover_nw', -10, 1.4, -12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_ne', 10, 1.4, -12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_sw', -10, 1.4, 12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_se', 10, 1.4, 12, 4.5, 2.8, 1.2, 'cover'),

  box('bunker_nw', -19, 1.8, -19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_ne', 19, 1.8, -19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_sw', -19, 1.8, 19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_se', 19, 1.8, 19, 5.5, 3.6, 1.2, 'pillar'),

  box('crate_n', 0, 1.0, -18, 3.4, 2.0, 2.4, 'cover'),
  box('crate_s', 0, 1.0, 18, 3.4, 2.0, 2.4, 'cover'),
];

export const JUMP_PADS = [
  { id: 'pad_n', x: 0, y: 0.08, z: -11.5, radius: 1.6, boostY: 14.5, boostX: 0, boostZ: 5.5 },
  { id: 'pad_s', x: 0, y: 0.08, z: 11.5, radius: 1.6, boostY: 14.5, boostX: 0, boostZ: -5.5 },
  { id: 'pad_w', x: -20, y: 0.08, z: 12.0, radius: 1.6, boostY: 13.5, boostX: 0, boostZ: -3.5 },
  { id: 'pad_e', x: 20, y: 0.08, z: -12.0, radius: 1.6, boostY: 13.5, boostX: 0, boostZ: 3.5 },
];

export const AMMO_PICKUP_INTERACT_RADIUS = 2.6;

export const PICKUP_SPAWNS = [
  { id: 'hp_nw', type: 'health', x: -13, y: 0.9, z: -18, value: 40, respawnTime: 14 },
  { id: 'hp_se', type: 'health', x: 13, y: 0.9, z: 18, value: 40, respawnTime: 14 },
  { id: 'shield_mid', type: 'shield', x: 0, y: 4.35, z: 0, value: 50, respawnTime: 20 },
  { id: 'shield_under', type: 'health', x: 0, y: 0.9, z: 0, value: 35, respawnTime: 15 },
  { id: 'ammo_w', type: 'shield', x: -20, y: 4.35, z: 0, value: 35, respawnTime: 18 },
  { id: 'ammo_e', type: 'shield', x: 20, y: 4.35, z: 0, value: 35, respawnTime: 18 },
  { id: 'ammo_crate_nw', type: 'ammo', x: -12, y: 0.9, z: -6, value: 2, respawnTime: 18 },
  { id: 'ammo_crate_se', type: 'ammo', x: 12, y: 0.9, z: 6, value: 2, respawnTime: 18 },
];

export const SPAWN_POINTS = [
  { x: -23, y: 0.1, z: -23, yaw: -Math.PI * 0.75 },
  { x: 23, y: 0.1, z: 23, yaw: Math.PI * 0.25 },
  { x: 23, y: 0.1, z: -23, yaw: Math.PI * 0.75 },
  { x: -23, y: 0.1, z: 23, yaw: -Math.PI * 0.25 },
  { x: 0, y: 0.1, z: -24, yaw: Math.PI },
  { x: 0, y: 0.1, z: 24, yaw: 0 },
  { x: -20, y: 3.65, z: -4, yaw: -Math.PI * 0.5 },
  { x: 20, y: 3.65, z: 4, yaw: Math.PI * 0.5 },
];

const DEFAULT_COMPOUND = {
  half: ARENA_HALF,
  wallHeight: WALL_HEIGHT,
  boxes: [...ARENA_BOXES],
  jumpPads: [...JUMP_PADS],
  pickups: [...PICKUP_SPAWNS],
  spawns: [...SPAWN_POINTS],
  domZones: [...DOMINATION_ZONES],
  bombSites: [...BOMB_SITES],
  callouts: [...MAP_CALLOUTS],
};

function replaceArray(target, next) {
  target.length = 0;
  for (const item of next) target.push(item);
}

const MAP_DATA_CACHE = Object.create(null);
for (const id of MAP_ORDER) {
  const def = id === 'compound' ? DEFAULT_COMPOUND : MAPS[id];
  const boxes = Object.freeze([...def.boxes]);
  const destructibles = Object.freeze(buildDestructibleProps(boxes));
  MAP_DATA_CACHE[id] = Object.freeze({
    id,
    half: def.half,
    wallHeight: def.wallHeight,
    boxes,
    destructibles,
    jumpPads: Object.freeze([...def.jumpPads]),
    pickups: Object.freeze([...def.pickups]),
    spawns: Object.freeze([...def.spawns]),
    domZones: Object.freeze([...def.domZones]),
    bombSites: Object.freeze([...def.bombSites]),
    callouts: Object.freeze([...(def.callouts || [])]),
  });
}

export function getMapData(mapId = activeMapId) {
  if (mapId == null || mapId === activeMapId) return MAP_DATA_CACHE[activeMapId];
  return MAP_DATA_CACHE[normalizeMapId(mapId)];
}

replaceArray(DESTRUCTIBLE_PROPS, MAP_DATA_CACHE.compound.destructibles);

export function setActiveMap(mapId) {
  const id = normalizeMapId(mapId);
  activeMapId = id;
  const cached = MAP_DATA_CACHE[id];
  activeHalf = cached.half;
  activeWallHeight = cached.wallHeight;
  replaceArray(ARENA_BOXES, cached.boxes);
  replaceArray(DESTRUCTIBLE_PROPS, cached.destructibles);
  replaceArray(JUMP_PADS, cached.jumpPads);
  replaceArray(PICKUP_SPAWNS, cached.pickups);
  replaceArray(SPAWN_POINTS, cached.spawns);
  replaceArray(DOMINATION_ZONES, cached.domZones);
  replaceArray(BOMB_SITES, cached.bombSites);
  replaceArray(MAP_CALLOUTS, cached.callouts);
  return id;
}

export function getActiveMap() {
  return MAPS[activeMapId] || MAPS.compound;
}

export function intersectRayAABB(ox, oy, oz, dx, dy, dz, b, maxDist = Infinity) {
  let tmin = 0;
  let tmax = maxDist;

  const axes = [
    [ox, dx, b.min[0], b.max[0]],
    [oy, dy, b.min[1], b.max[1]],
    [oz, dz, b.min[2], b.max[2]],
  ];

  for (const [o, d, minB, maxB] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < minB || o > maxB) return null;
    } else {
      let t1 = (minB - o) / d;
      let t2 = (maxB - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}

export function raycastDestructible(ox, oy, oz, dx, dy, dz, maxDist = 200, brokenSet = null, mapId = null) {
  const props = mapId ? getMapData(mapId).destructibles : DESTRUCTIBLE_PROPS;
  let closest = maxDist;
  let hitProp = null;
  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    if (brokenSet && brokenSet.has(p.id)) continue;
    const t = intersectRayAABB(ox, oy, oz, dx, dy, dz, p, closest);
    if (t !== null && t < closest) {
      closest = t;
      hitProp = p;
    }
  }
  return hitProp
    ? {
        distance: closest,
        point: [ox + dx * closest, oy + dy * closest, oz + dz * closest],
        prop: hitProp,
      }
    : null;
}

export function raycastArena(ox, oy, oz, dx, dy, dz, maxDist = 200, mapId = null) {
  const boxes = mapId ? getMapData(mapId).boxes : ARENA_BOXES;
  let closest = maxDist;
  let hit = false;
  let hitNormal = [0, 1, 0];
  let hitBox = null;

  if (dy < -1e-6 && oy >= 0) {
    const tFloor = -oy / dy;
    if (tFloor >= 0 && tFloor < closest) {
      closest = tFloor;
      hit = true;
      hitNormal = [0, 1, 0];
      hitBox = null;
    }
  }

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const t = intersectRayAABB(ox, oy, oz, dx, dy, dz, b, closest);
    if (t !== null && t < closest) {
      closest = t;
      hit = true;
      hitBox = b;
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const hz = oz + dz * t;
      const eps = 0.02;
      if (Math.abs(hx - b.min[0]) < eps) hitNormal = [-1, 0, 0];
      else if (Math.abs(hx - b.max[0]) < eps) hitNormal = [1, 0, 0];
      else if (Math.abs(hy - b.min[1]) < eps) hitNormal = [0, -1, 0];
      else if (Math.abs(hy - b.max[1]) < eps) hitNormal = [0, 1, 0];
      else if (Math.abs(hz - b.min[2]) < eps) hitNormal = [0, 0, -1];
      else hitNormal = [0, 0, 1];
    }
  }

  return hit
    ? {
        distance: closest,
        point: [ox + dx * closest, oy + dy * closest, oz + dz * closest],
        normal: hitNormal,
        box: hitBox,
      }
    : null;
}

export function getSurfaceMaterialAt(x, y, z, mapId = null) {
  if (y <= 0.08) return 'concrete';
  const boxes = mapId ? getMapData(mapId).boxes : ARENA_BOXES;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (
      x >= b.min[0] - 0.5 &&
      x <= b.max[0] + 0.5 &&
      z >= b.min[2] - 0.5 &&
      z <= b.max[2] + 0.5 &&
      Math.abs(y - b.max[1]) < 0.25
    ) {
      return b.style === 'bridge' || b.style === 'platform' || b.style === 'ramp'
        ? 'metal'
        : 'concrete';
    }
  }
  return 'concrete';
}

export function getFloorHeightAt(x, z, maxY = 10, mapId = null) {
  const boxes = mapId ? getMapData(mapId).boxes : ARENA_BOXES;
  let best = 0;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.max[1] > maxY) continue;
    if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2]) {
      if (b.max[1] > best) best = b.max[1];
    }
  }
  return best;
}

export function getGroundSupportAt(x, y, z, yaw = 0, mapId = null) {
  const step = 0.42;
  const fx = -Math.sin(yaw) * step;
  const fz = -Math.cos(yaw) * step;
  const rx = Math.cos(yaw) * 0.24;
  const rz = -Math.sin(yaw) * 0.24;
  const ceiling = y + 0.9;
  const hFwd = getFloorHeightAt(x + fx, z + fz, ceiling, mapId);
  const hBack = getFloorHeightAt(x - fx, z - fz, ceiling, mapId);
  const hLeft = getFloorHeightAt(x - rx, z - rz, ceiling, mapId);
  const hRight = getFloorHeightAt(x + rx, z + rz, ceiling, mapId);
  const slopePitch = Math.max(-0.48, Math.min(0.48, Math.atan2(hFwd - hBack, step * 2)));
  const footDeltaL = Math.max(-0.28, Math.min(0.28, hLeft - y));
  const footDeltaR = Math.max(-0.28, Math.min(0.28, hRight - y));
  const hipDrop = Math.min(0, Math.min(footDeltaL, footDeltaR)) * 0.55;
  return { slopePitch, footDeltaL, footDeltaR, hipDrop };
}

export function resolvePlayerCollisions(
  x,
  y,
  z,
  vy,
  radius = PLAYER_RADIUS,
  height = PLAYER_HEIGHT,
  brokenSet = null,
  mapId = null
) {
  let grounded = false;

  if (y <= 0) {
    y = 0;
    if (vy < 0) vy = 0;
    grounded = true;
  }

  const STEP_HEIGHT = 0.85;

  const collideBox = (b) => {
    const closestX = Math.max(b.min[0], Math.min(x, b.max[0]));
    const closestZ = Math.max(b.min[2], Math.min(z, b.max[2]));
    const dx = x - closestX;
    const dz = z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq >= radius * radius) return;

    const playerBottom = y;
    const playerTop = y + height;
    if (playerTop <= b.min[1] || playerBottom >= b.max[1]) return;

    const penTop = b.max[1] - playerBottom;
    const penBottom = playerTop - b.min[1];

    if (penTop <= STEP_HEIGHT && vy <= 2.0) {
      y = b.max[1];
      if (vy < 0) vy = 0;
      grounded = true;
      return;
    }

    if (penBottom < 0.45 && vy > 0) {
      y = b.min[1] - height;
      vy = 0;
      return;
    }

    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const push = radius - dist;
      x += (dx / dist) * push;
      z += (dz / dist) * push;
    } else {
      const overlapX = Math.min(x - b.min[0], b.max[0] - x);
      const overlapZ = Math.min(z - b.min[2], b.max[2] - z);
      if (overlapX < overlapZ) {
        x = x - b.min[0] < b.max[0] - x ? b.min[0] - radius : b.max[0] + radius;
      } else {
        z = z - b.min[2] < b.max[2] - z ? b.min[2] - radius : b.max[2] + radius;
      }
    }
  };

  const mapData = mapId ? getMapData(mapId) : null;
  const boxes = mapData ? mapData.boxes : ARENA_BOXES;
  const destructibles = mapData ? mapData.destructibles : DESTRUCTIBLE_PROPS;
  const half = mapData ? mapData.half : activeHalf;

  for (let i = 0; i < boxes.length; i++) {
    collideBox(boxes[i]);
  }
  for (let i = 0; i < destructibles.length; i++) {
    const dp = destructibles[i];
    if (brokenSet && brokenSet.has(dp.id)) continue;
    collideBox(dp);
  }

  const limit = half - radius;
  x = Math.max(-limit, Math.min(limit, x));
  z = Math.max(-limit, Math.min(limit, z));

  return { x, y, z, vy, grounded };
}

export function intersectRaySphere(ox, oy, oz, dx, dy, dz, sx, sy, sz, radius, maxDist = 200) {
  const lx = ox - sx;
  const ly = oy - sy;
  const lz = oz - sz;
  const b = lx * dx + ly * dy + lz * dz;
  const c = lx * lx + ly * ly + lz * lz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  const t1 = -b - sqrtD;
  const t2 = -b + sqrtD;
  if (t1 >= 0 && t1 <= maxDist) return t1;
  if (t2 >= 0 && t2 <= maxDist) return t2;
  return null;
}

export function canVaultCover(x, y, z, fwdX, fwdZ, mapId = null) {
  const boxes = mapId ? getMapData(mapId).boxes : ARENA_BOXES;
  const probeX = x + fwdX * 1.05;
  const probeZ = z + fwdZ * 1.05;
  for (const b of boxes) {
    if (b.style === 'wall') continue;
    if (
      probeX >= b.min[0] - 0.25 &&
      probeX <= b.max[0] + 0.25 &&
      probeZ >= b.min[2] - 0.25 &&
      probeZ <= b.max[2] + 0.25
    ) {
      const topDelta = b.max[1] - y;
      if (topDelta >= 0.55 && topDelta <= 1.8) {
        return { targetY: b.max[1] + 0.05, targetX: x + fwdX * 1.35, targetZ: z + fwdZ * 1.35 };
      }
    }
  }
  return null;
}

export function raycastPlayerHitbox(ox, oy, oz, dx, dy, dz, targetPos, maxDist = 200, crouching = false) {
  const isProne = crouching === 'prone';
  const isCrouch = crouching === true || crouching === 'crouch';
  const height = isProne ? PLAYER_HEIGHT_PRONE : isCrouch ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT;
  const headY = targetPos.y + height - (isProne ? 0.16 : 0.22);
  const headT = intersectRaySphere(ox, oy, oz, dx, dy, dz, targetPos.x, headY, targetPos.z, HEAD_RADIUS + 0.06, maxDist);

  const bodyBox = {
    min: [targetPos.x - PLAYER_RADIUS * 0.95, targetPos.y + 0.05, targetPos.z - PLAYER_RADIUS * 0.95],
    max: [targetPos.x + PLAYER_RADIUS * 0.95, targetPos.y + Math.max(0.25, height - 0.35), targetPos.z + PLAYER_RADIUS * 0.95],
  };
  const bodyT = intersectRayAABB(ox, oy, oz, dx, dy, dz, bodyBox, maxDist);

  if (headT !== null && (bodyT === null || headT <= bodyT + 0.08)) {
    return { distance: headT, zone: 'head' };
  }
  if (bodyT !== null) {
    const hitY = oy + dy * bodyT;
    const zone = hitY < targetPos.y + (isProne ? 0.2 : isCrouch ? 0.42 : 0.68) ? 'limb' : 'body';
    return { distance: bodyT, zone };
  }
  return null;
}
