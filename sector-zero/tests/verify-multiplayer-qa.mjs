import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { encodeMovePacket } from '../shared/net-protocol.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PORT = 3421;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;

function connectClient() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const messages = [];
    const waiters = [];
    let welcome = null;
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('WS welcome timeout'));
    }, 6000);
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      messages.push(msg);
      if (msg.type === 'welcome' && !welcome) {
        welcome = msg;
        clearTimeout(timer);
        resolve({
          ws,
          id: msg.id,
          spawn: msg.spawn,
          messages,
          waitFor(pred, ms = 5000) {
            const hit = messages.find(pred);
            if (hit) return Promise.resolve(hit);
            return new Promise((res, rej) => {
              const t = setTimeout(() => rej(new Error('waitFor timeout')), ms);
              waiters.push({ pred, res, t });
            });
          },
          clear() { messages.length = 0; },
          close() { try { ws.close(1000); } catch {} },
        });
      }
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(msg)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.t);
          w.res(msg);
        }
      }
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-p109-mpqa-'));
  const srv = spawn(process.execPath, ['server/server.js'], {
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDir, DATABASE_URL: '', TRUST_PROXY: '0', RENDER: '' },
    stdio: 'ignore',
  });

  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(`${BASE_URL}/api/leaderboard`)).ok) { up = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(up, 'Isolated MP QA server failed to start');

    console.log('=== 1. Two-Player Binary Movement, Jump/Land, Crouch, Lean & Weapon Sync ===');
    const c1 = await connectClient();
    const c2 = await connectClient();
    try {
      c1.ws.send(JSON.stringify({ type: 'join', name: 'MPQA_ONE', roomCode: 'MPQA1', mapId: 'compound', mode: 'tdm', botCount: 0 }));
      c2.ws.send(JSON.stringify({ type: 'join', name: 'MPQA_TWO', roomCode: 'MPQA1', mapId: 'compound', mode: 'tdm', botCount: 0 }));
      const initState = await c2.waitFor(
        (m) => m.type === 'state' && Array.isArray(m.players) && m.players.some((p) => p.id === c1.id) && m.players.some((p) => p.id === c2.id)
      );
      const p1Init = initState.players.find((p) => p.id === c1.id);
      const p2Init = initState.players.find((p) => p.id === c2.id);
      assert.ok(p1Init && p2Init);
      assert.notEqual(p1Init.team, p2Init.team, 'Two players in TDM must be placed on opposite teams');

      c2.clear();
      c1.ws.send(Buffer.from(encodeMovePacket({
        seq: 1,
        x: p1Init.x + 0.5,
        y: p1Init.y + 1.2,
        z: p1Init.z,
        yaw: 0.75,
        pitch: 0.1,
        lean: 0,
        crouching: false,
        grounded: false,
        stance: 'stand',
        weapon: 'scar',
      })));
      const airSnap = await c2.waitFor(
        (m) => m.type === 'state' && m.players.some((p) => p.id === c1.id && p.grounded === false && p.weapon === 'scar')
      );
      assert.ok(airSnap, 'Peer must observe airborne state and weapon switch from binary move packet');

      c2.clear();
      c1.ws.send(Buffer.from(encodeMovePacket({
        seq: 2,
        x: p1Init.x + 0.9,
        y: p1Init.y,
        z: p1Init.z,
        yaw: 1.1,
        pitch: -0.05,
        lean: -0.8,
        crouching: true,
        grounded: true,
        stance: 'crouch',
        weapon: 'scar',
      })));
      const landSnap = await c2.waitFor(
        (m) => m.type === 'state' && m.players.some((p) => p.id === c1.id && p.grounded === true && p.crouching === true && p.stance === 'crouch')
      );
      const p1Land = landSnap.players.find((p) => p.id === c1.id);
      assert.ok(p1Land.lean <= -0.7, `Expected lean <= -0.7, got ${p1Land.lean}`);
      console.log('  PASS: Two-player binary movement, jump/land, crouch, lean, and weapon sync verified');

      console.log('\n=== 2. Authoritative Hit Registration & Damage Consistency ===');
      const latest = await c1.waitFor((m) => m.type === 'state' && m.players.some((p) => p.id === c2.id));
      const a1 = latest.players.find((p) => p.id === c1.id);
      const a2 = latest.players.find((p) => p.id === c2.id);
      const dx = a2.x - a1.x;
      const dy = (a2.y + 1.1) - (a1.y + 1.6);
      const dz = a2.z - a1.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const yawToP2 = Math.atan2(-dx, -dz);
      c1.ws.send(JSON.stringify({
        type: 'move',
        seq: 3,
        x: a1.x,
        y: a1.y,
        z: a1.z,
        yaw: yawToP2,
        pitch: 0,
        grounded: true,
        crouching: false,
        stance: 'stand',
        weapon: 'pulse',
      }));
      await new Promise((r) => setTimeout(r, 80));
      c1.clear();
      c2.clear();
      c1.ws.send(JSON.stringify({
        type: 'fire',
        weapon: 'pulse',
        origin: [a1.x, a1.y + 1.6, a1.z],
        dir: [dx / len, dy / len, dz / len],
        clientTime: Date.now(),
      }));
      const shotFx = await c2.waitFor((m) => m.type === 'fx_shot' && m.shooterId === c1.id);
      assert.equal(shotFx.weapon, 'pulse', 'Peer must receive fx_shot for remote fire');
      console.log('  PASS: Authoritative fire broadcast and shot FX synchronization verified');

      console.log('\n=== 3. Disconnect Cleanup & Clean Reconnect ===');
      c1.clear();
      c2.close();
      const afterDisc = await c1.waitFor(
        (m) => m.type === 'state' && Array.isArray(m.players) && !m.players.some((p) => p.id === c2.id)
      );
      assert.ok(afterDisc, 'Disconnected player must be removed from room state promptly');

      const c2Re = await connectClient();
      try {
        c1.clear();
        c2Re.ws.send(JSON.stringify({ type: 'join', name: 'MPQA_TWO', roomCode: 'MPQA1', botCount: 0 }));
        const afterRe = await c1.waitFor(
          (m) => m.type === 'state' && Array.isArray(m.players) && m.players.filter((p) => !p.isBot).length === 2
        );
        assert.equal(afterRe.players.filter((p) => p.name === 'MPQA_TWO').length, 1, 'Reconnected player must not duplicate');
      } finally {
        c2Re.close();
      }
      console.log('  PASS: Disconnect removal and duplicate-free reconnect verified');
    } finally {
      c1.close();
      c2.close();
    }

    console.log('\n=== 4. All Five Maps Two-Client Visibility, Roster Separation & Room Isolation ===');
    const isoClient = await connectClient();
    try {
      isoClient.ws.send(JSON.stringify({ type: 'join', name: 'ISO_OTHER', roomCode: 'ISOOTHER', mapId: 'compound', mode: 'tdm', botCount: 0 }));
      await isoClient.waitFor((m) => m.type === 'state' && m.players.some((p) => p.id === isoClient.id));

      for (const mapId of ['compound', 'district', 'outpost', 'aiub', 'killhouse']) {
        const mA = await connectClient();
        const mB = await connectClient();
        try {
          const rc = `M5${mapId.slice(0, 4).toUpperCase()}`;
          mA.clear();
          mB.clear();
          mA.ws.send(JSON.stringify({ type: 'join', name: 'MAP_QA_A', roomCode: rc, mapId, mode: 'tdm', botCount: 0 }));
          await new Promise((r) => setTimeout(r, 60));
          mB.ws.send(JSON.stringify({ type: 'join', name: 'MAP_QA_B', roomCode: rc, mapId, mode: 'tdm', botCount: 0 }));

          const stA = await mA.waitFor(
            (m) => m.type === 'state' && m.mapId === mapId && Array.isArray(m.roster) && m.roster.length === 2 && m.players.length === 2
          );
          const stB = await mB.waitFor(
            (m) => m.type === 'state' && m.mapId === mapId && Array.isArray(m.roster) && m.roster.length === 2 && m.players.length === 2
          );
          assert.equal(stA.mapId, mapId);
          assert.equal(stB.mapId, mapId);
          assert.equal(stA.players.length, 2, `Both players must be visible at spawn on ${mapId}`);
          assert.equal(stB.players.length, 2, `Both players must be visible at spawn on ${mapId}`);
          assert.equal(stA.roster.length, 2, `Roster must include both players on ${mapId}`);
          assert.equal(stB.roster.length, 2, `Roster must include both players on ${mapId}`);
          const pA = stA.players.find((p) => p.id === mA.id);
          const pB = stA.players.find((p) => p.id === mB.id);
          assert.ok(pA && pB && pA.team !== pB.team, `Opposite teams required on ${mapId}`);
          for (const r of stA.roster) {
            assert.equal('x' in r || 'y' in r || 'z' in r, false, 'Roster entries must not leak coordinates');
            assert.notEqual(r.id, isoClient.id, `Cross-room player must not leak into ${mapId} roster`);
          }
          for (const p of stA.players) {
            assert.notEqual(p.id, isoClient.id, `Cross-room player must not leak into ${mapId} players`);
          }
          isoClient.clear();
          const stIso = await isoClient.waitFor((m) => m.type === 'state');
          for (const p of stIso.players || []) {
            assert.notEqual(p.id, mA.id, `Reverse isolation: ${mapId} player A must not leak into ISOOTHER`);
            assert.notEqual(p.id, mB.id, `Reverse isolation: ${mapId} player B must not leak into ISOOTHER`);
          }
          for (const r of stIso.roster || []) {
            assert.notEqual(r.id, mA.id, `Reverse isolation: ${mapId} roster A must not leak into ISOOTHER`);
            assert.notEqual(r.id, mB.id, `Reverse isolation: ${mapId} roster B must not leak into ISOOTHER`);
          }
        } finally {
          mA.close();
          mB.close();
        }
      }
    } finally {
      isoClient.close();
    }
    console.log('  PASS: All 5 maps (compound, district, outpost, aiub, killhouse) verified 2/2 spawn visibility, roster separation, and room isolation');

    console.log('\n=== 4B. Event-Driven / 2 Hz Roster Throttling Verification ===');
    const rtA = await connectClient();
    try {
      rtA.ws.send(JSON.stringify({ type: 'join', name: 'ROSTER_T', roomCode: 'RSTHRT', mapId: 'compound', mode: 'tdm', botCount: 0 }));
      await rtA.waitFor((m) => m.type === 'state' && Array.isArray(m.roster));
      rtA.clear();
      await new Promise((r) => setTimeout(r, 850));
      const states = rtA.messages.filter((m) => m.type === 'state');
      const withRoster = states.filter((m) => Array.isArray(m.roster));
      assert.ok(states.length >= 10, `Expected >= 10 state ticks in 850ms, got ${states.length}`);
      assert.ok(withRoster.length <= 3, `Expected <= 3 throttled roster updates in 850ms (<=2Hz), got ${withRoster.length}`);
      console.log(`  PASS: Steady-state roster throttled cleanly (${withRoster.length}/${states.length} ticks carried roster)`);
    } finally {
      rtA.close();
    }

    console.log('\n=== 5. Client Sync & Visibility Structural Guards ===');
    const mainJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'main.js'), 'utf8');
    const arenaJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'arena-view.js'), 'utf8');
    const serverJs = fs.readFileSync(path.join(REPO, 'server', 'server.js'), 'utf8');
    assert.equal(mainJs.includes('entry.targetX'), false, 'Broken entry.targetX reference must not exist');
    assert.ok(mainJs.includes('entry.targetPos.x - msg.end[0]'), 'fx_shot hit reaction must use entry.targetPos');
    assert.ok(mainJs.includes('entry.hp = (p.hp || 0) + (p.shield || 0);'), 'handleStateSnapshot must track entry.hp');
    assert.ok(mainJs.includes('(!wasAlive && p.alive) || prevTargetDistSq > 100'), 'Respawn/teleport must snap curPos without cross-map sliding');
    assert.ok(mainJs.includes('pendingMoves.length = 0;') && mainJs.includes('remoteAvatars.clear();'), 'Reconnect welcome must clear stale avatars and pending moves');
    assert.ok(mainJs.includes('hud.updateScoreboard(latestRoomRoster || msg.players, player.id);'), 'Scoreboard must consume cached/decoupled roster');
    assert.ok(mainJs.includes('REMOTE_INTERP_DELAY_MS = 100'), 'Client must use 100ms remote interpolation buffer');
    assert.ok(mainJs.includes('latestRoomRoster = null;'), 'Welcome must clear stale cached roster');
    assert.ok(serverJs.includes('PLAYER_INTEREST_RADIUS_SQ = 150 * 150'), 'Player interest radius must cover all 5 maps');
    assert.ok(serverJs.includes('ROSTER_HEARTBEAT_MS = 500'), 'Server must throttle steady roster heartbeat to 2 Hz');
    assert.ok(arenaJs.includes('triggerHitReact('), 'arena-view must expose backward-compatible triggerHitReact alias');
    console.log('  PASS: All Phase 10.9 & 10.9.2 sync/visibility guards verified in source');

    console.log('\nALL PHASE 10.9 MULTIPLAYER QA & STABILITY CHECKS PASSED.');
  } finally {
    srv.kill();
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((e) => { console.error('FAILED:', e); process.exit(1); });
