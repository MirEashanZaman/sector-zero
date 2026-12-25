import * as THREE from 'three';
import {
  WEAPONS,
  WEAPON_ORDER,
  EQUIPMENT,
  applyAttachments,
  FireClock,
  sampleDiscSpread,
  computeAdsSensitivityScale,
} from '/shared/weapons.js';
import {
  AMMO_PICKUP_INTERACT_RADIUS,
  BOMB_SITES,
  PICKUP_SPAWNS,
  getActiveMapId,
  setActiveMap,
  PLAYER_EYE_HEIGHT,
  PLAYER_EYE_CROUCH,
  PLAYER_EYE_PRONE,
  PLAYER_HEIGHT,
  PLAYER_HEIGHT_CROUCH,
  PLAYER_HEIGHT_PRONE,
  JUMP_PADS,
  canVaultCover,
  getSurfaceMaterialAt,
  raycastArena,
  resolvePlayerCollisions,
} from '/shared/arena.js';
import { CHARACTER_ORDER, getCharacter } from '/shared/characters.js';
import { OPERATOR_SKINS, OPERATOR_SKIN_ORDER, WEAPON_CAMOS, WEAPON_CAMO_ORDER } from '/shared/cosmetics.js';
import { buildArenaScene, createAvatarMesh } from './arena-view.js';
import { getAnimationTelemetry } from './animation-controller.js';
import {
  INTRO_CONFIG,
  createLoadingManager,
  createIntroController,
  getIntroMode,
  setIntroMode,
} from './intro-loader.js';
import { ASSET_VERSION, initKtx2Support, getTexturePipelineTelemetry } from './asset-pipeline.js';
import { createViewmodelRig } from './viewmodel.js';
import { TraumaShake, RecoilOffset, ArenaVFX } from './game-feel.js';
import { HUDController } from './hud.js';
import { sound } from './audio.js';
import {
  QUALITY_BUDGETS,
  resolveEffectiveQuality,
  computeIntelligentPixelRatio,
  shouldWarnManualOverride,
  shouldRebuildArenaForTierChange,
} from '/shared/device-tiers.js';
import { encodeMovePacket, decodeReconcilePacket } from '/shared/net-protocol.js';
import { WEAPON_UNLOCK_LEVELS } from '/shared/weapons.js';
import {
  InputManager,
  requestMobileFullscreenLandscape,
  detectHardwareTier,
} from './input-manager.js';
import { TouchLayoutManager } from './touch-layout.js';
import { MinimapRadar } from './minimap.js';

const canvas = document.getElementById('game-canvas');
const isUltraLowBoot =
  (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 4) <= 2;
const isLowRamDevice =
  isUltraLowBoot || (navigator.deviceMemory || 4) <= 4 || (navigator.hardwareConcurrency || 4) <= 4;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isLowRamDevice,
  stencil: false,
  preserveDrawingBuffer: false,
  precision: isUltraLowBoot ? 'mediump' : 'highp',
  powerPreference: isLowRamDevice ? 'low-power' : 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isUltraLowBoot ? 0.5 : isLowRamDevice ? 0.65 : 1.0));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
initKtx2Support(renderer);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.14, 240);
camera.rotation.order = 'YXZ';
scene.add(camera);

let composer = null;
let postFxLoading = false;
let gtaoPass = null;
let gtaoModule = null;
let gtaoLoading = false;
let bloomPass = null;
let filmicGradePass = null;
let gtaoDesired = false;
let contextLost = false;

function disposeGtaoPass() {
  if (!gtaoPass) return;
  if (composer) composer.removePass(gtaoPass);
  gtaoPass.dispose?.();
  gtaoPass = null;
}

function syncGtaoPass() {
  if (!gtaoDesired) {
    disposeGtaoPass();
    return;
  }
  if (!composer) return;
  if (gtaoPass) {
    if (!composer.passes.includes(gtaoPass)) {
      composer.insertPass(gtaoPass, 1);
    }
    gtaoPass.enabled = true;
    return;
  }
  if (gtaoModule) {
    const { GTAOPass } = gtaoModule;
    const nextGtao = new GTAOPass(scene, camera, Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5));
    nextGtao.output = GTAOPass.OUTPUT.Default;
    nextGtao.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.4,
      thickness: 1.0,
      scale: 1.1,
      samples: 8,
    });
    nextGtao.blendIntensity = 0.58;
    nextGtao.enabled = true;
    gtaoPass = nextGtao;
    composer.insertPass(gtaoPass, 1);
    return;
  }
  if (gtaoLoading) return;
  gtaoLoading = true;
  import('three/addons/postprocessing/GTAOPass.js')
    .then((mod) => {
      gtaoLoading = false;
      gtaoModule = mod;
      syncGtaoPass();
    })
    .catch(() => {
      gtaoLoading = false;
    });
}

function ensurePostFx() {
  if (composer || postFxLoading) return;
  postFxLoading = true;
  Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
    import('three/addons/postprocessing/ShaderPass.js'),
    import('three/addons/postprocessing/OutputPass.js'),
  ])
    .then(([ecMod, rpMod, bloomMod, spMod, opMod]) => {
      postFxLoading = false;
      if (composer) return;
      const { EffectComposer } = ecMod;
      const { RenderPass } = rpMod;
      const { UnrealBloomPass } = bloomMod;
      const { ShaderPass } = spMod;
      const { OutputPass } = opMod;

      const nextComposer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);

      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5)),
        0.16,
        0.34,
        1.05
      );

      filmicGradePass = new ShaderPass({
        uniforms: {
          tDiffuse: { value: null },
          uTime: { value: 0 },
          uChromatic: { value: 0 },
        },
        vertexShader: `
      precision highp float;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
        fragmentShader: `
      precision highp float;
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uChromatic;
      varying vec2 vUv;

      float rand(vec2 co) {
        return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
      }

      void main() {
        vec2 centered = vUv - 0.5;
        float dist = length(centered);
        vec2 offset = centered * (0.0018 + uChromatic * 0.011);
        float r = texture2D(tDiffuse, clamp(vUv + offset, 0.001, 0.999)).r;
        float g = texture2D(tDiffuse, vUv).g;
        float b = texture2D(tDiffuse, clamp(vUv - offset, 0.001, 0.999)).b;
        vec3 col = vec3(r, g, b);

        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, 0.92);
        col = col * vec3(1.01, 1.0, 0.985);

        float vig = smoothstep(0.94, 0.36, dist);
        col *= mix(0.8, 1.0, vig);

        float grain = (rand(vUv * 512.0 + fract(uTime)) - 0.5) * 0.014;
        col += grain;

        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
      });

      const outputPass = new OutputPass();
      nextComposer.addPass(renderPass);
      nextComposer.addPass(bloomPass);
      nextComposer.addPass(filmicGradePass);
      nextComposer.addPass(outputPass);
      nextComposer.setSize(window.innerWidth, window.innerHeight);
      composer = nextComposer;
      syncGtaoPass();
    })
    .catch(() => {
      postFxLoading = false;
    });
}

function resizePostFx() {
  if (!composer) return;
  composer.setSize(window.innerWidth, window.innerHeight);
  if (gtaoPass) gtaoPass.setSize(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5));
  bloomPass.setSize(Math.floor(window.innerWidth * 0.5), Math.floor(window.innerHeight * 0.5));
}

function renderFrame() {
  renderer.info.autoReset = false;
  renderer.info.reset();
  if (settings.bloomEnabled || gtaoDesired) {
    ensurePostFx();
    if (composer) {
      if (gtaoPass) gtaoPass.enabled = gtaoDesired;
      filmicGradePass.uniforms.uTime.value = elapsed;
      filmicGradePass.uniforms.uChromatic.value = Math.min(1, shake.trauma * 1.1);
      composer.render();
      return;
    }
  }
  renderer.render(scene, camera);
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
});

canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  applyQualityPreset(settings.quality);
});

Object.assign(window, { renderer, scene, sound });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const effective = resolveEffectiveQuality(settings.quality, detectedTier);
  const resPolicy = computeIntelligentPixelRatio({
    effectiveTier: effective,
    detectedTier,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
  dynScaleMax = resPolicy.max;
  dynScaleMin = resPolicy.min;
  if (autoLevel === 0) {
    dynScale = resPolicy.target;
    renderer.setPixelRatio(dynScale);
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizePostFx();
});

const detectedTier = detectHardwareTier(renderer.getContext());
let savedQuality = 'auto';
try {
  const stored = localStorage.getItem('sz_quality_v1');
  if (stored && ['auto', 'ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic'].includes(stored)) savedQuality = stored;
} catch {}
const initialEffectiveTier = resolveEffectiveQuality(savedQuality, detectedTier);
let activeArenaTier = initialEffectiveTier;
sound.setLowMemoryMode(initialEffectiveTier === 'ultra_low');

let arenaView = buildArenaScene(scene, renderer, initialEffectiveTier);
const brokenDestructibles = new Set();
function rebuildArenaForCurrentMap(tierOverride = null) {
  const eff = tierOverride || resolveEffectiveQuality(settings.quality, detectedTier);
  arenaView.dispose?.();
  vfx.clearTransient?.();
  sound.stopTransient?.();
  activeArenaTier = eff;
  arenaView = buildArenaScene(scene, renderer, eff);
  arenaView.syncBrokenDestructibles?.(Array.from(brokenDestructibles));
}
function ensureMapBuilt(mapId) {
  if (!mapId || mapId === getActiveMapId()) return;
  brokenDestructibles.clear();
  setActiveMap(mapId);
  rebuildArenaForCurrentMap();
  sound.setMapAmbience(mapId);
  applyQualityPreset(settings.quality);
}
const viewmodel = createViewmodelRig(camera);
const vfx = new ArenaVFX(scene);
const shake = new TraumaShake();
const recoil = new RecoilOffset();
const hud = new HUDController();
const fireClock = new FireClock();

const prefersReducedMotion =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

const settings = {
  sensitivity: 0.0022,
  baseFov: 78,
  shakeStrength: prefersReducedMotion ? 0.35 : 1.0,
  reduceFlashing: prefersReducedMotion,
  bloomEnabled: false,
  subtitlesEnabled: true,
  telemetryEnabled: true,
  quality: savedQuality,
};
try {
  const storedTel = localStorage.getItem('sz_telemetry_opt_v1');
  if (storedTel === '0') settings.telemetryEnabled = false;
} catch {}

let matchStartAtMs = 0;
let matchRespawnCount = 0;
function sendBetaTelemetry(eventType, extra = {}) {
  if (!settings.telemetryEnabled) return;
  try {
    const durationSec = matchStartAtMs > 0 ? Math.max(0, Math.round((Date.now() - matchStartAtMs) / 1000)) : 0;
    fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        eventType,
        mapId: getActiveMapId(),
        weaponId: player.weaponId || 'pulse',
        durationSec,
        avgFps: fpsAccum > 0 && fpsFrames > 0 ? +(fpsFrames / fpsAccum).toFixed(1) : null,
        latencyMs: Math.round(latencyMs * 2),
        respawns: matchRespawnCount,
        qualityTier: settings.quality || 'auto',
        ...extra,
      }),
    }).catch(() => {});
  } catch {}
}

const optTelemetryEl = document.getElementById('opt-telemetry');
if (optTelemetryEl) {
  optTelemetryEl.checked = settings.telemetryEnabled;
  optTelemetryEl.addEventListener('change', () => {
    settings.telemetryEnabled = optTelemetryEl.checked;
    try { localStorage.setItem('sz_telemetry_opt_v1', settings.telemetryEnabled ? '1' : '0'); } catch {}
  });
}

const fbBox = document.getElementById('beta-feedback-box');
const fbDismissBtn = document.getElementById('btn-fb-dismiss');
const fbSubmitBtn = document.getElementById('btn-fb-submit');
const fbStatusEl = document.getElementById('fb-status');
fbDismissBtn?.addEventListener('click', () => {
  if (fbBox) fbBox.style.display = 'none';
});
fbSubmitBtn?.addEventListener('click', async () => {
  const overallRating = Number(document.getElementById('fb-overall')?.value || 4);
  const perfVal = document.getElementById('fb-perf')?.value;
  const netVal = document.getElementById('fb-net')?.value;
  const commentEl = document.getElementById('fb-comment');
  const comment = String(commentEl?.value || '').trim().slice(0, 500);
  if (fbSubmitBtn) fbSubmitBtn.disabled = true;
  if (fbStatusEl) fbStatusEl.textContent = 'Sending...';
  try {
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        overallRating,
        perfRating: perfVal ? Number(perfVal) : null,
        netRating: netVal ? Number(netVal) : null,
        mapId: getActiveMapId(),
        comment,
      }),
    });
    if (res.ok) {
      if (fbStatusEl) fbStatusEl.textContent = 'FEEDBACK SENT — THANK YOU';
      if (commentEl) commentEl.value = '';
    } else {
      if (fbStatusEl) fbStatusEl.textContent = 'Could not submit right now.';
      if (fbSubmitBtn) fbSubmitBtn.disabled = false;
    }
  } catch {
    if (fbStatusEl) fbStatusEl.textContent = 'Offline — feedback not sent.';
    if (fbSubmitBtn) fbSubmitBtn.disabled = false;
  }
});

