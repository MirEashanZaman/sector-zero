import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import {
  getArenaHalf,
  getMapData,
  raycastArena,
  resolvePlayerCollisions,
  setActiveMap,
} from '../shared/arena.js';

const PROJECT_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startServer() {
  const port = await findAvailablePort();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sz-room-state-'));
  const proc = spawn(process.execPath, ['server/server.js'], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      DATABASE_URL: '',
      MAX_KILLS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server start timeout')), 8000);
    proc.stdout.on('data', (chunk) => {
      if (String(chunk).includes('SECTOR ZERO PvP server running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code})`));
    });
  });
  return { port, proc, dataDir };
}

function connectAndJoin(port, joinPayload) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const inbox = [];
    const listeners = new Set();
    let id = null;
    let latestState = null;
    let joined = false;
    let joinConfirmed = !joinPayload.roomCode || joinPayload.roomCode === 'PUBLIC';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Join timeout for ${joinPayload.name || joinPayload.roomCode}`));
      }
    }, 6000);

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const text = raw.toString();
      if (!text.startsWith('{')) return;
      const msg = JSON.parse(text);
      inbox.push(msg);
      if (msg.type === 'welcome' && !joined) {
        id = msg.id;
        joined = true;
        ws.send(JSON.stringify({ type: 'join', ...joinPayload }));
        return;
      }
      if (joined && (msg.type === 'respawn' || msg.type === 'match_reset')) {
        joinConfirmed = true;
        return;
      }
      if (msg.type === 'state') {
        latestState = msg;
        for (const fn of [...listeners]) fn(msg);
        if (!settled && joined && joinConfirmed && msg.players?.some((p) => p.id === id)) {
          settled = true;
          clearTimeout(timer);
          resolve({
            ws,
            id,
            inbox,
            listeners,
            getState: () => latestState,
            send: (obj) => ws.send(JSON.stringify(obj)),
            close: () => ws.close(),
          });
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
}

function waitForState(client, predicate, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const check = (msg) => {
      if (msg && msg.type === 'state' && predicate(msg)) {
        clearTimeout(timer);
        client.listeners.delete(check);
        resolve(msg);
        return true;
      }
      return false;
    };
    const timer = setTimeout(() => {
      client.listeners.delete(check);
      reject(new Error('Timed out waiting for matching state snapshot'));
    }, timeoutMs);
    client.listeners.add(check);
    const cur = client.getState();
    if (cur) check(cur);
  });
}

function getSelf(client) {
  const st = client.getState();
  const self = st?.players?.find((p) => p.id === client.id);
  assert.ok(self, `Expected player ${client.id} in authoritative state`);
  return self;
}

async function walkTo(client, targetX, targetZ, steps = 20, weapon = 'rail') {
  const start = getSelf(client);
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    client.send({
      type: 'move',
      seq: i,
      x: start.x + (targetX - start.x) * f,
      y: 0.1,
      z: start.z + (targetZ - start.z) * f,
      yaw: 0,
      pitch: 0,
      crouching: false,
      grounded: true,
      weapon,
    });
    await sleep(45);
  }
  const tAfter = client.getState()?.t || 0;
  await waitForState(client, (st) => st.t > tAfter);
}

const { port, proc, dataDir } = await startServer();
const openClients = [];
const track = (c) => {
  openClients.push(c);
  return c;
};

try {
  // T1: PUBLIC vs Private-Room Independence
  console.log('=== T1: PUBLIC vs Private-Room Independence ===');
  const pubA = track(await connectAndJoin(port, { roomCode: 'PUBLIC', mapId: 'compound', mode: 'tdm', botCount: 0 }));
  const priv1A = track(await connectAndJoin(port, { roomCode: 'PRIV1', mapId: 'district', mode: 'ffa', botCount: 0 }));

  const pubSt1 = await waitForState(pubA, (st) => st.mapId === 'compound' && st.mode === 'tdm');
  const priv1St1 = await waitForState(priv1A, (st) => st.mapId === 'district' && st.mode === 'ffa');
  assert.equal(pubSt1.mapId, 'compound');
  assert.equal(pubSt1.mode, 'tdm');
  assert.equal(priv1St1.mapId, 'district');
  assert.equal(priv1St1.mode, 'ffa');
  console.log('  PASS: PUBLIC (compound/tdm) and PRIV1 (district/ffa) run independently');

  // T2: Two Concurrent Private Rooms
  console.log('=== T2: Two Concurrent Private Rooms ===');
  const priv2A = track(await connectAndJoin(port, { roomCode: 'PRIV2', mapId: 'outpost', mode: 'domination', botCount: 0 }));
  const priv2St = await waitForState(priv2A, (st) => st.mapId === 'outpost' && st.mode === 'domination');
  assert.equal(priv2St.mapId, 'outpost');
  assert.equal(priv2St.mode, 'domination');

  const pubResetBefore = pubA.inbox.filter((m) => m.type === 'match_reset').length;
  const priv2ResetBefore = priv2A.inbox.filter((m) => m.type === 'match_reset').length;
  priv1A.send({ type: 'restart_match' });
  await sleep(250);
  assert.ok(priv1A.inbox.some((m) => m.type === 'match_reset'), 'PRIV1 must receive match_reset');
  assert.equal(pubA.inbox.filter((m) => m.type === 'match_reset').length, pubResetBefore, 'PUBLIC must not be reset by PRIV1');
  assert.equal(priv2A.inbox.filter((m) => m.type === 'match_reset').length, priv2ResetBefore, 'PRIV2 must not be reset by PRIV1');
  assert.equal(priv2A.getState().mapId, 'outpost');
  assert.equal(priv2A.getState().mode, 'domination');
  console.log('  PASS: PRIV1 restart did not affect PUBLIC or PRIV2');

  // T3: Independent Map Voting & Reset
  console.log('=== T3: Independent Map Voting & Reset ===');
  const priv1B = track(await connectAndJoin(port, { roomCode: 'PRIV1', mapId: 'compound', mode: 'tdm', botCount: 0 }));
  // Verify PRIV1 stayed on district/ffa when priv1B joined!
  assert.equal(priv1A.getState().mapId, 'district');
  assert.equal(priv1A.getState().mode, 'ffa');
  assert.equal(priv1B.getState().mapId, 'district');
  assert.equal(priv1B.getState().mode, 'ffa');

  await Promise.all([walkTo(priv1A, 0, -2), walkTo(priv1B, 0, 2)]);
  for (let shot = 0; shot < 4; shot++) {
    const aPos = getSelf(priv1A);
    const bPos = getSelf(priv1B);
    const dx = bPos.x - aPos.x;
    const dz = bPos.z - aPos.z;
    const dLen = Math.hypot(dx, dz) || 1;
    priv1A.send({
      type: 'fire',
      origin: [aPos.x, (aPos.y ?? 0.1) + 1.4, aPos.z],
      dir: [dx / dLen, 0, dz / dLen],
      weapon: 'rail',
      latencyMs: 20,
    });
    await sleep(980);
    if (priv1A.inbox.some((m) => m.type === 'match_end')) break;
  }

  assert.ok(priv1A.inbox.some((m) => m.type === 'match_end'), 'PRIV1 must end at MAX_KILLS=1');
  assert.equal(pubA.inbox.some((m) => m.type === 'match_end'), false, 'PUBLIC must not receive PRIV1 match_end');
  assert.equal(priv2A.inbox.some((m) => m.type === 'match_end'), false, 'PRIV2 must not receive PRIV1 match_end');

  priv1A.send({ type: 'vote_map', mapId: 'killhouse' });
  priv1B.send({ type: 'vote_map', mapId: 'killhouse' });
  await sleep(200);
  const tallyMsg = [...priv1A.inbox].reverse().find((m) => m.type === 'map_votes');
  assert.equal(tallyMsg?.tally?.killhouse, 2, 'PRIV1 must tally 2 votes for killhouse');
  assert.equal(pubA.inbox.some((m) => m.type === 'map_votes'), false, 'PUBLIC must not receive PRIV1 map_votes');
  assert.equal(priv2A.inbox.some((m) => m.type === 'map_votes'), false, 'PRIV2 must not receive PRIV1 map_votes');

  priv1A.send({ type: 'restart_match' });
  await waitForState(priv1A, (st) => st.mapId === 'killhouse');
  assert.equal(pubA.getState().mapId, 'compound', 'PUBLIC map must remain compound');
  assert.equal(priv2A.getState().mapId, 'outpost', 'PRIV2 map must remain outpost');
  console.log('  PASS: PRIV1 voting and reset switched only PRIV1 to killhouse');

  // T4: Independent Timers & Pause Behavior
  console.log('=== T4: Independent Timers & Pause Behavior ===');
  priv1A.send({ type: 'set_paused', paused: true });
  priv1B.send({ type: 'set_paused', paused: true });
  await sleep(200);
  const tPriv1Start = priv1A.getState().timeLeft;
  const tPriv2Start = priv2A.getState().timeLeft;
  await sleep(2200);
  const tPriv1End = priv1A.getState().timeLeft;
  const tPriv2End = priv2A.getState().timeLeft;
  assert.equal(tPriv1End, tPriv1Start, `Paused PRIV1 timer must hold steady (${tPriv1Start} -> ${tPriv1End})`);
  assert.ok(tPriv2End < tPriv2Start, `Active PRIV2 timer must tick down (${tPriv2Start} -> ${tPriv2End})`);
  console.log(`  PASS: Paused PRIV1 held at ${tPriv1End}s while active PRIV2 ticked ${tPriv2Start}s -> ${tPriv2End}s`);

  // T5: Empty-Room Cleanup & Recreation
  console.log('=== T5: Empty-Room Cleanup & Recreation ===');
  priv1A.close();
  priv1B.close();
  await sleep(250);
  const pubTickBefore = pubA.getState().t;
  const priv2TickBefore = priv2A.getState().t;
  await Promise.all([
    waitForState(pubA, (st) => st.t > pubTickBefore),
    waitForState(priv2A, (st) => st.t > priv2TickBefore),
  ]);
  const priv1Reborn = track(await connectAndJoin(port, { roomCode: 'PRIV1', mapId: 'aiub', mode: 'tdm', botCount: 0 }));
  const rebornSt = await waitForState(priv1Reborn, (st) => st.mapId === 'aiub' && st.mode === 'tdm');
  assert.equal(rebornSt.mapId, 'aiub');
  assert.equal(rebornSt.mode, 'tdm');
  assert.ok(rebornSt.timeLeft >= 295, `Recreated PRIV1 should have fresh timer (got ${rebornSt.timeLeft})`);
  console.log('  PASS: Empty PRIV1 cleaned up cleanly and recreated on aiub/tdm without affecting PUBLIC or PRIV2');

  // T6: Late Join Preserves Active Room State
  console.log('=== T6: Late Join Preserves Active Room State ===');
  const priv2TimeBeforeLateJoin = priv2A.getState().timeLeft;
  assert.ok(priv2TimeBeforeLateJoin < 299, 'PRIV2 timer should already be in progress');
  const priv2Late = track(await connectAndJoin(port, { roomCode: 'PRIV2', mapId: 'compound', mode: 'ffa', botCount: 3 }));
  await waitForState(priv2Late, (st) => st.mapId === 'outpost' && st.mode === 'domination');
  assert.equal(priv2Late.getState().mapId, 'outpost', 'Late joiner must receive active map outpost');
  assert.equal(priv2Late.getState().mode, 'domination', 'Late joiner must receive active mode domination');
  assert.equal(priv2Late.getState().botCount, 0, 'Late joiner must not overwrite active room botCount');
  assert.ok(priv2A.getState().timeLeft <= priv2TimeBeforeLateJoin, 'Late join must not reset active room timer');
  assert.equal(priv2A.inbox.filter((m) => m.type === 'match_reset').length, priv2ResetBefore, 'Late join must not broadcast match_reset');
  console.log('  PASS: Late joiner received active PRIV2 state (outpost/domination) without resetting timer or bots');

  // T7: Concurrent Map-Specific Collision & Raycasts
  console.log('=== T7: Concurrent Map-Specific Collision & Raycasts ===');
  setActiveMap('compound');
  assert.equal(getArenaHalf('compound'), 28);
  assert.equal(getArenaHalf('outpost'), 52);
  assert.equal(getMapData('district').id, 'district');
  const colCompound = resolvePlayerCollisions(40, 0.1, 0, 0, undefined, undefined, null, 'compound');
  const colOutpost = resolvePlayerCollisions(40, 0.1, 0, 0, undefined, undefined, null, 'outpost');
  assert.ok(colCompound.x <= 27.55, `compound clamp expected <= 27.55, got ${colCompound.x}`);
  assert.ok(colOutpost.x >= 39.5, `outpost should allow x=40, got ${colOutpost.x}`);
  const rayCompoundWall = raycastArena(20, 1.5, 0, 1, 0, 0, 50, 'compound');
  const rayOutpostWall = raycastArena(20, 1.5, 0, 1, 0, 0, 50, 'outpost');
  assert.ok(rayCompoundWall && rayCompoundWall.distance < 10, 'compound east wall should be < 10m from x=20');
  assert.ok(!rayOutpostWall || rayOutpostWall.distance > 10, 'outpost east wall is much farther from x=20');

  // Live server boundary test: PUBLIC (compound, half=28) clamps x=36 while PRIV2 (outpost, half=52) allows x=36
  await Promise.all([walkTo(pubA, 36, 0, 22), walkTo(priv2A, 36, 0, 22)]);
  const pubPos = getSelf(pubA);
  const priv2Pos = getSelf(priv2A);
  assert.ok(pubPos.x <= 27.6, `Live PUBLIC (compound) must clamp x <= 27.6, got ${pubPos.x}`);
  assert.ok(priv2Pos.x >= 34.0, `Live PRIV2 (outpost) must allow x >= 34.0, got ${priv2Pos.x}`);
  console.log(`  PASS: Concurrent map bounds verified (PUBLIC compound x=${pubPos.x}, PRIV2 outpost x=${priv2Pos.x})`);

  // T8: Cross-Room Projectile, Grenade & Smoke Isolation
  console.log('=== T8: Cross-Room Projectile, Grenade & Smoke Isolation ===');
  const isoA = track(await connectAndJoin(port, { roomCode: 'ISOA', mapId: 'compound', mode: 'ffa', botCount: 0 }));
  const isoB = track(await connectAndJoin(port, { roomCode: 'ISOB', mapId: 'compound', mode: 'ffa', botCount: 0 }));
  await Promise.all([walkTo(isoA, 0, 0, 18, 'plasma'), walkTo(isoB, 0, 0, 18, 'plasma')]);

  const isoBInitialHp = getSelf(isoB).hp;
  const isoBInitialShield = getSelf(isoB).shield;
  const isoBInboxStart = isoB.inbox.length;

  // Fire plasma projectile, throw frag grenade, throw smoke grenade, and throw flash in ISOA at (0, 1.4, 0)
  isoA.send({ type: 'fire', origin: [0, 1.4, 0], dir: [0, -1, 0], weapon: 'plasma', latencyMs: 10 });
  isoA.send({ type: 'throw_grenade', kind: 'frag', origin: [0, 1.4, 0], dir: [0, -1, 0], cookedSec: 1.8 });
  await sleep(450);
  isoA.send({ type: 'throw_grenade', kind: 'smoke', origin: [0, 1.4, 0], dir: [0, -1, 0], cookedSec: 1.0 });
  await sleep(450);
  isoA.send({ type: 'throw_grenade', kind: 'flash', origin: [0, 1.4, 0], dir: [0, -1, 0], cookedSec: 1.0 });
  await sleep(1600);

  const isoBNewMsgs = isoB.inbox.slice(isoBInboxStart);
  const leakedEvents = isoBNewMsgs.filter((m) =>
    ['fx_shot', 'fx_explosion', 'explosion', 'smoke_deploy', 'flash_burst', 'flashed'].includes(m.type)
  );
  const leakedStateEntities = isoBNewMsgs.filter(
    (m) => m.type === 'state' && ((m.projectiles && m.projectiles.length > 0) || (m.grenades && m.grenades.length > 0))
  );
  assert.equal(leakedEvents.length, 0, `ISOB must receive 0 cross-room combat/grenade events, got ${JSON.stringify(leakedEvents)}`);
  assert.equal(leakedStateEntities.length, 0, 'ISOB state must never expose ISOA projectiles or grenades');
  assert.equal(getSelf(isoB).hp, isoBInitialHp, 'ISOB player must take 0 cross-room HP damage');
  assert.equal(getSelf(isoB).shield, isoBInitialShield, 'ISOB player must take 0 cross-room shield damage');
  console.log('  PASS: Zero cross-room projectile, grenade, flash, or smoke leakage between ISOA and ISOB');

  console.log('\nALL PER-ROOM MATCH STATE ISOLATION CHECKS (T1-T8) PASSED!');
} finally {
  for (const c of openClients) {
    try { c.close(); } catch {}
  }
  proc.kill('SIGTERM');
  await new Promise((r) => proc.once('exit', r));
  await rm(dataDir, { recursive: true, force: true });
}
