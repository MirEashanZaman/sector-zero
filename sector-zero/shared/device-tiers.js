export const QUALITY_ORDER = Object.freeze(['ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic']);

export function isHighDetailTier(tier) {
  return tier === 'high' || tier === 'ultra' || tier === 'cinematic';
}

export function resolveEffectiveQuality(requested, detected) {
  const safeDetected = QUALITY_ORDER.includes(detected) ? detected : 'medium';
  if (!requested || requested === 'auto') return safeDetected;
  return QUALITY_ORDER.includes(requested) ? requested : safeDetected;
}

const INTEGRATED_PIXEL_BUDGETS = Object.freeze({
  ultra_low: 520_000,
  low: 750_000,
  medium: 950_000,
  high: 1_150_000,
  ultra: 1_450_000,
  cinematic: 1_750_000,
});

/**
 * Computes an intelligent renderer pixel ratio that avoids wasteful supersampling
 * above native display resolution on integrated/mid-range GPUs and applies a smooth
 * fragment pixel-budget cap at >720p viewports (e.g. 1920x1080 on AMD/Intel iGPUs).
 */
export function computeIntelligentPixelRatio({
  effectiveTier = 'medium',
  detectedTier = 'medium',
  devicePixelRatio = 1,
  viewportWidth = 1280,
  viewportHeight = 720,
  maxPixelRatioCap = null,
} = {}) {
  const budget = QUALITY_BUDGETS[effectiveTier] || QUALITY_BUDGETS.medium;
  const dpr = Math.max(0.5, Number(devicePixelRatio) || 1);
  const isIntegrated = detectedTier === 'ultra_low' || detectedTier === 'low' || detectedTier === 'medium';

  const nativeCap = isIntegrated ? Math.min(dpr, 1.0) : dpr;
  let target = Math.min(nativeCap, budget.pixelRatioDefault);
  let maxScale = Math.min(nativeCap, budget.pixelRatioMax);
  let minScale = Math.min(budget.pixelRatioMin, maxScale);

  const pixels = Math.max(1, (Number(viewportWidth) || 1280) * (Number(viewportHeight) || 720));
  if (isIntegrated && pixels > 921_600) {
    const pixelBudget = INTEGRATED_PIXEL_BUDGETS[effectiveTier] || INTEGRATED_PIXEL_BUDGETS.medium;
    const budgetScale = Math.sqrt(pixelBudget / pixels);
    const floorScale = effectiveTier === 'high' ? 0.68 : effectiveTier === 'medium' ? 0.62 : 0.5;
    minScale = Math.min(minScale, floorScale);
    target = Math.max(floorScale, Math.min(target, Number(budgetScale.toFixed(2))));
    maxScale = Math.max(target, Math.min(maxScale, Number((budgetScale * 1.1).toFixed(2))));
  }

  if (typeof maxPixelRatioCap === 'number' && Number.isFinite(maxPixelRatioCap) && maxPixelRatioCap > 0) {
    const cap = Math.max(0.45, Math.min(2.0, maxPixelRatioCap));
    target = Math.min(target, cap);
    maxScale = Math.min(maxScale, cap);
    minScale = Math.min(minScale, maxScale);
  }

  return {
    target: Number(target.toFixed(2)),
    min: Number(minScale.toFixed(2)),
    max: Number(maxScale.toFixed(2)),
  };
}

export function shouldWarnManualOverride(requested, detected) {
  if (!requested || requested === 'auto') return false;
  const reqIdx = QUALITY_ORDER.indexOf(requested);
  const detIdx = QUALITY_ORDER.indexOf(detected);
  return reqIdx >= 0 && detIdx >= 0 && reqIdx > detIdx;
}

export function shouldRebuildArenaForTierChange(prevTier, nextTier) {
  if (!prevTier || !nextTier || prevTier === nextTier) return false;
  const bucket = (t) => (t === 'ultra_low' ? 0 : t === 'low' ? 1 : t === 'medium' ? 2 : 3);
  return bucket(prevTier) !== bucket(nextTier);
}

