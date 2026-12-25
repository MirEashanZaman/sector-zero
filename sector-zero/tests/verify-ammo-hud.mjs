import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PORT = 3481;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectClient() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const messages = [];
    const waiters = [];
    let welcome = null;
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('WS welcome timeout')); }, 6000);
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-p6-ammo-'));
  const srv = spawn(process.execPath, ['server/server.js'], {
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDir, DATABASE_URL: '', TRUST_PROXY: '0', RENDER: '' },
    stdio: 'ignore',
  });

  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(`${BASE_URL}/api/leaderboard`)).ok) { up = true; break; } } catch {}
      await sleep(120);
    }
    assert.ok(up, 'Isolated Phase 6 ammo server failed to start');

    console.log('=== 1. Server-Authoritative Ammo Decrement, Reserve & Persistence Across All 8 Weapons ===');
    const c = await connectClient();
    try {
      c.ws.send(JSON.stringify({ type: 'join', name: 'AMMO_QA', roomCode: 'AMMO1', mapId: 'compound', mode: 'tdm', botCount: 0 }));
      const st = await c.waitFor((m) => m.type === 'state' && m.players.some((p) => p.id === c.id));
      const me = st.players.find((p) => p.id === c.id);

      const expectedAfterOne = {};
      for (const wid of WEAPON_ORDER) {
        const w = WEAPONS[wid];
        const initMag = w.magSize;
        const initReserve = w.magSize * 4;
        await sleep(Math.ceil((1000 / w.fireRate) * 0.85) + 40);
        c.clear();
        c.ws.send(JSON.stringify({
          type: 'fire',
          weapon: wid,
          origin: [me.x, me.y + 1.5, me.z],
          dir: [0, 0, -1],
          latencyMs: 0,
        }));
        const sync1 = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === wid);
        assert.equal(sync1.ammo, initMag - 1, `${wid}: firing 1 shot must decrement mag ${initMag} -> ${initMag - 1}`);
        assert.equal(sync1.reserve, initReserve, `${wid}: firing 1 shot must preserve reserve ${initReserve}`);
        expectedAfterOne[wid] = { ammo: sync1.ammo, reserve: sync1.reserve };
      }

      // Switch back to pulse and fire 1 more shot -> must decrement from magSize-1 to magSize-2 (weapon persistence)
      await sleep(180);
      c.clear();
      c.ws.send(JSON.stringify({
        type: 'fire',
        weapon: 'pulse',
        origin: [me.x, me.y + 1.5, me.z],
        dir: [0, 0, -1],
        latencyMs: 0,
      }));
      const pulsePersist = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'pulse');
      assert.equal(pulsePersist.ammo, WEAPONS.pulse.magSize - 2, 'pulse must persist reduced ammo after switching weapons');
      assert.equal(pulsePersist.reserve, WEAPONS.pulse.magSize * 4);
      console.log('  PASS: All 8 weapons decremented authoritatively and persisted ammo across switches');

      console.log('\n=== 2. Interrupted Reload Rejection & Reload Completion Reserve Consumption ===');
      // Cancel reload on pulse immediately -> must NOT grant ammo or consume reserve
      c.clear();
      c.ws.send(JSON.stringify({ type: 'reload', weapon: 'pulse' }));
      await sleep(80);
      c.ws.send(JSON.stringify({ type: 'cancel_reload' }));
      const cancelSync = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'pulse');
      assert.equal(cancelSync.ammo, WEAPONS.pulse.magSize - 2, 'Interrupted reload must not grant ammo');
      assert.equal(cancelSync.reserve, WEAPONS.pulse.magSize * 4, 'Interrupted reload must not consume reserve');

      // Complete reload on pistol (short reloadTime: 1.05s * 0.85 = 893ms)
      c.clear();
      c.ws.send(JSON.stringify({ type: 'reload', weapon: 'pistol' }));
      const doneSync = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'pistol', 3000);
      assert.equal(doneSync.ammo, WEAPONS.pistol.magSize, 'Completed reload must refill magazine');
      assert.equal(doneSync.reserve, WEAPONS.pistol.magSize * 4 - 1, 'Completed reload must subtract exact bullets loaded from reserve');

      // Reloading at full magazine must not duplicate or consume reserve
      c.clear();
      c.ws.send(JSON.stringify({ type: 'reload', weapon: 'pistol' }));
      const fullSync = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'pistol');
      assert.equal(fullSync.ammo, WEAPONS.pistol.magSize);
      assert.equal(fullSync.reserve, WEAPONS.pistol.magSize * 4 - 1, 'Full-mag reload must not consume reserve');
      console.log('  PASS: Interrupted reload, completed reload reserve math, and full-mag guard verified');

      console.log('\n=== 3. Empty Magazine Floor (Never Negative) ===');
      // Drain rail (magSize=6, already fired 1 -> 5 shots left)
      const railGap = Math.ceil((1000 / WEAPONS.rail.fireRate) * 0.85) + 40;
      for (let i = 0; i < 6; i++) {
        c.clear();
        c.ws.send(JSON.stringify({
          type: 'fire',
          weapon: 'rail',
          origin: [me.x, me.y + 1.5, me.z],
          dir: [0, 0, -1],
          latencyMs: 0,
        }));
        const rs = await c.waitFor((m) => m.type === 'ammo_sync' && m.weapon === 'rail');
        assert.ok(rs.ammo >= 0, 'Ammo must never become negative');
        if (i < 5) await sleep(railGap);
      }
      const lastRail = [...c.messages].reverse().find((m) => m.type === 'ammo_sync' && m.weapon === 'rail');
      assert.equal(lastRail.ammo, 0, 'Drained rail magazine must stop cleanly at 0');
      console.log('  PASS: Empty magazine clamps at 0 and rejects further shots cleanly');
    } finally {
      c.close();
    }

    console.log('\n=== 4. Client HUD, Main & Viewmodel Firing-Path Guards ===');
    const hudSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'hud.js'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'main.js'), 'utf8');
    const vmSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'viewmodel.js'), 'utf8');
    assert.ok(hudSrc.includes('setWeapon(weapon, ammo, reserve = null)'), 'hud.js must accept reserve ammo');
    assert.ok(hudSrc.includes('safeReserve !== this._last.reserve'), 'hud.js must track reserve changes');
    assert.ok(mainSrc.includes('reserveAmmo:'), 'main.js must track per-weapon reserveAmmo');
    assert.ok(mainSrc.includes("wsSend({ type: 'cancel_reload' })"), 'main.js must cancel server reload on weapon switch');
    assert.ok(mainSrc.includes('hud.setWeapon(getActiveWeapon(player.weaponId), player.ammo[player.weaponId], player.reserveAmmo[player.weaponId]);'), 'ammo_sync must immediately update HUD');
    assert.ok(vmSrc.includes('let lastAdsBlend = 0;'), 'viewmodel.js must declare closure-scoped lastAdsBlend');
    assert.ok(!/triggerShot\([^)]*\)\s*\{[\s\S]{0,220}\badsBlend\b/.test(vmSrc), 'viewmodel.triggerShot must not reference out-of-scope adsBlend');
    const { FireClock } = await import('../shared/weapons.js');
    const fc = new FireClock();
    let shots = 0;
    let mag = WEAPONS.pulse.magSize;
    mag = fc.step(1.0, true, mag, WEAPONS.pulse.fireRate, () => { shots += 1; });
    assert.equal(shots, 1, 'FireClock fires 1 shot on initial trigger press');
    assert.equal(mag, WEAPONS.pulse.magSize - 1, 'FireClock decrements magazine by 1 on initial shot');
    console.log('  PASS: HUD reserve rendering, main.js ammo_sync, and viewmodel.triggerShot firing path verified');

    console.log('\nALL PHASE 6 AMMUNITION HUD & RELOAD SYNC CHECKS PASSED.');
  } finally {
    srv.kill();
    await sleep(250);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((e) => { console.error('FAILED:', e); process.exit(1); });
