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

console.log('=== 1. Interrupted Reload, Weapon Switch & Airborne Blending ===');
{
  const vm = createViewmodelAnimController();
  const s0 = vm.update(0.016, { isReloading: true, grounded: true, moveSpeed: 0 });
  assert.equal(s0.state, VM_ANIM_STATES.RELOAD, 'Reload should activate');

  let snap = s0;
  for (let i = 0; i < 12; i++) {
    snap = vm.update(0.016, { isReloading: true, grounded: true, moveSpeed: 0 });
  }
  assert.strictEqual(snap, s0, 'Snapshot must reuse single object (zero per-frame allocation)');
  const reloadBlendBefore = snap.reloadBlend;
  assert.ok(reloadBlendBefore > 0.7, `Expected reloadBlend > 0.7, got ${reloadBlendBefore}`);

  vm.triggerSwitch(0.28);
  const afterSwitch = vm.update(0.016, { isReloading: false, grounded: true, moveSpeed: 0 });
  assert.equal(afterSwitch.state, VM_ANIM_STATES.SWITCH, 'SWITCH must take priority over RELOAD');
  assert.equal(afterSwitch.interruptedReload, true, 'Interrupted reload flag must be set');
  assert.ok(afterSwitch.reloadBlend > 0.4 && afterSwitch.reloadBlend < reloadBlendBefore, 'Interrupted reload must damp smoothly rather than snapping to 0');

  for (let i = 0; i < 40; i++) {
    vm.update(0.016, { isReloading: false, grounded: true, moveSpeed: 0 });
  }
  const settled = vm.getSnapshot();
  assert.equal(settled.state, VM_ANIM_STATES.IDLE, 'Should settle to IDLE');
  assert.equal(settled.reloadBlend, 0, 'reloadBlend should reach 0 cleanly');
  assert.equal(settled.interruptedReload, false, 'interruptedReload should clear after blend settles');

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

console.log('\n=== 2. Third-Person State Priority & Interruption ===');
{
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.RELOAD, CHAR_ANIM_STATES.JUMP), true);
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.RUN, CHAR_ANIM_STATES.DEATH), true);
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.DEATH, CHAR_ANIM_STATES.RUN), false, 'DEATH must not be interrupted by locomotion');
  assert.equal(isCharStateInterruptible(CHAR_ANIM_STATES.DEATH, CHAR_ANIM_STATES.IDLE), true, 'Respawn transitions DEATH -> IDLE');
  console.log('  PASS: 3P state priority and death-lock interruption rules verified');
}

console.log('\n=== 3. First-Person Arms, Weapon Weight & Operator IFF Structural Checks ===');
{
  const vmSrc = fs.readFileSync(path.join(REPO, 'public/js/viewmodel.js'), 'utf8');
  assert.ok(vmSrc.includes('equipDuration: 0.2,'), 'Pistol should have fast equipDuration');
  assert.ok(vmSrc.includes('equipDuration: 0.36,'), 'Heavy LMG/Rail should have heavier equipDuration');
  assert.ok(vmSrc.includes('addSleeveDetails('), 'First-person sleeves must include layered cuff/velcro/forearm detail');
  assert.ok(vmSrc.includes('sleeveTrimMat.dispose();'), 'New sleeveTrimMat must be disposed in viewmodel.dispose()');
  assert.ok(vmSrc.includes('Math.sin(bobPhase * 2)'), 'Figure-8 bob should be active');

  const arenaSrc = fs.readFileSync(path.join(REPO, 'public/js/arena-view.js'), 'utf8');
  assert.ok(arenaSrc.includes('const SHARED_IFF_MATS = Object.freeze'), 'Shared IFF team materials must exist');
  assert.ok(arenaSrc.includes('setTeamRelation(relation = \'neutral\')'), 'Avatar must expose setTeamRelation()');
  assert.ok(arenaSrc.includes('const pauldron = new THREE.Mesh'), 'Operator tactical shoulder pauldrons must exist');
  assert.ok(arenaSrc.includes('const headStrobe = new THREE.Mesh'), 'Operator helmet IFF strobe must exist');

  const mainSrc = fs.readFileSync(path.join(REPO, 'public/js/main.js'), 'utf8');
  assert.ok(mainSrc.includes('entry.avatar.setTeamRelation?.(relation)'), 'Remote avatars must receive team relation updates');

  const pipeSrc = fs.readFileSync(path.join(REPO, 'public/js/asset-pipeline.js'), 'utf8');
  assert.ok(!/preloadSoldierTemplates[\s\S]{0,120}ultra_low/.test(pipeSrc), 'Human soldier GLBs must preload on all quality tiers');
  assert.ok(!/getCachedSoldierGltf[\s\S]{0,120}ultra_low/.test(pipeSrc), 'Human soldier GLBs must be used on all quality tiers');
  assert.ok(!/loadSoldierGltf[\s\S]{0,120}ultra_low/.test(pipeSrc), 'Human soldier GLBs must load on all quality tiers');
  assert.ok(!arenaSrc.includes('makeUltraLowAvatar'), 'Box-bot makeUltraLowAvatar builder must be removed');
  assert.ok(!arenaSrc.includes('ULTRA_AVATAR_GEOMS'), 'Box-bot ULTRA_AVATAR_GEOMS must be removed');
  assert.ok(pipeSrc.includes('if (o.isSkinnedMesh) o.frustumCulled = false;'), 'SkinnedMesh frustumCulled must be disabled to prevent invisible soldier bodies');
  assert.ok(pipeSrc.includes('function retargetFallbackClipsForParent('), 'Fallback locomotion clips must retarget Hips parent orientation for female soldier GLB');
  assert.ok(arenaSrc.includes('const showHudTag = Boolean(alive) && camDist < 68;'), 'Dead soldier nameplates and HP bars must be hidden');
  assert.ok(arenaSrc.includes('activeRig.setHeldWeapon?.(weaponId);'), 'Async-upgraded rigged soldiers must sync held weapon');
  assert.ok(arenaSrc.includes('const rigBaseY = rigged.root.position.y;'), 'Cached rigged soldiers must preserve normalized ground baseY');
  assert.ok((arenaSrc.match(/triggerHitReaction\(intensity = 0\.7\)/g) || []).length >= 2, 'Both cached and async avatar paths must implement triggerHitReaction');
  assert.ok(arenaSrc.includes("const label = isAlly ? `[ALLY] ${name}` : name;"), 'Ally nameplates must be clearly labeled [ALLY]');
  assert.ok(arenaSrc.includes('nameplate.userData?.setRelation?.(relation);'), 'setTeamRelation must recolor nameplate sprite for ally vs enemy');

  const hudSrc = fs.readFileSync(path.join(REPO, 'public/js/hud.js'), 'utf8');
  assert.ok(hudSrc.includes('setOperator(char, callsign = \'\')'), 'hud.setOperator must accept and display player callsign');
  assert.ok(mainSrc.includes('hud.setOperator(getCharacter(player.characterId), player.name);'), 'main.js must pass player.name to hud.setOperator on match start');
  console.log('  PASS: 1P weapon weight/arms disposal, 3P operator IFF, callsign HUD, and all-tier human soldier guards verified');
}

console.log('\nALL PHASE 10.2 OPERATOR VISUALS & FIRST-PERSON ANIMATION CHECKS PASSED!');
