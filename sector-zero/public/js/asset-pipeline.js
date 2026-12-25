import * as THREE from 'three';

export const ASSET_VERSION = 'v8.6-p8.3';

export function canonicalAssetUrl(url) {
  if (typeof url !== 'string' || !url) return url;
  const hashIdx = url.indexOf('#');
  const withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const qIdx = withoutHash.indexOf('?');
  return qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
}

export function versionedAssetUrl(url, version = ASSET_VERSION) {
  if (typeof url !== 'string' || !url || !version) return url;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return url;
  if (!url.startsWith('/assets/')) return url;

  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const qIdx = withoutHash.indexOf('?');
  const basePath = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const rawQuery = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '';
  const params = new URLSearchParams(rawQuery);
  if (params.has('v')) return url;
  params.set('v', version);
  return `${basePath}?${params.toString()}${hash}`;
}

export function createSceneReadinessTracker({ expectedProps = 0, iblRequired = false } = {}) {
  let safeExpected = Math.max(0, Math.floor(Number(expectedProps) || 0));
  const needIbl = Boolean(iblRequired);
  const settledPropNames = new Set();
  const attachedPropNames = new Set();
  let iblSettled = !needIbl;
  let disposed = false;

  return {
    setExpectedProps(count) {
      if (disposed) return false;
      safeExpected = Math.max(0, Math.floor(Number(count) || 0));
      return true;
    },
    markPropSettled(propName, attached = true) {
      if (disposed || !propName) return false;
      settledPropNames.add(propName);
      if (attached) attachedPropNames.add(propName);
      return true;
    },
    markIblSettled() {
      if (disposed) return false;
      iblSettled = true;
      return true;
    },
    dispose() {
      disposed = true;
    },
    isReady() {
      if (disposed) return false;
      return settledPropNames.size >= safeExpected && (!needIbl || iblSettled);
    },
    getStatus() {
      return {
        ready: !disposed && settledPropNames.size >= safeExpected && (!needIbl || iblSettled),
        disposed,
        expectedProps: safeExpected,
        settledProps: settledPropNames.size,
        attachedProps: attachedPropNames.size,
        iblRequired: needIbl,
        iblSettled,
      };
    },
  };
}

let sharedLoader = null;
let sharedLoaderPromise = null;
let sharedKtx2Loader = null;
let sharedKtx2Promise = null;
let ktx2Supported = false;
let skeletonUtilsMod = null;
let sharedTexLoader = null;
let assetQualityTier = 'medium';
const gltfCache = new Map();
const pendingCache = new Map();
const texCache = new Map();

export function setAssetQualityTier(tier) {
  assetQualityTier = ['ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic'].includes(tier) ? tier : 'medium';
}

export function getAssetQualityTier() {
  return assetQualityTier;
}

function isLowAssetTier() {
  return assetQualityTier === 'low' || assetQualityTier === 'ultra_low';
}

export async function getAssetKtx2Loader(renderer) {
  if (sharedKtx2Loader) return sharedKtx2Loader;
  if (!renderer) return null;
  if (!sharedKtx2Promise) {
    sharedKtx2Promise = import('three/addons/loaders/KTX2Loader.js')
      .then(({ KTX2Loader }) => {
        const loader = new KTX2Loader();
        loader.setTranscoderPath('/vendor/three/addons/libs/basis/');
        loader.detectSupport(renderer);
        sharedKtx2Loader = loader;
        ktx2Supported = true;
        return loader;
      })
      .catch(() => {
        ktx2Supported = false;
        return null;
      });
  }
  return sharedKtx2Promise;
}

export function initKtx2Support(renderer) {
  return getAssetKtx2Loader(renderer);
}

export function getTexturePipelineTelemetry() {
  return {
    ktx2Ready: ktx2Supported,
    cachedTextures: texCache.size,
    assetQualityTier,
  };
}

export async function getAssetGltfLoader() {
  if (sharedLoader) return sharedLoader;
  if (!sharedLoaderPromise) {
    sharedLoaderPromise = Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
      import('three/addons/utils/SkeletonUtils.js'),
    ]).then(([{ GLTFLoader }, { MeshoptDecoder }, skelUtils]) => {
      skeletonUtilsMod = skelUtils;
      sharedLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      return sharedLoader;
    });
  }
  return sharedLoaderPromise;
}

