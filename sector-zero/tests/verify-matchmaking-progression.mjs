import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import {
  XP_REWARDS,
  computeLevelFromXp,
  calculateMatchCompletionXp,
  getUnlockedInventory,
  getNewlyUnlockedItems,
} from '../shared/progression.js';
import { createMatchmaker, MAX_ROOM_HUMANS } from '../server/matchmaking.js';
import { ProfileStore } from '../server/profiles.js';
import { PgStore } from '../server/pg-store.js';

const REPO = path.resolve(import.meta.dirname, '..');

// 1. Matchmaking Queue, Capacity, Private-Room Isolation & Team Balancing
console.log('=== 1. Quick Play Matchmaking, Capacity & Team Balancing ===');
{
  const roomStates = new Map();
  const players = new Map();
  const sanitizeRoomCode = (c) => String(c || 'PUBLIC').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'PUBLIC';
  const getRoomState = (rc) => {
    const code = sanitizeRoomCode(rc);
    if (!roomStates.has(code)) {
      roomStates.set(code, { roomCode: code, phase: 'playing', mode: 'tdm', mapId: 'compound' });
    }
    return roomStates.get(code);
  };
  getRoomState('PUBLIC');
  getRoomState('PRIV99'); // Private room must NEVER receive Quick Play players

  const mm = createMatchmaker({ roomStates, players, getRoomState, sanitizeRoomCode, maxHumans: 4 });

  // Assigns into open PUBLIC room first
  const r1 = mm.enqueue('p1', { mode: 'tdm' });
  assert.equal(r1.ok, true);
  assert.equal(r1.roomCode, 'PUBLIC');
  assert.equal(r1.state, 'match_found');

  // Fill PUBLIC to maxHumans = 4 with balanced teams
  for (let i = 1; i <= 4; i++) {
    const team = mm.balanceTeamForRoom('PUBLIC');
    players.set(`p${i}`, { id: `p${i}`, isBot: false, paused: false, roomCode: 'PUBLIC', team });
  }
  const alphaCount = [...players.values()].filter((p) => p.team === 'alpha').length;
  const bravoCount = [...players.values()].filter((p) => p.team === 'bravo').length;
  assert.equal(alphaCount, 2, 'Even 4-player room must split 2v2');
  assert.equal(bravoCount, 2, 'Even 4-player room must split 2v2');
  assert.equal(mm.hasCapacity('PUBLIC'), false, 'Full room must report hasCapacity === false');

  // 5th player must NOT enter full PUBLIC or private PRIV99 -> must create fresh QP* room!
  const r5 = mm.enqueue('p5', { mode: 'tdm', preferredMap: 'district' });
  assert.equal(r5.ok, true);
  assert.ok(r5.roomCode.startsWith('QP'), `Expected fresh QP* room, got ${r5.roomCode}`);
  assert.notEqual(r5.roomCode, 'PRIV99', 'Quick Play must never intrude on private rooms');
  assert.equal(r5.mapId, 'district');

  // Odd player count balancing (3 humans -> 2v1, 4th -> 2v2)
  for (let i = 5; i <= 7; i++) {
    const team = mm.balanceTeamForRoom(r5.roomCode);
    players.set(`p${i}`, { id: `p${i}`, isBot: false, paused: false, roomCode: r5.roomCode, team });
  }
  const qpAlpha = [...players.values()].filter((p) => p.roomCode === r5.roomCode && p.team === 'alpha').length;
  const qpBravo = [...players.values()].filter((p) => p.roomCode === r5.roomCode && p.team === 'bravo').length;
  assert.ok(Math.abs(qpAlpha - qpBravo) <= 1, `Odd team split must be within 1, got ${qpAlpha}v${qpBravo}`);

  // Cancel & disconnect cleanup
  const cancelRes = mm.cancel('p5');
  assert.equal(cancelRes.state, 'cancelled');
  assert.equal(mm.getQueueSize(), 0);

  console.log(`  PASS: Queue assignment, max-capacity (${MAX_ROOM_HUMANS} default), private isolation, and team balancing verified`);
}

