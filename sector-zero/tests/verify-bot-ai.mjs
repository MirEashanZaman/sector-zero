import assert from 'node:assert/strict';
import { BOT_DIFFICULTIES, getBotDifficulty, normalizeBotDifficulty } from '../shared/bot-difficulty.js';

const easy = getBotDifficulty('easy');
const med = getBotDifficulty('medium');
const hard = getBotDifficulty('hard');

console.log('=== 1. Bot Difficulty Normalization ===');
assert.equal(normalizeBotDifficulty('EASY'), 'easy');
assert.equal(normalizeBotDifficulty('Hard'), 'hard');
assert.equal(normalizeBotDifficulty('unknown'), 'medium');
assert.equal(normalizeBotDifficulty(''), 'medium');
assert.equal(Object.keys(BOT_DIFFICULTIES).length, 3);
console.log('  PASS: easy / medium / hard normalized with safe fallback');

console.log('\n=== 2. Monotonic Fairness & Skill Curves (game-ai + fps-shooter) ===');
assert.ok(easy.reactionMs > med.reactionMs && med.reactionMs > hard.reactionMs);
assert.ok(hard.reactionMs >= 200);
assert.ok(easy.earlyMissShots >= med.earlyMissShots && med.earlyMissShots >= hard.earlyMissShots && hard.earlyMissShots >= 1);
assert.ok(easy.earlySpread > med.earlySpread && med.earlySpread > hard.earlySpread);
assert.ok(easy.settledSpread > med.settledSpread && med.settledSpread > hard.settledSpread);
assert.ok(easy.fireIntervalScale > med.fireIntervalScale && med.fireIntervalScale > hard.fireIntervalScale);
assert.ok(easy.aimTurnRate < med.aimTurnRate && med.aimTurnRate < hard.aimTurnRate);
assert.ok(easy.moveSpeedScale < med.moveSpeedScale && med.moveSpeedScale < hard.moveSpeedScale);
assert.ok(easy.memoryMs < med.memoryMs && med.memoryMs < hard.memoryMs);
console.log(`  EASY  : react=${easy.reactionMs}ms | spread=${easy.earlySpread}/${easy.settledSpread} | speed=${easy.moveSpeedScale}x | memory=${easy.memoryMs}ms`);
console.log(`  MEDIUM: react=${med.reactionMs}ms | spread=${med.earlySpread}/${med.settledSpread} | speed=${med.moveSpeedScale}x | memory=${med.memoryMs}ms`);
console.log(`  HARD  : react=${hard.reactionMs}ms | spread=${hard.earlySpread}/${hard.settledSpread} | speed=${hard.moveSpeedScale}x | memory=${hard.memoryMs}ms`);

console.log('\nALL BOT AI DIFFICULTY CHECKS PASSED!');
