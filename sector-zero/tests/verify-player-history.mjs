import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from '../node_modules/ws/wrapper.mjs';
import {
  HISTORY_CAPACITY,
  HISTORY_RETENTION_MS,
  PlayerHistoryBuffer,
  getRewoundPosition,
} from '../server/player-history.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('=== 1. Normal History Insertion & Field Preservation ===');
{
  const buf = new PlayerHistoryBuffer();
  assert.equal(buf.capacity, HISTORY_CAPACITY);
  assert.equal(buf.retentionMs, HISTORY_RETENTION_MS);
  assert.equal(buf.length, 0);
  assert.equal(buf.oldest(), null);
  assert.equal(buf.newest(), null);
  assert.equal(buf.at(0), undefined);
  assert.deepEqual(buf.getRecent(16), []);

  buf.push(1000, 1.5, 0.2, -3.5, 0.75, -0.15, false);
  buf.push(1050, 2.5, 0.4, -2.5, 1.25, 0.1, true);
  buf.push(1100, 3.5, 0.6, -1.5, 1.75, 0.25, false);

  assert.equal(buf.length, 3);
  assert.deepEqual(buf.at(0), { t: 1000, x: 1.5, y: 0.2, z: -3.5, yaw: 0.75, pitch: -0.15, crouching: false });
  assert.deepEqual(buf.at(1), { t: 1050, x: 2.5, y: 0.4, z: -2.5, yaw: 1.25, pitch: 0.1, crouching: true });
  assert.deepEqual(buf.at(2), { t: 1100, x: 3.5, y: 0.6, z: -1.5, yaw: 1.75, pitch: 0.25, crouching: false });
  assert.equal(buf.at(-1), undefined);
  assert.equal(buf.at(3), undefined);
  assert.equal(buf.oldest().t, 1000);
  assert.equal(buf.newest().t, 1100);
  console.log('  PASS: chronological insertion and all 7 sample fields preserved');
}

console.log('\n=== 2. Buffer Wraparound & Slot Reuse ===');
{
  const buf = new PlayerHistoryBuffer(4, 1200);
  const initialSlotsRef = buf._slots;
  // Push 10 samples at 50ms intervals (all within 1200ms, so capacity 4 forces wraparound 2.5x)
  for (let i = 0; i < 10; i++) {
    buf.push(1000 + i * 50, i * 10, i, -i * 5, i * 0.1, -i * 0.05, i % 2 === 1);
  }
  assert.equal(buf._slots, initialSlotsRef, 'Internal slot array must be reused without reallocation');
  assert.equal(buf.length, 4);
  assert.deepEqual(
    [0, 1, 2, 3].map((idx) => buf.at(idx).t),
    [1300, 1350, 1400, 1450],
    'Samples must remain in strict chronological order after multiple wraparounds'
  );
  assert.equal(buf.oldest().x, 60);
  assert.equal(buf.newest().x, 90);

  const recent2 = buf.getRecent(2);
  assert.equal(recent2.length, 2);
  assert.equal(recent2[0].t, 1400);
  assert.equal(recent2[1].t, 1450);

  // Default capacity (32) wraparound with getRecent(16)
  const buf32 = new PlayerHistoryBuffer();
  for (let i = 0; i < 60; i++) {
    buf32.push(2000 + i * 20, i, 0, -i, 0.5, 0.1, i % 3 === 0);
  }
  assert.equal(buf32.length, HISTORY_CAPACITY);
  const trail = buf32.getRecent(16);
  assert.equal(trail.length, 16);
  assert.equal(trail[0].x, 44);
  assert.equal(trail[15].x, 59);
  for (let i = 1; i < trail.length; i++) {
    assert.ok(trail[i].t > trail[i - 1].t, 'getRecent must be strictly chronological across wraparound');
  }
  console.log('  PASS: wraparound ordering, slot reuse, and getRecent(16) verified');
}

console.log('\n=== 3. Old Sample Expiration (1200ms Window) ===');
{
  const buf = new PlayerHistoryBuffer(32, 1200);
  // 25 samples from t=1000 to t=2200 (span = 1200ms exactly -> all 25 kept)
  for (let i = 0; i <= 24; i++) {
    buf.push(1000 + i * 50, i, 0, 0, 0, 0, false);
  }
  assert.equal(buf.length, 25);
  assert.equal(buf.oldest().t, 1000, 'Sample at exact 1200ms boundary must be retained');

  // One ms past 1200ms -> t=1000 expires
  buf.push(2201, 25, 0, 0, 0, 0, false);
  assert.equal(buf.oldest().t, 1050, 'Sample older than 1200ms must expire');
  assert.equal(buf.length, 25);

  // Large time jump expires all old samples and keeps only newest
  buf.push(10000, 99, 1, 2, 0.5, -0.2, true);
  assert.equal(buf.length, 1);
  assert.equal(buf.oldest().t, 10000);
  assert.equal(buf.newest().x, 99);

  // Clear resets count without reallocating slots
  const slotsRef = buf._slots;
  buf.clear();
  assert.equal(buf.length, 0);
  assert.equal(buf._slots, slotsRef);
  console.log('  PASS: 1200ms retention boundary, jump expiration, and clear() verified');
}

