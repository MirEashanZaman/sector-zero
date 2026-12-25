import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons.js';
import { getMapData, AMMO_PICKUP_INTERACT_RADIUS } from '../shared/arena.js';
import { MAP_ORDER } from '../shared/maps.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PORT = 3487;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectClient() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const messages = [];
    const waiters = [];
    const handle = {
      ws,
      id: null,
      _pos: null,
      messages,
      clear() { messages.length = 0; },
      waitFor(pred, timeoutMs = 6000) {
        const hit = messages.find(pred);
        if (hit) return Promise.resolve(hit);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('Timeout waiting for WS message')), timeoutMs);
          waiters.push({ pred, resolve: res, timer });
        });
      },
      close() { try { ws.close(); } catch {} },
    };
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'welcome') {
        handle.id = msg.id;
        if (msg.spawn) handle._pos = { x: msg.spawn.x, y: msg.spawn.y, z: msg.spawn.z };
      } else if (msg.type === 'respawn') {
        handle._pos = { x: msg.x, y: msg.y, z: msg.z };
      }
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(msg)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(msg);
        }
      }
    });
    ws.on('open', () => resolve(handle));
    ws.on('error', reject);
  });
}

async function moveTo(client, tx, ty, tz, weapon = 'pulse') {
  const st = [...client.messages].reverse().find((m) => m.type === 'state');
  let cx = client._pos?.x ?? st?.players?.[0]?.x ?? 0;
  let cy = client._pos?.y ?? st?.players?.[0]?.y ?? 0.1;
  let cz = client._pos?.z ?? st?.players?.[0]?.z ?? 0;
  const dist = Math.hypot(tx - cx, tz - cz);
  const steps = Math.max(2, Math.ceil(dist / 2.2));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = cx + (tx - cx) * t;
    const y = cy + (ty - cy) * t;
    const z = cz + (tz - cz) * t;
    client.ws.send(JSON.stringify({
      type: 'move',
      x,
      y,
      z,
      yaw: 0,
      pitch: 0,
      crouching: false,
      grounded: true,
      weapon,
    }));
    await sleep(50);
  }
  client._pos = { x: tx, y: ty, z: tz };
}

async function fireAndReloadOne(client, weaponId, pos) {
  const w = WEAPONS[weaponId];
  const gapMs = Math.ceil((1000 / w.fireRate) * 0.9) + 90;
  client.ws.send(JSON.stringify({ type: 'select_weapon', weapon: weaponId }));
  await moveTo(client, pos.x, 0.1, pos.z, weaponId);
  await sleep(gapMs);
  client.clear();
  client.ws.send(JSON.stringify({
    type: 'fire',
    weapon: weaponId,
    origin: [pos.x, 1.5, pos.z],
    dir: [0, 0, -1],
    latencyMs: 0,
  }));
  const fired = await client.waitFor((m) => m.type === 'ammo_sync' && m.weapon === weaponId);
  assert.equal(fired.ammo, w.magSize - 1, `${weaponId} mag decremented after shot`);

  client.clear();
  client.ws.send(JSON.stringify({ type: 'reload', weapon: weaponId }));
  const reloaded = await client.waitFor(
    (m) => m.type === 'ammo_sync' && m.weapon === weaponId && m.ammo === w.magSize,
    Math.round(w.reloadTime * 1000) + 2000
  );
  assert.equal(reloaded.reserve, w.magSize * 4 - 1, `${weaponId} reserve reduced by 1 after reload`);
  return reloaded;
}

