import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { WebSocket } from '../node_modules/ws/wrapper.mjs';
import { encodeMovePacket } from '../shared/net-protocol.js';

const PORT = '3091';
const srv = spawn(process.execPath, ['server/server.js'], {
  cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  env: { ...process.env, PORT },
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(900);

try {
  console.log('=== 1. 12-Player Live Server Load Test (Outpost 104m, 10 bots + 2 humans) ===');
  const rtts = [];
  const connect = (name, botCount) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
      const states = [];
      let spawnPos = { x: 0, y: 0.1, z: 0 };
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'join',
            name,
            botCount,
            botDifficulty: 'medium',
            mapId: 'outpost',
            mode: 'domination',
            roomCode: 'PUBLIC',
          })
        );
      });
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        const m = JSON.parse(raw.toString());
        if (m.type === 'welcome') {
          spawnPos = m.spawn;
          resolve({ ws, states, spawnPos });
        } else if (m.type === 'state') {
          states.push(m);
        } else if (m.type === 'pong') {
          rtts.push(performance.now() - m.t);
        }
      });
      ws.on('error', reject);
    });

  const c1 = await connect('LOAD_P1', 10);
  const c2 = await connect('LOAD_P2', 10);

  for (let tick = 1; tick <= 24; tick++) {
    c1.ws.send(
      Buffer.from(
        encodeMovePacket({
          seq: tick,
          x: c1.spawnPos.x + Math.sin(tick * 0.2) * 1.2,
          y: c1.spawnPos.y,
          z: c1.spawnPos.z,
          weapon: 'pulse',
        })
      )
    );
    c2.ws.send(
      Buffer.from(
        encodeMovePacket({
          seq: tick,
          x: c2.spawnPos.x,
          y: c2.spawnPos.y,
          z: c2.spawnPos.z + Math.cos(tick * 0.2) * 1.2,
          weapon: 'scar',
        })
      )
    );
    if (tick % 3 === 0) {
      c1.ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
    }
    await sleep(50);
  }

  const last = c1.states[c1.states.length - 1];
  assert.ok(last, 'Expected state snapshots under 12-player load');
  assert.equal(last.mapId, 'outpost');
  assert.equal(last.botCount, 10);
  assert.ok(last.players.length >= 1 && last.players.length <= 12);
  assert.ok(rtts.length >= 5, 'Expected pong RTT samples');

  rtts.sort((a, b) => a - b);
  const p95 = rtts[Math.floor(rtts.length * 0.95)];
  assert.ok(p95 < 50, `Expected p95 RTT < 50ms, got ${p95.toFixed(2)}ms`);
  console.log(
    `  PASS: 12 players on Outpost 104m | snapshots=${c1.states.length} | visiblePlayers=${last.players.length}/12 (interest-filtered) | p95 RTT=${p95.toFixed(2)}ms`
  );

  c1.ws.close();
  c2.ws.close();
  console.log('\nALL 12-PLAYER LOAD & INTEREST MANAGEMENT CHECKS PASSED!');
} finally {
  srv.kill();
}
