export const BOT_DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    id: 'easy',
    label: 'EASY',
    reactionMs: 650,
    earlyMissShots: 3,
    earlySpread: 0.14,
    settledSpread: 0.075,
    fireIntervalScale: 2.05,
    aimTurnRate: 5.0,
    moveSpeedScale: 0.62,
    strafeWeight: 0.55,
    strafeFlipMinMs: 1400,
    strafeFlipRangeMs: 1000,
    jumpChance: 0.008,
    pickupHpThreshold: 40,
    aimHeightOffset: 1.12,
    memoryMs: 1500,
    crouchInCombat: false,
  }),
  medium: Object.freeze({
    id: 'medium',
    label: 'MEDIUM',
    reactionMs: 380,
    earlyMissShots: 2,
    earlySpread: 0.085,
    settledSpread: 0.036,
    fireIntervalScale: 1.45,
    aimTurnRate: 9.0,
    moveSpeedScale: 0.78,
    strafeWeight: 0.85,
    strafeFlipMinMs: 900,
    strafeFlipRangeMs: 1000,
    jumpChance: 0.025,
    pickupHpThreshold: 55,
    aimHeightOffset: 1.25,
    memoryMs: 3500,
    crouchInCombat: false,
  }),
  hard: Object.freeze({
    id: 'hard',
    label: 'HARD',
    reactionMs: 210,
    earlyMissShots: 1,
    earlySpread: 0.045,
    settledSpread: 0.016,
    fireIntervalScale: 1.12,
    aimTurnRate: 14.5,
    moveSpeedScale: 0.94,
    strafeWeight: 1.0,
    strafeFlipMinMs: 550,
    strafeFlipRangeMs: 650,
    jumpChance: 0.055,
    pickupHpThreshold: 70,
    aimHeightOffset: 1.42,
    memoryMs: 6000,
    crouchInCombat: true,
  }),
});

export function normalizeBotDifficulty(value) {
  const key = String(value || 'medium').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(BOT_DIFFICULTIES, key) ? key : 'medium';
}

export function getBotDifficulty(value) {
  return BOT_DIFFICULTIES[normalizeBotDifficulty(value)];
}