export const QUALITY_BUDGETS = Object.freeze({
  ultra_low: Object.freeze({
    pixelRatioDefault: 0.5,
    pixelRatioMax: 0.6,
    pixelRatioMin: 0.38,
    shadows: false,
    shadowMapSize: 256,
    ibl: false,
    dust: false,
    gtao: false,
    bloom: false,
    cameraFar: 92,
    vfxScale: 0.22,
    anisotropyCap: 1,
    proceduralTexScale: 0.25,
    maxBotsRecommended: 3,
  }),
  low: Object.freeze({
    pixelRatioDefault: 0.65,
    pixelRatioMax: 0.78,
    pixelRatioMin: 0.48,
    shadows: false,
    shadowMapSize: 512,
    ibl: false,
    dust: false,
    gtao: false,
    bloom: false,
    cameraFar: 128,
    vfxScale: 0.4,
    anisotropyCap: 2,
    proceduralTexScale: 0.5,
    maxBotsRecommended: 5,
  }),
  medium: Object.freeze({
    pixelRatioDefault: 1.0,
    pixelRatioMax: 1.0,
    pixelRatioMin: 0.62,
    shadows: true,
    shadowMapSize: 1024,
    ibl: true,
    dust: true,
    gtao: false,
    bloom: false,
    cameraFar: 185,
    vfxScale: 0.75,
    anisotropyCap: 4,
    proceduralTexScale: 1.0,
    maxBotsRecommended: 8,
  }),
  high: Object.freeze({
    pixelRatioDefault: 1.25,
    pixelRatioMax: 1.5,
    pixelRatioMin: 0.85,
    shadows: true,
    shadowMapSize: 2048,
    ibl: true,
    dust: true,
    gtao: false,
    bloom: true,
    cameraFar: 240,
    vfxScale: 1.0,
    anisotropyCap: 8,
    proceduralTexScale: 1.0,
    maxBotsRecommended: 11,
  }),
  ultra: Object.freeze({
    pixelRatioDefault: 1.75,
    pixelRatioMax: 2.0,
    pixelRatioMin: 1.0,
    shadows: true,
    shadowMapSize: 2048,
    ibl: true,
    dust: true,
    gtao: true,
    bloom: true,
    cameraFar: 280,
    vfxScale: 1.0,
    anisotropyCap: 16,
    proceduralTexScale: 1.0,
    maxBotsRecommended: 11,
  }),
  cinematic: Object.freeze({
    pixelRatioDefault: 2.0,
    pixelRatioMax: 2.0,
    pixelRatioMin: 1.25,
    shadows: true,
    shadowMapSize: 4096,
    ibl: true,
    dust: true,
    gtao: true,
    bloom: true,
    cameraFar: 320,
    vfxScale: 1.0,
    anisotropyCap: 16,
    proceduralTexScale: 1.0,
    maxBotsRecommended: 11,
  }),
});

export function classifyHardwareTier({
  cores = 4,
  mem = 4,
  isMobile = false,
  gpu = '',
  maxTex = 4096,
} = {}) {
  const g = String(gpu || '').toLowerCase();

  if (
    mem <= 2 ||
    maxTex <= 2048 ||
    (cores <= 2 && mem <= 4) ||
    /intel.*(hd graphics (2\d\d\d|3\d\d\d|4\d\d\d|50\d|51\d|60\d)|gma)|mali-400|mali-t7|mali-t8|adreno.*(3\d\d|4\d\d|50\d)|powervr.*ge8/.test(g)
  ) {
    return 'ultra_low';
  }
  if (/swiftshader|llvmpipe|software|basic render|angle.*warp/.test(g) || maxTex < 4096) {
    return 'low';
  }
  if (/\bintel.*(\bhd graphics|uhd graphics [0-5]|iris 5)|mali-t|mali-g5|adreno.*(3\d\d|4\d\d|5\d\d|61\d)|powervr/.test(g)) {
    return 'low';
  }
  if (isMobile) {
    if (/adreno.*(65\d|66\d|7\d\d)|apple gpu|xclipse|immortalis|mali-g7[789]|mali-g71/.test(g) && cores >= 6) {
      return mem >= 8 ? 'high' : 'medium';
    }
    if (mem >= 6 && cores >= 8) return 'medium';
    return 'low';
  }
  if (mem <= 4) {
    return 'low';
  }
  if (/rtx|gtx 1[06]|radeon rx|apple m[1-9]|arc a/.test(g) && cores >= 6) {
    return 'high';
  }
  if (/intel.*(uhd|iris|hd graphics)|radeon\s*\(tm\)\s*graphics|amd radeon graphics|vega/.test(g)) {
    return mem >= 8 ? 'medium' : 'low';
  }
  if (cores <= 4 && mem <= 4) {
    return 'low';
  }
  if (cores >= 12 && mem >= 8) {
    return 'high';
  }
  return 'medium';
}