function applyQualityPreset(level) {
  settings.quality = level;
  autoLevel = 0;
  goodWindows = 0;
  qualityCooldown = 3;
  const effective = resolveEffectiveQuality(level, detectedTier);
  if (shouldRebuildArenaForTierChange(activeArenaTier, effective)) {
    rebuildArenaForCurrentMap(effective);
  }
  const budget = QUALITY_BUDGETS[effective] || QUALITY_BUDGETS.medium;
  const maxGpuTex = renderer.capabilities.maxTextureSize || 2048;
  const resPolicy = computeIntelligentPixelRatio({
    effectiveTier: effective,
    detectedTier,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
  dynScaleMax = resPolicy.max;
  dynScaleMin = resPolicy.min;
  dynScale = resPolicy.target;
  renderer.setPixelRatio(dynScale);
  renderer.shadowMap.enabled = budget.shadows;
  if (budget.shadows) arenaView.setShadowMapSize(Math.min(maxGpuTex, budget.shadowMapSize));
  arenaView.setShadowEnabled(budget.shadows);
  arenaView.setIblEnabled(budget.ibl);
  arenaView.setDustVisible(budget.dust);
  gtaoDesired = budget.gtao;
  syncGtaoPass();
  settings.bloomEnabled = budget.bloom;
  camera.far = budget.cameraFar;
  vfx.setQualityScale(budget.vfxScale);
  camera.updateProjectionMatrix();
  if (hud.el.bloomCheck) hud.el.bloomCheck.checked = settings.bloomEnabled;
  if (hud.el.shadowsCheck) hud.el.shadowsCheck.checked = budget.shadows;
  if (hud.el.aoCheck) hud.el.aoCheck.checked = budget.gtao;
  if (hud.el.resScaleSlider) {
    const pct = Math.max(50, Math.min(150, Math.round(dynScale * 100)));
    hud.el.resScaleSlider.value = String(pct);
    if (hud.el.resScaleVal) hud.el.resScaleVal.textContent = `${pct}%`;
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizePostFx();
}

let dynScaleMax = Math.min(window.devicePixelRatio, 1.0);
let dynScaleMin = 0.62;
let dynScale = dynScaleMax;
let fpsFrames = 0;
let fpsAccum = 0;
let displayHz = 60;
let autoLevel = 0;
let qualityCooldown = 0;
let goodWindows = 0;
let lastFps = 0;

function applyAutoLevel(level) {
  if (settings.quality !== 'auto') return;
  if (level === autoLevel) return;
  autoLevel = level;
  qualityCooldown = 3;
  const effective = settings.quality === 'auto' ? detectedTier : settings.quality;
  if (effective === 'ultra_low') {
    const ultraSteps = [0.5, 0.45, 0.41, 0.38];
    setDynScale(ultraSteps[Math.min(3, level)]);
    vfx.setQualityScale(level >= 2 ? 0.18 : 0.22);
    return;
  }
  if (effective === 'low') {
    const lowSteps = [0.65, 0.58, 0.52, 0.46];
    setDynScale(lowSteps[Math.min(3, level)]);
    vfx.setQualityScale(level >= 2 ? 0.3 : 0.4);
    return;
  }
  const budget = QUALITY_BUDGETS[effective] || QUALITY_BUDGETS.medium;
  const wantPostFx = level === 0;
  const wantShadows = level < 2 && budget.shadows;
  const wantDust = level < 2 && budget.dust;
  const wantIbl = level < 3 && budget.ibl;

  gtaoDesired = wantPostFx && budget.gtao;
  syncGtaoPass();
  settings.bloomEnabled = wantPostFx && budget.bloom;
  if (hud.el.bloomCheck) hud.el.bloomCheck.checked = settings.bloomEnabled;

  if (renderer.shadowMap.enabled !== wantShadows) {
    renderer.shadowMap.enabled = wantShadows;
    arenaView.setShadowEnabled(wantShadows);
  }
  arenaView.setDustVisible(wantDust);
  arenaView.setIblEnabled(wantIbl);

  const nextFar = level >= 3 ? Math.min(budget.cameraFar, 135) : budget.cameraFar;
  if (camera.far !== nextFar) {
    camera.far = nextFar;
    camera.updateProjectionMatrix();
  }

  vfx.setQualityScale(level >= 3 ? 0.4 : level === 2 ? 0.55 : level === 1 ? 0.75 : budget.vfxScale);

  const resPolicy = computeIntelligentPixelRatio({
    effectiveTier: effective,
    detectedTier,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
  const nextScale =
    level >= 3
      ? Math.max(0.48, Number((dynScaleMin - 0.1).toFixed(2)))
      : level === 2
        ? Math.min(dynScale, Math.max(dynScaleMin, 0.75))
        : resPolicy.target;
  if (Math.abs(nextScale - dynScale) > 0.01) {
    setDynScale(nextScale);
  }
}

function setDynScale(next) {
  dynScale = next;
  renderer.setPixelRatio(dynScale);
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizePostFx();
}

window.__szQuality = () => {
  const gl = renderer.getContext();
  let gpuRenderer = 'unknown';
  try {
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (ext) gpuRenderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || 'unknown');
  } catch {}
  const effectiveTier = resolveEffectiveQuality(settings.quality, detectedTier);
  const propStats = arenaView.getLoadedPropStats ? arenaView.getLoadedPropStats() : { tier: activeArenaTier, propInstances: 0, loadedPropNames: [] };
  const animTelemetry = getAnimationTelemetry();
  const audioTelemetry = sound.getAudioTelemetry ? sound.getAudioTelemetry() : { activeVoices: 0, throttledEvents: 0 };
  const particleStats = vfx.getParticleStats ? vfx.getParticleStats() : { activeParticles: 0 };
  return {
    displayHz,
    autoLevel,
    dynScale,
    activeMixers: animTelemetry.activeMixers,
    activeAnimActions: animTelemetry.activeActions,
    activeAudioVoices: audioTelemetry.activeVoices,
    activeParticles: particleStats.activeParticles,
    wsConnected,
    detectedTier,
    pixelRatio: renderer.getPixelRatio(),
    internalWidth: Math.round(window.innerWidth * renderer.getPixelRatio()),
    internalHeight: Math.round(window.innerHeight * renderer.getPixelRatio()),
    telemetryEnabled: Boolean(settings.telemetryEnabled),
    fps: Math.round(lastFps),
    quality: settings.quality,
    detectedTier,
    effectiveTier,
    gpuRenderer,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    bloomEnabled: Boolean(settings.bloomEnabled),
    gtaoDesired: Boolean(gtaoDesired),
    gtaoAllocated: Boolean(gtaoPass),
    shadowsEnabled: Boolean(renderer.shadowMap.enabled),
    shadowSpan: arenaView?.shadowSpan ?? null,
    ktx2Ready: getTexturePipelineTelemetry().ktx2Ready,
    composerPasses: composer ? composer.passes.map((p) => p.constructor?.name || 'Pass') : [],
    sceneReady: Boolean(arenaView.isSceneReady?.()) && (!(settings.bloomEnabled || gtaoDesired) || Boolean(composer)),
    assetVersion: ASSET_VERSION,
    ...propStats,
  };
};

const inputManager = new InputManager();
const touchLayout = new TouchLayoutManager();
touchLayout.onCloudSave = (controls) => {
  const callsign = (hud.el.nameInput?.value || player.name || 'STRIKER').trim();
  fetch('/api/profile/hud', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callsign, hudLayout: controls }),
  }).catch(() => {});
};

let currentProfileChallenges = [];
let uavReadyState = false;
let tutorialStep = -1;
const killCamState = {
  active: false,
  elapsed: 0,
  duration: 1.85,
  killerId: null,
  killerName: '',
  weapon: 'pulse',
  headshot: false,
  damage: 0,
  killerPos: null,
  victimPos: null,
  trail: [],
  respawnLeft: 0,
};
let spectateTargetId = null;
const spectateCamPos = new THREE.Vector3();
const spectateCamGoal = new THREE.Vector3();
let spectateCamReady = false;
let myMapVote = null;
let matchEndCountdownLeft = 0;

function getAliveSpectateTargets() {
  const sameTeam = [];
  const others = [];
  for (const [id, entry] of remoteAvatars.entries()) {
    if (!entry.alive) continue;
    if (player.team && entry.team === player.team) sameTeam.push(id);
    else others.push(id);
  }
  return sameTeam.length > 0 ? sameTeam : others;
}

function cycleSpectateTarget(dir = 1) {
  const list = getAliveSpectateTargets();
  if (list.length === 0) {
    spectateTargetId = null;
    return null;
  }
  const idx = list.indexOf(spectateTargetId);
  const nextIdx = idx === -1 ? 0 : (idx + dir + list.length) % list.length;
  spectateTargetId = list[nextIdx];
  return spectateTargetId;
}

function skipKillCam() {
  killCamState.active = false;
  spectateCamReady = false;
  cycleSpectateTarget(1);
}
const TUTORIAL_PROMPTS = [
  'TRAINING 1/4: MOVE WITH W A S D OR JOYSTICK',
  'TRAINING 2/4: AIM DOWN SIGHTS WITH RIGHT-CLICK OR ADS',
  'TRAINING 3/4: FIRE WEAPON WITH LEFT-CLICK OR FIRE',
  'TRAINING 4/4: RELOAD WITH [R] OR RLD BUTTON',
];

function advanceTutorial(expectedStep) {
  if (tutorialStep !== expectedStep) return;
  tutorialStep += 1;
  if (tutorialStep >= TUTORIAL_PROMPTS.length) {
    tutorialStep = -1;
    hud.setTutorialPrompt('');
    try {
      localStorage.setItem('sz_tutorial_done_v1', '1');
    } catch {}
    hud.showSubtitle('TRAINING COMPLETE — READY FOR COMBAT', settings.subtitlesEnabled, 2600);
    return;
  }
  hud.setTutorialPrompt(TUTORIAL_PROMPTS[tutorialStep]);
}

function startTutorial() {
  tutorialStep = 0;
  hud.setTutorialPrompt(TUTORIAL_PROMPTS[0]);
}

const wsAuthTokensByCallsign = new Map();

function syncPlayerProfile(callsign) {
  const clean = (callsign || 'STRIKER').trim() || 'STRIKER';
  fetch('/api/profile/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callsign: clean }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((res) => {
      if (res && res.ok && res.profile) {
        if (typeof res.authToken === 'string' && res.authToken) {
          wsAuthTokensByCallsign.set(clean.toUpperCase(), res.authToken);
          if (res.profile.callsign) {
            wsAuthTokensByCallsign.set(String(res.profile.callsign).toUpperCase(), res.authToken);
          }
        }
        currentProfileChallenges = res.profile.challenges || [];
        hud.updateProfileStats(res.profile);
        hud.updateWeaponUnlocks(res.profile.level, WEAPON_UNLOCK_LEVELS);
        hud.updateCosmeticUnlocks(res.profile.level || 1, OPERATOR_SKINS, OPERATOR_SKIN_ORDER, WEAPON_CAMOS, WEAPON_CAMO_ORDER);
        if (res.profile.skinId && hud.el.skinSelect) {
          selectedSkinId = res.profile.skinId;
          hud.el.skinSelect.value = selectedSkinId;
          viewmodel.setOperatorSkin(selectedSkinId);
        }
        if (res.profile.camoId && hud.el.camoSelect) {
          selectedCamoId = res.profile.camoId;
          hud.el.camoSelect.value = selectedCamoId;
          viewmodel.setWeaponCamo(selectedCamoId);
        }
        if (res.profile.hudLayout) {
          touchLayout.syncFromCloud(res.profile.hudLayout);
        }
      }
    })
    .catch(() => {});
}

const urlRoom = new URLSearchParams(window.location.search).get('room');
if (urlRoom && hud.el.roomCodeInput) {
  hud.el.roomCodeInput.value = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'PUBLIC';
}
hud.el.btnNewRoom?.addEventListener('click', () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  if (hud.el.roomCodeInput) hud.el.roomCodeInput.value = code;
});
hud.el.btnCopyInvite?.addEventListener('click', () => {
  const code = (hud.el.roomCodeInput?.value || 'PUBLIC').trim().toUpperCase() || 'PUBLIC';
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
  navigator.clipboard?.writeText(inviteUrl).catch(() => {});
  if (hud.el.btnCopyInvite) {
    hud.el.btnCopyInvite.textContent = 'COPIED';
    setTimeout(() => {
      if (hud.el.btnCopyInvite) hud.el.btnCopyInvite.textContent = 'INVITE';
    }, 1500);
  }
});
hud.el.nameInput?.addEventListener('change', () => {
  syncPlayerProfile(hud.el.nameInput.value);
});
syncPlayerProfile(hud.el.nameInput?.value || 'STRIKER');

const minimap = new MinimapRadar(hud.el.minimapCanvas);
let minimapAccum = 0;
let indoorCheckAccum = 0;
if (hud.el.qualitySelect) hud.el.qualitySelect.value = savedQuality;
applyQualityPreset(savedQuality);
if (initialEffectiveTier !== 'low') {
  try {
    renderer.compile(scene, camera);
  } catch {}
}

const player = {
  id: null,
  name: 'PILOT',
  characterId: 'vanguard',
  color: '#00f0ff',
  x: 0,
  y: 0.1,
  z: 22,
  vx: 0,
  vy: 0,
  vz: 0,
  yaw: 0,
  pitch: 0,
  hp: 100,
  maxHp: 100,
  shield: 50,
  maxShield: 50,
  alive: true,
  grounded: false,
  crouching: false,
  prone: false,
  lean: 0,
  team: 'alpha',
  mode: 'tdm',
  attachments: { optic: 'reddot', muzzle: 'none', underbarrel: 'grip', mag: 'standard' },
  loadout: { primary: 'pulse', secondary: 'pistol' },
  equip: { frag: 2, smoke: 1, flash: 1 },
  eyeHeight: PLAYER_EYE_HEIGHT,
  landDip: 0,
  slideTimer: 0,
  slideCooldown: 0,
  stepDist: 0,
  coyoteTimer: 0,
  jumpBuffer: 0,
  dashCharge: 1.0,
  dashFovBoost: 0,
  weaponId: 'pulse',
  ammo: Object.fromEntries(WEAPON_ORDER.map((wid) => [wid, WEAPONS[wid].magSize])),
  reserveAmmo: Object.fromEntries(WEAPON_ORDER.map((wid) => [wid, WEAPONS[wid].magSize * 4])),
  reloading: false,
  reloadTimer: 0,
  reloadDuration: 1,
  isAds: false,
  thirdPerson: false,
  kills: 0,
  deaths: 0,
  maxKills: 15,
};

let selfAvatar = null;
const remoteAvatars = new Map();
const projectileMeshes = new Map();
const grenadeMeshes = new Map();
const SHARED_GRENADE_GEOM = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 8);
const SHARED_GRENADE_MATERIALS = {
  frag: new THREE.MeshStandardMaterial({ color: 0x3b4534, roughness: 0.55, metalness: 0.4 }),
  smoke: new THREE.MeshStandardMaterial({ color: 0x6b7268, roughness: 0.55, metalness: 0.4 }),
  flash: new THREE.MeshStandardMaterial({ color: 0xb8b8be, roughness: 0.55, metalness: 0.4 }),
};
const SHARED_PROJ_GEOM = new THREE.CapsuleGeometry(0.065, 0.14, 6, 10);
const SHARED_PROJ_MAT = new THREE.MeshStandardMaterial({ color: 0x4b4e38, roughness: 0.55, metalness: 0.45 });
const supplyDropMeshes = new Map();
let supplyReadyState = false;
let overdriveUntilMs = 0;
let selectedSkinId = 'standard';
let selectedCamoId = 'matte_black';
try {
  selectedSkinId = localStorage.getItem('sz_skin_v1') || 'standard';
  selectedCamoId = localStorage.getItem('sz_camo_v1') || 'matte_black';
} catch {}

function buildSupplyCrateMesh() {
  const g = new THREE.Group();
  const crate = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 0.8, 1.1),
    new THREE.MeshStandardMaterial({ color: 0x4b5a3a, roughness: 0.7, metalness: 0.2 })
  );
  crate.position.y = 0.4;
  crate.castShadow = true;
  crate.receiveShadow = true;
  const band = new THREE.Mesh(
    new THREE.BoxGeometry(1.14, 0.12, 1.14),
    new THREE.MeshStandardMaterial({ color: 0xd8a354, roughness: 0.5, metalness: 0.4 })
  );
  band.position.y = 0.4;
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 6, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff4b2b, transparent: true, opacity: 0.35, depthWrite: false })
  );
  beacon.position.y = 3.6;
  const chute = new THREE.Mesh(
    new THREE.SphereGeometry(1.4, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x8a8f78, roughness: 0.9, side: THREE.DoubleSide })
  );
  chute.position.y = 3.0;
  g.add(crate, band, beacon, chute);
  g.userData = { beacon, chute };
  return g;
}
let latestPickupStates = null;
let nearbyAmmoPickup = null;
let lastAmmoInteractAt = 0;
let latestStateMsg = null;
let latestRoomRoster = null;
const REMOTE_INTERP_DELAY_MS = 100;
const REMOTE_SNAP_BUF_MAX = 8;
let fragCookStart = 0;

function getActiveWeapon(id = player.weaponId) {
  return applyAttachments(WEAPONS[id] || WEAPONS.pulse, player.attachments);
}

function throwGrenade(kind, cookedSec = 0) {
  if (!matchActive || !player.alive) return;
  if (!player.equip[kind] || player.equip[kind] <= 0) return;
  player.equip[kind] -= 1;
  const origin = [player.x, player.y + player.eyeHeight - 0.1, player.z];
  const cp = Math.cos(player.pitch);
  const dir = [-Math.sin(player.yaw) * cp, Math.sin(player.pitch) + 0.14, -Math.cos(player.yaw) * cp];
  wsSend({ type: 'throw_grenade', kind, origin, dir, cookedSec });
  hud.updateTacticalStatus(player.prone ? 'prone' : player.crouching ? 'crouch' : 'stand', player.equip);
}

const keys = new Set();
let mouseDown = false;
let pointerLocked = false;
let matchActive = false;

const prefersTouchInput = window.matchMedia?.('(pointer: coarse)').matches ?? false;
let isTouchDevice = prefersTouchInput;
let touchMoveX = 0;
let touchMoveY = 0;
let touchCrouch = false;
if (isTouchDevice) {
  document.body.classList.add('touch-device');
}

function setInputMode(touch) {
  if (touch === isTouchDevice) return;
  isTouchDevice = touch;
  mouseDown = false;
  keys.clear();
  touchMoveX = 0;
  touchMoveY = 0;
  document.body.classList.toggle('touch-device', touch);

  if (touch) {
    document.exitPointerLock?.();
  } else if (matchActive && hud.currentScreen() === 'playing') {
    requestPlayLock();
  }
}

window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') setInputMode(false);
  else if (e.pointerType === 'touch' || e.pointerType === 'pen') setInputMode(true);
}, { capture: true, passive: true });

window.addEventListener('pointerdown', () => sound.unlock(), { capture: true, passive: true });
window.addEventListener('keydown', () => sound.unlock(), { capture: true, passive: true });

function requestPlayLock() {
  sound.unlock();
  if (isTouchDevice) return;
  try {
    const p = canvas.requestPointerLock?.();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

function setupTouchControls() {

  const joyZone = document.getElementById('touch-joystick');
  const joyKnob = document.getElementById('touch-joystick-knob');
  let joyTouchId = null;
  let joyOriginX = 0;
  let joyOriginY = 0;
  const joyRadius = 46;

  if (joyZone && joyKnob) {
    joyZone.addEventListener('touchstart', (e) => {
      if (touchLayout.editing) return;
      e.preventDefault();
      sound.unlock();
      if (joyTouchId !== null) return;
      const t = e.changedTouches[0];
      joyTouchId = t.identifier;
      const rect = joyZone.getBoundingClientRect();
      joyOriginX = rect.left + rect.width / 2;
      joyOriginY = rect.top + rect.height / 2;
    }, { passive: false });

    joyZone.addEventListener('touchmove', (e) => {
      if (touchLayout.editing) return;
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier !== joyTouchId) continue;
        let dx = t.clientX - joyOriginX;
        let dy = t.clientY - joyOriginY;
        const dist = Math.hypot(dx, dy);
        if (dist > joyRadius) {
          dx = (dx / dist) * joyRadius;
          dy = (dy / dist) * joyRadius;
        }
        joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
        touchMoveX = dx / joyRadius;
        touchMoveY = -dy / joyRadius;
      }
    }, { passive: false });

    const resetJoy = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== joyTouchId) continue;
        joyTouchId = null;
        touchMoveX = 0;
        touchMoveY = 0;
        joyKnob.style.transform = 'translate(0px, 0px)';
      }
    };
    joyZone.addEventListener('touchend', resetJoy, { passive: true });
    joyZone.addEventListener('touchcancel', resetJoy, { passive: true });
  }

  let aimTouchId = null;
  let aimLastX = 0;
  let aimLastY = 0;
  canvas.addEventListener('touchstart', (e) => {
    if (touchLayout.editing || !matchActive || hud.currentScreen() !== 'playing') return;
    sound.unlock();
    for (const t of e.changedTouches) {
      if (aimTouchId === null && t.clientX >= window.innerWidth * 0.35) {
        aimTouchId = t.identifier;
        aimLastX = t.clientX;
        aimLastY = t.clientY;
      }
    }
  }, { passive: true });

  canvas.addEventListener('touchmove', (e) => {
    if (touchLayout.editing || !matchActive || !player.alive || hud.currentScreen() !== 'playing') return;
    for (const t of e.changedTouches) {
      if (t.identifier !== aimTouchId) continue;
      e.preventDefault();
      const dx = t.clientX - aimLastX;
      const dy = t.clientY - aimLastY;
      aimLastX = t.clientX;
      aimLastY = t.clientY;
      const w = getActiveWeapon(player.weaponId);
      const adsScale = player.isAds
        ? computeAdsSensitivityScale(settings.baseFov, settings.baseFov * w.adsFovFactor)
        : 1.0;
      const sens = settings.sensitivity * 2.1 * adsScale;
      player.yaw -= dx * sens;
      player.pitch = Math.max(-1.48, Math.min(1.48, player.pitch - dy * sens));
      viewmodel.addMouseSway(dx, dy);
    }
  }, { passive: false });

  const endAim = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === aimTouchId) aimTouchId = null;
    }
  };
  canvas.addEventListener('touchend', endAim, { passive: true });
  canvas.addEventListener('touchcancel', endAim, { passive: true });

  const bindBtn = (id, onDown, onUp = null) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('touchstart', (e) => {
      if (touchLayout.editing) return;
      e.preventDefault();
      e.stopPropagation();
      sound.unlock();
      onDown();
    }, { passive: false });
    if (onUp) {
      el.addEventListener('touchend', (e) => {
        if (touchLayout.editing) return;
        e.preventDefault();
        e.stopPropagation();
        onUp();
      }, { passive: false });
      el.addEventListener('touchcancel', () => {
        if (!touchLayout.editing) onUp();
      }, { passive: true });
    }
  };

  bindBtn('touch-fire', () => { mouseDown = true; }, () => { mouseDown = false; });
  bindBtn('touch-fire-left', () => { mouseDown = true; }, () => { mouseDown = false; });
  bindBtn('touch-ads', () => {
    player.isAds = !player.isAds;
    hud.setScopeActive(player.isAds && player.weaponId === 'rail');
  });
  bindBtn('touch-jump', () => { player.jumpBuffer = 0.14; });
  bindBtn('touch-crouch', () => { touchCrouch = !touchCrouch; });
  bindBtn('touch-dash', () => { tryDash(); });
  bindBtn('touch-reload', () => { startReload(); });
  bindBtn('touch-pause', () => {
    pauseGame();
  });

  document.querySelectorAll('.weapon-slot').forEach((slot) => {
    slot.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const wid = slot.getAttribute('data-weapon');
      if (wid) switchWeapon(wid);
    }, { passive: false });
  });
}