// 2. Progression Curve, Unlocks & Transactional Idempotent Match Finalization
console.log('\n=== 2. Server-Authoritative XP, Unlocks & Atomic Transactional Match Finalization ===');
{
  assert.equal(calculateMatchCompletionXp({ won: true, participated: true }), XP_REWARDS.participation + XP_REWARDS.win);
  assert.equal(calculateMatchCompletionXp({ won: false, participated: true }), XP_REWARDS.participation + XP_REWARDS.loss);
  assert.equal(calculateMatchCompletionXp({ won: true, participated: false }), 0);
  assert.equal(computeLevelFromXp(0), 1);
  assert.equal(computeLevelFromXp(100), 2);
  assert.equal(computeLevelFromXp(400), 3);

  const invL1 = getUnlockedInventory(1);
  const invL8 = getUnlockedInventory(8);
  assert.ok(invL1.weapons.includes('pulse') && invL1.skins.includes('standard'));
  assert.ok(invL8.weapons.length >= invL1.weapons.length && invL8.skins.length > invL1.skins.length);
  const newUnlocks = getNewlyUnlockedItems(1, 2);
  assert.ok(newUnlocks.length > 0, 'Leveling 1 -> 2 must grant expected unlock items');

  // Transactional ACID mock pool supporting BEGIN / COMMIT / ROLLBACK + mid-tx fault injection
  const profilesTable = new Map();
  const matchesTable = new Map();
  let failOnProfileUpsert = false;
  let txRolledBack = 0;
  let txCommitted = 0;

  function createTransactionalMockPool() {
    let txProfiles = null;
    let txMatches = null;
    const exec = async (sql, params = []) => {
      const q = String(sql).trim();
      if (q === 'BEGIN') {
        txProfiles = new Map([...profilesTable.entries()].map(([k, v]) => [k, { ...v }]));
        txMatches = new Map([...matchesTable.entries()].map(([k, v]) => [k, { ...v }]));
        return { rows: [] };
      }
      if (q === 'COMMIT') {
        profilesTable.clear();
        for (const [k, v] of txProfiles.entries()) profilesTable.set(k, v);
        matchesTable.clear();
        for (const [k, v] of txMatches.entries()) matchesTable.set(k, v);
        txProfiles = null;
        txMatches = null;
        txCommitted += 1;
        return { rows: [] };
      }
      if (q === 'ROLLBACK') {
        txProfiles = null;
        txMatches = null;
        txRolledBack += 1;
        return { rows: [] };
      }
      if (
        q.startsWith('CREATE TABLE') ||
        q.startsWith('CREATE INDEX') ||
        q.startsWith('ALTER TABLE')
      ) {
        return { rows: [] };
      }
      if (q.startsWith('SELECT') && q.includes('FROM profiles')) {
        return { rows: [...profilesTable.values()] };
      }
      if (q.startsWith('INSERT INTO match_history')) {
        const target = txMatches || matchesTable;
        const [match_id, map_id, mode, started_at, ended_at, duration_sec, winner_id, winner_name, participantsJson] = params;
        if (target.has(match_id)) {
          return { rows: [] }; // ON CONFLICT DO NOTHING
        }
        target.set(match_id, {
          match_id, map_id, mode, started_at, ended_at, duration_sec, winner_id, winner_name,
          participants: JSON.parse(participantsJson),
        });
        return { rows: [{ match_id }] };
      }
      if (q.startsWith('INSERT INTO profiles')) {
        if (failOnProfileUpsert) {
          const e = new Error('Simulated mid-transaction DB failure');
          e.code = '40001';
          throw e;
        }
        const target = txProfiles || profilesTable;
        const [
          callsign, salt, pin_hash, xp, kills, deaths, headshots, wins,
          report_count, weeklyJson, skin_id, camo_id, hudJson, created_at,
          matches_played, losses, last_active,
        ] = params;
        target.set(callsign, {
          callsign, salt, pin_hash, xp, kills, deaths, headshots, wins,
          report_count, weekly: JSON.parse(weeklyJson), skin_id, camo_id,
          hud_layout: hudJson ? JSON.parse(hudJson) : null, created_at,
          matches_played, losses, last_active,
        });
        return { rows: [] };
      }
      if (q.startsWith('SELECT') && q.includes('FROM match_history')) {
        const [{ callsign }] = JSON.parse(params[0]);
        const limit = params[1];
        const offset = params[2];
        const rows = [...matchesTable.values()]
          .filter((m) => m.participants.some((p) => p.callsign === callsign))
          .sort((a, b) => b.ended_at - a.ended_at)
          .slice(offset, offset + limit);
        return { rows };
      }
      throw new Error(`Unexpected SQL: ${q.slice(0, 80)}`);
    };
    return {
      query: exec,
      async connect() {
        return { query: exec, release() {} };
      },
      async end() {},
    };
  }

  const pgStore = new PgStore({ pool: createTransactionalMockPool(), logger: { error() {}, warn() {}, log() {} } });
  const store = new ProfileStore({ pgStore, logger: { error() {}, warn() {}, log() {} } });
  await store.init();

  // 2a. Atomic match finalization commits match + winner + loser
  const fin1 = await store.finalizeMatch({
    matchId: 'match-uuid-001',
    mapId: 'compound',
    mode: 'tdm',
    startedAt: 1_000_000,
    endedAt: 1_120_000,
    winnerId: 'alpha',
    winnerName: 'ALPHA SQUAD',
    participants: [
      { callsign: 'ALPHA_ONE', team: 'alpha', kills: 12, deaths: 4, won: true },
      { callsign: 'BRAVO_ONE', team: 'bravo', kills: 5, deaths: 9, won: false },
    ],
  });
  assert.equal(fin1.ok, true);
  assert.equal(fin1.duplicate, false);
  assert.equal(txCommitted, 1);
  assert.equal(fin1.summaries.ALPHA_ONE.xpEarned, 275);
  assert.equal(fin1.summaries.ALPHA_ONE.newLevel, 2);
  assert.ok(fin1.summaries.ALPHA_ONE.newlyUnlocked.length > 0);
  assert.equal(fin1.summaries.BRAVO_ONE.xpEarned, 115);

  // 2b. Duplicate match replay must NOT award XP twice!
  const dup = await store.finalizeMatch({
    matchId: 'match-uuid-001',
    mapId: 'compound',
    mode: 'tdm',
    startedAt: 1_000_000,
    endedAt: 1_120_000,
    winnerId: 'alpha',
    winnerName: 'ALPHA SQUAD',
    participants: [{ callsign: 'ALPHA_ONE', team: 'alpha', kills: 12, deaths: 4, won: true }],
  });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(store.getPublic('ALPHA_ONE').xp, 275, 'Duplicate matchId must never double-award XP');
  assert.equal(store.getPublic('ALPHA_ONE').matchesPlayed, 1);

  // 2c. Mid-transaction DB failure must ROLLBACK cleanly with zero partial XP/match corruption
  failOnProfileUpsert = true;
  const failedTx = await store.finalizeMatch({
    matchId: 'match-uuid-002',
    mapId: 'district',
    mode: 'tdm',
    startedAt: 1_200_000,
    endedAt: 1_300_000,
    winnerId: 'alpha',
    winnerName: 'ALPHA SQUAD',
    participants: [{ callsign: 'ALPHA_ONE', team: 'alpha', kills: 8, deaths: 2, won: true }],
  });
  failOnProfileUpsert = false;
  assert.equal(failedTx.ok, false);
  assert.equal(txRolledBack, 1, 'Failed transaction must ROLLBACK');
  assert.equal(matchesTable.has('match-uuid-002'), false, 'Rolled-back match must not remain in match_history');
  assert.equal(store.getPublic('ALPHA_ONE').xp, 275, 'Rolled-back match must not mutate profile XP');

  // 2d. Paginated match history
  const hist1 = await store.getMatchHistory('ALPHA_ONE', { limit: 5, offset: 0 });
  assert.equal(hist1.matches.length, 1);
  assert.equal(hist1.matches[0].matchId, 'match-uuid-001');
  const histEmpty = await store.getMatchHistory('NO_SUCH_PILOT', { limit: 5, offset: 0 });
  assert.equal(histEmpty.matches.length, 0);

  await store.close();
  console.log('  PASS: Atomic transactions, rollback recovery, duplicate matchId prevention, unlocks, and paginated history verified');
}

