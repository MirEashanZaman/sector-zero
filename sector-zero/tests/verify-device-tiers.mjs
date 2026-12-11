import assert from 'node:assert/strict';
import {
  classifyHardwareTier,
  QUALITY_BUDGETS,
  resolveEffectiveQuality,
  shouldWarnManualOverride,
  shouldRebuildArenaForTierChange,
  isHighDetailTier,
} from '../shared/device-tiers.js';

const cases = [
  ['2GB RAM Entry Android Phone (PowerVR GE8320, 4c, 2GB)', { cores: 4, mem: 2, isMobile: true, gpu: 'PowerVR Rogue GE8320', maxTex: 4096 }, 'ultra_low'],
  ['2GB RAM Entry Android Phone (Adreno 506, 4c, 2GB)', { cores: 4, mem: 2, isMobile: true, gpu: 'Adreno (TM) 506', maxTex: 4096 }, 'ultra_low'],
  ['2GB RAM Budget Laptop (Intel Celeron, 2c, 2GB, HD 4000)', { cores: 2, mem: 2, isMobile: false, gpu: 'ANGLE (Intel(R) HD Graphics 4000)', maxTex: 8192 }, 'ultra_low'],
  ['Legacy Dual-Core Laptop (2c, 4GB, Intel HD 3000)', { cores: 2, mem: 4, isMobile: false, gpu: 'ANGLE (Intel(R) HD Graphics 3000)', maxTex: 8192 }, 'ultra_low'],
  ['4GB RAM Budget Desktop PC (8c, 4GB, UHD 630)', { cores: 8, mem: 4, isMobile: false, gpu: 'ANGLE (Intel(R) UHD Graphics 630)', maxTex: 8192 }, 'low'],
  ['Budget Android Phone (Mali-G52, 4c, 3GB)', { cores: 4, mem: 3, isMobile: true, gpu: 'Mali-G52 MC2', maxTex: 4096 }, 'low'],
  ['Old Integrated Laptop (Intel HD 520, 4c, 4GB)', { cores: 4, mem: 4, isMobile: false, gpu: 'ANGLE (Intel(R) HD Graphics 520)', maxTex: 8192 }, 'low'],
  ['Software Rasterizer (SwiftShader)', { cores: 8, mem: 16, isMobile: false, gpu: 'Google SwiftShader', maxTex: 8192 }, 'low'],
  ['Mid-Range Laptop (8c, 8GB, Iris Xe)', { cores: 8, mem: 8, isMobile: false, gpu: 'ANGLE (Intel(R) Iris(R) Xe Graphics)', maxTex: 16384 }, 'medium'],
  ['Integrated 12-Core Laptop (12c, 16GB, Iris Xe)', { cores: 12, mem: 16, isMobile: false, gpu: 'ANGLE (Intel(R) Iris(R) Xe Graphics)', maxTex: 16384 }, 'medium'],
  ['Integrated 12-Core Laptop (12c, 16GB, UHD 770)', { cores: 12, mem: 16, isMobile: false, gpu: 'ANGLE (Intel(R) UHD Graphics 770)', maxTex: 16384 }, 'medium'],
  ['Mid-Range Android Phone (8c, 6GB, Adreno 642L)', { cores: 8, mem: 6, isMobile: true, gpu: 'Adreno (TM) 642L', maxTex: 8192 }, 'medium'],
  ['Flagship Phone (Galaxy Note 20 Ultra / Adreno 650, 8c, 12GB)', { cores: 8, mem: 12, isMobile: true, gpu: 'Adreno (TM) 650', maxTex: 16384 }, 'high'],
  ['Flagship Phone (Adreno 740, 8c, 12GB)', { cores: 8, mem: 12, isMobile: true, gpu: 'Adreno (TM) 740', maxTex: 16384 }, 'high'],
  ['Gaming PC (NVIDIA RTX 4070, 12c, 16GB)', { cores: 12, mem: 16, isMobile: false, gpu: 'ANGLE (NVIDIA GeForce RTX 4070)', maxTex: 16384 }, 'high'],
  ['Apple Silicon Mac (Apple M3, 8c, 16GB)', { cores: 8, mem: 16, isMobile: false, gpu: 'Apple M3', maxTex: 16384 }, 'high'],
];