setupTouchControls();

canvas.addEventListener('click', () => {
  if (matchActive && !pointerLocked && hud.currentScreen() === 'playing') {
    requestPlayLock();
  }
});

function pauseGame() {
  if (!matchActive || touchLayout.editing) return;
  mouseDown = false;
  player.isAds = false;
  hud.setScopeActive(false);
  keys.clear();
  touchMoveX = 0;
  touchMoveY = 0;
  sound.setMusicMode('paused');
  wsSend({ type: 'set_paused', paused: true });
  document.exitPointerLock?.();
  hud.pushScreen('pause');
}

function resumeGame() {
  if (!matchActive) return;
  hud.setScreen('playing');
  sound.setMusicMode('combat');
  wsSend({ type: 'set_paused', paused: false });
  document.body.classList.add('match-playing');
  if (isTouchDevice) requestMobileFullscreenLandscape();
  requestPlayLock();
}

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;

  if (
    !pointerLocked &&
    !isTouchDevice &&
    matchActive &&
    hud.currentScreen() === 'playing' &&
    !touchLayout.editing
  ) {
    pauseGame();
  } else if (pointerLocked && hud.currentScreen() !== 'match_end' && !touchLayout.editing) {
    hud.setScreen('playing');
    sound.setMusicMode('combat');
    wsSend({ type: 'set_paused', paused: false });
  }
});

document.addEventListener('mousemove', (e) => {
  if (!pointerLocked || !player.alive) return;
  const weapon = getActiveWeapon(player.weaponId);
  const adsFov = settings.baseFov * weapon.adsFovFactor;
  const sensScale = player.isAds ? computeAdsSensitivityScale(settings.baseFov, adsFov) : 1.0;
  const sens = settings.sensitivity * sensScale;

  player.yaw -= e.movementX * sens;
  player.pitch = Math.max(
    (-89 * Math.PI) / 180,
    Math.min((89 * Math.PI) / 180, player.pitch - e.movementY * sens)
  );
  viewmodel.addMouseSway(e.movementX, e.movementY);
});

window.addEventListener('mousedown', (e) => {
  if (hud.currentScreen() === 'match_end' && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) {
    const mapChoice = ['compound', 'district', 'outpost', 'aiub', 'killhouse'][Number(e.code.slice(-1)) - 1];
    if (mapChoice) {
      myMapVote = mapChoice;
      hud.renderMapVotes(null, null, myMapVote);
      wsSend({ type: 'vote_map', mapId: mapChoice });
    }
    return;
  }

  if (matchActive && !player.alive) {
    if (e.code === 'Space' && killCamState.active) {
      skipKillCam();
      return;
    }
    if ((e.code === 'KeyQ' || e.code === 'KeyA') && !e.repeat) {
      cycleSpectateTarget(-1);
      return;
    }
    if ((e.code === 'KeyE' || e.code === 'KeyD') && !e.repeat) {
      cycleSpectateTarget(1);
      return;
    }
  }

  if (e.code === 'KeyV' && !e.repeat) {
    player.thirdPerson = !player.thirdPerson;
    hud.setCameraMode(player.thirdPerson);
    return;
  }

  if (!pointerLocked) return;
  if (e.button === 0) {
    mouseDown = true;
    if (player.alive && (player.reloading || player.ammo[player.weaponId] <= 0)) {
      sound.playDryFire(player.weaponId);
    }
  }
  if (e.button === 2 && player.alive && !player.reloading) {
    player.isAds = true;
    hud.setScopeActive(player.weaponId === 'rail');
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2) {
    player.isAds = false;
    hud.setScopeActive(false);
  }
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('wheel', (e) => {
  if (!pointerLocked || !player.alive) return;
  const idx = WEAPON_ORDER.indexOf(player.weaponId);
  const nextIdx = (idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
  switchWeapon(WEAPON_ORDER[nextIdx]);
});

window.addEventListener('keydown', (e) => {
  if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat && matchActive && !touchLayout.editing) {
    if (hud.currentScreen() === 'playing') {
      pauseGame();
      return;
    }
    if (hud.currentScreen() === 'pause') {
      resumeGame();
      return;
    }
  }
  if (e.code === 'Tab' && matchActive) {
    e.preventDefault();
    hud.setScoreboardVisible(true);
    return;
  }
  keys.add(e.code);

  if (hud.currentScreen() === 'match_end' && ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) {
    const mapChoice = ['compound', 'district', 'outpost', 'aiub', 'killhouse'][Number(e.code.slice(-1)) - 1];
    if (mapChoice) {
      myMapVote = mapChoice;
      hud.renderMapVotes(null, null, myMapVote);
      wsSend({ type: 'vote_map', mapId: mapChoice });
    }
    return;
  }

  if (matchActive && !player.alive) {
    if (e.code === 'Space' && killCamState.active) {
      skipKillCam();
      return;
    }
    if ((e.code === 'KeyQ' || e.code === 'KeyA') && !e.repeat) {
      cycleSpectateTarget(-1);
      return;
    }
    if ((e.code === 'KeyE' || e.code === 'KeyD') && !e.repeat) {
      cycleSpectateTarget(1);
      return;
    }
  }

  if (e.code === 'KeyV' && !e.repeat) {
    player.thirdPerson = !player.thirdPerson;
    hud.setCameraMode(player.thirdPerson);
    return;
  }

  if (!pointerLocked) return;
  if (e.code === 'Space') {
    if (player.prone) {
      player.prone = false;
      return;
    }
    const vault = canVaultCover(player.x, player.y, player.z, -Math.sin(player.yaw), -Math.cos(player.yaw));
    if (vault && player.grounded) {
      player.x = vault.targetX;
      player.y = vault.targetY;
      player.z = vault.targetZ;
      player.vy = 2.4;
      player.grounded = false;
      sound.playVault();
      return;
    }
    player.jumpBuffer = 0.14;
    player.slideTimer = 0;
  } else if (e.code === 'KeyZ' && !e.repeat) {
    player.prone = !player.prone;
    if (player.prone) player.slideTimer = 0;
  } else if (e.code === 'KeyG' && !e.repeat) {
    if (player.equip.frag > 0) fragCookStart = performance.now();
  } else if (e.code === 'KeyT' && !e.repeat) {
    throwGrenade('smoke', 0);
  } else if (e.code === 'KeyF' && !e.repeat) {
    throwGrenade('flash', 0);
  } else if (e.code === 'KeyB' && !e.repeat) {
    wsSend({ type: 'bomb_interact', holding: true });
  } else if (e.code === 'KeyE' && !e.repeat && nearbyAmmoPickup) {
    tryInteractAmmoPickup();
  } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    tryDash();
  } else if ((e.code === 'KeyC' || e.code === 'ControlLeft') && !e.repeat) {
    tryTriggerSlide();
  } else if (e.code === 'Digit1') {
    switchWeapon(player.loadout.primary, true);
  } else if (e.code === 'Digit2') {
    switchWeapon(player.loadout.secondary);
  } else if (e.code === 'Digit3') {
    switchWeapon('plasma');
  } else if (e.code === 'KeyR') {
    startReload();
  } else if (e.code === 'KeyU') {
    if (uavReadyState && player.alive) {
      uavReadyState = false;
      hud.setUavReady(false, true);
      wsSend({ type: 'activate_uav' });
    }
  } else if (e.code === 'KeyJ') {
    if (supplyReadyState && player.alive) {
      supplyReadyState = false;
      hud.setSupplyReady(false);
      wsSend({ type: 'activate_supply_drop' });
    }
  } else if (e.code === 'KeyY') {
    if (!player.reloading && !player.isAds) viewmodel.triggerInspect();
  } else if (e.code === 'KeyV') {
    player.thirdPerson = !player.thirdPerson;
    hud.setCameraMode(player.thirdPerson);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyG' && fragCookStart > 0) {
    const cooked = (performance.now() - fragCookStart) / 1000;
    fragCookStart = 0;
    throwGrenade('frag', cooked);
  }
  if (e.code === 'KeyB') {
    wsSend({ type: 'bomb_interact', holding: false });
  }
  if (e.code === 'Tab') {
    e.preventDefault();
    hud.setScoreboardVisible(false);
    return;
  }
  keys.delete(e.code);
});

function switchWeapon(id, force = false) {
  if (!WEAPONS[id] || (!force && player.weaponId === id)) return;
  const wasReloading = player.reloading;
  player.weaponId = id;
  player.reloading = false;
  player.reloadTimer = 0;
  if (wasReloading) wsSend({ type: 'cancel_reload' });
  fireClock.reset();
  viewmodel.setWeapon(id);
  hud.setReload(false);
  const w = getActiveWeapon(id);
  hud.setWeapon(w, player.ammo[id] ?? w.magSize, player.reserveAmmo[id] ?? w.magSize * 4);
  if (!force) sound.playWeaponSwitch(id);
}

function rebuildSelfAvatar() {
  if (selfAvatar) {
    scene.remove(selfAvatar.root);
    selfAvatar.dispose?.();
  }
  selfAvatar = createAvatarMesh(player.name, player.color, player.characterId, selectedSkinId);
  selfAvatar.setTeamRelation?.('ally');
  selfAvatar.nameplate.visible = false;
  selfAvatar.hpBg.visible = false;
  selfAvatar.hpFill.visible = false;
  selfAvatar.root.visible = false;
  scene.add(selfAvatar.root);
}

function tryInteractAmmoPickup() {
  if (!matchActive || !player.alive || !nearbyAmmoPickup) return;
  const now = performance.now();
  if (now - lastAmmoInteractAt < 250) return;
  const w = getActiveWeapon(player.weaponId);
  const curRes = Math.max(0, player.reserveAmmo[w.id] ?? 0);
  if (curRes >= w.magSize * 4) return;
  lastAmmoInteractAt = now;
  wsSend({ type: 'pickup_interact', pickupId: nearbyAmmoPickup.id });
}

if (hud.el.ammoPickupPrompt) {
  hud.el.ammoPickupPrompt.addEventListener('click', (e) => {
    e.preventDefault();
    tryInteractAmmoPickup();
  });
  hud.el.ammoPickupPrompt.addEventListener('touchstart', (e) => {
    e.preventDefault();
    tryInteractAmmoPickup();
  }, { passive: false });
}

function startReload() {
  const w = getActiveWeapon(player.weaponId);
  const cur = Math.max(0, player.ammo[w.id] ?? 0);
  const res = Math.max(0, player.reserveAmmo[w.id] ?? 0);
  if (!player.alive || player.reloading || cur >= w.magSize || res <= 0) return;
  player.isAds = false;
  hud.setScopeActive(false);
  player.reloading = true;
  player.reloadDuration = w.reloadTime;
  player.reloadTimer = w.reloadTime;
  sound.playReload(w.id);
  wsSend({ type: 'reload', weapon: w.id });
  advanceTutorial(3);
}

function tryTriggerSlide() {
  if (!player.alive || !player.grounded || player.slideCooldown > 0) return;
  const speed = Math.hypot(player.vx, player.vz);
  if (speed > 7.2) {
    player.slideTimer = 0.52;
    player.slideCooldown = 0.85;
    const inv = 1 / speed;
    player.vx = player.vx * inv * 16.5;
    player.vz = player.vz * inv * 16.5;
    const surface = getSurfaceMaterialAt(player.x, player.y, player.z);
    sound.playFootstep(surface, true);
    vfx.spawnImpactSparks([player.x, player.y + 0.1, player.z], 0x38bdf8, 8);
  }
}

function tryDash() {
  if (!player.alive || player.dashCharge < 1.0) return;
  player.dashCharge = 0;
  player.dashFovBoost = 12;

  const fwdX = -Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const rightX = Math.cos(player.yaw);
  const rightZ = -Math.sin(player.yaw);

  let ix = 0;
  let iz = 0;
  if (keys.has('KeyW')) { ix += fwdX; iz += fwdZ; }
  if (keys.has('KeyS')) { ix -= fwdX; iz -= fwdZ; }
  if (keys.has('KeyD')) { ix += rightX; iz += rightZ; }
  if (keys.has('KeyA')) { ix -= rightX; iz -= rightZ; }

  const len = Math.hypot(ix, iz);
  if (len < 0.01) {
    ix = fwdX;
    iz = fwdZ;
  } else {
    ix /= len;
    iz /= len;
  }

  player.vx = ix * 24;
  player.vz = iz * 24;
  player.vy = Math.max(player.vy, 3.2);
  shake.add(0.2);
  sound.playDash();
}

function isOccludedFromCamera(originArr) {
  const dx = originArr[0] - camera.position.x;
  const dy = originArr[1] - camera.position.y;
  const dz = originArr[2] - camera.position.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1.5) return false;
  const hit = raycastArena(
    camera.position.x,
    camera.position.y,
    camera.position.z,
    dx / dist,
    dy / dist,
    dz / dist,
    dist - 0.6
  );
  return !!hit;
}

let ws = null;
let wsConnected = false;
let wsReconnectAttempt = 0;
let wsReconnectTimer = null;
let lastJoinPayload = null;
let latencyMs = 20;

let moveSeq = 0;
let lastSentPos = { x: 0, y: 0, z: 0 };
const pendingMoves = [];

function resolveRegionWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const region = hud.el.regionSelect?.value || 'auto';
  const customMap = window.SECTOR_ZERO_REGIONS || {};
  if (region !== 'auto' && customMap[region]) {
    return customMap[region];
  }
  return `${proto}://${location.host}`;
}

function scheduleWsReconnect() {
  if (wsReconnectTimer) return;
  wsReconnectAttempt += 1;
  const delayMs = Math.min(8000, 1000 * Math.pow(2, Math.min(3, wsReconnectAttempt - 1)));
  hud.setConnectionStatus('reconnecting', `CONNECTION LOST — RECONNECTING (ATTEMPT ${wsReconnectAttempt})...`);
  if (matchActive) {
    hud.showSubtitle(`RECONNECTING TO SERVER (ATTEMPT ${wsReconnectAttempt})...`, true, delayMs + 500);
  }
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    connectWS();
  }, delayMs);
}