// 3. Live Server Quick Play, Match History API & UI Wiring
console.log('\n=== 3. Live Server Quick Play WebSocket, Match History API & UI Wiring ===');
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-p104-srv-'));
  const port = 3394;
  const srv = spawn(process.execPath, ['server/server.js'], {
    cwd: REPO,
    env: { ...process.env, PORT: String(port), DATA_DIR: tmpDir },
    stdio: 'ignore',
  });
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/api/leaderboard`)).ok) { up = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(up, 'Isolated test server failed to start');

    // Quick Play WS flow
    const states = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      const seen = [];
      const timer = setTimeout(() => { ws.close(); reject(new Error('Quick Play WS timeout')); }, 6000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'welcome') {
          ws.send(JSON.stringify({ type: 'quickplay_join', mode: 'tdm', mapId: 'compound' }));
        } else if (msg.type === 'matchmaking_status') {
          seen.push(msg.state);
          if (msg.state === 'joining') {
            ws.send(JSON.stringify({ type: 'quickplay_cancel' }));
          } else if (msg.state === 'cancelled') {
            clearTimeout(timer);
            ws.close();
            resolve(seen);
          }
        }
      };
      ws.onerror = reject;
    });
    assert.deepEqual(states, ['searching', 'match_found', 'joining', 'cancelled']);

    // Paginated leaderboard & match history APIs
    const lbRes = await fetch(`http://127.0.0.1:${port}/api/leaderboard?limit=5&offset=0`);
    assert.equal(lbRes.status, 200);
    const lbJson = await lbRes.json();
    assert.equal(lbJson.ok, true);
    assert.ok(Array.isArray(lbJson.leaderboard));

    const mhRes = await fetch(`http://127.0.0.1:${port}/api/profile/PILOT_EMPTY/matches?limit=5&offset=0`);
    assert.equal(mhRes.status, 200);
    const mhJson = await mhRes.json();
    assert.equal(mhJson.ok, true);
    assert.deepEqual(mhJson.matches, []);

    // UI elements present in index.html
    const html = fs.readFileSync(path.join(REPO, 'public/index.html'), 'utf8');
    for (const id of ['btn-quickplay', 'btn-quickplay-cancel', 'matchmaking-status', 'match-progression-box', 'match-history-section']) {
      assert.ok(html.includes(`id="${id}"`), `Missing Phase 10.4 UI element #${id}`);
    }
    console.log('  PASS: Live Quick Play WS states, paginated APIs, and Phase 10.4 UI elements verified');
  } finally {
    srv.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

console.log('\nALL PHASE 10.4 MATCHMAKING, PROGRESSION & MATCH HISTORY CHECKS PASSED!');
