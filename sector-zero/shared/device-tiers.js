export const QUALITY_ORDER = Object.freeze(['ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic']);

export function isHighDetailTier(tier) {
  return tier === 'high' || tier === 'ultra' || tier === 'cinematic';
}

export function resolveEffectiveQuality(requested, detected) {
  const safeDetected = QUALITY_ORDER.includes(detected) ? detected : 'medium';
  if (!requested || requested === 'auto') return safeDetected;
  return QUALITY_ORDER.includes(requested) ? requested : safeDetected;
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
  if (/intel.*(uhd|iris|hd graphics)|radeon\(tm\) graphics|amd radeon graphics|vega/.test(g)) {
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