function connectWS() {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  hud.setConnectionStatus(wsReconnectAttempt > 0 ? 'reconnecting' : 'connecting');
  const sock = new WebSocket(resolveRegionWsUrl());
  ws = sock;
  ws.binaryType = 'arraybuffer';

  sock.addEventListener('open', () => {
    if (sock !== ws) return;
    const wasReconnect = wsReconnectAttempt > 0;
    wsConnected = true;
    loadingManager.completeTask('multiplayer', 'CONNECTED');
    wsReconnectAttempt = 0;
    hud.setConnectionStatus('online');
    if (wasReconnect && matchActive) {
      hud.showSubtitle('RECONNECTED TO SERVER', true, 2200);
      sendBetaTelemetry('reconnect_ok');
    }
  });

  sock.addEventListener('close', () => {
    if (sock !== ws) return;
    wsConnected = false;
    if (matchActive) sendBetaTelemetry('disconnect');
    scheduleWsReconnect();
  });

  sock.addEventListener('error', () => {
    if (sock !== ws) return;
    wsConnected = false;
  });

  sock.addEventListener('message', (ev) => {
    let msg;
    if (ev.data instanceof ArrayBuffer) {
      msg = decodeReconcilePacket(ev.data);
      if (!msg) return;
    } else {
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
    }

    if (msg.type === 'welcome') {
      for (const [, entry] of remoteAvatars.entries()) {
        scene.remove(entry.avatar.root);
        entry.avatar.dispose?.();
      }
      remoteAvatars.clear();
      pendingMoves.length = 0;
      latestStateMsg = null;
      latestRoomRoster = null;
      hud.updateScoreboard([], msg.id);
      player.id = msg.id;
      player.characterId = msg.characterId || player.characterId;
      player.color = msg.color;
      player.maxHp = msg.maxHp || 100;
      player.maxShield = msg.maxShield || 50;
      player.hp = player.maxHp;
      player.shield = player.maxShield;
      player.maxKills = msg.maxKills || 15;
      player.x = msg.spawn.x;
      player.y = msg.spawn.y;
      player.z = msg.spawn.z;
      player.yaw = msg.spawn.yaw;
      lastSentPos = { x: player.x, y: player.y, z: player.z };
      hud.el.botSlider.value = String(msg.botCount ?? 4);
      hud.el.botCountVal.textContent = String(msg.botCount ?? 4);
      hud.el.pauseBotSlider.value = String(msg.botCount ?? 4);
      hud.el.pauseBotVal.textContent = String(msg.botCount ?? 4);
      if (matchActive && lastJoinPayload) {
        matchStartAtMs = Date.now();
        matchRespawnCount = 0;
        sendBetaTelemetry('match_start', { mapId: lastJoinPayload.mapId || msg.mapId || getActiveMapId(), weaponId: player.loadout.primary });
        wsSend(lastJoinPayload);
      }
      if (msg.mapId) {
        if (hud.el.mapSelect) hud.el.mapSelect.value = msg.mapId;
        ensureMapBuilt(msg.mapId);
      }
      brokenDestructibles.clear();
      for (const bid of msg.brokenDestructibles || []) brokenDestructibles.add(bid);
      arenaView.syncBrokenDestructibles?.(msg.brokenDestructibles || []);
      if (msg.botDifficulty) {
        if (hud.el.botDifficultySelect) hud.el.botDifficultySelect.value = msg.botDifficulty;
        if (hud.el.pauseBotDifficultySelect) hud.el.pauseBotDifficultySelect.value = msg.botDifficulty;
      }

      rebuildSelfAvatar();
      hud.setOperator(getCharacter(player.characterId), player.name);
      hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);
      hud.setWeapon(getActiveWeapon(player.weaponId), player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);
    } else if (msg.type === 'pong') {
      latencyMs = Math.max(2, (performance.now() - msg.t) * 0.5);
      hud.setPing(latencyMs * 2);
    } else if (msg.type === 'state') {
      if (msg.mapId && msg.mapId !== getActiveMapId()) {
        if (hud.el.mapSelect) hud.el.mapSelect.value = msg.mapId;
        ensureMapBuilt(msg.mapId);
      }
      handleStateSnapshot(msg);
    } else if (msg.type === 'fx_shot') {
      const w = WEAPONS[msg.weapon] || WEAPONS.pulse;
      const occluded = msg.shooterId !== player.id && isOccludedFromCamera(msg.origin);

      if (msg.shooterId !== player.id) {
        remoteAvatars.get(msg.shooterId)?.avatar?.triggerFire?.();
        sound.playShot(msg.weapon, false, msg.origin, occluded);
        if (String(msg.shooterId || '').startsWith('bot_') && Math.random() < 0.08) {
          sound.playBotCallout('spotted', msg.origin);
        }
        if (!msg.isProjectile) {
          vfx.spawnTracer(msg.origin, msg.end, w.color, msg.weapon === 'rail');
          vfx.spawnSurfaceImpact(msg.end, msg.hitNormal, msg.hitSurface || 'concrete', msg.hitPlayer, msg.weapon);
          if (!msg.hitPlayer && msg.end) {
            sound.playSurfaceImpact(msg.hitSurface || 'concrete', msg.end, occluded);
          }
          if (msg.hitPlayer && msg.end && msg.origin) {
            for (const entry of remoteAvatars.values()) {
              if (Math.hypot(entry.targetPos.x - msg.end[0], entry.targetPos.z - msg.end[2]) < 1.8) {
                entry.avatar.triggerHitReaction?.(0.75);
                break;
              }
            }
          }
        }
      } else if (!msg.isProjectile && msg.end) {
        const muzzle = new THREE.Vector3();
        if (!player.thirdPerson && !(player.isAds && player.weaponId === 'rail')) {
          viewmodel.getMuzzleWorldPos(muzzle);
        } else {
          muzzle.set(player.x, player.y + player.eyeHeight - 0.15, player.z);
        }
        vfx.spawnTracer([muzzle.x, muzzle.y, muzzle.z], msg.end, w.color, msg.weapon === 'rail');
        const surfMat = msg.hitPlayer ? null : getSurfaceMaterialAt(msg.end[0], msg.end[1], msg.end[2]);
        const impactCol = msg.hitPlayer
          ? 0x7a1218
          : surfMat === 'metal'
            ? 0xffb84d
            : surfMat === 'grass' || surfMat === 'dirt'
              ? 0x7d6b4c
              : 0xd2cdc2;
        vfx.spawnImpactSparks(msg.end, impactCol, msg.hitPlayer ? 9 : 7, msg.hitNormal);
        if (msg.hitPlayer) {
          vfx.spawnSmokePuff(msg.end, 2, 0.34, 0x5c0e14);
        }
      }

      if (msg.hitNormal && msg.end) {
        vfx.spawnImpactDecal(msg.end, msg.hitNormal, w.color);
        if (msg.ricochet) {
          vfx.spawnImpactSparks(msg.end, 0xfef08a, 10, msg.hitNormal);
          sound.playRicochet(msg.end, occluded);
        }
      }
    } else if (msg.type === 'fx_destructible') {
      if (msg.broken) {
        brokenDestructibles.add(msg.id);
        arenaView.setDestructibleBroken?.(msg.id, true);
        if (msg.pos) {
          vfx.spawnImpactSparks(msg.pos, msg.kind === 'glass' ? 0xbae6fd : 0xa17a50, 12);
          vfx.spawnDebris(msg.pos, msg.kind || 'wood', 11);
        }
      } else if (msg.pos) {
        vfx.spawnImpactSparks(msg.pos, msg.kind === 'glass' ? 0xbae6fd : 0xa17a50, 5);
      }
    } else if (msg.type === 'near_miss') {
      sound.playNearMiss(msg.position);
      shake.add(0.08);
    } else if (msg.type === 'fx_explosion') {
      vfx.spawnExplosion(msg.position, msg.radius);
      vfx.spawnDebris(msg.position, 'concrete', 10);
      sound.playExplosion(msg.position, isOccludedFromCamera(msg.position));
      const d = Math.hypot(
        msg.position[0] - player.x,
        msg.position[1] - (player.y + 1),
        msg.position[2] - player.z
      );
      if (d < 16) {
        shake.add(Math.max(0.15, (1 - d / 16) * 0.72));
      }
    } else if (msg.type === 'hit_confirm') {
      const hs = msg.zone === 'head';
      hud.flashHitmarker(hs, msg.killed);
      sound.playHit(hs, msg.killed);
      sound.playHitConfirm(hs, msg.killed);
      if (msg.shieldBroken) sound.playShieldBreak();
      if (msg.killed && msg.streak >= 2) sound.playKillStreak(msg.streak);
      if (msg.hitPoint) {
        vfx.spawnDamageNumber(msg.hitPoint, msg.damage, hs);
      }
      if (msg.killed) {
        shake.add(0.24);
        sound.playBotCallout('down', msg.hitPoint || null);
      }
    } else if (msg.type === 'damaged') {
      player.hp = msg.hp;
      player.shield = msg.shield;
      hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);

      let dirAngle = null;
      if (msg.attackerPos) {
        const dx = msg.attackerPos[0] - player.x;
        const dz = msg.attackerPos[2] - player.z;
        const worldAngle = Math.atan2(-dx, -dz);
        dirAngle = player.yaw - worldAngle;
      }
      hud.flashDamage(settings.reduceFlashing, dirAngle);
      sound.playDamaged();
      if (msg.shieldBroken) sound.playShieldBreak();
      shake.add(Math.min(0.55, 0.18 + msg.amount * 0.006));
      if (msg.knockback) {
        player.vx += msg.knockback[0];
        player.vy += msg.knockback[1];
        player.vz += msg.knockback[2];
      }
    } else if (msg.type === 'regen') {
      player.hp = msg.hp;
      player.shield = msg.shield;
      hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);
    } else if (msg.type === 'pickup') {
      if (typeof msg.hp === 'number' && typeof msg.shield === 'number') {
        player.hp = msg.hp;
        player.shield = msg.shield;
        hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);
      }
      if (msg.kind === 'ammo' && msg.weapon) {
        if (typeof msg.ammo === 'number') player.ammo[msg.weapon] = Math.max(0, Math.floor(msg.ammo));
        if (typeof msg.reserve === 'number') player.reserveAmmo[msg.weapon] = Math.max(0, Math.floor(msg.reserve));
        if (msg.weapon === player.weaponId) {
          const w = getActiveWeapon(player.weaponId);
          hud.setWeapon(w, player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);
          if (msg.granted > 0) {
            hud.showSubtitle(`+${msg.granted} RESERVE AMMO (${w.name})`, settings.subtitlesEnabled, 2000);
          }
        }
      }
      sound.playPickup(msg.kind);
    } else if (msg.type === 'killcam') {
      killCamState.active = true;
      killCamState.elapsed = 0;
      killCamState.duration = (msg.respawnInSec || 0) > 0 ? 1.85 : 2.5;
      killCamState.killerId = msg.killerId || null;
      killCamState.killerName = msg.killerName || 'ARENA';
      killCamState.weapon = String(msg.weapon || 'pulse').toUpperCase();
      killCamState.headshot = !!msg.headshot;
      killCamState.damage = msg.damage || 0;
      killCamState.killerPos = msg.killerPos || null;
      killCamState.victimPos = msg.victimPos || [player.x, player.y + 1, player.z];
      killCamState.trail = Array.isArray(msg.trail) ? msg.trail : [];
      killCamState.respawnLeft = msg.respawnInSec || 0;
      spectateCamReady = false;
      const hsTag = killCamState.headshot ? ' (HEADSHOT)' : '';
      hud.setRespawning(
        true,
        'KILL CAM',
        `${killCamState.killerName} • ${killCamState.weapon}${hsTag}`,
        'killcam'
      );
    } else if (msg.type === 'kill') {
      hud.addKillFeed(msg.killerName, msg.victimName, msg.weapon, msg.headshot);
      vfx.spawnImpactSparks(msg.position, 0xff2a85, 24);
      if (msg.victimId === player.id) {
        sound.playDeath();
        player.alive = false;
        player.hp = 0;
        player.shield = 0;
        player.vx = 0;
        player.vz = 0;
        player.reloading = false;
        mouseDown = false;
        player.isAds = false;
        hud.setReload(false);
        hud.setScopeActive(false);
        hud.setHealth(0, 0, player.maxHp, player.maxShield);
        if (!killCamState.active) {
          hud.setRespawning(true, 'ELIMINATED', 'Respawning in 3 seconds...', 'default');
        }
        shake.add(0.8);
      }
    } else if (msg.type === 'smoke_deploy') {
      vfx.spawnSmokeCloud(msg.position, msg.duration || 10.5, msg.radius || 5.0);
      sound.playSmokeHiss(msg.position);
    } else if (msg.type === 'flash_burst') {
      vfx.spawnFlashBurst(msg.position);
    } else if (msg.type === 'profile_update' && msg.profile) {
      currentProfileChallenges = msg.profile.challenges || [];
      hud.updateProfileStats(msg.profile);
      hud.updateWeaponUnlocks(msg.profile.level, WEAPON_UNLOCK_LEVELS);
      hud.updateCosmeticUnlocks(msg.profile.level || 1, OPERATOR_SKINS, OPERATOR_SKIN_ORDER, WEAPON_CAMOS, WEAPON_CAMO_ORDER);
      if (msg.profile.skinId && msg.profile.skinId !== selectedSkinId) {
        selectedSkinId = msg.profile.skinId;
        if (hud.el.skinSelect) hud.el.skinSelect.value = selectedSkinId;
        viewmodel.setOperatorSkin(selectedSkinId);
        rebuildSelfAvatar();
      }
      if (msg.profile.camoId && msg.profile.camoId !== selectedCamoId) {
        selectedCamoId = msg.profile.camoId;
        if (hud.el.camoSelect) hud.el.camoSelect.value = selectedCamoId;
        viewmodel.setWeaponCamo(selectedCamoId);
      }
      if (msg.profile.hudLayout) touchLayout.syncFromCloud(msg.profile.hudLayout);
    } else if (msg.type === 'supply_ready') {
      supplyReadyState = true;
      hud.setSupplyReady(true);
      hud.showSubtitle('SUPPLY DROP READY — PRESS [J]', settings.subtitlesEnabled, 2600);
    } else if (msg.type === 'supply_event') {
      if (msg.kind === 'called') {
        hud.showSubtitle(`SUPPLY DROP INBOUND (${msg.by || 'SQUAD'})`, settings.subtitlesEnabled, 2600);
      } else if (msg.kind === 'collected') {
        hud.showSubtitle(`SUPPLY CRATE SECURED BY ${msg.by || 'SQUAD'}`, settings.subtitlesEnabled, 2200);
      }
    } else if (msg.type === 'supply_collected') {
      player.hp = msg.hp;
      player.shield = msg.shield;
      if (msg.equip) player.equip = { ...msg.equip };
      for (const wid of WEAPON_ORDER) {
        const mag = getActiveWeapon(wid).magSize;
        player.ammo[wid] = mag;
        player.reserveAmmo[wid] = mag * 4;
      }
      overdriveUntilMs = performance.now() + (msg.overdriveSec || 12) * 1000;
      hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);
      hud.setWeapon(getActiveWeapon(player.weaponId), player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);
      hud.updateTacticalStatus(player.prone ? 'prone' : player.crouching ? 'crouch' : 'stand', player.equip);
      sound.playPickup('shield');
      hud.showSubtitle(`OVERDRIVE ACTIVE — +20% DMG / +18% SPEED (${msg.overdriveSec || 12}s)`, settings.subtitlesEnabled, 3000);
    } else if (msg.type === 'uav_ready') {
      uavReadyState = true;
      hud.setUavReady(true, false);
      hud.showSubtitle('UAV RECON READY — PRESS [U]', settings.subtitlesEnabled, 2600);
    } else if (msg.type === 'uav_event') {
      hud.showSubtitle(`UAV ONLINE (${msg.by || 'SQUAD'}) — 15s`, settings.subtitlesEnabled, 2600);
    } else if (msg.type === 'ammo_sync') {
      if (msg.weapon && typeof msg.ammo === 'number') {
        player.ammo[msg.weapon] = Math.max(0, Math.floor(msg.ammo));
        if (typeof msg.reserve === 'number') {
          player.reserveAmmo[msg.weapon] = Math.max(0, Math.floor(msg.reserve));
        }
        if (msg.weapon === player.weaponId) {
          hud.setWeapon(getActiveWeapon(player.weaponId), player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);
        }
      }
    } else if (msg.type === 'reconcile') {
      const ackSeq = Number(msg.ackSeq) || 0;
      while (pendingMoves.length > 0 && pendingMoves[0].seq <= ackSeq) {
        pendingMoves.shift();
      }
      let rx = msg.x;
      let ry = msg.y;
      let rz = msg.z;
      for (const pm of pendingMoves) {
        rx += pm.dx;
        ry += pm.dy;
        rz += pm.dz;
      }
      player.x = rx;
      player.y = ry;
      player.z = rz;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      lastSentPos = { x: rx, y: ry, z: rz };
    } else if (msg.type === 'bomb_event') {
      if (msg.event === 'planted') {
        sound.playBombPlanted();
        hud.showSubtitle('BOMB PLANTED AT SITE', settings.subtitlesEnabled, 2500);
      } else if (msg.event === 'defused') {
        sound.playBombDefused();
        hud.showSubtitle('BOMB DEFUSED', settings.subtitlesEnabled, 2500);
      }
    } else if (msg.type === 'flashed') {
      hud.triggerFlashblind(msg.intensity || 0.9, msg.duration || 2.4, settings.reduceFlashing);
      sound.playFlashbang(msg.intensity || 0.9);
      shake.add(0.45);
    } else if (msg.type === 'respawn') {
      if (msg.characterId && msg.characterId !== player.characterId) {
        player.characterId = msg.characterId;
        const ch = getCharacter(msg.characterId);
        player.color = ch.color;
        rebuildSelfAvatar();
        hud.setOperator(ch, player.name);
        switchWeapon(ch.defaultWeapon);
      }
      player.x = msg.x;
      player.y = msg.y;
      player.z = msg.z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      pendingMoves.length = 0;
      lastSentPos = { x: player.x, y: player.y, z: player.z };
      player.yaw = msg.yaw;
      player.pitch = 0;
      player.maxHp = msg.maxHp || player.maxHp;
      player.maxShield = msg.maxShield || player.maxShield;
      player.hp = msg.hp;
      player.shield = msg.shield;
      player.alive = true;
      player.crouching = false;
      player.prone = false;
      player.lean = 0;
      player.reloading = false;
      player.equip = { frag: EQUIPMENT.frag.startCount, smoke: EQUIPMENT.smoke.startCount, flash: EQUIPMENT.flash.startCount };
      for (const wid of WEAPON_ORDER) {
        const mag = getActiveWeapon(wid).magSize;
        player.ammo[wid] = mag;
        player.reserveAmmo[wid] = mag * 4;
      }
      hud.setHealth(player.hp, player.shield, player.maxHp, player.maxShield);
      hud.setWeapon(getActiveWeapon(player.weaponId), player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);
      hud.updateTacticalStatus('stand', player.equip);
      sound.setLowHpHeartbeat(false);
      killCamState.active = false;
      spectateTargetId = null;
      spectateCamReady = false;
      hud.setReload(false);
      hud.setRespawning(false);
      matchRespawnCount += 1;
      sound.playRespawn();
    } else if (msg.type === 'match_end') {
      sendBetaTelemetry('match_complete');
      if (fbBox) fbBox.style.display = 'block';
      if (fbSubmitBtn) fbSubmitBtn.disabled = false;
      if (fbStatusEl) fbStatusEl.textContent = '';
      killCamState.active = false;
      spectateTargetId = null;
      spectateCamReady = false;
      myMapVote = null;
      matchEndCountdownLeft = msg.resetInSec || 8;
      document.exitPointerLock?.();
      hud.setScopeActive(false);
      hud.showMatchEnd(msg.winnerName, msg.scoreboard, player.id, msg.voteOptions || [], msg.votes || {});
      hud.setMatchEndCountdown(matchEndCountdownLeft);
      renderMatchProgression(msg);
      sound.playMatchEnd(msg.winnerId === player.id);
    } else if (msg.type === 'matchmaking_status') {
      handleMatchmakingStatus(msg);
    } else if (msg.type === 'join_rejected') {
      matchActive = false;
      lastJoinPayload = null;
      document.body.classList.remove('match-playing');
      document.exitPointerLock?.();
      hud.setScreen('lobby');
      sound.setMusicMode('lobby');
      setMatchmakingStatusText(`JOIN FAILED: ${msg.reason || 'Room unavailable'}`, true);
    } else if (msg.type === 'map_votes') {
      hud.renderMapVotes(null, msg.tally || {}, myMapVote);
    } else if (msg.type === 'match_reset') {
      killCamState.active = false;
      spectateTargetId = null;
      spectateCamReady = false;
      myMapVote = null;
      matchEndCountdownLeft = 0;
      if (msg.mapId && msg.mapId !== getActiveMapId()) {
        if (hud.el.mapSelect) hud.el.mapSelect.value = msg.mapId;
        ensureMapBuilt(msg.mapId);
      }
      brokenDestructibles.clear();
      arenaView.syncBrokenDestructibles?.([]);
      hud.setRespawning(false);
      hud.setScreen('playing');
      sound.playMatchStart();
      if (matchActive) requestPlayLock();
    }
  });
}

