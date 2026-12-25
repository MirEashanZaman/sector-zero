import * as THREE from 'three';
import { createGunmetalPBR, createTacticalFabricPBR } from './pbr-materials.js';
import {
  loadOptionalWeaponGltf,
  shouldPreserveAuthoredPBR,
  isWeaponCamoExcludedMaterial,
} from './asset-pipeline.js';
import { OPERATOR_SKINS, WEAPON_CAMOS } from '/shared/cosmetics.js';
import { createViewmodelAnimController } from './animation-controller.js';

export const WEAPON_VIEW_PROFILES = {
  pulse: {
    rightHand: { pos: [0.012, -0.058, 0.042], rot: [-0.14, 0.06, -0.18] },
    leftHand: { pos: [-0.014, -0.024, -0.23], rot: [0.14, -0.32, 0.42] },
    adsY: -0.102,
    equipDuration: 0.28,
    kick: { z: 0.048, pitch: 0.065, roll: 0.028, recovery: 18 },
    muzzle: { color: 0xffe6ba, scale: 0.25, light: 7.5 },
  },
  scar: {
    rightHand: { pos: [0.012, -0.06, 0.048], rot: [-0.16, 0.06, -0.18] },
    leftHand: { pos: [-0.014, -0.026, -0.245], rot: [0.14, -0.32, 0.42] },
    adsY: -0.102,
    equipDuration: 0.29,
    kick: { z: 0.074, pitch: 0.115, roll: 0.042, recovery: 15 },
    muzzle: { color: 0xffd99e, scale: 0.34, light: 12.0 },
  },
  smg: {
    rightHand: { pos: [0.022, -0.042, 0.036], rot: [-0.14, 0.08, -0.16] },
    leftHand: { pos: [-0.014, -0.022, -0.16], rot: [0.16, -0.36, 0.45] },
    adsY: -0.114,
    equipDuration: 0.23,
    kick: { z: 0.034, pitch: 0.046, roll: 0.022, recovery: 22 },
    muzzle: { color: 0xffe8c2, scale: 0.22, light: 7.0 },
  },
  shotgun: {
    rightHand: { pos: [0.024, -0.04, 0.056], rot: [-0.2, 0.05, -0.16] },
    leftHand: { pos: [-0.014, -0.026, -0.24], rot: [0.14, -0.3, 0.42] },
    adsY: -0.118,
    equipDuration: 0.32,
    kick: { z: 0.155, pitch: 0.245, roll: 0.075, recovery: 11 },
    muzzle: { color: 0xffc478, scale: 0.44, light: 14.5 },
  },
  lmg: {
    rightHand: { pos: [0.014, -0.062, 0.052], rot: [-0.16, 0.05, -0.18] },
    leftHand: { pos: [-0.016, -0.028, -0.27], rot: [0.12, -0.28, 0.4] },
    adsY: -0.116,
    equipDuration: 0.36,
    kick: { z: 0.062, pitch: 0.086, roll: 0.046, recovery: 14 },
    muzzle: { color: 0xffd696, scale: 0.36, light: 12.5 },
  },
  rail: {
    rightHand: { pos: [0.012, -0.06, 0.05], rot: [-0.16, 0.05, -0.16] },
    leftHand: { pos: [-0.014, -0.024, -0.27], rot: [0.12, -0.28, 0.4] },
    adsY: -0.105,
    equipDuration: 0.36,
    kick: { z: 0.14, pitch: 0.21, roll: 0.055, recovery: 11.5 },
    muzzle: { color: 0xb8ecff, scale: 0.4, light: 14.0 },
  },
  plasma: {

    rightHand: { pos: [0.028, -0.008, 0.048], rot: [-0.20, 0.06, -0.18] },
    leftHand: { pos: [-0.014, -0.032, -0.245], rot: [0.16, -0.32, 0.44] },
    adsY: -0.12,
    equipDuration: 0.33,
    kick: { z: 0.125, pitch: 0.175, roll: 0.065, recovery: 12 },
    muzzle: { color: 0xffa852, scale: 0.42, light: 14.0 },
  },
  pistol: {
    rightHand: { pos: [0.006, -0.05, 0.024], rot: [-0.22, 0.08, -0.12] },
    leftHand: { pos: [-0.008, -0.052, -0.01], rot: [0.12, -0.42, 0.38] },
    adsY: -0.116,
    equipDuration: 0.2,
    kick: { z: 0.05, pitch: 0.098, roll: 0.032, recovery: 21 },
    muzzle: { color: 0xffe8c0, scale: 0.2, light: 8.0 },
  },
};

function makeMuzzleFlashTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 56);
  grad.addColorStop(0.0, 'rgba(255, 252, 235, 1.0)');
  grad.addColorStop(0.22, 'rgba(255, 214, 130, 0.88)');
  grad.addColorStop(0.55, 'rgba(255, 135, 42, 0.35)');
  grad.addColorStop(1.0, 'rgba(255, 90, 20, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255, 238, 190, 0.72)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMuzzleSmokeTexture() {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 44);
  g.addColorStop(0.0, 'rgba(210, 206, 198, 0.48)');
  g.addColorStop(0.5, 'rgba(150, 146, 140, 0.22)');
  g.addColorStop(1.0, 'rgba(90, 88, 84, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createViewmodelRig(camera) {
  const pivot = new THREE.Group();
  camera.add(pivot);

  const vmRimLight = new THREE.PointLight(0xfff4e4, 1.05, 3.0, 1.5);
  vmRimLight.position.set(-0.22, 0.28, -0.16);
  camera.add(vmRimLight);

  const receiverMat = createGunmetalPBR('#1f2226', 4);
  const barrelMat = createGunmetalPBR('#2c3035', 4);
  const polymerMat = new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.78, metalness: 0.14, envMapIntensity: 1.15 });
  const tanPolymerMat = new THREE.MeshStandardMaterial({ color: 0x6b604c, roughness: 0.82, metalness: 0.08, envMapIntensity: 1.1 });
  const sleeveMat = createTacticalFabricPBR('#3c4538', '#2c3329', 4);
  const sleeveTrimMat = new THREE.MeshStandardMaterial({ color: 0x1d211d, roughness: 0.88, metalness: 0.06, envMapIntensity: 1.1 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x232220, roughness: 0.84, metalness: 0.08, envMapIntensity: 1.18 });
  const opticGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x162426,
    roughness: 0.08,
    metalness: 0.15,
    transparent: true,
    opacity: 0.28,
    clearcoat: 1.0,
  });
  const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const darkLensMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1014,
    roughness: 0.06,
    metalness: 0.45,
    clearcoat: 1.0,
  });

  const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.38, metalness: 0.56, envMapIntensity: 1.28 });
  const fingerTipMat = new THREE.MeshStandardMaterial({ color: 0x2f2d28, roughness: 0.9, metalness: 0.04, envMapIntensity: 1.08 });
  const watchDialMat = new THREE.MeshStandardMaterial({
    color: 0x091310,
    emissive: 0x1ec868,
    emissiveIntensity: 0.42,
    roughness: 0.16,
    metalness: 0.35,
  });

  function makeTacticalHand(isRight) {
    const h = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.036, 0.076), gloveMat);
    h.add(palm);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.036, 10), knuckleMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -0.004, 0.052);
    h.add(cuff);

    const knuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.014, 0.022), knuckleMat);
    knuckleGuard.position.set(0, 0.02, -0.028);
    h.add(knuckleGuard);

    const dorsalPlate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.009, 0.042), sleeveTrimMat);
    dorsalPlate.position.set(0, 0.02, 0.008);
    h.add(dorsalPlate);

    const fingerOffsets = [-0.021, -0.007, 0.007, 0.021];
    const fingerLens = [0.034, 0.038, 0.036, 0.029];
    for (let i = 0; i < 4; i++) {
      const fx = isRight ? fingerOffsets[i] : -fingerOffsets[i];
      const isTriggerFinger = isRight && i === 0;
      const fRoot = new THREE.Group();
      fRoot.position.set(fx, 0.006, -0.038);
      fRoot.rotation.x = isTriggerFinger ? -0.35 : -1.05;

      const seg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0072, fingerLens[i] * 0.55, 4, 8), gloveMat);
      seg1.rotation.x = Math.PI / 2;
      seg1.position.set(0, 0, -fingerLens[i] * 0.35);
      fRoot.add(seg1);

      const seg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0064, fingerLens[i] * 0.45, 4, 8), fingerTipMat);
      seg2.rotation.x = isTriggerFinger ? Math.PI / 2 - 0.55 : Math.PI / 2 - 0.95;
      seg2.position.set(0, isTriggerFinger ? -0.008 : -0.015, -fingerLens[i] * 0.85);
      fRoot.add(seg2);
      h.add(fRoot);
    }

    const thumbRoot = new THREE.Group();
    thumbRoot.position.set(isRight ? -0.032 : 0.032, 0.004, -0.006);
    thumbRoot.rotation.set(-0.35, isRight ? 0.65 : -0.65, isRight ? -0.3 : 0.3);
    const thumbSeg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0082, 0.022, 4, 8), gloveMat);
    thumbSeg1.rotation.x = Math.PI / 2;
    thumbSeg1.position.set(0, 0, -0.016);
    const thumbSeg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0072, 0.018, 4, 8), fingerTipMat);
    thumbSeg2.rotation.x = Math.PI / 2 - 0.45;
    thumbSeg2.position.set(0, -0.006, -0.036);
    thumbRoot.add(thumbSeg1, thumbSeg2);
    h.add(thumbRoot);

    if (!isRight) {
      const watchStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0365, 0.0375, 0.016, 12), sleeveTrimMat);
      watchStrap.rotation.x = Math.PI / 2;
      watchStrap.position.set(0, -0.002, 0.055);
      const watchBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.015, 0.007, 14), knuckleMat);
      watchBezel.position.set(0.004, 0.033, 0.055);
      const watchFace = new THREE.Mesh(new THREE.CircleGeometry(0.0105, 14), watchDialMat);
      watchFace.rotation.x = -Math.PI / 2;
      watchFace.position.set(0.004, 0.037, 0.055);
      h.add(watchStrap, watchBezel, watchFace);
    }
    return h;
  }

  function addSleeveDetails(glove, sleeve, isRight) {
    const cuffFold = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.041, 0.036, 12), sleeveTrimMat);
    cuffFold.rotation.x = Math.PI / 2;
    cuffFold.position.set(isRight ? 0.003 : -0.006, -0.006, 0.094);
    const velcroTab = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.012, 0.026), knuckleMat);
    velcroTab.position.set(isRight ? -0.026 : 0.026, 0.022, 0.088);
    const forearmPad = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.014, 0.14), sleeveTrimMat);
    forearmPad.position.set(isRight ? 0.006 : -0.014, 0.026, 0.195);
    forearmPad.rotation.y = isRight ? -0.05 : 0.14;
    glove.add(sleeve, cuffFold, velcroTab, forearmPad);
  }

  const handGroup = new THREE.Group();
  const rightGlove = makeTacticalHand(true);
  rightGlove.position.set(0.012, -0.058, 0.042);
  rightGlove.rotation.set(-0.14, 0.06, -0.18);
  const rightSleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.3, 6, 12), sleeveMat);
  rightSleeve.rotation.set(Math.PI / 2 - 0.1, 0, -0.05);
  rightSleeve.position.set(0.01, -0.012, 0.21);
  const rightWristStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.039, 0.022, 12), knuckleMat);
  rightWristStrap.rotation.x = Math.PI / 2;
  rightWristStrap.position.set(0, -0.004, 0.068);
  rightGlove.add(rightWristStrap);
  addSleeveDetails(rightGlove, rightSleeve, true);

  const leftGlove = makeTacticalHand(false);
  leftGlove.position.set(-0.014, -0.024, -0.23);
  leftGlove.rotation.set(0.14, -0.32, 0.42);
  const leftSleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.34, 6, 12), sleeveMat);
  leftSleeve.rotation.set(Math.PI / 2 - 0.08, 0.16, 0.08);
  leftSleeve.position.set(-0.028, -0.014, 0.225);
  const leftWristStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.038, 0.022, 12), knuckleMat);
  leftWristStrap.rotation.x = Math.PI / 2;
  leftWristStrap.position.set(0, -0.004, 0.068);
  leftGlove.add(leftWristStrap);
  addSleeveDetails(leftGlove, leftSleeve, false);

  handGroup.add(rightGlove, leftGlove);
  pivot.add(handGroup);

  const pulse = new THREE.Group();
  const pLower = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.078, 0.28), receiverMat);
  pLower.position.set(0, -0.015, -0.02);
  const pUpper = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.062, 0.32), receiverMat);
  pUpper.position.set(0, 0.028, -0.04);
  const pBolt = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.024, 0.085), barrelMat);
  pBolt.position.set(0.026, 0.026, -0.04);
  const pHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.064, 0.3), polymerMat);
  pHandguard.position.set(0, 0.022, -0.34);
  const pRailTop = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.012, 0.56), barrelMat);
  pRailTop.position.set(0, 0.062, -0.18);
  const pBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.26, 12), barrelMat);
  pBarrel.rotation.x = Math.PI / 2;
  pBarrel.position.set(0, 0.024, -0.56);
  const pSuppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 14), receiverMat);
  pSuppressor.rotation.x = Math.PI / 2;
  pSuppressor.position.set(0, 0.024, -0.68);
  const pStock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.085, 0.22), tanPolymerMat);
  pStock.position.set(0, 0.005, 0.21);
  const pGrip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 0.055), polymerMat);
  pGrip.position.set(0, -0.085, 0.055);
  pGrip.rotation.x = -0.28;
  const pMag = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.17, 0.072), tanPolymerMat);
  pMag.position.set(0, -0.115, -0.1);
  pMag.rotation.x = 0.24;
  const pForegrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.07, 0.036), polymerMat);
  pForegrip.position.set(0, -0.035, -0.26);
  pForegrip.rotation.x = -0.2;

  const pHoloBase = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.018, 0.085), receiverMat);
  pHoloBase.position.set(0, 0.076, -0.06);
  const pHoloHoodL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.044, 0.075), receiverMat);
  pHoloHoodL.position.set(-0.02, 0.102, -0.06);
  const pHoloHoodR = pHoloHoodL.clone();
  pHoloHoodR.position.x = 0.02;
  const pHoloHoodT = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.008, 0.075), receiverMat);
  pHoloHoodT.position.set(0, 0.124, -0.06);
  const pHoloGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.034, 0.034), opticGlassMat);
  pHoloGlass.position.set(0, 0.102, -0.06);
  const pHoloDot = new THREE.Mesh(new THREE.CircleGeometry(0.0018, 10), redDotMat);
  pHoloDot.position.set(0, 0.102, -0.058);
  const pHoloRing = new THREE.Mesh(new THREE.RingGeometry(0.0075, 0.0092, 18), redDotMat);
  pHoloRing.position.set(0, 0.102, -0.058);

  pulse.add(
    pLower,
    pUpper,
    pBolt,
    pHandguard,
    pRailTop,
    pBarrel,
    pSuppressor,
    pStock,
    pGrip,
    pMag,
    pForegrip,
    pHoloBase,
    pHoloHoodL,
    pHoloHoodR,
    pHoloHoodT,
    pHoloGlass,
    pHoloDot,
    pHoloRing
  );

  const rail = new THREE.Group();
  const rChassis = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.082, 0.54), tanPolymerMat);
  rChassis.position.set(0, -0.005, -0.14);
  const rReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.055, 0.28), receiverMat);
  rReceiver.position.set(0, 0.04, -0.04);
  const rBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.62, 14), barrelMat);
  rBarrel.rotation.x = Math.PI / 2;
  rBarrel.position.set(0, 0.036, -0.48);
  const rBrake = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.032, 0.09), receiverMat);
  rBrake.position.set(0, 0.036, -0.8);
  const rScopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.34, 16), receiverMat);
  rScopeTube.rotation.x = Math.PI / 2;
  rScopeTube.position.set(0, 0.105, -0.09);
  const rScopeBell = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.023, 0.09, 16), receiverMat);
  rScopeBell.rotation.x = Math.PI / 2;
  rScopeBell.position.set(0, 0.105, -0.28);
  const rLens = new THREE.Mesh(new THREE.CircleGeometry(0.02, 16), darkLensMat);
  rLens.position.set(0, 0.105, 0.082);
  const rMag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 0.09), receiverMat);
  rMag.position.set(0, -0.085, -0.1);
  const rBoltHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 8), barrelMat);
  rBoltHandle.rotation.z = Math.PI / 2.4;
  rBoltHandle.position.set(0.048, 0.04, 0.03);
  rail.add(rChassis, rReceiver, rBarrel, rBrake, rScopeTube, rScopeBell, rLens, rMag, rBoltHandle);

  const plasma = new THREE.Group();
  const plBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.038, 0.42, 16), barrelMat);
  plBarrel.rotation.x = Math.PI / 2;
  plBarrel.position.set(0, 0.03, -0.42);
  const plShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.28, 12), receiverMat);
  plShroud.rotation.x = Math.PI / 2;
  plShroud.position.set(0, 0.03, -0.34);
  const plDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.074, 0.16, 18), polymerMat);
  plDrum.rotation.x = Math.PI / 2;
  plDrum.position.set(0, -0.005, -0.1);
  const plFrame = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.085, 0.28), receiverMat);
  plFrame.position.set(0, 0.02, 0.06);
  const plSight = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.04, 0.04), receiverMat);
  plSight.position.set(0, 0.088, -0.06);
  const plGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.1, 0.045), polymerMat);
  plGrip.position.set(0, -0.065, -0.3);
  plasma.add(plBarrel, plShroud, plDrum, plFrame, plSight, plGrip);

  const pistol = new THREE.Group();
  const piSlide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.038, 0.24), barrelMat);
  piSlide.position.set(0, 0.034, -0.14);
  const piFrame = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.026, 0.22), polymerMat);
  piFrame.position.set(0, 0.008, -0.13);
  const piGrip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.052), polymerMat);
  piGrip.position.set(0, -0.055, -0.055);
  piGrip.rotation.x = -0.26;
  const piBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.06, 10), receiverMat);
  piBarrel.rotation.x = Math.PI / 2;
  piBarrel.position.set(0, 0.032, -0.27);
  const piSightF = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.008, 0.008), redDotMat);
  piSightF.position.set(0, 0.057, -0.25);
  pistol.add(piSlide, piFrame, piGrip, piBarrel, piSightF);

  const scar = pulse.clone();
  scar.scale.set(1.06, 1.05, 1.12);
  const smg = pulse.clone();
  smg.scale.set(0.86, 0.88, 0.72);
  const shotgun = plasma.clone();
  shotgun.scale.set(0.92, 0.9, 1.08);
  const lmg = pulse.clone();
  lmg.scale.set(1.18, 1.16, 1.16);

  const models = { pulse, scar, smg, shotgun, lmg, rail, plasma, pistol };
  const weaponGltfAlias = {
    pulse: { file: 'pulse', scale: [1, 1, 1] },
    scar: { file: 'scar', scale: [1, 1, 1] },
    smg: { file: 'smg', scale: [1, 1, 1] },
    shotgun: { file: 'shotgun', scale: [1, 1, 1] },
    lmg: { file: 'lmg', scale: [1, 1, 1] },
    rail: { file: 'rail', scale: [1, 1, 1] },
    plasma: { file: 'plasma', scale: [1, 1, 1] },
    pistol: { file: 'pistol', scale: [1, 1, 1] },
  };
  const weaponMixers = new Map();
  let currentCamo = WEAPON_CAMOS.matte_black;
  const loadedWeaponRoots = [];

  function applyCamoToObject(obj, camo) {
    const isDefault = !camo || camo.id === 'matte_black';
    obj.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || m === opticGlassMat || m === redDotMat || m === darkLensMat || m === gloveMat) continue;
        const preservePbr = shouldPreserveAuthoredPBR(m, false);
        if (isDefault && preservePbr) {
          if (typeof m.envMapIntensity === 'number' && m.envMapIntensity <= 0) m.envMapIntensity = 1.0;
          continue;
        }
        if (!isDefault && isWeaponCamoExcludedMaterial(m)) continue;
        if (!isDefault && m.color) m.color.set(camo.primary);
        if (!preservePbr) {
          if (typeof m.metalness === 'number') m.metalness = isDefault ? Math.max(0.55, m.metalness) : camo.metalness;
          if (typeof m.roughness === 'number') m.roughness = isDefault ? Math.min(0.42, Math.max(0.22, m.roughness)) : camo.roughness;
        }
        if (typeof m.envMapIntensity === 'number') m.envMapIntensity = 1.25;
      }
    });
  }

  const requestedWeaponGltf = new Set();

  function ensureWeaponGltfLoaded(k) {
    if (requestedWeaponGltf.has(k) || !models[k]) return;
    requestedWeaponGltf.add(k);
    const m = models[k];
    const alias = weaponGltfAlias[k] || { file: k, scale: [1, 1, 1] };
    loadOptionalWeaponGltf(alias.file).then((loaded) => {
      if (!loaded) return;
      while (m.children.length > 0) m.remove(m.children[0]);
      loaded.root.scale.multiply(new THREE.Vector3(...alias.scale));
      loaded.root.traverse((o) => {
        if (o.isMesh && o.material) {
          if (Array.isArray(o.material)) {
            o.material = o.material.map((x) => {
              const c = x.clone();
              clonedGltfMaterials.add(c);
              return c;
            });
          } else {
            const c = o.material.clone();
            clonedGltfMaterials.add(c);
            o.material = c;
          }
        }
      });
      applyCamoToObject(loaded.root, currentCamo);
      m.add(loaded.root);
      loadedWeaponRoots.push(loaded.root);
      weaponMixers.set(k, loaded);
      if (k === activeWeapon) {
        if (loaded.capabilities?.hasAuthoredOptics) {
          tacticalKit.visible = false;
        }
        if (loaded.nodes?.muzzle) {
          pivot.updateMatrixWorld(true);
          loaded.root.updateMatrixWorld(true);
          const mPos = new THREE.Vector3();
          loaded.nodes.muzzle.getWorldPosition(mPos);
          pivot.worldToLocal(mPos);
          flashSprite.position.copy(mPos);
          muzzleLight.position.copy(mPos);
        }
      }
    });
  }

  for (const m of Object.values(models)) {
    m.visible = false;
    pivot.add(m);
  }
  pulse.visible = true;
  ensureWeaponGltfLoaded('pulse');

  const tacticalKit = new THREE.Group();
  const holoBase = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.018, 0.082), receiverMat);
  holoBase.position.set(0, 0.072, -0.045);
  const holoHoodL = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.042, 0.056), receiverMat);
  holoHoodL.position.set(-0.02, 0.098, -0.048);
  const holoHoodR = holoHoodL.clone();
  holoHoodR.position.x = 0.02;
  const holoHoodT = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.006, 0.056), receiverMat);
  holoHoodT.position.set(0, 0.118, -0.048);
  const holoGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.034), opticGlassMat);
  holoGlass.position.set(0, 0.098, -0.048);
  const holoDot = new THREE.Mesh(new THREE.CircleGeometry(0.0024, 10), redDotMat);
  holoDot.position.set(0, 0.098, -0.047);

  const peqBox = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.026, 0.085), tanPolymerMat);
  peqBox.position.set(0.034, 0.046, -0.28);
  const peqLens = new THREE.Mesh(new THREE.CircleGeometry(0.0045, 8), redDotMat);
  peqLens.position.set(0.038, 0.046, -0.324);

  const foregrip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.095, 10), polymerMat);
  foregrip.position.set(0, -0.042, -0.235);
  foregrip.rotation.x = 0.12;

  tacticalKit.add(holoBase, holoHoodL, holoHoodR, holoHoodT, holoGlass, holoDot, peqBox, peqLens, foregrip);
  pivot.add(tacticalKit);

  const flashTex = makeMuzzleFlashTexture();
  const flashMat = new THREE.SpriteMaterial({
    map: flashTex,
    color: 0xffe4b8,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.position.set(0, 0.026, -0.76);
  flashSprite.scale.set(0.32, 0.32, 1);
  pivot.add(flashSprite);

  const muzzleSmokeMat = new THREE.SpriteMaterial({
    map: makeMuzzleSmokeTexture(),
    color: 0xd8d4cc,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const muzzleSmokeSprite = new THREE.Sprite(muzzleSmokeMat);
  muzzleSmokeSprite.position.set(0, 0.04, -0.76);
  muzzleSmokeSprite.scale.set(0.18, 0.18, 1);
  pivot.add(muzzleSmokeSprite);

  const muzzleLight = new THREE.PointLight(0xffcf8a, 0, 9, 2.0);
  muzzleLight.position.set(0, 0.04, -0.75);
  pivot.add(muzzleLight);

  const ejectMarker = new THREE.Object3D();
  ejectMarker.position.set(0.048, 0.03, -0.06);
  pivot.add(ejectMarker);

  let activeWeapon = 'pulse';
  let kickZ = 0;
  let kickPitch = 0;
  let kickRoll = 0;
  let recoilAlt = 1;
  let boltKick = 0;
  let flashTimer = 0;
  let smokeTimer = 0;
  let bobPhase = 0;
  let breathPhase = 0;
  let swayX = 0;
  let swayY = 0;
  let dipY = 0;
  let lastAdsBlend = 0;
  let lastReloadPitch = 0;
  let lastReloadRoll = 0;
  let lastReloadOffY = 0;
  let lastReloadOffZ = 0;
  const animCtrl = createViewmodelAnimController();
  let disposed = false;
  const clonedGltfMaterials = new Set();

  return {
    setWeaponCamo(camoId) {
      const camo = WEAPON_CAMOS[camoId] || WEAPON_CAMOS.matte_black;
      currentCamo = camo;
      receiverMat.color.set(camo.primary);
      receiverMat.metalness = camo.metalness;
      receiverMat.roughness = camo.roughness;
      barrelMat.color.set(camo.secondary);
      polymerMat.color.set(camo.secondary);
      for (const r of loadedWeaponRoots) applyCamoToObject(r, camo);
    },
    setOperatorSkin(skinId) {
      const skin = OPERATOR_SKINS[skinId] || OPERATOR_SKINS.standard;
      const freshMat = createTacticalFabricPBR(skin.cloth, skin.camo, 4);
      rightSleeve.material = freshMat;
      leftSleeve.material = freshMat;
    },
    setWeapon(id) {
      if (!models[id]) return;
      activeWeapon = id;
      ensureWeaponGltfLoaded(id);
      for (const [k, m] of Object.entries(models)) {
        m.visible = k === id;
      }
      const prof = WEAPON_VIEW_PROFILES[id] || WEAPON_VIEW_PROFILES.pulse;
      kickPitch = -0.28;
      kickRoll = 0;
      animCtrl.triggerSwitch(prof.equipDuration || 0.28);
      leftGlove.position.set(...prof.leftHand.pos);
      leftGlove.rotation.set(...prof.leftHand.rot);
      rightGlove.position.set(...prof.rightHand.pos);
      rightGlove.rotation.set(...prof.rightHand.rot);
      const gripZ = prof.leftHand.pos[2];
      const activeLoaded = weaponMixers.get(id);
      const showKit = id !== 'pistol' && id !== 'plasma' && !activeLoaded?.capabilities?.hasAuthoredOptics;
      tacticalKit.visible = showKit;
      if (showKit) {
        const kitZ = id === 'smg' ? 0.06 : id === 'rail' || id === 'lmg' ? -0.04 : 0;
        tacticalKit.position.set(0, id === 'rail' ? 0.01 : 0, kitZ);
        peqBox.visible = id !== 'shotgun';
        peqLens.visible = id !== 'shotgun';
        foregrip.position.z = gripZ;
      }
      if (activeLoaded?.nodes?.muzzle) {
        pivot.updateMatrixWorld(true);
        activeLoaded.root.updateMatrixWorld(true);
        const mPos = new THREE.Vector3();
        activeLoaded.nodes.muzzle.getWorldPosition(mPos);
        pivot.worldToLocal(mPos);
        flashSprite.position.copy(mPos);
        muzzleLight.position.copy(mPos);
      } else {
        flashSprite.position.set(
          0,
          0.026,
          id === 'rail'
            ? -0.88
            : id === 'scar' || id === 'lmg'
              ? -0.82
              : id === 'plasma' || id === 'shotgun'
                ? -0.66
                : id === 'smg'
                  ? -0.56
                  : id === 'pistol'
                    ? -0.34
                    : -0.76
        );
        muzzleLight.position.set(0, 0.04, flashSprite.position.z);
      }
    },
    triggerInspect() {
      return animCtrl.triggerInspect(1.55);
    },
    setVisible(vis) {
      pivot.visible = vis;
    },
    addMouseSway(dx, dy) {
      swayX = Math.max(-0.04, Math.min(0.04, swayX - dx * 0.0001));
      swayY = Math.max(-0.04, Math.min(0.04, swayY + dy * 0.0001));
    },
    triggerLandingDip(impactSpeed) {
      dipY = Math.max(-0.085, -Math.min(1, impactSpeed / 16) * 0.08);
    },
    triggerShot(colorHex) {
      const prof = WEAPON_VIEW_PROFILES[activeWeapon] || WEAPON_VIEW_PROFILES.pulse;
      const adsScale = 1 - Math.max(0, Math.min(1, lastAdsBlend)) * 0.32;
      kickZ = Math.min(prof.kick.z * 1.42, kickZ * 0.42 + prof.kick.z * adsScale);
      kickPitch = Math.min(prof.kick.pitch * 1.38, kickPitch * 0.42 + prof.kick.pitch * adsScale);
      recoilAlt = -recoilAlt;
      kickRoll = prof.kick.roll * adsScale * recoilAlt;
      animCtrl.triggerFire();
      boltKick = 0.055;
      if (activeWeapon === 'plasma') {
        plDrum.rotation.y += Math.PI / 3;
      }
      flashMat.color.setHex(prof.muzzle.color || colorHex || 0xffe6ba);
      flashTimer = 0.048;
      smokeTimer = 0.42;
      muzzleSmokeSprite.position.set(0, 0.04, flashSprite.position.z);
      muzzleSmokeMat.rotation = Math.random() * Math.PI * 2;
      flashMat.rotation = Math.random() * Math.PI * 2;
      muzzleLight.color.setHex(prof.muzzle.color || 0xffcf8a);
      muzzleLight.intensity = prof.muzzle.light;
    },
    getActiveProfile() {
      return WEAPON_VIEW_PROFILES[activeWeapon] || WEAPON_VIEW_PROFILES.pulse;
    },
    getAnimationState() {
      return animCtrl.getState();
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      for (const loaded of weaponMixers.values()) {
        if (loaded?.mixer) {
          loaded.mixer.stopAllAction?.();
          if (loaded.root) loaded.mixer.uncacheRoot?.(loaded.root);
        }
      }
      weaponMixers.clear();
      camera.remove(pivot);
      camera.remove(vmRimLight);
      pivot.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose();
      });
      for (const m of clonedGltfMaterials) {
        try { m.dispose(); } catch {}
      }
      clonedGltfMaterials.clear();
      flashTex.dispose();
      flashMat.dispose();
      if (muzzleSmokeMat.map) muzzleSmokeMat.map.dispose();
      muzzleSmokeMat.dispose();
      polymerMat.dispose();
      tanPolymerMat.dispose();
      sleeveTrimMat.dispose();
      gloveMat.dispose();
      opticGlassMat.dispose();
      redDotMat.dispose();
      darkLensMat.dispose();
      knuckleMat.dispose();
      fingerTipMat.dispose();
      watchDialMat.dispose();
      return true;
    },
    getMuzzleWorldPos(targetVec) {
      flashSprite.getWorldPosition(targetVec);
      return targetVec;
    },
    getEjectWorldPos(targetVec) {
      ejectMarker.getWorldPosition(targetVec);
      return targetVec;
    },
    update(dt, { moveSpeed, strafeInput = 0, grounded, isAds, isReloading, reloadProgress, isSliding = false, isSprinting = false, holdingBreath = false, swayAmp = 0.0022 }) {
      const activeProf = WEAPON_VIEW_PROFILES[activeWeapon] || WEAPON_VIEW_PROFILES.pulse;
      const decay = 1 - Math.exp(-(activeProf.kick.recovery || 17) * dt);
      kickZ += (0 - kickZ) * decay;
      kickPitch += (0 - kickPitch) * decay;
      kickRoll += (0 - kickRoll) * decay;
      boltKick += (0 - boltKick) * (1 - Math.exp(-26 * dt));
      pBolt.position.z = -0.04 + boltKick;
      piSlide.position.z = -0.14 + boltKick * 0.75;
      dipY += (0 - dipY) * (1 - Math.exp(-11 * dt));

      const swayDecay = 1 - Math.exp(-11 * dt);
      swayX += (0 - swayX) * swayDecay;
      swayY += (0 - swayY) * swayDecay;

      const vm = animCtrl.update(dt, { isReloading, isAds, isSliding, isSprinting, grounded, moveSpeed });
      const { adsBlend, slideBlend, sprintBlend, reloadBlend, airBlend } = vm;
      lastAdsBlend = adsBlend;

      breathPhase += dt * (isAds ? 1.25 : 1.85);
      const breathMult = isAds ? (holdingBreath ? 0.12 : 0.38) : 1.0;
      const breathX = Math.cos(breathPhase) * swayAmp * breathMult;
      const breathY = Math.sin(breathPhase * 2) * swayAmp * 0.85 * breathMult;

      if (grounded && moveSpeed > 0.5 && !isSliding) {
        bobPhase += dt * (7.2 + moveSpeed * 0.42);
      }
      const bobAmp = grounded && !isSliding ? Math.min(1, moveSpeed / 9) * (1 - adsBlend * 0.85) : 0;

      const bobX = Math.cos(bobPhase) * 0.011 * bobAmp;
      const bobY = Math.sin(bobPhase * 2) * 0.0085 * bobAmp;

      const swapEase = Math.sin(vm.swapProgress * Math.PI);
      const swapDip = swapEase * -0.12;
      const swapRoll = swapEase * -0.24;
      const swapPitch = swapEase * -0.16;
      const airFloatY = -airBlend * 0.024 * (1 - adsBlend * 0.6);
      const inspNorm = vm.inspectTimer > 0 ? Math.sin(vm.inspectProgress * Math.PI) : 0;
      const inspYaw = inspNorm * 0.65;
      const inspRoll = inspNorm * 0.48;
      const inspPitch = inspNorm * 0.16;

      const pulseAuthoredAds = activeWeapon === 'pulse' && weaponMixers.get('pulse')?.capabilities?.hasAuthoredOptics;
      const adsY = pulseAuthoredAds ? -0.068 : activeProf.adsY;
      const baseX = 0.21 * (1 - adsBlend) - 0.045 * slideBlend - 0.032 * sprintBlend - inspNorm * 0.08;
      const baseY = -0.205 * (1 - adsBlend) + adsY * adsBlend + dipY + airFloatY + swapDip - 0.038 * slideBlend - 0.028 * sprintBlend + inspNorm * 0.04;
      const baseZ = -0.42 + 0.095 * adsBlend + 0.024 * sprintBlend + inspNorm * 0.05;

      let reloadPitch = 0;
      let reloadRoll = 0;
      let reloadOffY = 0;
      let reloadOffZ = 0;
      let reloadMagDrop = 0;
      let reloadBoltOffset = 0;
      let leftHandOffX = 0;
      let leftHandOffY = 0;
      let leftHandOffZ = 0;
      if (isReloading) {
        const p = Math.max(0, Math.min(1, reloadProgress));
        if (activeWeapon === 'shotgun') {
          const shellWave = Math.sin(p * Math.PI * 6);
          const settle = p > 0.8 ? (1 - p) / 0.2 : 1;
          reloadPitch = (0.34 + Math.max(0, shellWave) * 0.09) * settle;
          reloadRoll = -0.62 * settle;
          reloadOffY = (-0.04 + Math.max(0, shellWave) * 0.024) * settle;
          reloadOffZ = p > 0.82 ? Math.sin(((p - 0.82) / 0.18) * Math.PI) * 0.065 : 0;
          reloadBoltOffset = reloadOffZ * 0.85;
          leftHandOffY = (-0.07 + Math.max(0, shellWave) * 0.05) * settle;
          leftHandOffZ = 0.12 * settle;
        } else if (activeWeapon === 'rail') {
          const boltPulse = p > 0.62 ? Math.sin(((p - 0.62) / 0.38) * Math.PI) : 0;
          const settle = p > 0.85 ? (1 - p) / 0.15 : 1;
          reloadPitch = (-0.28 * settle) + boltPulse * 0.16;
          reloadRoll = 0.36 * settle - boltPulse * 0.18;
          reloadOffY = -0.055 * settle;
          reloadOffZ = boltPulse * 0.052;
          reloadMagDrop = p < 0.62 ? -Math.sin((p / 0.62) * Math.PI) * 0.14 : 0;
          reloadBoltOffset = boltPulse * 0.06;
          rBoltHandle.rotation.z = Math.PI / 2.4 - boltPulse * 0.7;
          leftHandOffY = -0.09 * settle;
          leftHandOffZ = 0.14 * settle;
        } else if (activeWeapon === 'plasma') {
          const settle = p > 0.82 ? (1 - p) / 0.18 : 1;
          reloadPitch = -0.24 * settle;
          reloadRoll = 0.76 * settle;
          reloadOffY = -0.05 * settle;
          reloadMagDrop = -Math.sin(Math.min(1, p / 0.82) * Math.PI) * 0.14;
          plDrum.rotation.y += dt * 7.5;
          leftHandOffY = -0.08 * settle;
          leftHandOffZ = 0.11 * settle;
        } else if (activeWeapon === 'pistol') {
          const snap = p > 0.65 ? Math.sin(((p - 0.65) / 0.35) * Math.PI) : 0;
          const settle = p > 0.8 ? (1 - p) / 0.2 : 1;
          reloadPitch = -0.48 * settle + snap * 0.18;
          reloadRoll = 0.4 * settle;
          reloadOffY = -0.065 * settle;
          reloadOffZ = snap * 0.036;
          reloadMagDrop = p < 0.65 ? -Math.sin((p / 0.65) * Math.PI) * 0.15 : 0;
          reloadBoltOffset = snap * 0.048;
          piSlide.position.z = -0.14 + snap * 0.048;
          leftHandOffY = -0.1 * settle + snap * 0.075;
        } else if (p < 0.32) {
          const t = p / 0.32;
          const e = Math.sin(t * Math.PI * 0.5);
          reloadPitch = -0.38 * e;
          reloadRoll = 0.46 * e;
          reloadOffY = -0.045 * e;
          reloadMagDrop = -e * 0.16;
          pMag.position.y = -0.115 + reloadMagDrop;
          leftHandOffX = 0.014 * e;
          leftHandOffY = -0.13 * e;
          leftHandOffZ = 0.15 * e;
        } else if (p < 0.72) {
          const t = (p - 0.32) / 0.4;
          const slap = Math.sin(Math.min(1, Math.max(0, (t - 0.55) / 0.35)) * Math.PI);
          reloadPitch = -0.38 + slap * 0.1;
          reloadRoll = 0.46 - slap * 0.07;
          reloadOffY = -0.045 + slap * 0.03;
          reloadOffZ = -slap * 0.02;
          reloadMagDrop = -0.16 + Math.min(1, t * 1.4) * 0.16;
          pMag.position.y = -0.115 + reloadMagDrop;
          leftHandOffX = 0.014;
          leftHandOffY = -0.13 + Math.min(1, t * 1.4) * 0.09 + slap * 0.028;
          leftHandOffZ = 0.15;
        } else {
          const t = (p - 0.72) / 0.28;
          const rack = Math.sin(Math.min(1, t * 1.6) * Math.PI);
          const settle = 1 - t;
          reloadPitch = -0.38 * settle + rack * 0.09;
          reloadRoll = 0.46 * settle;
          reloadOffY = -0.045 * settle;
          reloadOffZ = rack * 0.04;
          reloadBoltOffset = rack * 0.055;
          pBolt.position.z = -0.04 + reloadBoltOffset;
          piSlide.position.z = -0.14 + rack * 0.042;
          pMag.position.y = -0.115;
          leftHandOffX = -0.01 * rack;
          leftHandOffY = 0.035 * rack - 0.02 * settle;
          leftHandOffZ = 0.12 * settle + 0.06 * rack;
        }
        lastReloadPitch = reloadPitch;
        lastReloadRoll = reloadRoll;
        lastReloadOffY = reloadOffY;
        lastReloadOffZ = reloadOffZ;
      } else {
        pMag.position.y = -0.115;
        rBoltHandle.rotation.z = Math.PI / 2.4;
        if (reloadBlend > 0.005) {

          reloadPitch = lastReloadPitch * reloadBlend;
          reloadRoll = lastReloadRoll * reloadBlend;
          reloadOffY = lastReloadOffY * reloadBlend;
          reloadOffZ = lastReloadOffZ * reloadBlend;
        }
      }
      const [restGripX, restGripY, restGripZ] = activeProf.leftHand.pos;
      const [restRightX, restRightY, restRightZ] = activeProf.rightHand.pos;
      const rightBoltReach = isReloading && activeWeapon === 'rail' && reloadProgress > 0.62
        ? Math.sin(((reloadProgress - 0.62) / 0.38) * Math.PI) * 0.032
        : 0;
      const handLerp = Math.min(1, dt * 16);
      leftGlove.position.x += (restGripX + leftHandOffX - leftGlove.position.x) * handLerp;
      leftGlove.position.y += (restGripY + leftHandOffY - leftGlove.position.y) * handLerp;
      leftGlove.position.z += (restGripZ + leftHandOffZ - leftGlove.position.z) * handLerp;
      rightGlove.position.x += (restRightX + rightBoltReach - rightGlove.position.x) * handLerp;
      rightGlove.position.y += (restRightY + rightBoltReach * 0.8 - rightGlove.position.y) * handLerp;
      rightGlove.position.z += (restRightZ - rightBoltReach * 0.6 - rightGlove.position.z) * handLerp;

      const activeLoaded = weaponMixers.get(activeWeapon);
      if (activeLoaded?.nodes) {
        if (activeLoaded.nodes.mag && typeof activeLoaded.nodes.mag.userData.baseY === 'number') {
          activeLoaded.nodes.mag.position.y = activeLoaded.nodes.mag.userData.baseY + reloadMagDrop;
        }
        if (activeLoaded.nodes.bolt && typeof activeLoaded.nodes.bolt.userData.baseZ === 'number') {
          activeLoaded.nodes.bolt.position.z = activeLoaded.nodes.bolt.userData.baseZ + boltKick + reloadBoltOffset;
        }
      }

      pivot.position.set(
        baseX + bobX + breathX + swayX * (1 - adsBlend * 0.85),
        baseY - bobY + breathY + swayY * (1 - adsBlend * 0.85) + reloadOffY,
        baseZ + kickZ + reloadOffZ
      );

      const strafeRoll = -strafeInput * 0.042 * (1 - adsBlend * 0.72);
      const slideRoll = slideBlend * 0.46;
      pivot.rotation.set(
        kickPitch + swapPitch + reloadPitch + inspPitch + swayY * 1.35 - sprintBlend * 0.14 - airBlend * 0.035,
        -swayX * 1.55 + slideBlend * 0.26 + sprintBlend * 0.34 + inspYaw,
        kickRoll + swapRoll + reloadRoll + inspRoll + strafeRoll + slideRoll + sprintBlend * 0.18
      );

      const activeRig = weaponMixers.get(activeWeapon);
      if (activeRig?.mixer) {
        activeRig.mixer.update(dt);
      }

      if (flashTimer > 0) {
        flashTimer = Math.max(0, flashTimer - dt);
        const f = flashTimer / 0.048;
        flashMat.opacity = f * 0.92;
        const s = (activeProf.muzzle.scale || 0.3) * (0.75 + f * 0.65);
        flashSprite.scale.set(s, s, 1);
        muzzleLight.intensity *= Math.exp(-32 * dt);
      } else {
        flashMat.opacity = 0;
        muzzleLight.intensity = 0;
      }
      if (smokeTimer > 0) {
        smokeTimer = Math.max(0, smokeTimer - dt);
        const sf = smokeTimer / 0.42;
        muzzleSmokeMat.opacity = sf * 0.38;
        const ss = 0.14 + (1 - sf) * 0.24;
        muzzleSmokeSprite.scale.set(ss, ss, 1);
        muzzleSmokeSprite.position.y += dt * 0.22;
      } else {
        muzzleSmokeMat.opacity = 0;
      }
    },
  };
}
