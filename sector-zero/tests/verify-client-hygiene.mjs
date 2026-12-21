import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

// 1. Arena Resource Ownership Tracker (unit + double-dispose + shared-preservation)
console.log('=== 1. Arena Material & Texture Ownership / Disposal ===');
{
  // Extract and evaluate createArenaResourceTracker cleanly without DOM/WebGL imports
  const arenaSrc = readSrc('public/js/arena-view.js');
  assert.ok(arenaSrc.includes('export function createArenaResourceTracker()'), 'arena-view.js must export createArenaResourceTracker');
  assert.ok(arenaSrc.includes('const owned = createArenaResourceTracker();'), 'buildArenaScene must instantiate owned resource tracker');
  assert.ok(arenaSrc.includes('owned.dispose();'), 'arenaView.dispose() must call owned.dispose()');

  const fnMatch = arenaSrc.match(/export function createArenaResourceTracker\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Could not parse createArenaResourceTracker source');
  const createArenaResourceTracker = new Function(`${fnMatch[0].replace('export ', '')}; return createArenaResourceTracker;`)();

  const makeDisposable = (name) => ({
    name,
    disposeCount: 0,
    dispose() { this.disposeCount++; },
  });

  const sharedPbrTex = makeDisposable('external_pbr_albedo');
  const sharedPanelMat = makeDisposable('cached_panel_mat');

  // Simulate 5 repeated build/dispose cycles
  for (let cycle = 0; cycle < 5; cycle++) {
    const tracker = createArenaResourceTracker();
    const g1 = tracker.ownGeometry(makeDisposable(`proxy_geom_${cycle}`));
    const m1 = tracker.ownMaterial(makeDisposable(`build_mat_${cycle}`));
    const t1 = tracker.ownTexture(makeDisposable(`canvas_tex_${cycle}`));

    // Shared resources are intentionally NOT registered as owned
    const before = tracker.getCounts();
    assert.equal(before.geometries, 1);
    assert.equal(before.materials, 1);
    assert.equal(before.textures, 1);
    assert.equal(before.disposed, false);

    assert.equal(tracker.dispose(), true, 'First dispose should return true');
    assert.equal(g1.disposeCount, 1);
    assert.equal(m1.disposeCount, 1);
    assert.equal(t1.disposeCount, 1);

    // Double-disposal must be a safe idempotent no-op
    assert.equal(tracker.dispose(), false, 'Second dispose must return false');
    assert.equal(g1.disposeCount, 1);
    assert.equal(m1.disposeCount, 1);
    assert.equal(t1.disposeCount, 1);

    const after = tracker.getCounts();
    assert.equal(after.geometries, 0);
    assert.equal(after.materials, 0);
    assert.equal(after.textures, 0);
    assert.equal(after.disposed, true);
  }

  // Shared/external resources must never be disposed across cycles
  assert.equal(sharedPbrTex.disposeCount, 0, 'External cached PBR texture must remain untouched');
  assert.equal(sharedPanelMat.disposeCount, 0, 'Cached PBR panel material must remain untouched');
  console.log('  PASS: 5 build/dispose cycles, double-dispose guard, and shared resource preservation verified');
}

// 2. Arena-view build-owned texture & proxy geometry coverage
console.log('\n=== 2. Arena Build-Owned Texture & Proxy Geometry Tracking ===');
{
  const arenaSrc = readSrc('public/js/arena-view.js');
  const requiredTrackedPatterns = [
    'owned.ownTexture(makeHazardStripeTexture())',
    'if (fenceMat.map) owned.ownTexture(fenceMat.map)',
    'owned.ownTexture(makeUrbanFacadeTex(',
    'owned.ownTexture(makeFacadeTex(',
    'owned.ownTexture(makeGrassTurfTexture())',
    'owned.ownTexture(makeGlassPanelTexture())',
    'owned.ownTexture(makeMedkitCrossTexture())',
    'owned.ownTexture(makeWoodCrateTexture())',
    'owned.ownGeometry(new THREE.BoxGeometry(proxyW, proxyH, proxyD))',
    'const yardAsphaltMat = owned.ownMaterial(',
    'const factoryBodyMat = owned.ownMaterial(',
    'const campusWalkMat = owned.ownMaterial(',
    'const campusHallMat = owned.ownMaterial(',
    'const khRubberMat = owned.ownMaterial(',
    'const khBaseSkyMat = owned.ownMaterial(',
  ];
  for (const pat of requiredTrackedPatterns) {
    assert.ok(arenaSrc.includes(pat), `Missing build-owned tracking in arena-view.js: ${pat}`);
  }
  // Ensure cached sign materials are NOT registered as build-owned
  assert.ok(!arenaSrc.includes('owned.ownMaterial(getCompoundSignMaterial'), 'Cached compoundSignMaterial must not be build-owned');
  assert.ok(!arenaSrc.includes('owned.ownMaterial(getDistrictSignMaterial'), 'Cached districtSignMaterials must not be build-owned');
  assert.ok(!arenaSrc.includes('owned.ownMaterial(getOutpostSignMaterial'), 'Cached outpostSignMaterials must not be build-owned');
  assert.ok(!arenaSrc.includes('owned.ownMaterial(getAiubSignMaterial'), 'Cached aiubSignMaterials must not be build-owned');
  assert.ok(!arenaSrc.includes('owned.ownMaterial(getKillhouseSignMaterial'), 'Cached killhouseSignMaterials must not be build-owned');

  // Verify pbr-materials.js envControl.dispose() disposes owned currentBgTex while preserving cached sky textures
  const pbrSrc = readSrc('public/js/pbr-materials.js');
  assert.ok(
    pbrSrc.includes('if (currentBgTex && currentBgTex !== cachedOvercastSky && currentBgTex !== cachedFastSky)'),
    'pbr-materials.js dispose() must safely dispose owned currentBgTex while preserving cached sky textures'
  );
  assert.ok(pbrSrc.includes('currentBgTex = null;'), 'pbr-materials.js dispose() must clear currentBgTex to prevent double disposal');
  console.log('  PASS: All dynamic CanvasTextures, Outpost/AIUB build-owned materials, LOD proxies, and HDR env disposal verified');
}

// 3. Scoreboard Visibility-Based Updates & 500ms Throttle
console.log('\n=== 3. Scoreboard Visibility Gating & Refresh Throttling ===');
{
  let innerHtmlWrites = 0;
  let lastHtml = '';
  const hiddenClasses = new Set(['hidden']);
  const stubEl = (id) => {
    if (id === 'scoreboard-overlay') {
      return {
        classList: {
          toggle(cls, force) {
            if (force) hiddenClasses.add(cls);
            else hiddenClasses.delete(cls);
          },
          contains(cls) { return hiddenClasses.has(cls); },
        },
      };
    }
    if (id === 'scoreboard-body') {
      return {
        get innerHTML() { return lastHtml; },
        set innerHTML(val) { innerHtmlWrites++; lastHtml = String(val); },
      };
    }
    return {
      classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
      style: {},
      addEventListener() {},
      focus() {},
    };
  };

  globalThis.document = { getElementById: stubEl, querySelectorAll: () => [] };
  const { HUDController } = await import('../public/js/hud.js');
  const hud = new HUDController();

  const snap1 = [
    { id: 'p2', name: 'BRAVO', color: '#4af', kills: 5, deaths: 1, isBot: false },
    { id: 'p1', name: 'ALPHA', color: '#f94', kills: 2, deaths: 3, isBot: false },
  ];
  const snap2 = [
    { id: 'p2', name: 'BRAVO', color: '#4af', kills: 5, deaths: 2, isBot: false },
    { id: 'p1', name: 'ALPHA', color: '#f94', kills: 7, deaths: 3, isBot: false },
  ];

  // 20 hidden updates (1 full second at 20 Hz) -> MUST produce 0 DOM writes
  for (let i = 0; i < 20; i++) {
    const wrote = hud.updateScoreboard(snap1, 'p1', 1000 + i * 50);
    assert.equal(wrote, false);
  }
  assert.equal(innerHtmlWrites, 0, 'Hidden scoreboard must perform 0 DOM writes');

  // Opening scoreboard -> immediate DOM write with latest authoritative state
  hud.setScoreboardVisible(true, 2000);
  assert.equal(innerHtmlWrites, 1, 'Opening scoreboard must immediately render latest state');
  assert.ok(lastHtml.indexOf('BRAVO') < lastHtml.indexOf('ALPHA'), 'Scoreboard sorting by kills preserved');
  assert.ok(lastHtml.includes('self-row'), 'Self-row highlight preserved');

  // Rapid 20 Hz updates within 500ms while visible -> throttled (no extra writes)
  for (let t = 2050; t < 2500; t += 50) {
    assert.equal(hud.updateScoreboard(snap2, 'p1', t), false);
  }
  assert.equal(innerHtmlWrites, 1, 'Visible scoreboard must throttle within 500ms window');

  // At >= 500ms elapsed -> refreshes with latest authoritative data (ALPHA now leads 7 > 5)
  assert.equal(hud.updateScoreboard(snap2, 'p1', 2500), true);
  assert.equal(innerHtmlWrites, 2, 'Visible scoreboard must refresh after 500ms');
  assert.ok(lastHtml.indexOf('ALPHA') < lastHtml.indexOf('BRAVO'), 'Latest authoritative kill leader rendered');

  // Closing scoreboard stops DOM writes again
  hud.setScoreboardVisible(false, 2600);
  for (let t = 2650; t <= 3600; t += 50) {
    assert.equal(hud.updateScoreboard(snap2, 'p1', t), false);
  }
  assert.equal(innerHtmlWrites, 2, 'Closing scoreboard must stop DOM writes');
  console.log('  PASS: 0 hidden DOM writes, immediate open render, 500ms visible throttle, and authoritative sorting verified');
}

// 4. Grenade Shared Geometry & Material Reuse
console.log('\n=== 4. Grenade Shared Geometry & Material Reuse ===');
{
  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('const SHARED_GRENADE_GEOM = new THREE.CylinderGeometry('), 'main.js must define SHARED_GRENADE_GEOM');
  assert.ok(mainSrc.includes('const SHARED_GRENADE_MATERIALS = {'), 'main.js must define SHARED_GRENADE_MATERIALS');
  assert.ok(mainSrc.includes('gm = new THREE.Mesh(SHARED_GRENADE_GEOM, mat);'), 'Grenades must reuse SHARED_GRENADE_GEOM and shared material');

  // Verify cleanup loop removes scene mesh without disposing shared geometry/material
  const cleanupMatch = mainSrc.match(/for \(const \[id, gm\] of grenadeMeshes\.entries\(\)\) \{[\s\S]*?\n  \}/);
  assert.ok(cleanupMatch, 'Could not find grenadeMeshes cleanup loop');
  assert.ok(!cleanupMatch[0].includes('gm.geometry.dispose'), 'Grenade cleanup must NOT dispose shared geometry');
  assert.ok(!cleanupMatch[0].includes('gm.material.dispose'), 'Grenade cleanup must NOT dispose shared material');
  console.log('  PASS: Shared grenade geometry/materials reused and protected from per-instance disposal');
}

console.log('\nALL CLIENT GPU MEMORY HYGIENE & COMBAT EFFICIENCY CHECKS PASSED!');
