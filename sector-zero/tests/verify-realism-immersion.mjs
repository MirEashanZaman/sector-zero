import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAR_ANIM_STATES,
  resolveCharacterAnimState,
  createCharacterAnimController,
} from '../public/js/animation-controller.js';

const REPO = path.resolve(import.meta.dirname, '..');

console.log('=== 1. Character Motion Hysteresis, Landing Compression, Turn Lean, Hit Flinch & Idle Breathing ===');
{
  assert.equal(
    resolveCharacterAnimState({ speed: 4.3, hasWalkClip: true, currentState: CHAR_ANIM_STATES.RUN }),
    CHAR_ANIM_STATES.RUN,
    'Run state must hold above 4.05 m/s exit threshold to prevent Run/Walk jitter'
  );
  assert.equal(
    resolveCharacterAnimState({ speed: 4.3, hasWalkClip: true, currentState: CHAR_ANIM_STATES.WALK }),
    CHAR_ANIM_STATES.WALK,
    'Walk state must stay Walk below 4.6 m/s enter threshold'
  );
  assert.equal(
    resolveCharacterAnimState({ speed: 0.65, hasWalkClip: true, currentState: CHAR_ANIM_STATES.WALK }),
    CHAR_ANIM_STATES.WALK,
    'Walk state must hold above 0.55 m/s exit threshold'
  );
  assert.equal(
    resolveCharacterAnimState({ speed: 0.4, hasWalkClip: true, currentState: CHAR_ANIM_STATES.WALK }),
    CHAR_ANIM_STATES.IDLE,
    'Walk must return to Idle below 0.55 m/s'
  );

  const makeMockAction = (name) => ({
    name,
    timeScale: 1,
    reset() { return this; },
    play() { return this; },
    stop() { return this; },
    crossFadeTo() { return this; },
    setEffectiveWeight() { return this; },
    isRunning() { return true; },
  });
  const actions = {
    Idle: makeMockAction('Idle'),
    Walk: makeMockAction('Walk'),
    Run: makeMockAction('Run'),
    Jump: makeMockAction('Jump'),
    Death: makeMockAction('Death'),
  };
  const ctrl = createCharacterAnimController({ actions });

  ctrl.update(0.05, { speed: 0, grounded: true, alive: true });
  const mIdle = ctrl.getMotionSnapshot();
  assert.ok(Math.abs(mIdle.idleBreath) > 0.01, 'Idle breathing oscillation must advance while stationary');

  ctrl.update(0.05, { speed: 6.5, grounded: false, alive: true, turnRate: 3.5 });
  assert.equal(ctrl.getState(), CHAR_ANIM_STATES.JUMP);
  assert.ok(ctrl.getMotionSnapshot().turnLean > 0.05, 'Turn lean must respond smoothly to turnRate');

  ctrl.update(0.016, { speed: 6.5, grounded: true, alive: true, turnRate: 0 });
  const landPeak = ctrl.getMotionSnapshot().landingImpulse;
  assert.ok(landPeak > 0.5, `Airborne->grounded must trigger landing compression impulse (got ${landPeak})`);
  for (let i = 0; i < 20; i++) ctrl.update(0.03, { speed: 6.5, grounded: true, alive: true });
  assert.ok(ctrl.getMotionSnapshot().landingImpulse < 0.05, 'Landing compression must decay smoothly');

  assert.equal(ctrl.triggerHitReaction(0.8), true);
  ctrl.update(0.016, { speed: 2.0, grounded: true, alive: true });
  assert.ok(ctrl.getMotionSnapshot().hitFlinch > 0.4, 'Hit reaction must produce flinch impulse');

  ctrl.update(0.016, { speed: 0, grounded: true, alive: false });
  assert.equal(ctrl.getState(), CHAR_ANIM_STATES.DEATH);
  assert.equal(ctrl.getMotionSnapshot().hitFlinch, 0, 'Death must clear flinch impulse');
  assert.equal(ctrl.triggerHitReaction(0.8), false, 'Dead characters must ignore hit reactions');
  ctrl.dispose();
  console.log('  PASS: Hysteresis, smoothed transitions, landing impulse, turn lean, hit flinch, and idle breathing verified');
}

