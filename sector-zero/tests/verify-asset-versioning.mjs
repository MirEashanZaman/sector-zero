import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  ASSET_VERSION,
  canonicalAssetUrl,
  versionedAssetUrl,
  createSceneReadinessTracker,
} from '../public/js/asset-pipeline.js';

const PROJECT_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function httpGet(port, route, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: route, method: 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function waitForServer(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await httpGet(port, '/');
      if (res.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for server to start');
}

// 1. ASSET_VERSION & versionedAssetUrl() unit tests
assert.equal(typeof ASSET_VERSION, 'string');
assert.ok(ASSET_VERSION.length > 0, 'ASSET_VERSION must be non-empty');

assert.equal(
  versionedAssetUrl('/assets/models/weapons/pulse.glb'),
  `/assets/models/weapons/pulse.glb?v=${encodeURIComponent(ASSET_VERSION)}`,
  'Plain /assets/ GLB URL should receive ?v= version param',
);
assert.equal(
  versionedAssetUrl('/assets/textures/concrete/albedo.jpg'),
  `/assets/textures/concrete/albedo.jpg?v=${encodeURIComponent(ASSET_VERSION)}`,
  'Plain /assets/ texture URL should receive ?v= version param',
);
assert.equal(
  versionedAssetUrl('/assets/env/sky.hdr'),
  `/assets/env/sky.hdr?v=${encodeURIComponent(ASSET_VERSION)}`,
  'Plain /assets/ HDR URL should receive ?v= version param',
);

const AUDIO_KEYS = [
  'shot_pulse',
  'shot_rail',
  'shot_plasma',
  'shot_pistol',
  'footstep_concrete',
  'footstep_metal',
  'footstep_dirt',
  'footstep_grass',
  'footstep_wood',
  'reload',
  'bullet_crack',
  'heartbeat',
  'frag_explode',
  'flashbang',
  'smoke_hiss',
];
assert.equal(AUDIO_KEYS.length, 15, 'Expected all 15 audio sample keys');
for (const key of AUDIO_KEYS) {
  for (const ext of ['ogg', 'm4a']) {
    const audioPath = `/assets/audio/${key}.${ext}`;
    const versionedAudio = versionedAssetUrl(audioPath);
    assert.equal(
      versionedAudio,
      `${audioPath}?v=${encodeURIComponent(ASSET_VERSION)}`,
      `Audio asset ${audioPath} must receive ?v=${ASSET_VERSION}`,
    );
    assert.equal(
      versionedAssetUrl(versionedAudio),
      versionedAudio,
      `Audio asset ${audioPath} must not receive duplicate v= parameter`,
    );
    assert.equal(
      versionedAssetUrl(`${audioPath}?codec=${ext}`),
      `${audioPath}?codec=${ext}&v=${encodeURIComponent(ASSET_VERSION)}`,
      `Audio asset ${audioPath} must preserve existing query parameters`,
    );
    assert.equal(
      canonicalAssetUrl(versionedAudio),
      audioPath,
      `Audio asset ${audioPath} must normalize cleanly to canonical path`,
    );
  }
}
assert.equal(
  versionedAssetUrl('/assets/models/props/crate.glb?lod=1&tier=high'),
  `/assets/models/props/crate.glb?lod=1&tier=high&v=${encodeURIComponent(ASSET_VERSION)}`,
  'Existing query parameters must be preserved',
);
assert.equal(
  versionedAssetUrl('/assets/models/weapons/scar.glb?v=custom-1'),
  '/assets/models/weapons/scar.glb?v=custom-1',
  'Duplicate v= parameters must be prevented',
);
assert.equal(
  versionedAssetUrl('/assets/models/weapons/scar.glb?foo=1&v=custom-1'),
  '/assets/models/weapons/scar.glb?foo=1&v=custom-1',
  'Duplicate v= parameters with other query params must be prevented',
);
assert.equal(
  versionedAssetUrl('/assets/models/weapons/pulse.glb#receiver'),
  `/assets/models/weapons/pulse.glb?v=${encodeURIComponent(ASSET_VERSION)}#receiver`,
  'Hash fragments must be preserved',
);
assert.equal(
  versionedAssetUrl('/js/main.js'),
  '/js/main.js',
  'Non-/assets/ relative URLs must be left untouched',
);
assert.equal(
  versionedAssetUrl('https://cdn.example.com/assets/models/pulse.glb'),
  'https://cdn.example.com/assets/models/pulse.glb',
  'Absolute HTTPS URLs must be left untouched',
);
assert.equal(
  versionedAssetUrl('//cdn.example.com/assets/models/pulse.glb'),
  '//cdn.example.com/assets/models/pulse.glb',
  'Protocol-relative external URLs must be left untouched',
);
assert.equal(versionedAssetUrl(''), '', 'Empty URL should be returned safely');
assert.equal(versionedAssetUrl(null), null, 'Null URL should be returned safely');

// 2. canonicalAssetUrl() cache-key normalization
const rawUrl = '/assets/models/weapons/pulse.glb';
const verUrl = versionedAssetUrl(rawUrl);
assert.equal(canonicalAssetUrl(verUrl), rawUrl, 'Versioned URL must normalize to canonical key');
assert.equal(canonicalAssetUrl(`${verUrl}#part`), rawUrl, 'Versioned URL with hash must normalize to canonical key');
assert.equal(canonicalAssetUrl(rawUrl), rawUrl, 'Unversioned URL must remain identical');

// 3. createSceneReadinessTracker() deterministic tests
// 3a. Standard HIGH/MEDIUM scene with props + IBL
const highTracker = createSceneReadinessTracker({ expectedProps: 0, iblRequired: true });
assert.equal(highTracker.isReady(), false, 'IBL-required scene must not be ready before IBL settles');
highTracker.setExpectedProps(2);
assert.equal(highTracker.isReady(), false);
highTracker.markPropSettled('crate', true);
assert.equal(highTracker.isReady(), false, 'Must wait for all expected props');
highTracker.markIblSettled();
assert.equal(highTracker.isReady(), false, 'Must still wait for second prop after IBL settles');
highTracker.markPropSettled('barrel', true);
assert.equal(highTracker.isReady(), true, 'Must become ready once all props and IBL settle');
assert.deepEqual(highTracker.getStatus(), {
  ready: true,
  disposed: false,
  expectedProps: 2,
  settledProps: 2,
  attachedProps: 2,
  iblRequired: true,
  iblSettled: true,
});

// 3b. LOW / ULTRA_LOW scene (no props, no IBL)
const lowTracker = createSceneReadinessTracker({ expectedProps: 0, iblRequired: false });
assert.equal(lowTracker.isReady(), true, 'LOW/ULTRA_LOW scene must not wait for disabled props or IBL');

// 3c. Failed optional prop must not permanently block readiness
const fallbackTracker = createSceneReadinessTracker({ expectedProps: 2, iblRequired: true });
fallbackTracker.markIblSettled();
fallbackTracker.markPropSettled('crate', true);
fallbackTracker.markPropSettled('missing_optional_prop', false);
assert.equal(fallbackTracker.isReady(), true, 'Failed optional prop must settle without blocking readiness');
assert.equal(fallbackTracker.getStatus().settledProps, 2);
assert.equal(fallbackTracker.getStatus().attachedProps, 1);

// 3d. Rebuild / disposal resets readiness and ignores stale callbacks
highTracker.dispose();
assert.equal(highTracker.isReady(), false, 'Disposed scene must never report ready');
assert.equal(highTracker.markPropSettled('late_prop', true), false, 'Stale prop callback must be ignored after dispose');
assert.equal(highTracker.markIblSettled(), false, 'Stale IBL callback must be ignored after dispose');
assert.equal(highTracker.setExpectedProps(0), false, 'Stale setExpectedProps must be ignored after dispose');
assert.equal(highTracker.isReady(), false, 'Disposed scene must remain not ready after stale callbacks');

const rebuiltTracker = createSceneReadinessTracker({ expectedProps: 1, iblRequired: true });
assert.equal(rebuiltTracker.isReady(), false, 'Rebuilt scene must start unready');
rebuiltTracker.markIblSettled();
rebuiltTracker.markPropSettled('crate', true);
assert.equal(rebuiltTracker.isReady(), true, 'Rebuilt scene must become ready independently');

// 4. Live server static-cache compatibility with ?v= query parameter
const tempDataDir = await mkdtemp(path.join(os.tmpdir(), 'sector-zero-asset-ver-'));
const port = await findAvailablePort();
const serverProc = spawn(process.execPath, ['server/server.js'], {
  cwd: PROJECT_ROOT,
  env: {
    ...process.env,
    PORT: String(port),
    DATA_DIR: tempDataDir,
    DATABASE_URL: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  await waitForServer(port);
  const unversionedPath = '/assets/models/weapons/plasma.glb';
  const versionedPath = versionedAssetUrl(unversionedPath);

  const [plainRes, verRes, hdrRes] = await Promise.all([
    httpGet(port, unversionedPath),
    httpGet(port, versionedPath),
    httpGet(port, versionedAssetUrl('/assets/env/sky.hdr')),
  ]);

  assert.equal(plainRes.status, 200, 'Unversioned GLB must return 200');
  assert.equal(verRes.status, 200, 'Versioned GLB must return 200');
  assert.equal(hdrRes.status, 200, 'Versioned sky.hdr must return 200');
  assert.equal(
    verRes.headers['cache-control'],
    'public, max-age=604800, immutable',
    'Versioned asset must preserve 7-day immutable Cache-Control header',
  );
  assert.ok(verRes.headers.etag, 'Versioned asset must include ETag');
  assert.equal(verRes.headers.etag, plainRes.headers.etag, 'Versioned and unversioned asset must share ETag');
  assert.equal(Buffer.compare(verRes.body, plainRes.body), 0, 'Versioned asset body must be byte-identical');

  const notModRes = await httpGet(port, versionedPath, { 'If-None-Match': verRes.headers.etag });
  assert.equal(notModRes.status, 304, 'Conditional GET on versioned asset must return 304 Not Modified');

  // Audio OGG and M4A static-cache compatibility
  for (const [audioPath, expectedMime] of [
    ['/assets/audio/shot_pulse.ogg', 'audio/ogg'],
    ['/assets/audio/shot_pulse.m4a', 'audio/mp4'],
  ]) {
    const versionedAudioPath = versionedAssetUrl(audioPath);
    const [plainAudioRes, verAudioRes] = await Promise.all([
      httpGet(port, audioPath),
      httpGet(port, versionedAudioPath),
    ]);
    assert.equal(plainAudioRes.status, 200, `Unversioned ${audioPath} must return 200`);
    assert.equal(verAudioRes.status, 200, `Versioned ${audioPath} must return 200`);
    assert.equal(verAudioRes.headers['content-type'], expectedMime, `Versioned ${audioPath} must preserve Content-Type`);
    assert.equal(
      verAudioRes.headers['cache-control'],
      'public, max-age=604800, immutable',
      `Versioned ${audioPath} must preserve 7-day immutable Cache-Control header`,
    );
    assert.ok(verAudioRes.headers.etag, `Versioned ${audioPath} must include ETag`);
    assert.equal(verAudioRes.headers.etag, plainAudioRes.headers.etag, `Versioned ${audioPath} must share ETag`);
    assert.equal(Buffer.compare(verAudioRes.body, plainAudioRes.body), 0, `Versioned ${audioPath} body must be byte-identical`);

    const audio304Res = await httpGet(port, versionedAudioPath, { 'If-None-Match': verAudioRes.headers.etag });
    assert.equal(audio304Res.status, 304, `Conditional GET on versioned ${audioPath} must return 304 Not Modified`);
  }
} finally {
  serverProc.kill('SIGTERM');
  await new Promise((r) => serverProc.once('exit', r));
  await rm(tempDataDir, { recursive: true, force: true });
}

// 5. Source wiring verification
const [arenaSrc, pbrSrc, mainSrc, audioSrc] = await Promise.all([
  readFile(path.join(PROJECT_ROOT, 'public/js/arena-view.js'), 'utf8'),
  readFile(path.join(PROJECT_ROOT, 'public/js/pbr-materials.js'), 'utf8'),
  readFile(path.join(PROJECT_ROOT, 'public/js/main.js'), 'utf8'),
  readFile(path.join(PROJECT_ROOT, 'public/js/audio.js'), 'utf8'),
]);
assert.ok(arenaSrc.includes("versionedAssetUrl('/assets/env/sky.hdr')"), 'arena-view.js must version sky.hdr');
assert.ok(arenaSrc.includes('isSceneReady()'), 'arena-view.js must expose isSceneReady()');
assert.ok(arenaSrc.includes('readiness.dispose()'), 'arena-view.js must dispose readiness tracker');
assert.ok(pbrSrc.includes('onIblSettled'), 'pbr-materials.js must support onIblSettled callback');
assert.ok(mainSrc.includes('sceneReady:'), 'main.js must expose sceneReady in __szQuality()');
assert.ok(mainSrc.includes('assetVersion: ASSET_VERSION'), 'main.js must expose assetVersion in __szQuality()');
assert.ok(
  audioSrc.includes("import { versionedAssetUrl } from './asset-pipeline.js';"),
  'audio.js must import versionedAssetUrl from ./asset-pipeline.js',
);
assert.ok(
  audioSrc.includes('fetch(versionedAssetUrl(`/assets/audio/${key}.${ext}`))'),
  'audio.js must wrap /assets/audio/ fetches with versionedAssetUrl()',
);

console.log('verify-asset-versioning: PASS');
