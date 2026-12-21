import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ALL_WEAPONS = ['pulse', 'scar', 'smg', 'shotgun', 'lmg', 'rail', 'plasma', 'pistol'];

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

console.log('=== 1. Per-Weapon 1P View Profiles & Plasma Grip Correction ===');
{
  const vmSrc = readSrc('public/js/viewmodel.js');
  assert.ok(vmSrc.includes('export const WEAPON_VIEW_PROFILES = {'), 'viewmodel.js must export WEAPON_VIEW_PROFILES');

  const profMatch = vmSrc.match(/export const WEAPON_VIEW_PROFILES = (\{[\s\S]*?\n\});/);
  assert.ok(profMatch, 'Could not parse WEAPON_VIEW_PROFILES');
  const WEAPON_VIEW_PROFILES = new Function(`return ${profMatch[1]};`)();

  for (const w of ALL_WEAPONS) {
    const p = WEAPON_VIEW_PROFILES[w];
    assert.ok(p, `Missing WEAPON_VIEW_PROFILES entry for ${w}`);
    assert.equal(p.rightHand.pos.length, 3, `${w} rightHand.pos must be vec3`);
    assert.equal(p.rightHand.rot.length, 3, `${w} rightHand.rot must be vec3`);
    assert.equal(p.leftHand.pos.length, 3, `${w} leftHand.pos must be vec3`);
    assert.equal(p.leftHand.rot.length, 3, `${w} leftHand.rot must be vec3`);
    for (const v of [...p.rightHand.pos, ...p.rightHand.rot, ...p.leftHand.pos, ...p.leftHand.rot]) {
      assert.ok(Number.isFinite(v), `${w} hand transform must be finite`);
    }
    assert.ok(p.kick.z > 0 && p.kick.pitch > 0 && p.kick.roll > 0 && p.kick.recovery > 0, `${w} kick profile must be positive`);
    assert.ok(p.muzzle.scale > 0 && p.muzzle.light > 0 && typeof p.muzzle.color === 'number', `${w} muzzle profile must be valid`);
  }

  // Verify Plasma right-hand grip correction moved back & up onto the angled RBG-6 grip
  assert.ok(
    WEAPON_VIEW_PROFILES.plasma.rightHand.pos[2] > WEAPON_VIEW_PROFILES.pulse.rightHand.pos[2],
    'Plasma right hand Z should sit further back on angled RBG-6 grip than Pulse'
  );
  assert.ok(
    WEAPON_VIEW_PROFILES.plasma.rightHand.pos[1] > WEAPON_VIEW_PROFILES.pulse.rightHand.pos[1],
    'Plasma right hand Y should sit higher on angled RBG-6 grip than Pulse'
  );
  // Verify distinct muzzle tints (e.g. rail cyan-white vs plasma amber vs pulse)
  assert.notEqual(WEAPON_VIEW_PROFILES.rail.muzzle.color, WEAPON_VIEW_PROFILES.pulse.muzzle.color, 'Rail muzzle flash should have distinct tint');
  assert.notEqual(WEAPON_VIEW_PROFILES.plasma.muzzle.color, WEAPON_VIEW_PROFILES.pulse.muzzle.color, 'Plasma muzzle flash should have distinct tint');
  console.log('  PASS: All 8 weapon profiles, Plasma grip correction, and distinct recoil/muzzle profiles verified');
}

console.log('\n=== 2. Viewmodel Resource Ownership & Disposal ===');
{
  const vmSrc = readSrc('public/js/viewmodel.js');
  assert.ok(vmSrc.includes('const clonedGltfMaterials = new Set();'), 'viewmodel.js must track cloned GLB materials');
  assert.ok(vmSrc.includes('dispose() {'), 'viewmodel.js must expose dispose()');
  assert.ok(vmSrc.includes('if (disposed) return false;'), 'viewmodel.js dispose() must guard against double-disposal');
  assert.ok(vmSrc.includes('flashTex.dispose();'), 'viewmodel.js dispose() must dispose flashTex');
  assert.ok(!vmSrc.includes('receiverMat.dispose()'), 'Shared cached receiverMat must not be disposed by viewmodel');
  assert.ok(!vmSrc.includes('barrelMat.dispose()'), 'Shared cached barrelMat must not be disposed by viewmodel');
  console.log('  PASS: Viewmodel cloned-material tracking, idempotent dispose(), and shared PBR preservation verified');
}

