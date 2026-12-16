import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from '../node_modules/ws/wrapper.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PORT = '3096';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const srv = spawn(process.execPath, ['server/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT, DATABASE_URL: '', MAX_KILLS: '999' },
  stdio: 'ignore',
});

await sleep(900);

function connectClient({ roomCode = 'PUBLIC', botCount = undefined, mapId = 'compound' } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    let lastState = null;
    let welcome = null;
    const timer = setTimeout(() => reject(new Error(`WS timeout for room ${roomCode}`)), 6000);
    ws.on('open', () => {
      const joinMsg = {
        type: 'join',
        roomCode,
        mapId,
        mode: 'tdm',
      };
      if (typeof botCount === 'number') joinMsg.botCount = botCount;
      ws.send(JSON.stringify(joinMsg));
    });
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'welcome') {
        welcome = msg;
      } else if (msg.type === 'state') {
        lastState = msg;
        if (welcome) {
          clearTimeout(timer);
          resolve({
            ws,
            id: welcome.id,
            getState: () => lastState,
            getBotIds: () =>
              (lastState?.players || [])
                .filter((p) => p.isBot || String(p.id).startsWith('bot_'))
                .map((p) => p.id)
                .sort(),
            send: (obj) => ws.send(JSON.stringify(obj)),
            close: () =>
              new Promise((done) => {
                if (ws.readyState === WebSocket.CLOSED) return done();
                ws.once('close', done);
                ws.close();
              }),
          });
        }
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function waitForState(client, predicate, timeoutMs = 2500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = client.getState();
    if (st && predicate(st, client.getBotIds())) return st;
    await sleep(60);
  }
  return client.getState();
}

