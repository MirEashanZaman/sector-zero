import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAR_ANIM_STATES,
  VM_ANIM_STATES,
  isCharStateInterruptible,
  createViewmodelAnimController,
} from '../public/js/animation-controller.js';

const REPO = path.resolve(import.meta.dirname, '..');

// 1. Interrupted Reload & Weapon Switch Blending + Zero-Allocation Snapshot
console.log('=== 1. Interrupted Reload, Weapon Switch & Airborne Blending ===');
{
  const vm = createViewmodelAnimController();
  const s0 = vm.update(0.016, { isReloading: true, grounded: true, moveSpeed: 0 });
  assert.equal(s0.state, VM_ANIM_STATES.RELOAD, 'Reload should activate');
  // Advance reload so reloadBlend ramps up
  let snap = s0;
  for (let i = 0; i < 12; i++) {
    snap = vm.update(0.016, { isReloading: true, grounded: true, moveSpeed: 0 });
  }
  assert.strictEqual(snap, s0, 'Snapshot must reuse single object (zero per-frame allocation)');
  const reloadBlendBefore = snap.reloadBlend;
  assert.ok(reloadBlendBefore > 0.7, `Expected reloadBlend > 0.7, got ${reloadBlendBefore}`);

  // Interrupt reload with weapon switch
  vm.triggerSwitch(0.28);
  const afterSwitch = vm.update(0.016, { isReloading: false, grounded: true, moveSpeed: 0 });
  assert.equal(afterSwitch.state, VM_ANIM_STATES.SWITCH, 'SWITCH must take priority over RELOAD');
  assert.equal(afterSwitch.interruptedReload, true, 'Interrupted reload flag must be set');
  assert.ok(afterSwitch.reloadBlend > 0.4 && afterSwitch.reloadBlend < reloadBlendBefore, 'Interrupted reload must damp smoothly rather than snapping to 0');

  // Settle after switch finishes
  for (let i = 0; i < 40; i++) {
    vm.update(0.016, { isReloading: false, grounded: true, moveSpeed: 0 });
  }
  const settled = vm.getSnapshot();
  assert.equal(settled.state, VM_ANIM_STATES.IDLE, 'Should settle to IDLE');
  assert.equal(settled.reloadBlend, 0, 'reloadBlend should reach 0 cleanly');
  assert.equal(settled.interruptedReload, false, 'interruptedReload should clear after blend settles');

  // Airborne float blend
  for (let i = 0; i < 15; i++) {
    vm.update(0.016, { grounded: false, moveSpeed: 5 });
  }
  assert.ok(vm.getSnapshot().airBlend > 0.7, 'airBlend should ramp up while airborne');
  for (let i = 0; i < 25; i++) {
    vm.update(0.016, { grounded: true, moveSpeed: 0 });
  }
  assert.ok(vm.getSnapshot().airBlend < 0.1, 'airBlend should decay cleanly on landing');

  console.log('  PASS: Interrupted reload damping, SWITCH priority, airBlend, and zero-allocation snapshot verified');
}

// 2. Character State Priority & Interruption Rules
console.log('\n=== 2. Third-Person State Priority & Interruption ===');
{
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.RELOAD, CHAR_ANIM_STATES.JUMP), true);
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.RUN, CHAR_ANIM_STATES.DEATH), true);
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.DEATH, CHAR_ANIM_STATES.RUN), false, 'DEATH must not be interrupted by locomotion');
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.DEATH, CHAR_ANIM_STATES.IDLE), true, 'Respawn transitions DEATH -> IDLE');
  console.log('  PASS: 3P state priority and death-lock interruption rules verified');
}

// 3. First-Person Viewmodel & Third-Person Operator Polish Structural Checks
console.log('\n=== 3. First-Person Arms, Weapon Weight & Operator IFF Structural Checks ===');
{
  const vmSrc = fs.readFileSync(path.join(REPO, 'public/js/viewmodel.js'), 'utf8');
  assert.ok(vmSrc.includes('equipDuration: 0.2,'), 'Pistol should have fast equipDuration');
  assert.ok(vmSrc.includes('equipDuration: 0.36,'), 'Heavy LMG/Rail should have heavier equipDuration');
  assert.ok(vmSrc.includes('addSleeveDetails('), 'First-person sleeves must include layered cuff/velcro/forearm detail');
  assert.ok(vmSrc.includes('sleeveTrimMat.dispose();'), 'New sleeveTrimMat must be disposed in viewmodel.dispose()');
  assert.ok(vmSrc.includes('Figure-8 tactical walk/sprint weapon bob'), 'Figure-8 bob should be active');

  const arenaSrc = fs.readFileSync(path.join(REPO, 'public/js/arena-view.js'), 'utf8');
  assert.ok(arenaSrc.includes('const SHARED_IFF_MATS = Object.freeze'), 'Shared IFF team materials must exist');
  assert.ok(arenaSrc.includes('setTeamRelation(relation = \'neutral\')'), 'Avatar must expose setTeamRelation()');
  assert.ok(arenaSrc.includes('const pauldron = new THREE.Mesh'), 'Operator tactical shoulder pauldrons must exist');
  assert.ok(arenaSrc.includes('const headStrobe = new THREE.Mesh'), 'Operator helmet IFF strobe must exist');

  const mainSrc = fs.readFileSync(path.join(REPO, 'public/js/main.js'), 'utf8');
  assert.ok(mainSrc.includes('entry.avatar.setTeamRelation?.(relation)'), 'Remote avatars must receive team relation updates');
  console.log('  PASS: 1P weapon weight/arms disposal and 3P operator IFF/silhouette wiring verified');
}

console.log('\nALL PHASE 10.2 OPERATOR VISUALS & FIRST-PERSON ANIMATION CHECKS PASSED!');
