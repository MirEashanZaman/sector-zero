import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getArenaHalf, getActiveMap, ARENA_BOXES, DESTRUCTIBLE_PROPS, JUMP_PADS, PICKUP_SPAWNS, getGroundSupportAt } from '/shared/arena.js';
import { OPERATOR_SKINS } from '/shared/cosmetics.js';
import { createCharacterAnimController } from './animation-controller.js';
import { buildMapEnvironmentPolish } from './map-environment.js';
import {
  createAtmosphericEnvironment,
  createChainLinkMaterial,
  createConcreteFloorPBR,
  createGunmetalPBR,
  createPanelPBR,
  createTacticalFabricPBR,
  setPbrQualityTier,
} from './pbr-materials.js';
import {
  setAssetQualityTier,
  getAssetGltfLoader,
  preloadSoldierTemplates,
  getCachedSoldierGltf,
  loadSoldierGltf,
  cloneNormalizedSoldier,
  applyExternalPbrMaps,
  loadOptionalPropGltf,
  shouldPreserveAuthoredPBR,
  isSkinTintExcludedMaterial,
  versionedAssetUrl,
  createSceneReadinessTracker,
} from './asset-pipeline.js';

export function getSharedGltfLoader() {
  return getAssetGltfLoader();
}

export async function loadAnimatedGltfClone(url) {
  const [loader, SkeletonUtils] = await Promise.all([
    getAssetGltfLoader(),
    import('three/addons/utils/SkeletonUtils.js'),
  ]);
  const gltf = await loader.loadAsync(versionedAssetUrl(url));
  const root = SkeletonUtils.clone(gltf.scene);
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  const mixer = new THREE.AnimationMixer(root);
  return { root, mixer, clips: gltf.animations };
}

function makeMedkitCrossTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3b4536';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#c8c4b8';
  ctx.fillRect(24, 24, 80, 80);
  ctx.fillStyle = '#9e2a2b';
  ctx.fillRect(54, 34, 20, 60);
  ctx.fillRect(34, 54, 60, 20);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGrassTurfTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  for (let y = 0; y < 256; y++) {
    const stripe = (Math.floor(y / 32) % 2 === 0) ? 6 : -6;
    for (let x = 0; x < 256; x++) {
      const n = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const gVar = Math.abs(n) * 26 - 13 + stripe;
      const r = Math.max(24, Math.min(90, Math.round(48 + gVar * 0.7)));
      const g = Math.max(46, Math.min(120, Math.round(78 + gVar)));
      const b = Math.max(22, Math.min(72, Math.round(40 + gVar * 0.55)));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, 2, 2);
      x += 1;
    }
    y += 1;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

function makeGlassPanelTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#1c446e');
  grad.addColorStop(0.5, '#2b6194');
  grad.addColorStop(1, '#163554');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(205, 222, 238, 0.55)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  return tex;
}

function makeWoodCrateTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#5f4934';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 24) {
    ctx.fillStyle = y % 48 === 0 ? '#69513a' : '#56412d';
    ctx.fillRect(0, y, 128, 22);
    ctx.fillStyle = '#2e2217';
    ctx.fillRect(0, y + 22, 128, 2);
  }
  ctx.strokeStyle = '#3b2c1d';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.beginPath();
  ctx.moveTo(10, 10);
  ctx.lineTo(118, 118);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHazardStripeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2b2d2f';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#9c7e2c';
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i - 48, 128);
    ctx.lineTo(i - 64, 128);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(25,24,22,0.38)';
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  return tex;
}

let compoundSignMaterial = null;
function getCompoundSignMaterial() {
  if (compoundSignMaterial) return compoundSignMaterial;

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#303a35';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#c2b98e';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
  ctx.fillStyle = '#e0d8bd';
  ctx.textAlign = 'center';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText('SECTOR ZERO', c.width / 2, 70);
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText('LIVE-FIRE TRAINING FACILITY', c.width / 2, 103);
  for (let x = 20; x < c.width - 20; x += 32) {
    ctx.fillStyle = x % 64 === 20 ? '#d5b44b' : '#202622';
    ctx.beginPath();
    ctx.moveTo(x, 126);
    ctx.lineTo(x + 16, 126);
    ctx.lineTo(x + 4, 172);
    ctx.lineTo(x - 12, 172);
    ctx.closePath();
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  compoundSignMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.88,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  return compoundSignMaterial;
}

const districtSignMaterials = new Map();
function getDistrictSignMaterial(key, title, subtitle, accentHex = '#e6a84c') {
  if (districtSignMaterials.has(key)) return districtSignMaterials.get(key);

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1b222c';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, c.width, 14);
  ctx.fillRect(0, c.height - 10, c.width, 10);
  ctx.strokeStyle = '#3d4958';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 22, c.width - 20, c.height - 40);
  ctx.fillStyle = '#eef2f6';
  ctx.textAlign = 'center';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(title, c.width / 2, 78);
  ctx.fillStyle = '#b4c0ce';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(subtitle, c.width / 2, 118);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: new THREE.Color(accentHex),
    emissiveMap: texture,
    emissiveIntensity: 0.22,
    roughness: 0.65,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });
  districtSignMaterials.set(key, mat);
  return mat;
}

const outpostSignMaterials = new Map();
function getOutpostSignMaterial(key, title, subtitle, accentHex = '#d98a36') {
  if (outpostSignMaterials.has(key)) return outpostSignMaterials.get(key);

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#24292d';
  ctx.fillRect(0, 0, c.width, c.height);
  // Industrial stencil hazard header strip
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, c.width, 16);
  ctx.fillStyle = '#1b1f22';
  for (let x = -16; x < c.width + 16; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 14, 0);
    ctx.lineTo(x + 4, 16);
    ctx.lineTo(x - 10, 16);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, c.height - 8, c.width, 8);
  ctx.strokeStyle = '#535c63';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 24, c.width - 20, c.height - 40);
  ctx.fillStyle = '#ece9df';
  ctx.textAlign = 'center';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText(title, c.width / 2, 80);
  ctx.fillStyle = '#c4baa6';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText(subtitle, c.width / 2, 118);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: new THREE.Color(accentHex),
    emissiveMap: texture,
    emissiveIntensity: 0.14,
    roughness: 0.78,
    metalness: 0.28,
    side: THREE.DoubleSide,
  });
  outpostSignMaterials.set(key, mat);
  return mat;
}

const aiubSignMaterials = new Map();
function getAiubSignMaterial(key, title, subtitle, accentHex = '#1f5a99') {
  if (aiubSignMaterials.has(key)) return aiubSignMaterials.get(key);

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2efe8';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, c.width, 18);
  ctx.fillRect(0, c.height - 10, c.width, 10);
  ctx.strokeStyle = '#c8c2b4';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 26, c.width - 20, c.height - 44);
  ctx.fillStyle = '#182b42';
  ctx.textAlign = 'center';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText(title, c.width / 2, 82);
  ctx.fillStyle = '#4a5a6e';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText(subtitle, c.width / 2, 118);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.62,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  aiubSignMaterials.set(key, mat);
  return mat;
}

const killhouseSignMaterials = new Map();
function getKillhouseSignMaterial(key, title, subtitle, accentHex = '#e0a238') {
  if (killhouseSignMaterials.has(key)) return killhouseSignMaterials.get(key);

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181c20';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 18, c.height);
  ctx.fillRect(c.width - 18, 0, 18, c.height);
  ctx.strokeStyle = '#3f4852';
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 12, c.width - 48, c.height - 24);
  ctx.fillStyle = '#edf1f5';
  ctx.textAlign = 'center';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText(title, c.width / 2, 74);
  ctx.fillStyle = '#9aa8b8';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText(subtitle, c.width / 2, 114);

  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    emissive: new THREE.Color(accentHex),
    emissiveMap: texture,
    emissiveIntensity: 0.28,
    roughness: 0.68,
    metalness: 0.22,
    side: THREE.DoubleSide,
  });
  killhouseSignMaterials.set(key, mat);
  return mat;
}

export function createArenaResourceTracker() {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  let disposed = false;

  return {
    ownGeometry(geom) {
      if (geom && !disposed) geometries.add(geom);
      return geom;
    },
    ownMaterial(mat) {
      if (mat && !disposed) materials.add(mat);
      return mat;
    },
    ownTexture(tex) {
      if (tex && !disposed) textures.add(tex);
      return tex;
    },
    getCounts() {
      return {
        geometries: geometries.size,
        materials: materials.size,
        textures: textures.size,
        disposed,
      };
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      for (const g of geometries) {
        try { g.dispose?.(); } catch {}
      }
      for (const m of materials) {
        try { m.dispose?.(); } catch {}
      }
      for (const t of textures) {
        try { t.dispose?.(); } catch {}
      }
      geometries.clear();
      materials.clear();
      textures.clear();
      return true;
    },
  };
}