export async function loadOptionalGltf(url) {
  const cacheKey = canonicalAssetUrl(url);
  if (gltfCache.has(cacheKey)) return gltfCache.get(cacheKey);
  if (pendingCache.has(cacheKey)) return pendingCache.get(cacheKey);

  const requestUrl = versionedAssetUrl(url);
  const p = getAssetGltfLoader()
    .then((loader) => loader.loadAsync(requestUrl))
    .then((gltf) => {
      gltfCache.set(cacheKey, gltf || null);
      pendingCache.delete(cacheKey);
      return gltf || null;
    })
    .catch(() => {
      gltfCache.set(cacheKey, null);
      pendingCache.delete(cacheKey);
      return null;
    });

  pendingCache.set(cacheKey, p);
  return p;
}

export const SUPPORTED_GLB_FORMATS = Object.freeze({
  activeDecoders: Object.freeze(['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp']),
  bundledOptionalDecoders: Object.freeze({
    KHR_draco_mesh_compression: '/vendor/three/examples/jsm/libs/draco/gltf/',
    KHR_texture_basisu: '/vendor/three/examples/jsm/libs/basis/',
  }),
  notes: 'Meshopt + WebP are wired by default. Draco and KTX2/Basis are bundled in Three.js 0.187.0 (/vendor/three/) with zero extra npm dependencies if needed by incoming V8.6 GLBs.',
});

const PLACEHOLDER_OPERATOR_MATS = new Set(['VanguardBodyMat', 'Vanguard_VisorMat', 'Ch03_Body']);
const SKIN_TINT_EXCLUDE_RE = /(skin|face|eye|hair|teeth|glass|lens|visor|metal|steel|gun|weapon)/i;
const WEAPON_CAMO_EXCLUDE_RE = /(glass|lens|optic|reticle|chrome|brass|laser|led)/i;
const AUTHORED_GEAR_NODE_RE = /(vest|plate_carrier|helmet|backpack|pouch|radio|rig_gear|tactical_gear)/i;
const AUTHORED_OPTIC_NODE_RE = /(optic|scope|holo|reddot|sight|foregrip|peq|laser)/i;

function findMatchingClip(clips, patterns) {
  for (const pat of patterns) {
    const re = new RegExp(pat, 'i');
    const found = clips.find((c) => re.test(c.name));
    if (found) return found;
  }
  return null;
}

export function hasNativeLocomotionClips(clips) {
  if (!Array.isArray(clips) || clips.length === 0) return false;
  const hasIdle = Boolean(findMatchingClip(clips, ['idle_gun_pointing', 'idle_gun', 'rifle_idle', 'idle', 'stand']));
  const hasMove = Boolean(findMatchingClip(clips, ['run_shoot', 'run', 'sprint', 'walk', 'jog']));
  return hasIdle && hasMove;
}

export function computeClipBoneCompatibility(scene, clips) {
  if (!scene || !Array.isArray(clips) || clips.length === 0) {
    return { matched: 0, total: 0, ratio: 0 };
  }
  const exactBoneNames = new Set();
  scene.traverse((o) => {
    if (!o.isBone || !o.name) return;
    exactBoneNames.add(o.name);
  });
  const targetBones = new Set();
  for (const clip of clips) {
    for (const tr of clip?.tracks || []) {
      const nodeName = String(tr.name || '').split('.')[0];
      if (nodeName) targetBones.add(nodeName);
    }
  }
  if (targetBones.size === 0) return { matched: 0, total: 0, ratio: 0 };
  let matched = 0;
  for (const name of targetBones) {
    if (exactBoneNames.has(name)) matched++;
  }
  return { matched, total: targetBones.size, ratio: matched / targetBones.size };
}

const retargetedClipCache = new WeakMap();

function findHipsNode(scene) {
  let found = null;
  scene?.traverse((o) => {
    if (!found && o.isBone && /hips$/i.test(o.name || '')) found = o;
  });
  return found;
}

