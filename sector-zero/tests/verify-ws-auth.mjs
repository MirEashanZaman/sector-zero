import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const REPO = path.resolve(import.meta.dirname, '..');

function connectClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const messages = [];
    const waiters = [];
    let welcome = null;
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('WS welcome timeout'));
    }, 6000);

    ws.on('message', (raw) => {
      if (typeof raw !== 'string' && !Buffer.isBuffer(raw)) return;
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      messages.push(msg);
      if (msg.type === 'welcome' && !welcome) {
        welcome = msg;
        clearTimeout(timer);
        resolve({
          ws,
          id: msg.id,
          name: msg.name,
          messages,
          waitFor(predicate, timeoutMs = 4000) {
            const existing = messages.find(predicate);
            if (existing) return Promise.resolve(existing);
            return new Promise((res, rej) => {
              const t = setTimeout(() => rej(new Error('waitFor timeout')), timeoutMs);
              waiters.push({ predicate, res, t });
            });
          },
          clearMessages() {
            messages.length = 0;
          },
          close() {
            try { ws.close(); } catch {}
          },
        });
      }
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(msg)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.t);
          w.res(msg);
        }
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function startIsolatedServer(port, extraEnv = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-p106a-auth-'));
  const srv = spawn(process.execPath, ['server/server.js'], {
    cwd: REPO,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      DATABASE_URL: '',
      TRUST_PROXY: '0',
      RENDER: '',
      ...extraEnv,
    },
    stdio: 'ignore',
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`${baseUrl}/api/leaderboard`)).ok) {
        up = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(up, `Isolated auth test server failed to start on port ${port}`);
  return {
    baseUrl,
    wsUrl,
    async stop() {
      srv.kill();
      await new Promise((r) => setTimeout(r, 250));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function run() {
  const mainSrv = await startIsolatedServer(3397);
  try {
    const { baseUrl: BASE_URL, wsUrl: WS_URL } = mainSrv;

    console.log('=== 1. HTTP PIN Login & Token Issuance ===');
    const reg1 = await (
      await fetch(`${BASE_URL}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: 'VIP_PROTECTED', pin: '4321' }),
      })
    ).json();
    assert.equal(reg1.ok, true);
    assert.equal(typeof reg1.authToken, 'string');
    assert.equal(reg1.authToken.length, 48);
    assert.equal('salt' in reg1.profile, false);
    assert.equal('pinHash' in reg1.profile, false);

    const reg2 = await (
      await fetch(`${BASE_URL}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: 'OTHER_VIP', pin: '9988' }),
      })
    ).json();
    assert.equal(reg2.ok, true);

    const badLoginRes = await fetch(`${BASE_URL}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callsign: 'VIP_PROTECTED', pin: '0000' }),
    });
    assert.equal(badLoginRes.status, 401);
    const badLogin = await badLoginRes.json();
    assert.equal(badLogin.ok, false);
    assert.equal(badLogin.authToken, undefined);
    console.log('  PASS: HTTP PIN login, token issuance, and secret non-exposure verified');

    console.log('\n=== 2. Protected Callsign Impersonation & Invalid Auth Rejection ===');
    const attacker = await connectClient(WS_URL);
    try {
      attacker.clearMessages();
      attacker.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        roomCode: 'AUTHR1',
        botCount: 0,
        skinId: 'obsidian',
      }));
      const rej1 = await attacker.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rej1.code, 'AUTH_REQUIRED');

      attacker.clearMessages();
      attacker.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        pin: '0000',
        roomCode: 'AUTHR1',
        botCount: 0,
      }));
      const rej2 = await attacker.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rej2.code, 'AUTH_REQUIRED');

      attacker.clearMessages();
      attacker.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        authToken: 'a'.repeat(48),
        roomCode: 'AUTHR1',
        botCount: 0,
      }));
      const rej3 = await attacker.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rej3.code, 'AUTH_REQUIRED');

      attacker.clearMessages();
      attacker.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        authToken: reg2.authToken,
        roomCode: 'AUTHR1',
        botCount: 0,
      }));
      const rej4 = await attacker.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rej4.code, 'AUTH_REQUIRED');

      const lbAfterAttack = await (await fetch(`${BASE_URL}/api/leaderboard?limit=20`)).json();
      const victimRow = lbAfterAttack.leaderboard.find((p) => p.callsign === 'VIP_PROTECTED');
      assert.ok(victimRow);
      assert.equal(victimRow.skinId, 'standard');
    } finally {
      attacker.close();
    }
    console.log('  PASS: Impersonation, wrong PIN, forged token, and cross-account token all rejected');

    console.log('\n=== 3. Protected Default PILOT-N Omitted-Name Bypass & set_cosmetics Guard ===');
    const probe = await connectClient(WS_URL);
    const probeNum = Number(String(probe.name || '').replace('PILOT-', ''));
    probe.close();
    assert.ok(Number.isInteger(probeNum) && probeNum > 0, `Unexpected default name ${probe.name}`);
    const nextDefaultName = `PILOT-${probeNum + 1}`;
    const regDefault = await (
      await fetch(`${BASE_URL}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: nextDefaultName, pin: '7777' }),
      })
    ).json();
    assert.equal(regDefault.ok, true);

    const omittedNameClient = await connectClient(WS_URL);
    try {
      assert.equal(omittedNameClient.name, nextDefaultName, 'Expected next connection to receive protected default name');
      omittedNameClient.clearMessages();
      omittedNameClient.ws.send(JSON.stringify({ type: 'join', roomCode: 'AUTHR3', botCount: 0 }));
      const rejOmitted = await omittedNameClient.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rejOmitted.code, 'AUTH_REQUIRED', 'Omitting msg.name on PIN-protected default PILOT-N must be rejected');

      omittedNameClient.ws.send(JSON.stringify({ type: 'set_cosmetics', skinId: 'obsidian', camoId: 'gold' }));
      await new Promise((r) => setTimeout(r, 150));
      const profAfterCosm = await (await fetch(`${BASE_URL}/api/profile/${nextDefaultName}`)).json();
      assert.equal(profAfterCosm.profile.skinId, 'standard', 'Unauthenticated set_cosmetics must not mutate protected profile');
      assert.equal(profAfterCosm.profile.camoId, 'matte_black');
    } finally {
      omittedNameClient.close();
    }
    console.log(`  PASS: Omitted msg.name on protected ${nextDefaultName} and unauthorized set_cosmetics rejected`);

    console.log('\n=== 4. Valid Auth, Account Switching Guard, Guest Join, Team Balancing & Forged XP ===');
    const c1 = await connectClient(WS_URL);
    const c2 = await connectClient(WS_URL);
    const guest = await connectClient(WS_URL);
    try {
      c1.clearMessages();
      c1.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        authToken: reg1.authToken,
        roomCode: 'AUTHR2',
        mode: 'tdm',
        mapId: 'compound',
        botCount: 0,
        xp: 999999,
      }));
      const p1 = await c1.waitFor((m) => m.type === 'profile_update');
      assert.equal(p1.profile.callsign, 'VIP_PROTECTED');
      assert.equal(p1.profile.xp, 0);

      c1.clearMessages();
      c1.ws.send(JSON.stringify({
        type: 'join',
        name: 'OTHER_VIP',
        roomCode: 'AUTHR2',
        botCount: 0,
      }));
      const rejSwitch = await c1.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rejSwitch.code, 'AUTH_REQUIRED', 'Switching from one protected account to another without credentials must fail');

      c1.clearMessages();
      c1.ws.send(JSON.stringify({
        type: 'join',
        name: 'VIP_PROTECTED',
        authToken: reg1.authToken,
        roomCode: 'AUTHR2',
        botCount: 0,
      }));
      await c1.waitFor((m) => m.type === 'profile_update');

      c2.clearMessages();
      c2.ws.send(JSON.stringify({
        type: 'join',
        name: 'OTHER_VIP',
        pin: '9988',
        roomCode: 'AUTHR2',
        mode: 'tdm',
        mapId: 'compound',
        botCount: 0,
      }));
      const p2 = await c2.waitFor((m) => m.type === 'profile_update');
      assert.equal(p2.profile.callsign, 'OTHER_VIP');

      guest.clearMessages();
      guest.ws.send(JSON.stringify({
        type: 'join',
        name: 'GUEST_PILOT',
        roomCode: 'AUTHR2',
        mode: 'tdm',
        mapId: 'compound',
        botCount: 0,
      }));
      const p3 = await guest.waitFor((m) => m.type === 'profile_update');
      assert.equal(p3.profile.callsign, 'GUEST_PILOT');

      const st = await c1.waitFor(
        (m) => m.type === 'state' && Array.isArray(m.players) && m.players.filter((x) => !x.isBot).length >= 3
      );
      const humans = st.players.filter((x) => !x.isBot);
      const alpha = humans.filter((x) => x.team === 'alpha').length;
      const bravo = humans.filter((x) => x.team === 'bravo').length;
      assert.ok(Math.abs(alpha - bravo) <= 1, `Expected balanced teams, got ${alpha}v${bravo}`);

      console.log('\n=== 5. Duplicate Matchmaking, Reconnect, Client Cleanup & API Privacy ===');
      c1.clearMessages();
      c1.ws.send(JSON.stringify({ type: 'quickplay_join', mode: 'tdm', mapId: 'compound' }));
      c1.ws.send(JSON.stringify({ type: 'quickplay_join', mode: 'tdm', mapId: 'compound' }));
      const qp1 = await c1.waitFor((m) => m.type === 'matchmaking_status' && m.state === 'match_found');
      assert.ok(qp1.roomCode);
      c1.clearMessages();
      c1.ws.send(JSON.stringify({ type: 'quickplay_cancel' }));
      const qpCancel = await c1.waitFor((m) => m.type === 'matchmaking_status' && m.state === 'cancelled');
      assert.equal(qpCancel.state, 'cancelled');

      c1.close();
      await new Promise((r) => setTimeout(r, 150));
      const c1Reconn = await connectClient(WS_URL);
      try {
        c1Reconn.clearMessages();
        c1Reconn.ws.send(JSON.stringify({
          type: 'join',
          name: 'VIP_PROTECTED',
          authToken: reg1.authToken,
          roomCode: 'AUTHR2',
          botCount: 0,
        }));
        const pReconn = await c1Reconn.waitFor((m) => m.type === 'profile_update');
        assert.equal(pReconn.profile.callsign, 'VIP_PROTECTED');
      } finally {
        c1Reconn.close();
      }

      const mainJs = fs.readFileSync(path.join(REPO, 'public', 'js', 'main.js'), 'utf8');
      assert.ok(mainJs.includes("msg.type === 'join_rejected'"), 'Client must handle join_rejected');
      assert.ok(mainJs.includes('lastJoinPayload = null;'), 'Client must clear lastJoinPayload on join_rejected');
      assert.ok(mainJs.includes("sound.setMusicMode('lobby');"), 'Client must restore lobby music on join_rejected');

      const histRes = await fetch(`${BASE_URL}/api/profile/VIP_PROTECTED/matches?limit=5&offset=0`);
      assert.equal(histRes.status, 200);
      const histJson = await histRes.json();
      assert.equal(histJson.ok, true);
      const rawText = JSON.stringify({ histJson, lb: await (await fetch(`${BASE_URL}/api/leaderboard`)).json() });
      assert.equal(rawText.includes('pinHash'), false);
      assert.equal(rawText.includes('authToken'), false);
      assert.equal(rawText.includes('4321'), false);
      console.log('  PASS: Account switching, team balance, reconnect, client cleanup, and API privacy verified');
    } finally {
      c1.close();
      c2.close();
      guest.close();
    }
  } finally {
    await mainSrv.stop();
  }

  console.log('\n=== 6. HTTP & Cross-Connection WS Rate Limiting, IP+Callsign Caps, Expiry & Post-Window Guest Recovery ===');
  const rlSrv = await startIsolatedServer(3398, {
    WS_AUTH_TOKEN_TTL_MS: '180',
    AUTH_RATE_WINDOW_MS: '450',
    AUTH_IP_CALLSIGN_MAX: '3',
    AUTH_IP_MAX: '5',
  });
  try {
    const { baseUrl, wsUrl } = rlSrv;

    const regA = await (
      await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: 'RL_ALPHA', pin: '1111' }),
      })
    ).json();
    assert.equal(regA.ok, true);
    const expiredToken = regA.authToken;

    const regB = await (
      await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: 'RL_BRAVO', pin: '2222' }),
      })
    ).json();
    assert.equal(regB.ok, true);

    await new Promise((r) => setTimeout(r, 240));
    const expClient = await connectClient(wsUrl);
    try {
      expClient.clearMessages();
      expClient.ws.send(JSON.stringify({
        type: 'join',
        name: 'RL_ALPHA',
        authToken: expiredToken,
        roomCode: 'RLR1',
        botCount: 0,
      }));
      const rejExp = await expClient.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rejExp.code, 'AUTH_REQUIRED', 'Expired authToken must be rejected');
    } finally {
      expClient.close();
    }

    for (let i = 0; i < 2; i++) {
      const wsAttempt = await connectClient(wsUrl);
      try {
        wsAttempt.clearMessages();
        wsAttempt.ws.send(JSON.stringify({
          type: 'join',
          name: 'RL_ALPHA',
          pin: '9999',
          roomCode: 'RLR1',
          botCount: 0,
        }));
        const rej = await wsAttempt.waitFor((m) => m.type === 'join_rejected');
        assert.equal(rej.code, 'AUTH_REQUIRED');
      } finally {
        wsAttempt.close();
      }
    }

    const blockedWs = await connectClient(wsUrl);
    try {
      blockedWs.clearMessages();
      blockedWs.ws.send(JSON.stringify({
        type: 'join',
        name: 'RL_ALPHA',
        pin: '1111',
        roomCode: 'RLR1',
        botCount: 0,
      }));
      const rejRl = await blockedWs.waitFor((m) => m.type === 'join_rejected');
      assert.equal(rejRl.code, 'AUTH_RATE_LIMITED', 'Fresh WS reconnect from same IP must hit IP+callsign rate limit');
    } finally {
      blockedWs.close();
    }

    const httpRl1 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.99',
        'True-Client-IP': '203.0.113.98',
      },
      body: JSON.stringify({ callsign: 'RL_ALPHA', pin: '1111' }),
    });
    assert.equal(httpRl1.status, 429, 'Spoofed X-Forwarded-For and True-Client-IP must not bypass HTTP 429 without TRUST_PROXY');

    const bravoOk = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callsign: 'RL_BRAVO', pin: '2222' }),
    });
    assert.equal(bravoOk.status, 200, 'IP+callsign limit on RL_ALPHA must not prematurely block RL_BRAVO before IP cap');

    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign: 'RL_BRAVO', pin: '0000' }),
      });
      assert.equal(r.status, 401);
    }

    const ipCapRes = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callsign: 'RL_BRAVO', pin: '2222' }),
    });
    assert.equal(ipCapRes.status, 429, 'IP-wide failure cap must return HTTP 429 across callsigns');

    await new Promise((r) => setTimeout(r, 520));
    const guestLogin = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callsign: 'POST_RL_GUEST' }),
    });
    assert.equal(guestLogin.status, 200, 'Legitimate guest login must succeed after rate-limit window expires');
    const guestWs = await connectClient(wsUrl);
    try {
      guestWs.clearMessages();
      guestWs.ws.send(JSON.stringify({
        type: 'join',
        name: 'POST_RL_GUEST',
        roomCode: 'RLR2',
        botCount: 0,
      }));
      const gp = await guestWs.waitFor((m) => m.type === 'profile_update');
      assert.equal(gp.profile.callsign, 'POST_RL_GUEST');
    } finally {
      guestWs.close();
    }
    console.log('  PASS: Expired token rejection, cross-WS IP+callsign/IP rate limits, XFF immunity, HTTP 429, and post-window guest recovery verified');
  } finally {
    await rlSrv.stop();
  }

  console.log('\n=== 7. Trusted-Proxy Multi-Hop, IPv4-Mapped/Mixed-Case IPv6 & Fail-Closed Rate-Limit Cap ===');
  const proxySrv = await startIsolatedServer(3399, {
    TRUST_PROXY: '1',
    TRUST_PROXY_HOPS: '2',
    AUTH_RATE_WINDOW_MS: '450',
    AUTH_IP_CALLSIGN_MAX: '2',
    AUTH_IP_MAX: '4',
    RATE_LIMIT_MAX_ENTRIES: '8',
  });
  try {
    const { baseUrl, wsUrl } = proxySrv;

    const pReg = await (
      await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.1' },
        body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '5555' }),
      })
    ).json();
    assert.equal(pReg.ok, true);

    const hop1 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.1, 198.51.100.10, 10.0.0.2' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(hop1.status, 401);
    const hop2 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.2, 198.51.100.10, 10.0.0.3' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(hop2.status, 401);
    const hop3 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.3, 198.51.100.10, 10.0.0.4' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '5555' }),
    });
    assert.equal(hop3.status, 429, 'Spoofed leftmost XFF must not bypass trusted-proxy multi-hop rate limit');

    const map1 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '::FFFF:198.51.100.77', 'X-Forwarded-For': '203.0.113.50' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(map1.status, 401);
    const map2 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.77', 'X-Forwarded-For': '203.0.113.51' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(map2.status, 401);
    const map3 = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '::ffff:198.51.100.77' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '5555' }),
    });
    assert.equal(map3.status, 429, 'IPv4-mapped IPv6 and IPv4 must share identical rate-limit bucket');

    const v6a = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '2001:DB8:0:1::1' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(v6a.status, 401);
    const v6b = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '2001:0db8:0000:0001::99' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(v6b.status, 401);
    const v6c = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '2001:db8:0:1::1' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '5555' }),
    });
    assert.equal(v6c.status, 429, 'Mixed-case and /64-equivalent IPv6 addresses must share rate-limit bucket');

    const extraFail = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.90' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '0000' }),
    });
    assert.equal(extraFail.status, 401);

    const capBlocked = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.91' },
      body: JSON.stringify({ callsign: 'PROXY_VIP', pin: '5555' }),
    });
    assert.equal(capBlocked.status, 429, 'Exhausted active rate-limit table must fail closed with HTTP 429');

    await new Promise((r) => setTimeout(r, 520));
    const postCapGuest = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.92' },
      body: JSON.stringify({ callsign: 'CAP_GUEST_OK' }),
    });
    assert.equal(postCapGuest.status, 200, 'Expired rate-limit entries must prune and allow legitimate guest login');
    const gWs = await connectClient(wsUrl);
    try {
      gWs.clearMessages();
      gWs.ws.send(JSON.stringify({ type: 'join', name: 'CAP_GUEST_OK', roomCode: 'CAPR1', botCount: 0 }));
      const gp = await gWs.waitFor((m) => m.type === 'profile_update');
      assert.equal(gp.profile.callsign, 'CAP_GUEST_OK');
    } finally {
      gWs.close();
    }
    console.log('  PASS: Trusted-proxy multi-hop XFF, True-Client-IP, IPv4-mapped/mixed-case IPv6, and fail-closed cap verified');
  } finally {
    await proxySrv.stop();
  }

  console.log('\n=== 8. /api/profile/hud PIN Rate Limiting & /api/report Hardening ===');
  const httpHardSrv = await startIsolatedServer(3400, {
    TRUST_PROXY: '1',
    AUTH_RATE_WINDOW_MS: '60000',
    AUTH_IP_CALLSIGN_MAX: '2',
    AUTH_IP_MAX: '6',
    REPORT_RATE_WINDOW_MS: '60000',
    REPORT_IP_MAX: '2',
  });
  try {
    const { baseUrl } = httpHardSrv;
    const validHud = { 'touch-fire': { x: 82, y: 74, scale: 1.1, opacity: 0.9 } };

    const hudReg = await (
      await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.200' },
        body: JSON.stringify({ callsign: 'HUD_VIP', pin: '2468' }),
      })
    ).json();
    assert.equal(hudReg.ok, true);

    const hudOkPin = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.200' },
      body: JSON.stringify({ callsign: 'HUD_VIP', pin: '2468', hudLayout: validHud }),
    });
    assert.equal(hudOkPin.status, 200, 'Correct PIN on /api/profile/hud must succeed');
    const hudOkJson = await hudOkPin.json();
    assert.equal(hudOkJson.ok, true);
    assert.equal(hudOkJson.profile.hudLayout['touch-fire'].x, 82);
    assert.equal('pinHash' in hudOkJson.profile, false);
    assert.equal('salt' in hudOkJson.profile, false);

    const hudOkTok = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.200' },
      body: JSON.stringify({
        callsign: 'hud_vip',
        authToken: hudReg.authToken,
        hudLayout: { 'touch-fire': { x: 75, y: 70, scale: 1, opacity: 0.85 } },
      }),
    });
    assert.equal(hudOkTok.status, 200, 'Valid authToken on /api/profile/hud must succeed');

    const hudBad1 = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.201' },
      body: JSON.stringify({ callsign: '  hud_vip ', pin: '0000', hudLayout: validHud }),
    });
    assert.equal(hudBad1.status, 401, 'Wrong PIN on /api/profile/hud must return 401');

    const hudBad2 = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.201' },
      body: JSON.stringify({ callsign: 'HUD_VIP!!!', pin: '1111', hudLayout: validHud }),
    });
    assert.equal(hudBad2.status, 401);

    const hudRl = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.201' },
      body: JSON.stringify({ callsign: 'HUD_VIP', pin: '2468', hudLayout: validHud }),
    });
    assert.equal(hudRl.status, 429, 'Callsign normalization variants must share rate-limit bucket and return 429');

    const loginSharedRl = await fetch(`${baseUrl}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.201' },
      body: JSON.stringify({ callsign: 'HUD_VIP', pin: '2468' }),
    });
    assert.equal(loginSharedRl.status, 429, 'Failed /api/profile/hud PIN attempts must share rate-limit bucket with /api/profile/login');

    const otherHudReg = await (
      await fetch(`${baseUrl}/api/profile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.202' },
        body: JSON.stringify({ callsign: 'OTHER_HUD_VIP', pin: '9753' }),
      })
    ).json();
    assert.equal(otherHudReg.ok, true);

    const crossTokRes = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.202' },
      body: JSON.stringify({ callsign: 'HUD_VIP', authToken: otherHudReg.authToken, hudLayout: validHud }),
    });
    assert.equal(crossTokRes.status, 401, 'Cross-player authToken must be rejected with 401 on /api/profile/hud');

    const forgedTokRes = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.202' },
      body: JSON.stringify({ callsign: 'HUD_VIP', authToken: 'f'.repeat(48), hudLayout: validHud }),
    });
    assert.equal(forgedTokRes.status, 401, 'Forged authToken without valid PIN must be rejected with 401');

    const crossRlRes = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.202' },
      body: JSON.stringify({ callsign: 'HUD_VIP', pin: '2468', hudLayout: validHud }),
    });
    assert.equal(crossRlRes.status, 429, 'Cross-player and forged token failures must be recorded in shared rate limit');

    const guestHudRes = await fetch(`${baseUrl}/api/profile/hud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.203' },
      body: JSON.stringify({ callsign: 'HUD_GUEST', hudLayout: validHud }),
    });
    assert.equal(guestHudRes.status, 200, 'Unprotected guest HUD layout save must succeed');
    const guestProf = await (await fetch(`${baseUrl}/api/profile/HUD_GUEST`)).json();
    assert.equal(guestProf.profile.hudLayout['touch-fire'].x, 82, 'Guest HUD layout must persist');

    for (const rawBody of ['null', '[]', '"str"', '123', 'true']) {
      const rNull = await fetch(`${baseUrl}/api/profile/hud`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.204' },
        body: rawBody,
      });
      assert.equal(rNull.status, 400, `Non-object JSON body (${rawBody}) must return clean 400 without crashing`);
    }

    const repBad = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.210' },
      body: JSON.stringify({ reporter: 'REP1', target: '', reason: 'spam' }),
    });
    assert.equal(repBad.status, 400, 'Empty report target must be rejected with 400');

    const repBadType = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.210' },
      body: JSON.stringify({ reporter: ['bad'], target: 'HUD_VIP', reason: 'aimbot' }),
    });
    assert.equal(repBadType.status, 400, 'Non-string reporter field must be rejected with 400');

    const repRl1 = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.210' },
      body: JSON.stringify({ reporter: 'REP1', target: 'HUD_VIP', reason: 'aimbot' }),
    });
    assert.equal(repRl1.status, 429, 'Excessive /api/report submissions from same IP must return 429');

    const repPunct = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.212' },
      body: JSON.stringify({ reporter: 'REP2', target: '!!!', reason: 'spam' }),
    });
    assert.equal(repPunct.status, 400, 'Punctuation-only report target must return 400');

    const repEmoji = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.212' },
      body: JSON.stringify({ reporter: 'REP2', target: '🔥🎯', reason: 'spam' }),
    });
    assert.equal(repEmoji.status, 400, 'Emoji-only report target must return 400');

    const repOkOtherIp = await fetch(`${baseUrl}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'True-Client-IP': '198.51.100.211' },
      body: JSON.stringify({ reporter: 'LEGIT_REP', target: '  hud_vip  ', reason: 'unsporting' }),
    });
    assert.equal(repOkOtherIp.status, 200, 'Independent IP bucket must allow legitimate normalized report submission');
    const repOkJson = await repOkOtherIp.json();
    assert.equal(repOkJson.ok, true);
    assert.equal(repOkJson.target, 'HUD_VIP');
    assert.equal(repOkJson.reports, 1);
    console.log('  PASS: /api/profile/hud PIN/token/cross-player/guest + JSON safety and /api/report validation/throttling verified');
  } finally {
    await httpHardSrv.stop();
  }

  console.log('\n=== 9. HSTS Production-Only Security Header ===');
  const devHdrSrv = await startIsolatedServer(3401, { NODE_ENV: '', RENDER: '' });
  try {
    const devHome = await fetch(`${devHdrSrv.baseUrl}/`);
    const devLb = await fetch(`${devHdrSrv.baseUrl}/api/leaderboard`);
    assert.equal(devHome.status, 200);
    assert.equal(devLb.status, 200);
    assert.equal(devHome.headers.get('strict-transport-security'), null, 'HSTS must be absent in local dev mode');
    assert.equal(devLb.headers.get('strict-transport-security'), null, 'HSTS must be absent on API in local dev mode');
    assert.equal(devHome.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(devHome.headers.get('x-frame-options'), 'DENY');
    assert.equal(devHome.headers.get('referrer-policy'), 'no-referrer');
  } finally {
    await devHdrSrv.stop();
  }

  const prodHdrSrv = await startIsolatedServer(3402, { NODE_ENV: 'production', RENDER: '' });
  try {
    const prodHome = await fetch(`${prodHdrSrv.baseUrl}/`);
    const prodLb = await fetch(`${prodHdrSrv.baseUrl}/api/leaderboard`);
    assert.equal(prodHome.status, 200);
    assert.equal(prodLb.status, 200);
    assert.equal(prodHome.headers.get('strict-transport-security'), 'max-age=31536000');
    assert.equal(prodLb.headers.get('strict-transport-security'), 'max-age=31536000');
    assert.equal(prodHome.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(prodHome.headers.get('x-frame-options'), 'DENY');
    assert.equal(prodHome.headers.get('referrer-policy'), 'no-referrer');
  } finally {
    await prodHdrSrv.stop();
  }

  const renderHdrSrv = await startIsolatedServer(3403, { NODE_ENV: '', RENDER: 'true' });
  try {
    const renderHome = await fetch(`${renderHdrSrv.baseUrl}/`);
    assert.equal(renderHome.status, 200);
    assert.equal(renderHome.headers.get('strict-transport-security'), 'max-age=31536000');
  } finally {
    await renderHdrSrv.stop();
  }
  console.log('  PASS: HSTS present with exact max-age=31536000 in production/Render mode and absent in local dev');

  console.log('\nALL WEBSOCKET AUTHENTICATION HARDENING CHECKS PASSED.');
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
