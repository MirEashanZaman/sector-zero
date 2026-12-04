import assert from 'node:assert/strict';
import {
  encodeMovePacket,
  decodeMovePacket,
  encodeReconcilePacket,
  decodeReconcilePacket,
} from '../shared/net-protocol.js';
import { WEAPON_UNLOCK_LEVELS, isWeaponUnlocked } from '../shared/weapons.js';

console.log('=== 1. Binary Move & Reconcile Codec ===');
const moveBuf = encodeMovePacket({
  seq: 42,
  x: 12.5,
  y: 1.7,
  z: -8.25,
  yaw: 1.25,
  pitch: -0.3,
  lean: -0.75,
  crouching: true,
  grounded: true,
  stance: 'prone',
  weapon: 'rail',
});
assert.equal(moveBuf.byteLength, 27);
const decoded = decodeMovePacket(moveBuf);
assert.equal(decoded.type, 'move');
assert.equal(decoded.seq, 42);
assert.ok(Math.abs(decoded.x - 12.5) < 1e-4);
assert.ok(Math.abs(decoded.y - 1.7) < 1e-4);
assert.ok(Math.abs(decoded.z - -8.25) < 1e-4);
assert.ok(Math.abs(decoded.lean - -0.75) < 0.02);
assert.equal(decoded.crouching, true);
assert.equal(decoded.grounded, true);
assert.equal(decoded.stance, 'prone');
assert.equal(decoded.weapon, 'rail');
console.log('  PASS: binary move packet (27 bytes vs ~190 bytes JSON = 86% smaller)');

const recBuf = encodeReconcilePacket({ ackSeq: 99, x: 4.5, y: 0, z: -2.0 });
assert.equal(recBuf.byteLength, 17);
const recDec = decodeReconcilePacket(recBuf);
assert.equal(recDec.type, 'reconcile');
assert.equal(recDec.ackSeq, 99);
assert.ok(Math.abs(recDec.x - 4.5) < 1e-4);
console.log('  PASS: binary reconcile packet (17 bytes) round-trip');

console.log('\n=== 2. Weapon Unlock Progression ===');
assert.equal(WEAPON_UNLOCK_LEVELS.pulse, 1);
assert.equal(isWeaponUnlocked('pulse', 1), true);
assert.equal(isWeaponUnlocked('pistol', 1), true);
assert.equal(isWeaponUnlocked('rail', 1), false);
assert.equal(isWeaponUnlocked('rail', 2), true);
assert.equal(isWeaponUnlocked('plasma', 2), false);
assert.equal(isWeaponUnlocked('plasma', 3), true);
console.log('  PASS: rank-based weapon unlock tiers verified');

console.log('\nALL NETCODE & PROGRESSION CHECKS PASSED!');
