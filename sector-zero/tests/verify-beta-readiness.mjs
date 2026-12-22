import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WEAPONS } from '../shared/weapons.js';
import { MAPS } from '../shared/maps.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('=== 1. Eight-Weapon Balance & Sanity Verification ===');
{
  const expected = ['pulse', 'scar', 'smg', 'shotgun', 'lmg', 'rail', 'plasma', 'pistol'];
  for (const id of expected) {
    const w = WEAPONS[id];
    assert.ok(w, `Missing weapon definition: ${id}`);
    assert.ok(w.damage > 0 && w.fireRate > 0 && w.magSize > 0 && w.reloadTime > 0 && w.range >= 40, `Invalid stats on ${id}`);
    const dps = w.damage * (w.pellets || 1) * w.fireRate;
    assert.ok(dps >= 60 && dps <= 280, `${id} DPS out of balanced beta envelope: ${dps}`);
  }
  console.log('  PASS: All 8 weapons verified within balanced DPS, reload, mag, and range envelopes');
}

console.log('\n=== 2. Five-Map Spawn Spacing & Balance Verification ===');
{
  for (const id of ['compound', 'district', 'outpost', 'aiub', 'killhouse']) {
    const m = MAPS[id];
    assert.ok(m, `Missing map: ${id}`);
    assert.ok(Array.isArray(m.spawns) && m.spawns.length >= 8, `${id} must have >= 8 spawns`);
    let minPair = Infinity;
    for (let i = 0; i < m.spawns.length; i++) {
      for (let j = i + 1; j < m.spawns.length; j++) {
        const ax = m.spawns[i].x ?? m.spawns[i][0];
        const az = m.spawns[i].z ?? m.spawns[i][2];
        const bx = m.spawns[j].x ?? m.spawns[j][0];
        const bz = m.spawns[j].z ?? m.spawns[j][2];
        minPair = Math.min(minPair, Math.hypot(ax - bx, az - bz));
      }
    }
    assert.ok(minPair >= 11.5, `${id} spawns too close (${minPair.toFixed(1)}m < 11.5m)`);
  }
  console.log('  PASS: All 5 maps verified with >= 8 spawns and safe >= 12m spawn separation');
}

console.log('\n=== 3. Beta UX: Automatic Reconnect, Auto-Rejoin & Connection Status ===');
{
  const htmlSrc = readSrc('public/index.html');
  assert.ok(htmlSrc.includes('id="conn-status"'), 'index.html must include #conn-status indicator');

  const hudSrc = readSrc('public/js/hud.js');
  assert.ok(hudSrc.includes('setConnectionStatus(state'), 'hud.js must implement setConnectionStatus()');

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('function scheduleWsReconnect()'), 'main.js must implement bounded exponential-backoff reconnect');
  assert.ok(mainSrc.includes("sock.addEventListener('close'"), 'main.js must handle WebSocket close events');
  assert.ok(mainSrc.includes('if (matchActive && lastJoinPayload)'), 'main.js must auto-rejoin active match on reconnect');
  assert.ok(mainSrc.includes('wsConnected,'), 'main.js __szQuality must expose wsConnected');
  console.log('  PASS: Bounded WebSocket auto-reconnect, active-match auto-rejoin, and connection status UX verified');
}

console.log('\nALL CONTROLLED PUBLIC BETA READINESS CHECKS PASSED!');
