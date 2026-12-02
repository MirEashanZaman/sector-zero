import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ARENA_HALF, ARENA_BOXES, JUMP_PADS, PICKUP_SPAWNS } from '/shared/arena.js';
import {
  createAtmosphericEnvironment,
  createChainLinkMaterial,
  createConcreteFloorPBR,
  createPanelPBR,
} from './pbr-materials.js';

// Shared r187 glTF loader with DRACO + Meshopt decoders (threejs-gltf-loading Pattern 4)
let sharedGltfLoader = null;
export function getSharedGltfLoader() {
  if (!sharedGltfLoader) {
    sharedGltfLoader = new GLTFLoader()
      .setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG))
      .setMeshoptDecoder(MeshoptDecoder);
  }
  return sharedGltfLoader;
}

export async function loadAnimatedGltfClone(url) {
  const gltf = await getSharedGltfLoader().loadAsync(url);
  const root = SkeletonUtils.clone(gltf.scene);
  const mixer = new THREE.AnimationMixer(root);
  return { root, mixer, clips: gltf.animations };
}

export function buildArenaScene(scene, renderer) {
  // Procedural atmospheric sky dome + PMREM IBL
  createAtmosphericEnvironment(renderer, scene);
  scene.fog = new THREE.FogExp2(0x0d1528, 0.0105);

  // Lights: Hemisphere sky/ground fill + shadow-casting Sun + overhead stadium spots
  const hemi = new THREE.HemisphereLight(0x9bc4ff, 0x1a1e2e, 0.85);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe9d2, 2.9);
  sun.position.set(20, 36, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.near = 8;
  cam.far = 85;
  cam.left = -31;
  cam.right = 31;
  cam.top = 31;
  cam.bottom = -31;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.055; // > 1 texel (62/2048 = 0.030m) eliminates grazing-angle shadow jumping
  sun.shadow.radius = 2.0;
  scene.add(sun);

  // Cool & warm tactical zone bounce lights (non-shadow for 60+ FPS)
  const rimCyan = new THREE.PointLight(0x00e5ff, 42, 40, 1.5);
  rimCyan.position.set(-20, 8, -14);
  scene.add(rimCyan);

  const rimAmber = new THREE.PointLight(0xff8c2a, 42, 40, 1.5);
  rimAmber.position.set(20, 8, 14);
  scene.add(rimAmber);

  // PBR Concrete Floor
  const floorMat = createConcreteFloorPBR(14, 14);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2),
    floorMat
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.name = 'arena_floor';
  scene.add(floor);

  // PBR Architectural Materials
  const materials = {
    wall: createPanelPBR({ baseHex: '#1d2536', accentHex: '#0ea5e9', metalness: 0.42, roughness: 0.58 }),
    pillar: createPanelPBR({ baseHex: '#222b3d', accentHex: '#38bdf8', metalness: 0.55, roughness: 0.45 }),
    cover: createPanelPBR({ baseHex: '#283142', accentHex: '#f59e0b', metalness: 0.35, roughness: 0.62 }),
    platform: createPanelPBR({ baseHex: '#212b3b', accentHex: '#00f0ff', metalness: 0.65, roughness: 0.38 }),
    bridge: createPanelPBR({ baseHex: '#1f2937', accentHex: '#00f0ff', metalness: 0.72, roughness: 0.32 }),
    ramp: createPanelPBR({ baseHex: '#334155', accentHex: '#facc15', metalness: 0.5, roughness: 0.55 }),
  };

  const ribMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.5, metalness: 0.75 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.85 });
  const fenceMat = createChainLinkMaterial();

  const arenaGroup = new THREE.Group();
  arenaGroup.name = 'arena_geometry';

  for (const b of ARENA_BOXES) {
    const geom = new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]);
    const mesh = new THREE.Mesh(geom, materials[b.style] || materials.cover);
    mesh.position.set(b.center[0], b.center[1], b.center[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = b.id;
    arenaGroup.add(mesh);

    // Grounded architectural dressing (non-overlapping to prevent shadow/depth z-fighting)
    if (b.style === 'bridge' || b.style === 'platform') {
      const trimColor = b.style === 'bridge' ? 0x00f0ff : 0xffaa00;
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.14, 0.06, b.size[2] + 0.14),
        new THREE.MeshBasicMaterial({
          color: trimColor,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );
      trim.position.set(b.center[0], b.max[1] - 0.04, b.center[2]);
      arenaGroup.add(trim);

      // Steel guardrail + chain-link fencing on bridge outer edges (shoot-through look, clean depth)
      if (b.id.startsWith('bridge_')) {
        const railH = 0.85;
        for (const zSide of [-1, 1]) {
          const zPos = b.center[2] + zSide * (b.size[2] / 2 - 0.06);
          const fence = new THREE.Mesh(
            new THREE.PlaneGeometry(b.size[0] - 0.4, railH),
            fenceMat
          );
          fence.position.set(b.center[0], b.max[1] + railH / 2, zPos);
          arenaGroup.add(fence);

          const topBar = new THREE.Mesh(
            new THREE.BoxGeometry(b.size[0], 0.06, 0.06),
            railMat
          );
          topBar.position.set(b.center[0], b.max[1] + railH, zPos);
          arenaGroup.add(topBar);
        }
      }
    } else if (b.style === 'cover' && b.size[0] >= 3.0) {
      // Tactical steel cap resting cleanly on top of cover wall (no coplanar overlap)
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(b.size[0] + 0.12, 0.12, b.size[2] + 0.12),
        ribMat
      );
      cap.position.set(b.center[0], b.max[1] + 0.06, b.center[2]);
      cap.receiveShadow = true;
      arenaGroup.add(cap);
    } else if (b.style === 'pillar' && b.size[0] >= 4.0) {
      // Shipping-container style vertical steel ribs on corner bunkers
      const ribCount = 4;
      for (let r = 0; r < ribCount; r++) {
        const rx = b.min[0] + 0.7 + (r / (ribCount - 1)) * (b.size[0] - 1.4);
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, b.size[1] - 0.14, b.size[2] + 0.14),
          ribMat
        );
        rib.position.set(rx, b.center[1], b.center[2]);
        rib.receiveShadow = true;
        arenaGroup.add(rib);
      }
    }
  }

  // Overhead stadium floodlight trusses & soft volumetric light cones
  const trussMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.85 });
  const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.045,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const floodPositions = [
    [-22, 11.5, -22],
    [22, 11.5, -22],
    [-22, 11.5, 22],
    [22, 11.5, 22],
  ];
  for (const [fx, fy, fz] of floodPositions) {
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.55, fy, 0.55), trussMat);
    mast.position.set(fx * 1.15, fy / 2, fz * 1.15);
    arenaGroup.add(mast);

    const head = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 1.2), trussMat);
    head.position.set(fx, fy, fz);
    head.lookAt(0, 0, 0);
    arenaGroup.add(head);

    const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.4), lampGlowMat);
    panel.position.set(fx, fy - 0.15, fz);
    panel.lookAt(0, 0, 0);
    arenaGroup.add(panel);

    const cone = new THREE.Mesh(new THREE.ConeGeometry(5.5, 13, 14, 1, true), beamMat);
    cone.position.set(fx * 0.78, fy * 0.48, fz * 0.78);
    cone.lookAt(0, 0, 0);
    cone.rotateX(-Math.PI / 2);
    arenaGroup.add(cone);
  }

  // Distant industrial skyline silhouettes
  const skyMat = new THREE.MeshStandardMaterial({ color: 0x0d1424, roughness: 0.85, metalness: 0.25 });
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2;
    const dist = 50 + (i % 3) * 11;
    const h = 18 + ((i * 7) % 26);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(6.5, h, 6.5), skyMat);
    tower.position.set(Math.cos(angle) * dist, h / 2 - 2, Math.sin(angle) * dist);
    arenaGroup.add(tower);
  }

  scene.add(arenaGroup);

  // Drifting atmospheric dust motes
  const dustCount = 260;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * ARENA_HALF * 1.9;
    dustPos[i * 3 + 1] = 0.4 + Math.random() * 9.5;
    dustPos[i * 3 + 2] = (Math.random() - 0.5) * ARENA_HALF * 1.9;
  }
  const dustGeom = new THREE.BufferGeometry();
  dustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xcbd5e1,
    size: 0.085,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const dustPoints = new THREE.Points(dustGeom, dustMat);
  scene.add(dustPoints);

  // Jump Pads
  const padMeshes = [];
  const padBaseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.78 });
  const padRingMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });

  for (const pad of JUMP_PADS) {
    const g = new THREE.Group();
    g.position.set(pad.x, 0.05, pad.z);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(pad.radius, pad.radius * 1.1, 0.16, 20), padBaseMat);
    base.receiveShadow = true;
    g.add(base);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(pad.radius * 0.78, 0.09, 10, 24), padRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    g.add(ring);

    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(pad.radius * 0.45, 0.06, 8, 20), padRingMat);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 0.25;
    g.add(ring2);

    scene.add(g);
    padMeshes.push({ group: g, ring2 });
  }

  // Pickups
  const pickupMeshes = new Map();
  for (const pk of PICKUP_SPAWNS) {
    const g = new THREE.Group();
    g.position.set(pk.x, pk.y, pk.z);

    if (pk.type === 'health') {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x16a34a,
        emissiveIntensity: 0.9,
        roughness: 0.25,
      });
      const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 0.2), mat);
      const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.2), mat);
      g.add(bar1, bar2);
    } else {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 1.0,
        roughness: 0.2,
        metalness: 0.6,
      });
      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), mat);
      g.add(orb);
    }

    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.58, 20),
      new THREE.MeshBasicMaterial({
        color: pk.type === 'health' ? 0x22c55e : 0x38bdf8,
        side: THREE.DoubleSide,
      })
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = -0.78;
    g.add(baseRing);

    scene.add(g);
    pickupMeshes.set(pk.id, { group: g, baseY: pk.y });
  }

  return {
    update(time, dt, pickupStates) {
      dustPoints.rotation.y = time * 0.012;
      for (let i = 0; i < padMeshes.length; i++) {
        padMeshes[i].ring2.position.y = 0.22 + ((time * 1.4 + i * 0.3) % 1) * 0.55;
      }
      if (pickupStates) {
        for (const st of pickupStates) {
          const entry = pickupMeshes.get(st.id);
          if (!entry) continue;
          entry.group.visible = st.active;
          if (st.active) {
            entry.group.rotation.y = time * 2.2;
            entry.group.position.y = entry.baseY + Math.sin(time * 3.5) * 0.14;
          }
        }
      }
    },
  };
}

