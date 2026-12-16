import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from '../node_modules/ws/wrapper.mjs';
import { OPERATOR_SKINS, WEAPON_CAMOS, resolveCosmetic, isCosmeticUnlocked } from '../shared/cosmetics.js';
import { setActiveMap, getGroundSupportAt } from '../shared/arena.js';
import { ProfileStore } from '../server/profiles.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PUBLIC_DIR = path.join(ROOT, 'public');

function sumBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += sumBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

console.log('=== 1. Compressed Assets & Mobile Audio Fallback Verification ===');
const audioDir = path.join(PUBLIC_DIR, 'assets', 'audio');
const oggFiles = fs.readdirSync(audioDir).filter((f) => f.endsWith('.ogg'));
assert.equal(oggFiles.length, 15, 'Expected 15 OGG audio clips');
for (const ogg of oggFiles) {
  const m4a = path.join(audioDir, ogg.replace(/\.ogg$/, '.m4a'));
  assert.ok(fs.existsSync(m4a), `Missing Safari M4A fallback for ${ogg}`);
  assert.ok(fs.statSync(m4a).size > 500, `Empty M4A fallback for ${ogg}`);
}

const weaponDir = path.join(PUBLIC_DIR, 'assets', 'models', 'weapons');
for (const wid of ['pulse', 'scar', 'smg', 'shotgun', 'lmg', 'rail', 'plasma', 'pistol']) {
  const wp = path.join(weaponDir, `${wid}.glb`);
  assert.ok(fs.existsSync(wp), `Missing weapon GLB: ${wid}.glb`);
  const buf = fs.readFileSync(wp);
  const jsonLen = buf.readUInt32LE(12);
  const glbJson = buf.subarray(20, 20 + jsonLen).toString('utf8');
  assert.ok(glbJson.includes('EXT_meshopt_compression'), `${wid}.glb must be Meshopt-compressed`);
}

const publicBytes = sumBytes(PUBLIC_DIR);
assert.ok(publicBytes < 25 * 1024 * 1024, `Public payload ${publicBytes} exceeds 25 MB LOW budget`);
console.log(`  PASS: 15 OGG+M4A pairs, 8 Meshopt weapon GLBs, public=${(publicBytes / (1024 * 1024)).toFixed(2)} MB (< 25 MB)`);

