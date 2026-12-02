import * as THREE from 'three';

// Game Feel & VFX controller (game-feel + shader-programming skills):
// - Trauma-based camera shake (trauma^2 * strength, summed sines, visual offset only)
// - Separate recoil offset that decays cleanly without fighting player mouse input
// - Hitscan beam tracers, spark particles, ricochets, cooling-ember ShaderMaterial decals,
//   physical ejected shell casings, plasma shockwaves, and floating damage numbers.

export class TraumaShake {
  constructor() {
    this.trauma = 0;
    this.decay = 1.85;
    this.strength = 1.0; // Accessibility setting: 0..1
    this.maxAngle = 0.026;
    this.maxPos = 0.065;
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
      rz: this.maxAngle * 1.2 * shake * Math.sin(this._t * 1.1),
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

// Custom GLSL ShaderMaterial for cooling-ember bullet holes (shader-programming rules)
const DECAL_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DECAL_FRAG = `
  uniform float uAge;
  uniform float uLife;
  uniform vec3 uEmberColor;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = length(p);
    if (d > 1.0) discard;

    // Jagged scorch silhouette
    float angle = atan(p.y, p.x);
    float jagged = 0.08 * sin(angle * 7.0) + 0.05 * cos(angle * 13.0);
    float radial = d + jagged;
    if (radial > 0.96) discard;

    float heat = clamp(1.0 - uAge / 1.4, 0.0, 1.0);
    float fade = clamp(1.0 - max(0.0, uAge - (uLife - 2.0)) / 2.0, 0.0, 1.0);

    float core = 1.0 - smoothstep(0.18, 0.42, radial);
    float rim = (1.0 - smoothstep(0.32, 0.65, radial)) * (1.0 - core);
    float scorch = 1.0 - smoothstep(0.55, 0.95, radial);

    vec3 charColor = vec3(0.04, 0.04, 0.05);
    vec3 col = mix(charColor, uEmberColor * 1.9, (core * 0.9 + rim * 0.7) * heat);
    float alpha = scorch * 0.92 * fade;
    gl_FragColor = vec4(col, alpha);
  }
`;

export class ArenaVFX {
  constructor(scene) {
    this.scene = scene;
    this.tracers = [];
    this.particles = [];
    this.shockwaves = [];
    this.damageNumbers = [];
    this.decals = [];
    this.casings = [];
    this.reduceFlashing = false;

    this._sparkGeom = new THREE.BoxGeometry(0.075, 0.075, 0.075);
    this._ringGeom = new THREE.SphereGeometry(1, 16, 12);
    this._decalGeom = new THREE.PlaneGeometry(0.34, 0.34);
    this._casingGeom = new THREE.CylinderGeometry(0.012, 0.012, 0.048, 6);
    this._casingMat = new THREE.MeshStandardMaterial({
      color: 0xd4a017,
      roughness: 0.25,
      metalness: 0.9,
    });
  }

  spawnTracer(startArr, endArr, colorHex, thick = false) {
    const start = new THREE.Vector3(...startArr);
    const end = new THREE.Vector3(...endArr);
    const dist = start.distanceTo(end);
    if (dist < 0.05) return;

    const radius = thick ? 0.042 : 0.015;
    const geom = new THREE.CylinderGeometry(radius, radius, dist, 6);
    geom.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: this.reduceFlashing ? 0.5 : 0.92,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.lookAt(end);
    this.scene.add(mesh);

    const ttl = thick ? 0.24 : 0.08;
    this.tracers.push({ mesh, ttl, maxTtl: ttl });
  }

  spawnImpactDecal(posArr, normalArr, colorHex = 0xff6a1a) {
    if (!normalArr) return;
    const mat = new THREE.ShaderMaterial({
      vertexShader: DECAL_VERT,
      fragmentShader: DECAL_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      uniforms: {
        uAge: { value: 0.0 },
        uLife: { value: 12.0 },
        uEmberColor: { value: new THREE.Color(colorHex) },
      },
    });
    const mesh = new THREE.Mesh(this._decalGeom, mat);
    const n = new THREE.Vector3(normalArr[0], normalArr[1], normalArr[2]).normalize();
    mesh.position.set(
      posArr[0] + n.x * 0.015,
      posArr[1] + n.y * 0.015,
      posArr[2] + n.z * 0.015
    );
    mesh.lookAt(mesh.position.x + n.x, mesh.position.y + n.y, mesh.position.z + n.z);
    mesh.rotateZ(Math.random() * Math.PI * 2);
    this.scene.add(mesh);
    this.decals.push({ mesh, age: 0, life: 12.0 });

    // Cap active decals for performance
    while (this.decals.length > 48) {
      const old = this.decals.shift();
      this.scene.remove(old.mesh);
      old.mesh.material.dispose();
    }
  }

  spawnShellCasing(origin, rightVec, upVec, onBounce = null) {
    const mesh = new THREE.Mesh(this._casingGeom, this._casingMat);
    mesh.position.copy(origin);
    this.scene.add(mesh);

    const sideSpd = 2.2 + Math.random() * 1.4;
    const upSpd = 2.0 + Math.random() * 1.2;
    this.casings.push({
      mesh,
      vx: rightVec.x * sideSpd + (Math.random() - 0.5) * 0.6,
      vy: upVec.y * upSpd,
      vz: rightVec.z * sideSpd + (Math.random() - 0.5) * 0.6,
      rx: (Math.random() - 0.5) * 28,
      ry: (Math.random() - 0.5) * 28,
      bounced: false,
      onBounce,
      ttl: 2.2,
    });
  }

  spawnImpactSparks(posArr, colorHex, count = 10, normalArr = null) {
    const n = this.reduceFlashing ? Math.ceil(count * 0.5) : count;
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this._sparkGeom, mat);
      m.position.set(posArr[0], posArr[1], posArr[2]);
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 6.5;
      const nx = normalArr ? normalArr[0] * 3.5 : 0;
      const ny = normalArr ? normalArr[1] * 3.5 : 0;
      const nz = normalArr ? normalArr[2] * 3.5 : 0;
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(angle) * spd + nx,
        vy: 1.5 + Math.random() * 4.5 + ny,
        vz: Math.sin(angle) * spd + nz,
        ttl: 0.25 + Math.random() * 0.22,
        maxTtl: 0.45,
      });
    }
  }

  spawnExplosion(posArr, radius = 4.5) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffaa00,
      transparent: true,
      opacity: this.reduceFlashing ? 0.35 : 0.72,
    });
    const sphere = new THREE.Mesh(this._ringGeom, mat);
    sphere.position.set(posArr[0], posArr[1], posArr[2]);
    sphere.scale.setScalar(0.3);
    this.scene.add(sphere);
    this.shockwaves.push({
      mesh: sphere,
      targetRadius: radius * 0.85,
      ttl: 0.32,
      maxTtl: 0.32,
    });
    this.spawnImpactSparks(posArr, 0xffaa00, 22);
  }

  spawnDamageNumber(posArr, amount, isHeadshot) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    const ctx = c.getContext('2d');
    ctx.font = isHeadshot ? '900 44px system-ui, sans-serif' : '800 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    const text = isHeadshot ? `${amount}!` : `${amount}`;
    ctx.strokeText(text, 64, 32);
    ctx.fillStyle = isHeadshot ? '#ff2a85' : '#f8fafc';
    ctx.fillText(text, 64, 32);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.position.set(
      posArr[0] + (Math.random() - 0.5) * 0.35,
      posArr[1] + 0.3,
      posArr[2] + (Math.random() - 0.5) * 0.35
    );
    sp.scale.set(isHeadshot ? 1.25 : 0.9, isHeadshot ? 0.62 : 0.45, 1);
    this.scene.add(sp);
    this.damageNumbers.push({ sprite: sp, tex, ttl: 0.72, maxTtl: 0.72 });
  }

  update(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.ttl -= dt;
      if (tr.ttl <= 0) {
        this.scene.remove(tr.mesh);
        tr.mesh.geometry.dispose();
        tr.mesh.material.dispose();
        this.tracers.splice(i, 1);
      } else {
        tr.mesh.material.opacity = (tr.ttl / tr.maxTtl) * 0.9;
      }
    }

    for (let i = this.decals.length - 1; i >= 0; i--) {
      const dc = this.decals[i];
      dc.age += dt;
      dc.mesh.material.uniforms.uAge.value = dc.age;
      if (dc.age >= dc.life) {
        this.scene.remove(dc.mesh);
        dc.mesh.material.dispose();
        this.decals.splice(i, 1);
      }
    }

    for (let i = this.casings.length - 1; i >= 0; i--) {
      const cs = this.casings[i];
      cs.ttl -= dt;
      if (cs.ttl <= 0) {
        this.scene.remove(cs.mesh);
        this.casings.splice(i, 1);
        continue;
      }
      cs.vy -= 18 * dt;
      cs.mesh.position.x += cs.vx * dt;
      cs.mesh.position.y += cs.vy * dt;
      cs.mesh.position.z += cs.vz * dt;
      cs.mesh.rotation.x += cs.rx * dt;
      cs.mesh.rotation.y += cs.ry * dt;
      if (cs.mesh.position.y <= 0.03 && cs.vy < 0) {
        cs.mesh.position.y = 0.03;
        cs.vy = -cs.vy * 0.42;
        cs.vx *= 0.65;
        cs.vz *= 0.65;
        if (!cs.bounced) {
          cs.bounced = true;
          cs.onBounce?.(cs.mesh.position);
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      } else {
        p.vy -= 16 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y = Math.max(0.05, p.mesh.position.y + p.vy * dt);
        p.mesh.position.z += p.vz * dt;
        p.mesh.scale.setScalar(Math.max(0.01, p.ttl / p.maxTtl));
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.ttl -= dt;
      if (sw.ttl <= 0) {
        this.scene.remove(sw.mesh);
        sw.mesh.material.dispose();
        this.shockwaves.splice(i, 1);
      } else {
        const progress = 1 - sw.ttl / sw.maxTtl;
        const eased = 1 - Math.pow(1 - progress, 3);
        sw.mesh.scale.setScalar(0.3 + eased * sw.targetRadius);
        sw.mesh.material.opacity = (1 - progress) * (this.reduceFlashing ? 0.35 : 0.65);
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
        dn.sprite.position.y += 1.45 * dt;
        dn.sprite.material.opacity = Math.min(1, (dn.ttl / dn.maxTtl) * 1.6);
      }
    }
  }
}
