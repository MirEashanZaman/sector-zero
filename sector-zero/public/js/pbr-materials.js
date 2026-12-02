import * as THREE from 'three';

// Procedural PBR Texture Set Generator (threejs-materials-lighting):
// - Albedo maps tagged THREE.SRGBColorSpace
// - Data maps (normalMap, roughnessMap, metalnessMap, aoMap) kept linear
// - Sobel height-to-normal conversion for real micro-surface light response

function hash2D(x, y, seed = 1337) {
  let n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function heightToNormalCanvas(heightBuf, size, strength = 2.4) {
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
  // Linear data map (NOT sRGB)
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeGrayscaleTexture(buf, size) {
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
  return tex;
}

export function createConcreteFloorPBR(repeatX = 14, repeatY = 14) {
  const size = 256;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  const albedoC = document.createElement('canvas');
  albedoC.width = size;
  albedoC.height = size;
  const ctx = albedoC.getContext('2d');

  // Base weathered slate-concrete
  ctx.fillStyle = '#1b2333';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const fine = hash2D(x, y, 11);
      const coarse = hash2D(x >> 3, y >> 3, 29);
      const puddle = Math.sin(x * 0.05) * Math.cos(y * 0.05) * 0.5 + 0.5;

      // Expansion joints every 64px
      const seamX = x % 64 < 2 || x % 64 > 62;
      const seamY = y % 64 < 2 || y % 64 > 62;
      const isSeam = seamX || seamY;

      let h = 0.55 + fine * 0.14 + coarse * 0.12;
      if (isSeam) h -= 0.35;
      height[i] = h;

      // Wet/scuffed floor areas have lower roughness so lights reflect subtly
      let r = 0.52 + fine * 0.18 + coarse * 0.15 - puddle * 0.22;
      if (isSeam) r = 0.88;
      rough[i] = Math.max(0.22, Math.min(0.95, r));
      ao[i] = isSeam ? 0.38 : 0.86 + coarse * 0.14;

      const idx = i * 4;
      const grit = (fine - 0.5) * 14 + (coarse - 0.5) * 16 - (isSeam ? 18 : 0);
      px[idx] = Math.max(8, Math.min(255, px[idx] + grit));
      px[idx + 1] = Math.max(10, Math.min(255, px[idx + 1] + grit));
      px[idx + 2] = Math.max(14, Math.min(255, px[idx + 2] + grit));
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle tactical lane trim lines
  ctx.strokeStyle = 'rgba(14, 165, 233, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, size - 4, size - 4);

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const normalMap = heightToNormalCanvas(height, size, 2.8);
  const roughnessMap = makeGrayscaleTexture(rough, size);
  const aoMap = makeGrayscaleTexture(ao, size);

  for (const t of [map, normalMap, roughnessMap, aoMap]) {
    t.repeat.set(repeatX, repeatY);
  }

  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap,
    roughness: 0.9,
    metalness: 0.18,
    aoMap,
    aoMapIntensity: 0.65,
  });
}

export function createPanelPBR({ baseHex = '#232c3d', accentHex = '#00e5ff', metalness = 0.45, roughness = 0.52 }) {
  const size = 256;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Panel bevels & rivets
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  ctx.fillRect(10, 10, 236, 108);
  ctx.fillRect(10, 138, 236, 108);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 240, 112);
  ctx.strokeRect(8, 136, 240, 112);

  // Accent hazard / light strip
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 224, size, 6);

  const img = ctx.getImageData(0, 0, size, size);
  const px = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const brush = hash2D(x >> 2, y, 71);
      const speck = hash2D(x, y, 91);

      const border = x < 8 || x > 247 || y < 8 || y > 247 || (y > 119 && y < 137);
      const rib = (x > 24 && x < 232 && (y === 40 || y === 84 || y === 170 || y === 210));
      height[i] = (border ? 0.25 : 0.65) + (rib ? 0.2 : 0) + brush * 0.08;
      rough[i] = Math.max(0.2, Math.min(0.92, roughness + (brush - 0.5) * 0.16 + (border ? 0.2 : 0)));
      ao[i] = border ? 0.45 : 0.92 + speck * 0.08;

      const idx = i * 4;
      const noise = (brush - 0.5) * 10 + (speck - 0.5) * 6;
      px[idx] = Math.max(0, Math.min(255, px[idx] + noise));
      px[idx + 1] = Math.max(0, Math.min(255, px[idx + 1] + noise));
      px[idx + 2] = Math.max(0, Math.min(255, px[idx + 2] + noise));
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  return new THREE.MeshStandardMaterial({
    map,
    normalMap: heightToNormalCanvas(height, size, 2.2),
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: makeGrayscaleTexture(rough, size),
    roughness: 1.0,
    metalness,
    aoMap: makeGrayscaleTexture(ao, size),
    aoMapIntensity: 0.6,
  });
}

// Binary cutout chain-link fence material (alphaTest: 0.5, transparent: false -> clean depth sorting!)
export function createChainLinkMaterial() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 4;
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
  tex.repeat.set(4, 1.5);

  return new THREE.MeshStandardMaterial({
    map: tex,
    alphaTest: 0.5,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.35,
    metalness: 0.85,
  });
}

// Procedural twilight atmospheric sky + IBL dome for realistic reflections
export function createAtmosphericEnvironment(renderer, scene) {
  const skyC = document.createElement('canvas');
  skyC.width = 512;
  skyC.height = 256;
  const ctx = skyC.getContext('2d');

  // Deep atmospheric dusk sky gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#091024');
  grad.addColorStop(0.42, '#13203d');
  grad.addColorStop(0.52, '#243b5e');
  grad.addColorStop(0.56, '#1a2740');
  grad.addColorStop(1.0, '#070a14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle horizon glow + arena stadium floodlight bounce spots for PBR reflections
  const sunGlow = ctx.createRadialGradient(360, 96, 4, 360, 96, 70);
  sunGlow.addColorStop(0, 'rgba(255, 224, 185, 0.95)');
  sunGlow.addColorStop(0.35, 'rgba(255, 175, 110, 0.35)');
  sunGlow.addColorStop(1, 'rgba(255, 175, 110, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(280, 20, 160, 160);

  // Cool stadium light bounce
  const cyanGlow = ctx.createRadialGradient(120, 105, 4, 120, 105, 65);
  cyanGlow.addColorStop(0, 'rgba(56, 189, 248, 0.65)');
  cyanGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = cyanGlow;
  ctx.fillRect(50, 35, 140, 140);

  const equirect = new THREE.CanvasTexture(skyC);
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(equirect);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.82;
  scene.background = equirect;
  pmrem.dispose();
}