console.log('\n=== 4. Rewind Queries (Exact, Interpolated, Across Wrap, Before Oldest, After Newest) ===');
{
  const target = {
    x: 500,
    y: 5,
    z: -500,
    crouching: true,
    history: new PlayerHistoryBuffer(4, 1200),
  };

  // Empty history fallback
  assert.deepEqual(getRewoundPosition(target, 1000), { x: 500, y: 5, z: -500, crouching: true });

  // Push 6 samples into capacity-4 buffer so physical slots wrap:
  // Logical indices 0..3 correspond to physical slots [2, 3, 0, 1]
  // Physical slot 3 -> t=1150, Physical slot 0 -> t=1200 (wrap boundary!)
  target.history.push(1000, 0, 0, 0, 0, 0, false);
  target.history.push(1050, 10, 0, 0, 0, 0, false);
  target.history.push(1100, 20, 1, -20, 0.2, 0.0, false); // logical 0 (slot 2)
  target.history.push(1150, 30, 2, -30, 0.4, 0.1, false); // logical 1 (slot 3)
  target.history.push(1200, 50, 4, -50, 0.6, 0.2, true);  // logical 2 (slot 0)
  target.history.push(1250, 70, 6, -70, 0.8, 0.3, true);  // logical 3 (slot 1)

  // Query BEFORE oldest sample (t=1100)
  const beforeOldest = getRewoundPosition(target, 900);
  assert.equal(beforeOldest.x, 20);
  assert.equal(beforeOldest.y, 1);
  assert.equal(beforeOldest.z, -20);
  assert.equal(beforeOldest.crouching, false);

  // Query at EXACT oldest timestamp
  const atOldest = getRewoundPosition(target, 1100);
  assert.equal(atOldest.x, 20);

  // Query INTERPOLATING DIRECTLY ACROSS WRAP BOUNDARY (slot 3 @ 1150 -> slot 0 @ 1200)
  const acrossWrap25 = getRewoundPosition(target, 1162.5); // a = 0.25
  assert.ok(Math.abs(acrossWrap25.x - 35) < 1e-6);
  assert.ok(Math.abs(acrossWrap25.y - 2.5) < 1e-6);
  assert.ok(Math.abs(acrossWrap25.z - -35) < 1e-6);
  assert.equal(acrossWrap25.crouching, false);

  const acrossWrap75 = getRewoundPosition(target, 1187.5); // a = 0.75
  assert.ok(Math.abs(acrossWrap75.x - 45) < 1e-6);
  assert.ok(Math.abs(acrossWrap75.y - 3.5) < 1e-6);
  assert.ok(Math.abs(acrossWrap75.z - -45) < 1e-6);
  assert.equal(acrossWrap75.crouching, true);

  // Query at exact newest timestamp
  const atNewest = getRewoundPosition(target, 1250);
  assert.ok(Math.abs(atNewest.x - 70) < 1e-6);
  assert.equal(atNewest.crouching, true);

  // Query AFTER newest timestamp -> falls back to live target coordinates
  const afterNewest = getRewoundPosition(target, 1300);
  assert.deepEqual(afterNewest, { x: 500, y: 5, z: -500, crouching: true });

  // Snapshot immutability check: push overwrites slot 2 (former oldest) and must not mutate beforeOldest
  target.history.push(1300, 999, 999, 999, 0, 0, true);
  assert.equal(beforeOldest.x, 20, 'Returned beforeOldest snapshot must remain immutable after slot overwrite');
  assert.equal(beforeOldest.y, 1);
  assert.equal(beforeOldest.z, -20);
  assert.equal(beforeOldest.crouching, false);

  // Delayed ticks (irregular 350ms and 450ms gaps) & duplicate-timestamp safety
  const delayed = { x: 0, y: 0, z: 0, crouching: false, history: new PlayerHistoryBuffer(8, 1200) };
  delayed.history.push(1000, 0, 0, 0, 0, 0, false);
  delayed.history.push(1350, 35, 1, -35, 0.2, 0, false); // +350ms gap
  delayed.history.push(1350, 35, 1, -35, 0.2, 0, false); // duplicate timestamp
  delayed.history.push(1800, 80, 2, -80, 0.4, 0, true);  // +450ms gap
  assert.equal(delayed.history.length, 4);
  assert.deepEqual(
    [0, 1, 2, 3].map((idx) => delayed.history.at(idx).t),
    [1000, 1350, 1350, 1800],
    'Delayed and duplicate timestamps must preserve chronological order'
  );
  const dupQuery = getRewoundPosition(delayed, 1350);
  assert.ok(Number.isFinite(dupQuery.x) && Number.isFinite(dupQuery.y) && Number.isFinite(dupQuery.z));
  assert.ok(Math.abs(dupQuery.x - 35) < 1e-6);
  const gapQuery1 = getRewoundPosition(delayed, 1175); // midpoint of 350ms gap (1000..1350)
  assert.ok(Math.abs(gapQuery1.x - 17.5) < 1e-6);
  const gapQuery2 = getRewoundPosition(delayed, 1575); // midpoint of 450ms gap (1350..1800)
  assert.ok(Math.abs(gapQuery2.x - 57.5) < 1e-6);
  assert.ok(Math.abs(gapQuery2.y - 1.5) < 1e-6);
  assert.ok(Math.abs(gapQuery2.z - -57.5) < 1e-6);

  console.log('  PASS: rewind interpolation across wrap boundary, immutability, delayed ticks, and duplicate timestamps verified');
}

