import * as THREE from 'three';

// First-person 3D tactical weapon viewmodels with gloved hand, ejection port,
// mouse-turn inertia sway, strafe tilt, slide canting, landing dip, recoil kick, and ADS centering.

export function createViewmodelRig(camera) {
  const pivot = new THREE.Group();
  camera.add(pivot);

  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x151c29,
    roughness: 0.34,
    metalness: 0.82,
  });
  const gunMetal = new THREE.MeshStandardMaterial({
    color: 0x3b475c,
    roughness: 0.42,
    metalness: 0.72,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x1e2430,
    roughness: 0.78,
    metalness: 0.12,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.82,
    metalness: 0.1,
  });

  function makeGlowMat(hex) {
    return new THREE.MeshBasicMaterial({ color: hex });
  }

  // Tactical gloved right forearm + grip hand
  const handGroup = new THREE.Group();
  const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.36), gloveMat);
  forearm.position.set(0.03, -0.1, 0.22);
  forearm.rotation.set(0.25, -0.14, 0);
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.082, 0.1), gloveMat);
  hand.position.set(0.0, -0.06, 0.03);
  handGroup.add(forearm, hand);
  pivot.add(handGroup);

  // 1. Pulse Rifle (carbine with rail, suppressor, holographic sight)
  const pulse = new THREE.Group();
  const pUpper = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.56), darkMetal);
  const pShroud = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.07, 0.32), polymerMat);
  pShroud.position.set(0, -0.01, -0.18);
  const pBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.38, 12), gunMetal);
  pBarrel.rotation.x = Math.PI / 2;
  pBarrel.position.set(0, 0.018, -0.4);
  const pMuzzleBrake = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.08, 8), darkMetal);
  pMuzzleBrake.rotation.x = Math.PI / 2;
  pMuzzleBrake.position.set(0, 0.018, -0.58);
  const pRail = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.018, 0.44), makeGlowMat(0x00f0ff));
  pRail.position.set(0, 0.062, -0.06);
  const pHoloFrame = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.07), darkMetal);
  pHoloFrame.position.set(0, 0.09, -0.02);
  const pMag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.17, 0.085), gunMetal);
  pMag.position.set(0, -0.12, -0.09);
  pMag.rotation.x = 0.22;
  pulse.add(pUpper, pShroud, pBarrel, pMuzzleBrake, pRail, pHoloFrame, pMag);

  // 2. Rail Lance (precision electromagnetic sniper rifle)
  const rail = new THREE.Group();
  const rBody = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.68), darkMetal);
  const rProngL = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.56), gunMetal);
  rProngL.position.set(-0.038, 0.02, -0.46);
  const rProngR = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.56), gunMetal);
  rProngR.position.set(0.038, 0.02, -0.46);
  const rCore = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.74), makeGlowMat(0xff2a85));
  rCore.position.set(0, 0.022, -0.34);
  const rScopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.26, 14), darkMetal);
  rScopeTube.rotation.x = Math.PI / 2;
  rScopeTube.position.set(0, 0.105, -0.02);
  const rLens = new THREE.Mesh(new THREE.CircleGeometry(0.024, 14), makeGlowMat(0x38bdf8));
  rLens.position.set(0, 0.105, 0.111);
  rail.add(rBody, rProngL, rProngR, rCore, rScopeTube, rLens);

  // 3. Plasma Launcher (heavy twin-ring rotary cannon)
  const plasma = new THREE.Group();
  const plTube = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.082, 0.64, 16), darkMetal);
  plTube.rotation.x = Math.PI / 2;
  const plJacket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.36), polymerMat);
  plJacket.position.set(0, -0.02, 0.04);
  const plRing1 = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.013, 8, 18), makeGlowMat(0xffaa00));
  plRing1.position.set(0, 0, -0.24);
  const plRing2 = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.013, 8, 18), makeGlowMat(0xffaa00));
  plRing2.position.set(0, 0, -0.05);
  const plCore = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 12), makeGlowMat(0xffcc33));
  plCore.position.set(0, 0, -0.32);
  plasma.add(plTube, plJacket, plRing1, plRing2, plCore);

  const models = { pulse, rail, plasma };
  for (const m of Object.values(models)) {
    m.visible = false;
    pivot.add(m);
  }
  pulse.visible = true;

  // Muzzle flash & ejection port markers
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    transparent: true,
    opacity: 0,
  });
  const flashMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), flashMat);
  flashMesh.position.set(0, 0.02, -0.64);
  pivot.add(flashMesh);

  const ejectMarker = new THREE.Object3D();
  ejectMarker.position.set(0.055, 0.03, -0.08);
  pivot.add(ejectMarker);

  let activeWeapon = 'pulse';
  let kickZ = 0;
  let kickPitch = 0;
  let flashTimer = 0;
  let bobPhase = 0;
  let adsBlend = 0;
  let slideBlend = 0;
  let swayX = 0;
  let swayY = 0;
  let dipY = 0;

  return {
    setWeapon(id) {
      if (!models[id]) return;
      activeWeapon = id;
      for (const [k, m] of Object.entries(models)) {
        m.visible = k === id;
      }
      kickPitch = -0.32;
    },
    setVisible(vis) {
      pivot.visible = vis;
    },
    addMouseSway(dx, dy) {
      swayX = Math.max(-0.045, Math.min(0.045, swayX - dx * 0.00011));
      swayY = Math.max(-0.045, Math.min(0.045, swayY + dy * 0.00011));
    },
    triggerLandingDip(impactSpeed) {
      dipY = Math.max(-0.09, -Math.min(1, impactSpeed / 16) * 0.085);
    },
    triggerShot(colorHex) {
      kickZ = activeWeapon === 'pulse' ? 0.052 : 0.145;
      kickPitch = activeWeapon === 'pulse' ? 0.07 : 0.21;
      flashMat.color.setHex(colorHex || 0x00f0ff);
      flashTimer = 0.055;
      flashMesh.rotation.z = Math.random() * Math.PI;
    },
    getMuzzleWorldPos(targetVec) {
      flashMesh.getWorldPosition(targetVec);
      return targetVec;
    },
    getEjectWorldPos(targetVec) {
      ejectMarker.getWorldPosition(targetVec);
      return targetVec;
    },
    update(dt, { moveSpeed, strafeInput = 0, grounded, isAds, isReloading, reloadProgress, isSliding = false }) {
      const decay = 1 - Math.exp(-16 * dt);
      kickZ += (0 - kickZ) * decay;
      kickPitch += (0 - kickPitch) * decay;
      dipY += (0 - dipY) * (1 - Math.exp(-11 * dt));

      const swayDecay = 1 - Math.exp(-12 * dt);
      swayX += (0 - swayX) * swayDecay;
      swayY += (0 - swayY) * swayDecay;

      const targetAds = isAds && !isReloading && !isSliding ? 1 : 0;
      adsBlend += (targetAds - adsBlend) * (1 - Math.exp(-15 * dt));

      slideBlend += ((isSliding ? 1 : 0) - slideBlend) * (1 - Math.exp(-12 * dt));

      if (grounded && moveSpeed > 0.5 && !isSliding) {
        bobPhase += dt * (7.5 + moveSpeed * 0.45);
      }
      const bobAmp = grounded && !isSliding ? Math.min(1, moveSpeed / 9) * (1 - adsBlend * 0.85) : 0;
      const bobX = Math.cos(bobPhase) * 0.011 * bobAmp;
      const bobY = Math.abs(Math.sin(bobPhase)) * 0.014 * bobAmp;

      // Hip -> ADS center
      const baseX = 0.23 * (1 - adsBlend) - 0.05 * slideBlend;
      const baseY = -0.21 + 0.072 * adsBlend + dipY - 0.04 * slideBlend;
      const baseZ = -0.44 + 0.08 * adsBlend;

      pivot.position.set(
        baseX + bobX + swayX * (1 - adsBlend * 0.7),
        baseY - bobY + swayY * (1 - adsBlend * 0.7),
        baseZ + kickZ
      );

      let reloadTilt = 0;
      if (isReloading) {
        reloadTilt = Math.sin(reloadProgress * Math.PI) * -0.65;
      }
      const strafeRoll = -strafeInput * 0.045 * (1 - adsBlend * 0.7);
      const slideRoll = slideBlend * 0.48;
      pivot.rotation.set(
        kickPitch + reloadTilt + swayY * 1.4,
        -swayX * 1.6 + slideBlend * 0.28,
        reloadTilt * 0.35 + strafeRoll + slideRoll
      );

      if (flashTimer > 0) {
        flashTimer = Math.max(0, flashTimer - dt);
        flashMat.opacity = flashTimer / 0.055;
        const s = 0.7 + (flashTimer / 0.055) * 0.9;
        flashMesh.scale.setScalar(s);
      } else {
        flashMat.opacity = 0;
      }
    },
  };
}
