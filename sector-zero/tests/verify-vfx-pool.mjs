import assert from 'node:assert/strict';
import * as THREE from 'three';

// ArenaVFX paints a smoke texture with a 2D canvas at construction time. Node has
// no DOM, so give it the smallest canvas stub that the texture path touches.
globalThis.document = {
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      clearRect() {},
      fillRect() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      set fillStyle(v) {},
    }),
  }),
};

const { ArenaVFX } = await import('../public/js/game-feel.js');

// The effect pools exist so a firefight does not allocate/dispose meshes (GC
// hitches) and does not add/remove lights (full-scene shader recompiles).
const scene = new THREE.Scene();
const vfx = new ArenaVFX(scene);

const countMeshes = () => scene.children.filter((c) => c.isMesh).length;
const countLights = () => scene.children.filter((c) => c.isLight).length;

console.log('=== 1. Tracers reuse one pooled mesh ===');
vfx.spawnTracer([0, 1, 0], [0, 1, -8]);
const meshesAfterFirst = countMeshes();
vfx.update(0.2); // expire -> back to the pool
assert.equal(countMeshes(), meshesAfterFirst, 'tracer mesh should stay in the scene');
for (let i = 0; i < 200; i++) {
  vfx.spawnTracer([0, 1, 0], [0, 1, -8]);
  vfx.update(0.2);
}
assert.equal(countMeshes(), meshesAfterFirst, '200 tracers must not add meshes');
console.log(`  PASS: 200 tracers -> still ${meshesAfterFirst} tracer mesh in the scene`);

console.log('\n=== 2. Sparks reuse pooled meshes ===');
const beforeSparks = countMeshes();
for (let i = 0; i < 40; i++) {
  vfx.spawnImpactSparks([0, 0.2, 0], 0xffd28a, 8);
  vfx.update(1); // past every spark TTL, so all 8 return to the pool
}
const grown = countMeshes() - beforeSparks;
assert.equal(grown, 8, `expected one burst worth of spark meshes, got ${grown}`);
console.log(`  PASS: 320 sparks -> only ${grown} spark meshes created`);

console.log('\n=== 3. Explosions never change the scene light count ===');
vfx.spawnExplosion([0, 0, 0], 4.5);
const lights = countLights();
assert.equal(lights, 2, `expected the 2-light pool, got ${lights}`);
for (let i = 0; i < 20; i++) {
  vfx.spawnExplosion([i * 0.5, 0, 0], 4.5);
  vfx.update(0.5);
}
assert.equal(countLights(), lights, 'light count must stay constant (no shader recompiles)');
console.log(`  PASS: 21 explosions -> light count stayed at ${lights}`);

console.log('\n=== 4. Every effect expires and returns to its pool ===');
vfx.update(5);
assert.equal(vfx.tracers.length, 0, 'tracers should all expire');
assert.equal(vfx.particles.length, 0, 'particles should all expire');
assert.equal(vfx.lights.length, 0, 'explosion lights should all expire');
const visibleSparks = scene.children.filter(
  (c) => c.isMesh && c.material === vfx._sparkMat && c.visible
);
assert.equal(visibleSparks.length, 0, 'pooled sparks must be hidden after expiring');
console.log('  PASS: all pools drained and every pooled mesh hidden');

console.log('\nVFX POOLING CHECKS PASSED!');
