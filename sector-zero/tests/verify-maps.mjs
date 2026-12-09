import assert from 'node:assert/strict';
import {
  MAP_ORDER,
  MAPS,
  setActiveMap,
  getActiveMapId,
  getArenaHalf,
  ARENA_BOXES,
  SPAWN_POINTS,
  DOMINATION_ZONES,
  BOMB_SITES,
  MAP_CALLOUTS,
  DESTRUCTIBLE_PROPS,
  raycastDestructible,
  raycastArena,
  resolvePlayerCollisions,
} from '../shared/arena.js';

console.log('=== 1. Multi-Map Integrity (5 Maps: 56m, 96m, 104m, 92m AIUB, 64m Killhouse) ===');
assert.equal(MAP_ORDER.length, 5);
for (const id of MAP_ORDER) {
  setActiveMap(id);
  assert.equal(getActiveMapId(), id);
  const half = getArenaHalf();
  assert.ok(half >= 28);
  assert.ok(ARENA_BOXES.length >= 16);
  assert.ok(SPAWN_POINTS.length >= 8);
  assert.equal(DOMINATION_ZONES.length, 3);
  assert.equal(BOMB_SITES.length, 2);
  assert.ok(MAP_CALLOUTS.length >= 5);

  for (const sp of SPAWN_POINTS) {
    assert.ok(Math.abs(sp.x) < half - 1 && Math.abs(sp.z) < half - 1, `Spawn out of bounds in ${id}`);
    const res = resolvePlayerCollisions(sp.x, sp.y, sp.z, 0);
    assert.ok(Math.hypot(res.x - sp.x, res.z - sp.z) < 0.6, `Spawn obstructed in ${id}`);
  }

  const wallHit = raycastArena(0, 1.6, 0, 0, 0, -1, half * 2);
  assert.ok(wallHit && wallHit.distance > 0, `Raycast failed in ${id}`);
  console.log(
    `  PASS: ${id.padEnd(10)} | size=${half * 2}x${half * 2}m | boxes=${ARENA_BOXES.length} | spawns=${SPAWN_POINTS.length} | callouts=${MAP_CALLOUTS.length} | tod=${MAPS[id].timeOfDay}`
  );
}

setActiveMap('district');
const doorwayClear = raycastArena(0, 1.5, -14, 0, 0, -1, 6.0);
assert.equal(doorwayClear, null, 'District North HQ doorway must be enterable');
console.log('  PASS: District enterable building doorway verified open');

let sy = 0.1;
for (let sz = -12.0; sz >= -18.5; sz -= 0.45) {
  const res = resolvePlayerCollisions(8.4, sy, sz, 0);
  sy = res.y;
}
assert.ok(sy >= 3.8, `Expected player to climb stairs to 2nd floor (>=3.8m), reached ${sy}`);
console.log(`  PASS: District 2nd-floor exterior stairs climbable (reached y=${sy.toFixed(2)}m)`);

setActiveMap('aiub');
const aiubDoorClear = raycastArena(0, 1.5, -14, 0, 0, -1, 6.0);
assert.equal(aiubDoorClear, null, 'AIUB D-Building doorway must be enterable');
let ay = 0.1;
for (let sz = -12.0; sz >= -18.5; sz -= 0.45) {
  const res = resolvePlayerCollisions(8.4, ay, sz, 0);
  ay = res.y;
}
assert.ok(ay >= 3.8, `Expected player to climb AIUB D-Building stairs (>=3.8m), reached ${ay}`);
console.log(`  PASS: AIUB D-Building doorway & 2nd-floor stairs verified (reached y=${ay.toFixed(2)}m)`);

assert.ok(DESTRUCTIBLE_PROPS.length >= 4, 'Expected shared destructible props on AIUB');
const sampleDest = DESTRUCTIBLE_PROPS[0];
const destRayHit = raycastDestructible(
  sampleDest.center[0],
  sampleDest.center[1],
  sampleDest.center[2] + 3.0,
  0,
  0,
  -1,
  10,
  new Set()
);
assert.equal(destRayHit?.prop?.id, sampleDest.id, 'Exact ray-AABB must hit intact destructible prop');
const destRayBroken = raycastDestructible(
  sampleDest.center[0],
  sampleDest.center[1],
  sampleDest.center[2] + 3.0,
  0,
  0,
  -1,
  10,
  new Set([sampleDest.id])
);
assert.equal(destRayBroken, null, 'Broken destructible prop must not intercept bullets');
const blockedMove = resolvePlayerCollisions(
  sampleDest.center[0],
  sampleDest.min[1] + 0.1,
  sampleDest.center[2],
  0,
  undefined,
  undefined,
  new Set()
);
const clearedMove = resolvePlayerCollisions(
  sampleDest.center[0],
  sampleDest.min[1] + 0.1,
  sampleDest.center[2],
  0,
  undefined,
  undefined,
  new Set([sampleDest.id])
);
assert.ok(
  blockedMove.y > clearedMove.y || Math.hypot(blockedMove.x - sampleDest.center[0], blockedMove.z - sampleDest.center[2]) > 0.1,
  'Intact destructible prop must physically collide with player'
);
assert.ok(
  Math.hypot(clearedMove.x - sampleDest.center[0], clearedMove.z - sampleDest.center[2]) < 0.05,
  'Broken destructible prop must allow player passage'
);
console.log(`  PASS: Server-authoritative destructible ray-AABB & physical collision verified (${DESTRUCTIBLE_PROPS.length} props)`);

setActiveMap('compound');
console.log('\nALL MULTI-MAP & ENTERABLE BUILDING CHECKS PASSED!');