function retargetFallbackClipsForParent(targetGltf, fallbackGltf, fallbackClips) {
  if (!targetGltf?.scene || !fallbackGltf?.scene) return fallbackClips;
  if (retargetedClipCache.has(targetGltf)) return retargetedClipCache.get(targetGltf);

  const targetHips = findHipsNode(targetGltf.scene);
  const sourceHips = findHipsNode(fallbackGltf.scene);
  if (!targetHips?.parent || !sourceHips?.parent) return fallbackClips;

  targetGltf.scene.updateMatrixWorld(true);
  fallbackGltf.scene.updateMatrixWorld(true);
  const targetParentQ = new THREE.Quaternion();
  const sourceParentQ = new THREE.Quaternion();
  targetHips.parent.getWorldQuaternion(targetParentQ);
  sourceHips.parent.getWorldQuaternion(sourceParentQ);
  const deltaQ = targetParentQ.clone().invert().multiply(sourceParentQ);

  if (Math.abs(deltaQ.w) > 0.9999) {
    retargetedClipCache.set(targetGltf, fallbackClips);
    return fallbackClips;
  }

  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const retargeted = fallbackClips.map((clip) => {
    const cloned = clip.clone();
    cloned.tracks = cloned.tracks.map((tr) => {
      if (/hips\.position$/i.test(tr.name)) {
        const nextTr = tr.clone();
        const vals = new Float32Array(nextTr.values);
        for (let i = 0; i < vals.length; i += 3) {
          tmpV.set(vals[i], vals[i + 1], vals[i + 2]).applyQuaternion(deltaQ);
          vals[i] = tmpV.x;
          vals[i + 1] = tmpV.y;
          vals[i + 2] = tmpV.z;
        }
        nextTr.values = vals;
        return nextTr;
      }
      if (/hips\.quaternion$/i.test(tr.name)) {
        const nextTr = tr.clone();
        const vals = new Float32Array(nextTr.values);
        for (let i = 0; i < vals.length; i += 4) {
          tmpQ.set(vals[i], vals[i + 1], vals[i + 2], vals[i + 3]).premultiply(deltaQ);
          vals[i] = tmpQ.x;
          vals[i + 1] = tmpQ.y;
          vals[i + 2] = tmpQ.z;
          vals[i + 3] = tmpQ.w;
        }
        nextTr.values = vals;
        return nextTr;
      }
      return tr;
    });
    return cloned;
  });

  retargetedClipCache.set(targetGltf, retargeted);
  return retargeted;
}

export function resolveOperatorAnimations(targetGltf, fallbackGltf = null, minOverlapRatio = 0.8) {
  if (!targetGltf) return [];
  const nativeClips = Array.isArray(targetGltf.animations) ? targetGltf.animations : [];
  if (hasNativeLocomotionClips(nativeClips)) {
    return nativeClips;
  }
  const fallbackClips = Array.isArray(fallbackGltf?.animations) ? fallbackGltf.animations : [];
  if (fallbackClips.length > 0 && hasNativeLocomotionClips(fallbackClips)) {
    const compat = computeClipBoneCompatibility(targetGltf.scene, fallbackClips);
    if (compat.total > 0 && compat.ratio >= minOverlapRatio) {
      return retargetFallbackClipsForParent(targetGltf, fallbackGltf, fallbackClips);
    }
  }
  return nativeClips;
}

export function shouldPreserveAuthoredPBR(material, isPlaceholder = false) {
  if (isPlaceholder || !material) return false;
  return Boolean(material.roughnessMap || material.metalnessMap);
}

export function isSkinTintExcludedMaterial(material) {
  return SKIN_TINT_EXCLUDE_RE.test(material?.name || '');
}

export function isWeaponCamoExcludedMaterial(material) {
  return WEAPON_CAMO_EXCLUDE_RE.test(material?.name || '');
}

export function detectOperatorCapabilities(gltf) {
  const extras = gltf?.asset?.extras?.sectorZero || gltf?.userData?.sectorZero || {};
  let isPlaceholder = false;
  let hasGearNode = false;
  let hasPbrMap = false;
  gltf?.scene?.traverse((o) => {
    if (o.name && AUTHORED_GEAR_NODE_RE.test(o.name)) hasGearNode = true;
    if (o.isMesh && o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m?.name && PLACEHOLDER_OPERATOR_MATS.has(m.name)) isPlaceholder = true;
        if (m && (m.roughnessMap || m.metalnessMap)) hasPbrMap = true;
      }
    }
  });
  return {
    isPlaceholder,
    hasAuthoredGear: typeof extras.hasAuthoredGear === 'boolean' ? extras.hasAuthoredGear : !isPlaceholder && hasGearNode,
    hasAuthoredPBR: typeof extras.hasAuthoredPBR === 'boolean' ? extras.hasAuthoredPBR : !isPlaceholder && hasPbrMap,
  };
}