console.log('\n=== 5. Multiple Players with Independent Histories ===');
{
  const p1 = { x: 100, y: 0, z: 0, crouching: false, history: new PlayerHistoryBuffer(8, 1200) };
  const p2 = { x: -100, y: 0, z: 0, crouching: true, history: new PlayerHistoryBuffer(8, 1200) };

  for (let i = 0; i < 12; i++) {
    const t = 5000 + i * 50;
    p1.history.push(t, i * 2, 0, 1, 0.1, 0, false);
    p2.history.push(t, -i * 3, 2, -1, -0.2, 0.1, true);
  }

  const r1 = getRewoundPosition(p1, 5325); // between i=6 (5300, x=12) and i=7 (5350, x=14)
  const r2 = getRewoundPosition(p2, 5325); // between i=6 (5300, x=-18) and i=7 (5350, x=-21)
  assert.ok(Math.abs(r1.x - 13) < 1e-6 && r1.crouching === false);
  assert.ok(Math.abs(r2.x - -19.5) < 1e-6 && r2.y === 2 && r2.crouching === true);

  p1.history.clear();
  assert.equal(p1.history.length, 0);
  assert.equal(p2.history.length, 8, 'Clearing one player history must not affect another player');
  console.log('  PASS: independent per-player histories verified');
}

