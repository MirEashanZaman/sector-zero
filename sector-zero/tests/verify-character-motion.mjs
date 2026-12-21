import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { loadOptionalFpArmsGltf } from '../public/js/asset-pipeline.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('=== 1. Optional fp_arms.glb Loader Graceful Fallback ===');
{
  // In Node without fetch/HTTP server or without fp_arms.glb on disk, must return null cleanly without throwing
  const fpArms = await loadOptionalFpArmsGltf();
  assert.equal(fpArms, null, 'loadOptionalFpArmsGltf() must return null gracefully when fp_arms.glb is absent');
  console.log('  PASS: loadOptionalFpArmsGltf() exported and returns null gracefully when asset is absent');
}

console.log('\n=== 2. Third-Person Weapon-Hand Sync & Combat Pose Architecture ===');
{
  const avSrc = readSrc('public/js/arena-view.js');
  assert.ok(avSrc.includes('rigged.setHeldWeapon = (weaponId = \'pulse\') =>'), 'arena-view.js must expose rigged.setHeldWeapon');
  assert.ok(avSrc.includes('rigged.setHeldWeapon?.(weaponId);'), 'updateAnimation must sync visible 3P held weapon');
  assert.ok(avSrc.includes('reloadPoseBlend'), 'arena-view.js must smoothly blend 3P reload upper-body pose');
  assert.ok(avSrc.includes('adsPoseBlend'), 'arena-view.js must smoothly blend 3P ADS upper-body pose');
  assert.ok(avSrc.includes('drum.visible = isPlasma;'), '3P weapon switcher must support rotary drum for plasma launcher');
  assert.ok(avSrc.includes('scope.visible = isRail || isLmg;'), '3P weapon switcher must support scope for rail/lmg');

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('entry.reloading = Boolean(p.reloading);'), 'main.js must sync remote player reloading flag from server');
  assert.ok(mainSrc.includes('reloading: Boolean(entry.reloading),'), 'main.js must pass remote reloading state to avatar updateAnimation');
  assert.ok(mainSrc.includes('isAds: player.isAds,'), 'main.js must pass local ADS state to 3P selfAvatar');
  console.log('  PASS: 3P 8-weapon silhouette switcher, reload/ADS upper-body poses, and client sync verified');
}

console.log('\n=== 3. Live Multiplayer Server Reload State Synchronization ===');
{
  const PORT = 3234;
  const server = spawn(process.execPath, ['server/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  let wsA = null;
  let wsB = null;
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) { up = true; break; } } catch {}
      await sleep(150);
    }
    assert.ok(up, 'Server failed to start');

    const connectClient = (name) => new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
      const states = [];
      let myId = null;
      ws.on('message', (raw) => {
        if (Buffer.isBuffer(raw) && raw[0] !== 0x7b) return; // skip binary frames
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'welcome') {
          myId = msg.id;
          ws.send(JSON.stringify({
            type: 'join',
            name,
            roomCode: 'P94SYNC',
            mapId: 'compound',
            mode: 'tdm',
            characterId: 'vanguard',
            botCount: 0,
          }));
          resolve({ ws, getId: () => myId, states });
        } else if (msg.type === 'state') {
          states.push(msg);
        }
      });
      ws.on('error', reject);
    });

    const a = await connectClient('SYNC_A');
    const b = await connectClient('SYNC_B');
    wsA = a.ws;
    wsB = b.ws;

    // Wait for both players to appear in state snapshot
    await sleep(450);
    const beforeSnap = b.states[b.states.length - 1];
    assert.ok(beforeSnap, 'Client B must receive state snapshots');
    const aBefore = beforeSnap.players.find((p) => p.id === a.getId());
    assert.ok(aBefore, 'Client B must see Client A in snapshot');
    assert.equal(aBefore.reloading, false, 'Client A should not be reloading initially');

    // Client A fires one shot then triggers reload
    wsA.send(JSON.stringify({ type: 'shoot', weapon: 'pulse', yaw: 0, pitch: 0 }));
    await sleep(80);
    wsA.send(JSON.stringify({ type: 'reload', weapon: 'pulse' }));
    await sleep(300);

    const sawReloadTrue = b.states.some((st) => {
      const pa = st.players.find((p) => p.id === a.getId());
      return pa && pa.reloading === true;
    });
    assert.equal(sawReloadTrue, true, 'Client B must observe Client A reloading === true in authoritative state broadcast');
    console.log('  PASS: Live multiplayer server broadcasts authoritative reloading state across clients');
  } finally {
    try { wsA?.close(); } catch {}
    try { wsB?.close(); } catch {}
    try { server.kill(); } catch {}
  }
}

console.log('\nALL CHARACTER MOTION & MULTIPLAYER ANIMATION SYNC CHECKS PASSED!');