export function detectWeaponCapabilities(gltf, nodes = null) {
  const extras = gltf?.asset?.extras?.sectorZero || gltf?.userData?.sectorZero || {};
  let hasOpticNode = false;
  let hasPbrMap = false;
  gltf?.scene?.traverse((o) => {
    if (o.name && AUTHORED_OPTIC_NODE_RE.test(o.name)) hasOpticNode = true;
    if (o.isMesh && o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && (m.normalMap || m.roughnessMap || m.metalnessMap)) hasPbrMap = true;
      }
    }
  });
  const hasAuthoredOptics =
    typeof extras.hasAuthoredOptics === 'boolean' ? extras.hasAuthoredOptics : hasOpticNode;
  const hasAuthoredPBR =
    typeof extras.hasAuthoredPBR === 'boolean' ? extras.hasAuthoredPBR : hasPbrMap;
  return {
    isPlaceholder: !hasPbrMap && !hasOpticNode,
    hasAuthoredOptics,
    hasAuthoredPBR,
    hasMuzzleNode: Boolean(nodes?.muzzle),
  };
}

export function mapMocapClips(clips) {
  if (!clips || clips.length === 0) return {};
  return {
    Idle: findMatchingClip(clips, ['idle_gun_pointing', 'idle_gun', 'rifle_idle', 'idle', 'stand']) || clips[0],
    Walk: findMatchingClip(clips, ['walk', 'jog']) || null,
    Run: findMatchingClip(clips, ['run_shoot', 'run', 'sprint', 'jog', 'walk']) || clips[0],
    Crouch: findMatchingClip(clips, ['crouch']) || null,
    Prone: findMatchingClip(clips, ['prone', 'crawl']) || null,
    Jump: findMatchingClip(clips, ['jump', 'roll', 'air', 'fall']) || null,
    Fire: findMatchingClip(clips, ['gun_shoot', 'fire', 'shoot']) || null,
    Reload: findMatchingClip(clips, ['reload']) || null,
    Death: findMatchingClip(clips, ['death', 'die', 'dying']) || null,
  };
}

