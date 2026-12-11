import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  SUPPORTED_GLB_FORMATS,
  hasNativeLocomotionClips,
  computeClipBoneCompatibility,
  resolveOperatorAnimations,
  detectOperatorCapabilities,
  detectWeaponCapabilities,
  shouldPreserveAuthoredPBR,
  isSkinTintExcludedMaterial,
  isWeaponCamoExcludedMaterial,
} from '../public/js/asset-pipeline.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const THREE_JSM = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm');

function makeClip(name, boneNames) {
  const tracks = boneNames.map(
    (b) => new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])
  );
  return new THREE.AnimationClip(name, 1.0, tracks);
}

function makeRigScene(boneNames, matName = 'Operator_Cloth', pbr = false, extraNodeName = null) {
  const scene = new THREE.Group();
  for (const bName of boneNames) {
    const bone = new THREE.Bone();
    bone.name = bName;
    scene.add(bone);
  }
  const mat = new THREE.MeshStandardMaterial({ name: matName, roughness: 0.45, metalness: 0.6 });
  if (pbr) {
    mat.roughnessMap = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    mat.normalMap = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.name = extraNodeName || 'BodyMesh';
  scene.add(mesh);
  return scene;
}

console.log('=== 1. Operator Animation Compatibility & Non-Overwrite ===');
const mixamoBones = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Head', 'mixamorig:LeftArm', 'mixamorig:RightArm'];
const maleClips = [makeClip('Idle', mixamoBones), makeClip('Walk', mixamoBones), makeClip('Run', mixamoBones)];
const maleGltf = { scene: makeRigScene(mixamoBones, 'VanguardBodyMat'), animations: maleClips };

// Case A: Bespoke female operator with its own locomotion clips
const femaleNativeClips = [makeClip('Female_Idle', mixamoBones), makeClip('Female_Run', mixamoBones)];
const femaleNativeGltf = { scene: makeRigScene(mixamoBones, 'Female_Uniform', true), animations: femaleNativeClips };
const resolvedNative = resolveOperatorAnimations(femaleNativeGltf, maleGltf);
assert.equal(resolvedNative, femaleNativeClips, 'Native female locomotion clips must be preserved');
assert.equal(femaleNativeGltf.animations, femaleNativeClips, 'Cached female animations must not be mutated');
console.log('  PASS: Independent female native locomotion clips preserved without overwrite');

// Case B: Placeholder female (Michelle-like: SambaDance + TPose) with compatible bones
const femalePlaceholderClips = [makeClip('SambaDance', mixamoBones), makeClip('TPose', mixamoBones)];
const femalePlaceholderGltf = { scene: makeRigScene(mixamoBones, 'Ch03_Body', true), animations: femalePlaceholderClips };
assert.equal(hasNativeLocomotionClips(femalePlaceholderClips), false, 'SambaDance/TPose must not count as native locomotion');
const resolvedFallback = resolveOperatorAnimations(femalePlaceholderGltf, maleGltf);
assert.equal(resolvedFallback, maleClips, 'Compatible placeholder female should safely borrow male locomotion');
assert.equal(femalePlaceholderGltf.animations, femalePlaceholderClips, 'Borrowing must not mutate cached female.animations');
console.log('  PASS: Placeholder female safely borrows compatible male locomotion without mutation');

// Case C: Incompatible skeleton (< 80% bone overlap) must NOT borrow male clips
const customBones = ['root_pelvis_x', 'torso_a', 'skull_b', 'wing_l', 'wing_r'];
const incompatibleFemaleGltf = { scene: makeRigScene(customBones, 'Custom_Uniform'), animations: [makeClip('TPose', customBones)] };
const compat = computeClipBoneCompatibility(incompatibleFemaleGltf.scene, maleClips);
assert.ok(compat.ratio < 0.8, `Expected low bone overlap, got ${compat.ratio}`);
const resolvedIncompat = resolveOperatorAnimations(incompatibleFemaleGltf, maleGltf);
assert.equal(resolvedIncompat, incompatibleFemaleGltf.animations, 'Incompatible rig must not blindly borrow male clips');
console.log(`  PASS: Incompatible rig rejected (${compat.matched}/${compat.total} bones matched)`);

console.log('\n=== 2. Authored-Equipment Capability Detection ===');
const placeholderOpCaps = detectOperatorCapabilities(maleGltf);
assert.equal(placeholderOpCaps.isPlaceholder, true);
assert.equal(placeholderOpCaps.hasAuthoredGear, false);

const femalePlaceholderCaps = detectOperatorCapabilities(femalePlaceholderGltf);
assert.equal(femalePlaceholderCaps.isPlaceholder, true);
assert.equal(femalePlaceholderCaps.hasAuthoredGear, false);
assert.equal(femalePlaceholderCaps.hasAuthoredPBR, false);

const bespokeOpGltf = {
  scene: makeRigScene(mixamoBones, 'SpecOps_Fabric', true, 'Tactical_Helmet_Mesh'),
  asset: { extras: { sectorZero: { hasAuthoredGear: true } } },
};
const bespokeOpCaps = detectOperatorCapabilities(bespokeOpGltf);
assert.equal(bespokeOpCaps.isPlaceholder, false);
assert.equal(bespokeOpCaps.hasAuthoredGear, true);
assert.equal(bespokeOpCaps.hasAuthoredPBR, true);
console.log('  PASS: Operator capability detection distinguishes Mixamo placeholders vs. bespoke operators');

const placeholderWeaponGltf = { scene: makeRigScene([], 'MainDark', false, 'RifleBody') };
const placeholderWeaponCaps = detectWeaponCapabilities(placeholderWeaponGltf, { muzzle: null });
assert.equal(placeholderWeaponCaps.isPlaceholder, true);
assert.equal(placeholderWeaponCaps.hasAuthoredOptics, false);

const bespokeWeaponGltf = { scene: makeRigScene([], 'M4_Receiver_PBR', true, 'Holo_Optic_Mesh') };
const bespokeWeaponCaps = detectWeaponCapabilities(bespokeWeaponGltf, { muzzle: new THREE.Object3D() });
assert.equal(bespokeWeaponCaps.isPlaceholder, false);
assert.equal(bespokeWeaponCaps.hasAuthoredOptics, true);
assert.equal(bespokeWeaponCaps.hasAuthoredPBR, true);
assert.equal(bespokeWeaponCaps.hasMuzzleNode, true);
console.log('  PASS: Weapon capability detection distinguishes Quaternius placeholders vs. bespoke PBR weapons');

console.log('\n=== 3. Map-Aware PBR & Tint Exclusions ===');
const pbrMat = new THREE.MeshStandardMaterial({
  name: 'Uniform_Fabric',
  roughnessMap: new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1),
});
const flatMat = new THREE.MeshStandardMaterial({ name: 'Flat_Placeholder' });
assert.equal(shouldPreserveAuthoredPBR(pbrMat, false), true, 'Authored roughnessMap material should be preserved');
assert.equal(shouldPreserveAuthoredPBR(pbrMat, true), false, 'Placeholder material retains existing safety clamps');
assert.equal(shouldPreserveAuthoredPBR(flatMat, false), false, 'Untextured material retains safety clamps');