console.log('\n=== 6. Sustained Live Combat Lag Compensation & Wraparound ===');
const PORT = '3094';
const srv = spawn(process.execPath, ['server/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT, MAX_KILLS: '1', DATABASE_URL: '' },
  stdio: 'ignore',
});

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

  const connectClient = (weapon) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
      const inbox = [];
      const stateListeners = new Set();
      let state = null;
      let id = null;
      let spawn = null;
      let joined = false;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('WS join timeout'));
        }
      }, 6000);
      ws.on('message', (raw) => {
        if (typeof raw !== 'string' && !(raw instanceof Buffer)) return;
        const text = raw.toString();
        if (!text.startsWith('{')) return;
        const msg = JSON.parse(text);
        inbox.push(msg);
        if (msg.type === 'welcome' && !joined) {
          id = msg.id;
          spawn = msg.spawn;
          joined = true;
          ws.send(
            JSON.stringify({
              type: 'join',
              roomCode: 'PUBLIC',
              mode: 'ffa',
              mapId: 'compound',
              botCount: 0,
              characterId: 'vanguard',
            })
          );
          return;
        }
        if (msg.type === 'state') {
          state = msg;
          for (const fn of [...stateListeners]) fn(msg);
          if (!settled && joined && msg.mode === 'ffa' && msg.players?.some((p) => p.id === id)) {
            settled = true;
            clearTimeout(timer);
            resolve({ ws, id, spawn, inbox, stateListeners, getState: () => state, weapon });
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

  const shooter = await connectClient('rail');
  const victim = await connectClient('pulse');

  // Wait for a fresh post-join state snapshot confirming both clients in the same FFA room
  await Promise.all([
    waitForState(
      shooter,
      (st) => st.mode === 'ffa' && st.players?.some((p) => p.id === shooter.id) && st.players?.some((p) => p.id === victim.id)
    ),
    waitForState(
      victim,
      (st) => st.mode === 'ffa' && st.players?.some((p) => p.id === shooter.id) && st.players?.some((p) => p.id === victim.id)
    ),
  ]);

  let seqS = 1;
  let seqV = 1;
  const sendMove = (client, x, z, seq, crouching = false) => {
    client.ws.send(
      JSON.stringify({
        type: 'move',
        seq,
        x,
        y: 0.1,
        z,
        yaw: 0,
        pitch: 0,
        crouching,
        grounded: true,
        weapon: client.weapon,
      })
    );
  };

  const getPos = (client) => {
    const st = client.getState();
    const self = st?.players?.find((p) => p.id === client.id);
    assert.ok(self, `Authoritative state must contain player ${client.id}`);
    return { x: self.x, y: self.y, z: self.z };
  };

  // Run 42 ticks (~2.3s) so server's 32-slot circular buffer wraps around cleanly.
  // Steps 1..24: move into center courtyard at (0, -2) and (0, 2).
  // Steps 25..34: victim holds at (0, 2) while history continues wrapping.
  // Steps 35..42: victim strafes +X at ~6.4 m/s (~2.8m off-axis by step 42).
  const startS = getPos(shooter);
  const startV = getPos(victim);
  for (let step = 1; step <= 42; step++) {
    const f = Math.min(1, step / 24);
    sendMove(shooter, startS.x + (0 - startS.x) * f, startS.z + (-2 - startS.z) * f, seqS++);
    let vx = startV.x + (0 - startV.x) * f;
    let vz = startV.z + (2 - startV.z) * f;
    if (step >= 35) {
      vx = (step - 34) * 0.35;
      vz = 2;
    }
    sendMove(victim, vx, vz, seqV++);
    await sleep(55);
  }

  // Victim is now ~2.8m off-axis, but ~500ms ago victim was at (0, 0.1, 2).
  // Fire with latencyMs=500 directly along +Z from shooter's actual position to verify lag-compensated rewind hit.
  const sPos = getPos(shooter);
  const vPos = getPos(victim);
  const dx = 0 - sPos.x;
  const dz = 2 - sPos.z;
  const dLen = Math.hypot(dx, dz) || 1;
  shooter.ws.send(
    JSON.stringify({
      type: 'fire',
      origin: [sPos.x, sPos.y + 1.4, sPos.z],
      dir: [dx / dLen, 0, dz / dLen],
      weapon: 'rail',
      latencyMs: 500,
    })
  );
  await sleep(300);

  const hitConfirm = shooter.inbox.find((m) => m.type === 'hit_confirm');
  assert.ok(
    hitConfirm,
    `Lag-compensated shot after buffer wraparound must register hit_confirm (sPos=${JSON.stringify(sPos)}, vPos=${JSON.stringify(vPos)})`
  );
  assert.equal(hitConfirm.targetId, victim.id);
  console.log(`  PASS: lag-compensated hit registered after wraparound (damage=${hitConfirm.damage}, zone=${hitConfirm.zone})`);

  // Finish elimination to confirm killcam trail works with circular buffer
  for (let s = 0; s < 3 && !victim.inbox.some((m) => m.type === 'killcam'); s++) {
    sendMove(victim, 0, 2, seqV++);
    await sleep(980);
    const curS = getPos(shooter);
    const curV = getPos(victim);
    const fdx = curV.x - curS.x;
    const fdz = curV.z - curS.z;
    const fLen = Math.hypot(fdx, fdz) || 1;
    shooter.ws.send(
      JSON.stringify({
        type: 'fire',
        origin: [curS.x, curS.y + 1.4, curS.z],
        dir: [fdx / fLen, 0, fdz / fLen],
        weapon: 'rail',
        latencyMs: 50,
      })
    );
    await sleep(250);
  }

  const killcam = victim.inbox.find((m) => m.type === 'killcam');
  assert.ok(killcam, 'Eliminated victim must receive killcam');
  assert.ok(Array.isArray(killcam.trail) && killcam.trail.length > 0, 'Killcam trail must be populated from circular buffer');
  assert.ok(killcam.trail.length <= 16, 'Killcam trail must be bounded to at most 16 frames');
  console.log(`  PASS: killcam trail verified from circular buffer (frames=${killcam.trail.length})`);

  shooter.ws.close();
  victim.ws.close();
} finally {
  srv.kill();
}

console.log('\nALL PLAYER HISTORY CIRCULAR BUFFER CHECKS PASSED!');