export function findRigBones(root) {
  const bones = {
    hips: null,
    spine: null,
    head: null,
    upperArmL: null,
    lowerArmL: null,
    handL: null,
    upperArmR: null,
    lowerArmR: null,
    rightHand: null,
    upperLegL: null,
    lowerLegL: null,
    footL: null,
    upperLegR: null,
    lowerLegR: null,
    footR: null,
  };
  root.traverse((o) => {
    if (!o.isBone) return;
    const n = o.name.toLowerCase();
    const clean = n.replace(/^.*[:|]/, '');
    if (!bones.hips && (clean === 'hips' || clean === 'pelvis' || clean === 'root_hips')) bones.hips = o;
    if (!bones.spine && (clean === 'spine2' || clean === 'spine_03' || clean === 'upperchest' || clean === 'spine1' || clean === 'spine_02' || clean === 'chest' || clean === 'spine' || clean === 'torso')) bones.spine = o;
    if (!bones.head && (clean === 'head' || (clean.includes('head') && !clean.includes('end') && !clean.includes('top')))) bones.head = o;
    if (!bones.upperArmL && (clean === 'upperarm.l' || clean === 'leftarm' || clean === 'upperarm_l' || clean === 'leftupperarm')) bones.upperArmL = o;
    if (!bones.lowerArmL && (clean === 'lowerarm.l' || clean === 'leftforearm' || clean === 'lowerarm_l' || clean === 'leftlowerarm')) bones.lowerArmL = o;
    if (!bones.handL && (clean === 'wrist.l' || clean === 'hand.l' || clean === 'hand_l' || clean === 'l_hand' || clean.includes('lefthand'))) bones.handL = o;
    if (!bones.upperArmR && (clean === 'upperarm.r' || clean === 'rightarm' || clean === 'upperarm_r' || clean === 'rightupperarm')) bones.upperArmR = o;
    if (!bones.lowerArmR && (clean === 'lowerarm.r' || clean === 'rightforearm' || clean === 'lowerarm_r' || clean === 'rightlowerarm')) bones.lowerArmR = o;
    if (!bones.rightHand && (clean === 'wrist.r' || clean === 'hand.r' || clean === 'hand_r' || clean === 'r_hand' || clean === 'wristr' || clean === 'handr' || clean.includes('righthand'))) bones.rightHand = o;
    if (!bones.upperLegL && (clean === 'upperleg.l' || clean === 'leftupleg' || clean === 'thigh_l' || clean === 'leftupperleg')) bones.upperLegL = o;
    if (!bones.lowerLegL && (clean === 'lowerleg.l' || clean === 'leftleg' || clean === 'calf_l' || clean === 'leftlowerleg')) bones.lowerLegL = o;
    if (!bones.footL && (clean === 'foot.l' || clean === 'leftfoot' || clean === 'foot_l')) bones.footL = o;
    if (!bones.upperLegR && (clean === 'upperleg.r' || clean === 'rightupleg' || clean === 'thigh_r' || clean === 'rightupperleg')) bones.upperLegR = o;
    if (!bones.lowerLegR && (clean === 'lowerleg.r' || clean === 'rightleg' || clean === 'calf_r' || clean === 'rightlowerleg')) bones.lowerLegR = o;
    if (!bones.footR && (clean === 'foot.r' || clean === 'rightfoot' || clean === 'foot_r')) bones.footR = o;
  });
  return bones;
}

const UPPER_BODY_RE = /(spine|chest|torso|neck|head|clavicle|shoulder|upperarm|lowerarm|arm|forearm|wrist|hand|finger|thumb|index|middle|ring|pinky)/i;

export function createUpperBodyClip(clip) {
  if (!clip || !Array.isArray(clip.tracks)) return null;
  const maskedTracks = clip.tracks.filter((tr) => UPPER_BODY_RE.test(tr.name));
  if (maskedTracks.length === 0) return null;
  return new THREE.AnimationClip(`${clip.name}_UpperBody`, clip.duration, maskedTracks);
}

export function cloneNormalizedSoldier(gltf, targetHeight = 1.85, fallbackClips = null) {
  const capabilities = detectOperatorCapabilities(gltf);
  const root = skeletonUtilsMod ? skeletonUtilsMod.clone(gltf.scene) : gltf.scene.clone(true);
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (shouldPreserveAuthoredPBR(m, capabilities.isPlaceholder)) {
            if (typeof m.envMapIntensity === 'number' && m.envMapIntensity <= 0) m.envMapIntensity = 1.0;
          } else {
            if (typeof m.roughness === 'number') m.roughness = Math.max(0.74, m.roughness);
            if (typeof m.metalness === 'number') m.metalness = Math.min(0.28, m.metalness);
            if (typeof m.envMapIntensity === 'number') m.envMapIntensity = 0.85;
          }
        }
      }
    }
  });

  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0.01) {
    const scale = targetHeight / size.y;
    root.scale.multiplyScalar(scale);
  }
  root.rotation.y = Math.PI;
  const boxAfter = new THREE.Box3().setFromObject(root);
  root.position.y -= boxAfter.min.y;

  const mixer = new THREE.AnimationMixer(root);
  const rawClips =
    Array.isArray(fallbackClips) && fallbackClips.length > 0
      ? fallbackClips
      : resolveOperatorAnimations(gltf, gltfCache.get('/assets/models/soldier.glb') || null);
  const clipMap = mapMocapClips(rawClips);
  const actions = {};
  for (const [key, clip] of Object.entries(clipMap)) {
    if (!clip) continue;
    const act = mixer.clipAction(clip);
    if (key === 'Death') {
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
    }
    actions[key] = act;
  }
  if (clipMap.Fire) {
    const upperFire = createUpperBodyClip(clipMap.Fire);
    if (upperFire) {
      const upperAct = mixer.clipAction(upperFire);
      upperAct.setLoop(THREE.LoopOnce, 1);
      actions.FireUpper = upperAct;
    }
  }
  const bones = findRigBones(root);
  return { root, mixer, actions, bones, capabilities };
}