// ---------------- Articulated Tactical Operator Rig + AnimationMixer ----------------
function makeNameSprite(name, color) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);

  ctx.fillStyle = 'rgba(10, 14, 26, 0.75)';
  ctx.fillRect(16, 8, 224, 34);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 8, 224, 34);

  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(name, 128, 25);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.7, 0.42, 1);
  return sp;
}

function buildOperatorAnimationClips() {
  // 1. Idle breathing
  const idle = new THREE.AnimationClip('Idle', 1.6, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.8, 1.6], [0.91, 0.93, 0.91]),
    new THREE.NumberKeyframeTrack('Head.rotation[x]', [0, 0.8, 1.6], [0.02, -0.02, 0.02]),
    new THREE.NumberKeyframeTrack('ArmL.rotation[x]', [0, 0.8, 1.6], [-0.45, -0.48, -0.45]),
    new THREE.NumberKeyframeTrack('ArmR.rotation[x]', [0, 0.8, 1.6], [-0.55, -0.58, -0.55]),
  ]);

  // 2. Tactical sprint/run cycle
  const run = new THREE.AnimationClip('Run', 0.6, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.15, 0.3, 0.45, 0.6], [0.89, 0.96, 0.89, 0.96, 0.89]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 0.3, 0.6], [0.16, 0.18, 0.16]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.15, 0.3, 0.45, 0.6], [0.75, 0, -0.75, 0, 0.75]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.15, 0.3, 0.45, 0.6], [-0.75, 0, 0.75, 0, -0.75]),
    new THREE.NumberKeyframeTrack('ArmL.rotation[x]', [0, 0.3, 0.6], [-0.65, -0.42, -0.65]),
    new THREE.NumberKeyframeTrack('ArmR.rotation[x]', [0, 0.3, 0.6], [-0.52, -0.68, -0.52]),
  ]);

  // 3. Crouch stance
  const crouch = new THREE.AnimationClip('Crouch', 0.5, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.5], [0.54, 0.54]),
    new THREE.NumberKeyframeTrack('Torso.rotation[x]', [0, 0.5], [0.22, 0.22]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.5], [-0.85, -0.85]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.5], [-0.55, -0.55]),
  ]);

  // 4. Airborne jump pose
  const jump = new THREE.AnimationClip('Jump', 0.4, [
    new THREE.NumberKeyframeTrack('Pelvis.position[y]', [0, 0.4], [0.94, 0.94]),
    new THREE.NumberKeyframeTrack('LegL.rotation[x]', [0, 0.4], [-0.45, -0.45]),
    new THREE.NumberKeyframeTrack('LegR.rotation[x]', [0, 0.4], [0.35, 0.35]),
  ]);

  return { Idle: idle, Run: run, Crouch: crouch, Jump: jump };
}

