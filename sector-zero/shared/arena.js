// Deterministic 3D Arena layout shared by client (Three.js meshes + local physics)
// and server (authoritative hitscan occlusion, projectile collision, pickups, bot nav).

export const ARENA_HALF = 28; // 56m x 56m symmetrical PvP arena
export const WALL_HEIGHT = 7;

export const PLAYER_RADIUS = 0.48;
export const PLAYER_HEIGHT = 1.85;
export const PLAYER_HEIGHT_CROUCH = 1.15;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_EYE_CROUCH = 0.98;
export const HEAD_RADIUS = 0.28;

// Axis-Aligned Bounding Boxes: { id, min: [x,y,z], max: [x,y,z], style }
// styles: 'wall', 'pillar', 'platform', 'ramp', 'cover', 'bridge'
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
  // Perimeter walls (non-overlapping corners)
  box('wall_n', 0, WALL_HEIGHT / 2, -ARENA_HALF - 0.5, ARENA_HALF * 2 + 2, WALL_HEIGHT, 1, 'wall'),
  box('wall_s', 0, WALL_HEIGHT / 2, ARENA_HALF + 0.5, ARENA_HALF * 2 + 2, WALL_HEIGHT, 1, 'wall'),
  box('wall_w', -ARENA_HALF - 0.5, WALL_HEIGHT / 2, 0, 1, WALL_HEIGHT, ARENA_HALF * 2, 'wall'),
  box('wall_e', ARENA_HALF + 0.5, WALL_HEIGHT / 2, 0, 1, WALL_HEIGHT, ARENA_HALF * 2, 'wall'),

  // Central elevated command deck & underpass pillars (stop cleanly at y = 2.85)
  box('center_deck', 0, 3.2, 0, 9, 0.7, 9, 'bridge'),
  box('center_pillar_nw', -3.6, 1.425, -3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_ne', 3.6, 1.425, -3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_sw', -3.6, 1.425, 3.6, 1.4, 2.85, 1.4, 'pillar'),
  box('center_pillar_se', 3.6, 1.425, 3.6, 1.4, 2.85, 1.4, 'pillar'),
  // Low cover on center deck (rests cleanly on y = 3.55)
  box('center_cover_n', 0, 4.15, -3.7, 3.8, 1.2, 0.6, 'cover'),
  box('center_cover_s', 0, 4.15, 3.7, 3.8, 1.2, 0.6, 'cover'),

  // East & West sniper balconies
  box('plat_w', -20, 3.2, 0, 7, 0.7, 16, 'platform'),
  box('plat_e', 20, 3.2, 0, 7, 0.7, 16, 'platform'),
  // Support columns under balconies (stop cleanly at y = 2.85)
  box('balc_col_w1', -20, 1.425, -6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_w2', -20, 1.425, 6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_e1', 20, 1.425, -6.5, 1.6, 2.85, 1.6, 'pillar'),
  box('balc_col_e2', 20, 1.425, 6.5, 1.6, 2.85, 1.6, 'pillar'),

  // Non-overlapping stepped stairs up to West and East platforms (all steps <= 0.80m rise)
  box('step_w1', -20, 0.4, -11.5, 4.2, 0.8, 1.0, 'ramp'),
  box('step_w2', -20, 0.8, -10.5, 4.2, 1.6, 1.0, 'ramp'),
  box('step_w3', -20, 1.2, -9.5, 4.2, 2.4, 1.0, 'ramp'),
  box('step_w4', -20, 1.575, -8.5, 4.2, 3.15, 1.0, 'ramp'),
  box('step_e1', 20, 0.4, 11.5, 4.2, 0.8, 1.0, 'ramp'),
  box('step_e2', 20, 0.8, 10.5, 4.2, 1.6, 1.0, 'ramp'),
  box('step_e3', 20, 1.2, 9.5, 4.2, 2.4, 1.0, 'ramp'),
  box('step_e4', 20, 1.575, 8.5, 4.2, 3.15, 1.0, 'ramp'),

  // Connecting walkways (narrow high-risk bridges)
  box('bridge_w', -10.5, 3.2, 0, 12, 0.55, 2.8, 'bridge'),
  box('bridge_e', 10.5, 3.2, 0, 12, 0.55, 2.8, 'bridge'),

  // Mid-lane tactical cover walls (symmetrical)
  box('cover_nw', -10, 1.4, -12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_ne', 10, 1.4, -12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_sw', -10, 1.4, 12, 4.5, 2.8, 1.2, 'cover'),
  box('cover_se', 10, 1.4, 12, 4.5, 2.8, 1.2, 'cover'),

  // Corner L-bunkers for safe spawns & flanking
  box('bunker_nw', -19, 1.8, -19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_ne', 19, 1.8, -19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_sw', -19, 1.8, 19, 5.5, 3.6, 1.2, 'pillar'),
  box('bunker_se', 19, 1.8, 19, 5.5, 3.6, 1.2, 'pillar'),

  // North & South flank crates
  box('crate_n', 0, 1.0, -18, 3.4, 2.0, 2.4, 'cover'),
  box('crate_s', 0, 1.0, 18, 3.4, 2.0, 2.4, 'cover'),
];

export const JUMP_PADS = [
  { id: 'pad_n', x: 0, y: 0.08, z: -11.5, radius: 1.6, boostY: 14.5, boostX: 0, boostZ: 5.5 },
  { id: 'pad_s', x: 0, y: 0.08, z: 11.5, radius: 1.6, boostY: 14.5, boostX: 0, boostZ: -5.5 },
  { id: 'pad_w', x: -20, y: 0.08, z: 12.0, radius: 1.6, boostY: 13.5, boostX: 0, boostZ: -3.5 },
  { id: 'pad_e', x: 20, y: 0.08, z: -12.0, radius: 1.6, boostY: 13.5, boostX: 0, boostZ: 3.5 },
];