console.log('\n=== 2. Audio Realism: Map Ambience, 5-Surface Remote Footsteps, Spatial Landing & Voice Cap ===');
{
  const audioJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'audio.js'), 'utf8');
  assert.ok(audioJs.includes('MAP_AMBIENCE_PROFILES'), 'audio.js must define MAP_AMBIENCE_PROFILES');
  for (const mapId of ['compound', 'district', 'outpost', 'aiub', 'killhouse']) {
    assert.ok(audioJs.includes(`${mapId}:`), `MAP_AMBIENCE_PROFILES must include ${mapId}`);
  }
  assert.ok(audioJs.includes('setMapAmbience('), 'SoundEngine must expose setMapAmbience()');
  assert.ok(audioJs.includes('_canAllocateVoice('), 'SoundEngine must enforce active voice cap');
  assert.ok(audioJs.includes('_stepParity'), 'Footsteps must alternate left/right parity');
  assert.ok(audioJs.includes('droppedVoices:'), 'getAudioTelemetry must report droppedVoices');

  const { sound } = await import('../public/js/audio.js');
  const setTargets = [];
  const sampleCalls = [];
  const fakeGain = () => ({
    gain: {
      value: 1,
      setTargetAtTime(v) { setTargets.push(v); },
      setValueAtTime() {},
      exponentialRampToValueAtTime() {},
    },
    connect() {},
  });
  const fakeFilter = () => ({
    type: 'lowpass',
    frequency: {
      value: 200,
      setTargetAtTime(v) { setTargets.push(v); },
      setValueAtTime() {},
      exponentialRampToValueAtTime() {},
    },
    Q: { value: 1 },
    connect() {},
  });
  sound.ctx = {
    state: 'running',
    currentTime: 1.0,
    sampleRate: 44100,
    createGain: fakeGain,
    createBiquadFilter: fakeFilter,
    createOscillator: () => ({
      type: 'sine',
      frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
      start() {},
      stop() {},
    }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({ buffer: null, playbackRate: { value: 1 }, loop: false, connect() {}, start() {}, stop() {} }),
  };
  sound.sfxBus = fakeGain();
  sound.ambienceBus = fakeGain();
  sound._ambienceFilter = fakeFilter();
  sound._ambienceGain = fakeGain();
  sound.muted = false;
  sound._createTargetBus = () => sound.sfxBus;
  sound._playSampleBuffer = (key, _dest, gainVal, pitch) => {
    sampleCalls.push({ key, gainVal, pitch });
    return true;
  };
  for (const s of ['concrete', 'metal', 'dirt', 'grass', 'wood']) {
    sound.sampleBuffers.set(`footstep_${s}`, {});
  }

  for (const mapId of ['compound', 'district', 'outpost', 'aiub', 'killhouse']) {
    sound.setMapAmbience(mapId);
    assert.equal(sound.getAudioTelemetry().mapAmbienceId, mapId);
  }
  assert.ok(setTargets.length >= 10, 'Map ambience transitions must smoothly ramp filter & gain');

  sound._throttleAt.clear();
  sound.playRemoteFootstep('wood', [4, 0, 4], false, false);
  sound._throttleAt.clear();
  sound.playRemoteFootstep('grass', [4, 0, 4], false, true);
  assert.equal(sampleCalls.length, 2, 'Remote footsteps must use preloaded surface samples');
  assert.equal(sampleCalls[0].key, 'footstep_wood');
  assert.equal(sampleCalls[1].key, 'footstep_grass');
  assert.ok(sampleCalls[1].gainVal < sampleCalls[0].gainVal, 'Crouching remote footsteps must be attenuated');

  sound._throttleAt.clear();
  sound.playLand(9.0, 'metal', [3, 0, 3], false);
  const telBeforeCap = sound.getAudioTelemetry();
  assert.ok(telBeforeCap.activeVoices >= 1);

  sound._activeVoices = 30;
  sound._throttleAt.clear();
  const droppedBefore = sound.getAudioTelemetry().droppedVoices;
  sound.playRemoteFootstep('concrete', [5, 0, 5], false, false);
  assert.equal(sound.getAudioTelemetry().droppedVoices, droppedBefore + 1, 'Non-priority voices above cap must drop cleanly');
  sound._activeVoices = 0;
  sound.stopTransient();
  console.log('  PASS: 5-map ambience transitions, 5-surface remote samples, spatial landing, and voice cap verified');
}

console.log('\n=== 3. Client Immersion, Reduced-Motion Accessibility & Multiplayer Avatar Wiring ===');
{
  const mainJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'main.js'), 'utf8');
  const arenaJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'arena-view.js'), 'utf8');
  assert.ok(mainJs.includes('prefers-reduced-motion: reduce'), 'main.js must respect prefers-reduced-motion');
  assert.ok(mainJs.includes('sound.setMapAmbience(mapId)'), 'main.js must switch map ambience on map change');
  assert.ok(mainJs.includes('entry.avatar.triggerHitReaction'), 'main.js must trigger hit reaction on remote damage');
  assert.ok(mainJs.includes('sound.playLand(7.5, landSurf, landPos'), 'main.js must trigger spatial landing audio for remote avatars');
  assert.ok(arenaJs.includes('motion.landingImpulse'), 'arena-view.js must apply landing compression to rigged avatars');
  assert.ok(arenaJs.includes('motion.turnLean'), 'arena-view.js must apply turn banking/lead to avatars');
  assert.ok(arenaJs.includes('triggerHitReaction('), 'arena-view.js must expose triggerHitReaction() on avatars');
  console.log('  PASS: Reduced-motion accessibility, map ambience, remote landing audio, and avatar motion wiring verified');
}

console.log('\nALL PHASE 10.8 REALISM & IMMERSION CHECKS PASSED.');
