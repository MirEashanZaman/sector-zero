import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { computeIntelligentPixelRatio, classifyHardwareTier } from '../shared/device-tiers.js';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('=== 1. Intelligent Pixel-Ratio Scaling & Integrated GPU Caps ===');
{
  // 720p HIGH on integrated GPU -> full native 1.0 (no supersampling above 1.0!)
  const igpu720 = computeIntelligentPixelRatio({
    effectiveTier: 'high',
    detectedTier: 'medium',
    devicePixelRatio: 1.5,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(igpu720.target, 1.0, '720p integrated GPU must not supersample above 1.0');

  // AMD Ryzen integrated GPU ANGLE string with space before (TM) must classify as integrated ('medium'), not discrete 'high'
  const amdIgpuTier = classifyHardwareTier({
    cores: 16,
    mem: 8,
    isMobile: false,
    gpu: 'ANGLE (AMD, AMD Radeon (TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    maxTex: 16384,
  });
  assert.equal(amdIgpuTier, 'medium', `AMD Radeon (TM) Graphics iGPU must classify as medium, got ${amdIgpuTier}`);

  // 1080p HIGH on integrated GPU -> pixel-budget cap reduces fragment workload cleanly (~0.74)
  const igpu1080 = computeIntelligentPixelRatio({
    effectiveTier: 'high',
    detectedTier: 'medium',
    devicePixelRatio: 1.0,
    viewportWidth: 1920,
    viewportHeight: 1080,
  });
  assert.ok(igpu1080.target >= 0.68 && igpu1080.target <= 0.82, `1080p iGPU HIGH should cap pixelRatio cleanly, got ${igpu1080.target}`);

  // 1080p HIGH on discrete high-end GPU -> preserves native 1.0+
  const dgpu1080 = computeIntelligentPixelRatio({
    effectiveTier: 'high',
    detectedTier: 'high',
    devicePixelRatio: 1.0,
    viewportWidth: 1920,
    viewportHeight: 1080,
  });
  assert.equal(dgpu1080.target, 1.0, 'Discrete high-end GPU at 1080p must keep full native 1.0');

  // Explicit configurable cap honored
  const capped = computeIntelligentPixelRatio({
    effectiveTier: 'high',
    detectedTier: 'high',
    devicePixelRatio: 2.0,
    viewportWidth: 1920,
    viewportHeight: 1080,
    maxPixelRatioCap: 0.85,
  });
  assert.equal(capped.target, 0.85, 'Explicit maxPixelRatioCap must be enforced');
  console.log(`  PASS: iGPU 720p=${igpu720.target}, iGPU 1080p=${igpu1080.target}, dGPU 1080p=${dgpu1080.target}, explicitCap=${capped.target}`);
}

console.log('\n=== 2. Telemetry Consent, Feedback UI & Safe Schema Checks ===');
{
  const htmlSrc = readSrc('public/index.html');
  assert.ok(htmlSrc.includes('id="opt-telemetry"'), 'index.html must include #opt-telemetry consent toggle');
  assert.ok(htmlSrc.includes('id="beta-feedback-box"'), 'index.html must include optional post-match feedback panel');
  assert.ok(htmlSrc.includes('id="btn-fb-dismiss"'), 'Feedback panel must be dismissible');

  const pgSrc = readSrc('server/pg-store.js');
  assert.ok(pgSrc.includes('CREATE TABLE IF NOT EXISTS beta_telemetry'), 'pg-store.js must safely create beta_telemetry table');
  assert.ok(pgSrc.includes('CREATE TABLE IF NOT EXISTS beta_feedback'), 'pg-store.js must safely create beta_feedback table');

  const mainSrc = readSrc('public/js/main.js');
  assert.ok(mainSrc.includes('if (!settings.telemetryEnabled) return;'), 'Telemetry must respect opt-out consent');
  console.log('  PASS: Consent toggle, optional dismissible feedback UI, and safe PG schema verified');
}

console.log('\n=== 3. Live Server Telemetry & Feedback API Validation & Rate Limiting ===');
{
  const PORT = 3248;
  const server = spawn(process.execPath, ['server/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) { up = true; break; } } catch {}
      await sleep(150);
    }
    assert.ok(up, 'Server failed to start');

    // Valid telemetry accepted (202)
    const rTelOk = await fetch(`http://127.0.0.1:${PORT}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'match_start', mapId: 'compound', weaponId: 'pulse', avgFps: 59.5, latencyMs: 18 }),
    });
    assert.equal(rTelOk.status, 202);

    // Invalid telemetry eventType rejected (400)
    const rTelBad = await fetch(`http://127.0.0.1:${PORT}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'pii_scrape_invalid' }),
    });
    assert.equal(rTelBad.status, 400);

    // Valid feedback accepted (200)
    const rFbOk = await fetch(`http://127.0.0.1:${PORT}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overallRating: 5, perfRating: 4, netRating: 5, mapId: 'district', comment: 'Smooth 60fps beta!' }),
    });
    assert.equal(rFbOk.status, 200);

    // Invalid feedback rating rejected (400)
    const rFbBad = await fetch(`http://127.0.0.1:${PORT}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overallRating: 99 }),
    });
    assert.equal(rFbBad.status, 400);

    // Feedback rate limit triggers 429 after 5 requests in window
    let saw429 = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overallRating: 4 }),
      });
      if (r.status === 429) { saw429 = true; break; }
    }
    assert.equal(saw429, true, 'POST /api/feedback must enforce IP rate limiting (429)');
    console.log('  PASS: Live telemetry & feedback validation (202/200/400) and rate limiting (429) verified');
  } finally {
    try { server.kill(); } catch {}
  }
}

console.log('\nALL PHASE 10.1 GPU SCALING, TELEMETRY & FEEDBACK CHECKS PASSED!');
