// Data-driven weapon definitions and FPS shooter math (fps-shooter skill).
// Shared between client, authoritative server, and headless verification tests.

export const WEAPONS = {
  pulse: {
    id: 'pulse',
    slot: 1,
    name: 'PULSE RIFLE',
    type: 'hitscan',
    damage: 22,
    headMult: 2.0,       // 44 headshot -> 3-shot head / 5-shot body vs 100 HP (~0.42s body, ~0.21s head)
    limbMult: 0.85,
    falloffStart: 25,    // full damage up to 25m
    falloffEnd: 55,      // reaches floor at 55m
    falloffFloor: 0.65,
    fireRate: 9.5,       // rounds/sec
    magSize: 28,
    reloadTime: 1.45,
    spreadBase: 0.002,   // near-zero first-shot spread (radians)
    spreadPerShot: 0.0045,
    spreadMax: 0.035,
    spreadMoveBonus: 0.012,
    recoilPitch: 0.014,  // radians per shot
    recoilYawPattern: [0.0, 0.003, -0.002, 0.005, 0.007, -0.004, -0.008, -0.005, 0.006, 0.008],
    recoilDecayRate: 9.0,
    adsFovFactor: 0.78,
    range: 140,
    color: 0x00f0ff,
    tracerSpeed: 220,
    trauma: 0.14,
    penetrationMult: 0.5,
    ejectsCasing: true,
  },
  rail: {
    id: 'rail',
    slot: 2,
    name: 'RAIL LANCE',
    type: 'hitscan',
    damage: 65,
    headMult: 2.2,       // 143 headshot -> 1-shot head kill, 2-shot body (~0.91s)
    limbMult: 0.8,
    falloffStart: 45,
    falloffEnd: 90,
    falloffFloor: 0.85,
    fireRate: 1.1,       // rounds/sec
    magSize: 6,
    reloadTime: 1.85,
    spreadBase: 0.0004,
    spreadPerShot: 0.01,
    spreadMax: 0.02,
    spreadMoveBonus: 0.018,
    recoilPitch: 0.055,
    recoilYawPattern: [0.0, 0.004, -0.004],
    recoilDecayRate: 6.5,
    adsFovFactor: 0.52,
    range: 180,
    color: 0xff2a85,
    tracerSpeed: 320,
    trauma: 0.38,
    penetrationMult: 0.72,
    ejectsCasing: true,
  },
  plasma: {
    id: 'plasma',
    slot: 3,
    name: 'PLASMA LAUNCHER',
    type: 'projectile',
    damage: 58,          // direct hit
    splashDamage: 46,    // max splash at epicenter
    splashRadius: 4.8,
    knockback: 11.5,
    headMult: 1.0,
    limbMult: 1.0,
    falloffStart: 100,
    falloffEnd: 120,
    falloffFloor: 1.0,
    fireRate: 1.35,      // rounds/sec
    magSize: 6,
    reloadTime: 1.9,
    projectileSpeed: 36, // m/s (dodgeable arena projectile)
    projectileGravity: 4.2,
    spreadBase: 0.001,
    spreadPerShot: 0.003,
    spreadMax: 0.012,
    spreadMoveBonus: 0.004,
    recoilPitch: 0.042,
    recoilYawPattern: [0.0, -0.003, 0.003],
    recoilDecayRate: 7.5,
    adsFovFactor: 0.82,
    range: 120,
    color: 0xffaa00,
    trauma: 0.34,
    penetrationMult: 0,
    ejectsCasing: false,
  },
};

export const WEAPON_ORDER = ['pulse', 'rail', 'plasma'];

export function computeDamageWithFalloff(weapon, distance, zone = 'body') {
  let mult = 1.0;
  if (zone === 'head') mult = weapon.headMult;
  else if (zone === 'limb') mult = weapon.limbMult;

  let falloff = 1.0;
  if (distance > weapon.falloffStart) {
    const t = Math.min(
      1,
      (distance - weapon.falloffStart) / Math.max(0.001, weapon.falloffEnd - weapon.falloffStart)
    );
    falloff = 1.0 - t * (1.0 - weapon.falloffFloor);
  }
  return Math.round(weapon.damage * mult * falloff);
}

// Disc-sampled spread (avoids square spread pattern from independent yaw/pitch)
export function sampleDiscSpread(maxRadius, rng = Math.random) {
  const angle = rng() * Math.PI * 2;
  const r = Math.sqrt(rng()) * maxRadius;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

// ADS sensitivity scaling (fps-shooter formula): tan(adsFov/2) / tan(hipFov/2)
export function computeAdsSensitivityScale(hipFovDeg, adsFovDeg) {
  const hipRad = (hipFovDeg * Math.PI) / 180;
  const adsRad = (adsFovDeg * Math.PI) / 180;
  return Math.tan(adsRad * 0.5) / Math.tan(hipRad * 0.5);
}

// Scheduled fire clock (Pattern 1 from fps-shooter): survives 30/60/144 FPS identically
export class FireClock {
  constructor() {
    this.nextShotTime = -Infinity;
    this.shotIndex = 0;
  }

  reset() {
    this.nextShotTime = -Infinity;
    this.shotIndex = 0;
  }

  step(now, triggerHeld, ammo, fireRate, onFire) {
    const interval = 1.0 / fireRate;
    if (!triggerHeld || ammo <= 0) {
      if (now - this.nextShotTime > 0.35) {
        this.shotIndex = 0;
      }
      return ammo;
    }
    if (this.nextShotTime < now - interval) {
      this.nextShotTime = now;
    }
    while (this.nextShotTime <= now && ammo > 0) {
      onFire(this.shotIndex, this.nextShotTime);
      ammo -= 1;
      this.shotIndex += 1;
      this.nextShotTime += interval;
    }
    return ammo;
  }
}

export function computeTTK(hp, dmgPerShot, fireRate) {
  if (dmgPerShot <= 0) return { shots: Infinity, ttk: Infinity };
  const shots = Math.ceil(hp / dmgPerShot);
  return { shots, ttk: (shots - 1) / fireRate };
}
