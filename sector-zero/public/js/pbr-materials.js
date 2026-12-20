import * as THREE from 'three';

let pbrQualityTier = 'medium';
const floorMatCache = new Map();
const panelMatCache = new Map();
const fabricMatCache = new Map();
const gunmetalMatCache = new Map();
let cachedOvercastSky = null;
let cachedFastSky = null;

export function setPbrQualityTier(tier) {
  pbrQualityTier = ['ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic'].includes(tier) ? tier : 'medium';
}

function isHighPbrTier() {
  return pbrQualityTier === 'high' || pbrQualityTier === 'ultra' || pbrQualityTier === 'cinematic';
}

function hash2D(x, y, seed = 1337) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

function fbmTileable(nx, ny, baseFreq, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise2D(nx * freq, ny * freq, freq, seed + o * 19) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function heightToNormalCanvas(heightBuf, size, strength = 2.8, maxAniso = 4) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const at = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightBuf[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const inv = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      d[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((dz * inv * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeGrayscaleTexture(buf, size, maxAniso = 4) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(buf[i] * 255)));
    const idx = i * 4;
    d[idx] = v;
    d[idx + 1] = v;
    d[idx + 2] = v;
    d[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function createConcreteFloorPBR(repeatX = 12, repeatY = 12, maxAniso = 8, fastMode = false) {
  const cacheKey = `${fastMode ? 'f' : pbrQualityTier}_${repeatX}_${repeatY}_${maxAniso}`;
  if (floorMatCache.has(cacheKey)) return floorMatCache.get(cacheKey);
  if (fastMode) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#4c4b47';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(24,24,22,0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 126, 126);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeatX, repeatY);
    map.anisotropy = Math.min(2, maxAniso);
    const mat = new THREE.MeshStandardMaterial({
      map,
      roughness: 0.84,
      metalness: 0.06,
    });
    floorMatCache.set(cacheKey, mat);
    return mat;
  }
  const size = isHighPbrTier() ? 384 : 256;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  const albedoC = document.createElement('canvas');
  albedoC.width = size;
  albedoC.height = size;
  const ctx = albedoC.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const i = y * size + x;

      const macro = fbmTileable(nx, ny, 4, 4, 17);
      const grit = fbmTileable(nx, ny, 24, 3, 53);
      const fine = hash2D(x, y, 101);
      const puddleField = fbmTileable(nx, ny, 3, 3, 211);
      const crackField = Math.abs(fbmTileable(nx, ny, 8, 3, 307) - 0.5);
      const isCrack = crackField < 0.011;

      const seamX = x % 256 < 3 || x % 256 > 253;
      const seamY = y % 256 < 3 || y % 256 > 253;
      const isSeam = seamX || seamY;

      const damp = Math.max(0, Math.min(1, (puddleField - 0.56) * 4.2));

      let h = 0.52 + (macro - 0.5) * 0.16 + (grit - 0.5) * 0.18 + (fine - 0.5) * 0.09;
      if (isCrack) h -= 0.28;
      if (isSeam) h -= 0.42;
      h = h * (1 - damp * 0.72) + 0.44 * (damp * 0.72);
      height[i] = h;

      let r = 0.76 + (grit - 0.5) * 0.2 + (fine - 0.5) * 0.12 - damp * 0.58;
      if (isSeam || isCrack) r = 0.94;
      rough[i] = Math.max(0.14, Math.min(0.96, r));

      ao[i] = isSeam ? 0.32 : isCrack ? 0.48 : 0.84 + macro * 0.16;

      const baseR = 76 + (macro - 0.5) * 26 + (grit - 0.5) * 22 + (fine - 0.5) * 14;
      const baseG = 75 + (macro - 0.5) * 24 + (grit - 0.5) * 20 + (fine - 0.5) * 13;
      const baseB = 71 + (macro - 0.5) * 22 + (grit - 0.5) * 18 + (fine - 0.5) * 12;

      const darken = (isSeam ? 0.55 : isCrack ? 0.65 : 1.0) * (1 - damp * 0.34);
      const idx = i * 4;
      px[idx] = Math.max(12, Math.min(255, Math.round(baseR * darken)));
      px[idx + 1] = Math.max(12, Math.min(255, Math.round(baseG * darken)));
      px[idx + 2] = Math.max(12, Math.min(255, Math.round(baseB * darken)));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const normalMap = heightToNormalCanvas(height, size, 3.4, maxAniso);
  const roughnessMap = makeGrayscaleTexture(rough, size, maxAniso);
  const aoMap = makeGrayscaleTexture(ao, size, maxAniso);
  aoMap.channel = 0;

  for (const t of [map, normalMap, roughnessMap, aoMap]) {
    t.repeat.set(repeatX, repeatY);
  }

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap,
    roughness: 1.0,
    metalness: 0.06,
    aoMap,
    aoMapIntensity: 0.8,
  });
  floorMatCache.set(cacheKey, mat);
  return mat;
}

export function createPanelPBR({
  baseHex = '#6c6a64',
  metalness = 0.08,
  roughness = 0.82,
  variant = 'concrete',
  maxAniso = 4,
  fastMode = false,
}) {
  const cacheKey = `${fastMode ? 'f' : pbrQualityTier}_${baseHex}_${metalness}_${roughness}_${variant}_${maxAniso}`;
  if (panelMatCache.has(cacheKey)) return panelMatCache.get(cacheKey);
  if (fastMode) {
    const [fR, fG, fB] = hexToRgb(baseHex);
    const fc = document.createElement('canvas');
    fc.width = 64;
    fc.height = 64;
    const fctx = fc.getContext('2d');
    const fimg = fctx.createImageData(64, 64);
    const fpx = fimg.data;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const n = (hash2D(x, y, 47) - 0.5) * 24;
        const seam = (variant === 'concrete' && (y % 32 < 1 || x % 32 < 1)) ? -28 : 0;
        const ridge = variant === 'corrugated' ? Math.sin((x / 64) * Math.PI * 2 * 8) * 18 : 0;
        const grid = variant === 'grate' && (x % 8 < 2 || y % 8 < 2) ? 20 : variant === 'grate' ? -24 : 0;
        const delta = n + seam + ridge + grid;
        const idx = (y * 64 + x) * 4;
        fpx[idx] = Math.max(8, Math.min(255, Math.round(fR + delta)));
        fpx[idx + 1] = Math.max(8, Math.min(255, Math.round(fG + delta)));
        fpx[idx + 2] = Math.max(8, Math.min(255, Math.round(fB + delta)));
        fpx[idx + 3] = 255;
      }
    }
    fctx.putImageData(fimg, 0, 0);
    const fmap = new THREE.CanvasTexture(fc);
    fmap.colorSpace = THREE.SRGBColorSpace;
    fmap.wrapS = THREE.RepeatWrapping;
    fmap.wrapT = THREE.RepeatWrapping;
    fmap.anisotropy = Math.min(2, maxAniso);
    const mat = new THREE.MeshStandardMaterial({
      map: fmap,
      roughness,
      metalness,
    });
    panelMatCache.set(cacheKey, mat);
    return mat;
  }
  const size = isHighPbrTier() ? 256 : 128;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  const [bR, bG, bB] = hexToRgb(baseHex);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const i = y * size + x;

      const macro = fbmTileable(nx, ny, 4, 4, 41);
      const streak = fbmTileable(nx * 2.0, ny * 0.5, 8, 3, 83);
      const fine = hash2D(x, y, 127);

      let h = 0.55 + (macro - 0.5) * 0.16 + (fine - 0.5) * 0.08;
      let r = roughness + (macro - 0.5) * 0.2 + (fine - 0.5) * 0.08;
      let occ = 0.88 + macro * 0.12;
      let rust = 0;

      if (variant === 'concrete') {
        const seamH = y % 64 < 2;
        const seamV = x % 128 < 2;
        const tieHole =
          ((x % 64 > 29 && x % 64 < 34) && (y % 64 > 29 && y % 64 < 34));
        if (seamH || seamV) {
          h -= 0.32;
          occ = 0.42;
          r = 0.94;
        }
        if (tieHole) {
          h -= 0.45;
          occ = 0.28;
        }
        const rainDirt = Math.max(0, (1 - ny) * 0.28 + (streak - 0.5) * 0.22);
        occ *= 1 - rainDirt * 0.22;
      } else if (variant === 'corrugated') {
        const wave = Math.sin(nx * Math.PI * 2 * 16);
        h = 0.5 + wave * 0.34 + (fine - 0.5) * 0.06;
        occ = 0.72 + wave * 0.22;
        rust = Math.max(0, (macro - 0.58) * 2.4 + (ny > 0.75 ? (ny - 0.75) * 2.0 : 0));
        r = roughness + rust * 0.35 + (fine - 0.5) * 0.08;
      } else if (variant === 'steel') {
        const border = x < 6 || x > size - 7 || y < 6 || y > size - 7 || (y > 125 && y < 131);
        const brush = hash2D(x >> 2, y, 71);
        const rivet =
          (x % 32 > 14 && x % 32 < 18) && (y < 14 || y > size - 14 || Math.abs(y - 128) < 10);
        h = (border ? 0.28 : 0.62) + (rivet ? 0.25 : 0) + (brush - 0.5) * 0.08;
        occ = border ? 0.44 : 0.88 + (brush - 0.5) * 0.1;
        rust = Math.max(0, (macro - 0.66) * 2.8);
        r = roughness + (brush - 0.5) * 0.16 + rust * 0.32;
      } else if (variant === 'grate') {
        const gx = x % 32;
        const gy = y % 32;
        const bar = gx < 5 || gy < 5 || Math.abs(gx - gy) < 3;
        h = bar ? 0.78 : 0.22;
        occ = bar ? 0.94 : 0.35;
        rust = Math.max(0, (macro - 0.64) * 2.2);
        r = (bar ? roughness : 0.92) + rust * 0.25;
      }

      height[i] = Math.max(0, Math.min(1, h));
      rough[i] = Math.max(0.18, Math.min(0.96, r));
      ao[i] = Math.max(0.25, Math.min(1, occ));

      const grime = (macro - 0.5) * 26 + (streak - 0.5) * 18 + (fine - 0.5) * 10;
      const baseShade = occ * 0.32 + 0.68;
      const rMix = Math.min(1, rust);
      const colR = (bR + grime) * baseShade * (1 - rMix) + 108 * rMix;
      const colG = (bG + grime) * baseShade * (1 - rMix) + 56 * rMix;
      const colB = (bB + grime) * baseShade * (1 - rMix) + 34 * rMix;

      const idx = i * 4;
      px[idx] = Math.max(10, Math.min(255, Math.round(colR)));
      px[idx + 1] = Math.max(10, Math.min(255, Math.round(colG)));
      px[idx + 2] = Math.max(10, Math.min(255, Math.round(colB)));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const metalAoMap = makeGrayscaleTexture(ao, size, maxAniso);
  metalAoMap.channel = 0;

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap: heightToNormalCanvas(height, size, 3.0, maxAniso),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: makeGrayscaleTexture(rough, size, maxAniso),
    roughness: 1.0,
    metalness,
    aoMap: metalAoMap,
    aoMapIntensity: 0.72,
  });
  panelMatCache.set(cacheKey, mat);
  return mat;
}

