import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INTRO_CONFIG,
  INTRO_MODES,
  TASK_STATUS,
  createLoadingManager,
  createIntroController,
  getIntroMode,
  setIntroMode,
  shouldPlayCinematicIntro,
} from '../public/js/intro-loader.js';

const REPO = path.resolve(import.meta.dirname, '..');

function makeMemStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Creator Identity Config & First-Launch / Subsequent / Disabled Modes
console.log('=== 1. Creator Config, First-Launch, Subsequent & Disabled Intro Modes ===');
{
  assert.equal(INTRO_CONFIG.gameTitle, 'SECTOR ZERO');
  assert.equal(INTRO_CONFIG.gameSubtitle, 'TACTICAL MULTIPLAYER EXPERIENCE');
  assert.equal(INTRO_CONFIG.creatorName, 'Mir Eashan Zaman', 'Official creator identity must be Mir Eashan Zaman');

  const st1 = makeMemStorage();
  assert.equal(getIntroMode(st1), INTRO_MODES.FIRST_LAUNCH);
  assert.equal(shouldPlayCinematicIntro(st1), true, 'First launch must play cinematic');

  const stSeen = makeMemStorage({ [INTRO_CONFIG.storageKeySeen]: '1' });
  assert.equal(shouldPlayCinematicIntro(stSeen), false, 'Subsequent launch skips cinematic under FIRST_LAUNCH');

  setIntroMode(stSeen, INTRO_MODES.EVERY_LAUNCH);
  assert.equal(shouldPlayCinematicIntro(stSeen), true, 'EVERY_LAUNCH plays cinematic even after seen');

  setIntroMode(st1, INTRO_MODES.DISABLED);
  assert.equal(shouldPlayCinematicIntro(st1), false, 'DISABLED skips cinematic even on first launch');
  console.log('  PASS: Creator placeholder config and intro mode preferences verified');
}

// 2. Real Loading Progress, Duplicate Prevention, Deferred & Optional Failures
console.log('\n=== 2. Real Loading Progress, Duplicate Prevention & Failure Tolerance ===');
{
  const lm = createLoadingManager();
  assert.equal(lm.getProgress().percent, 0, 'Must start at 0%, never fake progress');
  assert.equal(lm.getProgress().ready, false);

  assert.equal(lm.startTask('engine'), true);
  assert.equal(lm.startTask('engine'), false, 'Duplicate startTask must be prevented');
  assert.equal(lm.completeTask('engine'), true);
  assert.equal(lm.completeTask('engine'), false, 'Duplicate completeTask must be prevented');

  lm.startTask('core_assets');
  lm.completeTask('core_assets');
  lm.startTask('ui');
  lm.completeTask('ui');

  // Optional failures (audio unavailable, offline profile, delayed/failed backend) must not deadlock menu
  lm.startTask('audio');
  lm.failTask('audio', 'UNAVAILABLE');
  lm.startTask('profile');
  lm.failTask('profile', 'OFFLINE');
  assert.equal(lm.getProgress().ready, false, 'Must not be ready while multiplayer is still pending');
  assert.ok(lm.getProgress().percent < 100, 'Must never report 100% before all required tasks settle');

  lm.startTask('multiplayer');
  lm.completeTask('multiplayer', 'CONNECTED');
  assert.equal(lm.getProgress().percent, 100);
  assert.equal(lm.getProgress().ready, true);
  assert.equal(lm.getTask('maps').status, TASK_STATUS.DEFERRED, 'Map resources remain deferred');

  // Retry failed optional task succeeds
  const retried = await lm.retryTask('profile', async () => {});
  assert.equal(retried, true);
  assert.equal(lm.getTask('profile').status, TASK_STATUS.COMPLETE);
  console.log('  PASS: Real task progress, duplicate guards, optional failures, and retry verified');
}

// 3. Skip Intro (Never Cancels Async Init) & Replay Without Memory/Timer Leaks
console.log('\n=== 3. Skip Intro, Delayed Backend & 20-Cycle Replay Stability ===');
{
  const st = makeMemStorage();
  const lm = createLoadingManager();
  for (const id of ['engine', 'core_assets', 'audio', 'ui', 'profile']) {
    lm.startTask(id);
    lm.completeTask(id);
  }
  lm.startTask('multiplayer'); // Still pending (simulates delayed backend)

  const stages = [];
  const ctrl = createIntroController({
    loadingManager: lm,
    storage: st,
    onStageChange: (s) => stages.push(s),
    timings: { startupMs: 40, titleMs: 60, creatorMs: 60, fadeMs: 20 },
  });

  ctrl.start();
  assert.equal(ctrl.getStage(), 'startup');

  // Skipping while multiplayer is still initializing must move to 'loading', NOT skip essential init!
  ctrl.skip();
  assert.equal(ctrl.getStage(), 'loading', 'Skip must wait on loading screen until essential init settles');

  // Now delayed backend resolves -> smoothly transitions to menu
  lm.completeTask('multiplayer', 'CONNECTED');
  await sleep(60);
  assert.equal(ctrl.getStage(), 'menu', 'Must enter menu once delayed essential task completes');
  assert.equal(st.getItem(INTRO_CONFIG.storageKeySeen), '1', 'First launch marked seen');

  // Replay 20 times rapidly -> zero timer leaks and clean menu return
  for (let i = 0; i < 20; i++) {
    ctrl.replay();
    assert.equal(ctrl.getStage(), 'startup');
    ctrl.skip();
    assert.equal(ctrl.getStage(), 'menu');
    assert.equal(ctrl.getActiveTimerCount(), 0, 'Zero lingering timers after skip/replay');
  }
  ctrl.dispose();
  console.log('  PASS: Skip preserves essential async init, delayed backend resolves, 20x replay has 0 timer leaks');
}

// 4. HTML & CSS Structural Verification
console.log('\n=== 4. Intro Overlay, Creator Credit & Settings UI Checks ===');
{
  const html = fs.readFileSync(path.join(REPO, 'public/index.html'), 'utf8');
  for (const id of [
    'intro-overlay',
    'intro-stage-startup',
    'intro-stage-title',
    'intro-stage-creator',
    'intro-stage-loading',
    'btn-skip-intro',
    'btn-replay-intro',
    'opt-intro-mode',
    'lobby-creator-credit',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing Phase 10.5 UI element #${id}`);
  }
  assert.ok(!html.includes('[YOUR NAME]'), 'No [YOUR NAME] placeholder may remain in index.html');
  assert.ok(html.includes('MIR EASHAN ZAMAN'), 'Official creator identity must be present in index.html');
  const css = fs.readFileSync(path.join(REPO, 'public/style.css'), 'utf8');
  assert.ok(css.includes('#intro-overlay'), 'style.css must style #intro-overlay');
  assert.ok(css.includes('#btn-skip-intro'), 'style.css must style #btn-skip-intro');
  console.log('  PASS: All intro overlay, creator credit, skip, replay, and settings UI elements verified');
}

console.log('\nALL PHASE 10.5 CINEMATIC INTRO & INTELLIGENT LOADING CHECKS PASSED!');