function wsSend(obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function handleStateSnapshot(msg) {
  hud.setTimer(msg.timeLeft);
  latestPickupStates = msg.pickups;

  const seenIds = new Set();
  const snapNow = performance.now();
  for (const p of msg.players) {
    seenIds.add(p.id);
    if (p.id === player.id) {
      player.team = p.team || player.team;
      player.kills = p.kills;
      player.deaths = p.deaths;
      hud.setSelfScore(p.kills, p.deaths, player.maxKills);
      continue;
    }

    let entry = remoteAvatars.get(p.id);
    const charId = p.characterId || 'vanguard';
    const skinId = p.skinId || 'standard';
    if (!entry || entry.characterId !== charId || entry.skinId !== skinId) {
      if (entry) {
        scene.remove(entry.avatar.root);
        entry.avatar.dispose?.();
      }
      const avatar = createAvatarMesh(p.name, p.color, charId, skinId);
      avatar.root.position.set(p.x, p.y, p.z);
      scene.add(avatar.root);
      const totalEhp = (p.hp || 0) + (p.shield || 0);
      entry = {
        avatar,
        characterId: charId,
        skinId,
        name: p.name,
        team: p.team,
        curPos: new THREE.Vector3(p.x, p.y, p.z),
        targetPos: new THREE.Vector3(p.x, p.y, p.z),
        targetYaw: p.yaw,
        targetPitch: p.pitch || 0,
        crouching: !!p.crouching,
        grounded: p.grounded !== false,
        prevGrounded: p.grounded !== false,
        alive: p.alive,
        hp: totalEhp,
        prevHp: totalEhp,
        stepDist: 0,
        snapBuf: [{ t: snapNow, x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0 }],
      };
      avatar.root.rotation.y = p.yaw || 0;
      remoteAvatars.set(p.id, entry);
    }
    const wasAlive = entry.alive;
    const tdx = p.x - entry.curPos.x;
    const tdy = p.y - entry.curPos.y;
    const tdz = p.z - entry.curPos.z;
    const prevTargetDistSq = tdx * tdx + tdy * tdy + tdz * tdz;
    entry.targetPos.set(p.x, p.y, p.z);
    entry.targetYaw = p.yaw;
    entry.targetPitch = p.pitch || 0;
    entry.crouching = !!p.crouching;
    entry.stance = p.stance || (p.crouching ? 'crouch' : 'stand');
    entry.lean = p.lean || 0;
    entry.grounded = p.grounded !== false;
    entry.alive = p.alive;
    entry.hp = (p.hp || 0) + (p.shield || 0);
    entry.weapon = p.weapon || 'pulse';
    entry.reloading = Boolean(p.reloading);
    entry.team = p.team || entry.team;
    if ((!wasAlive && p.alive) || prevTargetDistSq > 100) {
      entry.curPos.set(p.x, p.y, p.z);
      entry.avatar.root.position.set(p.x, p.y, p.z);
      entry.avatar.root.rotation.y = p.yaw || 0;
      entry.stepDist = 0;
      entry.prevGrounded = entry.grounded;
      entry.prevHp = entry.hp;
      entry.snapBuf.length = 0;
      entry.snapBuf.push({ t: snapNow, x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0 });
    } else {
      const buf = entry.snapBuf;
      buf.push({ t: snapNow, x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0 });
      if (buf.length > REMOTE_SNAP_BUF_MAX) buf.shift();
    }
    const isTeamMode = msg.mode === 'tdm' || msg.mode === 'snd';
    const relation = isTeamMode && entry.team && entry.team === player.team ? 'ally' : 'enemy';
    entry.avatar.setTeamRelation?.(relation);
    entry.avatar.root.visible = true;
    entry.avatar.nameplate.visible = p.alive;
    entry.avatar.hpBg.visible = p.alive;
    entry.avatar.hpFill.visible = p.alive;
    entry.avatar.setHealth(p.hp, p.shield, (p.maxHp || 100) + (p.maxShield || 50));
  }

  for (const [id, entry] of remoteAvatars.entries()) {
    if (!seenIds.has(id)) {
      scene.remove(entry.avatar.root);
      entry.avatar.dispose?.();
      remoteAvatars.delete(id);
    }
  }

  latestStateMsg = msg;
  if (msg.mode) player.mode = msg.mode;
  hud.setUavReady(uavReadyState, Boolean(msg.uavActive));
  hud.setSupplyReady(supplyReadyState);
  hud.updateTeamScore(msg.mode, msg.teamScores);

  const activeDrops = new Set();
  for (const sd of msg.supplyDrops || []) {
    activeDrops.add(sd.id);
    let dm = supplyDropMeshes.get(sd.id);
    if (!dm) {
      dm = { mesh: buildSupplyCrateMesh(), targetY: sd.y };
      dm.mesh.position.set(sd.x, sd.y, sd.z);
      scene.add(dm.mesh);
      supplyDropMeshes.set(sd.id, dm);
    }
    dm.mesh.position.x = sd.x;
    dm.mesh.position.z = sd.z;
    dm.targetY = sd.y;
    dm.mesh.userData.chute.visible = !sd.landed;
  }
  for (const [id, dm] of supplyDropMeshes.entries()) {
    if (!activeDrops.has(id)) {
      scene.remove(dm.mesh);
      dm.mesh.traverse((o) => {
        if (o.isMesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
      supplyDropMeshes.delete(id);
    }
  }
  if (Array.isArray(msg.roster)) latestRoomRoster = msg.roster;
  hud.updateScoreboard(latestRoomRoster || msg.players, player.id);

  const activeGrenades = new Set();
  for (const gr of msg.grenades || []) {
    activeGrenades.add(gr.id);
    let gm = grenadeMeshes.get(gr.id);
    if (!gm) {
      const mat = SHARED_GRENADE_MATERIALS[gr.kind] || SHARED_GRENADE_MATERIALS.frag;
      gm = new THREE.Mesh(SHARED_GRENADE_GEOM, mat);
      scene.add(gm);
      grenadeMeshes.set(gr.id, gm);
    }
    gm.position.set(gr.x, gr.y, gr.z);
    gm.rotation.x += 0.25;
  }
  for (const [id, gm] of grenadeMeshes.entries()) {
    if (!activeGrenades.has(id)) {
      scene.remove(gm);
      grenadeMeshes.delete(id);
    }
  }

  const activeProj = new Set();
  for (const pr of msg.projectiles || []) {
    activeProj.add(pr.id);
    let m = projectileMeshes.get(pr.id);
    if (!m) {
      m = new THREE.Mesh(SHARED_PROJ_GEOM, SHARED_PROJ_MAT);
      m.castShadow = true;
      scene.add(m);
      projectileMeshes.set(pr.id, m);
    }
    m.position.set(pr.x, pr.y, pr.z);
  }
  for (const [id, m] of projectileMeshes.entries()) {
    if (!activeProj.has(id)) {
      scene.remove(m);
      projectileMeshes.delete(id);
    }
  }
}

hud.renderCharacterCards(
  CHARACTER_ORDER.map((id) => getCharacter(id)),
  player.characterId,
  (charId) => {
    sound.unlock();
    sound.playUiClick();
    player.characterId = charId;
  }
);

hud.el.botSlider.addEventListener('input', () => {
  hud.el.botCountVal.textContent = hud.el.botSlider.value;
});
hud.el.pauseBotSlider.addEventListener('input', () => {
  const v = Number(hud.el.pauseBotSlider.value);
  hud.el.pauseBotVal.textContent = String(v);
  wsSend({ type: 'set_bots', botCount: v });
});

function syncBotDifficultyChoice(val, sendLive = false) {
  const clean = ['easy', 'medium', 'hard'].includes(val) ? val : 'medium';
  if (hud.el.botDifficultySelect) hud.el.botDifficultySelect.value = clean;
  if (hud.el.pauseBotDifficultySelect) hud.el.pauseBotDifficultySelect.value = clean;
  try {
    localStorage.setItem('sz_bot_diff_v1', clean);
  } catch {}
  if (sendLive) {
    wsSend({ type: 'set_bot_difficulty', difficulty: clean });
  }
}

try {
  const savedDiff = localStorage.getItem('sz_bot_diff_v1');
  if (savedDiff) syncBotDifficultyChoice(savedDiff, false);
} catch {}

hud.el.botDifficultySelect?.addEventListener('change', () => {
  syncBotDifficultyChoice(hud.el.botDifficultySelect.value, false);
});
hud.el.pauseBotDifficultySelect?.addEventListener('change', () => {
  syncBotDifficultyChoice(hud.el.pauseBotDifficultySelect.value, true);
});

try {
  const savedRegion = localStorage.getItem('sz_region_v1');
  if (savedRegion && hud.el.regionSelect) hud.el.regionSelect.value = savedRegion;
} catch {}
hud.el.regionSelect?.addEventListener('change', () => {
  try {
    localStorage.setItem('sz_region_v1', hud.el.regionSelect.value);
  } catch {}
  if (ws && !matchActive) {
    try {
      ws.close();
    } catch {}
  }
});

const quickPlayBtn = document.getElementById('btn-quickplay');
const quickPlayCancelBtn = document.getElementById('btn-quickplay-cancel');
const matchmakingStatusEl = document.getElementById('matchmaking-status');
const matchProgBox = document.getElementById('match-progression-box');
const mpOutcomeEl = document.getElementById('mp-outcome');
const mpMetaEl = document.getElementById('mp-meta');
const mpStatsEl = document.getElementById('mp-stats');
const mpXpEl = document.getElementById('mp-xp');
const mpLevelEl = document.getElementById('mp-level');
const mpNextXpEl = document.getElementById('mp-next-xp');
const mpXpBarEl = document.getElementById('mp-xp-bar');
const mpUnlocksEl = document.getElementById('mp-unlocks');
const profileSummaryBar = document.getElementById('profile-summary-bar');
const mhBodyEl = document.getElementById('match-history-body');
const mhStatusEl = document.getElementById('match-history-status');
const mhPrevBtn = document.getElementById('btn-mh-prev');
const mhNextBtn = document.getElementById('btn-mh-next');
let lastRenderedMatchId = null;
let mhOffset = 0;
const MH_PAGE_SIZE = 5;

function setMatchmakingStatusText(text, isError = false) {
  if (!matchmakingStatusEl) return;
  matchmakingStatusEl.style.display = text ? 'block' : 'none';
  matchmakingStatusEl.style.color = isError ? '#f87171' : '#9fd3ff';
  matchmakingStatusEl.textContent = text;
}

function handleMatchmakingStatus(msg) {
  const st = msg?.state || 'failed';
  if (st === 'searching') {
    setMatchmakingStatusText('MATCHMAKING: SEARCHING FOR COMPATIBLE ROOM...');
    quickPlayCancelBtn?.classList.remove('hidden');
  } else if (st === 'match_found') {
    setMatchmakingStatusText(`MATCH FOUND: ROOM ${msg.roomCode || 'PUBLIC'} (${String(msg.mapId || 'compound').toUpperCase()})`);
  } else if (st === 'joining') {
    setMatchmakingStatusText(`JOINING ROOM ${msg.roomCode || 'PUBLIC'}...`);
    quickPlayCancelBtn?.classList.add('hidden');
    if (hud.el.roomCodeInput && msg.roomCode) hud.el.roomCodeInput.value = msg.roomCode;
    if (hud.el.modeSelect && msg.mode) hud.el.modeSelect.value = msg.mode;
    if (hud.el.mapSelect && msg.mapId) hud.el.mapSelect.value = msg.mapId;
    hud.el.btnPlay?.click();
    setMatchmakingStatusText(`IN MATCH — ROOM ${msg.roomCode || 'PUBLIC'}`);
  } else if (st === 'cancelled') {
    quickPlayCancelBtn?.classList.add('hidden');
    setMatchmakingStatusText('MATCHMAKING CANCELLED');
  } else {
    quickPlayCancelBtn?.classList.add('hidden');
    setMatchmakingStatusText(`CONNECTION FAILED: ${msg.error || 'Try again'}`, true);
  }
}

function renderMatchProgression(msg) {
  if (!matchProgBox) return;
  const prog = msg?.progression;
  if (!prog) {
    matchProgBox.style.display = 'none';
    return;
  }
  if (msg.matchId && msg.matchId === lastRenderedMatchId) return;
  lastRenderedMatchId = msg.matchId || null;
  matchProgBox.style.display = 'block';
  if (mpOutcomeEl) {
    mpOutcomeEl.textContent = prog.won ? 'VICTORY — VERIFIED PROGRESSION' : 'DEFEAT — VERIFIED PROGRESSION';
    mpOutcomeEl.style.color = prog.won ? '#7ce8a4' : '#f87171';
  }
  if (mpMetaEl) {
    const dur = Number(msg.durationSec) || 0;
    const mins = Math.floor(dur / 60);
    const secs = String(dur % 60).padStart(2, '0');
    mpMetaEl.textContent = `${String(msg.mapId || 'compound').toUpperCase()} • ${String(msg.mode || 'tdm').toUpperCase()} • ${mins}:${secs}`;
  }
  if (mpStatsEl) mpStatsEl.textContent = `VERIFIED K/D: ${prog.kills || 0} / ${prog.deaths || 0}`;
  if (mpXpEl) mpXpEl.textContent = `+${prog.xpEarned || 0} XP`;
  if (mpLevelEl) {
    mpLevelEl.textContent = prog.newLevel > prog.prevLevel
      ? `LEVEL UP! LVL ${prog.prevLevel} → LVL ${prog.newLevel}`
      : `LVL ${prog.newLevel || 1}`;
  }
  const curBase = ((prog.newLevel || 1) - 1) * ((prog.newLevel || 1) - 1) * 100;
  const nextXp = prog.nextLevelXp || 100;
  const pct = Math.max(0, Math.min(100, Math.round(((prog.xp - curBase) / Math.max(1, nextXp - curBase)) * 100)));
  if (mpNextXpEl) mpNextXpEl.textContent = `${prog.xp || 0} / ${nextXp} XP`;
  if (mpXpBarEl) mpXpBarEl.style.width = `${pct}%`;
  if (mpUnlocksEl) {
    const unlocks = Array.isArray(prog.newlyUnlocked) ? prog.newlyUnlocked : [];
    if (unlocks.length > 0) {
      mpUnlocksEl.style.display = 'block';
      mpUnlocksEl.textContent = `NEW UNLOCKS: ${unlocks.map((u) => u.name).join(', ')}`;
    } else {
      mpUnlocksEl.style.display = 'none';
    }
  }
}

async function loadMatchHistory(offset = 0) {
  if (!mhBodyEl) return;
  const callsign = (hud.el.nameInput?.value || player.name || 'PILOT').trim();
  mhOffset = Math.max(0, offset);
  if (mhStatusEl) mhStatusEl.textContent = 'Loading recent matches...';
  try {
    const [profRes, mhRes] = await Promise.all([
      fetch(`/api/profile/${encodeURIComponent(callsign)}`),
      fetch(`/api/profile/${encodeURIComponent(callsign)}/matches?limit=${MH_PAGE_SIZE}&offset=${mhOffset}`),
    ]);
    if (profRes.ok && profileSummaryBar) {
      const pj = await profRes.json();
      const pr = pj?.profile;
      if (pr) {
        profileSummaryBar.textContent = `${pr.callsign} • LVL ${pr.level} (${pr.xp} XP) • ${pr.matchesPlayed || 0} MATCHES • ${pr.wins || 0}W / ${pr.losses || 0}L • ${(pr.unlockedWeapons || []).length}/8 WEAPONS`;
      }
    }
    if (!mhRes.ok) {
      if (mhStatusEl) mhStatusEl.textContent = 'Match history unavailable.';
      mhBodyEl.innerHTML = '';
      return;
    }
    const data = await mhRes.json();
    const list = Array.isArray(data.matches) ? data.matches : [];
    mhBodyEl.innerHTML = '';
    if (list.length === 0) {
      if (mhStatusEl) mhStatusEl.textContent = mhOffset > 0 ? 'No more matches on this page.' : 'No completed matches recorded yet.';
    } else {
      if (mhStatusEl) mhStatusEl.textContent = `Showing ${mhOffset + 1}–${mhOffset + list.length}`;
      for (const m of list) {
        const tr = document.createElement('tr');
        const cells = [
          String(m.mapId || 'compound').toUpperCase(),
          String(m.mode || 'tdm').toUpperCase(),
          m.won ? 'WIN' : 'LOSS',
          `${m.kills || 0}/${m.deaths || 0}`,
          `+${m.xpEarned || 0}`,
        ];
        for (const text of cells) {
          const td = document.createElement('td');
          td.textContent = text;
          tr.appendChild(td);
        }
        mhBodyEl.appendChild(tr);
      }
    }
    if (mhPrevBtn) mhPrevBtn.disabled = mhOffset <= 0;
    if (mhNextBtn) mhNextBtn.disabled = list.length < MH_PAGE_SIZE;
  } catch {
    if (mhStatusEl) mhStatusEl.textContent = 'Offline — could not load match history.';
  }
}

quickPlayBtn?.addEventListener('click', () => {
  if (!wsConnected) {
    setMatchmakingStatusText('CONNECTION FAILED: Server not connected yet', true);
    return;
  }
  const mode = hud.el.modeSelect?.value || 'tdm';
  const mapId = hud.el.mapSelect?.value || 'compound';
  setMatchmakingStatusText('MATCHMAKING: SEARCHING...');
  quickPlayCancelBtn?.classList.remove('hidden');
  wsSend({ type: 'quickplay_join', mode, mapId });
});

quickPlayCancelBtn?.addEventListener('click', () => {
  wsSend({ type: 'quickplay_cancel' });
});

document.getElementById('btn-open-leaderboard')?.addEventListener('click', () => {
  loadMatchHistory(0);
});
mhPrevBtn?.addEventListener('click', () => loadMatchHistory(Math.max(0, mhOffset - MH_PAGE_SIZE)));
mhNextBtn?.addEventListener('click', () => loadMatchHistory(mhOffset + MH_PAGE_SIZE));

hud.el.btnPlay.addEventListener('click', () => {
  introCtrl.dismissForGameplay();
  sound.unlock();
  sound.playMatchStart();
  const name = hud.el.nameInput.value.trim() || 'PILOT';
  const botCount = Number(hud.el.botSlider.value);
  player.name = name;
  matchActive = true;
  const mode = hud.el.modeSelect?.value || 'tdm';
  player.mode = mode;
  player.attachments = {
    optic: hud.el.attOptic?.value || 'reddot',
    muzzle: hud.el.attMuzzle?.value || 'none',
    underbarrel: hud.el.attUnderbarrel?.value || 'grip',
    mag: hud.el.attMag?.value || 'standard',
  };
  player.loadout = {
    primary: hud.el.loadoutPrimary?.value || 'pulse',
    secondary: hud.el.loadoutSecondary?.value || 'pistol',
  };
  const shortNames = {
    pulse: 'M4A1',
    scar: 'SCAR-H',
    smg: 'MP7',
    shotgun: 'M870',
    lmg: 'M249',
    rail: 'M24',
    plasma: 'M32',
    pistol: 'M19',
  };
  hud.updateWeaponSlotLabels(player.loadout.primary, player.loadout.secondary, shortNames);
  for (const wid of WEAPON_ORDER) {
    const mag = getActiveWeapon(wid).magSize;
    player.ammo[wid] = mag;
    player.reserveAmmo[wid] = mag * 4;
  }
  player.equip = { frag: EQUIPMENT.frag.startCount, smoke: EQUIPMENT.smoke.startCount, flash: EQUIPMENT.flash.startCount };
  const roomCode = (hud.el.roomCodeInput?.value || 'PUBLIC').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'PUBLIC';
  const botDifficulty = hud.el.botDifficultySelect?.value || 'medium';
  const mapId = hud.el.mapSelect?.value || 'compound';
  ensureMapBuilt(mapId);
  selectedSkinId = hud.el.skinSelect?.value || selectedSkinId;
  selectedCamoId = hud.el.camoSelect?.value || selectedCamoId;
  viewmodel.setOperatorSkin(selectedSkinId);
  viewmodel.setWeaponCamo(selectedCamoId);
  supplyReadyState = false;
  hud.setSupplyReady(false);
  const authToken = wsAuthTokensByCallsign.get(name.toUpperCase()) || undefined;
  lastJoinPayload = {
    type: 'join',
    name,
    ...(authToken ? { authToken } : {}),
    botCount,
    botDifficulty,
    mapId,
    characterId: player.characterId,
    mode,
    roomCode,
    attachments: player.attachments,
    skinId: selectedSkinId,
    camoId: selectedCamoId,
  };
  matchStartAtMs = Date.now();
  matchRespawnCount = 0;
  sendBetaTelemetry('match_start', { mapId, weaponId: player.loadout.primary });
  wsSend(lastJoinPayload);
  syncPlayerProfile(name);
  rebuildSelfAvatar();
  switchWeapon(player.loadout.primary, true);
  hud.updateTacticalStatus('stand', player.equip);
  hud.setOperator(getCharacter(player.characterId), player.name);
  hud.setScreen('playing');
  sound.setMusicMode('combat');
  document.body.classList.add('match-playing');
  try {
    if (!localStorage.getItem('sz_tutorial_done_v1')) startTutorial();
  } catch {}
  if (isTouchDevice) requestMobileFullscreenLandscape();
  requestPlayLock();
});

hud.el.btnSkipTutorial?.addEventListener('click', () => {
  tutorialStep = -1;
  hud.setTutorialPrompt('');
  try {
    localStorage.setItem('sz_tutorial_done_v1', '1');
  } catch {}
});

hud.el.btnReplayTutorial?.addEventListener('click', () => {
  sound.playUiClick();
  try {
    localStorage.removeItem('sz_tutorial_done_v1');
  } catch {}
  hud.el.btnPlay?.click();
});

hud.el.uavPill?.addEventListener('click', () => {
  if (uavReadyState && player.alive) {
    uavReadyState = false;
    hud.setUavReady(false, true);
    wsSend({ type: 'activate_uav' });
  }
});

hud.el.btnOpenLeaderboard?.addEventListener('click', () => {
  sound.playUiClick();
  hud.pushScreen('leaderboard');
  fetch('/api/leaderboard')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      hud.renderLeaderboardAndChallenges(data?.leaderboard || [], currentProfileChallenges);
    })
    .catch(() => {
      hud.renderLeaderboardAndChallenges([], currentProfileChallenges);
    });
});

hud.el.btnCloseLeaderboard?.addEventListener('click', () => {
  sound.playUiClick();
  hud.popScreen();
});

hud.el.supplyPill?.addEventListener('click', () => {
  if (supplyReadyState && player.alive) {
    supplyReadyState = false;
    hud.setSupplyReady(false);
    wsSend({ type: 'activate_supply_drop' });
  }
});

hud.el.skinSelect?.addEventListener('change', () => {
  selectedSkinId = hud.el.skinSelect.value;
  try {
    localStorage.setItem('sz_skin_v1', selectedSkinId);
  } catch {}
  viewmodel.setOperatorSkin(selectedSkinId);
  rebuildSelfAvatar();
  wsSend({ type: 'set_cosmetics', skinId: selectedSkinId });
});

hud.el.camoSelect?.addEventListener('change', () => {
  selectedCamoId = hud.el.camoSelect.value;
  try {
    localStorage.setItem('sz_camo_v1', selectedCamoId);
  } catch {}
  viewmodel.setWeaponCamo(selectedCamoId);
  wsSend({ type: 'set_cosmetics', camoId: selectedCamoId });
});

hud.el.btnSkipKillcam?.addEventListener('click', () => {
  sound.playUiClick();
  skipKillCam();
});

hud.el.btnSpecPrev?.addEventListener('click', () => {
  sound.playUiClick();
  cycleSpectateTarget(-1);
});

hud.el.btnSpecNext?.addEventListener('click', () => {
  sound.playUiClick();
  cycleSpectateTarget(1);
});

hud.el.mapVoteOptions?.addEventListener('click', (e) => {
  const card = e.target.closest?.('[data-map-vote]');
  if (!card) return;
  const mapId = card.getAttribute('data-map-vote');
  if (!mapId) return;
  sound.playUiClick();
  myMapVote = mapId;
  for (const btn of hud.el.mapVoteOptions.querySelectorAll('[data-map-vote]')) {
    btn.classList.toggle('voted', btn.getAttribute('data-map-vote') === mapId);
  }
  wsSend({ type: 'vote_map', mapId });
});

hud.el.scoreboardBody?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.report-btn');
  if (!btn) return;
  const target = btn.getAttribute('data-report-name');
  if (!target) return;
  btn.disabled = true;
  btn.textContent = 'SENT';
  fetch('/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reporter: player.name, target, reason: 'suspicious' }),
  }).catch(() => {});
});