export function createTacticalFabricPBR(baseHex = '#3b4236', camoHex = '#2a2f26', maxAniso = 4) {
  const cacheKey = `${pbrQualityTier}_${baseHex}_${camoHex}_${maxAniso}`;
  if (fabricMatCache.has(cacheKey)) return fabricMatCache.get(cacheKey);
  if (pbrQualityTier === 'ultra_low') {
    const mat = new THREE.MeshStandardMaterial({
      color: baseHex,
      roughness: 0.86,
      metalness: 0.04,
    });
    fabricMatCache.set(cacheKey, mat);
    return mat;
  }
  const size = isHighPbrTier() ? 256 : 128;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const [r1, g1, b1] = hexToRgb(baseHex);
  const [r2, g2, b2] = hexToRgb(camoHex);

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const i = y * size + x;
      const weave = ((x % 4 < 2) ^ (y % 4 < 2)) ? 0.58 : 0.42;
      const patch = fbmTileable(nx, ny, 5, 3, 193);
      const blend = patch > 0.54 ? 1 : 0;
      const grain = (hash2D(x, y, 223) - 0.5) * 10;

      height[i] = weave + (patch - 0.5) * 0.12;
      rough[i] = 0.84 + (weave - 0.5) * 0.14;

      const idx = i * 4;
      px[idx] = Math.max(8, Math.min(255, Math.round((blend ? r2 : r1) + grain)));
      px[idx + 1] = Math.max(8, Math.min(255, Math.round((blend ? g2 : g1) + grain)));
      px[idx + 2] = Math.max(8, Math.min(255, Math.round((blend ? b2 : b1) + grain)));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  map.anisotropy = maxAniso;

  const normalMap = heightToNormalCanvas(height, size, 1.8, maxAniso);
  normalMap.repeat.set(3, 3);
  const roughnessMap = makeGrayscaleTexture(rough, size, maxAniso);
  roughnessMap.repeat.set(3, 3);

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
  });
  fabricMatCache.set(cacheKey, mat);
  return mat;
}