try {
  console.log('=== Test A: PUBLIC Room Bot Creation ===');
  const cPub = await connectClient({ roomCode: 'PUBLIC', botCount: 6 });
  await waitForState(cPub, (st, ids) => st.botCount === 6 && ids.length === 6);
  const pubBotIds = cPub.getBotIds();
  assert.equal(cPub.getState().botCount, 6, 'PUBLIC must report 6 bots');
  assert.equal(pubBotIds.length, 6, 'PUBLIC client must see 6 bots');
  console.log(`  PASS: PUBLIC has 6 bots (${pubBotIds.join(', ')})`);

  console.log('\n=== Test B: Private Room Bot Creation & PUBLIC Isolation ===');
  const cPrivA = await connectClient({ roomCode: 'PRIVA', botCount: 6 });
  await waitForState(cPrivA, (st, ids) => st.botCount === 6 && ids.length === 6);
  await sleep(150);
  const privABotIds = cPrivA.getBotIds();
  const pubBotIdsAfterA = cPub.getBotIds();
  assert.equal(cPrivA.getState().botCount, 6, 'PRIVA must report 6 bots');
  assert.equal(privABotIds.length, 6, 'PRIVA must see 6 bots');
  assert.deepEqual(pubBotIdsAfterA, pubBotIds, 'PUBLIC bot set must be completely unchanged');
  for (const id of privABotIds) {
    assert.ok(!pubBotIdsAfterA.includes(id), `PRIVA bot ${id} leaked into PUBLIC`);
  }
  console.log(`  PASS: PRIVA has 6 isolated bots; PUBLIC retains its exact 6 bots`);

  console.log('\n=== Test C: Two Independent Private Rooms ===');
  const cPrivB = await connectClient({ roomCode: 'PRIVB', botCount: 4 });
  await waitForState(cPrivB, (st, ids) => st.botCount === 4 && ids.length === 4);
  await sleep(150);
  const privBBotIds = cPrivB.getBotIds();
  assert.equal(cPrivB.getState().botCount, 4, 'PRIVB must report 4 bots');
  assert.equal(privBBotIds.length, 4, 'PRIVB must see 4 bots');
  assert.deepEqual(cPrivA.getBotIds(), privABotIds, 'PRIVA bots must be unaffected by PRIVB');
  assert.deepEqual(cPub.getBotIds(), pubBotIds, 'PUBLIC bots must be unaffected by PRIVB');
  for (const id of privBBotIds) {
    assert.ok(!privABotIds.includes(id) && !pubBotIds.includes(id), `PRIVB bot ${id} leaked across rooms`);
  }
  console.log('  PASS: PUBLIC (6), PRIVA (6), PRIVB (4) completely isolated (16 total)');

  console.log('\n=== Test D: Private-Room Cleanup on Last Human Disconnect ===');
  const cPrivA2 = await connectClient({ roomCode: 'PRIVA' });
  await waitForState(cPrivA2, (st, ids) => st.botCount === 6 && ids.length === 6);
  await cPrivA.close();
  await sleep(200);
  assert.equal(cPrivA2.getState().botCount, 6, 'PRIVA must keep its 6 bots while second human remains');
  await cPrivA2.close();
  await sleep(250);
  // Re-join PRIVA without requesting bots -> must have 0 bots because previous bots were cleaned up
  const cPrivACheck = await connectClient({ roomCode: 'PRIVA' });
  await waitForState(cPrivACheck, (st) => st.botCount === 0);
  assert.equal(cPrivACheck.getState().botCount, 0, 'Empty private room bots must be removed on last disconnect');
  assert.equal(cPrivACheck.getBotIds().length, 0);
  assert.equal(cPub.getState().botCount, 6, 'PUBLIC bots must remain unaffected after PRIVA cleanup');
  assert.equal(cPrivB.getState().botCount, 4, 'PRIVB bots must remain unaffected after PRIVA cleanup');
  await cPrivACheck.close();
  console.log('  PASS: PRIVA bots persisted with 2nd human, cleaned up after last human left; PUBLIC & PRIVB intact');

  console.log('\n=== Test E: Room Isolation When Reducing Bot Count ===');
  cPrivB.send({ type: 'set_bots', botCount: 2 });
  await waitForState(cPrivB, (st, ids) => st.botCount === 2 && ids.length === 2);
  await sleep(150);
  assert.equal(cPrivB.getState().botCount, 2, 'PRIVB must reduce to 2 bots');
  assert.deepEqual(cPub.getBotIds(), pubBotIds, 'Reducing PRIVB must not remove any PUBLIC bots');
  console.log('  PASS: PRIVB reduced 4 -> 2 while PUBLIC kept all 6 bots');

  console.log('\n=== Test F: Global Safety Limit (MAX_TOTAL_BOTS = 16) ===');
  // Currently PUBLIC=6, PRIVB=2 (8 total). PRIVC requests 11 -> must be capped at 8 (total=16).
  const cPrivC = await connectClient({ roomCode: 'PRIVC', botCount: 11 });
  await waitForState(cPrivC, (st, ids) => st.botCount === 8 && ids.length === 8);
  assert.equal(cPrivC.getState().botCount, 8, 'PRIVC must be capped at remaining global budget (8)');
  const cPrivD = await connectClient({ roomCode: 'PRIVD', botCount: 4 });
  await sleep(200);
  assert.equal(cPrivD.getState().botCount, 0, 'PRIVD must receive 0 bots when global limit (16) is full');
  const totalF = cPub.getState().botCount + cPrivB.getState().botCount + cPrivC.getState().botCount + cPrivD.getState().botCount;
  assert.equal(totalF, 16, 'Global bot total must not exceed 16');
  console.log(`  PASS: Global cap enforced (PUBLIC=6, PRIVB=2, PRIVC=8, PRIVD=0 -> total=${totalF}/16)`);

  console.log('\n=== Test G: Repeated Identical Synchronization ===');
  const beforeRepeat = cPub.getBotIds();
  for (let i = 0; i < 5; i++) {
    cPub.send({ type: 'set_bots', botCount: 6 });
  }
  await sleep(250);
  assert.deepEqual(cPub.getBotIds(), beforeRepeat, 'Repeated identical set_bots must not create duplicate bots');
  assert.equal(cPub.getState().botCount, 6);
  console.log('  PASS: 5 repeated identical set_bots calls produced 0 duplicate bots');

  console.log('\n=== Test H: Concurrent Overlapping Synchronization Requests ===');
  // Fire overlapping bursts across 4 rooms simultaneously
  cPub.send({ type: 'set_bots', botCount: 5 });
  cPrivB.send({ type: 'set_bots', botCount: 5 });
  cPrivC.send({ type: 'set_bots', botCount: 5 });
  cPrivD.send({ type: 'set_bots', botCount: 5 });
  cPrivB.send({ type: 'set_bots', botCount: 4 });
  cPrivD.send({ type: 'set_bots', botCount: 6 });
  await sleep(300);
  const totalH =
    cPub.getState().botCount +
    cPrivB.getState().botCount +
    cPrivC.getState().botCount +
    cPrivD.getState().botCount;
  assert.ok(totalH <= 16, `Global bot count after concurrent burst (${totalH}) exceeded 16`);
  assert.equal(cPub.getState().botCount, cPub.getBotIds().length);
  assert.equal(cPrivB.getState().botCount, cPrivB.getBotIds().length);
  assert.equal(cPrivC.getState().botCount, cPrivC.getBotIds().length);
  assert.equal(cPrivD.getState().botCount, cPrivD.getBotIds().length);
  console.log(
    `  PASS: Concurrent burst valid (PUBLIC=${cPub.getState().botCount}, PRIVB=${cPrivB.getState().botCount}, PRIVC=${cPrivC.getState().botCount}, PRIVD=${cPrivD.getState().botCount} -> total=${totalH}/16)`
  );

  await Promise.all([cPrivB.close(), cPrivC.close(), cPrivD.close()]);
  await sleep(200);

  console.log('\n=== Test I: Explicit Room-Switch Cleanup via Join Protocol ===');
  cPub.send({ type: 'set_bots', botCount: 4 });
  await waitForState(cPub, (st, ids) => st.botCount === 4 && ids.length === 4);
  const pubIdsBeforeSwitch = cPub.getBotIds();

  const cSw1 = await connectClient({ roomCode: 'SW1', botCount: 3 });
  await waitForState(cSw1, (st, ids) => st.botCount === 3 && ids.length === 3);
  const cSw2 = await connectClient({ roomCode: 'SW2', botCount: 2 });
  await waitForState(cSw2, (st, ids) => st.botCount === 2 && ids.length === 2);
  const sw2IdsBefore = cSw2.getBotIds();

  // Switch cSw1 from SW1 -> SW2 via existing join protocol
  cSw1.send({ type: 'join', roomCode: 'SW2', mapId: 'compound', mode: 'tdm' });
  await waitForState(cSw1, (st, ids) => st.botCount === 2 && ids.length === 2);
  await sleep(150);

  // Verify SW1 bots were cleaned up when its last human switched to SW2
  const cSw1Probe = await connectClient({ roomCode: 'SW1' });
  await waitForState(cSw1Probe, (st) => st.botCount === 0);
  assert.equal(cSw1Probe.getState().botCount, 0, 'SW1 bots must be removed after last human switches rooms');
  assert.equal(cSw1Probe.getBotIds().length, 0);
  assert.deepEqual(cSw2.getBotIds(), sw2IdsBefore, 'SW2 bots must remain unaffected after cSw1 joins SW2');
  assert.deepEqual(cPub.getBotIds(), pubIdsBeforeSwitch, 'PUBLIC bots must remain untouched after room switch');
  await Promise.all([cSw1.close(), cSw2.close(), cSw1Probe.close()]);
  await sleep(200);
  console.log('  PASS: Room switch SW1 -> SW2 cleaned up SW1 (0 bots) while keeping SW2 (2) and PUBLIC (4) intact');

  console.log('\n=== Test J: Invalid & Edge-Case Inputs ===');
  // Empty and malformed room codes fall back to PUBLIC via sanitizeRoomCode()
  const cEmptyRc = await connectClient({ roomCode: '' });
  await waitForState(cEmptyRc, (st, ids) => st.botCount === 4 && ids.length === 4);
  assert.deepEqual(cEmptyRc.getBotIds(), pubIdsBeforeSwitch, 'Empty room code must sanitize to PUBLIC');
  const cBadRc = await connectClient({ roomCode: '!!!' });
  await waitForState(cBadRc, (st, ids) => st.botCount === 4 && ids.length === 4);
  assert.deepEqual(cBadRc.getBotIds(), pubIdsBeforeSwitch, 'Malformed room code must sanitize to PUBLIC');

  // Negative bot count clamps to 0; non-numeric / NaN botCount handled safely; oversized count capped
  const cEdge = await connectClient({ roomCode: 'EDGE1', botCount: 3 });
  await waitForState(cEdge, (st, ids) => st.botCount === 3 && ids.length === 3);
  cEdge.send({ type: 'set_bots', botCount: -5 });
  await waitForState(cEdge, (st, ids) => st.botCount === 0 && ids.length === 0);
  assert.equal(cEdge.getState().botCount, 0, 'Negative botCount must clamp to 0');

  cEdge.send({ type: 'set_bots', botCount: 'not-a-number' });
  await sleep(150);
  assert.equal(cEdge.getState().botCount, 0, 'Non-numeric botCount must be ignored safely');

  cEdge.send({ type: 'set_bots', botCount: 999 });
  await waitForState(cEdge, (st, ids) => st.botCount === 11 && ids.length === 11);
  assert.equal(cEdge.getState().botCount, 11, 'Oversized botCount must clamp to per-room MAX_BOTS (11) within global cap (4+11=15<=16)');
  assert.deepEqual(cPub.getBotIds(), pubIdsBeforeSwitch, 'PUBLIC bots must remain untouched by EDGE1 edge-case requests');
  console.log('  PASS: Empty/malformed room codes, negative/invalid/oversized botCount handled safely');

  await Promise.all([cPub.close(), cEmptyRc.close(), cBadRc.close(), cEdge.close()]);
} finally {
  srv.kill();
}

console.log('\nALL ROOM-SCOPED BOT ISOLATION & LIFECYCLE CHECKS PASSED!');