hud.el.btnResume.addEventListener('click', () => {
  sound.playUiClick();
  resumeGame();
});

hud.el.btnHudPause?.addEventListener('click', () => {
  if (touchLayout.editing) return;
  sound.playUiClick();
  pauseGame();
});

hud.el.btnCustomizeHud?.addEventListener('click', () => {
  sound.playUiClick();
  wsSend({ type: 'set_paused', paused: true });
  hud.setScreen('playing');
  touchLayout.openEditor(() => {
    hud.pushScreen('pause');
  });
});

function triggerRestartMatch() {
  sound.unlock();
  sound.playUiClick();
  matchActive = true;
  wsSend({ type: 'set_paused', paused: false });
  wsSend({ type: 'restart_match' });
}

function returnToLobby() {
  sound.unlock();
  sound.playUiClick();
  matchActive = false;
  mouseDown = false;
  player.isAds = false;
  hud.setScopeActive(false);
  for (const [, entry] of remoteAvatars.entries()) {
    scene.remove(entry.avatar.root);
    entry.avatar.dispose?.();
  }
  remoteAvatars.clear();
  vfx.clearTransient?.();
  sound.stopTransient?.();
  wsSend({ type: 'set_paused', paused: true });
  document.exitPointerLock?.();
  document.body.classList.remove('match-playing');
  sound.setMusicMode('lobby');
  hud.setScreen('lobby');
}

hud.el.btnRestartPause?.addEventListener('click', triggerRestartMatch);
hud.el.btnRestartEnd?.addEventListener('click', triggerRestartMatch);
hud.el.btnLobbyPause?.addEventListener('click', returnToLobby);
hud.el.btnLobbyEnd?.addEventListener('click', returnToLobby);

hud.el.sensSlider.addEventListener('input', () => {
  const v = Number(hud.el.sensSlider.value);
  settings.sensitivity = v * 0.001;
  hud.el.sensVal.textContent = v.toFixed(1);
});

hud.el.fovSlider.addEventListener('input', () => {
  const v = Number(hud.el.fovSlider.value);
  settings.baseFov = v;
  hud.el.fovVal.textContent = `${v}°`;
});

hud.el.shakeSlider.addEventListener('input', () => {
  const v = Number(hud.el.shakeSlider.value);
  shake.strength = v / 100;
  hud.el.shakeVal.textContent = `${v}%`;
});

hud.el.volSlider.addEventListener('input', () => {
  const v = Number(hud.el.volSlider.value);
  sound.setVolume(v / 100);
  hud.el.volVal.textContent = `${v}%`;
});

hud.el.musicSlider?.addEventListener('input', () => {
  const v = Number(hud.el.musicSlider.value);
  sound.setMusicVolume(v / 100);
  if (hud.el.musicVal) hud.el.musicVal.textContent = `${v}%`;
});

hud.el.btnTestSound?.addEventListener('click', () => {
  sound.unlock();
  sound.playShot('pulse', true);
  setTimeout(() => sound.playHit(true, true), 140);
});

hud.el.reduceFlashCheck.addEventListener('change', () => {
  settings.reduceFlashing = hud.el.reduceFlashCheck.checked;
  vfx.reduceFlashing = settings.reduceFlashing;
});

hud.el.bloomCheck?.addEventListener('change', () => {
  settings.bloomEnabled = hud.el.bloomCheck.checked;
});
hud.el.shadowsCheck?.addEventListener('change', () => {
  const on = hud.el.shadowsCheck.checked;
  renderer.shadowMap.enabled = on;
  arenaView.setShadowEnabled(on);
});
hud.el.aoCheck?.addEventListener('change', () => {
  gtaoDesired = hud.el.aoCheck.checked;
  syncGtaoPass();
});
hud.el.resScaleSlider?.addEventListener('input', () => {
  const pct = Number(hud.el.resScaleSlider.value);
  if (hud.el.resScaleVal) hud.el.resScaleVal.textContent = `${pct}%`;
  setDynScale(Math.max(0.45, Math.min(2.0, pct / 100)));
});

try {
  const savedCb = localStorage.getItem('sz_cb_v1');
  if (savedCb && hud.el.colorblindSelect) {
    hud.el.colorblindSelect.value = savedCb;
    hud.applyColorblindMode(savedCb);
  }
  const savedLang = localStorage.getItem('sz_lang_v1');
  if (savedLang && hud.el.langSelect) {
    hud.el.langSelect.value = savedLang;
    hud.applyLanguage(savedLang);
  }
  const savedSub = localStorage.getItem('sz_sub_v1');
  if (savedSub === '0' && hud.el.subtitlesCheck) {
    hud.el.subtitlesCheck.checked = false;
    settings.subtitlesEnabled = false;
  }
} catch {}

hud.el.colorblindSelect?.addEventListener('change', () => {
  const mode = hud.el.colorblindSelect.value;
  hud.applyColorblindMode(mode);
  try {
    localStorage.setItem('sz_cb_v1', mode);
  } catch {}
});

hud.el.langSelect?.addEventListener('change', () => {
  const lang = hud.el.langSelect.value;
  hud.applyLanguage(lang);
  try {
    localStorage.setItem('sz_lang_v1', lang);
  } catch {}
});

hud.el.subtitlesCheck?.addEventListener('change', () => {
  settings.subtitlesEnabled = hud.el.subtitlesCheck.checked;
  if (!settings.subtitlesEnabled) hud.showSubtitle('', false);
  try {
    localStorage.setItem('sz_sub_v1', settings.subtitlesEnabled ? '1' : '0');
  } catch {}
});

hud.el.qualitySelect?.addEventListener('change', () => {
  autoLevel = 0;
  qualityCooldown = 3;
  const val = hud.el.qualitySelect.value;
  try {
    localStorage.setItem('sz_quality_v1', val);
  } catch {}
  applyQualityPreset(val);
  if (shouldWarnManualOverride(val, detectedTier)) {
    hud.showSubtitle(`WARNING: ${val.toUpperCase()} exceeds detected ${detectedTier.toUpperCase()} GPU — lower Quality if FPS drops`, true);
    setTimeout(() => hud.showSubtitle('', false), 4500);
  }
});

hud.el.bombBanner?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  wsSend({ type: 'bomb_interact', holding: true });
});
hud.el.bombBanner?.addEventListener('pointerup', () => {
  wsSend({ type: 'bomb_interact', holding: false });
});
hud.el.bombBanner?.addEventListener('pointercancel', () => {
  wsSend({ type: 'bomb_interact', holding: false });
});

const loadingManager = createLoadingManager();
const introOverlayEl = document.getElementById('intro-overlay');
const introPanels = {
  startup: document.getElementById('intro-stage-startup'),
  title: document.getElementById('intro-stage-title'),
  creator: document.getElementById('intro-stage-creator'),
  loading: document.getElementById('intro-stage-loading'),
};
const introLoadingListEl = document.getElementById('intro-loading-list');
const introProgressPctEl = document.getElementById('intro-progress-pct');
const introProgressFillEl = document.getElementById('intro-progress-fill');
const introSkipBtn = document.getElementById('btn-skip-intro');
const introReplayBtn = document.getElementById('btn-replay-intro');
const introModeSelect = document.getElementById('opt-intro-mode');
const introCreatorNameEl = document.getElementById('intro-creator-name');
const lobbyCreatorCreditEl = document.getElementById('lobby-creator-credit');

if (introCreatorNameEl) introCreatorNameEl.textContent = INTRO_CONFIG.creatorName;
if (lobbyCreatorCreditEl) lobbyCreatorCreditEl.textContent = `${INTRO_CONFIG.creatorPrefix} ${INTRO_CONFIG.creatorName}`;
if (introModeSelect) {
  introModeSelect.value = getIntroMode(localStorage);
  introModeSelect.addEventListener('change', () => {
    setIntroMode(localStorage, introModeSelect.value);
  });
}

function renderLoadingSnapshot(snap) {
  if (introProgressPctEl) introProgressPctEl.textContent = `${snap.percent}%`;
  if (introProgressFillEl) introProgressFillEl.style.width = `${snap.percent}%`;
  if (!introLoadingListEl) return;
  introLoadingListEl.innerHTML = '';
  for (const t of snap.tasks) {
    const row = document.createElement('div');
    row.className = 'intro-task-row';
    const lbl = document.createElement('span');
    lbl.textContent = t.label;
    const st = document.createElement('span');
    st.className = `intro-status-${t.status}`;
    st.textContent = t.detail ? `${t.status} (${t.detail})` : t.status;
    row.append(lbl, st);
    introLoadingListEl.appendChild(row);
  }
}

loadingManager.subscribe(renderLoadingSnapshot);

const introCtrl = createIntroController({
  loadingManager,
  storage: localStorage,
  onStageChange(nextStage) {
    if (!introOverlayEl) return;
    if (nextStage === 'menu') {
      introOverlayEl.classList.add('intro-hidden');
      return;
    }
    introOverlayEl.classList.remove('intro-hidden');
    for (const [k, el] of Object.entries(introPanels)) {
      if (el) el.classList.toggle('active', k === nextStage);
    }
  },
  onCue() {

    try {
      if (sound?.ctx?.state === 'running') sound.playUiClick?.();
    } catch {}
  },
});

introSkipBtn?.addEventListener('click', () => introCtrl.skip());
introReplayBtn?.addEventListener('click', () => introCtrl.replay());
window.addEventListener('keydown', (e) => {
  if ((e.code === 'Escape' || e.code === 'Space') && introCtrl.getStage() !== 'menu' && introCtrl.getStage() !== 'idle') {
    introCtrl.skip();
  }
});

loadingManager.startTask('engine');
loadingManager.completeTask('engine');
loadingManager.startTask('core_assets');
loadingManager.completeTask('core_assets');
loadingManager.startTask('audio');
try {
  if (sound) loadingManager.completeTask('audio');
  else loadingManager.failTask('audio', 'UNAVAILABLE');
} catch {
  loadingManager.failTask('audio', 'UNAVAILABLE');
}
loadingManager.startTask('ui');
loadingManager.completeTask('ui');
loadingManager.deferTask('operators', 'LAZY');
loadingManager.deferTask('weapons', 'LAZY');
loadingManager.deferTask('maps', 'ON DEMAND');

loadingManager.startTask('profile');
(async () => {
  try {
    const savedName = (hud.el.nameInput?.value || player.name || '').trim();
    if (!savedName) {
      loadingManager.completeTask('profile', 'GUEST');
      return;
    }
    const r = await fetch(`/api/profile/${encodeURIComponent(savedName)}`);
    if (r.ok) loadingManager.completeTask('profile', 'RESTORED');
    else loadingManager.completeTask('profile', 'GUEST');
  } catch {
    loadingManager.failTask('profile', 'OFFLINE');
  }
})();

loadingManager.startTask('multiplayer');
setTimeout(() => {
  const mp = loadingManager.getTask('multiplayer');
  if (mp && mp.status === 'INITIALIZING') {
    loadingManager.failTask('multiplayer', 'RETRYING');
  }
}, 4000);

renderLoadingSnapshot(loadingManager.getSnapshot());
introCtrl.start();