console.log('\n=== 3. Weapon-Specific Reload, Switch & Dry-Fire Audio ===');
{
  const audioSrc = readSrc('public/js/audio.js');
  assert.ok(audioSrc.includes("playReload(weaponId = 'pulse')"), 'audio.js playReload must accept weaponId');
  assert.ok(audioSrc.includes("playWeaponSwitch(weaponId = 'pulse')"), 'audio.js playWeaponSwitch must accept weaponId');
  assert.ok(audioSrc.includes("playDryFire(weaponId = 'pulse')"), 'audio.js playDryFire must accept weaponId');
  for (const cat of ['shotgun', 'rail', 'plasma', 'pistol']) {
    assert.ok(audioSrc.includes(`weaponId === '${cat}'`), `audio.js must provide distinct reload signature for ${cat}`);
  }

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('sound.playReload(w.id);'), 'main.js must pass weaponId to sound.playReload');
  assert.ok(mainSrc.includes('sound.playWeaponSwitch(id);'), 'main.js must pass weaponId to sound.playWeaponSwitch');
  assert.ok(mainSrc.includes('sound.playDryFire(player.weaponId);'), 'main.js must pass weaponId to sound.playDryFire');
  console.log('  PASS: Weapon-specific reload/switch/dry-fire audio routing verified');
}

console.log('\n=== 4. On-Disk Weapon GLB Coverage & Licensing Check ===');
{
  const licDoc = readSrc('ASSETS_LICENSES.md');
  for (const w of ALL_WEAPONS) {
    const p = path.join(ROOT, 'public/assets/models/weapons', `${w}.glb`);
    assert.ok(fs.existsSync(p), `Missing weapon GLB: ${w}.glb`);
    assert.ok(fs.statSync(p).size > 50_000, `Weapon GLB unexpectedly small (placeholder?): ${w}.glb`);
    assert.ok(licDoc.includes(`public/assets/models/weapons/${w}.glb`), `ASSETS_LICENSES.md must attribute ${w}.glb`);
  }
  console.log('  PASS: All 8 bespoke weapon GLBs present (>50 KB) and attributed in ASSETS_LICENSES.md');
}

console.log('\n=== 5. Avatar & Projectile GPU Resource Ownership ===');
{
  const avSrc = readSrc('public/js/arena-view.js');
  assert.ok(avSrc.includes('function disposeAvatarOwnedResources('), 'arena-view.js must define disposeAvatarOwnedResources');
  assert.ok(avSrc.includes('if (avatarDisposed) return false;'), 'async avatar dispose() must guard against double-disposal');
  assert.ok(avSrc.includes('if (avatarDisposed || !gltf) return;'), 'async loadSoldierGltf must abort if avatar was already disposed');
  assert.ok(avSrc.includes('o.skeleton.dispose();'), 'avatar disposal must dispose SkinnedMesh boneTexture skeletons');
  assert.ok(avSrc.includes('rigged.ownedGearGroups = ownedGearGroups;'), 'attachSpecOpsGear must track owned gear groups for disposal');
  assert.ok(avSrc.includes('rigged.clonedSkinMaterials = applySkinToRiggedRoot('), 'createAvatarMesh must track cloned skin materials for disposal');
  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('selfAvatar.dispose?.();'), 'main.js rebuildSelfAvatar must dispose previous selfAvatar');
  assert.ok(mainSrc.includes('entry.avatar.dispose?.();'), 'main.js must dispose removed/replaced remote avatars');
  assert.ok(mainSrc.includes('remoteAvatars.clear();'), 'main.js returnToLobby must dispose and clear remote avatars');
  assert.ok(mainSrc.includes('SHARED_PROJ_GEOM'), 'main.js must reuse SHARED_PROJ_GEOM for projectiles');
  console.log('  PASS: Avatar skeleton/gear/skin disposal, lobby cleanup, async-load abort guard, and shared projectile geometry verified');
}

console.log('\nALL WEAPON PRESENTATION & AUDIO OVERHAUL CHECKS PASSED!');