export function createGunmetalPBR(baseHex = '#23262b', maxAniso = 4) {
  const cacheKey = `${pbrQualityTier}_${baseHex}_${maxAniso}`;
  if (gunmetalMatCache.has(cacheKey)) return gunmetalMatCache.get(cacheKey);
  if (pbrQualityTier === 'ultra_low') {
    const mat = new THREE.MeshStandardMaterial({
      color: baseHex,
      roughness: 0.38,
      metalness: 0.72,
    });
    gunmetalMatCache.set(cacheKey, mat);
    return mat;
  }
  const size = isHighPbrTier() ? 256 : 128;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const [bR, bG, bB] = hexToRgb(baseHex);

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const i = y * size + x;
      const brush = hash2D(x >> 3, y, 311);
      const wear = fbmTileable(nx, ny, 6, 3, 359);
      const scratch = Math.abs(fbmTileable(nx * 3, ny, 8, 2, 401) - 0.5) < 0.008 ? 0.25 : 0;

      height[i] = 0.5 + (brush - 0.5) * 0.14 - scratch * 0.3;
      rough[i] = Math.max(0.18, Math.min(0.68, 0.34 + (wear - 0.5) * 0.24 - scratch * 0.18));

      const sheen = (brush - 0.5) * 10 + scratch * 42 + (wear - 0.5) * 14;
      const idx = i * 4;
      px[idx] = Math.max(10, Math.min(255, Math.round(bR + sheen)));
      px[idx + 1] = Math.max(10, Math.min(255, Math.round(bG + sheen)));
      px[idx + 2] = Math.max(10, Math.min(255, Math.round(bB + sheen)));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAniso;

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap: heightToNormalCanvas(height, size, 1.5, maxAniso),
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: makeGrayscaleTexture(rough, size, maxAniso),
    roughness: 1.0,
    metalness: 0.82,
  });
  gunmetalMatCache.set(cacheKey, mat);
  return mat;
}

