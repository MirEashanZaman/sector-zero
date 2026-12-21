import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { ArenaVFX } from '../public/js/game-feel.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Minimal canvas mock for ArenaVFX CanvasTexture creation in Node
globalThis.document = globalThis.document || {
  createElement() {
    return {
      width: 64,
      height: 64,
      getContext() {
        return {
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
          strokeText() {},
          fillText() {},
          clearRect() {},
        };
      },
    };
  },
};

console.log('=== 1. Audio Voice Limiting, Spatial Impacts, Death/Respawn & Cleanup ===');
{
  const audioSrc = readSrc('public/js/audio.js');
  assert.ok(audioSrc.includes('_canPlay(key, minGapMs = 40)'), 'audio.js must provide voice anti-overlap throttling');
  assert.ok(audioSrc.includes('getAudioTelemetry()'), 'audio.js must expose getAudioTelemetry()');
  assert.ok(audioSrc.includes('stopTransient()'), 'audio.js must expose stopTransient() for map switch/lobby cleanup');
  assert.ok(audioSrc.includes('playLand(impactSpeed = 6'), 'audio.js must expose velocity-scaled playLand()');
  assert.ok(audioSrc.includes('playSurfaceImpact(surface = \'concrete\''), 'audio.js must expose spatial playSurfaceImpact()');
  assert.ok(audioSrc.includes('playDeath()'), 'audio.js must expose playDeath()');
  assert.ok(audioSrc.includes('playRespawn()'), 'audio.js must expose playRespawn()');
  console.log('  PASS: Audio voice throttling, telemetry, cleanup, and combat cues verified');
}

console.log('\n=== 2. Pooled VFX Weapon Identity, Particle Telemetry & Complete Cleanup ===');
{
  const scene = new THREE.Scene();
  const vfx = new ArenaVFX(scene);

  vfx.spawnSurfaceImpact([0, 1, 0], [0, 1, 0], 'concrete', false, 'rail');
  vfx.spawnSurfaceImpact([1, 1, 0], [0, 1, 0], 'metal', false, 'plasma');
  vfx.spawnDamageNumber([0, 2, 0], 45, true);
  vfx.spawnTracer([0, 1, 0], [0, 1, -10], 0xffe0ad, true);

  const beforeStats = vfx.getParticleStats();
  assert.ok(beforeStats.activeParticles > 0, 'Active particle count must be positive after spawning combat VFX');
  assert.equal(beforeStats.damageNumbers, 1, 'Damage number sprite should be tracked');

  vfx.clearTransient();
  const afterClear = vfx.getParticleStats();
  assert.equal(afterClear.activeParticles, 0, 'clearTransient() must clear all transient particles, decals, smoke, and damage numbers');
  assert.equal(afterClear.damageNumbers, 0, 'clearTransient() must dispose and clear damage numbers');

  vfx.dispose();
  console.log('  PASS: Weapon-identity impacts, particle telemetry, clearTransient(), and dispose() verified');
}

console.log('\n=== 3. HUD Change-Guarded Reload, Critical Health & Main Combat Integration ===');
{
  const hudSrc = readSrc('public/js/hud.js');
  assert.ok(hudSrc.includes("this.el.hpBar.classList.toggle('critical'"), 'hud.js must toggle critical health class');
  assert.ok(hudSrc.includes('if (isActive !== this._last.reloadActive)'), 'hud.js setReload must change-guard visibility writes');
  assert.ok(hudSrc.includes('if (isActive && pct !== this._last.reloadPct)'), 'hud.js setReload must change-guard progress width writes');
  assert.ok(hudSrc.includes('this._lastHitFlashAt'), 'hud.js flashHitmarker must throttle duplicate non-kill hit flashes');

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('sound.stopTransient?.();'), 'main.js must stop transient audio on map switch and lobby return');
  assert.ok(mainSrc.includes('sound.playLand('), 'main.js must trigger playLand() on grounded impact');
  assert.ok(mainSrc.includes('sound.playRespawn();'), 'main.js must trigger playRespawn() on respawn');
  assert.ok(mainSrc.includes('sound.playSurfaceImpact('), 'main.js must trigger spatial surface impact audio');
  assert.ok(mainSrc.includes('activeAudioVoices: audioTelemetry.activeVoices'), 'main.js __szQuality must expose activeAudioVoices');
  assert.ok(mainSrc.includes('activeParticles: particleStats.activeParticles'), 'main.js __szQuality must expose activeParticles');
  console.log('  PASS: HUD change guards, duplicate-event throttle, combat hooks, and telemetry verified');
}

console.log('\nALL COMBAT AUDIO, VFX & HUD POLISH CHECKS PASSED!');
