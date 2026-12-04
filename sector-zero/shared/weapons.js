export const WEAPONS = {
  pulse: {
    id: 'pulse',
    slot: 1,
    name: 'M4A1 CARBINE',
    type: 'hitscan',
    damage: 22,
    headMult: 2.0,
    limbMult: 0.85,
    falloffStart: 25,
    falloffEnd: 55,
    falloffFloor: 0.65,
    fireRate: 9.5,
    magSize: 28,
    reloadTime: 1.45,
    spreadBase: 0.002,
    spreadPerShot: 0.0045,
    spreadMax: 0.035,
    spreadMoveBonus: 0.012,
    recoilPitch: 0.014,
    recoilYawPattern: [0.0, 0.003, -0.002, 0.005, 0.007, -0.004, -0.008, -0.005, 0.006, 0.008],
    recoilDecayRate: 9.0,
    adsFovFactor: 0.78,
    range: 140,
    color: 0xffd599,
    tracerSpeed: 240,
    trauma: 0.14,
    penetrationMult: 0.5,
    ejectsCasing: true,
  },
  rail: {
    id: 'rail',
    slot: 2,
    name: 'M24 MARKSMAN',
    type: 'hitscan',
    damage: 65,
    headMult: 2.2,
    limbMult: 0.8,
    falloffStart: 45,
    falloffEnd: 90,
    falloffFloor: 0.85,
    fireRate: 1.1,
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
    color: 0xfff0cc,
    tracerSpeed: 340,
    trauma: 0.38,
    penetrationMult: 0.72,
    ejectsCasing: true,
  },
  plasma: {
    id: 'plasma',
    slot: 3,
    name: 'M32 LAUNCHER',
    type: 'projectile',
    damage: 58,
    splashDamage: 46,
    splashRadius: 4.8,
    knockback: 11.5,
    headMult: 1.0,
    limbMult: 1.0,
    falloffStart: 100,
    falloffEnd: 120,
    falloffFloor: 1.0,
    fireRate: 1.35,
    magSize: 6,
    reloadTime: 1.9,
    projectileSpeed: 36,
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
    color: 0xffa64d,
    trauma: 0.34,
    penetrationMult: 0,
    ejectsCasing: false,
  },
  pistol: {
    id: 'pistol',
    slot: 4,
    name: 'M19 SIDEARM',
    type: 'hitscan',
    damage: 28,
    headMult: 2.1,
    limbMult: 0.85,
    falloffStart: 16,
    falloffEnd: 38,
    falloffFloor: 0.58,
    fireRate: 6.5,
    magSize: 15,
    reloadTime: 1.15,
    spreadBase: 0.0025,
    spreadPerShot: 0.004,
    spreadMax: 0.028,
    spreadMoveBonus: 0.008,
    recoilPitch: 0.016,
    recoilYawPattern: [0.0, 0.002, -0.002, 0.003, -0.003],
    recoilDecayRate: 11.0,
    adsFovFactor: 0.86,
    range: 95,
    color: 0xffd599,
    tracerSpeed: 220,
    trauma: 0.11,
    penetrationMult: 0.35,
    ejectsCasing: true,
  },
};

export const WEAPON_ORDER = ['pulse', 'rail', 'plasma', 'pistol'];
export const PRIMARY_WEAPONS = ['pulse', 'rail', 'plasma'];
export const SECONDARY_WEAPONS = ['pistol', 'pulse', 'plasma'];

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

