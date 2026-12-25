import * as THREE from 'three';

export class TraumaShake {
  constructor() {
    this.trauma = 0;
    this.decay = 1.9;
    this.strength = 1.0;
    this.maxAngle = 0.024;
    this.maxPos = 0.058;
    this._t = 0;
  }

  add(amount) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  step(realDt) {
    if (this.trauma <= 0) {
      return { rx: 0, ry: 0, rz: 0, px: 0, py: 0 };
    }
    this.trauma = Math.max(0, this.trauma - this.decay * realDt);
    const shake = this.trauma * this.trauma * this.strength;
    this._t += realDt * 34;
    if (this.trauma === 0) {
      return { rx: 0, ry: 0, rz: 0, px: 0, py: 0 };
    }
    return {
      rx: this.maxAngle * shake * Math.sin(this._t * 1.7),
      ry: this.maxAngle * shake * Math.sin(this._t * 2.3),
      rz: this.maxAngle * 1.15 * shake * Math.sin(this._t * 1.1),
      px: this.maxPos * shake * Math.sin(this._t * 2.1),
      py: this.maxPos * shake * Math.sin(this._t * 1.5),
    };
  }
}

export class RecoilOffset {
  constructor() {
    this.pitch = 0;
    this.yaw = 0;
  }

  kick(pitchAmount, yawAmount) {
    this.pitch = Math.min(0.28, this.pitch + pitchAmount);
    this.yaw = Math.max(-0.18, Math.min(0.18, this.yaw + yawAmount));
  }

  update(dt, decayRate = 8.0) {
    const k = 1 - Math.exp(-decayRate * dt);
    this.pitch += (0 - this.pitch) * k;
    this.yaw += (0 - this.yaw) * k;
    if (Math.abs(this.pitch) < 1e-4) this.pitch = 0;
    if (Math.abs(this.yaw) < 1e-4) this.yaw = 0;
  }
}