window.__szIntro = () => ({
  stage: introCtrl.getStage(),
  mode: getIntroMode(localStorage),
  progress: loadingManager.getProgress(),
  creatorName: INTRO_CONFIG.creatorName,
  skip: () => introCtrl.skip(),
  replay: () => introCtrl.replay(),
});

connectWS();

const timer = new THREE.Timer();
timer.connect(document);

let elapsed = 0;
let netAccum = 0;
let pingAccum = 0;
const _camFwd = new THREE.Vector3();
const _ejectPos = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();

const _muzzlePos = new THREE.Vector3();
let lastCamBreathX = 0;
let lastCamBreathY = 0;
let lastCamLeanX = 0;
let lastCamLeanZ = 0;

function fireCurrentWeapon(shotIndex) {
  const w = getActiveWeapon(player.weaponId);
  const moveSpeed = Math.hypot(player.vx, player.vz);
  const crouchSpreadMult = player.crouching ? 0.65 : 1.0;
  const spreadRadius =
    Math.min(
      w.spreadMax,
      w.spreadBase + shotIndex * w.spreadPerShot + (moveSpeed > 2 ? w.spreadMoveBonus : 0)
    ) *
    (player.isAds ? 0.3 : 1.0) *
    crouchSpreadMult;

  const spread = sampleDiscSpread(spreadRadius);
  const aimYaw = player.yaw + recoil.yaw + (player.thirdPerson ? 0 : lastCamBreathX) + spread.x;
  const aimPitch = Math.max(-1.55, Math.min(1.55, player.pitch + recoil.pitch + (player.thirdPerson ? 0 : lastCamBreathY) + spread.y));

  const cp = Math.cos(aimPitch);
  const dir = [-Math.sin(aimYaw) * cp, Math.sin(aimPitch), -Math.cos(aimYaw) * cp];

  let origin;
  let fireDir = dir;
  if (!player.thirdPerson) {
    origin = [player.x + lastCamLeanX, player.y + player.eyeHeight, player.z + lastCamLeanZ];
  } else {
    const camPos = camera.position;
    camera.getWorldDirection(_camFwd);
    const hit = raycastArena(camPos.x, camPos.y, camPos.z, _camFwd.x, _camFwd.y, _camFwd.z, w.range);
    const aimPt = hit
      ? hit.point
      : [camPos.x + _camFwd.x * w.range, camPos.y + _camFwd.y * w.range, camPos.z + _camFwd.z * w.range];
    origin = [player.x, player.y + player.eyeHeight - 0.12, player.z];
    const tx = aimPt[0] - origin[0];
    const ty = aimPt[1] - origin[1];
    const tz = aimPt[2] - origin[2];
    const tLen = Math.hypot(tx, ty, tz) || 1;
    fireDir = [tx / tLen, ty / tLen, tz / tLen];
  }

  wsSend({
    type: 'fire',
    weapon: w.id,
    origin,
    dir: fireDir,
    latencyMs,
  });

  if (w.ejectsCasing && !player.thirdPerson && !(player.isAds && w.id === 'rail')) {
    viewmodel.getEjectWorldPos(_ejectPos);
    _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    vfx.spawnShellCasing(_ejectPos, _camRight, _camUp, () => sound.playCasingClink());
  }

  const yawKick = w.recoilYawPattern[shotIndex % w.recoilYawPattern.length] || 0;
  recoil.kick(w.recoilPitch, yawKick);
  shake.add(w.trauma);
  viewmodel.triggerShot(w.color);
  if (!player.thirdPerson) {
    viewmodel.getMuzzleWorldPos(_muzzlePos);
    vfx.spawnSmokePuff([_muzzlePos.x, _muzzlePos.y, _muzzlePos.z], 1, 0.22, 0xb8b2a6);
  }
  sound.playShot(w.id, true, null, false, !!getActiveWeapon(w.id).suppressed);
}