const FEMALE_CLASSES = new Set(['spectre', 'chrono']);

export async function preloadSoldierTemplates(renderer = null) {
  await loadOptionalGltf('/assets/models/soldier.glb', renderer);
  await loadOptionalGltf('/assets/models/soldier_female.glb', renderer);
}

export function getCachedSoldierGltf(characterId) {
  if (FEMALE_CLASSES.has(characterId)) {
    const f = gltfCache.get('/assets/models/soldier_female.glb');
    if (f) return f;
  }
  return gltfCache.get('/assets/models/soldier.glb') || null;
}

export async function loadSoldierGltf(characterId, renderer = null) {
  const male = await loadOptionalGltf('/assets/models/soldier.glb', renderer);
  if (FEMALE_CLASSES.has(characterId)) {
    const female = await loadOptionalGltf('/assets/models/soldier_female.glb', renderer);
    if (female) return female;
  }
  return male;
}

export async function loadOptionalFpArmsGltf(renderer = null) {
  if (assetQualityTier === 'ultra_low') return null;
  const gltf = await loadOptionalGltf('/assets/models/fp_arms.glb', renderer);
  if (!gltf || !gltf.scene) return null;
  const root = skeletonUtilsMod ? skeletonUtilsMod.clone(gltf.scene) : gltf.scene.clone(true);
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  const bones = findRigBones(root);
  const capabilities = detectOperatorCapabilities(gltf);
  const hasAnims = Array.isArray(gltf.animations) && gltf.animations.length > 0;
  const mixer = hasAnims ? new THREE.AnimationMixer(root) : null;
  const clips = hasAnims ? mapMocapClips(gltf.animations) : {};
  return { root, bones, capabilities, mixer, clips };
}

export async function loadOptionalWeaponGltf(weaponId, renderer = null) {
  if (assetQualityTier === 'ultra_low') return null;
  const gltf = await loadOptionalGltf(`/assets/models/weapons/${weaponId}.glb`, renderer);
  if (!gltf) return null;
  const root = skeletonUtilsMod ? skeletonUtilsMod.clone(gltf.scene) : gltf.scene.clone(true);
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = true;
    }
  });
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  if (size.x > size.z * 1.4) {
    root.rotation.y = Math.PI / 2;
  }
  const maxDim = Math.max(size.x, size.y, size.z);
  const desiredMap = {
    pistol: 0.28,
    smg: 0.46,
    shotgun: 0.72,
    scar: 0.78,
    lmg: 0.84,
    rail: 0.85,
  };
  const desired = desiredMap[weaponId] || 0.68;
  if (maxDim > 0.01) {
    root.scale.multiplyScalar(desired / maxDim);
  }
  if (size.x > size.z * 1.4) {
    const boxAfter = new THREE.Box3().setFromObject(root);
    const center = boxAfter.getCenter(new THREE.Vector3());
    root.position.set(-center.x, -center.y + 0.02, -center.z - desired * 0.25);
  }
  const nodes = { mag: null, bolt: null, trigger: null, muzzle: null };
  root.traverse((o) => {
    const n = (o.name || '').toLowerCase();
    if (!nodes.mag && (n.includes('mag') || n.includes('clip') || n.includes('drum'))) nodes.mag = o;
    if (!nodes.bolt && (n.includes('bolt') || n.includes('slide') || n.includes('charging'))) nodes.bolt = o;
    if (!nodes.trigger && n.includes('trigger')) nodes.trigger = o;
    if (!nodes.muzzle && (n.includes('muzzle') || n.includes('flash'))) nodes.muzzle = o;
  });
  if (nodes.mag) nodes.mag.userData.baseY = nodes.mag.position.y;
  if (nodes.bolt) nodes.bolt.userData.baseZ = nodes.bolt.position.z;
  const hasWeaponAnims = Array.isArray(gltf.animations) && gltf.animations.length > 0;
  const mixer = hasWeaponAnims ? new THREE.AnimationMixer(root) : null;
  const clipMap = hasWeaponAnims ? mapMocapClips(gltf.animations) : {};
  const capabilities = detectWeaponCapabilities(gltf, nodes);
  return { root, mixer, clips: clipMap, nodes, capabilities };
}