function mergeStaticGroupByMaterial(group) {
  group.updateMatrixWorld(true);
  const buckets = new Map();
  const toRemove = [];

  for (const child of group.children) {
    if (!child.isMesh || child.isInstancedMesh) continue;
    const mat = child.material;
    if (!mat || Array.isArray(mat)) continue;
    const key = `${mat.uuid}_${child.castShadow ? 1 : 0}_${child.receiveShadow ? 1 : 0}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        material: mat,
        castShadow: child.castShadow,
        receiveShadow: child.receiveShadow,
        geoms: [],
      });
    }
    const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
    g.applyMatrix4(child.matrixWorld);
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    buckets.get(key).geoms.push(g);
    toRemove.push(child);
  }

  for (const child of toRemove) {
    group.remove(child);
    child.geometry.dispose();
  }

  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geoms, false);
    for (const g of b.geoms) g.dispose();
    if (!merged) continue;
    const m = new THREE.Mesh(merged, b.material);
    m.castShadow = b.castShadow;
    m.receiveShadow = b.receiveShadow;
    group.add(m);
  }
}

let activeArenaTier = 'medium';

export function buildArenaScene(scene, renderer, tier = 'medium') {
  activeArenaTier = tier;
  const isUltraLow = tier === 'ultra_low';
  const isLow = tier === 'low' || isUltraLow;
  const arenaHalf = getArenaHalf();
  const activeMap = getActiveMap();
  const mapRoot = new THREE.Group();
  mapRoot.name = `map_root_${activeMap.id}`;
  scene.add(mapRoot);
  const owned = createArenaResourceTracker();

  setPbrQualityTier(tier);
  setAssetQualityTier(tier);
  const isHighDetail = tier === 'high' || tier === 'ultra' || tier === 'cinematic';
  const targetAniso = isUltraLow ? 1 : isLow ? 2 : tier === 'ultra' || tier === 'cinematic' ? 16 : tier === 'high' ? 8 : 4;
  const maxAniso = Math.min(targetAniso, renderer.capabilities.getMaxAnisotropy());
  const loadedPropNames = new Set();
  let soldierPreloadTimer = null;
  if (!isUltraLow) {
    soldierPreloadTimer = setTimeout(() => {
      getSharedGltfLoader(renderer);
      preloadSoldierTemplates(renderer);
    }, 250);
  }

  const isCompound = activeMap.id === 'compound';
  const isDistrict = activeMap.id === 'district';
  const isOutpost = activeMap.id === 'outpost';
  const isAiub = activeMap.id === 'aiub';
  const isKillhouse = activeMap.id === 'killhouse';
  const tod = activeMap.timeOfDay || 'noon';
  renderer.toneMappingExposure =
    tod === 'night_ops' ? 1.14 : tod === 'dusk' ? 1.08 : tod === 'dawn' ? 1.05 : 1.0;
  const todLighting =
    tod === 'night_ops'
      ? { fog: 0x1c2738, sky: 0x486284, gnd: 0x1a202a, sunCol: 0xaaccff, sunInt: isLow ? 2.05 : 2.55, sunPos: [-32, 30, -24] }
      : tod === 'dusk'
        ? { fog: 0x635b66, sky: 0xd9aa8e, gnd: 0x463d38, sunCol: 0xffba7e, sunInt: isLow ? 2.9 : 3.7, sunPos: [42, 24, -26] }
        : tod === 'dawn'
          ? { fog: 0x768594, sky: 0xbcd2ea, gnd: 0x423f3a, sunCol: 0xffe0b8, sunInt: isLow ? 2.9 : 3.7, sunPos: [-38, 25, 24] }
          : { fog: 0x8592a0, sky: 0xc2d5ea, gnd: 0x44403a, sunCol: 0xffecd2, sunInt: isLow ? 2.9 : 3.7, sunPos: [28, 36, 18] };

  const readiness = createSceneReadinessTracker({ expectedProps: 0, iblRequired: !isLow });
  const envControl = createAtmosphericEnvironment(renderer, scene, isLow ? null : versionedAssetUrl('/assets/env/sky.hdr'), {
    lowPower: isLow,
    timeOfDay: tod,
    onIblSettled: () => readiness.markIblSettled(),
  });
  scene.fog = new THREE.FogExp2(todLighting.fog, tod === 'night_ops' ? 0.014 : arenaHalf > 35 ? 0.0056 : 0.0074);

  const hemi = new THREE.HemisphereLight(todLighting.sky, todLighting.gnd, tod === 'night_ops' ? 0.58 : isLow ? 1.1 : 0.95);
  mapRoot.add(hemi);

  const sun = new THREE.DirectionalLight(todLighting.sunCol, todLighting.sunInt);
  sun.position.set(todLighting.sunPos[0], todLighting.sunPos[1], todLighting.sunPos[2]);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = !isLow;
  const maxGpuTex = renderer.capabilities.maxTextureSize || 2048;
  const targetShadowSz = Math.min(maxGpuTex, tier === 'cinematic' ? 4096 : isHighDetail ? 2048 : 1024);
  sun.shadow.mapSize.set(targetShadowSz, targetShadowSz);
  const cam = sun.shadow.camera;
  const shadowSpan = Math.min(64, arenaHalf + 10);
  cam.near = 4;
  cam.far = shadowSpan * 2.8;
  cam.left = -shadowSpan;
  cam.right = shadowSpan;
  cam.top = shadowSpan;
  cam.bottom = -shadowSpan;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.028;
  sun.shadow.radius = isHighDetail ? 2.4 : 1.6;
  mapRoot.add(sun);
  mapRoot.add(sun.target);

  const floorRepeat = Math.max(14, Math.round(arenaHalf * 0.5));
  const floorMat = createConcreteFloorPBR(floorRepeat, floorRepeat, maxAniso, true);
  if (isCompound) { floorMat.color.setHex(0xc4beb0); floorMat.roughness = 0.91; }
  else if (isDistrict) { floorMat.color.setHex(0x9ea3aa); floorMat.roughness = 0.91; }
  else if (isOutpost) { floorMat.color.setHex(0xb5a692); floorMat.roughness = 0.94; }
  else if (isAiub) { floorMat.color.setHex(0xd2ccc0); floorMat.roughness = 0.89; }
  else if (isKillhouse) { floorMat.color.setHex(0x626a74); floorMat.roughness = 0.94; }
  applyExternalPbrMaps(floorMat, '/assets/textures/ground', floorRepeat, floorRepeat, maxAniso);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(arenaHalf * 2, arenaHalf * 2),
    floorMat
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = !isLow;
  floor.name = 'arena_floor';
  mapRoot.add(floor);

  let sharedSkylineMat = null;
  const materials = {
    wall: createPanelPBR({ baseHex: isCompound ? '#77746a' : isDistrict ? '#666a70' : isOutpost ? '#6e6a62' : isAiub ? '#8b8a82' : isKillhouse ? '#585f66' : '#6c6a63', metalness: 0.05, roughness: 0.88, variant: 'concrete', maxAniso, fastMode: true }),
    pillar: createPanelPBR({ baseHex: isCompound ? '#66645a' : isDistrict ? '#565c64' : isOutpost ? '#5c5850' : isAiub ? '#848682' : isKillhouse ? '#4a5158' : '#5e5d58', metalness: 0.08, roughness: 0.85, variant: 'concrete', maxAniso, fastMode: isLow }),
    cover: createPanelPBR({ baseHex: isCompound ? '#465044' : isDistrict ? '#434b52' : isOutpost ? '#544a42' : isAiub ? '#59636b' : isKillhouse ? '#3c454e' : '#4f554b', metalness: 0.45, roughness: 0.68, variant: 'corrugated', maxAniso, fastMode: isLow }),
    platform: createPanelPBR({ baseHex: isCompound ? '#505653' : isDistrict ? '#4c5258' : isOutpost ? '#4a5054' : isAiub ? '#6b727a' : isKillhouse ? '#464d54' : '#56595c', metalness: 0.62, roughness: 0.56, variant: 'steel', maxAniso, fastMode: isLow }),
    bridge: createPanelPBR({ baseHex: isCompound ? '#414a46' : isDistrict ? '#444b52' : isOutpost ? '#42474c' : isAiub ? '#55606b' : isKillhouse ? '#3e454c' : '#494d50', metalness: 0.72, roughness: 0.52, variant: 'grate', maxAniso, fastMode: isLow }),
    ramp: createPanelPBR({ baseHex: isCompound ? '#626154' : isDistrict ? '#585c62' : isOutpost ? '#5c5852' : isAiub ? '#757876' : isKillhouse ? '#50565e' : '#5d5c57', metalness: 0.32, roughness: 0.78, variant: 'steel', maxAniso, fastMode: isLow }),
  };
  applyExternalPbrMaps(materials.wall, '/assets/textures/wall', 2, 1, maxAniso);
  applyExternalPbrMaps(materials.pillar, '/assets/textures/pillar', 1, 2, maxAniso);
  applyExternalPbrMaps(materials.cover, '/assets/textures/metal', 2, 1, maxAniso);
  applyExternalPbrMaps(materials.platform, '/assets/textures/metal', 3, 3, maxAniso);
  applyExternalPbrMaps(materials.bridge, '/assets/textures/metal', 3, 1, maxAniso);
  applyExternalPbrMaps(materials.ramp, '/assets/textures/pillar', 1, 1, maxAniso);

  const darkSteelMat = isLow
    ? owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.45, metalness: 0.75 }))
    : createGunmetalPBR('#2a2d30', maxAniso);
  const rustSteelMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x453b34, roughness: 0.78, metalness: 0.65 }));
  const galvRailMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x73787c, roughness: 0.45, metalness: 0.82 }));
  const concreteCapMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: isCompound ? 0x605e53 : isDistrict ? 0x50555d : isOutpost ? 0x5a564e : isAiub ? 0xb5b1a4 : isKillhouse ? 0x484f57 : 0x62605a,
    roughness: 0.9,
    metalness: 0.04,
  }));
  const archGlassMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: tod === 'night_ops' || tod === 'dusk' ? 0x2a3e54 : 0x1e2c38,
    emissive: tod === 'night_ops' || tod === 'dusk' ? 0x5c4224 : 0x0a1016,
    emissiveIntensity: tod === 'night_ops' ? 0.65 : tod === 'dusk' ? 0.52 : 0.12,
    roughness: 0.16,
    metalness: 0.72,
  }));
  const hvacMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x5d6266, roughness: 0.62, metalness: 0.55 }));
  const sodiumBulbMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: 0xffecd2,
    emissive: 0xffd299,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  }));
  const hazardTex = owned.ownTexture(makeHazardStripeTexture());
  const hazardMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.72, metalness: 0.25 }));
  const fenceMat = owned.ownMaterial(createChainLinkMaterial(maxAniso));
  if (fenceMat.map) owned.ownTexture(fenceMat.map);

  const arenaGroup = new THREE.Group();
  arenaGroup.name = 'arena_geometry';

  for (const b of ARENA_BOXES) {
    const geom = new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]);
    const mesh = new THREE.Mesh(geom, materials[b.style] || materials.cover);
    mesh.position.set(b.center[0], b.center[1], b.center[2]);
    mesh.castShadow = !isLow;
    mesh.receiveShadow = !isLow;
    mesh.name = b.id;
    arenaGroup.add(mesh);

    if (isUltraLow) continue;

    if (b.style === 'bridge' || b.style === 'platform') {
      const beamTrim = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.16, 0.14, b.size[2] + 0.16),
        darkSteelMat
      );
      beamTrim.position.set(b.center[0], b.max[1] - 0.08, b.center[2]);
      beamTrim.receiveShadow = true;
      arenaGroup.add(beamTrim);

      if (isOutpost && (b.id === 'tower_nw' || b.id === 'tower_se')) {
        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.28, 0.42, b.size[2] + 0.28),
          concreteCapMat
        );
        plinth.position.set(b.center[0], 0.21, b.center[2]);
        plinth.receiveShadow = !isLow;
        arenaGroup.add(plinth);

        const midBand = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.2, 0.2, b.size[2] + 0.2),
          rustSteelMat
        );
        midBand.position.set(b.center[0], b.min[1] + b.size[1] * 0.52, b.center[2]);
        arenaGroup.add(midBand);

        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const col = new THREE.Mesh(
              new THREE.BoxGeometry(0.34, b.size[1] + 0.12, 0.34),
              darkSteelMat
            );
            col.position.set(
              b.center[0] + sx * (b.size[0] * 0.5 + 0.02),
              b.center[1] + 0.06,
              b.center[2] + sz * (b.size[2] * 0.5 + 0.02)
            );
            arenaGroup.add(col);
          }
        }
        if (!isLow) {
          // Industrial deck perimeter corner stanchions & top rail bar (flush outside deck edge)
          const rH = 0.85;
          const halfW = b.size[0] * 0.5;
          const halfD = b.size[2] * 0.5;
          for (const side of [-1, 1]) {
            const barX = new THREE.Mesh(new THREE.BoxGeometry(b.size[0], 0.06, 0.06), galvRailMat);
            barX.position.set(b.center[0], b.max[1] + rH, b.center[2] + side * (halfD - 0.08));
            arenaGroup.add(barX);
            const barZ = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, b.size[2]), galvRailMat);
            barZ.position.set(b.center[0] + side * (halfW - 0.08), b.max[1] + rH, b.center[2]);
            arenaGroup.add(barZ);
          }
          // Compact industrial exhaust housing + comms mast on outer corner
          const ox = b.id === 'tower_nw' ? -1 : 1;
          const oz = b.id === 'tower_nw' ? -1 : 1;
          const box = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.82, 1.05), hvacMat);
          box.position.set(b.center[0] + ox * 2.0, b.max[1] + 0.41, b.center[2] + oz * 2.0);
          arenaGroup.add(box);
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 2.8, 6), galvRailMat);
          mast.position.set(b.center[0] + ox * 2.55, b.max[1] + 1.4, b.center[2] + oz * 2.55);
          arenaGroup.add(mast);
        }
      }

      if (isAiub && b.id === 'aiub_sky_bridge') {
        // Modern campus skybridge steel-and-glass side balustrades + overhead sun-shading pergola beams
        const railH = 0.92;
        for (const xSide of [-1, 1]) {
          const xPos = b.center[0] + xSide * (b.size[0] * 0.5 - 0.08);
          const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, b.size[2]), galvRailMat);
          topBar.position.set(xPos, b.max[1] + railH, b.center[2]);
          arenaGroup.add(topBar);
          const midPanel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.68, b.size[2] - 0.3), archGlassMat);
          midPanel.position.set(xPos, b.max[1] + 0.44, b.center[2]);
          arenaGroup.add(midPanel);
          for (let p = 0; p <= 4; p++) {
            const pz = b.min[2] + 0.3 + (p / 4) * (b.size[2] - 0.6);
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, railH, 0.08), darkSteelMat);
            post.position.set(xPos, b.max[1] + railH * 0.5, pz);
            arenaGroup.add(post);
          }
        }
        if (!isLow) {
          for (let r = -6; r <= 6; r += 3) {
            const rib = new THREE.Mesh(new THREE.BoxGeometry(b.size[0] + 0.3, 0.14, 0.16), darkSteelMat);
            rib.position.set(b.center[0], b.min[1] - 0.08, b.center[2] + r);
            arenaGroup.add(rib);
          }
        }
      } else if (isAiub && (b.id === 'aiub_bridge_plat_n' || b.id === 'aiub_bridge_plat_s')) {
        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.28, 0.38, b.size[2] + 0.28),
          concreteCapMat
        );
        plinth.position.set(b.center[0], 0.19, b.center[2]);
        plinth.receiveShadow = !isLow;
        arenaGroup.add(plinth);
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const col = new THREE.Mesh(new THREE.BoxGeometry(0.28, b.size[1], 0.28), darkSteelMat);
            col.position.set(
              b.center[0] + sx * (b.size[0] * 0.5 + 0.02),
              b.center[1],
              b.center[2] + sz * (b.size[2] * 0.5 + 0.02)
            );
            arenaGroup.add(col);
          }
        }
      }
      if (b.id.startsWith('bridge_')) {
        const railH = 0.92;
        for (const zSide of [-1, 1]) {
          const zPos = b.center[2] + zSide * (b.size[2] / 2 - 0.06);
          const fence = new THREE.Mesh(
            new THREE.PlaneGeometry(b.size[0] - 0.3, railH),
            fenceMat
          );
          fence.position.set(b.center[0], b.max[1] + railH / 2, zPos);
          arenaGroup.add(fence);

          const topBar = new THREE.Mesh(
            new THREE.BoxGeometry(b.size[0], 0.055, 0.055),
            galvRailMat
          );
          topBar.position.set(b.center[0], b.max[1] + railH, zPos);
          arenaGroup.add(topBar);

          const posts = Math.max(2, Math.round(b.size[0] / 3));
          for (let p = 0; p <= posts; p++) {
            const px = b.min[0] + 0.15 + (p / posts) * (b.size[0] - 0.3);
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, railH, 0.06), darkSteelMat);
            post.position.set(px, b.max[1] + railH / 2, zPos);
            arenaGroup.add(post);
          }
        }
      }
    } else if (b.style === 'cover') {
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.1, 0.1, b.size[2] + 0.1),
        b.size[0] >= 3.0 ? darkSteelMat : concreteCapMat
      );
      cap.position.set(b.center[0], b.max[1] + 0.05, b.center[2]);
      cap.receiveShadow = true;
      arenaGroup.add(cap);

      const baseSkirt = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.14, 0.14, b.size[2] + 0.14),
        rustSteelMat
      );
      baseSkirt.position.set(b.center[0], 0.07, b.center[2]);
      baseSkirt.receiveShadow = true;
      arenaGroup.add(baseSkirt);
    } else if (isAiub && b.style === 'pillar' && b.size[0] >= 2.5) {
      // Modern university academic towers (aiub_acad_pil_*) & Main Gate piers (aiub_gate_pil_*)
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.28, 0.55, b.size[2] + 0.28),
        concreteCapMat
      );
      plinth.position.set(b.center[0], 0.275, b.center[2]);
      plinth.receiveShadow = !isLow;
      arenaGroup.add(plinth);

      const belt = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.26, 0.24, b.size[2] + 0.26),
        concreteCapMat
      );
      belt.position.set(b.center[0], b.min[1] + 3.25, b.center[2]);
      belt.receiveShadow = !isLow;
      arenaGroup.add(belt);

      const roofOverhang = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.44, 0.24, b.size[2] + 0.44),
        concreteCapMat
      );
      roofOverhang.position.set(b.center[0], b.max[1] + 0.12, b.center[2]);
      roofOverhang.receiveShadow = !isLow;
      arenaGroup.add(roofOverhang);

      if (!isLow) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const pil = new THREE.Mesh(new THREE.BoxGeometry(0.22, b.size[1], 0.22), darkSteelMat);
            pil.position.set(
              b.center[0] + sx * (b.size[0] * 0.5 + 0.02),
              b.center[1],
              b.center[2] + sz * (b.size[2] * 0.5 + 0.02)
            );
            arenaGroup.add(pil);
          }
        }
        if (b.id.startsWith('aiub_acad_pil_')) {
          // Recessed campus glass curtain-wall windows + sun-shade louver fins + rooftop HVAC/solar detail
          for (const lvl of [1.85, 4.65]) {
            const winZ = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.32, b.size[2] + 0.12), archGlassMat);
            winZ.position.set(b.center[0], b.min[1] + lvl, b.center[2]);
            arenaGroup.add(winZ);
            const winX = new THREE.Mesh(new THREE.BoxGeometry(b.size[0] + 0.12, 1.32, 1.45), archGlassMat);
            winX.position.set(b.center[0], b.min[1] + lvl, b.center[2]);
            arenaGroup.add(winX);
            const shade = new THREE.Mesh(new THREE.BoxGeometry(b.size[0] + 0.34, 0.09, b.size[2] + 0.34), darkSteelMat);
            shade.position.set(b.center[0], b.min[1] + lvl + 0.72, b.center[2]);
            arenaGroup.add(shade);
          }
          const roofUnit = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.58, 0.9), hvacMat);
          roofUnit.position.set(b.center[0] + 0.25, b.max[1] + 0.52, b.center[2] - 0.2);
          arenaGroup.add(roofUnit);
        }
      }
    } else if (isDistrict && b.style === 'pillar' && b.size[0] >= 3.0) {
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.24, 0.52, b.size[2] + 0.24),
        concreteCapMat
      );
      plinth.position.set(b.center[0], 0.26, b.center[2]);
      plinth.receiveShadow = !isLow;
      arenaGroup.add(plinth);

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const pilaster = new THREE.Mesh(
            new THREE.BoxGeometry(0.26, b.size[1] + 0.08, 0.26),
            darkSteelMat
          );
          pilaster.position.set(
            b.center[0] + sx * (b.size[0] * 0.5 + 0.02),
            b.center[1] + 0.04,
            b.center[2] + sz * (b.size[2] * 0.5 + 0.02)
          );
          pilaster.receiveShadow = !isLow;
          arenaGroup.add(pilaster);
        }
      }

      const belt = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.28, 0.22, b.size[2] + 0.28),
        concreteCapMat
      );
      belt.position.set(b.center[0], b.min[1] + 3.35, b.center[2]);
      belt.receiveShadow = !isLow;
      arenaGroup.add(belt);

      const roofCap = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.3, 0.24, b.size[2] + 0.3),
        concreteCapMat
      );
      roofCap.position.set(b.center[0], b.max[1] + 0.12, b.center[2]);
      roofCap.receiveShadow = !isLow;
      arenaGroup.add(roofCap);

      if (!isLow) {
        for (const lvl of [1.95, 4.9]) {
          const winFrameZ = new THREE.Mesh(
            new THREE.BoxGeometry(1.48, 1.35, b.size[2] + 0.12),
            darkSteelMat
          );
          winFrameZ.position.set(b.center[0], b.min[1] + lvl, b.center[2]);
          arenaGroup.add(winFrameZ);
          const winPaneZ = new THREE.Mesh(
            new THREE.BoxGeometry(1.26, 1.12, b.size[2] + 0.16),
            archGlassMat
          );
          winPaneZ.position.copy(winFrameZ.position);
          arenaGroup.add(winPaneZ);

          const winFrameX = new THREE.Mesh(
            new THREE.BoxGeometry(b.size[0] + 0.12, 1.35, 1.48),
            darkSteelMat
          );
          winFrameX.position.set(b.center[0], b.min[1] + lvl, b.center[2]);
          arenaGroup.add(winFrameX);
          const winPaneX = new THREE.Mesh(
            new THREE.BoxGeometry(b.size[0] + 0.16, 1.12, 1.26),
            archGlassMat
          );
          winPaneX.position.copy(winFrameX.position);
          arenaGroup.add(winPaneX);
        }

        const isWaterTankTower = b.id === 'pillar_dne' || b.id === 'pillar_dsw';
        if (isWaterTankTower) {
          const tankBase = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.42, 1.2), darkSteelMat);
          tankBase.position.set(b.center[0] - 0.35, b.max[1] + 0.45, b.center[2] - 0.25);
          arenaGroup.add(tankBase);
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.35, 10), hvacMat);
          tank.position.set(b.center[0] - 0.35, b.max[1] + 1.32, b.center[2] - 0.25);
          arenaGroup.add(tank);
          const tankLid = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.38, 10), darkSteelMat);
          tankLid.position.set(b.center[0] - 0.35, b.max[1] + 2.18, b.center[2] - 0.25);
          arenaGroup.add(tankLid);
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 2.3, 6), galvRailMat);
          mast.position.set(b.center[0] + 0.85, b.max[1] + 1.38, b.center[2] + 0.75);
          arenaGroup.add(mast);
        } else {
          const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.76, 0.96), hvacMat);
          hvac.position.set(b.center[0] + 0.35, b.max[1] + 0.62, b.center[2] - 0.25);
          arenaGroup.add(hvac);
          const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.24, 10), darkSteelMat);
          vent.position.set(hvac.position.x, b.max[1] + 1.1, hvac.position.z);
          arenaGroup.add(vent);
          const duct = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 1.1), galvRailMat);
          duct.position.set(b.center[0] - 0.55, b.max[1] + 0.4, b.center[2] + 0.35);
          arenaGroup.add(duct);
        }
      }
    } else if (b.style === 'pillar' && b.size[0] >= 4.0) {
      const ribCount = 4;
      for (let r = 0; r < ribCount; r++) {
        const rx = b.min[0] + 0.65 + (r / (ribCount - 1)) * (b.size[0] - 1.3);
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(0.22, b.size[1], b.size[2] + 0.18),
          darkSteelMat
        );
        rib.position.set(rx, b.center[1], b.center[2]);
        rib.receiveShadow = true;
        arenaGroup.add(rib);
      }
      const roofCap = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.24, 0.22, b.size[2] + 0.24),
        concreteCapMat
      );
      roofCap.position.set(b.center[0], b.max[1] + 0.11, b.center[2]);
      roofCap.receiveShadow = true;
      arenaGroup.add(roofCap);
      if (!isLow && b.size[0] >= 4.0 && b.size[2] >= 4.0) {
        const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.72, 0.92), hvacMat);
        hvac.position.set(b.center[0] + b.size[0] * 0.22, b.max[1] + 0.58, b.center[2] - b.size[2] * 0.18);
        hvac.castShadow = true;
        hvac.receiveShadow = true;
        arenaGroup.add(hvac);
        const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.22, 10), darkSteelMat);
        vent.position.set(hvac.position.x, b.max[1] + 1.02, hvac.position.z);
        arenaGroup.add(vent);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 2.2, 6), galvRailMat);
        mast.position.set(b.center[0] - b.size[0] * 0.28, b.max[1] + 1.32, b.center[2] + b.size[2] * 0.24);
        arenaGroup.add(mast);
      }
      if (isOutpost && (b.id === 'silo_ne' || b.id === 'silo_sw')) {
        // Elevated industrial service collar, hopper crown, twin exhaust pipes & amber warning beacon
        const collar = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.56, 0.18, b.size[2] + 0.56),
          rustSteelMat
        );
        collar.position.set(b.center[0], b.min[1] + 4.8, b.center[2]);
        arenaGroup.add(collar);
        if (!isLow) {
          const hopper = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.95, 1.25, 12), hvacMat);
          hopper.position.set(b.center[0], b.max[1] + 0.84, b.center[2]);
          arenaGroup.add(hopper);
          const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 2.2, 10), darkSteelMat);
          stack.position.set(b.center[0] + 0.85, b.max[1] + 1.32, b.center[2] - 0.85);
          arenaGroup.add(stack);
          const band = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.28, 10), hazardMat);
          band.position.set(b.center[0] + 0.85, b.max[1] + 2.05, b.center[2] - 0.85);
          arenaGroup.add(band);
        }
      }
      if (!isLow && b.size[1] >= 4.6) {
        const belt = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.28, 0.2, b.size[2] + 0.28),
          concreteCapMat
        );
        belt.position.set(b.center[0], b.min[1] + 3.4, b.center[2]);
        belt.receiveShadow = true;
        arenaGroup.add(belt);
      }
    } else if (b.style === 'wall') {
      const coping = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.18, 0.18, b.size[2] + 0.18),
        concreteCapMat
      );
      coping.position.set(b.center[0], b.max[1] + 0.09, b.center[2]);
      coping.receiveShadow = true;
      arenaGroup.add(coping);
      const isPerimeter = Math.abs(b.center[0]) > arenaHalf - 2 || Math.abs(b.center[2]) > arenaHalf - 2;
      if (!isLow && isPerimeter) {
        const longX = b.size[0] >= b.size[2];
        const span = longX ? b.size[0] : b.size[2];
        const buttressCount = Math.max(2, Math.floor(span / 9));
        for (let bi = 0; bi < buttressCount; bi++) {
          const t = (bi + 0.5) / buttressCount - 0.5;
          const bx = longX ? b.center[0] + t * (span - 4) : b.center[0];
          const bz = longX ? b.center[2] : b.center[2] + t * (span - 4);
          const buttress = new THREE.Mesh(
            new THREE.BoxGeometry(longX ? 0.44 : b.size[0] + 0.34, b.size[1] + 0.16, longX ? b.size[2] + 0.34 : 0.44),
            concreteCapMat
          );
          buttress.position.set(bx, b.center[1] + 0.04, bz);
          buttress.receiveShadow = true;
          arenaGroup.add(buttress);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), darkSteelMat);
          post.position.set(bx, b.max[1] + 0.52, bz);
          arenaGroup.add(post);
        }
        const topWire = new THREE.Mesh(
          new THREE.BoxGeometry(longX ? span : 0.05, 0.05, longX ? 0.05 : span),
          galvRailMat
        );
        topWire.position.set(b.center[0], b.max[1] + 0.82, b.center[2]);
        arenaGroup.add(topWire);
      }
      if (!isLow && !isPerimeter && b.size[1] >= 3.2) {
        const baseTrim = new THREE.Mesh(
          new THREE.BoxGeometry(b.size[0] + 0.16, 0.24, b.size[2] + 0.16),
          concreteCapMat
        );
        baseTrim.position.set(b.center[0], b.min[1] + 0.12, b.center[2]);
        arenaGroup.add(baseTrim);
        if (b.size[1] >= 5.2) {
          const belt = new THREE.Mesh(
            new THREE.BoxGeometry(b.size[0] + 0.22, 0.18, b.size[2] + 0.22),
            concreteCapMat
          );
          belt.position.set(b.center[0], b.min[1] + 3.5, b.center[2]);
          arenaGroup.add(belt);
        }
        const longX = b.size[0] >= b.size[2];
        const span = longX ? b.size[0] : b.size[2];
        if (span >= 4.2) {
          const winCount = Math.min(3, Math.max(1, Math.floor((span - 1.2) / 2.5)));
          const levels = b.size[1] >= 6.4 ? [2.25, 5.25] : [Math.min(b.size[1] * 0.56, 2.35)];
          for (const lvl of levels) {
            const wy = b.min[1] + lvl;
            for (let wi = 0; wi < winCount; wi++) {
              const offset = winCount === 1 ? 0 : -((winCount - 1) * 1.15) + wi * 2.3;
              const frameGeom = longX
                ? new THREE.BoxGeometry(1.44, 1.2, b.size[2] + 0.14)
                : new THREE.BoxGeometry(b.size[0] + 0.14, 1.2, 1.44);
              const frame = new THREE.Mesh(frameGeom, darkSteelMat);
              frame.position.set(
                longX ? b.center[0] + offset : b.center[0],
                wy,
                longX ? b.center[2] : b.center[2] + offset
              );
              arenaGroup.add(frame);
              const paneGeom = longX
                ? new THREE.BoxGeometry(1.24, 1.0, b.size[2] + 0.18)
                : new THREE.BoxGeometry(b.size[0] + 0.18, 1.0, 1.24);
              const pane = new THREE.Mesh(paneGeom, archGlassMat);
              pane.position.copy(frame.position);
              arenaGroup.add(pane);
              const mullionV = new THREE.Mesh(
                longX
                  ? new THREE.BoxGeometry(0.08, 1.04, b.size[2] + 0.22)
                  : new THREE.BoxGeometry(b.size[0] + 0.22, 1.04, 0.08),
                darkSteelMat
              );
              mullionV.position.copy(frame.position);
              arenaGroup.add(mullionV);
              const sillGeom = longX
                ? new THREE.BoxGeometry(1.58, 0.13, b.size[2] + 0.3)
                : new THREE.BoxGeometry(b.size[0] + 0.3, 0.13, 1.58);
              const sill = new THREE.Mesh(sillGeom, concreteCapMat);
              sill.position.set(frame.position.x, wy - 0.64, frame.position.z);
              arenaGroup.add(sill);
              const lintel = new THREE.Mesh(sillGeom, concreteCapMat);
              lintel.position.set(frame.position.x, wy + 0.64, frame.position.z);
              arenaGroup.add(lintel);
            }
          }
        }
      }
    }
  }

  if (isKillhouse && !isUltraLow) {
    // 1. Tactical CQB Floor: dark rubberized shoothouse floor pad + painted lane markings (3 lean build-owned materials)
    const khRubberMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x262b31, roughness: 0.86, metalness: 0.08 }));
    const khLaneMarkMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xd4a442, roughness: 0.72, metalness: 0.06 }));

    // Rubberized ballistic floor inside Central Shoothouse (15.4 x 11.6)
    const shFloor = new THREE.Mesh(new THREE.PlaneGeometry(15.4, 11.6), khRubberMat);
    shFloor.rotation.x = -Math.PI / 2;
    shFloor.position.set(0, 0.015, 0);
    shFloor.receiveShadow = !isLow;
    arenaGroup.add(shFloor);

    // West & East Cargo Lane rubberized staging strips
    for (const xLane of [-18, 18]) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 22.0), khRubberMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(xLane, 0.013, 0);
      strip.receiveShadow = !isLow;
      arenaGroup.add(strip);
      for (const zEdge of [-11.2, 11.2]) {
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.35), khLaneMarkMat);
        mark.rotation.x = -Math.PI / 2;
        mark.position.set(xLane, 0.017, zEdge);
        arenaGroup.add(mark);
      }
    }

    // Breach-entry safety strips at North/South Shoothouse entries & South Breach staging line
    for (const zBreach of [-6.2, 6.2, 15.0]) {
      const bStrip = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 0.42), hazardMat);
      bStrip.rotation.x = -Math.PI / 2;
      bStrip.position.set(0, 0.018, zBreach);
      arenaGroup.add(bStrip);
    }

    // 2. Central Shoothouse overhead open-grid tactical gantry truss + overhead range work-lights (no solid roof!)
    for (const xBeam of [-7.4, -3.2, 3.2, 7.4]) {
      const beamZ = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 11.8), darkSteelMat);
      beamZ.position.set(xBeam, 3.24, 0);
      arenaGroup.add(beamZ);
    }
    for (const zBeam of [-5.5, 0, 5.5]) {
      const beamX = new THREE.Mesh(new THREE.BoxGeometry(15.4, 0.24, 0.18), darkSteelMat);
      beamX.position.set(0, 3.24, zBeam);
      arenaGroup.add(beamX);
    }
    // Breach entry header lintels on North/South shoothouse gaps (y=2.92, above player height)
    for (const zGate of [-5.5, 5.5]) {
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.22, 0.44), hazardMat);
      lintel.position.set(0, 2.95, zGate);
      arenaGroup.add(lintel);
    }
    // 4 overhead glowing work-light housings mounted to the open truss
    if (!isLow) {
      for (const [lx, lz] of [[-3.2, -2.6], [3.2, -2.6], [-3.2, 2.6], [3.2, 2.6]]) {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.34), darkSteelMat);
        housing.position.set(lx, 3.06, lz);
        arenaGroup.add(housing);
        const bulb = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.22), sodiumBulbMat);
        bulb.rotation.x = Math.PI / 2;
        bulb.position.set(lx, 2.98, lz);
        arenaGroup.add(bulb);
      }
    }

    // 3. Overwatch Office (0, -18, 12x8x3.8) tactical control-tower framing & signage
    const overwatchSignMat = getKillhouseSignMaterial('overwatch', 'OVERWATCH CONTROL', 'RANGE SAFETY & TELEMETRY', '#5eb8e6');
    const shoothouseSignMat = getKillhouseSignMaterial('shoothouse', 'SHOOTHOUSE — LIVE CQB', 'SECTOR ZERO — RANGE 01', '#e0a238');
    const westCargoSignMat = getKillhouseSignMaterial('west_cargo', 'WEST CARGO LANE', 'BREACH BAY 01', '#d98438');
    const eastCargoSignMat = getKillhouseSignMaterial('east_cargo', 'EAST CARGO LANE', 'BREACH BAY 02', '#5ea882');

    const officeCornice = new THREE.Mesh(new THREE.BoxGeometry(12.48, 0.26, 8.48), darkSteelMat);
    officeCornice.position.set(0, 3.74, -18);
    officeCornice.receiveShadow = !isLow;
    arenaGroup.add(officeCornice);
    for (const px of [-6.05, -2.0, 2.0, 6.05]) {
      for (const pz of [-22.05, -13.95]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.8, 0.26), darkSteelMat);
        pil.position.set(px, 1.9, pz);
        arenaGroup.add(pil);
      }
    }
    // Overwatch illuminated header signboard facing the Shoothouse (y=5.65, above 2nd-floor rail)
    const owFrame = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.45, 0.16), darkSteelMat);
    owFrame.position.set(0, 5.65, -13.68);
    arenaGroup.add(owFrame);
    const owFace = new THREE.Mesh(new THREE.PlaneGeometry(5.3, 1.25), overwatchSignMat);
    owFace.position.set(0, 5.65, -13.58);
    arenaGroup.add(owFace);
    for (const sx of [-2.2, 2.2]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 0.1), darkSteelMat);
      strut.position.set(sx, 4.95, -13.68);
      arenaGroup.add(strut);
    }

    // 4. Perimeter wall tactical range signage & horizontal steel conduit rail
    const perimSignGeom = new THREE.PlaneGeometry(6.6, 2.05);
    const perimSigns = [
      { x: 0, z: -arenaHalf + 0.74, ry: 0, mat: overwatchSignMat },
      { x: 0, z: arenaHalf - 0.74, ry: Math.PI, mat: shoothouseSignMat },
      { x: -arenaHalf + 0.74, z: 0, ry: Math.PI / 2, mat: westCargoSignMat },
      { x: arenaHalf - 0.74, z: 0, ry: -Math.PI / 2, mat: eastCargoSignMat },
    ];
    for (const ps of perimSigns) {
      const sMesh = new THREE.Mesh(perimSignGeom, ps.mat);
      sMesh.position.set(ps.x, 5.2, ps.z);
      sMesh.rotation.y = ps.ry;
      arenaGroup.add(sMesh);
    }
    if (!isLow) {
      const bandNS = new THREE.BoxGeometry(arenaHalf * 2 - 1.2, 0.28, 0.2);
      const bandEW = new THREE.BoxGeometry(0.2, 0.28, arenaHalf * 2 - 1.2);
      for (const zSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandNS, darkSteelMat);
        bMesh.position.set(0, 3.8, zSide * (arenaHalf - 0.72));
        arenaGroup.add(bMesh);
      }
      for (const xSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandEW, darkSteelMat);
        bMesh.position.set(xSide * (arenaHalf - 0.72), 3.8, 0);
        arenaGroup.add(bMesh);
      }
    }
  }

  if (isAiub && !isUltraLow) {
    // 1. Campus Grounds: warm travertine pedestrian promenades, courtyard plazas, lawn curb & athletic field lines
    const campusWalkMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xbdb6a6, roughness: 0.88, metalness: 0.03 }));
    const campusNavyMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x22466e, roughness: 0.62, metalness: 0.24 }));
    const campusTrimWhiteMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xe6e3da, roughness: 0.84, metalness: 0.03 }));

    // N-S Main Academic Promenade (D-Building <-> Central Field <-> Annex Hall)
    const walkNS = new THREE.Mesh(new THREE.PlaneGeometry(10.0, arenaHalf * 2 - 4.0), campusWalkMat);
    walkNS.rotation.x = -Math.PI / 2;
    walkNS.position.set(0, 0.012, 0);
    walkNS.receiveShadow = !isLow;
    arenaGroup.add(walkNS);

    // E-W Campus Crosswalk (Sky Bridge <-> Central Field <-> Main Gate)
    const walkEW = new THREE.Mesh(new THREE.PlaneGeometry(arenaHalf * 2 - 4.0, 9.6), campusWalkMat);
    walkEW.rotation.x = -Math.PI / 2;
    walkEW.position.set(0, 0.011, 0);
    walkEW.receiveShadow = !isLow;
    arenaGroup.add(walkEW);

    // Perimeter stone curb border framing the 24x22 central grass lawn
    for (const zEdge of [-11.2, 11.2]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(24.8, 0.06, 0.45), campusTrimWhiteMat);
      curb.position.set(0, 0.03, zEdge);
      curb.receiveShadow = !isLow;
      arenaGroup.add(curb);
    }
    for (const xEdge of [-12.2, 12.2]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 22.8), campusTrimWhiteMat);
      curb.position.set(xEdge, 0.03, 0);
      curb.receiveShadow = !isLow;
      arenaGroup.add(curb);
    }

    // Crisp athletic field touchlines & center halfway line on top of the 24x22 lawn (y=0.028)
    for (const zLine of [-9.5, 0, 9.5]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(21.0, 0.16), campusTrimWhiteMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(0, 0.028, zLine);
      arenaGroup.add(line);
    }
    for (const xLine of [-10.5, 10.5]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 19.16), campusTrimWhiteMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(xLine, 0.028, 0);
      arenaGroup.add(line);
    }

    // 2. D-Building (0, -24) & Annex Hall (0, 24) Academic Architecture & Neutral Campus Signage
    const northPavSignMat = getAiubSignMaterial('north_pav', 'NORTH PAVILION', 'SCIENCE & ENGINEERING', '#1f5a99');
    const annexSignMat = getAiubSignMaterial('annex', 'ANNEX HALL', 'ACADEMIC COMMONS', '#1f5a99');
    const gateSignMat = getAiubSignMaterial('gate', 'MAIN CAMPUS GATE', 'EAST PROMENADE — SECTOR 01', '#22466e');
    const westSignMat = getAiubSignMaterial('west', 'SKY WALKWAY', 'WEST COURTYARD & LIBRARY', '#2c6652');

    const acadBldgs = [
      { z: -24, signMat: northPavSignMat, faceZ: -18.62, faceRot: 0 },
      { z: 24, signMat: annexSignMat, faceZ: 18.62, faceRot: Math.PI },
    ];
    for (const bcfg of acadBldgs) {
      // Navy architectural roofline fascia band + crisp white stone cornice
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(14.48, 0.32, 10.48), campusNavyMat);
      fascia.position.set(0, 3.88, bcfg.z);
      fascia.receiveShadow = !isLow;
      arenaGroup.add(fascia);

      for (const px of [-7.05, -2.1, 2.1, 7.05]) {
        for (const pz of [bcfg.z - 5.05, bcfg.z + 5.05]) {
          const pil = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.92, 0.28), concreteCapMat);
          pil.position.set(px, 1.96, pz);
          arenaGroup.add(pil);
        }
      }

      // Academic header signboard mounted cleanly above the 2nd-floor parapet rail
      const frame = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.48, 0.16), campusNavyMat);
      frame.position.set(0, 5.9, bcfg.faceZ);
      arenaGroup.add(frame);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(5.3, 1.28), bcfg.signMat);
      face.position.set(0, 5.9, bcfg.faceZ + (bcfg.faceRot === 0 ? 0.1 : -0.1));
      face.rotation.y = bcfg.faceRot;
      arenaGroup.add(face);
      for (const sx of [-2.2, 2.2]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.1), darkSteelMat);
        strut.position.set(sx, 5.15, bcfg.faceZ);
        arenaGroup.add(strut);
      }
    }

    // Main Gate Beam neutral portal signboard facing Central Field (x=30.52, y=7.0, z=0)
    const gateSign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.1), gateSignMat);
    gateSign.position.set(30.56, 7.0, 0);
    gateSign.rotation.y = -Math.PI / 2;
    arenaGroup.add(gateSign);

    // 3. Perimeter Campus Wall Architectural Band & Directional Signage
    const perimSignGeom = new THREE.PlaneGeometry(7.2, 2.2);
    const perimSigns = [
      { x: 0, z: -arenaHalf + 0.74, ry: 0, mat: northPavSignMat },
      { x: 0, z: arenaHalf - 0.74, ry: Math.PI, mat: annexSignMat },
      { x: -arenaHalf + 0.74, z: 0, ry: Math.PI / 2, mat: westSignMat },
      { x: arenaHalf - 0.74, z: 0, ry: -Math.PI / 2, mat: gateSignMat },
    ];
    for (const ps of perimSigns) {
      const sMesh = new THREE.Mesh(perimSignGeom, ps.mat);
      sMesh.position.set(ps.x, 5.8, ps.z);
      sMesh.rotation.y = ps.ry;
      arenaGroup.add(sMesh);
    }
    if (!isLow) {
      const bandNS = new THREE.BoxGeometry(arenaHalf * 2 - 1.2, 0.34, 0.22);
      const bandEW = new THREE.BoxGeometry(0.22, 0.34, arenaHalf * 2 - 1.2);
      for (const zSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandNS, campusNavyMat);
        bMesh.position.set(0, 4.4, zSide * (arenaHalf - 0.72));
        arenaGroup.add(bMesh);
      }
      for (const xSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandEW, campusNavyMat);
        bMesh.position.set(xSide * (arenaHalf - 0.72), 4.4, 0);
        arenaGroup.add(bMesh);
      }
    }
  }

  if (isOutpost && !isUltraLow) {
    // 1. Industrial Foundry Yard: heavy concrete/asphalt haul roads, loading aprons, South Helipad, & drainage grates
    const yardAsphaltMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x35393e, roughness: 0.9, metalness: 0.06 }));
    const apronConcreteMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x626059, roughness: 0.92, metalness: 0.04 }));
    const yardYellowMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xd4a442, roughness: 0.78, metalness: 0.04 }));
    const yardWhiteMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xcac6bc, roughness: 0.82, metalness: 0.04 }));
    const drainGrateMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x26292d, roughness: 0.65, metalness: 0.72 }));

    // N-S Foundry Haul Road (between North Trench, Central Foundry, and South Helipad)
    const haulNS = new THREE.Mesh(new THREE.PlaneGeometry(16.0, arenaHalf * 2 - 4.0), yardAsphaltMat);
    haulNS.rotation.x = -Math.PI / 2;
    haulNS.position.set(0, 0.013, 0);
    haulNS.receiveShadow = !isLow;
    arenaGroup.add(haulNS);

    // E-W Industrial Freight Lane (connecting West Yard & East Dock)
    const haulEW = new THREE.Mesh(new THREE.PlaneGeometry(arenaHalf * 2 - 4.0, 14.0), yardAsphaltMat);
    haulEW.rotation.x = -Math.PI / 2;
    haulEW.position.set(0, 0.011, 0);
    haulEW.receiveShadow = !isLow;
    arenaGroup.add(haulEW);

    // Central Foundry concrete loading aprons (North & South doors)
    for (const zApron of [-11.5, 11.5]) {
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(20.0, 8.5), apronConcreteMat);
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(0, 0.016, zApron);
      apron.receiveShadow = !isLow;
      arenaGroup.add(apron);

      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(19.6, 0.55), hazardMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(0, 0.019, zApron + (zApron < 0 ? -4.0 : 4.0));
      arenaGroup.add(stripe);
    }

    // West Yard & East Dock loading bay pads
    for (const xBay of [-34, 34]) {
      const bay = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 12.0), apronConcreteMat);
      bay.rotation.x = -Math.PI / 2;
      bay.position.set(xBay, 0.015, 0);
      bay.receiveShadow = !isLow;
      arenaGroup.add(bay);
      for (const zEdge of [-5.8, 5.8]) {
        const edge = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 0.26), yardYellowMat);
        edge.rotation.x = -Math.PI / 2;
        edge.position.set(xBay, 0.018, zEdge);
        arenaGroup.add(edge);
      }
    }

    // South Helipad (0, 32) painted pad + H marking
    const padBase = new THREE.Mesh(new THREE.CircleGeometry(6.8, 24), apronConcreteMat);
    padBase.rotation.x = -Math.PI / 2;
    padBase.position.set(0, 0.016, 32);
    padBase.receiveShadow = !isLow;
    arenaGroup.add(padBase);
    const padRing = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.2, 24), yardYellowMat);
    padRing.rotation.x = -Math.PI / 2;
    padRing.position.set(0, 0.019, 32);
    arenaGroup.add(padRing);
    for (const hx of [-1.7, 1.7]) {
      const leg = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 4.8), yardWhiteMat);
      leg.rotation.x = -Math.PI / 2;
      leg.position.set(hx, 0.02, 32);
      arenaGroup.add(leg);
    }
    const hCross = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.75), yardWhiteMat);
    hCross.rotation.x = -Math.PI / 2;
    hCross.position.set(0, 0.02, 32);
    arenaGroup.add(hCross);

    // Subtle haul road shoulder lines & drainage grates
    const grateGeom = new THREE.PlaneGeometry(0.9, 2.2);
    for (const xSide of [-8.2, 8.2]) {
      for (const zGrate of [-34, -20, 20, 34]) {
        const grate = new THREE.Mesh(grateGeom, drainGrateMat);
        grate.rotation.x = -Math.PI / 2;
        grate.position.set(xSide, 0.017, zGrate);
        arenaGroup.add(grate);
      }
    }

    // 2. Central Foundry (0, 0, 16x12x4.0) architectural detailing, rooftop exhausts & signage
    const foundrySignMat = getOutpostSignMaterial('foundry', 'CENTRAL FOUNDRY', 'SECTOR ZERO — SMELTER OPS', '#d98a36');
    const northSignMat = getOutpostSignMaterial('north', 'INDUSTRIAL ZONE', 'AUTHORIZED PERSONNEL ONLY', '#c99c38');
    const southSignMat = getOutpostSignMaterial('south', 'LOADING AREA', 'SOUTH HELIPAD — BAY 04', '#d98a36');
    const westSignMat = getOutpostSignMaterial('west', 'MAINTENANCE', 'WEST YARD — SECTOR 02', '#7a9ea8');
    const eastSignMat = getOutpostSignMaterial('east', 'EAST DOCK', 'FREIGHT & LOGISTICS', '#8fa368');

    // Heavy structural steel cornice & corner/mid-span I-beam pilasters on Central Foundry
    const foundryCornice = new THREE.Mesh(new THREE.BoxGeometry(16.48, 0.26, 12.48), rustSteelMat);
    foundryCornice.position.set(0, 3.88, 0);
    foundryCornice.receiveShadow = !isLow;
    arenaGroup.add(foundryCornice);

    for (const px of [-8.06, -2.2, 2.2, 8.06]) {
      for (const pz of [-6.06, 6.06]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.95, 0.32), darkSteelMat);
        pil.position.set(px, 1.98, pz);
        arenaGroup.add(pil);
      }
    }

    // North & South Foundry illuminated header signboards (mounted cleanly above 2nd-floor parapet at y=5.95)
    for (const dir of [-1, 1]) {
      const zSign = dir * 6.08;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.55, 0.2), darkSteelMat);
      frame.position.set(0, 5.95, zSign);
      arenaGroup.add(frame);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 1.35), foundrySignMat);
      face.position.set(0, 5.95, zSign + dir * 0.12);
      face.rotation.y = dir > 0 ? 0 : Math.PI;
      arenaGroup.add(face);
      for (const sx of [-2.5, 2.5]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.95, 0.14), darkSteelMat);
        strut.position.set(sx, 5.2, zSign);
        arenaGroup.add(strut);
      }
    }

    // Twin Foundry rooftop exhaust smokestacks + industrial blower housing on non-blocking west corners
    if (!isLow) {
      for (const zStack of [-4.9, 4.9]) {
        const stackBase = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.85, 1.4), hvacMat);
        stackBase.position.set(-7.1, 4.65, zStack);
        arenaGroup.add(stackBase);
        const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 4.6, 10), darkSteelMat);
        chimney.position.set(-7.1, 7.25, zStack);
        arenaGroup.add(chimney);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.35, 10), rustSteelMat);
        rim.position.set(-7.1, 9.35, zStack);
        arenaGroup.add(rim);
      }
    }

    // 3. Perimeter wall restrained signage & horizontal steel reveal band
    const perimSignGeom = new THREE.PlaneGeometry(7.6, 2.35);
    const perimSigns = [
      { x: 0, z: -arenaHalf + 0.74, ry: 0, mat: northSignMat },
      { x: 0, z: arenaHalf - 0.74, ry: Math.PI, mat: southSignMat },
      { x: -arenaHalf + 0.74, z: 0, ry: Math.PI / 2, mat: westSignMat },
      { x: arenaHalf - 0.74, z: 0, ry: -Math.PI / 2, mat: eastSignMat },
    ];
    for (const ps of perimSigns) {
      const sMesh = new THREE.Mesh(perimSignGeom, ps.mat);
      sMesh.position.set(ps.x, 5.8, ps.z);
      sMesh.rotation.y = ps.ry;
      arenaGroup.add(sMesh);
    }
    if (!isLow) {
      const bandNS = new THREE.BoxGeometry(arenaHalf * 2 - 1.2, 0.36, 0.24);
      const bandEW = new THREE.BoxGeometry(0.24, 0.36, arenaHalf * 2 - 1.2);
      for (const zSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandNS, rustSteelMat);
        bMesh.position.set(0, 4.4, zSide * (arenaHalf - 0.72));
        arenaGroup.add(bMesh);
      }
      for (const xSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandEW, rustSteelMat);
        bMesh.position.set(xSide * (arenaHalf - 0.72), 4.4, 0);
        arenaGroup.add(bMesh);
      }
    }
  }

  if (isDistrict && !isUltraLow) {
    // 1. Urban asphalt Main Boulevard (N-S) & Cross Avenue (E-W), merged into arenaGroup
    const asphaltMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x2d3239, roughness: 0.88, metalness: 0.06 }));
    const sidewalkTrimMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x737982, roughness: 0.9, metalness: 0.04 }));
    const roadYellowMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xd9b85b, roughness: 0.78, metalness: 0.04 }));
    const roadWhiteMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xcfd6de, roughness: 0.8, metalness: 0.04 }));

    const blvdNS = new THREE.Mesh(new THREE.PlaneGeometry(21.6, arenaHalf * 2 - 2.4), asphaltMat);
    blvdNS.rotation.x = -Math.PI / 2;
    blvdNS.position.set(0, 0.014, 0);
    blvdNS.receiveShadow = !isLow;
    arenaGroup.add(blvdNS);

    const aveEW = new THREE.Mesh(new THREE.PlaneGeometry(arenaHalf * 2 - 2.4, 14.8), asphaltMat);
    aveEW.rotation.x = -Math.PI / 2;
    aveEW.position.set(0, 0.012, 0);
    aveEW.receiveShadow = !isLow;
    arenaGroup.add(aveEW);

    // Flush curb borders along N-S Boulevard & E-W Avenue (split around central intersection)
    for (const side of [-1, 1]) {
      for (const zSeg of [-27.2, 27.2]) {
        const curbNS = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 38.6), sidewalkTrimMat);
        curbNS.position.set(side * 11.0, 0.02, zSeg);
        curbNS.receiveShadow = !isLow;
        arenaGroup.add(curbNS);
      }
      for (const xSeg of [-29.0, 29.0]) {
        const curbEW = new THREE.Mesh(new THREE.BoxGeometry(35.0, 0.04, 0.45), sidewalkTrimMat);
        curbEW.position.set(xSeg, 0.02, side * 7.6);
        curbEW.receiveShadow = !isLow;
        arenaGroup.add(curbEW);
      }
    }

    // Double yellow centerlines & dashed lane dividers
    const dblLineGeomNS = new THREE.PlaneGeometry(0.14, 11.0);
    for (const zCenter of [-38.5, 38.5]) {
      for (const dx of [-0.2, 0.2]) {
        const line = new THREE.Mesh(dblLineGeomNS, roadYellowMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(dx, 0.018, zCenter);
        arenaGroup.add(line);
      }
    }
    const dblLineGeomEW = new THREE.PlaneGeometry(28.0, 0.14);
    for (const xCenter of [-30.0, 30.0]) {
      for (const dz of [-0.2, 0.2]) {
        const line = new THREE.Mesh(dblLineGeomEW, roadYellowMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(xCenter, 0.018, dz);
        arenaGroup.add(line);
      }
    }
    const dashGeomNS = new THREE.PlaneGeometry(0.2, 2.2);
    for (const xLane of [-5.5, 5.5]) {
      for (const zDash of [-42, -36, -15, -11, 11, 15, 36, 42]) {
        const dash = new THREE.Mesh(dashGeomNS, roadWhiteMat);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(xLane, 0.018, zDash);
        arenaGroup.add(dash);
      }
    }

    // Zebra crosswalks around central Main Blvd intersection
    const xwalkNS = new THREE.PlaneGeometry(0.75, 2.6);
    for (const zWalk of [-9.2, 9.2]) {
      for (let sx = -8.5; sx <= 8.5; sx += 1.7) {
        const bar = new THREE.Mesh(xwalkNS, roadWhiteMat);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(sx, 0.019, zWalk);
        arenaGroup.add(bar);
      }
    }
    const xwalkEW = new THREE.PlaneGeometry(2.6, 0.75);
    for (const xWalk of [-13.0, 13.0]) {
      for (let sz = -5.4; sz <= 5.4; sz += 1.8) {
        const bar = new THREE.Mesh(xwalkEW, roadWhiteMat);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(xWalk, 0.019, sz);
        arenaGroup.add(bar);
      }
    }

    // 2. North HQ & South Depot architectural facade detailing + sector signage
    const nhqSignMat = getDistrictSignMaterial('nhq', 'NORTH HQ', 'SECTOR 04 — COMMAND', '#e6a84c');
    const sdepSignMat = getDistrictSignMaterial('sdep', 'SOUTH DEPOT', 'TRANSIT & LOGISTICS', '#5ec2e6');
    const westSignMat = getDistrictSignMaterial('west', 'WEST ALLEY', 'INDUSTRIAL ACCESS', '#d98a4e');
    const eastSignMat = getDistrictSignMaterial('east', 'EAST MARKET', 'COMMERCIAL PLAZA', '#63c4a7');

    const bldgConfigs = [
      { z: -24, signMat: nhqSignMat, faceSignZ: -18.62, faceRot: 0 },
      { z: 24, signMat: sdepSignMat, faceSignZ: 18.62, faceRot: Math.PI },
    ];
    for (const cfg of bldgConfigs) {
      // Facade cornice belt at roofline y=3.86
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.24, 10.4), concreteCapMat);
      cornice.position.set(0, 3.86, cfg.z);
      cornice.receiveShadow = !isLow;
      arenaGroup.add(cornice);

      // Vertical corner & entrance-flanking pilasters
      for (const px of [-7.05, -2.05, 2.05, 7.05]) {
        for (const pz of [cfg.z - 5.05, cfg.z + 5.05]) {
          const pil = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.9, 0.28), darkSteelMat);
          pil.position.set(px, 1.95, pz);
          arenaGroup.add(pil);
        }
      }

      // Rooftop illuminated header signboard facing Main Blvd (above 2nd-floor rail, zero sightline block)
      const signFrame = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.55, 0.18), darkSteelMat);
      signFrame.position.set(0, 5.95, cfg.faceSignZ);
      arenaGroup.add(signFrame);
      const signFace = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 1.35), cfg.signMat);
      signFace.position.set(0, 5.95, cfg.faceSignZ + (cfg.faceRot === 0 ? 0.11 : -0.11));
      signFace.rotation.y = cfg.faceRot;
      arenaGroup.add(signFace);

      // Side parapet sign struts
      for (const sx of [-2.4, 2.4]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.12), darkSteelMat);
        strut.position.set(sx, 5.2, cfg.faceSignZ);
        arenaGroup.add(strut);
      }

      // Rooftop comms mast on west corner of roof parapet (non-blocking)
      if (!isLow) {
        const roofMast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 3.2, 6), galvRailMat);
        roofMast.position.set(-6.7, 6.8, cfg.z + (cfg.z < 0 ? -4.7 : 4.7));
        arenaGroup.add(roofMast);
      }
    }

    // 3. Perimeter urban architectural horizontal reveal bands & district wall signage
    const perimSignGeom = new THREE.PlaneGeometry(7.2, 2.25);
    const perimSigns = [
      { x: 0, z: -arenaHalf + 0.74, ry: 0, mat: nhqSignMat },
      { x: 0, z: arenaHalf - 0.74, ry: Math.PI, mat: sdepSignMat },
      { x: -arenaHalf + 0.74, z: 0, ry: Math.PI / 2, mat: westSignMat },
      { x: arenaHalf - 0.74, z: 0, ry: -Math.PI / 2, mat: eastSignMat },
    ];
    for (const ps of perimSigns) {
      const sMesh = new THREE.Mesh(perimSignGeom, ps.mat);
      sMesh.position.set(ps.x, 5.8, ps.z);
      sMesh.rotation.y = ps.ry;
      arenaGroup.add(sMesh);
    }
    if (!isLow) {
      // Mid-height architectural reveal band along all 4 perimeter walls
      const bandNS = new THREE.BoxGeometry(arenaHalf * 2 - 1.2, 0.34, 0.22);
      const bandEW = new THREE.BoxGeometry(0.22, 0.34, arenaHalf * 2 - 1.2);
      for (const zSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandNS, concreteCapMat);
        bMesh.position.set(0, 4.4, zSide * (arenaHalf - 0.72));
        arenaGroup.add(bMesh);
      }
      for (const xSide of [-1, 1]) {
        const bMesh = new THREE.Mesh(bandEW, concreteCapMat);
        bMesh.position.set(xSide * (arenaHalf - 0.72), 4.4, 0);
        arenaGroup.add(bMesh);
      }
    }
  }

  if (isCompound && !isUltraLow) {
    const signGeom = new THREE.PlaneGeometry(6.4, 2.4);
    const signMat = getCompoundSignMaterial();
    const signPlacements = [
      [0, -arenaHalf + 0.012, 0],
      [0, arenaHalf - 0.012, Math.PI],
      [-arenaHalf + 0.012, 0, Math.PI / 2],
      [arenaHalf - 0.012, 0, -Math.PI / 2],
    ];
    for (const [x, z, rotationY] of signPlacements) {
      const sign = new THREE.Mesh(signGeom, signMat);
      sign.position.set(x, 4.65, z);
      sign.rotation.y = rotationY;
      sign.castShadow = false;
      sign.receiveShadow = false;
      arenaGroup.add(sign);
    }
  }

  let rubbleInst = null;
  if (!isUltraLow) {
    const rubbleGeom = new THREE.DodecahedronGeometry(0.18, 0);
    const rubbleMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x5c5952, roughness: 0.94, metalness: 0.02 }));
    const rubbleCount = 90;
    rubbleInst = new THREE.InstancedMesh(rubbleGeom, rubbleMat, rubbleCount);
    rubbleInst.receiveShadow = !isLow;
    rubbleInst.castShadow = false;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < rubbleCount; i++) {
      const angle = (i * 2.39996) % (Math.PI * 2);
      const radius = 5.5 + ((i * 17.3) % (arenaHalf - 7));
      const rx = Math.cos(angle) * radius;
      const rz = Math.sin(angle) * radius;
      const sx = 0.55 + ((i * 37) % 100) / 85;
      const sy = 0.28 + ((i * 53) % 100) / 170;
      const sz = 0.55 + ((i * 71) % 100) / 85;
      dummy.position.set(rx, sy * 0.11, rz);
      dummy.rotation.set((i * 1.1) % 3, (i * 2.3) % 6, (i * 0.7) % 3);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      rubbleInst.setMatrixAt(i, dummy.matrix);
    }
    rubbleInst.instanceMatrix.needsUpdate = true;
    arenaGroup.add(rubbleInst);

    const lampHousingMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x26292d, roughness: 0.55, metalness: 0.82 }));

    const floodPositions = isDistrict
      ? [
          [-37, 13.5, -37],
          [37, 13.5, -37],
          [-37, 13.5, 37],
          [37, 13.5, 37],
        ]
      : isOutpost
        ? [
            [-41, 14.0, -41],
            [41, 14.0, -41],
            [-41, 14.0, 41],
            [41, 14.0, 41],
          ]
        : isAiub
          ? [
              [-36, 13.0, -36],
              [36, 13.0, -36],
              [-36, 13.0, 36],
              [36, 13.0, 36],
            ]
          : isKillhouse
            ? [
                [-27.5, 11.8, -27.5],
                [27.5, 11.8, -27.5],
                [-27.5, 11.8, 27.5],
                [27.5, 11.8, 27.5],
              ]
            : [
                [-23, 12.2, -23],
                [23, 12.2, -23],
                [-23, 12.2, 23],
                [23, 12.2, 23],
              ];
    for (const [fx, fy, fz] of floodPositions) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, fy, 8), lampHousingMat);
      mast.position.set(fx * 1.12, fy / 2, fz * 1.12);
      mast.castShadow = !isLow;
      arenaGroup.add(mast);

      const crossArm = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 0.22), lampHousingMat);
      crossArm.position.set(fx * 1.06, fy, fz * 1.06);
      crossArm.lookAt(0, fy, 0);
      arenaGroup.add(crossArm);

      const head = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.72), lampHousingMat);
      head.position.set(fx * 1.04, fy - 0.1, fz * 1.04);
      head.lookAt(0, 0, 0);
      arenaGroup.add(head);

      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 0.3), sodiumBulbMat);
      panel.position.set(fx * 1.02, fy - 0.18, fz * 1.02);
      panel.lookAt(0, 0, 0);
      arenaGroup.add(panel);
    }

    if (isCompound) {
      const bermMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x4c5141, roughness: 0.98, metalness: 0.01, flatShading: true }));
      const bermGeom = new THREE.DodecahedronGeometry(1, 1);
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2 + 0.18;
        const height = 6.5 + (i % 3) * 1.2;
        const berm = new THREE.Mesh(bermGeom, bermMat);
        const radius = 43 + (i % 2) * 5;
        berm.position.set(Math.cos(angle) * radius, height * 0.38, Math.sin(angle) * radius);
        berm.scale.set(9 + (i % 3) * 1.5, height, 7 + (i % 2) * 2);
        berm.castShadow = false;
        berm.receiveShadow = false;
        arenaGroup.add(berm);
      }

      const towerPositions = [[0, -39], [39, 0], [0, 39], [-39, 0]];
      const windowFrontGeom = new THREE.BoxGeometry(2.2, 0.7, 0.04);
      const windowSideGeom = new THREE.BoxGeometry(0.04, 0.7, 2.2);
      for (const [tx, tz] of towerPositions) {
        for (const xSide of [-1, 1]) {
          for (const zSide of [-1, 1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 10.2, 0.2), darkSteelMat);
            leg.position.set(tx + xSide * 1.15, 5.1, tz + zSide * 1.15);
            leg.castShadow = false;
            leg.receiveShadow = false;
            arenaGroup.add(leg);
          }
        }

        const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.4, 3.0), materials.pillar);
        cabin.position.set(tx, 11.4, tz);
        cabin.castShadow = false;
        cabin.receiveShadow = false;
        arenaGroup.add(cabin);

        const roof = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.2, 3.5), concreteCapMat);
        roof.position.set(tx, 12.7, tz);
        roof.castShadow = false;
        roof.receiveShadow = false;
        arenaGroup.add(roof);

        if (!isLow) {
          for (const side of [-1, 1]) {
            const frontWindow = new THREE.Mesh(windowFrontGeom, archGlassMat);
            frontWindow.position.set(tx, 11.4, tz + side * 1.52);
            frontWindow.castShadow = false;
            frontWindow.receiveShadow = false;
            arenaGroup.add(frontWindow);

            const sideWindow = new THREE.Mesh(windowSideGeom, archGlassMat);
            sideWindow.position.set(tx + side * 1.52, 11.4, tz);
            sideWindow.castShadow = false;
            sideWindow.receiveShadow = false;
            arenaGroup.add(sideWindow);
          }
          const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 2.4, 6), galvRailMat);
          antenna.position.set(tx, 14.0, tz);
          antenna.castShadow = false;
          antenna.receiveShadow = false;
          arenaGroup.add(antenna);
          const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.2), sodiumBulbMat);
          beacon.position.set(tx, 15.3, tz);
          beacon.castShadow = false;
          beacon.receiveShadow = false;
          arenaGroup.add(beacon);
        }
      }
    } else if (isDistrict) {
      // Coherent dusk urban skyline (stepped towers, rooftop penthouses, aviation beacons, no silos)
      const makeUrbanFacadeTex = (tintHex, litChance) => {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 512;
        const ctx = c.getContext('2d');
        ctx.fillStyle = tintHex;
        ctx.fillRect(0, 0, 256, 512);
        for (let row = 0; row < 16; row++) {
          const y = row * 32;
          ctx.fillStyle = 'rgba(12,16,22,0.52)';
          ctx.fillRect(0, y, 256, 7);
          for (let col = 0; col < 6; col++) {
            const x = 10 + col * 40;
            const seed = Math.sin(row * 23.1 + col * 47.3) * 43758.5453;
            const rnd = seed - Math.floor(seed);
            if (rnd < litChance) {
              ctx.fillStyle = rnd < litChance * 0.48 ? '#ffcf88' : '#a9d0ee';
            } else {
              ctx.fillStyle = '#18202a';
            }
            ctx.fillRect(x, y + 10, 28, 17);
            ctx.fillStyle = 'rgba(255,255,255,0.09)';
            ctx.fillRect(x, y + 10, 28, 3);
          }
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        return tex;
      };
      const urbanSkyTexA = owned.ownTexture(makeUrbanFacadeTex('#3b424c', 0.36));
      const urbanSkyMatA = owned.ownMaterial(new THREE.MeshStandardMaterial({
        map: urbanSkyTexA,
        color: 0xa2aab4,
        roughness: 0.78,
        metalness: 0.24,
      }));
      const urbanSkyTexB = owned.ownTexture(makeUrbanFacadeTex('#4a4648', 0.28));
      const urbanSkyMatB = owned.ownMaterial(new THREE.MeshStandardMaterial({
        map: urbanSkyTexB,
        color: 0x9ca0a8,
        roughness: 0.82,
        metalness: 0.18,
      }));
      const aviationRedMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
        color: 0xff453a,
        emissive: 0xff2d20,
        emissiveIntensity: 1.8,
        roughness: 0.25,
      }));
      sharedSkylineMat = urbanSkyMatA;
      const towerCount = 24;
      for (let i = 0; i < towerCount; i++) {
        const angle = (i / towerCount) * Math.PI * 2 + 0.08;
        const dist = arenaHalf + 18 + (i % 3) * 11;
        const w = 9 + (i % 3) * 3.5;
        const d = 8.5 + ((i + 1) % 3) * 3.0;
        const h = 18 + ((i * 11) % 28);
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        const mat = i % 2 === 0 ? urbanSkyMatA : urbanSkyMatB;

        const baseTower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        baseTower.position.set(bx, h / 2 - 1.5, bz);
        baseTower.rotation.y = angle;
        arenaGroup.add(baseTower);

        // Stepped upper penthouse on taller towers
        if (h >= 28) {
          const phH = 5.5 + (i % 3) * 2.2;
          const ph = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, phH, d * 0.62), mat);
          ph.position.set(bx, h - 1.5 + phH / 2, bz);
          ph.rotation.y = angle;
          arenaGroup.add(ph);

          if (!isLow) {
            const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4.2, 5), darkSteelMat);
            spire.position.set(bx, h - 1.5 + phH + 2.1, bz);
            arenaGroup.add(spire);
            const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), aviationRedMat);
            beacon.position.set(bx, h - 1.5 + phH + 4.3, bz);
            arenaGroup.add(beacon);
          }
        }
      }
    } else if (isOutpost) {
      // Dawn industrial skyline: distant factory halls, twin smokestacks, storage tanks & water towers (strictly outside arenaHalf=52)
      const factoryBodyMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x4b4f54, roughness: 0.86, metalness: 0.24 }));
      const factoryRoofMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x3b3e42, roughness: 0.82, metalness: 0.35 }));
      const stackMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x5c5752, roughness: 0.84, metalness: 0.22 }));
      const stackBeaconMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
        color: 0xff5a36,
        emissive: 0xff3b20,
        emissiveIntensity: 1.6,
        roughness: 0.25,
      }));
      sharedSkylineMat = factoryBodyMat;
      const horizonCount = 20;
      for (let i = 0; i < horizonCount; i++) {
        const angle = (i / horizonCount) * Math.PI * 2 + 0.12;
        const dist = arenaHalf + 22 + (i % 3) * 11;
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        const kind = i % 4;

        if (kind === 0) {
          // Industrial factory hall with pitched clerestory + tall smokestack
          const fw = 15 + (i % 3) * 4;
          const fh = 11 + (i % 3) * 3;
          const fd = 10 + (i % 2) * 3;
          const hall = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, fd), factoryBodyMat);
          hall.position.set(bx, fh / 2 - 1.5, bz);
          hall.rotation.y = angle;
          arenaGroup.add(hall);
          const monitor = new THREE.Mesh(new THREE.BoxGeometry(fw * 0.72, 2.4, fd * 0.38), factoryRoofMat);
          monitor.position.set(bx, fh - 0.3, bz);
          monitor.rotation.y = angle;
          arenaGroup.add(monitor);
          const stackH = fh + 14 + (i % 3) * 5;
          const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.45, stackH, 10), stackMat);
          stack.position.set(bx + Math.cos(angle + 0.3) * 4.5, stackH / 2 - 1.5, bz + Math.sin(angle + 0.3) * 4.5);
          arenaGroup.add(stack);
          if (!isLow) {
            const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.48), stackBeaconMat);
            beacon.position.set(stack.position.x, stackH - 1.2, stack.position.z);
            arenaGroup.add(beacon);
          }
        } else if (kind === 1) {
          // Cylindrical refinery storage silos pair
          const sh = 14 + (i % 3) * 4;
          const siloA = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, sh, 12), stackMat);
          siloA.position.set(bx, sh / 2 - 1.5, bz);
          arenaGroup.add(siloA);
          const capA = new THREE.Mesh(new THREE.ConeGeometry(4.35, 2.2, 12), factoryRoofMat);
          capA.position.set(bx, sh - 0.4, bz);
          arenaGroup.add(capA);
        } else if (kind === 2) {
          // Elevated industrial water tower
          const legH = 16 + (i % 2) * 5;
          const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.8, legH, 6), factoryRoofMat);
          towerBase.position.set(bx, legH / 2 - 1.5, bz);
          arenaGroup.add(towerBase);
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 5.2, 12), factoryBodyMat);
          tank.position.set(bx, legH + 1.1, bz);
          arenaGroup.add(tank);
          const lid = new THREE.Mesh(new THREE.ConeGeometry(3.7, 2.4, 12), factoryRoofMat);
          lid.position.set(bx, legH + 4.9, bz);
          arenaGroup.add(lid);
        } else {
          // Tall warehouse / steel mill block with rooftop crane gantry silhouette
          const wh = 16 + ((i * 5) % 12);
          const block = new THREE.Mesh(new THREE.BoxGeometry(12, wh, 11), factoryBodyMat);
          block.position.set(bx, wh / 2 - 1.5, bz);
          block.rotation.y = angle;
          arenaGroup.add(block);
          const roof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.9, 11.6), factoryRoofMat);
          roof.position.set(bx, wh - 1.05, bz);
          roof.rotation.y = angle;
          arenaGroup.add(roof);
        }
      }
    } else if (isAiub) {
      // Sunlit modern university campus horizon: limestone/glass academic halls + green perimeter tree canopies (strictly outside arenaHalf=46)
      const campusHallMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xc9c5ba, roughness: 0.84, metalness: 0.06 }));
      const campusGlassBandMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x2c4b6e, roughness: 0.28, metalness: 0.58 }));
      const campusFoliageMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x45633f, roughness: 0.94, metalness: 0.02, flatShading: true }));
      sharedSkylineMat = campusHallMat;
      const bldgCount = 18;
      for (let i = 0; i < bldgCount; i++) {
        const angle = (i / bldgCount) * Math.PI * 2 + 0.1;
        const dist = arenaHalf * 1.58 + (i % 3) * 8;
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        const bw = 12 + (i % 3) * 4;
        const bh = 14 + ((i * 7) % 16);
        const bd = 10 + (i % 2) * 3;
        const hall = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), campusHallMat);
        hall.position.set(bx, bh / 2 - 1.5, bz);
        hall.rotation.y = angle;
        arenaGroup.add(hall);
        const band = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.25, bh * 0.28, bd + 0.25), campusGlassBandMat);
        band.position.set(bx, bh * 0.62 - 1.5, bz);
        band.rotation.y = angle;
        arenaGroup.add(band);
        if (!isLow) {
          const canopy = new THREE.Mesh(new THREE.DodecahedronGeometry(4.4 + (i % 3) * 0.8, 1), campusFoliageMat);
          const tDist = arenaHalf * 1.48 + (i % 2) * 4;
          canopy.position.set(Math.cos(angle + 0.16) * tDist, 5.2 + (i % 2) * 1.2, Math.sin(angle + 0.16) * tDist);
          canopy.scale.set(1.3, 0.9, 1.3);
          arenaGroup.add(canopy);
        }
      }
    } else if (isKillhouse) {
      // Night-ops military training base perimeter: dark hangars, radar/comms masts & red beacons (strictly outside 32*sqrt(2)=45.25m)
      const khBaseSkyMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x262d36, roughness: 0.86, metalness: 0.24 }));
      sharedSkylineMat = khBaseSkyMat;
      const baseCount = 16;
      for (let i = 0; i < baseCount; i++) {
        const angle = (i / baseCount) * Math.PI * 2 + 0.14;
        const dist = arenaHalf * 1.68 + (i % 3) * 8;
        const bx = Math.cos(angle) * dist;
        const bz = Math.sin(angle) * dist;
        if (i % 2 === 0) {
          // Military training hangar block with subtle warm bay strip
          const hw = 14 + (i % 3) * 3;
          const hh = 9 + (i % 3) * 2.5;
          const hd = 10;
          const hangar = new THREE.Mesh(new THREE.BoxGeometry(hw, hh, hd), khBaseSkyMat);
          hangar.position.set(bx, hh / 2 - 1.0, bz);
          hangar.rotation.y = angle;
          arenaGroup.add(hangar);
          const cap = new THREE.Mesh(new THREE.BoxGeometry(hw + 0.4, 0.6, hd + 0.4), darkSteelMat);
          cap.position.set(bx, hh - 0.7, bz);
          cap.rotation.y = angle;
          arenaGroup.add(cap);
        } else {
          // Night-ops range radar/comms watchtower silhouette
          const th = 16 + (i % 3) * 4;
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.85, th, 6), darkSteelMat);
          mast.position.set(bx, th / 2 - 1.0, bz);
          arenaGroup.add(mast);
          const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 3.4), khBaseSkyMat);
          cabin.position.set(bx, th - 2.0, bz);
          arenaGroup.add(cabin);
          if (!isLow) {
            const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), sodiumBulbMat);
            beacon.position.set(bx, th + 0.2, bz);
            arenaGroup.add(beacon);
          }
        }
      }
    } else {
      const makeFacadeTex = (litChance) => {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 512;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#474c54';
        ctx.fillRect(0, 0, 256, 512);
        for (let row = 0; row < 16; row++) {
          const y = row * 32;
          ctx.fillStyle = '#383d44';
          ctx.fillRect(0, y, 256, 6);
          for (let col = 0; col < 6; col++) {
            const x = 10 + col * 40;
            const seed = Math.sin(row * 19.3 + col * 41.7) * 43758.5453;
            const rnd = seed - Math.floor(seed);
            if (rnd < litChance) {
              ctx.fillStyle = rnd < litChance * 0.4 ? '#ffd79a' : '#b7d4ec';
            } else {
              ctx.fillStyle = '#1d242e';
            }
            ctx.fillRect(x, y + 9, 28, 18);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(x, y + 9, 28, 4);
          }
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        return tex;
      };
      const facadeTex = owned.ownTexture(makeFacadeTex(tod === 'night_ops' || tod === 'dusk' ? 0.34 : 0.1));
      sharedSkylineMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ map: facadeTex, color: 0x9aa2aa, roughness: 0.78, metalness: 0.22 }));
      const distantBuildingMat = sharedSkylineMat;
      const siloMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x5c6166, roughness: 0.76, metalness: 0.38 }));
      for (let i = 0; i < 20; i++) {
        const angle = (i / 20) * Math.PI * 2;
        const dist = 54 + (i % 3) * 14;
        const h = 14 + ((i * 9) % 24);
        const mesh =
          i % 4 === 0
            ? new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, h, 14), siloMat)
            : new THREE.Mesh(new THREE.BoxGeometry(7.5 + (i % 3) * 3, h, 7.0 + (i % 2) * 3), distantBuildingMat);
        mesh.position.set(Math.cos(angle) * dist, h / 2 - 1.5, Math.sin(angle) * dist);
        arenaGroup.add(mesh);
      }
    }
  }

  buildMapEnvironmentPolish({
    arenaGroup,
    mapId: activeMap.id,
    arenaHalf,
    owned,
    isLow,
    materials,
  });

  mergeStaticGroupByMaterial(arenaGroup);
  scene.add(arenaGroup);

  const propGroup = new THREE.Group();
  scene.add(propGroup);

  if (activeMap.id === 'aiub') {
    const lawnFallbackTex = owned.ownTexture(makeGrassTurfTexture());
    const lawnMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: lawnFallbackTex,
      roughness: 0.94,
      metalness: 0.02,
    }));
    applyExternalPbrMaps(lawnMat, '/assets/textures/grass', 6, 6, maxAniso);
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(24, 22), lawnMat);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.set(0, 0.02, 0);
    lawn.receiveShadow = !isLow;
    mapRoot.add(lawn);

    const lineMat = owned.ownMaterial(new THREE.MeshBasicMaterial({ color: 0xd8dfd9, transparent: true, opacity: 0.45 }));
    const centerRing = new THREE.Mesh(new THREE.RingGeometry(2.6, 2.8, 28), lineMat);
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.set(0, 0.03, 0);
    mapRoot.add(centerRing);

    const globeGroup = new THREE.Group();
    globeGroup.position.set(0, 4.25, -24);
    const globeTex = owned.ownTexture(makeGlassPanelTexture());
    const globeMat = owned.ownMaterial(new THREE.MeshPhysicalMaterial({
      map: globeTex,
      roughness: 0.14,
      metalness: 0.62,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    }));
    const globeSphere = new THREE.Mesh(new THREE.SphereGeometry(3.8, isUltraLow ? 12 : 24, isUltraLow ? 10 : 18), globeMat);
    globeSphere.position.y = 4.2;
    globeSphere.castShadow = !isLow;
    globeGroup.add(globeSphere);

    const ringMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0xbac4ce, roughness: 0.32, metalness: 0.82 }));
    const eqRing = new THREE.Mesh(new THREE.TorusGeometry(3.92, 0.14, 8, isUltraLow ? 18 : 36), ringMat);
    eqRing.rotation.x = Math.PI / 2;
    eqRing.position.y = 4.2;
    globeGroup.add(eqRing);

    const merRing = new THREE.Mesh(new THREE.TorusGeometry(3.92, 0.12, 8, isUltraLow ? 18 : 36), ringMat);
    merRing.position.y = 4.2;
    globeGroup.add(merRing);

    const baseColMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x333c46, roughness: 0.72, metalness: 0.35 }));
    for (const [cx, cz] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 2.4, 10), baseColMat);
      col.position.set(cx, 1.2, cz);
      globeGroup.add(col);
    }
    mapRoot.add(globeGroup);

    const gateBeamMat = createPanelPBR({
      baseHex: '#24476e',
      metalness: 0.28,
      roughness: 0.62,
      variant: 'concrete',
      maxAniso,
      fastMode: isLow,
    });
    const gateBeam = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.3, 13.6), gateBeamMat);
    gateBeam.position.set(32, 7.0, 0);
    gateBeam.castShadow = !isLow;
    gateBeam.receiveShadow = !isLow;
    mapRoot.add(gateBeam);
  }
  const propTimers = [];
  let disposed = false;

  if (!isLow) {
    const mapId = activeMap.id;
    const propPlacements =
      mapId === 'district'
        ? [
            { name: 'covered_car', size: 4.6, x: -7.5, z: 11.5, ry: 0.14 },
            { name: 'covered_car', size: 4.6, x: 8.2, z: -13.5, ry: Math.PI - 0.18 },
            { name: 'barrier', size: 2.6, x: -4.8, z: 18.0, ry: 0.08 },
            { name: 'barrier', size: 2.6, x: 4.8, z: 18.0, ry: -0.06 },
            { name: 'barrier', size: 2.6, x: -4.8, z: -18.0, ry: -0.05 },
            { name: 'barrier', size: 2.6, x: 4.8, z: -18.0, ry: 0.1 },
            { name: 'barrier', size: 2.6, x: 18.5, z: 3.5, ry: Math.PI / 2 },
            { name: 'barrier', size: 2.6, x: -18.5, z: -3.5, ry: Math.PI / 2 },
            { name: 'barrel', size: 1.05, x: -13.5, z: 8.5, ry: 0.4 },
            { name: 'barrel', size: 1.05, x: -12.6, z: 9.2, ry: 1.7 },
            { name: 'barrel', size: 1.05, x: 14.2, z: -7.8, ry: 2.3 },
            { name: 'barrel', size: 1.05, x: 13.4, z: -8.6, ry: 0.9 },
            { name: 'military_crate', size: 1.35, x: -11.0, z: 22.0, ry: 0.25 },
            { name: 'military_crate', size: 1.35, x: 11.5, z: -22.5, ry: -0.32 },
            { name: 'generator', size: 1.45, x: -16.0, z: -14.5, ry: 0.6 },
            { name: 'generator', size: 1.45, x: 16.5, z: 14.0, ry: -0.8 },
            { name: 'street_lamp', size: 5.4, x: -6.2, z: 9.0, ry: 0 },
            { name: 'street_lamp', size: 5.4, x: 6.2, z: -9.0, ry: Math.PI },
            { name: 'fence', size: 3.4, x: -24.5, z: 2.0, ry: Math.PI / 2 },
            { name: 'fence', size: 3.4, x: 24.5, z: -2.0, ry: Math.PI / 2 },
            { name: 'desk', size: 1.3, x: -2.5, z: -26.5, ry: 0 },
            { name: 'chair', size: 0.9, x: -2.5, z: -25.4, ry: Math.PI },
            { name: 'shelf', size: 2.1, x: 3.5, z: -26.8, ry: Math.PI },
            { name: 'ammo_box', size: 0.58, x: -10.0, z: 22.2, ry: 0.4 },
            { name: 'ammo_box', size: 0.58, x: 10.6, z: -22.2, ry: -0.5 },
            { name: 'bench', size: 1.85, x: -7.2, z: 2.5, ry: Math.PI / 2 },
            { name: 'bench', size: 1.85, x: 7.2, z: -2.5, ry: -Math.PI / 2 },
            { name: 'ceiling_lamp', size: 0.95, x: 0, y: 2.85, z: -25.0, ry: 0 },
            { name: 'shrub', size: 1.35, x: -20.5, z: 22.0, ry: 0.4 },
            { name: 'shrub', size: 1.35, x: 20.5, z: -22.0, ry: 1.8 },
          ]
        : mapId === 'outpost'
          ? [
              { name: 'covered_car', size: 4.6, x: -18.5, z: 16.5, ry: 0.42 },
              { name: 'generator', size: 1.55, x: 14.5, z: 12.5, ry: 0.3 },
              { name: 'generator', size: 1.55, x: -14.0, z: -15.5, ry: -1.2 },
              { name: 'barrier', size: 2.6, x: -6.5, z: 22.0, ry: 0.1 },
              { name: 'barrier', size: 2.6, x: 6.5, z: 22.0, ry: -0.1 },
              { name: 'barrier', size: 2.6, x: -6.5, z: -22.0, ry: -0.08 },
              { name: 'barrier', size: 2.6, x: 6.5, z: -22.0, ry: 0.08 },
              { name: 'barrel', size: 1.05, x: -11.5, z: 7.5, ry: 0.5 },
              { name: 'barrel', size: 1.05, x: -10.6, z: 8.2, ry: 1.9 },
              { name: 'barrel', size: 1.05, x: 11.8, z: -8.5, ry: 2.4 },
              { name: 'barrel', size: 1.05, x: 12.6, z: -7.7, ry: 1.1 },
              { name: 'military_crate', size: 1.35, x: 17.5, z: -16.0, ry: 0.4 },
              { name: 'military_crate', size: 1.35, x: -17.0, z: 11.0, ry: -0.5 },
              { name: 'pipes', size: 3.6, x: -24.0, z: -8.0, ry: 0 },
              { name: 'pipes', size: 3.6, x: 24.0, z: 8.0, ry: Math.PI },
              { name: 'fence', size: 3.4, x: 0, z: 32.0, ry: 0 },
              { name: 'shelf', size: 2.1, x: -22.0, z: 4.5, ry: Math.PI / 2 },
              { name: 'cart', size: 1.55, x: 8.5, z: 4.0, ry: 0.35 },
              { name: 'cart', size: 1.55, x: -8.5, z: -4.0, ry: -2.4 },
              { name: 'ammo_box', size: 0.58, x: 16.5, z: -15.5, ry: 0.6 },
              { name: 'ceiling_lamp', size: 0.95, x: 0, y: 3.0, z: 0, ry: 0 },
              { name: 'shrub', size: 1.35, x: -28.0, z: 24.0, ry: 0.9 },
              { name: 'shrub', size: 1.35, x: 28.0, z: -24.0, ry: 2.2 },
            ]
          : mapId === 'compound'
            ? [
                { name: 'barrier', size: 2.5, x: -9.5, z: 12.5, ry: 0.2 },
                { name: 'barrier', size: 2.5, x: 9.5, z: -12.5, ry: -0.2 },
                { name: 'barrel', size: 1.05, x: -11.5, z: -9.5, ry: 0.7 },
                { name: 'barrel', size: 1.05, x: 11.5, z: 9.5, ry: 1.8 },
                { name: 'military_crate', size: 1.3, x: -12.5, z: 10.0, ry: 0.35 },
                { name: 'generator', size: 1.4, x: 12.5, z: -10.0, ry: -0.6 },
                { name: 'ammo_box', size: 0.56, x: -11.6, z: 10.2, ry: 0.8 },
                { name: 'street_lamp', size: 5.2, x: -16.5, z: 0, ry: Math.PI / 2 },
                { name: 'shrub', size: 1.3, x: 16.5, z: 0, ry: 1.1 },
              ]
            : [
                { name: 'barrier', size: 2.5, x: -9.5, z: 12.5, ry: 0.2 },
                { name: 'barrier', size: 2.5, x: 9.5, z: -12.5, ry: -0.2 },
                { name: 'barrel', size: 1.05, x: -11.5, z: -9.5, ry: 0.7 },
                { name: 'barrel', size: 1.05, x: 11.5, z: 9.5, ry: 1.8 },
                { name: 'military_crate', size: 1.3, x: -12.5, z: 10.0, ry: 0.35 },
                { name: 'generator', size: 1.4, x: 12.5, z: -10.0, ry: -0.6 },
                { name: 'desk', size: 1.25, x: -14.0, z: -14.0, ry: 0.5 },
                { name: 'chair', size: 0.88, x: -13.3, z: -13.3, ry: 3.6 },
                { name: 'shelf', size: 2.0, x: 14.0, z: 14.0, ry: -0.5 },
                { name: 'cart', size: 1.45, x: -7.5, z: -14.5, ry: 0.2 },
                { name: 'ammo_box', size: 0.56, x: -11.6, z: 10.2, ry: 0.8 },
                { name: 'bench', size: 1.8, x: 14.5, z: -4.0, ry: Math.PI / 2 },
                { name: 'ceiling_lamp', size: 0.9, x: 0, y: 3.0, z: 0, ry: 0 },
                { name: 'street_lamp', size: 5.2, x: -16.5, z: 0, ry: Math.PI / 2 },
                { name: 'shrub', size: 1.3, x: 16.5, z: 0, ry: 1.1 },
              ];

    const doorwayCoords =
      mapId === 'district'
        ? [
            [0, 0, -19.0, 3.2, 2.8, 0],
            [0, 0, -29.0, 3.2, 2.8, Math.PI],
            [0, 0, 19.0, 3.2, 2.8, Math.PI],
            [0, 0, 29.0, 3.2, 2.8, 0],
          ]
        : mapId === 'aiub'
          ? [
              [0, 0, -19.0, 3.2, 2.8, 0],
              [0, 0, -29.0, 3.2, 2.8, Math.PI],
              [0, 0, 19.0, 3.2, 2.8, Math.PI],
              [0, 0, 29.0, 3.2, 2.8, 0],
            ]
          : mapId === 'outpost'
            ? [[0, 0, 6.0, 3.2, 2.8, 0], [0, 0, -6.0, 3.2, 2.8, Math.PI]]
            : mapId === 'killhouse'
              ? [[0, 0, -14.0, 3.2, 2.8, 0], [0, 0, -22.0, 3.2, 2.8, Math.PI]]
              : [];
    for (const [dx, dy, dz, dw, dh, dry] of doorwayCoords) {
      const dGroup = new THREE.Group();
      dGroup.position.set(dx, dy, dz);
      dGroup.rotation.y = dry;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.4, 0.26, 0.52), darkSteelMat);
      lintel.position.set(0, dh + 0.13, 0);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.6, 0.08, 0.95), hvacMat);
      canopy.position.set(0, dh + 0.28, 0.35);
      const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.18, dh, 0.46), darkSteelMat);
      jambL.position.set(-dw * 0.5 - 0.09, dh * 0.5, 0);
      const jambR = jambL.clone();
      jambR.position.x = dw * 0.5 + 0.09;
      dGroup.add(lintel, canopy, jambL, jambR);
      mapRoot.add(dGroup);
    }

    const interiorLightCoords =
      mapId === 'district'
        ? [
            [0, 3.1, -24.0, 0xffd29a],
            [0, 3.1, 24.0, 0xc8e2ff],
          ]
        : mapId === 'outpost'
          ? [[0, 3.3, 0, 0xffc985]]
          : mapId === 'aiub'
            ? [
                [0, 3.1, -24.0, 0xdfeeff],
                [0, 3.1, 24.0, 0xdfeeff],
              ]
            : [
                [0, 3.4, 0, 0xffd8a8],
                [0, 3.1, -18.0, 0xcce4ff],
              ];
    for (const [lx, ly, lz, lcol] of interiorLightCoords) {
      const iLight = new THREE.PointLight(lcol, 14, 18, 1.7);
      iLight.position.set(lx, ly, lz);
      mapRoot.add(iLight);
    }

    const noShadowProps = new Set(['shrub', 'ammo_box', 'chair', 'ceiling_lamp', 'bench', 'barrel']);
    const smallCullProps = new Set(['ammo_box', 'chair', 'desk', 'ceiling_lamp', 'bench', 'barrel']);
    const proxyMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x4c4e4a, roughness: 0.88, metalness: 0.12 }));
    const grouped = new Map();
    for (const p of propPlacements) {
      if (!grouped.has(p.name)) grouped.set(p.name, []);
      grouped.get(p.name).push(p);
    }
    readiness.setExpectedProps(grouped.size);
    let delayMs = 120;
    for (const [propName, list] of grouped.entries()) {
      const tid = setTimeout(() => {
        if (disposed) return;
        loadOptionalPropGltf(propName, list[0].size, renderer)
          .then((template) => {
            if (disposed) return;
            if (!template) {
              readiness.markPropSettled(propName, false);
              return;
            }
            const allowShadow = !noShadowProps.has(propName);
            template.traverse((o) => {
              if (o.isMesh) {
                o.castShadow = allowShadow;
                o.receiveShadow = true;
              }
            });
            const isSmall = smallCullProps.has(propName);
            const compactMap = arenaHalf <= 32;
            const farDist = isSmall ? (compactMap ? 26 : 34) : compactMap ? 42 : 52;
            const b = new THREE.Box3().setFromObject(template);
            const bSize = b.getSize(new THREE.Vector3());
            const bCenter = b.getCenter(new THREE.Vector3());
            const validBounds =
              !b.isEmpty() &&
              Number.isFinite(bSize.x) &&
              Number.isFinite(bSize.y) &&
              Number.isFinite(bSize.z) &&
              Number.isFinite(bCenter.x) &&
              Number.isFinite(bCenter.y) &&
              Number.isFinite(bCenter.z);
            if (!validBounds) {
              console.warn(`[arena-view] Prop "${propName}" produced non-finite LOD bounds:`, bSize.toArray());
            }
            const proxyW = validBounds ? Math.max(0.3, bSize.x) : 1.0;
            const proxyH = validBounds ? Math.max(0.3, bSize.y) : 1.0;
            const proxyD = validBounds ? Math.max(0.3, bSize.z) : 1.0;
            const proxyCenter = validBounds ? bCenter : new THREE.Vector3(0, 0.5, 0);
            const proxyGeom = isSmall ? null : owned.ownGeometry(new THREE.BoxGeometry(proxyW, proxyH, proxyD));
            for (let i = 0; i < list.length; i++) {
              const p = list[i];
              const lod = new THREE.LOD();
              const nearObj = i === 0 ? template : template.clone(true);
              lod.addLevel(nearObj, 0);
              if (proxyGeom) {
                const farMesh = new THREE.Mesh(proxyGeom, proxyMat);
                farMesh.position.copy(proxyCenter);
                farMesh.castShadow = false;
                farMesh.receiveShadow = true;
                lod.addLevel(farMesh, farDist);
              } else {
                lod.addLevel(new THREE.Object3D(), farDist);
              }
              lod.position.set(p.x, p.y || 0, p.z);
              lod.rotation.y = p.ry;
              propGroup.add(lod);
            }
            loadedPropNames.add(propName);
            readiness.markPropSettled(propName, true);
          })
          .catch(() => {
            if (!disposed) readiness.markPropSettled(propName, false);
          });
      }, delayMs);
      propTimers.push(tid);
      delayMs += 90;
    }
  }

  let windFoliageGroup = null;
  if (!isLow) {
    if (!isCompound && !isDistrict && !isOutpost && !isAiub && !isKillhouse) {
      const bldgGeom = new THREE.BoxGeometry(1, 1, 1);
      const bldgMat = sharedSkylineMat || owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x4b5055, roughness: 0.82, metalness: 0.18 }));
      const bldgCount = 24;
      const bldgInst = new THREE.InstancedMesh(bldgGeom, bldgMat, bldgCount);
      bldgInst.castShadow = false;
      bldgInst.receiveShadow = false;
      const bd = new THREE.Object3D();
      for (let i = 0; i < bldgCount; i++) {
        const ang = (i / bldgCount) * Math.PI * 2 + 0.13;
        const dist = arenaHalf + 16 + (i % 4) * 9;
        const w = 7 + (i % 3) * 4;
        const h = 14 + ((i * 7) % 24);
        const d = 7 + ((i + 1) % 3) * 4;
        const bx = Math.cos(ang) * dist;
        const bz = Math.sin(ang) * dist;
        bd.position.set(bx, h * 0.5 - 0.5, bz);
        bd.rotation.set(0, ang, 0);
        bd.scale.set(w, h, d);
        bd.updateMatrix();
        bldgInst.setMatrixAt(i, bd.matrix);
      }
      bldgInst.instanceMatrix.needsUpdate = true;
      mapRoot.add(bldgInst);
    }

    if (tod === 'dusk' || tod === 'night_ops') {
      const puddleMat = owned.ownMaterial(new THREE.MeshPhysicalMaterial({
        color: 0x1a222b,
        roughness: 0.05,
        metalness: 0.85,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }));
      for (let p = 0; p < 10; p++) {
        const ang = p * 1.9;
        const rad = 6 + (p % 4) * (arenaHalf * 0.16);
        const puddle = new THREE.Mesh(new THREE.CircleGeometry(1.4 + (p % 3) * 0.7, 16), puddleMat);
        puddle.rotation.x = -Math.PI / 2;
        puddle.position.set(Math.cos(ang) * rad, 0.024, Math.sin(ang) * rad);
        mapRoot.add(puddle);
      }
    }

    if (activeMap.id === 'compound') {
      const roadLineMat = owned.ownMaterial(new THREE.MeshBasicMaterial({ color: 0xd4bb6a, transparent: true, opacity: 0.52 }));
      const dashGeom = new THREE.PlaneGeometry(0.28, 2.4);
      for (let z = -arenaHalf + 6; z <= arenaHalf - 6; z += 5.2) {
        const dash = new THREE.Mesh(dashGeom, roadLineMat);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(0, 0.018, z);
        mapRoot.add(dash);
      }
      if (activeMap.id === 'district') {
        const crosswalkMat = new THREE.MeshBasicMaterial({ color: 0xd8dce0, transparent: true, opacity: 0.46 });
        const barGeom = new THREE.PlaneGeometry(0.6, 2.6);
        for (const cz of [-16, 16]) {
          for (let cx = -4.2; cx <= 4.2; cx += 1.4) {
            const bar = new THREE.Mesh(barGeom, crosswalkMat);
            bar.rotation.x = -Math.PI / 2;
            bar.position.set(cx, 0.019, cz);
            mapRoot.add(bar);
          }
        }
        const curbGeom = new THREE.BoxGeometry(0.28, 0.14, arenaHalf * 1.4);
        for (const cx of [-6.0, 6.0]) {
          const curb = new THREE.Mesh(curbGeom, concreteCapMat);
          curb.position.set(cx, 0.07, 0);
          curb.receiveShadow = true;
          mapRoot.add(curb);
        }
      }
    }

    if (activeMap.id === 'outpost' || activeMap.id === 'compound') {
      const pipeMat = createGunmetalPBR('#32373d', maxAniso);
      const pipeGeom = new THREE.CylinderGeometry(0.18, 0.18, arenaHalf * 1.7, 10);
      for (const pz of [-arenaHalf * 0.42, arenaHalf * 0.42]) {
        const pipe = new THREE.Mesh(pipeGeom, pipeMat);
        pipe.rotation.z = Math.PI / 2;
        pipe.position.set(0, 6.2, pz);
        mapRoot.add(pipe);
      }
    }
  }

  let dustPoints = null;
  if (!isUltraLow) {
    const dustCount = 180;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * arenaHalf * 1.85;
      dustPos[i * 3 + 1] = 0.5 + Math.random() * 8.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * arenaHalf * 1.85;
    }
    const dustGeom = new THREE.BufferGeometry();
    dustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = owned.ownMaterial(new THREE.PointsMaterial({
      color: 0xd6cfc2,
      size: 0.055,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }));
    dustPoints = new THREE.Points(dustGeom, dustMat);
    scene.add(dustPoints);
  }

  let rainPoints = null;
  let rainPositions = null;
  if (!isLow && (tod === 'dusk' || tod === 'night_ops')) {
    const rainCount = tod === 'night_ops' ? 560 : 420;
    rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPositions[i * 3] = (Math.random() - 0.5) * arenaHalf * 1.9;
      rainPositions[i * 3 + 1] = Math.random() * 16;
      rainPositions[i * 3 + 2] = (Math.random() - 0.5) * arenaHalf * 1.9;
    }
    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = owned.ownMaterial(new THREE.PointsMaterial({
      color: 0xb8cad8,
      size: 0.09,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }));
    rainPoints = new THREE.Points(rainGeom, rainMat);
    mapRoot.add(rainPoints);
  }

  if (tod === 'night_ops') {
    floorMat.roughness = 0.32;
    floorMat.metalness = 0.22;
    for (const [lx, lz] of [[-14, -14], [14, 14]]) {
      const flood = new THREE.PointLight(0xffcf88, 28, 34, 1.5);
      flood.position.set(lx, 10.5, lz);
      mapRoot.add(flood);
    }
  }

  const padMeshes = [];
  const padGrateMat = createPanelPBR({ baseHex: '#4b4e52', metalness: 0.78, roughness: 0.45, variant: 'grate', maxAniso, fastMode: isLow });
  const padIndicatorMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
    color: 0xd49b38,
    emissive: 0xc27b1a,
    emissiveIntensity: 0.9,
    roughness: 0.35,
  }));

  for (const pad of JUMP_PADS) {
    const g = new THREE.Group();
    g.position.set(pad.x, 0.04, pad.z);

    const frame = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius * 1.08, pad.radius * 1.14, 0.14, 24), hazardMat);
    frame.receiveShadow = true;
    frame.castShadow = true;
    g.add(frame);

    const plate = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius * 0.88, pad.radius * 0.88, 0.08, 24), padGrateMat);
    plate.position.y = 0.09;
    plate.receiveShadow = true;
    g.add(plate);

    const piston = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius * 0.32, pad.radius * 0.36, 0.16, 16), darkSteelMat);
    piston.position.y = 0.06;
    g.add(piston);

    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(pad.radius * 0.82, 0.032, 8, 28), padIndicatorMat);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 0.15;
    g.add(ring2);

    scene.add(g);
    padMeshes.push({ group: g, plate, ring2 });
  }

  const medkitTex = owned.ownTexture(makeMedkitCrossTexture());
  const medkitMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ map: medkitTex, roughness: 0.62, metalness: 0.12 }));
  const armorPlateMat = createTacticalFabricPBR('#3d4347', '#2b3033', maxAniso);
  const crateBaseMat = owned.ownMaterial(new THREE.MeshStandardMaterial({ color: 0x383630, roughness: 0.85, metalness: 0.18 }));

  const pickupMeshes = new Map();
  for (const pk of PICKUP_SPAWNS) {
    const g = new THREE.Group();
    g.position.set(pk.x, pk.y - 0.58, pk.z);

    const pallet = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.72), crateBaseMat);
    pallet.position.y = -0.18;
    pallet.receiveShadow = true;
    pallet.castShadow = true;
    g.add(pallet);

    const itemGroup = new THREE.Group();
    if (pk.type === 'health') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.42), medkitMat);
      box.castShadow = true;
      box.receiveShadow = true;
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.06), darkSteelMat);
      handle.position.set(0, 0.14, 0);
      itemGroup.add(box, handle);
    } else {
      const plateMain = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.14), armorPlateMat);
      plateMain.rotation.x = -0.22;
      plateMain.position.y = 0.1;
      plateMain.castShadow = true;
      plateMain.receiveShadow = true;
      const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.16), darkSteelMat);
      strapL.position.set(-0.14, 0.1, 0);
      strapL.rotation.x = -0.22;
      const strapR = strapL.clone();
      strapR.position.x = 0.14;
      itemGroup.add(plateMain, strapL, strapR);
    }
    g.add(itemGroup);

    scene.add(g);
    pickupMeshes.set(pk.id, { group: g, itemGroup });
  }

  const destructibleMeshes = new Map();
  if (!isUltraLow) {
    const crateGeom = new THREE.BoxGeometry(0.78, 0.78, 0.78);
    const crateFallbackTex = owned.ownTexture(makeWoodCrateTexture());
    const crateMat = owned.ownMaterial(new THREE.MeshStandardMaterial({
      map: crateFallbackTex,
      roughness: 0.88,
      metalness: 0.06,
    }));
    applyExternalPbrMaps(crateMat, '/assets/textures/wood', 1, 1, maxAniso);
    const glassGeom = new THREE.BoxGeometry(1.4, 1.15, 0.08);
    const glassMat = owned.ownMaterial(new THREE.MeshPhysicalMaterial({
      color: 0x8cc8e6,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.36,
    }));
    for (const dp of DESTRUCTIBLE_PROPS) {
      const isGlass = dp.kind === 'glass';
      const m = new THREE.Mesh(isGlass ? glassGeom : crateGeom, isGlass ? glassMat : crateMat);
      m.position.set(dp.center[0], dp.center[1], dp.center[2]);
      m.castShadow = !isLow && !isGlass;
      m.receiveShadow = !isLow;
      mapRoot.add(m);
      destructibleMeshes.set(dp.id, m);
    }
  }

  return {
    mapId: activeMap.id,
    tier,
    getLoadedPropStats() {
      return {
        tier,
        propInstances: propGroup.children.length,
        loadedPropNames: Array.from(loadedPropNames).sort(),
      };
    },
    isSceneReady() {
      return readiness.isReady();
    },
    getReadinessStatus() {
      return readiness.getStatus();
    },
    setDestructibleBroken(id, broken = true) {
      const m = destructibleMeshes.get(id);
      if (m) m.visible = !broken;
    },
    syncBrokenDestructibles(brokenIds = []) {
      const set = new Set(brokenIds);
      for (const [id, m] of destructibleMeshes.entries()) {
        m.visible = !set.has(id);
      }
    },
    dispose() {
      disposed = true;
      readiness.dispose();
      if (soldierPreloadTimer) clearTimeout(soldierPreloadTimer);
      for (const tid of propTimers) clearTimeout(tid);
      propTimers.length = 0;
      envControl.dispose?.();
      const disposeGroup = (obj) => {
        if (!obj) return;
        scene.remove(obj);
        obj.traverse((child) => {
          if (child.geometry) child.geometry.dispose();
        });
      };
      disposeGroup(mapRoot);
      disposeGroup(arenaGroup);
      disposeGroup(rubbleInst);
      disposeGroup(dustPoints);
      scene.remove(propGroup);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      for (const p of padMeshes) disposeGroup(p.group);
      for (const pk of pickupMeshes.values()) disposeGroup(pk.group);
      owned.dispose();
    },
    setShadowEnabled(enabled) {
      sun.castShadow = enabled;
      renderer.shadowMap.needsUpdate = true;
    },
    setShadowMapSize(size) {
      if (sun.shadow.mapSize.width === size && sun.shadow.mapSize.height === size) return;
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      renderer.shadowMap.needsUpdate = true;
    },
    setDustVisible(visible) {
      if (dustPoints) dustPoints.visible = !!visible;
    },
    setIblEnabled(enabled) {
      envControl.setIblEnabled(enabled);
      hemi.intensity = enabled ? 0.62 : 0.95;
    },
    update(time, dt, pickupStates) {
      if (dustPoints && dustPoints.visible) dustPoints.rotation.y = time * 0.006;
      if (windFoliageGroup) {
        windFoliageGroup.rotation.z = Math.sin(time * 1.6) * 0.008;
      }
      if (rainPoints && rainPositions) {
        for (let i = 0; i < rainPositions.length; i += 3) {
          rainPositions[i + 1] -= 18 * dt;
          if (rainPositions[i + 1] < 0) rainPositions[i + 1] = 16;
        }
        rainPoints.geometry.attributes.position.needsUpdate = true;
      }
      for (let i = 0; i < padMeshes.length; i++) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 2.6 + i * 1.1);
        padMeshes[i].plate.position.y = 0.09 + pulse * 0.03;
      }
      if (pickupStates) {
        for (const st of pickupStates) {
          const entry = pickupMeshes.get(st.id);
          if (!entry) continue;
          entry.itemGroup.visible = st.active;
          if (st.active) {
            entry.itemGroup.rotation.y = time * 0.55;
          }
        }
      }
    },
  };
}

function makeNameSprite(name) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 48;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 48);

  ctx.fillStyle = 'rgba(14, 16, 18, 0.62)';
  ctx.fillRect(34, 8, 188, 28);
  ctx.strokeStyle = 'rgba(220, 216, 206, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(34, 8, 188, 28);

  ctx.font = '600 16px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8e5dd';
  ctx.fillText(name, 128, 22);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, opacity: 0.85 });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.45, 0.27, 1);
  return sp;
}

function buildOperatorAnimationClips() {
  const idle = new THREE.AnimationClip('Idle', 2.2, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 1.1, 2.2], [0.92, 0.935, 0.92]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 1.1, 2.2], [0.05, 0.07, 0.05]),
    new THREE.NumberKeyframeTrack('Head.rotation[x]', [0, 1.1, 2.2], [0.01, -0.02, 0.01]),
    new THREE.NumberKeyframeTrack('ArmL.rotation[x]', [0, 1.1, 2.2], [-0.52, -0.55, -0.52]),
    new THREE.NumberKeyframeTrack('ArmR.rotation[x]', [0, 1.1, 2.2], [-0.58, -0.61, -0.58]),
  ]);

  const run = new THREE.AnimationClip('Run', 0.62, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.155, 0.31, 0.465, 0.62], [0.89, 0.955, 0.89, 0.955, 0.89]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 0.31, 0.62], [0.18, 0.21, 0.18]),
    new THREE.NumberKeyframeTrack('Torso.rotation[y]', [0, 0.155, 0.31, 0.465, 0.62], [0.08, 0, -0.08, 0, 0.08]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.155, 0.31, 0.465, 0.62], [0.68, 0.05, -0.62, -0.05, 0.68]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.155, 0.31, 0.465, 0.62], [-0.62, -0.05, 0.68, 0.05, -0.62]),
    new THREE.NumberKeyframeTrack('ArmL.rotation[x]', [0, 0.31, 0.62], [-0.68, -0.48, -0.68]),
    new THREE.NumberKeyframeTrack('ArmR.rotation[x]', [0, 0.31, 0.62], [-0.54, -0.7, -0.54]),
  ]);

  const crouch = new THREE.AnimationClip('Crouch', 0.5, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.5], [0.56, 0.56]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 0.5], [0.24, 0.24]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.5], [-0.88, -0.88]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.5], [-0.52, -0.52]),
  ]);

  const jump = new THREE.AnimationClip('Jump', 0.4, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.4], [0.95, 0.95]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.4], [-0.42, -0.42]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.4], [0.32, 0.32]),
  ]);

  const prone = new THREE.AnimationClip('Prone', 0.5, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.5], [0.24, 0.24]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 0.5], [1.35, 1.35]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.5], [1.45, 1.45]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.5], [1.45, 1.45]),
  ]);

  const death = new THREE.AnimationClip('Death', 0.55, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.55], [0.9, 0.18]),
    new THREE.NumberKeyframeTrack('Pelvis.rotation[x]', [0, 0.55], [0, -1.48]),
  ]);

  return { Idle: idle, Run: run, Crouch: crouch, Prone: prone, Jump: jump, Death: death };
}

const OPERATOR_CLIPS = buildOperatorAnimationClips();
const SHARED_FABRIC = {};
let sharedGunMat = null;

function getKitMaterials(characterId, skinId = 'standard') {
  const isUltra = activeArenaTier === 'ultra_low';
  const key = `${isUltra ? 'u_' : ''}${characterId}_${skinId}`;
  if (!SHARED_FABRIC[key]) {
    const palettes = {
      vanguard: { cloth: '#3c4538', camo: '#2c3329', vest: '#333830', helmet: '#2f342d' },
      spectre: { cloth: '#2b2e33', camo: '#1f2226', vest: '#24272b', helmet: '#202327' },
      titan: { cloth: '#4a4639', camo: '#363329', vest: '#3c3a32', helmet: '#34332d' },
      chrono: { cloth: '#615644', camo: '#494032', vest: '#4d4436', helmet: '#463f33' },
    };
    const base = palettes[characterId] || palettes.vanguard;
    const skin = skinId !== 'standard' && OPERATOR_SKINS[skinId] ? OPERATOR_SKINS[skinId] : null;
    const p = skin || base;
    SHARED_FABRIC[key] = {
      cloth: createTacticalFabricPBR(p.cloth, p.camo, 4),
      vest: createTacticalFabricPBR(p.vest, '#1f211e', 4),
      helmet: new THREE.MeshStandardMaterial({ color: p.helmet, roughness: 0.58, metalness: 0.18 }),
      boot: new THREE.MeshStandardMaterial({ color: 0x26231f, roughness: 0.86, metalness: 0.05 }),
      skin: new THREE.MeshStandardMaterial({ color: 0xb68b6e, roughness: 0.68, metalness: 0.02 }),
      goggles: new THREE.MeshStandardMaterial({ color: 0x111518, roughness: 0.14, metalness: 0.55 }),
      gear: new THREE.MeshStandardMaterial({ color: 0x222422, roughness: 0.78, metalness: 0.18 }),
    };
  }
  if (!sharedGunMat) {
    sharedGunMat = createGunmetalPBR('#1f2226', 4);
  }
  return { ...SHARED_FABRIC[key], gun: sharedGunMat };
}

let cachedSkullMaskTex = null;
function getSkullBalaclavaTexture() {
  if (cachedSkullMaskTex) return cachedSkullMaskTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181a1d';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#d6d2c6';
  ctx.beginPath();
  ctx.ellipse(128, 134, 44, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#141619';
  ctx.beginPath();
  ctx.ellipse(110, 118, 12, 9, -0.15, 0, Math.PI * 2);
  ctx.ellipse(146, 118, 12, 9, 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(128, 126);
  ctx.lineTo(120, 144);
  ctx.lineTo(136, 144);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#141619';
  for (let tx = 104; tx <= 152; tx += 8) {
    ctx.fillRect(tx - 1, 148, 2, 22);
  }
  ctx.fillRect(98, 158, 60, 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedSkullMaskTex = tex;
  return tex;
}

const SHARED_IFF_MATS = Object.freeze({
  ally: new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.95,
    roughness: 0.28,
    metalness: 0.2,
  }),
  enemy: new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.95,
    roughness: 0.28,
    metalness: 0.2,
  }),
  neutral: new THREE.MeshStandardMaterial({
    color: 0xd97706,
    emissive: 0xb45309,
    emissiveIntensity: 0.65,
    roughness: 0.35,
    metalness: 0.18,
  }),
});

function attachSpecOpsGear(rigged, characterId) {
  if (!rigged || !rigged.bones) return;
  rigged.root.updateMatrixWorld(true);
  const ownedGearGroups = [];
  const ownedGearMaterials = [];
  const iffMeshes = [];
  const headBone = rigged.bones.head;
  const spineBone = rigged.bones.spine;
  const darkGearMat = new THREE.MeshStandardMaterial({ color: 0x1e2125, roughness: 0.66, metalness: 0.28, envMapIntensity: 1.22 });
  const oliveMat = new THREE.MeshStandardMaterial({ color: 0x454d39, roughness: 0.84, metalness: 0.06, envMapIntensity: 1.15 });
  const tanMat = new THREE.MeshStandardMaterial({ color: 0x7a6c54, roughness: 0.72, metalness: 0.12, envMapIntensity: 1.15 });
  const visorMat = new THREE.MeshPhysicalMaterial({ color: 0x0c1015, roughness: 0.08, metalness: 0.55, clearcoat: 1.0, envMapIntensity: 1.35 });
  const nvgLensMat = new THREE.MeshStandardMaterial({
    color: 0x0b2a14,
    emissive: 0x1fe05a,
    emissiveIntensity: 1.15,
    roughness: 0.15,
    metalness: 0.6,
  });
  ownedGearMaterials.push(darkGearMat, oliveMat, tanMat, visorMat, nvgLensMat);

  const skipAuthoredGear = Boolean(rigged?.capabilities?.hasAuthoredGear);
  if (!skipAuthoredGear && headBone) {
    const ws = new THREE.Vector3();
    headBone.getWorldScale(ws);
    const inv = 1 / Math.max(0.001, ws.x);
    const hg = new THREE.Group();
    hg.scale.setScalar(inv);
    hg.position.set(0, 0.09 * inv, 0);

    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.036, 10), darkGearMat);
      ear.rotation.z = Math.PI / 2;
      ear.position.set(sx * 0.115, 0.01, 0);
      hg.add(ear);
    }
    const micBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.095, 6), darkGearMat);
    micBoom.rotation.z = Math.PI / 2.2;
    micBoom.rotation.y = -0.35;
    micBoom.position.set(-0.078, -0.025, 0.068);
    hg.add(micBoom);

    if (characterId === 'spectre') {
      const maskMat = new THREE.MeshStandardMaterial({
        map: getSkullBalaclavaTexture(),
        roughness: 0.88,
        metalness: 0.04,
      });
      ownedGearMaterials.push(maskMat);
      const mask = new THREE.Mesh(new THREE.SphereGeometry(0.118, 16, 14), maskMat);
      mask.scale.set(0.96, 1.06, 1.02);
      mask.rotation.y = Math.PI / 2;
      hg.add(mask);

      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.052, 0.055), visorMat);
      shades.position.set(0, 0.028, 0.095);
      hg.add(shades);
    } else if (characterId === 'vanguard') {
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.122, 0.095, 14), oliveMat);
      crown.position.set(0, 0.095, 0);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.215, 0.018, 18), oliveMat);
      brim.position.set(0, 0.055, 0.01);
      brim.rotation.x = 0.08;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.124, 0.124, 0.022, 14), darkGearMat);
      band.position.set(0, 0.068, 0);
      hg.add(crown, brim, band);
    } else if (characterId === 'titan') {
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), darkGearMat);
      helmet.position.set(0, 0.035, 0);
      hg.add(helmet);

      const mount = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.05), darkGearMat);
      mount.position.set(0, 0.085, 0.12);
      hg.add(mount);

      for (const tx of [-0.068, -0.024, 0.024, 0.068]) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.085, 8), darkGearMat);
        tube.rotation.x = Math.PI / 2;
        tube.position.set(tx, 0.065, 0.15);
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.013, 8), nvgLensMat);
        lens.position.set(tx, 0.065, 0.194);
        hg.add(tube, lens);
      }
    } else {
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.132, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), tanMat);
      helmet.position.set(0, 0.035, 0);
      const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.058, 0.055), visorMat);
      goggles.position.set(0, 0.068, 0.115);
      hg.add(helmet, goggles);
    }

    // Subtle helmet/head IFF tactical strobe for team/enemy silhouette readability
    const headStrobe = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.018, 0.028), SHARED_IFF_MATS.neutral);
    headStrobe.position.set(0, 0.135, -0.055);
    hg.add(headStrobe);
    iffMeshes.push(headStrobe);

    headBone.add(hg);
    ownedGearGroups.push(hg);
  }

  if (!skipAuthoredGear && spineBone) {
    const ws = new THREE.Vector3();
    spineBone.getWorldScale(ws);
    const inv = 1 / Math.max(0.001, ws.x);
    const sg = new THREE.Group();
    sg.scale.setScalar(inv);

    const vestMat =
      characterId === 'spectre'
        ? darkGearMat
        : characterId === 'chrono'
          ? tanMat
          : oliveMat;

    const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 0.055), vestMat);
    frontPlate.position.set(0, 0.08, 0.125);
    const rearPlate = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.32, 0.05), vestMat);
    rearPlate.position.set(0, 0.08, -0.115);
    sg.add(frontPlate, rearPlate);

    for (const sx of [-0.1, 0.1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.045, 0.25), vestMat);
      strap.position.set(sx, 0.24, 0.005);
      sg.add(strap);
    }

    for (const px of [-0.085, 0, 0.085]) {
      const magPouch = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.135, 0.042), darkGearMat);
      magPouch.position.set(px, -0.01, 0.165);
      sg.add(magPouch);
    }

    const adminPouch = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.075, 0.035), tanMat);
    adminPouch.position.set(0, 0.155, 0.16);
    sg.add(adminPouch);

    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.115), vestMat);
    pack.position.set(0, 0.06, -0.185);
    const packTop = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.085, 0.1), darkGearMat);
    packTop.position.set(0, 0.24, -0.18);
    sg.add(pack, packTop);

    const radio = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.165, 0.048), darkGearMat);
    radio.position.set(-0.15, 0.11, -0.145);
    const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.48, 6), darkGearMat);
    whip.position.set(-0.15, 0.41, -0.145);
    sg.add(radio, whip);

    // Ballistic collar + sculpted shoulder armor pads + twin IFF shoulder/chest callsign patches
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.135, 0.055, 12, 1, true), darkGearMat);
    collar.position.set(0, 0.255, 0.005);
    sg.add(collar);
    for (const sx of [-1, 1]) {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.145), vestMat);
      pauldron.position.set(sx * 0.205, 0.195, 0.005);
      pauldron.rotation.z = sx * -0.18;
      const iffPatch = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.042, 0.078), SHARED_IFF_MATS.neutral);
      iffPatch.position.set(sx * 0.236, 0.198, 0.005);
      iffPatch.rotation.z = sx * -0.18;
      sg.add(pauldron, iffPatch);
      iffMeshes.push(iffPatch);
    }
    const chestIff = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.022, 0.012), SHARED_IFF_MATS.neutral);
    chestIff.position.set(0, 0.198, 0.164);
    sg.add(chestIff);
    iffMeshes.push(chestIff);

    spineBone.add(sg);
    ownedGearGroups.push(sg);
  }

  const rightHandBone = rigged.bones.rightHand;
  if (rightHandBone) {
    const ws = new THREE.Vector3();
    rightHandBone.getWorldScale(ws);
    const inv = 1 / Math.max(0.001, ws.x);
    const rifle = new THREE.Group();
    rifle.scale.setScalar(inv);
    rifle.position.set(0.02 * inv, 0.08 * inv, 0.02 * inv);
    rifle.rotation.set(Math.PI * 0.45, 0, Math.PI * 0.08);
    const gunMetal = createGunmetalPBR('#1f2328', 4);
    const rec = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.085, 0.34), gunMetal);
    const hguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.062, 0.28), darkGearMat);
    hguard.position.set(0, 0.012, 0.28);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.3, 10), gunMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.015, 0.52);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.16, 0.065), tanMat);
    mag.position.set(0, -0.1, 0.08);
    mag.rotation.x = -0.22;
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.095, 0.22), darkGearMat);
    stock.position.set(0, -0.01, -0.24);
    const holo = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.048, 0.08), darkGearMat);
    holo.position.set(0, 0.068, 0.04);
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.24, 8), darkGearMat);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.075, 0.06);
    scope.visible = false;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.14, 10), darkGearMat);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(0, -0.02, 0.12);
    drum.visible = false;
    rifle.add(rec, hguard, barrel, mag, stock, holo, scope, drum);
    rightHandBone.add(rifle);
    ownedGearGroups.push(rifle);

    let activeHeldWeapon = '';
    rigged.setHeldWeapon = (weaponId = 'pulse') => {
      if (weaponId === activeHeldWeapon) return;
      activeHeldWeapon = weaponId;
      const isPistol = weaponId === 'pistol';
      const isSmg = weaponId === 'smg';
      const isShotgun = weaponId === 'shotgun';
      const isLmg = weaponId === 'lmg';
      const isRail = weaponId === 'rail';
      const isPlasma = weaponId === 'plasma';

      rec.scale.set(isLmg ? 1.35 : isPistol ? 0.65 : 1.0, isLmg ? 1.25 : isPistol ? 0.65 : 1.0, isPistol ? 0.45 : isSmg ? 0.72 : 1.0);
      hguard.visible = !isPistol && !isPlasma;
      hguard.scale.set(isLmg ? 1.25 : 1.0, 1.0, isSmg ? 0.55 : isShotgun || isRail ? 1.2 : 1.0);
      barrel.scale.set(isShotgun || isPlasma ? 1.6 : 1.0, isPistol ? 0.38 : isSmg ? 0.6 : isRail ? 1.55 : isLmg ? 1.25 : 1.0, isShotgun || isPlasma ? 1.6 : 1.0);
      barrel.position.z = isPistol ? 0.14 : isSmg ? 0.34 : isRail ? 0.62 : 0.52;
      mag.visible = !isShotgun && !isPlasma;
      mag.scale.set(isLmg ? 2.6 : 1.0, isPistol ? 0.65 : isLmg ? 0.95 : 1.0, isLmg ? 1.8 : 1.0);
      mag.position.set(0, isPistol ? -0.07 : -0.1, isPistol ? -0.02 : 0.08);
      stock.visible = !isPistol;
      stock.scale.set(1.0, 1.0, isSmg ? 0.55 : 1.0);
      holo.visible = !isPistol && !isRail && !isPlasma && !isShotgun;
      scope.visible = isRail || isLmg;
      drum.visible = isPlasma;
    };
    rigged.setHeldWeapon('pulse');
  }
  rigged.setTeamRelation = (relation = 'neutral') => {
    const targetMat = SHARED_IFF_MATS[relation] || SHARED_IFF_MATS.neutral;
    for (const mesh of iffMeshes) {
      if (mesh.material !== targetMat) mesh.material = targetMat;
    }
  };
  rigged.ownedGearGroups = ownedGearGroups;
  rigged.ownedGearMaterials = ownedGearMaterials;
}

function applySkinToRiggedRoot(rigRoot, skinId, characterId = 'vanguard', capabilities = null) {
  const clonedMaterials = [];
  const classTints = {
    vanguard: '#c8ccb8',
    spectre: '#7e848c',
    titan: '#b4aa98',
    chrono: '#d4c4a8',
  };
  const isPlaceholder = capabilities ? Boolean(capabilities.isPlaceholder) : true;
  const skin = OPERATOR_SKINS[skinId] || OPERATOR_SKINS.standard;
  const isStandard = !skinId || skinId === 'standard';
  const hex = !isStandard ? skin.tintHex : classTints[characterId] || '#ffffff';
  const tint = new THREE.Color(hex || '#ffffff');
  rigRoot.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const styleMat = (m) => {
      const cl = m.clone();
      const preservePbr = shouldPreserveAuthoredPBR(cl, isPlaceholder);
      const excludeTint = isSkinTintExcludedMaterial(cl);
      if (cl.color && !excludeTint) {
        if (isPlaceholder || !isStandard) {
          if (preservePbr && !isStandard) cl.color.lerp(tint, 0.35);
          else cl.color.multiply(tint);
        }
      }
      if (!preservePbr) {
        if (typeof cl.roughness === 'number') cl.roughness = Math.max(0.76, cl.roughness);
        if (typeof cl.metalness === 'number') cl.metalness = Math.min(0.24, cl.metalness);
      }
      if (typeof cl.envMapIntensity === 'number') cl.envMapIntensity = 1.15;
      clonedMaterials.push(cl);
      return cl;
    };
    o.material = Array.isArray(o.material) ? o.material.map(styleMat) : styleMat(o.material);
  });
  return clonedMaterials;
}

function applyRigFootAndHandIK(bones, { x = 0, y = 0, z = 0, yaw = 0, grounded = true, stance = 'stand', weaponId = 'pulse', crouching = false }) {
  if (!bones) return;
  const runFootIk = activeArenaTier !== 'ultra_low' && activeArenaTier !== 'low';
  const isStandOrCrouch = runFootIk && grounded && stance !== 'prone';
  if (isStandOrCrouch) {
    const sup = getGroundSupportAt(x, y, z, yaw);
    if (bones.hips) bones.hips.position.y += sup.hipDrop;
    if (bones.footL) bones.footL.rotation.x += -sup.slopePitch * 0.65;
    if (bones.footR) bones.footR.rotation.x += -sup.slopePitch * 0.65;
    if (bones.upperLegL && sup.footDeltaL > 0.02) {
      bones.upperLegL.rotation.x -= sup.footDeltaL * 1.1;
      if (bones.lowerLegL) bones.lowerLegL.rotation.x += sup.footDeltaL * 1.4;
    }
    if (bones.upperLegR && sup.footDeltaR > 0.02) {
      bones.upperLegR.rotation.x -= sup.footDeltaR * 1.1;
      if (bones.lowerLegR) bones.lowerLegR.rotation.x += sup.footDeltaR * 1.4;
    }
  }
  if (!crouching && stance !== 'prone') {
    const gripOffset =
      weaponId === 'pistol'
        ? { pitchL: -0.24, yawL: 0.28, elbowL: -0.22 }
        : weaponId === 'smg'
          ? { pitchL: -0.1, yawL: 0.16, elbowL: -0.14 }
          : weaponId === 'rail' || weaponId === 'lmg'
            ? { pitchL: 0.14, yawL: -0.08, elbowL: 0.12 }
            : { pitchL: 0, yawL: 0, elbowL: 0 };
    if (bones.upperArmL) {
      bones.upperArmL.rotation.x += gripOffset.pitchL;
      bones.upperArmL.rotation.y += gripOffset.yawL;
    }
    if (bones.lowerArmL) {
      bones.lowerArmL.rotation.x += gripOffset.elbowL;
    }
  }
}

let sharedContactShadowMat = null;
const SHARED_CONTACT_DISC_GEOM = new THREE.PlaneGeometry(0.95, 0.95);
const SHARED_HP_BG_GEOM = new THREE.PlaneGeometry(0.68, 0.045);
const SHARED_HP_FILL_GEOM = new THREE.PlaneGeometry(0.66, 0.032);
const SHARED_HP_BG_MAT = new THREE.MeshBasicMaterial({ color: 0x16181a, transparent: true, opacity: 0.72, side: THREE.DoubleSide });
function getContactShadowMaterial() {
  if (sharedContactShadowMat) return sharedContactShadowMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.52)');
  g.addColorStop(0.6, 'rgba(0, 0, 0, 0.22)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  sharedContactShadowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  return sharedContactShadowMat;
}

const ULTRA_AVATAR_GEOMS = {
  torso: new THREE.BoxGeometry(0.42, 0.56, 0.26),
  head: new THREE.BoxGeometry(0.24, 0.24, 0.24),
  leg: new THREE.BoxGeometry(0.14, 0.82, 0.16),
  arm: new THREE.BoxGeometry(0.12, 0.54, 0.14),
  gun: new THREE.BoxGeometry(0.07, 0.1, 0.62),
};

function makeUltraLowAvatar(root, name, characterId, skinId, mat, bodyScaleW) {
  const pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, 0.92, 0);
  root.add(pelvis);

  const torso = new THREE.Group();
  torso.name = 'Torso';
  torso.position.set(0, 0.08, 0);
  pelvis.add(torso);

  const chest = new THREE.Mesh(ULTRA_AVATAR_GEOMS.torso, mat.vest);
  chest.scale.set(bodyScaleW, 1, bodyScaleW);
  chest.position.set(0, 0.28, 0);
  torso.add(chest);

  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.61, 0);
  const headBox = new THREE.Mesh(ULTRA_AVATAR_GEOMS.head, mat.helmet);
  headBox.position.set(0, 0.13, 0);
  head.add(headBox);
  torso.add(head);

  const legL = new THREE.Group();
  legL.name = 'LegL';
  legL.position.set(-0.125 * bodyScaleW, -0.05, 0);
  const legLMesh = new THREE.Mesh(ULTRA_AVATAR_GEOMS.leg, mat.cloth);
  legLMesh.position.set(0, -0.42, 0);
  legL.add(legLMesh);

  const legR = new THREE.Group();
  legR.name = 'LegR';
  legR.position.set(0.125 * bodyScaleW, -0.05, 0);
  const legRMesh = new THREE.Mesh(ULTRA_AVATAR_GEOMS.leg, mat.cloth);
  legRMesh.position.set(0, -0.42, 0);
  legR.add(legRMesh);
  pelvis.add(legL, legR);

  const armL = new THREE.Group();
  armL.name = 'ArmL';
  armL.position.set(-0.27 * bodyScaleW, 0.46, 0);
  const armLMesh = new THREE.Mesh(ULTRA_AVATAR_GEOMS.arm, mat.cloth);
  armLMesh.position.set(0, -0.24, -0.06);
  armL.add(armLMesh);

  const armR = new THREE.Group();
  armR.name = 'ArmR';
  armR.position.set(0.27 * bodyScaleW, 0.46, 0);
  const armRMesh = new THREE.Mesh(ULTRA_AVATAR_GEOMS.arm, mat.cloth);
  armRMesh.position.set(0, -0.24, -0.06);
  const gunMesh = new THREE.Mesh(ULTRA_AVATAR_GEOMS.gun, mat.gun);
  gunMesh.position.set(-0.04, -0.38, -0.46);
  armR.add(armRMesh, gunMesh);
  torso.add(armL, armR);

  return { pelvis, torso, head, legL, legR, armL, armR };
}

function disposeAvatarOwnedResources({ nameplate, hpFill, rigged, proceduralPelvis }) {
  if (nameplate?.material) {
    nameplate.material.map?.dispose?.();
    nameplate.material.dispose?.();
  }
  if (hpFill?.material) {
    hpFill.material.dispose?.();
  }
  if (proceduralPelvis) {
    proceduralPelvis.traverse((o) => {
      if (o.isMesh && o.geometry) o.geometry.dispose();
    });
  }
  if (rigged) {
    for (const grp of rigged.ownedGearGroups || []) {
      grp.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose();
      });
    }
    for (const mat of rigged.ownedGearMaterials || []) {
      mat.dispose?.();
    }
    for (const mat of rigged.clonedSkinMaterials || []) {
      mat.dispose?.();
    }
    if (rigged.root) {
      const disposedSkeletons = new Set();
      rigged.root.traverse((o) => {
        if (o.isSkinnedMesh && o.skeleton && !disposedSkeletons.has(o.skeleton)) {
          disposedSkeletons.add(o.skeleton);
          o.skeleton.dispose();
        }
      });
    }
    if (rigged.mixer) {
      rigged.mixer.stopAllAction();
      if (rigged.root) rigged.mixer.uncacheRoot(rigged.root);
    }
  }
}

export function createAvatarMesh(name, colorHex, characterId = 'vanguard', skinId = 'standard') {
  const root = new THREE.Group();
  const contactDisc = new THREE.Mesh(SHARED_CONTACT_DISC_GEOM, getContactShadowMaterial());
  contactDisc.rotation.x = -Math.PI / 2;
  contactDisc.position.y = 0.025;
  root.add(contactDisc);
  const gltfTemplate = getCachedSoldierGltf(characterId);
  if (gltfTemplate) {
    const classHeight = characterId === 'titan' ? 1.91 : characterId === 'spectre' ? 1.8 : 1.85;
    const rigged = cloneNormalizedSoldier(gltfTemplate, classHeight);
    if (characterId === 'titan') rigged.root.scale.x *= 1.05;
    else if (characterId === 'spectre') rigged.root.scale.x *= 0.95;
    rigged.clonedSkinMaterials = applySkinToRiggedRoot(rigged.root, skinId, characterId, rigged.capabilities);
    attachSpecOpsGear(rigged, characterId);
    root.add(rigged.root);

    const nameplate = makeNameSprite(name);
    nameplate.position.set(0, 2.18, 0);
    const hpBg = new THREE.Mesh(SHARED_HP_BG_GEOM, SHARED_HP_BG_MAT);
    hpBg.position.set(0, 2.02, 0);
    const hpFill = new THREE.Mesh(
      SHARED_HP_FILL_GEOM,
      new THREE.MeshBasicMaterial({ color: 0xd6d2c6, side: THREE.DoubleSide })
    );
    hpFill.position.set(0, 2.02, 0.008);
    root.add(nameplate, hpBg, hpFill);

    const animCtrl = createCharacterAnimController({
      actions: rigged.actions,
      mixer: rigged.mixer,
      root: rigged.root,
    });
    let ragdollT = 0;
    let ragdollRoll = 0.22;
    let hitFlinchX = 0;
    let hitFlinchZ = 0;
    let fireKick = 0;
    let reloadPoseBlend = 0;
    let adsPoseBlend = 0;
    let breathPhase = Math.random() * Math.PI * 2;
    let wasGrounded = true;
    let landCompress = 0;
    let prevYaw = 0;
    let turnBank = 0;

    let disposed = false;
    let currentTeamRelation = 'neutral';
    return {
      root,
      characterId,
      skinId,
      mixer: rigged.mixer,
      hpBg,
      hpFill,
      nameplate,
      getAnimationState() {
        return animCtrl.getState();
      },
      setTeamRelation(relation = 'neutral') {
        if (relation === currentTeamRelation) return;
        currentTeamRelation = relation;
        rigged.setTeamRelation?.(relation);
      },
      getTeamRelation() {
        return currentTeamRelation;
      },
      setHealth(hp, shield, maxTotal = 150) {
        const ratio = Math.max(0, Math.min(1, (hp + shield) / Math.max(1, maxTotal)));
        hpFill.scale.x = Math.max(0.001, ratio);
        hpFill.position.x = -(1 - ratio) * 0.33;
        if (currentTeamRelation === 'ally') {
          hpFill.material.color.setHex(ratio > 0.4 ? 0x38bdf8 : 0x0ea5e9);
        } else {
          hpFill.material.color.setHex(ratio > 0.5 ? 0xd6d2c6 : ratio > 0.25 ? 0xc89b4b : 0xa83832);
        }
      },
      updateAnimation(dt, { speed = 0, crouching = false, stance = 'stand', lean = 0, alive = true, grounded = true, reloading = false, isAds = false, pitch = 0, weaponId = 'pulse', x = 0, y = 0, z = 0, yaw = 0, camDist = 0 }) {
        const isDistant = camDist > 48;
        if (nameplate) nameplate.visible = camDist < 68;
        if (hpBg) hpBg.visible = camDist < 68;
        if (hpFill) hpFill.visible = camDist < 68;
        rigged.setHeldWeapon?.(weaponId);

        if (!alive) {
          if (ragdollT === 0) ragdollRoll = (Math.random() < 0.5 ? -1 : 1) * (0.18 + Math.random() * 0.2);
          ragdollT = Math.min(1, ragdollT + dt * 2.8);
          const ease = 1 - Math.pow(1 - ragdollT, 3);
          rigged.root.position.z = ease * 0.42;
          rigged.root.rotation.x = -ease * 1.42;
          rigged.root.rotation.z = ease * ragdollRoll;
        } else {
          if (ragdollT > 0) {
            ragdollT = 0;
            rigged.root.position.z = 0;
            rigged.root.rotation.x = 0;
            rigged.root.rotation.z = 0;
          }
          if (grounded && !wasGrounded) {
            landCompress = 0.14;
          }
          wasGrounded = grounded;
          landCompress *= Math.exp(-11 * dt);
          breathPhase += dt * (speed > 2 ? 4.2 : 1.75);

          const dyaw = Math.atan2(Math.sin(yaw - prevYaw), Math.cos(yaw - prevYaw));
          prevYaw = yaw;
          const targetBank = Math.max(-0.14, Math.min(0.14, (dyaw / Math.max(0.016, dt)) * 0.025));
          turnBank += (targetBank - turnBank) * (1 - Math.exp(-10 * dt));

          const targetY = (stance === 'prone' ? -0.58 : crouching || stance === 'crouch' ? -0.28 : 0) - landCompress;
          rigged.root.position.y += (targetY - rigged.root.position.y) * (1 - Math.exp(-12 * dt));
          const targetProneX = stance === 'prone' ? 1.25 : 0;
          rigged.root.rotation.x += (targetProneX - rigged.root.rotation.x) * (1 - Math.exp(-10 * dt));
        }

        animCtrl.update(dt, { speed, crouching, stance, alive, grounded, reloading });
        if (alive) {
          const flinchDecay = Math.exp(-12 * dt);
          hitFlinchX *= flinchDecay;
          hitFlinchZ *= flinchDecay;
          fireKick *= Math.exp(-16 * dt);
          const poseLerp = 1 - Math.exp(-12 * dt);
          reloadPoseBlend += ((reloading ? 1 : 0) - reloadPoseBlend) * poseLerp;
          adsPoseBlend += ((isAds && !reloading ? 1 : 0) - adsPoseBlend) * poseLerp;
          const clampedPitch = Math.max(-0.55, Math.min(0.55, pitch || 0));
          const sprintLean = grounded && speed > 8.0 && !crouching ? 0.14 : 0;
          const breathPitch = speed < 1.2 ? Math.sin(breathPhase) * 0.018 * (1 - adsPoseBlend * 0.65) : 0;
          if (rigged.bones.spine) {
            rigged.bones.spine.rotation.x += clampedPitch * 0.45 + hitFlinchX + sprintLean + breathPitch + landCompress * 0.85 - fireKick * 0.65 + adsPoseBlend * 0.06;
            rigged.bones.spine.rotation.z += -lean * 0.25 + hitFlinchZ + turnBank - reloadPoseBlend * 0.08;
          }
          if (rigged.bones.upperArmR && (fireKick > 0.002 || reloadPoseBlend > 0.01 || adsPoseBlend > 0.01)) {
            rigged.bones.upperArmR.rotation.x += -fireKick * 1.1 - adsPoseBlend * 0.12 - reloadPoseBlend * 0.22;
            rigged.bones.upperArmR.rotation.z += reloadPoseBlend * 0.18;
          }
          if (rigged.bones.upperArmL && reloadPoseBlend > 0.01) {
            rigged.bones.upperArmL.rotation.x -= reloadPoseBlend * 0.35;
            rigged.bones.upperArmL.rotation.y += reloadPoseBlend * 0.24;
          }
          if (rigged.bones.lowerArmL && reloadPoseBlend > 0.01) {
            rigged.bones.lowerArmL.rotation.x -= reloadPoseBlend * 0.42;
          }
          if (rigged.bones.head) {
            rigged.bones.head.rotation.x += clampedPitch * 0.55 + hitFlinchX * 0.6 - fireKick * 0.35;
          }
          if (!isDistant) {
            applyRigFootAndHandIK(rigged.bones, { x, y, z, yaw, grounded, stance, weaponId, crouching });
          }
        } else {
          reloadPoseBlend = 0;
          adsPoseBlend = 0;
        }
      },
      triggerHitReact(dirX = 0, dirZ = -1) {
        hitFlinchX = Math.max(-0.35, Math.min(0.35, dirZ * 0.28));
        hitFlinchZ = Math.max(-0.35, Math.min(0.35, -dirX * 0.24));
      },
      triggerFire() {
        fireKick = Math.min(0.18, fireKick + 0.11);
        animCtrl.triggerFire();
      },
      faceCamera(camera) {
        hpBg.quaternion.copy(camera.quaternion);
        hpFill.quaternion.copy(camera.quaternion);
      },
      dispose() {
        if (disposed) return false;
        disposed = true;
        animCtrl.dispose();
        disposeAvatarOwnedResources({ nameplate, hpFill, rigged, proceduralPelvis: null });
        return true;
      },
    };
  }

  const isTitan = characterId === 'titan';
  const isSpectre = characterId === 'spectre';
  const isChrono = characterId === 'chrono';

  const bodyScaleW = isTitan ? 1.15 : isSpectre ? 0.92 : 1.0;
  const legScaleW = isTitan ? 1.12 : isSpectre ? 0.92 : 1.0;
  const mat = getKitMaterials(characterId, skinId);

  let pelvis;
  let torso;
  let head;
  let legL;
  let legR;
  let armL;
  let armR;

  if (false) {
    ({ pelvis, torso, head, legL, legR, armL, armR } = makeUltraLowAvatar(root, name, characterId, skinId, mat, bodyScaleW));
  } else {
  pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, 0.92, 0);
  root.add(pelvis);

  const hipMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18 * bodyScaleW, 0.17 * bodyScaleW, 0.18, 12),
    mat.cloth
  );
  hipMesh.scale.set(1.18, 1, 0.8);
  hipMesh.castShadow = true;
  hipMesh.receiveShadow = true;
  pelvis.add(hipMesh);

  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.195 * bodyScaleW, 0.195 * bodyScaleW, 0.065, 14),
    mat.gear
  );
  belt.scale.set(1.18, 1, 0.84);
  belt.position.y = 0.04;
  pelvis.add(belt);

  function makeLeg(sideName, xOff) {
    const leg = new THREE.Group();
    leg.name = sideName;
    leg.position.set(xOff * bodyScaleW, -0.05, 0);

    const thigh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.088 * legScaleW, 0.28, 6, 10),
      mat.cloth
    );
    thigh.position.set(0, -0.2, 0);
    thigh.castShadow = true;
    thigh.receiveShadow = true;

    const kneePad = new THREE.Mesh(
      new THREE.SphereGeometry(0.072 * legScaleW, 10, 8),
      mat.gear
    );
    kneePad.scale.set(1.0, 1.15, 0.65);
    kneePad.position.set(0, -0.41, -0.055);
    kneePad.castShadow = true;

    const shin = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.072 * legScaleW, 0.28, 6, 10),
      mat.cloth
    );
    shin.position.set(0, -0.61, 0.01);
    shin.castShadow = true;
    shin.receiveShadow = true;

    const boot = new THREE.Mesh(
      new THREE.BoxGeometry(0.125 * legScaleW, 0.12, 0.27),
      mat.boot
    );
    boot.position.set(0, -0.81, -0.045);
    boot.castShadow = true;
    boot.receiveShadow = true;

    leg.add(thigh, kneePad, shin, boot);
    return leg;
  }

  legL = makeLeg('LegL', -0.125);
  legR = makeLeg('LegR', 0.125);
  pelvis.add(legL, legR);

  torso = new THREE.Group();
  torso.name = 'Torso';
  torso.position.set(0, 0.08, 0);
  pelvis.add(torso);

  const upperBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.21 * bodyScaleW, 0.175 * bodyScaleW, 0.5, 14),
    mat.cloth
  );
  upperBody.scale.set(1.16, 1, 0.78);
  upperBody.position.set(0, 0.27, 0);
  upperBody.castShadow = true;
  upperBody.receiveShadow = true;
  torso.add(upperBody);

  const plateFront = new THREE.Mesh(
    new THREE.BoxGeometry(0.32 * bodyScaleW, 0.36, 0.28 * bodyScaleW),
    mat.vest
  );
  plateFront.position.set(0, 0.29, -0.01);
  plateFront.castShadow = true;
  plateFront.receiveShadow = true;
  torso.add(plateFront);

  for (let m = -1; m <= 1; m++) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.14, 0.055), mat.gear);
    pouch.position.set(m * 0.09, 0.2, -0.155 * bodyScaleW);
    pouch.castShadow = true;
    torso.add(pouch);
  }

  const pack = new THREE.Mesh(
    new THREE.BoxGeometry(isTitan ? 0.38 : 0.28, isTitan ? 0.42 : 0.34, isTitan ? 0.18 : 0.14),
    mat.vest
  );
  pack.position.set(0, 0.3, 0.19);
  pack.castShadow = true;
  pack.receiveShadow = true;
  torso.add(pack);

  if (isChrono) {
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.42, 6), mat.gear);
    antenna.position.set(-0.11, 0.62, 0.2);
    torso.add(antenna);
  }

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.1, 10), mat.gear);
  neck.position.set(0, 0.56, 0);
  torso.add(neck);

  head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.61, 0);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), mat.skin);
  skull.scale.set(0.92, 1.08, 0.98);
  skull.position.set(0, 0.12, 0);
  skull.castShadow = true;
  head.add(skull);

  const balaclava = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.105, 0.13, 12), mat.gear);
  balaclava.position.set(0, 0.07, -0.01);
  head.add(balaclava);

  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    mat.helmet
  );
  helmet.position.set(0, 0.13, 0.005);
  helmet.castShadow = true;
  helmet.receiveShadow = true;
  head.add(helmet);

  const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.068, 0.06), mat.goggles);
  goggles.position.set(0, 0.145, -0.105);
  head.add(goggles);

  for (const sx of [-1, 1]) {
    const earCup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 10), mat.gear);
    earCup.rotation.z = Math.PI / 2;
    earCup.position.set(sx * 0.132, 0.11, 0.005);
    head.add(earCup);
  }

  if (isSpectre) {
    for (const sx of [-0.04, 0.04]) {
      const nvg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.09, 8), mat.gun);
      nvg.rotation.x = Math.PI / 2;
      nvg.position.set(sx, 0.215, -0.14);
      head.add(nvg);
    }
  } else if (isTitan) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.12, 14), mat.vest);
    collar.position.set(0, 0.02, 0.01);
    head.add(collar);
  }
  torso.add(head);

  function makeArm(sideName, xOff, withGun) {
    const arm = new THREE.Group();
    arm.name = sideName;
    arm.position.set(xOff * bodyScaleW, 0.46, 0);

    const shoulder = new THREE.Mesh(
      new THREE.SphereGeometry(isTitan ? 0.11 : 0.088, 10, 8),
      mat.vest
    );
    shoulder.castShadow = true;

    const upperArm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.062 * legScaleW, 0.2, 6, 10),
      mat.cloth
    );
    upperArm.position.set(0, -0.15, -0.02);
    upperArm.castShadow = true;

    const foreArm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.054 * legScaleW, 0.2, 6, 10),
      mat.cloth
    );
    foreArm.position.set(0, -0.34, -0.11);
    foreArm.rotation.x = 0.48;
    foreArm.castShadow = true;

    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.075, 0.095), mat.gear);
    glove.position.set(0, -0.43, -0.2);
    arm.add(shoulder, upperArm, foreArm, glove);

    if (withGun) {
      const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.095, 0.42), mat.gun);
      receiver.position.set(-0.04, -0.4, -0.36);
      receiver.rotation.x = Math.PI * 0.12;
      receiver.castShadow = true;
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.44, 10), mat.gun);
      barrel.rotation.x = Math.PI / 2 + Math.PI * 0.12;
      barrel.position.set(-0.04, -0.34, -0.68);
      barrel.castShadow = true;
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 0.065), mat.gear);
      mag.position.set(-0.04, -0.5, -0.38);
      mag.rotation.x = 0.24;
      arm.add(receiver, barrel, mag);
    }
    return arm;
  }

  armL = makeArm('ArmL', -0.27, false);
  armR = makeArm('ArmR', 0.27, true);
  torso.add(armL, armR);
  }

  const nameplate = makeNameSprite(name);
  nameplate.position.set(0, 2.18, 0);
  const hpBg = new THREE.Mesh(SHARED_HP_BG_GEOM, SHARED_HP_BG_MAT);
  hpBg.position.set(0, 2.02, 0);
  const hpFill = new THREE.Mesh(
    SHARED_HP_FILL_GEOM,
    new THREE.MeshBasicMaterial({ color: 0xd6d2c6, side: THREE.DoubleSide })
  );
  hpFill.position.set(0, 2.02, 0.008);
  root.add(nameplate, hpBg, hpFill);

  const mixer = new THREE.AnimationMixer(root);
  const actions = {
    Idle: mixer.clipAction(OPERATOR_CLIPS.Idle),
    Run: mixer.clipAction(OPERATOR_CLIPS.Run),
    Crouch: mixer.clipAction(OPERATOR_CLIPS.Crouch),
    Prone: mixer.clipAction(OPERATOR_CLIPS.Prone),
    Jump: mixer.clipAction(OPERATOR_CLIPS.Jump),
    Death: mixer.clipAction(OPERATOR_CLIPS.Death),
  };
  actions.Death.setLoop(THREE.LoopOnce, 1);
  actions.Death.clampWhenFinished = true;
  const procAnimCtrl = createCharacterAnimController({ actions, mixer, root: pelvis });

  let activeRig = null;
  let activeRigCtrl = null;

  const avatarObj = {
    root,
    characterId,
    skinId,
    mixer,
    hpBg,
    hpFill,
    nameplate,
    getAnimationState() {
      return activeRigCtrl ? activeRigCtrl.getState() : procAnimCtrl.getState();
    },
    setHealth(hp, shield, maxTotal = 150) {
      const ratio = Math.max(0, Math.min(1, (hp + shield) / Math.max(1, maxTotal)));
      hpFill.scale.x = Math.max(0.001, ratio);
      hpFill.position.x = -(1 - ratio) * 0.33;
      hpFill.material.color.setHex(ratio > 0.5 ? 0xd6d2c6 : ratio > 0.25 ? 0xc89b4b : 0xa83832);
    },
    updateAnimation(dt, { speed = 0, crouching = false, stance = 'stand', lean = 0, alive = true, grounded = true, reloading = false, pitch = 0, weaponId = 'pulse', x = 0, y = 0, z = 0, yaw = 0 }) {
      if (activeRig && activeRigCtrl) {
        activeRigCtrl.update(dt, { speed, crouching, stance, alive, grounded, reloading });
        if (alive) {
          const clampedPitch = Math.max(-0.55, Math.min(0.55, pitch || 0));
          if (activeRig.bones.spine) {
            activeRig.bones.spine.rotation.x += clampedPitch * 0.45;
            activeRig.bones.spine.rotation.z += -lean * 0.25;
          }
          if (activeRig.bones.head) {
            activeRig.bones.head.rotation.x += clampedPitch * 0.55;
          }
          applyRigFootAndHandIK(activeRig.bones, { x, y, z, yaw, grounded, stance, weaponId, crouching });
        }
        return;
      }

      procAnimCtrl.update(dt, { speed, crouching, stance, alive, grounded, reloading });
      torso.rotation.z = -lean * 0.22;
      head.rotation.x = Math.max(-0.55, Math.min(0.55, pitch || 0));
      if (alive && grounded && stance !== 'prone' && activeArenaTier !== 'ultra_low' && activeArenaTier !== 'low') {
        const sup = getGroundSupportAt(x, y, z, yaw);
        pelvis.position.y += sup.hipDrop;
        legL.rotation.x += -sup.slopePitch * 0.45;
        legR.rotation.x += -sup.slopePitch * 0.45;
        armL.position.z = weaponId === 'pistol' ? -0.1 : weaponId === 'rail' || weaponId === 'lmg' ? -0.22 : -0.16;
      }
    },
    triggerFire() {
      if (!activeRigCtrl) return;
      activeRigCtrl.triggerFire();
    },
    faceCamera(camera) {
      hpBg.quaternion.copy(camera.quaternion);
      hpFill.quaternion.copy(camera.quaternion);
    },
    dispose() {
      if (avatarDisposed) return false;
      avatarDisposed = true;
      procAnimCtrl.dispose();
      activeRigCtrl?.dispose();
      disposeAvatarOwnedResources({
        nameplate,
        hpFill,
        rigged: activeRig,
        proceduralPelvis: pelvis,
      });
      return true;
    },
  };
  let avatarDisposed = false;

  loadSoldierGltf(characterId).then((gltf) => {
    if (avatarDisposed || !gltf) return;
    const rigged = cloneNormalizedSoldier(gltf, 1.85);
    rigged.clonedSkinMaterials = applySkinToRiggedRoot(rigged.root, skinId, characterId, rigged.capabilities);
    attachSpecOpsGear(rigged, characterId);
    procAnimCtrl.dispose();
    root.remove(pelvis);
    pelvis.traverse((o) => {
      if (o.isMesh && o.geometry) o.geometry.dispose();
    });
    root.add(rigged.root);
    activeRig = rigged;
    activeRigCtrl = createCharacterAnimController({
      actions: rigged.actions,
      mixer: rigged.mixer,
      root: rigged.root,
    });
    avatarObj.mixer = rigged.mixer;
  });

  return avatarObj;
}
