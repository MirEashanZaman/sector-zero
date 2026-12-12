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
const ASSETS = path.join(ROOT, 'public', 'assets');
const THREE_JSM = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm');

function dummyTex() {
  return new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
}

/**
 * Reconstructs a Three.js scene graph (THREE.Bone joints, Object3D nodes,
 * MeshStandardMaterial PBR flags, and AnimationClip track target names)
 * directly from an on-disk GLB's JSON chunk for deterministic Node testing.
 */
function loadRealGlbSceneProxy(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 4).toString('utf8'), 'glTF', `${filePath}: invalid GLB`);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const jointIndices = new Set();
  for (const skin of json.skins || []) {
    for (const j of skin.joints || []) jointIndices.add(j);
  }

  const materials = (json.materials || []).map((m) => {
    const mat = new THREE.MeshStandardMaterial({ name: m.name || '' });
    if (m.normalTexture) mat.normalMap = dummyTex();
    if (m.pbrMetallicRoughness?.metallicRoughnessTexture) {
      mat.roughnessMap = dummyTex();
      mat.metalnessMap = dummyTex();
    }
    return mat;
  });

  const scene = new THREE.Group();
  const nodes = json.nodes || [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    let obj;
    if (jointIndices.has(i)) {
      obj = new THREE.Bone();
    } else if (n.mesh !== undefined) {
      const meshDef = json.meshes?.[n.mesh];
      const meshMats = [];
      for (const p of meshDef?.primitives || []) {
        if (p.material !== undefined && materials[p.material]) meshMats.push(materials[p.material]);
      }
      obj = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        meshMats.length > 1 ? meshMats : meshMats[0] || new THREE.MeshStandardMaterial()
      );
    } else {
      obj = new THREE.Object3D();
    }
    obj.name = n.name || '';
    scene.add(obj);
  }

  const animations = (json.animations || []).map((a) => {
    const tracks = [];
    for (const ch of a.channels || []) {
      const targetNode = nodes[ch.target?.node];
      const targetName = targetNode?.name;
      const prop = ch.target?.path || 'rotation';
      if (targetName) {
        tracks.push(new THREE.QuaternionKeyframeTrack(`${targetName}.${prop}`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]));
      }
    }
    return new THREE.AnimationClip(a.name || 'unnamed', 1.0, tracks);
  });

  return { scene, animations, asset: json.asset || {} };
}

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
    mat.roughnessMap = dummyTex();
    mat.normalMap = dummyTex();
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.name = extraNodeName || 'BodyMesh';
  scene.add(mesh);
  return scene;
}

console.log('=== 1. Real On-Disk Operator GLB Verification (soldier.glb & soldier_female.glb) ===');
const realMale = loadRealGlbSceneProxy(path.join(ASSETS, 'models', 'soldier.glb'));
const realFemale = loadRealGlbSceneProxy(path.join(ASSETS, 'models', 'soldier_female.glb'));

assert.equal(hasNativeLocomotionClips(realMale.animations), true, 'Real soldier.glb must have native locomotion');
assert.equal(hasNativeLocomotionClips(realFemale.animations), false, 'Real soldier_female.glb (Michelle) lacks locomotion');

const realCompat = computeClipBoneCompatibility(realFemale.scene, realMale.animations);
assert.ok(realCompat.total >= 40, `Expected >=40 animation track bones in soldier.glb, got ${realCompat.total}`);
assert.ok(realCompat.ratio >= 0.9, `Expected >=90% exact THREE.Bone match on real Mixamo pair, got ${(realCompat.ratio * 100).toFixed(1)}%`);

const realFemaleOrigAnims = realFemale.animations;
const realFemaleResolved = resolveOperatorAnimations(realFemale, realMale);
assert.equal(realFemaleResolved, realMale.animations, 'Real soldier_female.glb must borrow soldier.glb locomotion');
assert.equal(realFemale.animations, realFemaleOrigAnims, 'Borrowing must NOT mutate realFemale.animations');

const realMaleCaps = detectOperatorCapabilities(realMale);
const realFemaleCaps = detectOperatorCapabilities(realFemale);
assert.equal(realMaleCaps.isPlaceholder, true, 'Real soldier.glb must classify as placeholder');
assert.equal(realMaleCaps.hasAuthoredGear, false, 'Real soldier.glb must retain procedural gear');
assert.equal(realFemaleCaps.isPlaceholder, true, 'Real soldier_female.glb must classify as placeholder');
assert.equal(realFemaleCaps.hasAuthoredGear, false, 'Real soldier_female.glb must retain procedural gear');
assert.equal(realFemaleCaps.hasAuthoredPBR, false, 'Real soldier_female.glb placeholder must retain matte clamps');
console.log(
  `  PASS: Real Mixamo pair verified | exact THREE.Bone match=${realCompat.matched}/${realCompat.total} (${(realCompat.ratio * 100).toFixed(1)}%) | placeholder caps preserved`
);