const DECAL_VERT = `
  precision highp float;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DECAL_FRAG = `
  precision highp float;
  uniform float uAge;
  uniform float uLife;
  uniform vec3 uEmberColor;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = length(p);
    if (d > 1.0) discard;

    float angle = atan(p.y, p.x);
    float chip = 0.09 * sin(angle * 6.0) + 0.06 * cos(angle * 11.0);
    float crack = smoothstep(0.95, 1.0, abs(sin(angle * 4.5 + d * 2.2))) * (1.0 - smoothstep(0.25, 0.95, d));
    float radial = d + chip;
    if (radial > 0.94 && crack < 0.25) discard;

    float heat = clamp(1.0 - uAge / 0.65, 0.0, 1.0);
    float fade = clamp(1.0 - max(0.0, uAge - (uLife - 2.5)) / 2.5, 0.0, 1.0);

    float pit = 1.0 - smoothstep(0.16, 0.36, radial);
    float dustRing = (1.0 - smoothstep(0.32, 0.88, radial)) * (1.0 - pit);

    vec3 holeCol = vec3(0.025, 0.025, 0.028);
    vec3 chipCol = vec3(0.24, 0.23, 0.21);
    vec3 col = mix(chipCol, holeCol, pit);
    col = mix(col, uEmberColor * 1.4, pit * heat * 0.55);
    float alpha = max((pit * 0.95 + dustRing * 0.62), crack * 0.45) * fade;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function makeSmokePuffTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(215, 210, 200, 0.72)');
  g.addColorStop(0.45, 'rgba(155, 150, 142, 0.38)');
  g.addColorStop(1.0, 'rgba(90, 88, 84, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ArenaVFX {
  constructor(scene) {
    this.scene = scene;
    this.tracers = [];
    this.particles = [];
    this.smokePuffs = [];
    this.shockwaves = [];
    this.damageNumbers = [];
    this.decals = [];
    this.casings = [];
    this.debris = [];
    this.lights = [];
    this.reduceFlashing = false;
    this.qualityScale = 1.0;

    this._sparkGeom = new THREE.BoxGeometry(0.032, 0.032, 0.095);
    this._sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
    this._sparkPool = [];
    this._debrisGeom = new THREE.BoxGeometry(0.14, 0.06, 0.24);
    this._debrisPool = [];
    const tracerGeom = new THREE.CylinderGeometry(1, 1, 1, 6);
    tracerGeom.rotateX(Math.PI / 2);
    this._tracerGeom = tracerGeom;
    this._tracerPool = [];
    this._decalPool = [];
    this._smokePool = [];
    this._shockwavePool = [];
    this._casingPool = [];
    this._lightPool = [];
    this._lightCursor = 0;
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._ringGeom = new THREE.SphereGeometry(1, 16, 12);
    this._decalGeom = new THREE.PlaneGeometry(0.24, 0.24);
    this._casingGeom = new THREE.CylinderGeometry(0.008, 0.008, 0.038, 6);
    this._casingMat = new THREE.MeshStandardMaterial({
      color: 0xc9a145,
      roughness: 0.26,
      metalness: 0.92,
    });
    this._smokeTex = makeSmokePuffTexture();
  }

  setQualityScale(scale) {
    this.qualityScale = Math.max(0.15, Math.min(1.0, Number(scale) || 1.0));
  }

  clearTransient() {
    while (this.decals.length > 0) {
      const dc = this.decals.pop();
      dc.mesh.visible = false;
      this._decalPool.push(dc.mesh);
    }
    while (this.smokePuffs.length > 0) {
      const sm = this.smokePuffs.pop();
      sm.sprite.visible = false;
      this._smokePool.push(sm.sprite);
    }
    while (this.damageNumbers.length > 0) {
      const dn = this.damageNumbers.pop();
      this.scene.remove(dn.sprite);
      dn.sprite.material.dispose();
      dn.tex.dispose();
    }
    while (this.debris.length > 0) {
      const db = this.debris.pop();
      this.scene.remove(db.mesh);
    }
    while (this.tracers.length > 0) {
      const tr = this.tracers.pop();
      tr.mesh.visible = false;
      this._tracerPool.push(tr.mesh);
    }
    while (this.particles.length > 0) {
      const p = this.particles.pop();
      p.mesh.visible = false;
      this._sparkPool.push(p.mesh);
    }
    while (this.shockwaves.length > 0) {
      const sw = this.shockwaves.pop();
      sw.mesh.visible = false;
      this._shockwavePool.push(sw.mesh);
    }
    for (const l of this.lights) {
      l.light.intensity = 0;
    }
    this.lights.length = 0;
  }

  getParticleStats() {
    return {
      activeParticles:
        this.tracers.length +
        this.particles.length +
        this.smokePuffs.length +
        this.decals.length +
        this.debris.length +
        this.damageNumbers.length +
        this.shockwaves.length,
      tracers: this.tracers.length,
      sparks: this.particles.length,
      smokePuffs: this.smokePuffs.length,
      decals: this.decals.length,
      debris: this.debris.length,
      damageNumbers: this.damageNumbers.length,
      shockwaves: this.shockwaves.length,
    };
  }

  dispose() {
    this.clearTransient();
    for (const m of this._tracerPool) {
      this.scene.remove(m);
      m.material?.dispose?.();
    }
    this._tracerPool.length = 0;
    for (const m of this._sparkPool) {
      this.scene.remove(m);
      m.material?.dispose?.();
    }
    this._sparkPool.length = 0;
    for (const m of this._shockwavePool) {
      this.scene.remove(m);
      m.material?.dispose?.();
    }
    this._shockwavePool.length = 0;
    this._tracerGeom?.dispose?.();
    this._sparkGeom?.dispose?.();
    this._shockwaveGeom?.dispose?.();
    this._decalGeom?.dispose?.();
    this._casingGeom?.dispose?.();
    this._casingMat?.dispose?.();
    this._smokeTex?.dispose?.();
  }

  _trimSmokePuffs() {
    const maxPuffs = Math.max(18, Math.round(64 * this.qualityScale));
    while (this.smokePuffs.length > maxPuffs) {
      const old = this.smokePuffs.shift();
      old.sprite.visible = false;
      this._smokePool.push(old.sprite);
    }
  }

  spawnSmokePuff(posArr, count = 3, baseScale = 0.45, tintHex = 0x9c968c) {
    const scaled = Math.max(1, Math.round(count * this.qualityScale));
    for (let i = 0; i < scaled; i++) {
      let sp = this._smokePool.pop();
      if (!sp) {
        const mat = new THREE.SpriteMaterial({
          map: this._smokeTex,
          color: tintHex,
          transparent: true,
          opacity: 0.46,
          depthWrite: false,
        });
        sp = new THREE.Sprite(mat);
        this.scene.add(sp);
      } else {
        sp.material.color.setHex(tintHex);
        sp.material.opacity = 0.46;
        sp.visible = true;
      }
      sp.material.rotation = Math.random() * Math.PI * 2;
      sp.position.set(
        posArr[0] + (Math.random() - 0.5) * 0.22,
        posArr[1] + (Math.random() - 0.5) * 0.18,
        posArr[2] + (Math.random() - 0.5) * 0.22
      );
      const startScale = baseScale * (0.7 + Math.random() * 0.5);
      sp.scale.set(startScale, startScale, 1);
      const life = 0.55 + Math.random() * 0.45;
      this.smokePuffs.push({
        sprite: sp,
        vx: (Math.random() - 0.5) * 0.8,
        vy: 0.55 + Math.random() * 0.75,
        vz: (Math.random() - 0.5) * 0.8,
        grow: baseScale * 1.45,
        baseOpacity: 0.46,
        isCloud: false,
        ttl: life,
        maxTtl: life,
      });
    }
    this._trimSmokePuffs();
  }

  spawnTracer(startArr, endArr, colorHex, thick = false) {
    const start = this._tmpA.set(startArr[0], startArr[1], startArr[2]);
    const end = this._tmpB.set(endArr[0], endArr[1], endArr[2]);
    const dist = start.distanceTo(end);
    if (dist < 0.05) return;

    const radius = thick ? 0.011 : 0.0044;
    let mesh = this._tracerPool.pop();
    if (!mesh) {
      mesh = new THREE.Mesh(
        this._tracerGeom,
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
      );
      this.scene.add(mesh);
    }
    mesh.material.color.setHex(thick ? (colorHex || 0xffdfa8) : 0xffe0ad);
    mesh.material.opacity = this.reduceFlashing ? 0.28 : thick ? 0.68 : 0.52;
    mesh.scale.set(radius, radius, dist);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.lookAt(end);
    mesh.visible = true;

    const ttl = thick ? 0.11 : 0.048;
    this.tracers.push({ mesh, ttl, maxTtl: ttl });
  }

  spawnSurfaceImpact(posArr, normalArr, surface = 'concrete', hitPlayer = false, weaponId = 'pulse') {
    if (hitPlayer) {
      const hitColor = weaponId === 'rail' ? 0x9ee8ff : weaponId === 'plasma' ? 0xff9a3c : 0x7a1218;
      this.spawnImpactSparks(posArr, hitColor, 9, normalArr);
      this.spawnSmokePuff(posArr, 2, 0.36, 0x5c0e14);
      return;
    }
    if (weaponId === 'rail') {
      this.spawnImpactSparks(posArr, 0x9ee8ff, 11, normalArr);
      this.spawnImpactDecal(posArr, normalArr, 0x7cd8ff);
      return;
    }
    if (weaponId === 'plasma') {
      this.spawnImpactSparks(posArr, 0xff9a3c, 10, normalArr);
      this.spawnSmokePuff(posArr, 2, 0.48, 0x6a5a4e);
      this.spawnImpactDecal(posArr, normalArr, 0xff8c2e);
      return;
    }
    if (surface === 'metal') {
      this.spawnImpactSparks(posArr, 0xffd27a, 12, normalArr);
      this.spawnImpactDecal(posArr, normalArr, 0xffa638);
    } else if (surface === 'wood') {
      this.spawnImpactSparks(posArr, 0xa87846, 7, normalArr);
      this.spawnSmokePuff(posArr, 2, 0.38, 0x8f7250);
      this.spawnImpactDecal(posArr, normalArr, 0x6b4724);
    } else if (surface === 'dirt' || surface === 'grass') {
      this.spawnImpactSparks(posArr, 0x7c694e, 6, normalArr);
      this.spawnSmokePuff(posArr, 3, 0.54, 0x705f4a);
    } else {
      this.spawnImpactSparks(posArr, 0xd4cec4, 6, normalArr);
      this.spawnSmokePuff(posArr, 2, 0.44, 0xb8b2a8);
      this.spawnImpactDecal(posArr, normalArr, 0xd89a56);
    }
  }

  spawnImpactDecal(posArr, normalArr, colorHex = 0xff9a44) {
    if (!normalArr || this.qualityScale <= 0.5) return;
    let mesh = this._decalPool.pop();
    if (!mesh) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: DECAL_VERT,
        fragmentShader: DECAL_FRAG,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        uniforms: {
          uAge: { value: 0.0 },
          uLife: { value: 18.0 },
          uEmberColor: { value: new THREE.Color(colorHex) },
        },
      });
      mesh = new THREE.Mesh(this._decalGeom, mat);
      this.scene.add(mesh);
    } else {
      mesh.material.uniforms.uAge.value = 0.0;
      mesh.material.uniforms.uLife.value = 18.0;
      mesh.material.uniforms.uEmberColor.value.setHex(colorHex);
      mesh.visible = true;
    }
    const n = this._tmpA.set(normalArr[0], normalArr[1], normalArr[2]).normalize();
    mesh.position.set(
      posArr[0] + n.x * 0.014,
      posArr[1] + n.y * 0.014,
      posArr[2] + n.z * 0.014
    );
    mesh.lookAt(mesh.position.x + n.x, mesh.position.y + n.y, mesh.position.z + n.z);
    mesh.rotateZ(Math.random() * Math.PI * 2);
    this.decals.push({ mesh, age: 0, life: 18.0 });

    this.spawnSmokePuff(posArr, 2, 0.42, 0xa8a39a);

    const maxDecals = Math.max(12, Math.round(64 * this.qualityScale));
    while (this.decals.length > maxDecals) {
      const old = this.decals.shift();
      old.mesh.visible = false;
      this._decalPool.push(old.mesh);
    }
  }

  spawnDebris(posArr, kind = 'wood', count = 10) {
    const scaled = Math.max(2, Math.round(count * this.qualityScale));
    const colHex = kind === 'glass' ? 0x9ad4f5 : kind === 'concrete' ? 0x6c6860 : 0x7a5c3e;
    for (let i = 0; i < scaled; i++) {
      let mesh = this._debrisPool.pop();
      if (!mesh) {
        if (this.debris.length >= 28) break;
        mesh = new THREE.Mesh(
          this._debrisGeom,
          new THREE.MeshStandardMaterial({
            color: colHex,
            roughness: kind === 'glass' ? 0.15 : 0.85,
            metalness: kind === 'glass' ? 0.2 : 0.06,
            transparent: kind === 'glass',
            opacity: kind === 'glass' ? 0.65 : 1.0,
          })
        );
        this.scene.add(mesh);
      } else {
        mesh.material.color.setHex(colHex);
        mesh.material.roughness = kind === 'glass' ? 0.15 : 0.85;
        mesh.material.transparent = kind === 'glass';
        mesh.material.opacity = kind === 'glass' ? 0.65 : 1.0;
      }
      mesh.position.set(
        posArr[0] + (Math.random() - 0.5) * 0.45,
        posArr[1] + (Math.random() - 0.3) * 0.4,
        posArr[2] + (Math.random() - 0.5) * 0.45
      );
      const s = 0.55 + Math.random() * 0.9;
      mesh.scale.set(s, kind === 'glass' ? s * 0.35 : s, s);
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      mesh.visible = true;
      const spd = 2.8 + Math.random() * 5.2;
      const ang = Math.random() * Math.PI * 2;
      const ttl = 1.6 + Math.random() * 1.1;
      this.debris.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 4.5,
        vz: Math.sin(ang) * spd,
        rx: (Math.random() - 0.5) * 14,
        ry: (Math.random() - 0.5) * 14,
        rz: (Math.random() - 0.5) * 14,
        ttl,
        maxTtl: ttl,
      });
    }
  }

  spawnShellCasing(origin, rightVec, upVec, onBounce = null) {
    if (this.qualityScale <= 0.5) return;
    let mesh = this._casingPool.pop();
    if (!mesh) {
      if (this.casings.length >= 18) return;
      mesh = new THREE.Mesh(this._casingGeom, this._casingMat);
      this.scene.add(mesh);
    }
    mesh.visible = true;
    mesh.position.copy(origin);
    mesh.rotation.set(0, 0, 0);

    const sideSpd = 2.0 + Math.random() * 1.2;
    const upSpd = 1.8 + Math.random() * 1.1;
    this.casings.push({
      mesh,
      vx: rightVec.x * sideSpd + (Math.random() - 0.5) * 0.5,
      vy: upVec.y * upSpd,
      vz: rightVec.z * sideSpd + (Math.random() - 0.5) * 0.5,
      rx: (Math.random() - 0.5) * 28,
      ry: (Math.random() - 0.5) * 28,
      bounced: false,
      onBounce,
      ttl: 2.5,
    });
  }

  spawnImpactSparks(posArr, colorHex, count = 8, normalArr = null) {
    const baseCount = Math.max(1, Math.round(count * this.qualityScale));
    const n = this.reduceFlashing ? Math.ceil(baseCount * 0.5) : baseCount;
    const maxParticles = Math.max(24, Math.round(96 * this.qualityScale));
    for (let i = 0; i < n; i++) {
      let m = this._sparkPool.pop();
      if (!m) {
        if (this.particles.length >= maxParticles) break;
        m = new THREE.Mesh(this._sparkGeom, this._sparkMat);
        this.scene.add(m);
      }
      m.visible = true;
      m.scale.setScalar(1);
      m.position.set(posArr[0], posArr[1], posArr[2]);
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.8 + Math.random() * 6.8;
      const nx = normalArr ? normalArr[0] * 3.8 : 0;
      const ny = normalArr ? normalArr[1] * 3.8 : 0;
      const nz = normalArr ? normalArr[2] * 3.8 : 0;
      this.particles.push({
        mesh: m,
        vx: Math.cos(angle) * spd + nx,
        vy: 1.6 + Math.random() * 4.2 + ny,
        vz: Math.sin(angle) * spd + nz,
        ttl: 0.18 + Math.random() * 0.18,
        maxTtl: 0.36,
      });
    }
  }

  spawnExplosion(posArr, radius = 4.5) {
    let sphere = this._shockwavePool.pop();
    if (!sphere) {
      sphere = new THREE.Mesh(
        this._ringGeom,
        new THREE.MeshBasicMaterial({
          color: 0xffb35c,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
        })
      );
      this.scene.add(sphere);
    }
    sphere.material.opacity = this.reduceFlashing ? 0.22 : 0.48;
    sphere.position.set(posArr[0], posArr[1], posArr[2]);
    sphere.scale.setScalar(0.35);
    sphere.visible = true;
    this.shockwaves.push({
      mesh: sphere,
      targetRadius: radius * 0.72,
      ttl: 0.24,
      maxTtl: 0.24,
    });

    if (this.qualityScale > 0.5) {
      const flashLight = this._acquireLight();
      flashLight.position.set(posArr[0], posArr[1] + 0.5, posArr[2]);
      const peak = this.reduceFlashing ? 12 : 34;
      flashLight.intensity = peak;
      this.lights.push({ light: flashLight, ttl: 0.22, maxTtl: 0.22, peak });
    }

    this.spawnSmokePuff(posArr, 8, 1.5, 0x383633);
    this.spawnImpactSparks(posArr, 0xffc168, 20);
  }

  _acquireLight() {
    if (this._lightPool.length === 0) {
      for (let i = 0; i < 2; i++) {
        const light = new THREE.PointLight(0xffae52, 0, 18, 2.0);
        light.castShadow = false;
        this.scene.add(light);
        this._lightPool.push(light);
      }
    }
    const light = this._lightPool[this._lightCursor % this._lightPool.length];
    this._lightCursor += 1;
    for (let i = this.lights.length - 1; i >= 0; i--) {
      if (this.lights[i].light === light) this.lights.splice(i, 1);
    }
    return light;
  }

  spawnSmokeCloud(posArr, duration = 10.5, radius = 5.0) {
    const puffs = Math.max(6, Math.round(14 * this.qualityScale));
    for (let i = 0; i < puffs; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this._smokeTex,
        color: 0xc2beb6,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      mat.rotation = Math.random() * Math.PI * 2;
      const sp = new THREE.Sprite(mat);
      const a = (i / puffs) * Math.PI * 2 + Math.random() * 0.4;
      const r = Math.random() * radius * 0.52;
      sp.position.set(
        posArr[0] + Math.cos(a) * r,
        Math.max(0.8, posArr[1] + 0.6 + Math.random() * 2.1),
        posArr[2] + Math.sin(a) * r
      );
      const s = 2.6 + Math.random() * 1.9;
      sp.scale.set(s, s, 1);
      this.scene.add(sp);
      const life = duration * (0.85 + Math.random() * 0.2);
      this.smokePuffs.push({
        sprite: sp,
        vx: (Math.random() - 0.5) * 0.14,
        vy: 0.05 + Math.random() * 0.06,
        vz: (Math.random() - 0.5) * 0.14,
        grow: 0.22,
        baseOpacity: 0.82,
        isCloud: true,
        ttl: life,
        maxTtl: life,
      });
    }
    this._trimSmokePuffs();
  }

  spawnFlashBurst(posArr) {
    const flashLight = this._acquireLight();
    flashLight.position.set(posArr[0], posArr[1] + 0.4, posArr[2]);
    const peak = this.reduceFlashing ? 14 : 46;
    flashLight.intensity = peak;
    this.lights.push({ light: flashLight, ttl: 0.22, maxTtl: 0.22, peak });
    this.spawnImpactSparks(posArr, 0xffffff, 12);
  }

  spawnDamageNumber(posArr, amount, isHeadshot) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    const ctx = c.getContext('2d');
    ctx.font = isHeadshot ? '700 32px system-ui, sans-serif' : '600 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    const text = isHeadshot ? `${amount}` : `${amount}`;
    ctx.strokeText(text, 64, 32);
    ctx.fillStyle = isHeadshot ? '#d94c44' : '#e6e2d8';
    ctx.fillText(text, 64, 32);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.position.set(
      posArr[0] + (Math.random() - 0.5) * 0.28,
      posArr[1] + 0.28,
      posArr[2] + (Math.random() - 0.5) * 0.28
    );
    sp.scale.set(isHeadshot ? 0.95 : 0.72, isHeadshot ? 0.48 : 0.36, 1);
    this.scene.add(sp);
    this.damageNumbers.push({ sprite: sp, tex, ttl: 0.58, maxTtl: 0.58 });
  }

  update(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.ttl -= dt;
      if (tr.ttl <= 0) {
        tr.mesh.visible = false;
        this._tracerPool.push(tr.mesh);
        this.tracers.splice(i, 1);
      } else {
        tr.mesh.material.opacity = (tr.ttl / tr.maxTtl) * (this.reduceFlashing ? 0.35 : 0.72);
      }
    }

    for (let i = this.decals.length - 1; i >= 0; i--) {
      const dc = this.decals[i];
      dc.age += dt;
      dc.mesh.material.uniforms.uAge.value = dc.age;
      if (dc.age >= dc.life) {
        dc.mesh.visible = false;
        this._decalPool.push(dc.mesh);
        this.decals.splice(i, 1);
      }
    }

    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sm = this.smokePuffs[i];
      sm.ttl -= dt;
      if (sm.ttl <= 0) {
        sm.sprite.visible = false;
        this._smokePool.push(sm.sprite);
        this.smokePuffs.splice(i, 1);
      } else {
        const lifeRatio = sm.ttl / sm.maxTtl;
        sm.sprite.position.x += sm.vx * dt;
        sm.sprite.position.y += sm.vy * dt;
        sm.sprite.position.z += sm.vz * dt;
        const s = sm.sprite.scale.x + sm.grow * dt;
        sm.sprite.scale.set(s, s, 1);
        const fadeFactor = sm.isCloud ? Math.min(1, lifeRatio * 4) : lifeRatio;
        sm.sprite.material.opacity = fadeFactor * (sm.baseOpacity || 0.44);
      }
    }

    for (let i = this.lights.length - 1; i >= 0; i--) {
      const lt = this.lights[i];
      lt.ttl -= dt;
      if (lt.ttl <= 0) {
        lt.light.intensity = 0;
        this.lights.splice(i, 1);
      } else {
        lt.light.intensity = lt.peak * (lt.ttl / lt.maxTtl);
      }
    }

    for (let i = this.casings.length - 1; i >= 0; i--) {
      const cs = this.casings[i];
      cs.ttl -= dt;
      if (cs.ttl <= 0) {
        cs.mesh.visible = false;
        this._casingPool.push(cs.mesh);
        this.casings.splice(i, 1);
        continue;
      }
      cs.vy -= 18 * dt;
      cs.mesh.position.x += cs.vx * dt;
      cs.mesh.position.y += cs.vy * dt;
      cs.mesh.position.z += cs.vz * dt;
      cs.mesh.rotation.x += cs.rx * dt;
      cs.mesh.rotation.y += cs.ry * dt;
      if (cs.mesh.position.y <= 0.025 && cs.vy < 0) {
        cs.mesh.position.y = 0.025;
        cs.vy = -cs.vy * 0.4;
        cs.vx *= 0.65;
        cs.vz *= 0.65;
        if (!cs.bounced) {
          cs.bounced = true;
          cs.onBounce?.(cs.mesh.position);
        }
      }
    }

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const db = this.debris[i];
      db.ttl -= dt;
      if (db.ttl <= 0) {
        db.mesh.visible = false;
        this._debrisPool.push(db.mesh);
        this.debris.splice(i, 1);
      } else {
        db.vy -= 18.5 * dt;
        db.mesh.position.x += db.vx * dt;
        db.mesh.position.y += db.vy * dt;
        db.mesh.position.z += db.vz * dt;
        db.mesh.rotation.x += db.rx * dt;
        db.mesh.rotation.y += db.ry * dt;
        db.mesh.rotation.z += db.rz * dt;
        if (db.mesh.position.y <= 0.05 && db.vy < 0) {
          db.mesh.position.y = 0.05;
          db.vy = -db.vy * 0.42;
          db.vx *= 0.68;
          db.vz *= 0.68;
          db.rx *= 0.6;
          db.ry *= 0.6;
          db.rz *= 0.6;
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        p.mesh.visible = false;
        this._sparkPool.push(p.mesh);
        this.particles.splice(i, 1);
      } else {
        p.vy -= 18 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y = Math.max(0.04, p.mesh.position.y + p.vy * dt);
        p.mesh.position.z += p.vz * dt;
        p.mesh.scale.setScalar(Math.max(0.01, p.ttl / p.maxTtl));
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.ttl -= dt;
      if (sw.ttl <= 0) {
        sw.mesh.visible = false;
        this._shockwavePool.push(sw.mesh);
        this.shockwaves.splice(i, 1);
      } else {
        const progress = 1 - sw.ttl / sw.maxTtl;
        const eased = 1 - Math.pow(1 - progress, 3);
        sw.mesh.scale.setScalar(0.35 + eased * sw.targetRadius);
        sw.mesh.material.opacity = (1 - progress) * (this.reduceFlashing ? 0.2 : 0.42);
      }
    }

    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const dn = this.damageNumbers[i];
      dn.ttl -= dt;
      if (dn.ttl <= 0) {
        this.scene.remove(dn.sprite);
        dn.sprite.material.dispose();
        dn.tex.dispose();
        this.damageNumbers.splice(i, 1);
      } else {
        dn.sprite.position.y += 1.15 * dt;
        dn.sprite.material.opacity = Math.min(1, (dn.ttl / dn.maxTtl) * 1.5);
      }
    }
  }
}
