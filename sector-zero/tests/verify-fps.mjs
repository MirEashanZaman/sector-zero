import assert from 'node:assert/strict';
import {
  WEAPONS,
  FireClock,
  computeDamageWithFalloff,
  computeTTK,
  computeAdsSensitivityScale,
  sampleDiscSpread,
} from '../shared/weapons.js';
import { CHARACTERS, CHARACTER_ORDER } from '../shared/characters.js';
import {
  SPAWN_POINTS,
  PLAYER_EYE_CROUCH,
  PLAYER_EYE_HEIGHT,
  getSurfaceMaterialAt,
  raycastArena,
  raycastPlayerHitbox,
  resolvePlayerCollisions,
} from '../shared/arena.js';

console.log('=== 1. Weapon TTK Table Across Character Classes ===');
for (const charId of CHARACTER_ORDER) {
  const ch = CHARACTERS[charId];
  const ehp = ch.maxHp + ch.maxShield;
  console.log(`  [${ch.name}] ${ehp} EHP (${ch.maxHp} HP + ${ch.maxShield} SHD)`);
  for (const w of Object.values(WEAPONS)) {
    const pellets = w.pellets || 1;
    const dist = pellets > 1 ? 7 : 15;
    const hitPellets = pellets > 1 ? Math.max(1, Math.round(pellets * 0.75)) : 1;
    const bodyDmg = computeDamageWithFalloff(w, dist, 'body') * hitPellets;
    const headDmg = computeDamageWithFalloff(w, dist, 'head') * hitPellets;
    const body = computeTTK(ehp, bodyDmg, w.fireRate);
    const head = computeTTK(ehp, headDmg, w.fireRate);
    if (charId === 'vanguard' && w.id === 'shotgun') {
      assert.ok(body.shots <= 3 && body.ttk <= 1.7, `Shotgun CQB TTK out of range: ${body.shots} shots (${body.ttk}s)`);
    }
    if (charId === 'spectre' && w.id === 'rail') {
      assert.equal(body.shots, 2, 'Railgun should 2-shot body Spectre');
      assert.equal(head.shots, 1, 'Railgun should 1-shot headshot Spectre');
    }
    console.log(
      `    ${w.id.padEnd(7)} (${dist}m${pellets > 1 ? ` ${hitPellets}/${pellets}p` : ''}) | body: ${body.shots} shots (${body.ttk.toFixed(2)}s) | head: ${head.shots} shots (${head.ttk.toFixed(2)}s)`
    );
  }
}

console.log('\n=== 2. Fire-Rate FPS Independence (30 / 60 / 144 FPS, 10s full-auto) ===');
for (const w of Object.values(WEAPONS)) {
  const expected = w.fireRate * 10;
  for (const fps of [30, 60, 144]) {
    const clock = new FireClock();
    let shots = 0;
    let ammo = 9999;
    const dt = 1 / fps;
    for (let t = 0; t < 10.0 - 1e-9; t += dt) {
      ammo = clock.step(t, true, ammo, w.fireRate, () => {
        shots += 1;
      });
    }
    const diff = Math.abs(shots - expected);
    assert.ok(
      diff <= 1.5,
      `${w.id} at ${fps} FPS fired ${shots}, expected ~${expected} (diff ${diff})`
    );
  }
  console.log(`  PASS: ${w.id} (${w.fireRate} rps) consistent across 30/60/144 FPS`);
}

console.log('\n=== 3. ADS Sensitivity Scaling ===');
const scale = computeAdsSensitivityScale(78, 78 * WEAPONS.rail.adsFovFactor);
const expectedScale = Math.tan(((78 * 0.52) * Math.PI) / 360) / Math.tan((78 * Math.PI) / 360);
assert.ok(Math.abs(scale - expectedScale) < 1e-9, 'ADS sensitivity ratio mismatch');
console.log(`  PASS: Rail ADS sensitivity scale = ${scale.toFixed(4)}`);

console.log('\n=== 4. Disc Spread Distribution ===');
let maxR = 0;
for (let i = 0; i < 500; i++) {
  const s = sampleDiscSpread(0.05);
  const r = Math.hypot(s.x, s.y);
  if (r > maxR) maxR = r;
}
assert.ok(maxR <= 0.05 + 1e-9, `Disc spread exceeded radius: ${maxR}`);
console.log(`  PASS: 500 disc samples stayed within radius 0.05 (max ${maxR.toFixed(5)})`);

console.log('\n=== 5. Arena Raycasts, Crouch Hitbox, Cover Penetration & Surface Material ===');
const wallHit = raycastArena(0, 1.6, -27, 0, 0, -1, 50);
assert.ok(wallHit && Math.abs(wallHit.distance - 1.0) < 0.05, `Expected wall at 1m, got ${wallHit?.distance}`);
assert.ok(Array.isArray(wallHit.normal), 'Expected hit normal on arena raycast');

const standHead = raycastPlayerHitbox(0, PLAYER_EYE_HEIGHT, 0, 0, 0, -1, { x: 0, y: 0, z: -10 }, 50, false);
assert.equal(standHead?.zone, 'head', 'Expected standing head hitbox hit');
const crouchMiss = raycastPlayerHitbox(0, PLAYER_EYE_HEIGHT, 0, 0, 0, -1, { x: 0, y: 0, z: -10 }, 50, true);
assert.equal(crouchMiss, null, 'High shot should miss crouching target');
const crouchHead = raycastPlayerHitbox(0, PLAYER_EYE_CROUCH, 0, 0, 0, -1, { x: 0, y: 0, z: -10 }, 50, true);
assert.equal(crouchHead?.zone, 'head', 'Low shot should hit crouching head');

const coverHit = raycastArena(-10, 1.2, -16, 0, 0, 1, 20);
assert.equal(coverHit?.box?.style, 'cover', 'Expected tactical cover box hit');

assert.equal(getSurfaceMaterialAt(0, 0, 0), 'concrete', 'Floor should be concrete');
assert.equal(getSurfaceMaterialAt(0, 3.55, 0), 'metal', 'Center deck should be metal');

for (const sp of SPAWN_POINTS) {
  const res = resolvePlayerCollisions(sp.x, sp.y, sp.z, 0);
  assert.ok(res.y >= 0, 'Spawn point fell below floor');
}
console.log('  PASS: Wall occlusion, crouch hitbox, cover style, surface materials, and spawns verified');

console.log('\nALL FPS-SHOOTER & REALISM VERIFICATION CHECKS PASSED!');