assert.equal(isSkinTintExcludedMaterial({ name: 'Operator_Face_Skin' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Eye_Cornea' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Vanguard_VisorMat' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Uniform_Cloth' }), false);

assert.equal(isWeaponCamoExcludedMaterial({ name: 'Optic_Glass_Lens' }), true);
assert.equal(isWeaponCamoExcludedMaterial({ name: 'Bolt_Chrome' }), true);
assert.equal(isWeaponCamoExcludedMaterial({ name: 'Receiver_Polymer' }), false);
console.log('  PASS: Map-aware PBR preservation and skin/optic tint exclusions verified');

console.log('\n=== 4. Bundled Three.js 0.187.0 Decoder Availability (Zero Extra Deps) ===');
assert.ok(SUPPORTED_GLB_FORMATS.activeDecoders.includes('EXT_meshopt_compression'));
assert.ok(SUPPORTED_GLB_FORMATS.bundledOptionalDecoders.KHR_draco_mesh_compression);
assert.ok(SUPPORTED_GLB_FORMATS.bundledOptionalDecoders.KHR_texture_basisu);

const decoderFiles = [
  'libs/meshopt_decoder.module.js',
  'loaders/DRACOLoader.js',
  'libs/draco/gltf/draco_decoder.wasm',
  'loaders/KTX2Loader.js',
  'libs/basis/basis_transcoder.wasm',
];
for (const rel of decoderFiles) {
  const full = path.join(THREE_JSM, rel);
  assert.ok(fs.existsSync(full), `Missing bundled Three.js decoder file: ${rel}`);
}
console.log('  PASS: Meshopt, Draco, and KTX2/Basis decoders verified inside node_modules/three (0 added deps)');

console.log('\nALL V8.6 P0 PIPELINE ACCEPTANCE TESTS PASSED!');