console.log('\n=== 2. Real On-Disk Weapon GLB Verification (All 8 Weapons) ===');
const pulseReal = loadRealGlbSceneProxy(path.join(ASSETS, 'models', 'weapons', 'pulse.glb'));
const pulseCaps = detectWeaponCapabilities(pulseReal, { muzzle: null });
assert.equal(pulseCaps.isPlaceholder, false, 'pulse.glb (V8.6 Phase B AR-15 pilot) must classify as bespoke weapon');
assert.equal(pulseCaps.hasAuthoredOptics, true, 'pulse.glb (ACOG optic) must suppress procedural tacticalKit');
assert.equal(pulseCaps.hasAuthoredPBR, true, 'pulse.glb must preserve authored PBR textures');

const scarReal = loadRealGlbSceneProxy(path.join(ASSETS, 'models', 'weapons', 'scar.glb'));
const scarCaps = detectWeaponCapabilities(scarReal, { muzzle: null });
assert.equal(scarCaps.isPlaceholder, false, 'scar.glb (V8.6 Phase 3.3 FN SCAR-H) must classify as bespoke weapon');
assert.equal(scarCaps.hasAuthoredOptics, true, 'scar.glb (extras.sectorZero.hasAuthoredOptics) must suppress procedural tacticalKit');
assert.equal(scarCaps.hasAuthoredPBR, true, 'scar.glb must preserve converted metallic-roughness PBR textures');

const plasmaBuf = fs.readFileSync(path.join(ASSETS, 'models', 'weapons', 'plasma.glb'));
const plasmaJson = JSON.parse(plasmaBuf.subarray(20, 20 + plasmaBuf.readUInt32LE(12)).toString('utf8'));
assert.equal(plasmaJson.meshes?.length, 4, 'plasma.glb (V8.6 Phase 3.3 RBG-6) must retain all 4 meshes');
assert.ok(
  Math.abs((plasmaJson.nodes?.[0]?.rotation?.[1] || 0) - Math.SQRT1_2) < 0.01 &&
    Math.abs((plasmaJson.nodes?.[0]?.rotation?.[2] || 0) - Math.SQRT1_2) < 0.01,
  'plasma.glb must preserve corrected 180-degree Y-axis root rotation'
);

for (const wid of ['smg', 'shotgun', 'lmg', 'rail', 'pistol']) {
  const realWeapon = loadRealGlbSceneProxy(path.join(ASSETS, 'models', 'weapons', `${wid}.glb`));
  const caps = detectWeaponCapabilities(realWeapon, { muzzle: null });
  assert.equal(caps.isPlaceholder, true, `${wid}.glb should currently classify as placeholder`);
  assert.equal(caps.hasAuthoredOptics, false, `${wid}.glb should retain procedural tacticalKit`);
  assert.equal(caps.hasAuthoredPBR, false, `${wid}.glb has no PBR normal/roughness maps`);
}
console.log('  PASS: pulse.glb, scar.glb, and plasma.glb verified; remaining 5 Quaternius weapons preserved as placeholders');

console.log('\n=== 3. Exact Bone Matching, Prefix-Mismatch & Non-Bone Rejection ===');
const mixamoBones = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Head', 'mixamorig:LeftArm', 'mixamorig:RightArm'];
const maleClips = [makeClip('Idle', mixamoBones), makeClip('Walk', mixamoBones), makeClip('Run', mixamoBones)];
const maleMock = { scene: makeRigScene(mixamoBones, 'VanguardBodyMat'), animations: maleClips };

// Independent female native locomotion clips preserved
const femaleNativeClips = [makeClip('Female_Idle', mixamoBones), makeClip('Female_Run', mixamoBones)];
const femaleNativeGltf = { scene: makeRigScene(mixamoBones, 'Female_Uniform', true), animations: femaleNativeClips };
assert.equal(resolveOperatorAnimations(femaleNativeGltf, maleMock), femaleNativeClips);

// Prefix-mismatch MUST be rejected (mixamorig:Hips vs Hips would fail AnimationMixer binding!)
const strippedBones = ['Hips', 'Spine', 'Head', 'LeftArm', 'RightArm'];
const prefixMismatchGltf = { scene: makeRigScene(strippedBones, 'Custom_Uniform', true), animations: [makeClip('TPose', strippedBones)] };
const prefixCompat = computeClipBoneCompatibility(prefixMismatchGltf.scene, maleClips);
assert.equal(prefixCompat.matched, 0, `Prefix-stripped bones must NOT match exact track names, got ${prefixCompat.matched}`);
assert.equal(prefixCompat.ratio, 0);
assert.equal(
  resolveOperatorAnimations(prefixMismatchGltf, maleMock),
  prefixMismatchGltf.animations,
  'Prefix-mismatched rig must NOT borrow male clips'
);