export const PICKUP_SPAWNS = [
  { id: 'hp_nw', type: 'health', x: -13, y: 0.9, z: -18, value: 40, respawnTime: 14 },
  { id: 'hp_se', type: 'health', x: 13, y: 0.9, z: 18, value: 40, respawnTime: 14 },
  { id: 'shield_mid', type: 'shield', x: 0, y: 4.35, z: 0, value: 50, respawnTime: 20 },
  { id: 'shield_under', type: 'health', x: 0, y: 0.9, z: 0, value: 35, respawnTime: 15 },
  { id: 'ammo_w', type: 'shield', x: -20, y: 4.35, z: 0, value: 35, respawnTime: 18 },
  { id: 'ammo_e', type: 'shield', x: 20, y: 4.35, z: 0, value: 35, respawnTime: 18 },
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

// Ray-AABB intersection (slab method). Returns distance t >= 0 or null.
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

// Raycast against all arena boxes and floor (y = 0)
export function raycastArena(ox, oy, oz, dx, dy, dz, maxDist = 200) {
  let closest = maxDist;
  let hit = false;
  let hitNormal = [0, 1, 0];
  let hitBox = null;

  // Floor plane y = 0
  if (dy < -1e-6 && oy >= 0) {
    const tFloor = -oy / dy;
    if (tFloor >= 0 && tFloor < closest) {
      closest = tFloor;
      hit = true;
      hitNormal = [0, 1, 0];
      hitBox = null;
    }
  }

  for (let i = 0; i < ARENA_BOXES.length; i++) {
    const b = ARENA_BOXES[i];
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

// Returns 'metal' on platforms/bridges/ramps or 'concrete' on floor
export function getSurfaceMaterialAt(x, y, z) {
  if (y <= 0.08) return 'concrete';
  for (let i = 0; i < ARENA_BOXES.length; i++) {
    const b = ARENA_BOXES[i];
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

// Resolve capsule/cylinder vs arena AABBs + floor (returns { x, y, z, vy, grounded })
export function resolvePlayerCollisions(x, y, z, vy, radius = PLAYER_RADIUS, height = PLAYER_HEIGHT) {
  let grounded = false;

  // Floor
  if (y <= 0) {
    y = 0;
    if (vy < 0) vy = 0;
    grounded = true;
  }

  const STEP_HEIGHT = 0.85;

  for (let i = 0; i < ARENA_BOXES.length; i++) {
    const b = ARENA_BOXES[i];
    const closestX = Math.max(b.min[0], Math.min(x, b.max[0]));
    const closestZ = Math.max(b.min[2], Math.min(z, b.max[2]));
    const dx = x - closestX;
    const dz = z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq >= radius * radius) continue;

    // Vertical overlap check
    const playerBottom = y;
    const playerTop = y + height;
    if (playerTop <= b.min[1] || playerBottom >= b.max[1]) continue;

    // Landing on top or stepping up stairs
    const penTop = b.max[1] - playerBottom;
    const penBottom = playerTop - b.min[1];

    if (penTop <= STEP_HEIGHT && vy <= 2.0) {
      y = b.max[1];
      if (vy < 0) vy = 0;
      grounded = true;
      continue;
    }

    if (penBottom < 0.45 && vy > 0) {
      y = b.min[1] - height;
      vy = 0;
      continue;
    }

    // Horizontal push-out
    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const push = radius - dist;
      x += (dx / dist) * push;
      z += (dz / dist) * push;
    } else {
      // Center is inside box horizontally; push out nearest face
      const overlapX = Math.min(x - b.min[0], b.max[0] - x);
      const overlapZ = Math.min(z - b.min[2], b.max[2] - z);
      if (overlapX < overlapZ) {
        x = x - b.min[0] < b.max[0] - x ? b.min[0] - radius : b.max[0] + radius;
      } else {
        z = z - b.min[2] < b.max[2] - z ? b.min[2] - radius : b.max[2] + radius;
      }
    }
  }

  // Clamp inside arena bounds
  const limit = ARENA_HALF - radius;
  x = Math.max(-limit, Math.min(limit, x));
  z = Math.max(-limit, Math.min(limit, z));

  return { x, y, z, vy, grounded };
}

// Ray-sphere intersection for headshot checks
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

// Ray vs player hitbox (head sphere + torso cylinder/AABB). Excludes shooter.
export function raycastPlayerHitbox(ox, oy, oz, dx, dy, dz, targetPos, maxDist = 200, crouching = false) {
  const height = crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT;
  const headY = targetPos.y + height - 0.22;
  const headT = intersectRaySphere(ox, oy, oz, dx, dy, dz, targetPos.x, headY, targetPos.z, HEAD_RADIUS + 0.06, maxDist);

  const bodyBox = {
    min: [targetPos.x - PLAYER_RADIUS * 0.95, targetPos.y + 0.05, targetPos.z - PLAYER_RADIUS * 0.95],
    max: [targetPos.x + PLAYER_RADIUS * 0.95, targetPos.y + height - 0.35, targetPos.z + PLAYER_RADIUS * 0.95],
  };
  const bodyT = intersectRayAABB(ox, oy, oz, dx, dy, dz, bodyBox, maxDist);

  if (headT !== null && (bodyT === null || headT <= bodyT + 0.08)) {
    return { distance: headT, zone: 'head' };
  }
  if (bodyT !== null) {
    const hitY = oy + dy * bodyT;
    const zone = hitY < targetPos.y + (crouching ? 0.42 : 0.68) ? 'limb' : 'body';
    return { distance: bodyT, zone };
  }
  return null;
}
