import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const CHROME_PATHS = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_PATHS.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('Chrome binary not found. Set CHROME_PATH to run V8.5 benchmark.');
  process.exit(1);
}

const SERVER_PORT = 3185;
const CDP_PORT = 9345;
const BASE_URL = `http://127.0.0.1:${SERVER_PORT}`;
const USER_DIR = path.join(os.tmpdir(), 'sz-v85-bench-' + Date.now());
const MAPS = ['compound', 'district', 'outpost', 'aiub', 'killhouse'];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForDevTools(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error('Timed out waiting for Chrome DevTools');
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const text = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Exception';
        this.consoleErrors.push(text);
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        this.consoleErrors.push(msg.params.entry.text);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalJS(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return res?.result?.value;
  }
  async pressKey(key, code, holdMs = 80) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code });
    await sleep(holdMs);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(SERVER_PORT) },
  stdio: 'ignore',
});

let chrome = null;
try {
  await waitForHttp(BASE_URL);
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--window-size=1280,720',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${USER_DIR}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const target1 = await waitForDevTools(CDP_PORT);
  const cdp1 = new CDPClient(target1.webSocketDebuggerUrl);
  await cdp1.ready;
  await cdp1.send('Page.enable');
  await cdp1.send('Runtime.enable');
  await cdp1.send('Log.enable');
  await cdp1.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

  const tab2Res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' });
  const target2 = await tab2Res.json();
  const cdp2 = new CDPClient(target2.webSocketDebuggerUrl);
  await cdp2.ready;
  await cdp2.send('Page.enable');
  await cdp2.send('Runtime.enable');
  await cdp1.send('Page.bringToFront');

  await cdp1.send('Page.navigate', { url: BASE_URL });
  await sleep(1800);
  await cdp1.evalJS(`localStorage.setItem('sz_quality_v1', 'high'); localStorage.setItem('sz_tutorial_done', '1');`);
  await cdp2.send('Page.navigate', { url: BASE_URL });
  await sleep(1500);
  await cdp2.evalJS(`localStorage.setItem('sz_tutorial_done', '1');`);

  console.log('=== SECTOR ZERO V8.5 MULTIPLAYER STRESS BENCHMARK (2 Live Clients + 6 Bots, HIGH 1280x720) ===');
  const results = [];

  for (const mapId of MAPS) {
    const roomCode = `V85_${mapId.slice(0, 4).toUpperCase()}`;
    await cdp1.send('Page.navigate', { url: BASE_URL });
    await cdp2.send('Page.navigate', { url: BASE_URL });
    await sleep(2200);

    await cdp1.evalJS(`
      document.getElementById('player-name').value = 'BENCH_P1';
      document.getElementById('room-code-input').value = '${roomCode}';
      const ms = document.getElementById('map-select');
      ms.value = '${mapId}';
      ms.dispatchEvent(new Event('change'));
      const bc = document.getElementById('bot-count');
      bc.value = '6';
      bc.dispatchEvent(new Event('input'));
      document.getElementById('btn-play').click();
    `);
    await sleep(1000);
    await cdp2.evalJS(`
      document.getElementById('player-name').value = 'BENCH_P2';
      document.getElementById('room-code-input').value = '${roomCode}';
      const ms = document.getElementById('map-select');
      ms.value = '${mapId}';
      ms.dispatchEvent(new Event('change'));
      document.getElementById('btn-play').click();
    `);

    await sleep(5500);
    await cdp1.evalJS(`document.getElementById('btn-skip-tutorial')?.click();`);
    await sleep(600);

    await cdp1.evalJS(`
      window.__v85Frames = [];
      window.__v85Sampling = true;
      let __lastTs = performance.now();
      function __v85Tick(now) {
        if (!window.__v85Sampling) return;
        const dt = now - __lastTs;
        __lastTs = now;
        if (dt > 0 && dt < 2000) window.__v85Frames.push(dt);
        requestAnimationFrame(__v85Tick);
      }
      requestAnimationFrame(__v85Tick);
    `);

    await cdp1.pressKey('w', 'KeyW', 1100);
    await cdp1.pressKey('v', 'KeyV', 100);
    await cdp1.pressKey('d', 'KeyD', 900);
    await cdp1.pressKey('v', 'KeyV', 100);
    await cdp1.pressKey('a', 'KeyA', 900);
    await sleep(900);

    const summary = await cdp1.evalJS(`(() => {
      window.__v85Sampling = false;
      const frames = (window.__v85Frames || []).slice();
      frames.sort((a, b) => a - b);
      const avgDt = frames.length ? frames.reduce((s, v) => s + v, 0) / frames.length : 0;
      const p99Dt = frames.length ? frames[Math.min(frames.length - 1, Math.floor(frames.length * 0.99))] : 0;
      const maxDt = frames.length ? frames[frames.length - 1] : 0;
      const q = window.__szQuality ? window.__szQuality() : {};
      const pingText = document.getElementById('ping-badge')?.textContent || '--';
      const heapMb = performance.memory ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1) : null;
      return {
        samples: frames.length,
        avgFps: avgDt > 0 ? +(1000 / avgDt).toFixed(1) : 0,
        low1PctFps: p99Dt > 0 ? +(1000 / p99Dt).toFixed(1) : 0,
        maxSpikeMs: +maxDt.toFixed(1),
        drawCalls: q.drawCalls || 0,
        triangles: q.triangles || 0,
        geometries: q.geometries || 0,
        textures: q.textures || 0,
        propInstances: q.propInstances || 0,
        ping: pingText.trim(),
        heapMb,
        gpu: q.gpuRenderer || 'unknown',
      };
    })()`);

    results.push({ mapId, ...summary });
    console.log(
      `  ${mapId.padEnd(10)} | avg=${String(summary.avgFps).padStart(5)} FPS | 1%low=${String(summary.low1PctFps).padStart(5)} FPS | maxSpike=${String(summary.maxSpikeMs).padStart(5)}ms | calls=${String(summary.drawCalls).padStart(3)} | tris=${String(summary.triangles).padStart(7)} | heap=${summary.heapMb ?? 'n/a'}MB | ping=${summary.ping} | props=${summary.propInstances}`
    );
  }

  console.log(`\nGPU: ${results[0]?.gpu || 'unknown'}`);
  console.log(`Console errors: ${cdp1.consoleErrors.length}`);
  if (cdp1.consoleErrors.length > 0) {
    console.error(cdp1.consoleErrors.slice(0, 5));
    process.exitCode = 1;
  }

  cdp2.close();
  cdp1.close();
} finally {
  if (chrome) chrome.kill();
  server.kill();
  await sleep(400);
  try { fs.rmSync(USER_DIR, { recursive: true, force: true }); } catch {}
}