renderer.setAnimationLoop(() => {
  if (document.hidden || contextLost) return;
  timer.update();
  const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
  const isPausedScreen = hud.currentScreen() === 'pause' || touchLayout.editing;

  let strafeInput = 0;
  const activeWeaponDef = getActiveWeapon(player.weaponId);
  const padAdsScale = computeAdsSensitivityScale(
    settings.baseFov,
    settings.baseFov * activeWeaponDef.adsFovFactor
  );
  const pad = inputManager.pollGamepad(dt, elapsed, {
    isAds: player.isAds,
    adsScale: padAdsScale,
    sensitivity: settings.sensitivity,
  });

  if (pad.connected) {
    const scr = hud.currentScreen();
    if (pad.pausePressed) {
      if (scr === 'playing') {
        pauseGame();
      } else if (scr === 'pause') {
        resumeGame();
      }
    }
    if (scr === 'lobby' && pad.confirmPressed) {
      hud.el.btnPlay?.click();
    } else if (scr === 'pause' && pad.confirmPressed) {
      hud.el.btnResume?.click();
    } else if (scr === 'match_end' && pad.confirmPressed) {
      hud.el.btnRestartEnd?.click();
    }
  }

  if (isPausedScreen) {
    renderFrame();
    return;
  }

  elapsed += dt;

  const controlsActive =
    !touchLayout.editing &&
    (pointerLocked ||
      ((isTouchDevice || pad.connected) && hud.currentScreen() === 'playing'));

  if (matchActive && player.alive && controlsActive) {
    if (pad.connected) {
      player.yaw -= pad.lookX;
      player.pitch = Math.max(-1.48, Math.min(1.48, player.pitch - pad.lookY));
      if (Math.abs(pad.lookX) > 0 || Math.abs(pad.lookY) > 0) {
        viewmodel.addMouseSway(pad.lookX * 90, pad.lookY * 90);
      }
      if (pad.jumpPressed) player.jumpBuffer = 0.14;
      if (pad.dashPressed) tryDash();
      if (pad.reloadPressed) startReload();
      if (pad.weaponNextPressed) {
        const idx = WEAPON_ORDER.indexOf(player.weaponId);
        switchWeapon(WEAPON_ORDER[(idx + 1) % WEAPON_ORDER.length]);
      } else if (pad.weaponPrevPressed) {
        const idx = WEAPON_ORDER.indexOf(player.weaponId);
        switchWeapon(WEAPON_ORDER[(idx + WEAPON_ORDER.length - 1) % WEAPON_ORDER.length]);
      }
      if (inputManager.activeDevice === 'gamepad') {
        player.isAds = pad.adsHeld;
        hud.setScopeActive(player.isAds && player.weaponId === 'rail');
      }
    }

    const fwdX = -Math.sin(player.yaw);
    const fwdZ = -Math.cos(player.yaw);
    const rightX = Math.cos(player.yaw);
    const rightZ = -Math.sin(player.yaw);

    const crouchHeld = keys.has('KeyC') || keys.has('ControlLeft') || touchCrouch || pad.crouchHeld;
    player.slideCooldown = Math.max(0, player.slideCooldown - dt);
    if (player.slideTimer > 0) {
      player.slideTimer = Math.max(0, player.slideTimer - dt);
    }
    player.crouching = crouchHeld || player.slideTimer > 0;

    let moveX = 0;
    let moveZ = 0;
    if (keys.has('KeyW')) { moveX += fwdX; moveZ += fwdZ; }
    if (keys.has('KeyS')) { moveX -= fwdX; moveZ -= fwdZ; }
    if (keys.has('KeyD')) { moveX += rightX; moveZ += rightZ; strafeInput += 1; }
    if (keys.has('KeyA')) { moveX -= rightX; moveZ -= rightZ; strafeInput -= 1; }
    if (Math.abs(touchMoveY) > 0.08) {
      moveX += fwdX * touchMoveY;
      moveZ += fwdZ * touchMoveY;
    }
    if (Math.abs(touchMoveX) > 0.08) {
      moveX += rightX * touchMoveX;
      moveZ += rightZ * touchMoveX;
      strafeInput += touchMoveX;
    }
    if (Math.abs(pad.moveY) > 0) {
      moveX += fwdX * pad.moveY;
      moveZ += fwdZ * pad.moveY;
    }
    if (Math.abs(pad.moveX) > 0) {
      moveX += rightX * pad.moveX;
      moveZ += rightZ * pad.moveX;
      strafeInput += pad.moveX;
    }

    const charStats = getCharacter(player.characterId);
    if (player.slideTimer <= 0) {
      const len = Math.hypot(moveX, moveZ);
      let maxSpeed = charStats.moveSpeed;
      if (player.prone) maxSpeed = charStats.moveSpeed * 0.36;
      else if (player.isAds) maxSpeed = charStats.moveSpeed * 0.62;
      else if (player.crouching) maxSpeed = charStats.moveSpeed * 0.56;
      if (performance.now() < overdriveUntilMs) maxSpeed *= 1.15;

      if (len > 0) {
        moveX = (moveX / len) * maxSpeed;
        moveZ = (moveZ / len) * maxSpeed;
      }

      const curDotWish = player.vx * moveX + player.vz * moveZ;
      const isStoppingOrCounterStrafe = len === 0 || curDotWish < 0;
      const accel = player.grounded ? (isStoppingOrCounterStrafe ? 22.0 : 15.5) : 4.6;
      const blend = 1 - Math.exp(-accel * dt);
      player.vx += (moveX - player.vx) * blend;
      player.vz += (moveZ - player.vz) * blend;
    } else {

      const slideDamp = Math.exp(-2.2 * dt);
      player.vx *= slideDamp;
      player.vz *= slideDamp;
      if (Math.random() < 0.35) {
        vfx.spawnImpactSparks([player.x, player.y + 0.08, player.z], 0x38bdf8, 1);
      }
    }

    if (player.grounded) player.coyoteTimer = 0.11;
    else player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);

    if (player.jumpBuffer > 0) {
      player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
      if (player.coyoteTimer > 0) {
        player.vy = 9.0;
        player.grounded = false;
        player.coyoteTimer = 0;
        player.jumpBuffer = 0;
        sound.playJump();
      }
    }

    const wasGrounded = player.grounded;
    const preLandingVy = player.vy;

    player.vy -= 22.0 * dt;
    const bodyHeight = player.prone
      ? PLAYER_HEIGHT_PRONE
      : player.crouching
        ? PLAYER_HEIGHT_CROUCH
        : PLAYER_HEIGHT;
    const res = resolvePlayerCollisions(
      player.x + player.vx * dt,
      player.y + player.vy * dt,
      player.z + player.vz * dt,
      player.vy,
      undefined,
      bodyHeight,
      brokenDestructibles
    );
    player.x = res.x;
    player.y = res.y;
    player.z = res.z;
    player.vy = res.vy;
    player.grounded = res.grounded;

    if (!wasGrounded && player.grounded && preLandingVy < -4.2) {
      const impact = Math.min(1, (-preLandingVy) / 16);
      const motionScale = settings.reduceFlashing ? 0.35 : 1.0;
      player.landDip = -impact * 0.22 * motionScale;
      viewmodel.triggerLandingDip(-preLandingVy * motionScale);
      shake.add(impact * 0.16 * settings.shakeStrength);
      sound.playLand(-preLandingVy, getSurfaceMaterialAt(player.x, player.y, player.z));
    }

    const horizSpeed = Math.hypot(player.vx, player.vz);
    if (horizSpeed > 1.2) advanceTutorial(0);
    if (player.isAds) advanceTutorial(1);
    if (player.grounded && player.slideTimer <= 0 && horizSpeed > 1.8) {
      player.stepDist += horizSpeed * dt;
      const stride = player.crouching ? 1.55 : horizSpeed > 7.2 ? 2.6 : 2.15;
      if (player.stepDist >= stride) {
        player.stepDist = 0;
        const speedScale = player.crouching ? 0.58 : horizSpeed > 7.2 ? 1.08 : 0.88;
        sound.playFootstep(getSurfaceMaterialAt(player.x, player.y, player.z), false, speedScale);
      }
    }

    const targetLean = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
    player.lean += (targetLean - player.lean) * (1 - Math.exp(-14 * dt));

    const targetEye = player.prone
      ? PLAYER_EYE_PRONE
      : player.crouching
        ? PLAYER_EYE_CROUCH
        : PLAYER_EYE_HEIGHT;
    player.eyeHeight += (targetEye - player.eyeHeight) * (1 - Math.exp(-14 * dt));
    player.landDip += (0 - player.landDip) * (1 - Math.exp(-12 * dt));
    sound.setLowHpHeartbeat(player.alive && player.hp <= 30);
    hud.updateTacticalStatus(player.prone ? 'prone' : player.crouching ? 'crouch' : 'stand', player.equip);

    for (const pad of JUMP_PADS) {
      if (Math.hypot(player.x - pad.x, player.z - pad.z) < pad.radius && player.y < 1.2) {
        player.vy = pad.boostY;
        player.vx += pad.boostX;
        player.vz += pad.boostZ;
        player.grounded = false;
        sound.playJumpPad();
        shake.add(0.28);
      }
    }

    if (player.dashCharge < 1.0) {
      player.dashCharge = Math.min(1.0, player.dashCharge + dt / (charStats.dashCooldown || 2.4));
    }
    hud.setDash(player.dashCharge);

    const w = getActiveWeapon(player.weaponId);
    if (player.reloading) {
      player.reloadTimer -= dt;
      const progress = 1 - Math.max(0, player.reloadTimer / player.reloadDuration);
      hud.setReload(true, progress);
      if (player.reloadTimer <= 0) {
        player.reloading = false;
        const cur = Math.max(0, player.ammo[w.id] ?? 0);
        const res = Math.max(0, player.reserveAmmo[w.id] ?? 0);
        const take = Math.min(Math.max(0, w.magSize - cur), res);
        player.ammo[w.id] = cur + take;
        player.reserveAmmo[w.id] = res - take;
        hud.setReload(false);
        hud.setWeapon(w, player.ammo[w.id], player.reserveAmmo[w.id]);
      }
    } else {
      const before = player.ammo[w.id];
      player.ammo[w.id] = fireClock.step(elapsed, mouseDown || pad.fireHeld, before, w.fireRate, (shotIdx) => {
        fireCurrentWeapon(shotIdx);
        advanceTutorial(2);
      });
      if (player.ammo[w.id] !== before) {
        hud.setWeapon(w, player.ammo[w.id], player.reserveAmmo[w.id]);
        if (player.ammo[w.id] === 0 && (player.reserveAmmo[w.id] || 0) > 0) startReload();
      }
    }

    const spreadPx = 6 + (horizSpeed / 10) * 10 + recoil.pitch * 180 - (player.prone ? 4 : player.crouching ? 2 : 0);
    hud.setCrosshairSpread(Math.max(3, player.isAds ? spreadPx * 0.45 : spreadPx), player.isAds);

    let bestAmmoPk = null;
    let bestAmmoDist = Infinity;
    for (const pk of PICKUP_SPAWNS) {
      if (pk.type !== 'ammo') continue;
      if (latestPickupStates) {
        const st = latestPickupStates.find((s) => s.id === pk.id);
        if (st && !st.active) continue;
      }
      const d = Math.hypot(player.x - pk.x, (player.y + 0.9) - pk.y, player.z - pk.z);
      if (d <= AMMO_PICKUP_INTERACT_RADIUS && d < bestAmmoDist) {
        bestAmmoDist = d;
        bestAmmoPk = pk;
      }
    }
    nearbyAmmoPickup = bestAmmoPk;
    if (bestAmmoPk) {
      const curRes = Math.max(0, player.reserveAmmo[w.id] ?? 0);
      const isFull = curRes >= w.magSize * 4;
      const promptText = isFull
        ? 'RESERVE AMMO FULL'
        : isTouchDevice
          ? 'TAP TO RESUPPLY AMMO'
          : '[E] RESUPPLY AMMO';
      hud.setAmmoPickupPrompt(true, promptText, isFull);
    } else {
      hud.setAmmoPickupPrompt(false);
    }
  } else {
    nearbyAmmoPickup = null;
    hud.setAmmoPickupPrompt(false);
  }

  const curW = getActiveWeapon(player.weaponId);
  recoil.update(dt, curW.recoilDecayRate);
  player.dashFovBoost *= Math.exp(-7 * dt);
  const sh = shake.step(dt);

  const scopeActive =
    matchActive &&
    player.alive &&
    (pointerLocked || isTouchDevice) &&
    !player.thirdPerson &&
    player.isAds &&
    !player.reloading &&
    curW.hasScopeOverlay;
  hud.setScopeActive(scopeActive);

  const breathX = scopeActive ? Math.sin(elapsed * 1.9) * 0.0022 : 0;
  const breathY = scopeActive ? Math.cos(elapsed * 1.3) * 0.0028 : 0;

  const targetFov =
    (player.isAds && !player.reloading ? settings.baseFov * curW.adsFovFactor : settings.baseFov) +
    player.dashFovBoost +
    (player.slideTimer > 0 ? 6 : 0);
  camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-14 * dt));
  camera.updateProjectionMatrix();

  const slideRoll = player.slideTimer > 0 ? -0.095 : 0;
  const leanRoll = -player.lean * 0.14;
  const leanOffset = player.lean * 0.42;
  const leanX = Math.cos(player.yaw) * leanOffset;
  const leanZ = -Math.sin(player.yaw) * leanOffset;

  const moveSpdCam = Math.hypot(player.vx, player.vz);
  const sprintBobAmp =
    player.grounded && !player.isAds && !settings.reduceFlashing && player.slideTimer <= 0 && moveSpdCam > 1.5
      ? Math.min(1, moveSpdCam / 10)
      : 0;
  const camBobY = Math.sin(elapsed * 11.5) * 0.038 * sprintBobAmp;
  const camBobRoll = Math.cos(elapsed * 5.75) * 0.008 * sprintBobAmp;

  if (hud.currentScreen() === 'match_end' && matchEndCountdownLeft > 0) {
    matchEndCountdownLeft = Math.max(0, matchEndCountdownLeft - dt);
    hud.setMatchEndCountdown(matchEndCountdownLeft);
  }

  if (!matchActive) {
    const orbitAngle = elapsed * 0.22;
    camera.position.set(Math.cos(orbitAngle) * 26, 13, Math.sin(orbitAngle) * 26);
    camera.lookAt(0, 2.5, 0);
    viewmodel.setVisible(false);
  } else if (!player.alive && killCamState.active) {
    killCamState.elapsed += dt;
    if (killCamState.respawnLeft > 0) killCamState.respawnLeft = Math.max(0, killCamState.respawnLeft - dt);
    if (killCamState.elapsed >= killCamState.duration) {
      skipKillCam();
    } else {
      const u = Math.max(0, Math.min(1, killCamState.elapsed / Math.max(0.1, killCamState.duration)));
      const tr = killCamState.trail;
      let kx = killCamState.killerPos ? killCamState.killerPos[0] : player.x;
      let ky = killCamState.killerPos ? killCamState.killerPos[1] : player.y;
      let kz = killCamState.killerPos ? killCamState.killerPos[2] : player.z;
      let kyaw = 0;
      if (tr && tr.length > 0) {
        const fIdx = Math.min(tr.length - 1, u * (tr.length - 1));
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(tr.length - 1, i0 + 1);
        const frac = fIdx - i0;
        kx = tr[i0].x + (tr[i1].x - tr[i0].x) * frac;
        ky = tr[i0].y + (tr[i1].y - tr[i0].y) * frac;
        kz = tr[i0].z + (tr[i1].z - tr[i0].z) * frac;
        const y0 = tr[i0].yaw || 0;
        let dyaw = (tr[i1].yaw || 0) - y0;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        kyaw = y0 + dyaw * frac;
      }
      const pivotY = ky + 1.55;
      const backX = Math.sin(kyaw);
      const backZ = Math.cos(kyaw);
      const desiredDist = 2.6;
      const kcLen = Math.hypot(backX, 0.25, backZ) || 1;
      const occ = raycastArena(kx, pivotY, kz, backX / kcLen, 0.25 / kcLen, backZ / kcLen, desiredDist);
      const dist = occ ? Math.max(0.55, occ.distance - 0.35) : desiredDist;
      spectateCamGoal.set(kx + backX * dist, Math.max(0.5, pivotY + 0.45), kz + backZ * dist);
      if (!spectateCamReady) {
        spectateCamPos.copy(spectateCamGoal);
        spectateCamReady = true;
      } else {
        spectateCamPos.lerp(spectateCamGoal, 1 - Math.exp(-12 * dt));
      }
      camera.position.copy(spectateCamPos);
      const vp = killCamState.victimPos || [player.x, player.y + 1, player.z];
      camera.lookAt(vp[0], vp[1] + 0.3, vp[2]);
      viewmodel.setVisible(false);
      if (selfAvatar) selfAvatar.root.visible = false;
      const hsTag = killCamState.headshot ? ' (HEADSHOT)' : '';
      hud.setRespawning(
        true,
        'KILL CAM',
        `${killCamState.killerName} • ${killCamState.weapon}${hsTag}`,
        'killcam'
      );
    }
  } else if (!player.alive) {
    if (killCamState.respawnLeft > 0) killCamState.respawnLeft = Math.max(0, killCamState.respawnLeft - dt);
    let targetEntry = spectateTargetId ? remoteAvatars.get(spectateTargetId) : null;
    if (!targetEntry || !targetEntry.alive) {
      cycleSpectateTarget(1);
      targetEntry = spectateTargetId ? remoteAvatars.get(spectateTargetId) : null;
    }
    if (targetEntry && targetEntry.alive) {
      const tyaw = targetEntry.avatar.root.rotation.y;
      const px = targetEntry.curPos.x;
      const py = targetEntry.curPos.y + 1.65;
      const pz = targetEntry.curPos.z;
      const bx = Math.sin(tyaw);
      const bz = Math.cos(tyaw);
      const spLen = Math.hypot(bx, 0.2, bz) || 1;
      const occ = raycastArena(px, py, pz, bx / spLen, 0.2 / spLen, bz / spLen, 4.0);
      const dist = occ ? Math.max(0.65, occ.distance - 0.35) : 4.0;
      spectateCamGoal.set(px + bx * dist, Math.max(0.5, py + 0.55), pz + bz * dist);
      if (!spectateCamReady) {
        spectateCamPos.copy(spectateCamGoal);
        spectateCamReady = true;
      } else {
        spectateCamPos.lerp(spectateCamGoal, 1 - Math.exp(-10 * dt));
      }
      camera.position.copy(spectateCamPos);
      camera.lookAt(px - bx * 6, py - 0.2, pz - bz * 6);
      const waitText =
        killCamState.respawnLeft > 0
          ? `SPECTATING: ${targetEntry.name || 'ALLY'} • Respawn ${Math.ceil(killCamState.respawnLeft)}s`
          : `SPECTATING: ${targetEntry.name || 'ALLY'} • Next round`;
      hud.setRespawning(true, 'SPECTATING', waitText, 'spectate');
    } else {
      camera.position.set(player.x, Math.max(0.32, player.y + 0.35), player.z);
      camera.rotation.set(0.28, player.yaw, 0.52);
      const fallbackText =
        killCamState.respawnLeft > 0
          ? `Respawning in ${Math.ceil(killCamState.respawnLeft)}s...`
          : 'Waiting for next round...';
      hud.setRespawning(true, 'ELIMINATED', fallbackText, 'default');
    }
    viewmodel.setVisible(false);
    if (selfAvatar) selfAvatar.root.visible = false;
  } else if (!player.thirdPerson) {
    lastCamBreathX = breathX;
    lastCamBreathY = breathY;
    lastCamLeanX = leanX;
    lastCamLeanZ = leanZ;
    camera.position.set(
      player.x + leanX + sh.px,
      player.y + player.eyeHeight + player.landDip + camBobY + sh.py,
      player.z + leanZ
    );
    camera.rotation.set(
      player.pitch + recoil.pitch + sh.rx + breathY,
      player.yaw + recoil.yaw + sh.ry + breathX,
      sh.rz + slideRoll + leanRoll + camBobRoll
    );
    viewmodel.setVisible(player.alive && !scopeActive);
    if (selfAvatar) selfAvatar.root.visible = false;
  } else {
    const pivotX = player.x + Math.cos(player.yaw) * 0.55;
    const pivotY = player.y + player.eyeHeight + 0.25;
    const pivotZ = player.z - Math.sin(player.yaw) * 0.55;

    const cp = Math.cos(player.pitch);
    const backX = Math.sin(player.yaw) * cp;
    const backY = -Math.sin(player.pitch);
    const backZ = Math.cos(player.yaw) * cp;

    const desiredDist = 4.2;
    const occlude = raycastArena(pivotX, pivotY, pivotZ, backX, backY, backZ, desiredDist);
    const actualDist = occlude ? Math.max(0.6, occlude.distance - 0.35) : desiredDist;

    camera.position.set(
      pivotX + backX * actualDist + sh.px,
      Math.max(0.4, pivotY + backY * actualDist + sh.py),
      pivotZ + backZ * actualDist
    );
    camera.rotation.set(
      player.pitch + recoil.pitch + sh.rx,
      player.yaw + recoil.yaw + sh.ry,
      sh.rz
    );
    viewmodel.setVisible(false);
    if (selfAvatar) {
      selfAvatar.root.visible = player.alive;
      selfAvatar.root.position.set(player.x, player.y, player.z);
      selfAvatar.root.rotation.y = player.yaw;
      selfAvatar.updateAnimation(dt, {
        speed: Math.hypot(player.vx, player.vz),
        crouching: player.crouching,
        stance: player.prone ? 'prone' : player.crouching ? 'crouch' : 'stand',
        lean: player.lean,
        alive: player.alive,
        grounded: player.grounded,
        reloading: player.reloading,
        isAds: player.isAds,
        pitch: player.pitch,
        weaponId: player.weaponId,
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
      });
    }
  }

  const curSpeed = Math.hypot(player.vx, player.vz);
  const isSprinting =
    player.grounded &&
    !player.isAds &&
    !player.crouching &&
    !player.prone &&
    player.slideTimer <= 0 &&
    !mouseDown &&
    curSpeed > 7.2;
  viewmodel.update(dt, {
    moveSpeed: curSpeed,
    strafeInput,
    grounded: player.grounded,
    isAds: player.isAds,
    isReloading: player.reloading,
    reloadProgress: player.reloading ? 1 - player.reloadTimer / player.reloadDuration : 0,
    isSliding: player.slideTimer > 0,
    isSprinting,
    holdingBreath: Boolean(keys['ShiftLeft'] || keys['ShiftRight']),
    swayAmp: curW.swayAmp || 0.0022,
  });

  camera.getWorldDirection(_camFwd);
  sound.updateListener(camera.position, _camFwd, camera.up);
  arenaView.updateShadowFocus?.(player.x, player.z);

  const interp = 1 - Math.exp(-15 * dt);
  const renderTime = performance.now() - REMOTE_INTERP_DELAY_MS;
  for (const entry of remoteAvatars.values()) {
    const prevX = entry.curPos.x;
    const prevZ = entry.curPos.z;
    const buf = entry.snapBuf;
    let desiredYaw = entry.targetYaw;
    if (buf && buf.length >= 2) {
      while (buf.length > 2 && buf[1].t <= renderTime) {
        buf.shift();
      }
      const s0 = buf[0];
      const s1 = buf[1];
      if (renderTime >= s0.t && renderTime <= s1.t && s1.t > s0.t) {
        const alpha = (renderTime - s0.t) / (s1.t - s0.t);
        entry.curPos.set(
          s0.x + (s1.x - s0.x) * alpha,
          s0.y + (s1.y - s0.y) * alpha,
          s0.z + (s1.z - s0.z) * alpha
        );
        let segDYaw = s1.yaw - s0.yaw;
        while (segDYaw > Math.PI) segDYaw -= Math.PI * 2;
        while (segDYaw < -Math.PI) segDYaw += Math.PI * 2;
        desiredYaw = s0.yaw + segDYaw * alpha;
      } else {
        entry.curPos.lerp(entry.targetPos, interp);
      }
    } else {
      entry.curPos.lerp(entry.targetPos, interp);
    }
    entry.avatar.root.position.copy(entry.curPos);

    let dYaw = desiredYaw - entry.avatar.root.rotation.y;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const yawStep = dYaw * (buf && buf.length >= 2 ? Math.min(1, interp * 1.5) : interp);
    entry.avatar.root.rotation.y += yawStep;
    const turnRate = yawStep / Math.max(dt, 0.016);

    const distMoved = Math.hypot(entry.curPos.x - prevX, entry.curPos.z - prevZ);
    const spd = distMoved / Math.max(dt, 0.001);
    if (entry.prevGrounded === false && entry.grounded && entry.alive) {
      const landSurf = getSurfaceMaterialAt(entry.curPos.x, entry.curPos.y, entry.curPos.z);
      const landPos = [entry.curPos.x, entry.curPos.y + 0.15, entry.curPos.z];
      sound.playLand(7.5, landSurf, landPos, isOccludedFromCamera(landPos));
    }
    entry.prevGrounded = entry.grounded;
    if (typeof entry.prevHp === 'number' && entry.hp < entry.prevHp && entry.alive) {
      entry.avatar.triggerHitReaction?.(Math.min(1, (entry.prevHp - entry.hp) / 45));
    }
    entry.prevHp = entry.hp;

    if (entry.alive && entry.grounded && spd > 1.8) {
      entry.stepDist += distMoved;
      const remoteStride = entry.crouching ? 1.65 : spd > 6.5 ? 2.55 : 2.15;
      if (entry.stepDist >= remoteStride) {
        entry.stepDist = 0;
        const surf = getSurfaceMaterialAt(entry.curPos.x, entry.curPos.y, entry.curPos.z);
        const posArr = [entry.curPos.x, entry.curPos.y + 0.2, entry.curPos.z];
        sound.playRemoteFootstep(surf, posArr, isOccludedFromCamera(posArr), Boolean(entry.crouching));
      }
    }
    const camDist = camera.position.distanceTo(entry.curPos);
    const wantAvatarShadow = renderer.shadowMap.enabled && entry.alive && camDist <= (arenaView.shadowSpan || 36) + 2;
    if (entry.shadowLod !== wantAvatarShadow) {
      entry.shadowLod = wantAvatarShadow;
      entry.avatar.root.traverse((o) => {
        if (o.isMesh && !o.isSprite) o.castShadow = wantAvatarShadow;
      });
    }
    entry.avatar.updateAnimation(dt, {
      speed: spd,
      crouching: entry.crouching,
      stance: entry.stance || (entry.crouching ? 'crouch' : 'stand'),
      lean: entry.lean || 0,
      alive: entry.alive,
      grounded: entry.grounded,
      reloading: Boolean(entry.reloading),
      pitch: entry.targetPitch,
      weaponId: entry.weapon || 'pulse',
      x: entry.curPos.x,
      y: entry.curPos.y,
      z: entry.curPos.z,
      yaw: entry.avatar.root.rotation.y,
      turnRate,
      camDist,
    });
    entry.avatar.faceCamera(camera);
  }

  const dropLerp = 1 - Math.exp(-10 * dt);
  for (const dm of supplyDropMeshes.values()) {
    dm.mesh.position.y += (dm.targetY - dm.mesh.position.y) * dropLerp;
    if (dm.mesh.userData.beacon) {
      dm.mesh.userData.beacon.material.opacity = 0.22 + Math.sin(elapsed * 5.0) * 0.14;
    }
  }

  arenaView.update(elapsed, dt, latestPickupStates);
  vfx.update(dt);
  minimapAccum += dt;
  indoorCheckAccum += dt;
  if (matchActive && indoorCheckAccum >= 0.25) {
    indoorCheckAccum = 0;
    const roofHit = raycastArena(player.x, player.y + 1.5, player.z, 0, 1, 0, 6.5);
    sound.setIndoorAcoustics(Boolean(roofHit));
  }
  const effMinimapTier = settings.quality === 'auto' ? detectedTier : settings.quality;
  const minimapInterval =
    effMinimapTier === 'high' ? 0.033 : effMinimapTier === 'medium' ? 0.05 : effMinimapTier === 'low' ? 0.08 : 0.12;
  if (matchActive && latestStateMsg) {
    if (minimapAccum >= minimapInterval) {
      minimapAccum = 0;
      minimap.render({
        player,
        players: latestStateMsg.players || [],
        radarPings: latestStateMsg.radarPings || [],
        domZones: latestStateMsg.domZones || [],
        snd: latestStateMsg.snd || null,
        mode: player.mode,
      });
    }
    if (player.mode === 'snd' && latestStateMsg.snd) {
      const snd = latestStateMsg.snd;
      const bomb = snd.bomb;
      let bannerText = '';
      let progress = 0;
      if (snd.banner) {
        bannerText = snd.banner;
      } else if (bomb.state === 'planted') {
        const nearBomb = player.alive && player.team === 'bravo' && Math.hypot(player.x - bomb.x, player.z - bomb.z) <= 3.4;
        bannerText = nearBomb
          ? `HOLD [B] TO DEFUSE (${bomb.fuseLeft}s)`
          : `BOMB PLANTED AT ${bomb.siteId || 'SITE'} — ${bomb.fuseLeft}s`;
        progress = bomb.progress || 0;
      } else if (bomb.state === 'idle' && player.alive && player.team === 'alpha') {
        for (const s of BOMB_SITES) {
          if (Math.hypot(player.x - s.x, player.z - s.z) <= s.radius) {
            bannerText = `HOLD [B] TO PLANT AT ${s.label}`;
            progress = bomb.progress || 0;
            break;
          }
        }
      }
      hud.updateBombHud(bannerText, progress);
    } else {
      hud.updateBombHud('', 0);
    }
  }

  netAccum += dt;
  if (matchActive && netAccum >= 0.05) {
    netAccum = 0;
    moveSeq = (moveSeq + 1) >>> 0;
    const dx = player.x - lastSentPos.x;
    const dy = player.y - lastSentPos.y;
    const dz = player.z - lastSentPos.z;
    lastSentPos = { x: player.x, y: player.y, z: player.z };
    pendingMoves.push({ seq: moveSeq, dx, dy, dz });
    if (pendingMoves.length > 40) pendingMoves.shift();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        encodeMovePacket({
          seq: moveSeq,
          x: player.x,
          y: player.y,
          z: player.z,
          yaw: player.yaw,
          pitch: player.pitch,
          crouching: player.crouching || player.prone,
          stance: player.prone ? 'prone' : player.crouching ? 'crouch' : 'stand',
          lean: +player.lean.toFixed(2),
          grounded: player.grounded,
          weapon: player.weaponId,
        })
      );
    }
  }
  pingAccum += dt;
  if (pingAccum >= 1.5) {
    pingAccum = 0;
    wsSend({ type: 'ping', t: performance.now() });
  }

  fpsFrames++;
  fpsAccum += dt;
  qualityCooldown = Math.max(0, qualityCooldown - dt);
  if (fpsAccum >= 0.7) {
    const avgFps = fpsFrames / fpsAccum;
    const samples = fpsFrames;
    lastFps = avgFps;
    fpsFrames = 0;
    fpsAccum = 0;
    if (samples >= 20 && avgFps < 480 && avgFps > displayHz) displayHz = avgFps;

    if (settings.quality === 'auto' && qualityCooldown <= 0) {
      const smoothTarget = 1000 / (1000 / displayHz + 1.5);
      if (avgFps < smoothTarget) {
        goodWindows = 0;
        if (autoLevel < 3) {
          applyAutoLevel(autoLevel + 1);
        } else if (dynScale > dynScaleMin) {
          setDynScale(Math.max(dynScaleMin, Number((dynScale - 0.08).toFixed(2))));
        }
      } else if (avgFps > displayHz * 0.98) {
        goodWindows += 1;
        if (goodWindows >= 6) {
          goodWindows = 0;
          if (autoLevel > 0) {
            applyAutoLevel(autoLevel - 1);
          } else if (dynScale < dynScaleMax) {
            setDynScale(Math.min(dynScaleMax, Number((dynScale + 0.05).toFixed(2))));
          }
        }
      } else {
        goodWindows = 0;
      }
    }
  }

  renderFrame();
});