// Non-bone Mesh nodes with matching names MUST NOT count as THREE.Bone joints
const nonBoneScene = new THREE.Group();
for (const bName of mixamoBones) {
  const fakeNode = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  fakeNode.name = bName;
  nonBoneScene.add(fakeNode);
}
const nonBoneCompat = computeClipBoneCompatibility(nonBoneScene, maleClips);
assert.equal(nonBoneCompat.matched, 0, 'Non-bone Mesh nodes must not be counted as THREE.Bone joints');
console.log('  PASS: Exact THREE.Bone matching verified; prefix-mismatch and non-bone nodes rejected');

console.log('\n=== 4. Bespoke Weapon & Operator Capabilities (PBR Without Optics Separated) ===');
// Bespoke PBR weapon with iron sights only (NO optic node, NO extras.hasAuthoredOptics)
const pbrIronSightWeapon = { scene: makeRigScene([], 'M4_Receiver_PBR', true, 'Receiver_Main') };
const ironCaps = detectWeaponCapabilities(pbrIronSightWeapon, { muzzle: new THREE.Object3D() });
assert.equal(ironCaps.isPlaceholder, false, 'PBR weapon is not a placeholder');
assert.equal(ironCaps.hasAuthoredPBR, true, 'PBR maps detected');
assert.equal(ironCaps.hasAuthoredOptics, false, 'PBR maps alone must NOT imply authored optics');
assert.equal(ironCaps.hasMuzzleNode, true);

// Bespoke PBR weapon WITH optic node
const pbrOpticWeapon = { scene: makeRigScene([], 'SCAR_Receiver_PBR', true, 'EOTech_Holo_Sight') };
const opticCaps = detectWeaponCapabilities(pbrOpticWeapon, { muzzle: null });
assert.equal(opticCaps.hasAuthoredPBR, true);
assert.equal(opticCaps.hasAuthoredOptics, true);

// Bespoke weapon WITH explicit metadata override
const metaOpticWeapon = {
  scene: makeRigScene([], 'Custom_Mat', false, 'Receiver'),
  asset: { extras: { sectorZero: { hasAuthoredOptics: true } } },
};
assert.equal(detectWeaponCapabilities(metaOpticWeapon).hasAuthoredOptics, true);

// Bespoke operator with authored gear
const bespokeOpGltf = {
  scene: makeRigScene(mixamoBones, 'SpecOps_Fabric', true, 'Tactical_Helmet_Mesh'),
  asset: { extras: { sectorZero: { hasAuthoredGear: true } } },
};
const bespokeOpCaps = detectOperatorCapabilities(bespokeOpGltf);
assert.equal(bespokeOpCaps.isPlaceholder, false);
assert.equal(bespokeOpCaps.hasAuthoredGear, true);
assert.equal(bespokeOpCaps.hasAuthoredPBR, true);
console.log('  PASS: PBR-without-optics separation and bespoke operator/weapon capabilities verified');

console.log('\n=== 5. Map-Aware PBR & Narrowed Tint Exclusions ===');
const pbrMat = new THREE.MeshStandardMaterial({ name: 'Uniform_Fabric', roughnessMap: dummyTex() });
const flatMat = new THREE.MeshStandardMaterial({ name: 'Flat_Placeholder' });
assert.equal(shouldPreserveAuthoredPBR(pbrMat, false), true);
assert.equal(shouldPreserveAuthoredPBR(pbrMat, true), false);
assert.equal(shouldPreserveAuthoredPBR(flatMat, false), false);

assert.equal(isSkinTintExcludedMaterial({ name: 'Operator_Face_Skin' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Eye_Cornea' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Vanguard_VisorMat' }), true);
assert.equal(isSkinTintExcludedMaterial({ name: 'Head_Helmet_Cloth' }), false, 'Helmet cloth should remain tintable');
assert.equal(isSkinTintExcludedMaterial({ name: 'Uniform_Cloth' }), false);

assert.equal(isWeaponCamoExcludedMaterial({ name: 'Optic_Glass_Lens' }), true);
assert.equal(isWeaponCamoExcludedMaterial({ name: 'Bolt_Chrome' }), true);
assert.equal(isWeaponCamoExcludedMaterial({ name: 'Receiver_Polymer' }), false);
console.log('  PASS: Map-aware PBR preservation and narrowed tint exclusions verified');

console.log('\n=== 6. Bundled Three.js 0.187.0 Decoder Availability (On-Disk vs. Runtime) ===');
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
  assert.ok(fs.existsSync(path.join(THREE_JSM, rel)), `Missing bundled Three.js decoder file: ${rel}`);
}
console.log('  PASS: Meshopt (runtime active) + Draco/KTX2 (on-disk bundled, 0 added deps) verified');

console.log('\nALL V8.6 P0.1 REAL-ASSET & PIPELINE ACCEPTANCE TESTS PASSED!');