console.log('=== 1. Hardware Tier Classification ===');
for (const [label, profile, expected] of cases) {
  const got = classifyHardwareTier(profile);
  assert.equal(got, expected, `${label}: expected ${expected}, got ${got}`);
  console.log(`  PASS: ${label} -> ${got.toUpperCase()}`);
}

console.log('\n=== 2. Tiered Performance Budgets ===');
assert.equal(QUALITY_BUDGETS.ultra_low.shadows, false);
assert.equal(QUALITY_BUDGETS.ultra_low.ibl, false);
assert.equal(QUALITY_BUDGETS.ultra_low.gtao, false);
assert.equal(QUALITY_BUDGETS.ultra_low.bloom, false);
assert.ok(QUALITY_BUDGETS.ultra_low.pixelRatioDefault <= 0.55);
assert.ok(QUALITY_BUDGETS.ultra_low.vfxScale <= 0.25);
assert.ok(QUALITY_BUDGETS.ultra_low.cameraFar < QUALITY_BUDGETS.low.cameraFar);
assert.ok(QUALITY_BUDGETS.ultra_low.proceduralTexScale < QUALITY_BUDGETS.low.proceduralTexScale);

assert.equal(QUALITY_BUDGETS.low.shadows, false);
assert.equal(QUALITY_BUDGETS.low.ibl, false);
assert.equal(QUALITY_BUDGETS.low.gtao, false);
assert.equal(QUALITY_BUDGETS.low.bloom, false);
assert.ok(QUALITY_BUDGETS.low.pixelRatioDefault <= 0.7);
assert.ok(QUALITY_BUDGETS.low.vfxScale <= 0.45);

assert.equal(QUALITY_BUDGETS.medium.shadows, true);
assert.equal(QUALITY_BUDGETS.medium.shadowMapSize, 1024);
assert.equal(QUALITY_BUDGETS.medium.gtao, false);
assert.equal(QUALITY_BUDGETS.medium.bloom, false);

assert.equal(QUALITY_BUDGETS.high.shadows, true);
assert.equal(QUALITY_BUDGETS.high.shadowMapSize, 2048);
assert.equal(QUALITY_BUDGETS.high.gtao, false);
assert.equal(QUALITY_BUDGETS.ultra.gtao, true);
assert.equal(QUALITY_BUDGETS.cinematic.gtao, true);
assert.equal(QUALITY_BUDGETS.high.bloom, true);
assert.equal(QUALITY_BUDGETS.high.vfxScale, 1.0);
assert.ok(QUALITY_BUDGETS.low.cameraFar < QUALITY_BUDGETS.medium.cameraFar);
assert.ok(QUALITY_BUDGETS.medium.cameraFar < QUALITY_BUDGETS.high.cameraFar);
console.log('  PASS: LOW, MEDIUM, and HIGH budgets strictly monotonic & bounded');

console.log('\n=== 3. Manual Quality Override Precedence & Safety Warnings ===');
assert.equal(resolveEffectiveQuality('auto', 'low'), 'low');
assert.equal(resolveEffectiveQuality('high', 'low'), 'high');
assert.equal(resolveEffectiveQuality('ultra', 'ultra_low'), 'ultra');
assert.equal(resolveEffectiveQuality('cinematic', 'medium'), 'cinematic');
assert.equal(resolveEffectiveQuality('low', 'high'), 'low');
assert.equal(resolveEffectiveQuality('invalid_tier', 'medium'), 'medium');
assert.equal(isHighDetailTier('high'), true);
assert.equal(isHighDetailTier('ultra'), true);
assert.equal(isHighDetailTier('cinematic'), true);
assert.equal(isHighDetailTier('medium'), false);
assert.equal(shouldWarnManualOverride('high', 'low'), true);
assert.equal(shouldWarnManualOverride('ultra', 'medium'), true);
assert.equal(shouldWarnManualOverride('auto', 'low'), false);
assert.equal(shouldWarnManualOverride('medium', 'high'), false);
assert.equal(shouldRebuildArenaForTierChange('low', 'high'), true);
assert.equal(shouldRebuildArenaForTierChange('ultra_low', 'medium'), true);
assert.equal(shouldRebuildArenaForTierChange('high', 'low'), true);
assert.equal(shouldRebuildArenaForTierChange('high', 'ultra'), false);
console.log('  PASS: Manual preset precedence, high-detail tiers, warnings, and arena rebuild rules verified');

console.log('\nALL DEVICE-TIER & ADAPTIVE QUALITY CHECKS PASSED!');
