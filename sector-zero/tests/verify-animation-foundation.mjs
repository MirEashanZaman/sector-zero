import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAR_ANIM_STATES,
  VM_ANIM_STATES,
  createCharacterAnimController,
  createViewmodelAnimController,
  getAnimationTelemetry,
} from '../public/js/animation-controller.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeMockAction(name) {
  let running = false;
  let crossFadeCount = 0;
  let stopCount = 0;
  return {
    name,
    timeScale: 1,
    reset() { return this; },
    play() { running = true; return this; },
    stop() { running = false; stopCount += 1; return this; },
    setEffectiveWeight() { return this; },
    crossFadeTo(next) { crossFadeCount += 1; running = false; next.play(); },
    isRunning() { return running; },
    getStats: () => ({ running, crossFadeCount, stopCount }),
  };
}

function makeMockMixer() {
  let updates = 0;
  let stoppedAll = 0;
  let uncached = 0;
  return {
    update() { updates += 1; },
    stopAllAction() { stoppedAll += 1; },
    uncacheRoot() { uncached += 1; },
    getStats: () => ({ updates, stoppedAll, uncached }),
  };
}

console.log('=== 1. Third-Person Character Animation State Machine & Priority ===');
{
  const actions = {
    Idle: makeMockAction('Idle'),
    Walk: makeMockAction('Walk'),
    Run: makeMockAction('Run'),
    FireUpper: makeMockAction('FireUpper'),
  };
  const mixer = makeMockMixer();
  const root = { id: 'mock-root' };
  const ctrl = createCharacterAnimController({ actions, mixer, root });

  assert.equal(ctrl.getState(), CHAR_ANIM_STATES.IDLE);
  assert.equal(ctrl.update(0.016, { speed: 2.2 }), CHAR_ANIM_STATES.WALK);
  assert.equal(ctrl.update(0.016, { speed: 6.5 }), CHAR_ANIM_STATES.RUN);
  assert.equal(ctrl.update(0.016, { speed: 6.5, reloading: true }), CHAR_ANIM_STATES.RELOAD);
  assert.equal(ctrl.update(0.016, { speed: 2.0, crouching: true, reloading: true }), CHAR_ANIM_STATES.CROUCH);
  assert.equal(ctrl.update(0.016, { stance: 'prone', crouching: true }), CHAR_ANIM_STATES.PRONE);
  assert.equal(ctrl.update(0.016, { grounded: false, stance: 'prone' }), CHAR_ANIM_STATES.JUMP);

  assert.equal(ctrl.triggerFire(), true);
  assert.equal(ctrl.getActiveActionCount(), 2, 'Active base + running FireUpper overlay should report 2 active actions');

  // Death must override everything and stop active fire overlay
  assert.equal(ctrl.update(0.016, { alive: false, grounded: false }), CHAR_ANIM_STATES.DEATH);
  assert.equal(actions.FireUpper.getStats().stopCount, 1, 'Death must stop active upper-body fire overlay');
  assert.equal(ctrl.triggerFire(), false, 'Cannot trigger fire while dead');

  // Respawn returns cleanly to Idle
  assert.equal(ctrl.update(0.016, { alive: true, grounded: true, speed: 0 }), CHAR_ANIM_STATES.IDLE);

  const telBefore = getAnimationTelemetry();
  assert.equal(telBefore.activeMixers, 1);
  assert.equal(ctrl.dispose(), true);
  assert.equal(ctrl.dispose(), false, 'Double-dispose must be idempotent');
  assert.equal(mixer.getStats().stoppedAll, 1);
  assert.equal(mixer.getStats().uncached, 1);
  assert.equal(getAnimationTelemetry().activeMixers, 0);
  console.log('  PASS: 3P state transitions, priority/interruption, Death overlay stop, and mixer cleanup verified');
}

console.log('\n=== 2. First-Person Viewmodel Animation State Machine & Interruptions ===');
{
  const vm = createViewmodelAnimController();
  assert.equal(vm.getState(), VM_ANIM_STATES.IDLE);

  // Inspect works from IDLE, cancelled by FIRE
  assert.equal(vm.triggerInspect(1.55), true);
  assert.equal(vm.getState(), VM_ANIM_STATES.INSPECT);
  vm.triggerFire();
  assert.equal(vm.getState(), VM_ANIM_STATES.IDLE, 'Firing must cancel weapon inspect');

  // Reloading rejects inspect; weapon switch interrupts reload & inspect cleanly
  const s1 = vm.update(0.016, { isReloading: true });
  assert.equal(s1.state, VM_ANIM_STATES.RELOAD);
  assert.equal(vm.triggerInspect(1.55), false, 'Cannot inspect while reloading');

  vm.triggerSwitch(0.28);
  const s2 = vm.update(0.05, { isReloading: true });
  assert.equal(s2.state, VM_ANIM_STATES.SWITCH, 'Weapon switch must override active reload');
  assert.equal(s1, s2, 'Viewmodel snapshot object must be reused (zero per-frame allocation)');

  // After switch finishes, ADS and SPRINT resolve cleanly
  const s3 = vm.update(0.3, { isAds: true });
  assert.equal(s3.state, VM_ANIM_STATES.ADS);
  assert.equal(vm.triggerInspect(1.55), false, 'Cannot inspect while ADS');

  const s4 = vm.update(0.016, { isSprinting: true });
  assert.equal(s4.state, VM_ANIM_STATES.SPRINT);
  console.log('  PASS: 1P FSM transitions, interrupted reloads, inspect guards, and zero-allocation snapshot verified');
}

console.log('\n=== 3. Engine Integration & Lazy Weapon Mixer Verification ===');
{
  const apSrc = readSrc('public/js/asset-pipeline.js');
  assert.ok(apSrc.includes('const mixer = hasWeaponAnims ? new THREE.AnimationMixer(root) : null;'), 'Static weapon GLBs must not allocate idle AnimationMixers');

  const vmSrc = readSrc('public/js/viewmodel.js');
  assert.ok(vmSrc.includes("import { createViewmodelAnimController } from './animation-controller.js';"), 'viewmodel.js must use createViewmodelAnimController');
  assert.ok(vmSrc.includes('getAnimationState()'), 'viewmodel.js must expose getAnimationState()');
  assert.ok(vmSrc.includes('weaponMixers.clear();'), 'viewmodel.js dispose() must clean up weaponMixers');

  const avSrc = readSrc('public/js/arena-view.js');
  assert.ok(avSrc.includes("import { createCharacterAnimController } from './animation-controller.js';"), 'arena-view.js must use createCharacterAnimController');
  assert.ok(avSrc.includes('procAnimCtrl.dispose();'), 'arena-view.js must dispose temporary procedural controller when async GLTF loads');

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('activeMixers: animTelemetry.activeMixers'), 'main.js __szQuality must expose activeMixers');
  assert.ok(mainSrc.includes('activeAnimActions: animTelemetry.activeActions'), 'main.js __szQuality must expose activeAnimActions');
  console.log('  PASS: Engine integration, lazy weapon mixers, procedural controller disposal, and telemetry verified');
}

console.log('\nALL ANIMATION ARCHITECTURE FOUNDATION CHECKS PASSED!');