export function applyExternalPbrMaps(material, folderUrl, repeatX = 1, repeatY = 1, maxAniso = 4) {
  if (!sharedTexLoader) sharedTexLoader = new THREE.TextureLoader();
  const tryLoad = (file, isColor, onLoaded) => {
    const url = `${folderUrl}/${file}`;
    const cacheKey = `${canonicalAssetUrl(url)}_${repeatX}_${repeatY}_${maxAniso}`;
    if (texCache.has(cacheKey)) {
      const cached = texCache.get(cacheKey);
      if (cached) {
        onLoaded(cached);
        material.needsUpdate = true;
      }
      return;
    }
    const onTexReady = (tex) => {
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = maxAniso;
      texCache.set(cacheKey, tex);
      onLoaded(tex);
      material.needsUpdate = true;
    };
    if (file.endsWith('.ktx2') && sharedKtx2Loader) {
      sharedKtx2Loader.load(versionedAssetUrl(url), onTexReady, undefined, () => {
        const fallbackUrl = url.replace(/\.ktx2$/i, '.jpg');
        sharedTexLoader.load(versionedAssetUrl(fallbackUrl), onTexReady, undefined, () => {
          texCache.set(cacheKey, null);
        });
      });
      return;
    }
    sharedTexLoader.load(
      versionedAssetUrl(url),
      onTexReady,
      undefined,
      () => {
        texCache.set(cacheKey, null);
      }
    );
  };

  tryLoad('color.jpg', true, (t) => { material.map = t; });
  if (assetQualityTier !== 'ultra_low') {
    tryLoad('normal.jpg', false, (t) => {
      material.normalMap = t;
      if (material.normalScale) material.normalScale.set(1.2, 1.2);
    });
    tryLoad('roughness.jpg', false, (t) => {
      material.roughnessMap = t;
      material.roughness = 1.0;
    });
    if (assetQualityTier !== 'low' && assetQualityTier !== 'ultra_low') {
      tryLoad('ao.jpg', false, (t) => {
        t.channel = 0;
        material.aoMap = t;
        material.aoMapIntensity = 0.85;
      });
    }
  }
}

export async function loadOptionalPropGltf(propName, targetSize, renderer = null) {
  if (isLowAssetTier()) return null;
  const gltf = await loadOptionalGltf(`/assets/models/props/${propName}.glb`, renderer);
  if (!gltf) return null;
  const root = gltf.scene.clone(true);
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (typeof m.roughness === 'number') m.roughness = Math.max(0.74, m.roughness);
          if (typeof m.metalness === 'number') m.metalness = Math.min(0.28, m.metalness);
          if (typeof m.envMapIntensity === 'number') m.envMapIntensity = 0.85;
        }
      }
    }
  });
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  if (typeof targetSize === 'number' && Number.isFinite(targetSize) && targetSize > 0) {
    if (Number.isFinite(maxDim) && maxDim > 0.01) {
      const s = targetSize / maxDim;
      root.scale.setScalar(s);
    } else {
      console.warn(`[asset-pipeline] Prop "${propName}" has invalid native bounds`, size.toArray());
    }
  } else if (
    Array.isArray(targetSize) &&
    targetSize.length === 3 &&
    targetSize.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
  ) {
    if (size.x > 0.01 && size.y > 0.01 && size.z > 0.01) {
      root.scale.set(targetSize[0] / size.x, targetSize[1] / size.y, targetSize[2] / size.z);
    } else {
      console.warn(`[asset-pipeline] Prop "${propName}" has invalid native bounds`, size.toArray());
    }
  } else {
    console.warn(`[asset-pipeline] Prop "${propName}" received invalid targetSize:`, targetSize);
  }
  const boxAfter = new THREE.Box3().setFromObject(root);
  const center = boxAfter.getCenter(new THREE.Vector3());
  if (
    !boxAfter.isEmpty() &&
    Number.isFinite(center.x) &&
    Number.isFinite(boxAfter.min.y) &&
    Number.isFinite(center.z)
  ) {
    root.position.set(-center.x, -boxAfter.min.y, -center.z);
  }
  return root;
}
