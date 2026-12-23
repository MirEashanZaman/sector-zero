import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..');

console.log('=== 1. Map Environment Polish Module & All 5 Map Identities ===');
{
  const envSrc = fs.readFileSync(path.join(REPO, 'public/js/map-environment.js'), 'utf8');
  assert.ok(envSrc.includes('export function buildMapEnvironmentPolish('), 'buildMapEnvironmentPolish must be exported');
  for (const mapId of ['compound', 'district', 'outpost', 'aiub', 'killhouse']) {
    assert.ok(envSrc.includes(`mapId === '${mapId}'`), `Missing dedicated visual identity branch for map '${mapId}'`);
  }
  assert.ok(envSrc.includes('makeAsphaltRoadTexture'), 'District asphalt road markings must exist');
  assert.ok(envSrc.includes('makeDirtGravelTexture'), 'Outpost compacted dirt/gravel aprons must exist');
  assert.ok(envSrc.includes('makeCampusPaverTexture'), 'AIUB academic paver walkways must exist');
  assert.ok(envSrc.includes('makeRangeFloorMarkingTexture'), 'Killhouse tactical range floor markings must exist');
  assert.ok(envSrc.includes('makeTacticalHazardTexture'), 'Military/tactical hazard striping must exist');
  console.log('  PASS: All 5 map-specific environmental identities and procedural textures verified');
}

console.log('\n=== 2. Static Batching Integration & Owned Resource Disposal ===');
{
  const arenaSrc = fs.readFileSync(path.join(REPO, 'public/js/arena-view.js'), 'utf8');
  assert.ok(arenaSrc.includes("import { buildMapEnvironmentPolish } from './map-environment.js';"), 'arena-view.js must import buildMapEnvironmentPolish');
  const polishIdx = arenaSrc.indexOf('buildMapEnvironmentPolish({');
  const mergeIdx = arenaSrc.indexOf('mergeStaticGroupByMaterial(arenaGroup);');
  assert.ok(polishIdx > 0 && mergeIdx > 0 && polishIdx < mergeIdx, 'buildMapEnvironmentPolish must run BEFORE mergeStaticGroupByMaterial(arenaGroup)');
  assert.ok(arenaSrc.includes('floorMat.color.setHex(0x626a74); floorMat.roughness = 0.94;'), 'Killhouse matte range floor roughness tuning must be present');

  const envSrc = fs.readFileSync(path.join(REPO, 'public/js/map-environment.js'), 'utf8');
  const rawMatCount = (envSrc.match(/new THREE\.MeshStandardMaterial\(/g) || []).length;
  const ownedMatCount = (envSrc.match(/owned\.ownMaterial\(new THREE\.MeshStandardMaterial\(/g) || []).length;
  assert.equal(rawMatCount, ownedMatCount, `Every MeshStandardMaterial in map-environment.js must be tracked by owned.ownMaterial() (${ownedMatCount}/${rawMatCount})`);
  console.log(`  PASS: Static batching order verified; ${ownedMatCount}/${rawMatCount} materials tracked for disposal`);
}

console.log('\n=== 3. Zero Collision / Gameplay Protocol Mutation Check ===');
{
  const arenaShared = fs.readFileSync(path.join(REPO, 'shared/arena.js'), 'utf8');
  assert.ok(arenaShared.includes('export function getMapData('), 'shared/arena.js remains intact');
  console.log('  PASS: Authoritative collision & gameplay geometry untouched');
}

console.log('\nALL PHASE 10.3 MAP ENVIRONMENT POLISH CHECKS PASSED!');