export function createChainLinkMaterial(maxAniso = 4) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#7c8287';
  ctx.lineWidth = 3.5;
  const step = 16;
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1.6);
  tex.anisotropy = maxAniso;

  return new THREE.MeshStandardMaterial({
    map: tex,
    alphaTest: 0.45,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.48,
    metalness: 0.8,
  });
}

function buildProceduralOvercastSkyTexture() {
  if (cachedOvercastSky) return cachedOvercastSky;
  const w = 256;
  const h = 128;
  const skyC = document.createElement('canvas');
  skyC.width = w;
  skyC.height = h;
  const ctx = skyC.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#2a3748');
  grad.addColorStop(0.28, '#4a5a6c');
  grad.addColorStop(0.45, '#7e8992');
  grad.addColorStop(0.50, '#b5a898');
  grad.addColorStop(0.53, '#67645e');
  grad.addColorStop(0.65, '#3b3935');
  grad.addColorStop(1.0, '#1e1d1b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < Math.floor(h * 0.52); y++) {
    const ny = y / h;
    const horizonFade = Math.sin(Math.min(1, ny / 0.5) * Math.PI);
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const cloud = fbmTileable(nx * 2, ny * 3, 6, 4, 521);
      const puff = Math.max(0, (cloud - 0.44) * 2.1) * horizonFade;
      const sunDx = ((nx - 0.68 + 1.5) % 1) - 0.5;
      const sunDy = ny - 0.36;
      const sunDist = Math.hypot(sunDx * 2.0, sunDy * 1.4);
      const sunWarm = Math.exp(-sunDist * 5.2);

      const idx = (y * w + x) * 4;
      const cR = 175 + sunWarm * 75;
      const cG = 174 + sunWarm * 58;
      const cB = 176 + sunWarm * 26;
      const blend = Math.min(0.62, puff * 0.55);
      d[idx] = Math.min(255, Math.round(d[idx] * (1 - blend) + cR * blend + sunWarm * 55));
      d[idx + 1] = Math.min(255, Math.round(d[idx + 1] * (1 - blend) + cG * blend + sunWarm * 42));
      d[idx + 2] = Math.min(255, Math.round(d[idx + 2] * (1 - blend) + cB * blend + sunWarm * 22));
    }
  }
  ctx.putImageData(img, 0, 0);

  const sunGlow = ctx.createRadialGradient(w * 0.68, h * 0.36, 4, w * 0.68, h * 0.36, 130);
  sunGlow.addColorStop(0.0, 'rgba(255, 245, 224, 0.95)');
  sunGlow.addColorStop(0.22, 'rgba(255, 222, 180, 0.48)');
  sunGlow.addColorStop(0.6, 'rgba(225, 195, 162, 0.14)');
  sunGlow.addColorStop(1.0, 'rgba(225, 195, 162, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(w * 0.68 - 140, h * 0.36 - 140, 280, 280);

  const equirect = new THREE.CanvasTexture(skyC);
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  cachedOvercastSky = equirect;
  return equirect;
}