export function sampleDiscSpread(maxRadius, rng = Math.random) {
  const angle = rng() * Math.PI * 2;
  const r = Math.sqrt(rng()) * maxRadius;
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

export function computeAdsSensitivityScale(hipFovDeg, adsFovDeg) {
  const hipRad = (hipFovDeg * Math.PI) / 180;
  const adsRad = (adsFovDeg * Math.PI) / 180;
  return Math.tan(adsRad * 0.5) / Math.tan(hipRad * 0.5);
}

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

export const ATTACHMENTS = {
  optics: {
    iron: { id: 'iron', label: 'Iron / Default', adsFovMult: 1.0, spreadMult: 1.0 },
    reddot: { id: 'reddot', label: 'Red Dot Reflex', adsFovMult: 0.92, spreadMult: 0.9 },
    acog4x: { id: 'acog4x', label: '4x ACOG Optic', adsFovMult: 0.62, spreadMult: 0.78 },
  },
  muzzles: {
    none: { id: 'none', label: 'Standard Muzzle', suppressed: false, recoilMult: 1.0, falloffMult: 1.0 },
    suppressor: { id: 'suppressor', label: 'Suppressor', suppressed: true, recoilMult: 0.88, falloffMult: 0.92 },
  },
  underbarrels: {
    none: { id: 'none', label: 'None', recoilMult: 1.0, spreadMult: 1.0 },
    grip: { id: 'grip', label: 'Vertical Foregrip', recoilMult: 0.72, spreadMult: 0.82 },
  },
  mags: {
    standard: { id: 'standard', label: 'Standard Mag', magMult: 1.0, reloadMult: 1.0 },
    extended: { id: 'extended', label: 'Extended Mag', magMult: 1.5, reloadMult: 1.12 },
  },
};

export function applyAttachments(weapon, att = {}) {
  const optic = ATTACHMENTS.optics[att.optic] || ATTACHMENTS.optics.iron;
  const muzzle = ATTACHMENTS.muzzles[att.muzzle] || ATTACHMENTS.muzzles.none;
  const under = ATTACHMENTS.underbarrels[att.underbarrel] || ATTACHMENTS.underbarrels.none;
  const mag = ATTACHMENTS.mags[att.mag] || ATTACHMENTS.mags.standard;
  const recoilMult = muzzle.recoilMult * under.recoilMult;
  const spreadMult = optic.spreadMult * under.spreadMult;
  return {
    ...weapon,
    magSize: Math.round(weapon.magSize * mag.magMult),
    reloadTime: +(weapon.reloadTime * mag.reloadMult).toFixed(2),
    recoilPitch: weapon.recoilPitch * recoilMult,
    recoilYawPattern: weapon.recoilYawPattern.map((v) => v * recoilMult),
    spreadBase: weapon.spreadBase * spreadMult,
    spreadPerShot: weapon.spreadPerShot * spreadMult,
    spreadMax: weapon.spreadMax * spreadMult,
    adsFovFactor: Math.max(0.32, weapon.adsFovFactor * optic.adsFovMult),
    falloffStart: weapon.falloffStart * muzzle.falloffMult,
    falloffEnd: weapon.falloffEnd * muzzle.falloffMult,
    suppressed: muzzle.suppressed,
    hasScopeOverlay: weapon.id === 'rail' || att.optic === 'acog4x',
  };
}

export const EQUIPMENT = {
  frag: {
    id: 'frag',
    name: 'M67 FRAG',
    fuseSec: 2.6,
    throwSpeed: 19,
    gravity: 16,
    splashDamage: 120,
    splashRadius: 6.2,
    knockback: 13.5,
    startCount: 2,
  },
  smoke: {
    id: 'smoke',
    name: 'M18 SMOKE',
    fuseSec: 1.4,
    throwSpeed: 17,
    gravity: 16,
    durationSec: 10.5,
    radius: 5.0,
    startCount: 1,
  },
  flash: {
    id: 'flash',
    name: 'M84 FLASH',
    fuseSec: 1.5,
    throwSpeed: 18,
    gravity: 16,
    radius: 9.5,
    blindDurationSec: 2.6,
    startCount: 1,
  },
};

export const WEAPON_UNLOCK_LEVELS = Object.freeze({
  pulse: 1,
  pistol: 1,
  rail: 2,
  plasma: 3,
});

export function isWeaponUnlocked(weaponId, level = 1) {
  const req = WEAPON_UNLOCK_LEVELS[weaponId] || 1;
  return Number(level || 1) >= req;
}