const OPERATOR_CLIPS = buildOperatorAnimationClips();

export function createAvatarMesh(name, colorHex, characterId = 'vanguard') {
  const root = new THREE.Group();
  const color = new THREE.Color(colorHex || '#00f0ff');

  const isTitan = characterId === 'titan';
  const isSpectre = characterId === 'spectre';
  const isChrono = characterId === 'chrono';

  const bodyScaleW = isTitan ? 1.24 : isSpectre ? 0.86 : 1.0;
  const legScaleW = isTitan ? 1.22 : isSpectre ? 0.85 : 1.0;

  const undersuitMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.75, metalness: 0.2 });
  const armorMat = new THREE.MeshStandardMaterial({
    color: isTitan ? 0x333c4d : isSpectre ? 0x191d2b : isChrono ? 0x1e332f : 0x263147,
    roughness: isTitan ? 0.45 : 0.35,
    metalness: 0.65,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.8,
    roughness: 0.28,
    metalness: 0.35,
  });

  // Pelvis hierarchy (driven by AnimationMixer)
  const pelvis = new THREE.Group();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, 0.88, 0);
  root.add(pelvis);

  const waist = new THREE.Mesh(new THREE.BoxGeometry(0.42 * bodyScaleW, 0.16, 0.28 * bodyScaleW), undersuitMat);
  waist.castShadow = true;
  pelvis.add(waist);

  // Articulated Legs (pivoted at hip)
  function makeLeg(sideName, xOff) {
    const leg = new THREE.Group();
    leg.name = sideName;
    leg.position.set(xOff * bodyScaleW, -0.04, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.19 * legScaleW, 0.42, 0.21 * legScaleW), armorMat);
    thigh.position.set(0, -0.21, 0);
    thigh.castShadow = true;
    const knee = new THREE.Mesh(new THREE.BoxGeometry(0.21 * legScaleW, 0.12, 0.23 * legScaleW), accentMat);
    knee.position.set(0, -0.42, -0.02);
    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.17 * legScaleW, 0.38, 0.2 * legScaleW), undersuitMat);
    shin.position.set(0, -0.62, 0.01);
    shin.castShadow = true;
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.19 * legScaleW, 0.12, 0.3), armorMat);
    boot.position.set(0, -0.8, -0.04);
    boot.castShadow = true;
    leg.add(thigh, knee, shin, boot);
    return leg;
  }
  const legL = makeLeg('LegL', -0.15);
  const legR = makeLeg('LegR', 0.15);
  pelvis.add(legL, legR);

  // Upper Torso (class-distinct silhouette)
  const torso = new THREE.Group();
  torso.name = 'Torso';
  torso.position.set(0, 0.08, 0);
  pelvis.add(torso);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.54 * bodyScaleW, 0.54, 0.32 * bodyScaleW), armorMat);
  chest.position.set(0, 0.28, 0);
  chest.castShadow = true;

  if (isChrono) {
    // Circular shield reactor core on chest
    const ringCore = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.032, 8, 16), accentMat);
    ringCore.position.set(0, 0.32, -0.17);
    torso.add(ringCore);
  } else {
    const chestCore = new THREE.Mesh(new THREE.BoxGeometry(0.24 * bodyScaleW, 0.18, 0.35 * bodyScaleW), accentMat);
    chestCore.position.set(0, 0.32, 0);
    torso.add(chestCore);
  }

  const backpack = new THREE.Mesh(
    new THREE.BoxGeometry(isTitan ? 0.52 : 0.34, isTitan ? 0.44 : 0.38, isTitan ? 0.24 : 0.16),
    undersuitMat
  );
  backpack.position.set(0, 0.3, 0.22);
  backpack.castShadow = true;
  torso.add(chest, backpack);

  if (isTitan) {
    // Twin heavy thruster pods
    for (const sx of [-0.18, 0.18]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.34, 10), armorMat);
      pod.position.set(sx, 0.36, 0.29);
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 8), accentMat);
      vent.position.set(sx, 0.18, 0.29);
      torso.add(pod, vent);
    }
  } else if (isSpectre) {
    // Swept stealth wing-blades
    for (const sx of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.22), accentMat);
      fin.position.set(sx * 0.2, 0.46, 0.24);
      fin.rotation.set(-0.35, 0, sx * -0.25);
      torso.add(fin);
    }
  }

  // Head + Class-Specific Helmet
  const head = new THREE.Group();
  head.name = 'Head';
  head.position.set(0, 0.62, 0);

  if (isTitan) {
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.34, 12), armorMat);
    dome.position.set(0, 0.17, 0);
    dome.castShadow = true;
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 0.38), accentMat);
    slit.position.set(0, 0.19, -0.03);
    head.add(dome, slit);
  } else if (isSpectre) {
    const cowl = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.42, 6), armorMat);
    cowl.position.set(0, 0.18, 0);
    cowl.castShadow = true;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.06), accentMat);
    eyeL.position.set(-0.07, 0.17, -0.17);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.06), accentMat);
    eyeR.position.set(0.07, 0.17, -0.17);
    head.add(cowl, eyeL, eyeR);
  } else if (isChrono) {
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.32, 0.32), armorMat);
    helmet.position.set(0, 0.16, 0);
    helmet.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.34), accentMat);
    visor.position.set(0, 0.17, -0.02);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.024, 8, 20), accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.38, 0);
    head.add(helmet, visor, halo);
  } else {
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.34), armorMat);
    helmet.position.set(0, 0.16, 0);
    helmet.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.36), accentMat);
    visor.position.set(0, 0.18, -0.02);
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.28), undersuitMat);
    crest.position.set(0, 0.34, 0.02);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), accentMat);
    antenna.position.set(-0.18, 0.3, 0.06);
    head.add(helmet, visor, crest, antenna);
  }
  torso.add(head);

  // Arms + Weapon
  function makeArm(sideName, xOff, withGun) {
    const arm = new THREE.Group();
    arm.name = sideName;
    arm.position.set(xOff * bodyScaleW, 0.48, 0);
    const pauldronSize = isTitan ? 0.28 : isSpectre ? 0.15 : 0.2;
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(pauldronSize, pauldronSize, 0.24 * bodyScaleW), accentMat);
    pauldron.castShadow = true;
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.15 * legScaleW, 0.46, 0.16 * legScaleW), undersuitMat);
    sleeve.position.set(0, -0.24, -0.06);
    sleeve.castShadow = true;
    arm.add(pauldron, sleeve);
    if (withGun) {
      const gun = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.14, 0.72),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.85 })
      );
      gun.position.set(-0.04, -0.36, -0.36);
      gun.rotation.x = Math.PI * 0.18;
      gun.castShadow = true;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.5), accentMat);
      stripe.position.set(-0.04, -0.31, -0.38);
      stripe.rotation.x = Math.PI * 0.18;
      arm.add(gun, stripe);
    }
    return arm;
  }
  const armL = makeArm('ArmL', -0.36, false);
  const armR = makeArm('ArmR', 0.36, true);
  torso.add(armL, armR);

  // Nameplate + HP Bar
  const nameplate = makeNameSprite(name, colorHex);
  nameplate.position.set(0, 2.34, 0);
  const hpBg = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.1),
    new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
  );
  hpBg.position.set(0, 2.08, 0);
  const hpFill = new THREE.Mesh(
    new THREE.PlaneGeometry(0.91, 0.065),
    new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
  );
  hpFill.position.set(0, 2.08, 0.01);
  root.add(nameplate, hpBg, hpFill);

  // Three.js AnimationMixer per character instance (threejs-gltf-loading Pattern 3)
  const mixer = new THREE.AnimationMixer(root);
  const actions = {
    Idle: mixer.clipAction(OPERATOR_CLIPS.Idle),
    Run: mixer.clipAction(OPERATOR_CLIPS.Run),
    Crouch: mixer.clipAction(OPERATOR_CLIPS.Crouch),
    Jump: mixer.clipAction(OPERATOR_CLIPS.Jump),
  };
  let currentAction = actions.Idle;
  currentAction.play();

  function transitionTo(clipName, duration = 0.15) {
    const next = actions[clipName];
    if (!next || next === currentAction) return;
    next.reset().play();
    currentAction.crossFadeTo(next, duration, false);
    currentAction = next;
  }

  return {
    root,
    characterId,
    mixer,
    hpBg,
    hpFill,
    nameplate,
    setHealth(hp, shield, maxTotal = 150) {
      const ratio = Math.max(0, Math.min(1, (hp + shield) / Math.max(1, maxTotal)));
      hpFill.scale.x = Math.max(0.001, ratio);
      hpFill.position.x = -(1 - ratio) * 0.455;
      hpFill.material.color.setHex(ratio > 0.5 ? 0x22c55e : ratio > 0.25 ? 0xf59e0b : 0xef4444);
    },
    updateAnimation(dt, { speed, crouching, grounded, pitch }) {
      if (!grounded) transitionTo('Jump', 0.12);
      else if (crouching) transitionTo('Crouch', 0.14);
      else if (speed > 1.2) transitionTo('Run', 0.14);
      else transitionTo('Idle', 0.2);

      actions.Run.timeScale = Math.max(0.7, Math.min(1.6, speed / 7.5));
      mixer.update(dt);
      head.rotation.x = Math.max(-0.6, Math.min(0.6, pitch || 0));
    },
    faceCamera(camera) {
      hpBg.quaternion.copy(camera.quaternion);
      hpFill.quaternion.copy(camera.quaternion);
    },
  };
}