function buildFastGradientSkyTexture() {
  if (cachedFastSky) return cachedFastSky;
  const skyC = document.createElement('canvas');
  skyC.width = 256;
  skyC.height = 128;
  const ctx = skyC.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, '#2a3748');
  grad.addColorStop(0.32, '#4d5f73');
  grad.addColorStop(0.50, '#9ba4ad');
  grad.addColorStop(0.55, '#62605b');
  grad.addColorStop(1.0, '#201f1d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);
  const equirect = new THREE.CanvasTexture(skyC);
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  cachedFastSky = equirect;
  return equirect;
}

export function createAtmosphericEnvironment(
  renderer,
  scene,
  hdrUrl = '/assets/env/sky.hdr',
  { lowPower = false, timeOfDay = 'noon', onIblSettled = null } = {}
) {
  let iblEnabled = !lowPower;
  let currentEnvRT = null;
  let currentBgTex = null;
  let hdrTimer = null;
  let envDisposed = false;
  let iblSettled = false;
  const markIblSettled = () => {
    if (envDisposed || iblSettled) return;
    iblSettled = true;
    onIblSettled?.();
  };

  const skyPalette =
    timeOfDay === 'night_ops'
      ? { top: 0x0b1322, mid: 0x1b2b42, hor: 0x2f435a, gnd: 0x0d1219, sun: 0x7ea8e8 }
      : timeOfDay === 'dusk'
        ? { top: 0x24344d, mid: 0x586278, hor: 0xd99b72, gnd: 0x26201e, sun: 0xffb878 }
        : timeOfDay === 'dawn'
          ? { top: 0x2d4a6e, mid: 0x6f8ea8, hor: 0xe6c8a8, gnd: 0x2b2824, sun: 0xffe4bc }
          : { top: 0x2c5686, mid: 0x769ec4, hor: 0xcfdbe6, gnd: 0x353330, sun: 0xfff2dc };

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(skyPalette.top) },
      uMid: { value: new THREE.Color(skyPalette.mid) },
      uHor: { value: new THREE.Color(skyPalette.hor) },
      uGnd: { value: new THREE.Color(skyPalette.gnd) },
      uSunCol: { value: new THREE.Color(skyPalette.sun) },
      uSunDir: { value: new THREE.Vector3(0.65, 0.28, -0.45).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 clipPos = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = vec4(clipPos.xy, clipPos.w * 0.9999, clipPos.w);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHor;
      uniform vec3 uGnd;
      uniform vec3 uSunCol;
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = h >= 0.0
          ? mix(mix(uHor, uMid, smoothstep(0.0, 0.28, h)), uTop, smoothstep(0.22, 0.85, h))
          : mix(uHor, uGnd, smoothstep(0.0, -0.18, h));
        float sunAmt = max(dot(d, uSunDir), 0.0);
        col += uSunCol * (pow(sunAmt, 24.0) * 0.42 + pow(sunAmt, 4.0) * 0.14);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(180, 24, 16), skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);
  scene.background = new THREE.Color(skyPalette.hor);

  if (lowPower) {
    scene.environment = null;
    markIblSettled();
    return {
      isIblSettled: () => true,
      setIblEnabled() {
        scene.environment = null;
      },
      dispose() {
        envDisposed = true;
        scene.remove(skyDome);
        skyDome.geometry.dispose();
        skyMat.dispose();
      },
    };
  }

  const applyEquirect = (tex, isHdr = false) => {
    if (envDisposed) return;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const nextEnvRT = pmrem.fromEquirectangular(tex);
    pmrem.dispose();

    const prevEnvRT = currentEnvRT;
    const prevBgTex = currentBgTex;
    currentEnvRT = nextEnvRT;
    currentBgTex = tex;

    scene.environment = iblEnabled ? currentEnvRT.texture : null;
    scene.environmentIntensity = isHdr ? 1.05 : 0.88;

    if (prevEnvRT && prevEnvRT !== currentEnvRT) prevEnvRT.dispose();
    if (prevBgTex && prevBgTex !== currentBgTex && prevBgTex !== cachedOvercastSky && prevBgTex !== cachedFastSky) {
      prevBgTex.dispose();
    }
  };

  const fallback = buildProceduralOvercastSkyTexture();
  applyEquirect(fallback, false);

  if (hdrUrl && pbrQualityTier !== 'low' && pbrQualityTier !== 'ultra_low') {
    hdrTimer = setTimeout(() => {
      if (envDisposed) return;
      import('three/addons/loaders/HDRLoader.js')
        .then(({ HDRLoader }) => {
          if (envDisposed) return;
          new HDRLoader().load(
            hdrUrl,
            (hdrTex) => {
              if (envDisposed) {
                hdrTex.dispose();
                return;
              }
              hdrTex.mapping = THREE.EquirectangularReflectionMapping;
              applyEquirect(hdrTex, true);
              markIblSettled();
            },
            undefined,
            () => {
              markIblSettled();
            }
          );
        })
        .catch(() => {
          markIblSettled();
        });
    }, 350);
  } else {
    markIblSettled();
  }

  return {
    isIblSettled: () => iblSettled,
    setIblEnabled(enabled) {
      iblEnabled = !!enabled;
      scene.environment = iblEnabled && currentEnvRT ? currentEnvRT.texture : null;
    },
    dispose() {
      envDisposed = true;
      if (hdrTimer) clearTimeout(hdrTimer);
      scene.remove(skyDome);
      skyDome.geometry.dispose();
      skyMat.dispose();
      if (currentEnvRT) {
        currentEnvRT.dispose();
        currentEnvRT = null;
      }
      if (currentBgTex && currentBgTex !== cachedOvercastSky && currentBgTex !== cachedFastSky) {
        currentBgTex.dispose();
      }
      currentBgTex = null;
    },
  };
}