console.log('\n=== 2. Kill Cam Replay & Between-Match Map Voting ===');
const PORT = '3092';
const srv = spawn(process.execPath, ['server/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT, MAX_KILLS: '1' },
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(900);

try {
  const waitForState = (client, predicate, timeoutMs = 6000) =>
    new Promise((resolve, reject) => {
      const check = (msg) => {
        if (msg && msg.type === 'state' && predicate(msg)) {
          clearTimeout(timer);
          client.stateListeners.delete(check);
          resolve(msg);
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => {
        client.stateListeners.delete(check);
        reject(new Error('Timed out waiting for authoritative state snapshot'));
      }, timeoutMs);
      client.stateListeners.add(check);
      const current = client.getState();
      if (current) check(current);
    });

  const connectClient = (name) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
      const inbox = [];
      const stateListeners = new Set();
      let welcome = null;
      let latestState = null;
      let joined = false;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`WS join timeout for ${name}`));
        }
      }, 6000);
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        const m = JSON.parse(raw.toString());
        inbox.push(m);
        if (m.type === 'welcome' && !joined) {
          welcome = m;
          joined = true;
          ws.send(
            JSON.stringify({
              type: 'join',
              name,
              botCount: 0,
              mapId: 'compound',
              mode: 'ffa',
              roomCode: 'PUBLIC',
            })
          );
          return;
        }
        if (m.type === 'state') {
          latestState = m;
          for (const fn of [...stateListeners]) fn(m);
          if (
            !settled &&
            joined &&
            m.mode === 'ffa' &&
            m.players?.some((p) => p.id === welcome.id && p.name === name)
          ) {
            settled = true;
            clearTimeout(timer);
            resolve({ ws, inbox, welcome, stateListeners, getState: () => latestState });
          }
        }
      });
      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });

  const cA = await connectClient('VOTE_ALPHA');
  const cB = await connectClient('VOTE_BRAVO');

  // Wait for post-join state confirming both joined players before reading authoritative positions
  await Promise.all([
    waitForState(
      cA,
      (st) => st.mode === 'ffa' && st.players?.some((p) => p.id === cA.welcome.id) && st.players?.some((p) => p.id === cB.welcome.id)
    ),
    waitForState(
      cB,
      (st) => st.mode === 'ffa' && st.players?.some((p) => p.id === cA.welcome.id) && st.players?.some((p) => p.id === cB.welcome.id)
    ),
  ]);

  const getPos = (client) => {
    const st = client.getState();
    const self = st?.players?.find((p) => p.id === client.welcome.id);
    assert.ok(self, `Authoritative state must contain player ${client.welcome.id}`);
    return { x: self.x, y: self.y ?? 0.1, z: self.z };
  };

  const stepToward = async (client, start, target, steps = 24) => {
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      client.ws.send(
        JSON.stringify({
          type: 'move',
          seq: i,
          x: start.x + (target.x - start.x) * f,
          y: 0.1,
          z: start.z + (target.z - start.z) * f,
          yaw: 0,
          pitch: 0,
          crouching: false,
          grounded: true,
          weapon: 'rail',
        })
      );
      await sleep(55);
    }
  };

  await Promise.all([
    stepToward(cA, getPos(cA), { x: 0, z: -2 }),
    stepToward(cB, getPos(cB), { x: 0, z: 2 }),
  ]);

  // Wait for a fresh state snapshot after movement completes before firing
  const afterMoveT = cA.getState()?.t || 0;
  await waitForState(cA, (st) => st.t > afterMoveT);

  for (let shot = 0; shot < 4; shot++) {
    const aPos = getPos(cA);
    const bPos = getPos(cB);
    const dx = bPos.x - aPos.x;
    const dz = bPos.z - aPos.z;
    const dLen = Math.hypot(dx, dz) || 1;
    cA.ws.send(
      JSON.stringify({
        type: 'fire',
        origin: [aPos.x, aPos.y + 1.4, aPos.z],
        dir: [dx / dLen, 0, dz / dLen],
        weapon: 'rail',
        latencyMs: 20,
      })
    );
    await sleep(980);
    if (cA.inbox.some((m) => m.type === 'match_end')) break;
  }

  const killCamMsg = cB.inbox.find((m) => m.type === 'killcam');
  assert.ok(killCamMsg, 'Victim must receive killcam packet on elimination');
  assert.equal(killCamMsg.killerName, 'VOTE_ALPHA');
  assert.equal(killCamMsg.weapon, 'rail');
  assert.ok(Array.isArray(killCamMsg.trail) && killCamMsg.trail.length > 0, 'KillCam must include attacker trail frames');
  console.log(`  PASS: KillCam received (killer=${killCamMsg.killerName}, trailFrames=${killCamMsg.trail.length})`);

  const matchEndMsg = cA.inbox.find((m) => m.type === 'match_end');
  assert.ok(matchEndMsg, 'match_end must be broadcast at kill limit');
  assert.ok(Array.isArray(matchEndMsg.voteOptions) && matchEndMsg.voteOptions.length === 5, 'Expected 5 map vote options');

  cA.ws.send(JSON.stringify({ type: 'vote_map', mapId: 'district' }));
  cB.ws.send(JSON.stringify({ type: 'vote_map', mapId: 'district' }));
  await sleep(180);

  const voteUpdate = [...cA.inbox].reverse().find((m) => m.type === 'map_votes');
  assert.ok(voteUpdate, 'map_votes tally broadcast must arrive');
  assert.equal(voteUpdate.tally.district, 2, 'Expected 2 votes for district');

  cA.ws.send(JSON.stringify({ type: 'restart_match' }));
  await sleep(180);

  const resetMsg = [...cA.inbox].reverse().find((m) => m.type === 'match_reset');
  assert.ok(resetMsg, 'match_reset must be broadcast after restart');
  assert.equal(resetMsg.mapId, 'district', 'Voted winning map must activate on match reset');
  console.log(`  PASS: Between-match Map Voting switched active arena to '${resetMsg.mapId}' (votes=2)`);

  cA.ws.close();
  cB.ws.close();

  console.log('\n=== 3. Cosmetics Unlock Gating, Profile Sync & Foot/Hand IK Ground Support ===');
  assert.equal(isCosmeticUnlocked(OPERATOR_SKINS.arctic_phantom, 1), false, 'Rank 1 must not unlock LVL 8 skin');
  assert.equal(isCosmeticUnlocked(OPERATOR_SKINS.arctic_phantom, 8), true, 'Rank 8 must unlock LVL 8 skin');
  assert.equal(resolveCosmetic(OPERATOR_SKINS, 'standard', 'arctic_phantom', 1).id, 'standard');
  assert.equal(resolveCosmetic(WEAPON_CAMOS, 'matte_black', 'carbon_gold', 7).id, 'carbon_gold');
  const pStore = new ProfileStore();
  const cTag = `COS_${Date.now().toString().slice(-5)}`;
  pStore.loginOrCreate(cTag);
  const savedCos = pStore.setCosmetics(cTag, { skinId: 'urban_slate', camoId: 'woodland_tac' });
  assert.equal(savedCos.skinId, 'urban_slate');
  assert.equal(savedCos.camoId, 'woodland_tac');
  setActiveMap('district');
  const flatSup = getGroundSupportAt(0, 0, 0, 0);
  assert.equal(flatSup.slopePitch, 0, 'Flat ground should have zero slopePitch');
  const stairSup = getGroundSupportAt(-11.6, 1.33, -7.85, 0);
  assert.ok(Math.abs(stairSup.slopePitch) > 0.01 || stairSup.hipDrop <= 0, 'Stair support must return valid IK metrics');
  setActiveMap('compound');
  console.log(`  PASS: Cosmetics unlock/persistence & Foot IK ground support verified (stairSlope=${stairSup.slopePitch.toFixed(3)} rad)`);

  console.log('\nALL V2 ASSET & FEATURE CHECKS PASSED!');
} finally {
  srv.kill();
}
