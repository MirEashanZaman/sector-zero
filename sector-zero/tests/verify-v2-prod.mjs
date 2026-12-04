import assert from 'node:assert/strict';
import { ProfileStore } from '../server/profiles.js';

const store = new ProfileStore();
const tag = `V2P_${Date.now().toString().slice(-5)}`;
const a = `${tag}_A`;
const b = `${tag}_B`;

console.log('=== 1. Weekly Challenges & Leaderboard ===');
store.loginOrCreate(a, '1234');
store.loginOrCreate(b, '1234');
const beforeXp = store.getPublic(a).xp;
const res = store.recordEvent(a, { xp: 200, kills: 25, headshots: 8, wins: 3 });
assert.equal(res.challenges.length, 3);
assert.ok(res.challenges.every((c) => c.completed), 'All 3 weekly challenges should complete');
assert.equal(res.xp, beforeXp + 200 + 350 + 300 + 400);
console.log(`  PASS: Weekly challenges completed & awarded +1050 bonus XP (total XP=${res.xp})`);

const lb = store.getLeaderboard(15);
assert.ok(lb.length >= 2);
assert.ok(lb[0].xp >= lb[1].xp, 'Leaderboard must be sorted descending by XP');
console.log(`  PASS: Leaderboard sorted (${lb[0].callsign}=${lb[0].xp} XP >= ${lb[1].callsign}=${lb[1].xp} XP)`);

console.log('\n=== 2. Player Reporting & Moderation Flag ===');
const r1 = store.reportPlayer({ reporter: `${tag}_R1`, target: b, reason: 'aimbot' });
const r2 = store.reportPlayer({ reporter: `${tag}_R2`, target: b, reason: 'aimbot' });
const r3 = store.reportPlayer({ reporter: `${tag}_R3`, target: b, reason: 'wallhack' });
assert.equal(r1.flagged, false);
assert.equal(r2.flagged, false);
assert.equal(r3.flagged, true);
assert.equal(r3.reports, 3);
const selfRep = store.reportPlayer({ reporter: b, target: b, reason: 'self' });
assert.equal(selfRep.ok, false);
console.log('  PASS: 3 unique reports flagged target; self-report rejected');

console.log('\nALL V2 PRODUCTION & GROWTH CHECKS PASSED!');