async function run() {
  console.log('=== 1. Map Ammo Crate Definitions (All 5 Maps) ===');
  for (const mapId of MAP_ORDER) {
    const data = getMapData(mapId);
    const ammoCrates = data.pickups.filter((p) => p.type === 'ammo');
    assert.ok(ammoCrates.length >= 2, `${mapId} must define at least 2 ammo crates`);
    for (const c of ammoCrates) {
      assert.ok(typeof c.id === 'string' && c.id.length > 0, `${mapId} crate id`);
      assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z), `${mapId} crate coords`);
      assert.ok(c.value >= 1, `${mapId} crate magazine value >= 1`);
      assert.ok(c.respawnTime >= 5, `${mapId} crate respawnTime >= 5s`);
    }
  }
  assert.ok(AMMO_PICKUP_INTERACT_RADIUS >= 2.0 && AMMO_PICKUP_INTERACT_RADIUS <= 4.0, 'Interact radius reasonable');
  console.log('  PASS: All 5 maps define balanced, configurable ammo crate spawns');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-ammo-pk-'));
  const srv = spawn(process.execPath, [path.join(REPO, 'server', 'server.js')], {
    cwd: REPO,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: tmpDir,
      AMMO_PICKUP_RESPAWN_MS: '850',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/`);
      if (r.ok) { ready = true; break; }
    } catch {}
    await sleep(100);
  }
  assert.ok(ready, 'Local test server started');

  try {
    const compoundCrates = getMapData('compound').pickups.filter((p) => p.type === 'ammo');
    const crateNW = compoundCrates[0];
    const crateSE = compoundCrates[1];

    console.log('\n=== 2. Full-Reserve Rejection, Out-of-Range Rejection & All-8-Weapon Replenishment ===');
    const c1 = await connectClient();
    try {
      await c1.waitFor((m) => m.type === 'welcome');
      c1.ws.send(JSON.stringify({
        type: 'join',
        name: 'PK_TEST_1',
        roomCode: 'AMPK01',
        mapId: 'compound',
        mode: 'tdm',
        characterId: 'vanguard',
        botCount: 0,
      }));
      await c1.waitFor((m) => m.type === 'state');

      // Out-of-range rejection
      await moveTo(c1, 0, 0.1, 22, 'pulse');
      c1.clear();
      c1.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateNW.id }));
      await sleep(200);
      assert.equal(c1.messages.some((m) => m.type === 'pickup' && m.kind === 'ammo'), false, 'Out-of-range interact must be rejected');

      // Full-reserve rejection (crate must remain active)
      await moveTo(c1, crateNW.x, 0.1, crateNW.z, 'pulse');
      c1.clear();
      c1.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateNW.id }));
      const fullSync = await c1.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'pulse');
      assert.equal(fullSync.reserve, WEAPONS.pulse.magSize * 4, 'Full reserve stays clamped at max');
      assert.equal(c1.messages.some((m) => m.type === 'pickup' && m.kind === 'ammo'), false, 'Full reserve must not consume crate');
      const stAfterFull = await c1.waitFor((m) => m.type === 'state');
      assert.equal(stAfterFull.pickups.find((p) => p.id === crateNW.id)?.active, true, 'Crate stays active after full-reserve rejection');
      console.log('  PASS: Out-of-range and full-reserve interactions rejected without wasting crate');

      // All 8 weapons replenish cleanly and clamp at magSize * 4
      for (let i = 0; i < WEAPON_ORDER.length; i++) {
        const wid = WEAPON_ORDER[i];
        const crate = i % 2 === 0 ? crateNW : crateSE;
        const w = WEAPONS[wid];
        await fireAndReloadOne(c1, wid, crate);

        c1.clear();
        c1.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crate.id }));
        const pkMsg = await c1.waitFor((m) => m.type === 'pickup' && m.kind === 'ammo' && m.weapon === wid);
        const syncMsg = await c1.waitFor((m) => m.type === 'ammo_sync' && m.weapon === wid);
        assert.equal(pkMsg.granted, 1, `${wid} clamped grant to missing 1 round`);
        assert.equal(pkMsg.reserve, w.magSize * 4, `${wid} reserve restored to cap without exceeding`);
        assert.equal(syncMsg.reserve, w.magSize * 4, `${wid} ammo_sync matches reserve cap`);
        await sleep(950);
      }
      console.log('  PASS: All 8 weapons (pulse, scar, smg, shotgun, lmg, rail, plasma, pistol) replenished & clamped cleanly');

      // Depleted reserve multi-round refill test (rail: magSize 6, maxReserve 24)
      console.log('\n=== 3. Empty/Low Reserve Multi-Mag Replenishment ===');
      const rail = WEAPONS.rail;
      const railGap = Math.ceil((1000 / rail.fireRate) * 0.9) + 90;
      c1.ws.send(JSON.stringify({ type: 'select_weapon', weapon: 'rail' }));
      await moveTo(c1, crateNW.x, 0.1, crateNW.z, 'rail');
      for (let shot = 0; shot < rail.magSize; shot++) {
        await sleep(railGap);
        c1.clear();
        c1.ws.send(JSON.stringify({
          type: 'fire',
          weapon: 'rail',
          origin: [crateNW.x, 1.5, crateNW.z],
          dir: [0, 0, -1],
          latencyMs: 0,
        }));
        await c1.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'rail');
      }
      c1.clear();
      c1.ws.send(JSON.stringify({ type: 'reload', weapon: 'rail' }));
      const afterRailReload = await c1.waitFor(
        (m) => m.type === 'ammo_sync' && m.weapon === 'rail' && m.ammo === rail.magSize,
        Math.round(rail.reloadTime * 1000) + 2000
      );
      assert.equal(afterRailReload.reserve, rail.magSize * 3, 'Rail reserve dropped by 1 full magazine (18)');

      // Drain another full mag so reserve drops to 12 (2 mags missing)
      for (let shot = 0; shot < rail.magSize; shot++) {
        await sleep(railGap);
        c1.clear();
        c1.ws.send(JSON.stringify({
          type: 'fire',
          weapon: 'rail',
          origin: [crateNW.x, 1.5, crateNW.z],
          dir: [0, 0, -1],
          latencyMs: 0,
        }));
        await c1.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'rail');
      }
      c1.clear();
      c1.ws.send(JSON.stringify({ type: 'reload', weapon: 'rail' }));
      const lowRail = await c1.waitFor(
        (m) => m.type === 'ammo_sync' && m.weapon === 'rail' && m.ammo === rail.magSize,
        Math.round(rail.reloadTime * 1000) + 2000
      );
      assert.equal(lowRail.reserve, rail.magSize * 2, 'Rail reserve now at 12 (2 mags missing)');

      c1.clear();
      c1.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateNW.id }));
      const multiGrant = await c1.waitFor((m) => m.type === 'pickup' && m.kind === 'ammo' && m.weapon === 'rail');
      assert.equal(multiGrant.granted, rail.magSize * 2, 'Ammo crate replenished full 2 magazines (12 rounds)');
      assert.equal(multiGrant.reserve, rail.magSize * 4, 'Rail reserve restored to 24');
      console.log('  PASS: Multi-magazine replenishment verified (+12 rail reserve -> 24/24)');
    } finally {
      c1.close();
    }

    console.log('\n=== 4. Duplicate Collection Prevention, Race Condition & Multiplayer Respawn Sync ===');
    const a = await connectClient();
    const b = await connectClient();
    try {
      await a.waitFor((m) => m.type === 'welcome');
      await b.waitFor((m) => m.type === 'welcome');
      a.ws.send(JSON.stringify({ type: 'join', name: 'RACE_A', roomCode: 'AMPK02', mapId: 'compound', mode: 'tdm', characterId: 'vanguard', botCount: 0 }));
      b.ws.send(JSON.stringify({ type: 'join', name: 'RACE_B', roomCode: 'AMPK02', mapId: 'compound', mode: 'tdm', characterId: 'vanguard', botCount: 0 }));
      await a.waitFor((m) => m.type === 'state');
      await b.waitFor((m) => m.type === 'state');

      await fireAndReloadOne(a, 'pulse', crateSE);
      await fireAndReloadOne(b, 'pulse', crateSE);

      a.clear();
      b.clear();
      // Simultaneous race + duplicate packets from A
      a.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateSE.id }));
      b.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateSE.id }));
      a.ws.send(JSON.stringify({ type: 'pickup_interact', pickupId: crateSE.id }));
      await sleep(300);

      const aPickups = a.messages.filter((m) => m.type === 'pickup' && m.kind === 'ammo');
      const bPickups = b.messages.filter((m) => m.type === 'pickup' && m.kind === 'ammo');
      assert.equal(aPickups.length + bPickups.length, 1, 'Exactly ONE player must win the concurrent crate race (no duplicates)');

      // Both players must observe crateSE active === false
      const stA = [...a.messages].reverse().find((m) => m.type === 'state');
      const stB = [...b.messages].reverse().find((m) => m.type === 'state');
      assert.equal(stA?.pickups?.find((p) => p.id === crateSE.id)?.active, false, 'Player A sees crate inactive');
      assert.equal(stB?.pickups?.find((p) => p.id === crateSE.id)?.active, false, 'Player B sees crate inactive');

      // Wait for configured respawn cooldown -> both players must observe crateSE active === true
      await sleep(950);
      a.clear();
      b.clear();
      const respawnA = await a.waitFor((m) => m.type === 'state' && m.pickups?.find((p) => p.id === crateSE.id)?.active === true);
      const respawnB = await b.waitFor((m) => m.type === 'state' && m.pickups?.find((p) => p.id === crateSE.id)?.active === true);
      assert.ok(respawnA && respawnB, 'Both players observe consistent crate respawn');
      console.log('  PASS: Concurrent race prevented duplicates; both clients synced inactive -> respawned active');
    } finally {
      a.close();
      b.close();
    }

    console.log('\n=== 5. Desktop & Mobile UI, 3D Crate Visuals & Audio Wiring Guards ===');
    const htmlSrc = fs.readFileSync(path.join(REPO, 'public', 'index.html'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(REPO, 'public', 'style.css'), 'utf8');
    const hudSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'hud.js'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'main.js'), 'utf8');
    const arenaViewSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'arena-view.js'), 'utf8');
    const audioSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'audio.js'), 'utf8');

    assert.ok(htmlSrc.includes('id="ammo-pickup-prompt"'), 'index.html has ammo-pickup-prompt');
    assert.ok(cssSrc.includes('#ammo-pickup-prompt'), 'style.css styles ammo-pickup-prompt');
    assert.ok(hudSrc.includes('setAmmoPickupPrompt('), 'hud.js exposes setAmmoPickupPrompt');
    assert.ok(mainSrc.includes("type: 'pickup_interact'"), 'main.js sends pickup_interact');
    assert.ok(mainSrc.includes("e.code === 'KeyE' && !e.repeat && nearbyAmmoPickup"), 'main.js supports desktop KeyE interact');
    assert.ok(mainSrc.includes("hud.el.ammoPickupPrompt.addEventListener('touchstart'"), 'main.js supports mobile tap interact');
    assert.ok(arenaViewSrc.includes("pk.type === 'ammo'"), 'arena-view.js renders dedicated 3D ammo crates');
    assert.ok(audioSrc.includes("kind === 'ammo'"), 'audio.js provides distinct ammo pickup audio');
    console.log('  PASS: Desktop [E], mobile tap prompt, 3D ammo crate, and audio feedback wiring verified');

    console.log('\nALL AMMO PICKUP SYSTEM CHECKS PASSED.');
  } finally {
    srv.kill();
    await sleep(250);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
