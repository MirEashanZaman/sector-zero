// Phase 10.5: Cinematic Intro, Configurable Creator Identity & Intelligent Loading Manager.
// Pure ES module (browser + Node testable) with zero artificial loading timers.

export const INTRO_CONFIG = Object.freeze({
  gameTitle: 'SECTOR ZERO',
  gameSubtitle: 'TACTICAL MULTIPLAYER EXPERIENCE',
  // Single documented creator identity configuration value.
  // Replace '[YOUR NAME]' with the actual creator name when ready.
  creatorName: '[YOUR NAME]',
  creatorPrefix: 'CREATED BY',
  storageKeyMode: 'sz_intro_mode_v1',
  storageKeySeen: 'sz_intro_seen_v1',
});

export const INTRO_MODES = Object.freeze({
  FIRST_LAUNCH: 'first_launch',
  EVERY_LAUNCH: 'every_launch',
  DISABLED: 'disabled',
});

export const TASK_STATUS = Object.freeze({
  PENDING: 'PENDING',
  INITIALIZING: 'INITIALIZING',
  COMPLETE: 'COMPLETE',
  DEFERRED: 'DEFERRED',
  FAILED: 'FAILED',
});

export const DEFAULT_LOADING_TASKS = Object.freeze([
  { id: 'engine', label: 'GAME ENGINE', priority: 'essential', required: true },
  { id: 'core_assets', label: 'CORE ASSETS', priority: 'essential', required: true },
  { id: 'audio', label: 'AUDIO SYSTEMS', priority: 'essential', required: true, optionalFailure: true },
  { id: 'ui', label: 'INTERFACE RESOURCES', priority: 'essential', required: true },
  { id: 'profile', label: 'PLAYER PROFILE', priority: 'essential', required: true, optionalFailure: true },
  { id: 'multiplayer', label: 'MULTIPLAYER SERVICES', priority: 'essential', required: true, optionalFailure: true },
  { id: 'operators', label: 'OPERATORS', priority: 'menu', required: false },
  { id: 'weapons', label: 'WEAPONS', priority: 'menu', required: false },
  { id: 'maps', label: 'MAP RESOURCES', priority: 'gameplay', required: false },
]);

export function getIntroMode(storage = null) {
  try {
    const val = storage?.getItem?.(INTRO_CONFIG.storageKeyMode);
    if (val === INTRO_MODES.FIRST_LAUNCH || val === INTRO_MODES.EVERY_LAUNCH || val === INTRO_MODES.DISABLED) {
      return val;
    }
  } catch {}
  return INTRO_MODES.FIRST_LAUNCH;
}

export function setIntroMode(storage, mode) {
  const safe = (mode === INTRO_MODES.FIRST_LAUNCH || mode === INTRO_MODES.EVERY_LAUNCH || mode === INTRO_MODES.DISABLED)
    ? mode
    : INTRO_MODES.FIRST_LAUNCH;
  try {
    storage?.setItem?.(INTRO_CONFIG.storageKeyMode, safe);
  } catch {}
  return safe;
}

export function shouldPlayCinematicIntro(storage = null) {
  const mode = getIntroMode(storage);
  if (mode === INTRO_MODES.DISABLED) return false;
  if (mode === INTRO_MODES.EVERY_LAUNCH) return true;
  try {
    return storage?.getItem?.(INTRO_CONFIG.storageKeySeen) !== '1';
  } catch {
    return true;
  }
}

export function markIntroSeen(storage = null) {
  try {
    storage?.setItem?.(INTRO_CONFIG.storageKeySeen, '1');
  } catch {}
}

/**
 * Centralized real loading progress manager.
 * Tracks actual task states without artificial timers or fabricated percentages.
 */
export function createLoadingManager(taskDefs = DEFAULT_LOADING_TASKS) {
  const tasks = new Map();
  const listeners = new Set();
  const startedSet = new Set();

  for (const def of taskDefs) {
    tasks.set(def.id, {
      id: def.id,
      label: def.label,
      priority: def.priority || 'essential',
      required: Boolean(def.required),
      optionalFailure: Boolean(def.optionalFailure),
      status: def.required ? TASK_STATUS.PENDING : TASK_STATUS.DEFERRED,
      detail: '',
      attempts: 0,
    });
  }

  function emit() {
    const snap = getSnapshot();
    for (const fn of listeners) {
      try { fn(snap); } catch {}
    }
  }

  function startTask(id, detail = '') {
    const t = tasks.get(id);
    if (!t) return false;
    if (t.status === TASK_STATUS.COMPLETE || t.status === TASK_STATUS.INITIALIZING) {
      return false; // Prevent duplicate initialization
    }
    startedSet.add(id);
    t.status = TASK_STATUS.INITIALIZING;
    t.attempts += 1;
    t.detail = detail;
    emit();
    return true;
  }

  function completeTask(id, detail = '') {
    const t = tasks.get(id);
    if (!t) return false;
    if (t.status === TASK_STATUS.COMPLETE) return false;
    t.status = TASK_STATUS.COMPLETE;
    t.detail = detail;
    emit();
    return true;
  }

  function deferTask(id, detail = 'ON DEMAND') {
    const t = tasks.get(id);
    if (!t) return false;
    t.status = TASK_STATUS.DEFERRED;
    t.detail = detail;
    emit();
    return true;
  }

  function failTask(id, reason = 'UNAVAILABLE') {
    const t = tasks.get(id);
    if (!t) return false;
    if (t.status === TASK_STATUS.COMPLETE) return false;
    t.status = TASK_STATUS.FAILED;
    t.detail = String(reason || 'UNAVAILABLE');
    emit();
    return true;
  }

  async function retryTask(id, asyncFn) {
    const t = tasks.get(id);
    if (!t || typeof asyncFn !== 'function') return false;
    t.status = TASK_STATUS.INITIALIZING;
    t.attempts += 1;
    t.detail = 'RETRYING';
    emit();
    try {
      await asyncFn();
      t.status = TASK_STATUS.COMPLETE;
      t.detail = '';
      emit();
      return true;
    } catch (err) {
      t.status = TASK_STATUS.FAILED;
      t.detail = String(err?.message || 'FAILED');
      emit();
      return false;
    }
  }

  function getProgress() {
    let requiredTotal = 0;
    let settled = 0;
    let fatalFailed = 0;
    for (const t of tasks.values()) {
      if (!t.required) continue;
      requiredTotal += 1;
      if (t.status === TASK_STATUS.COMPLETE) {
        settled += 1;
      } else if (t.status === TASK_STATUS.FAILED) {
        if (t.optionalFailure) settled += 1;
        else fatalFailed += 1;
      }
    }
    const percent = requiredTotal === 0 ? 100 : Math.round((settled / requiredTotal) * 100);
    return {
      percent,
      settled,
      requiredTotal,
      fatalFailed,
      ready: requiredTotal > 0 ? settled >= requiredTotal && fatalFailed === 0 : true,
    };
  }

  function getSnapshot() {
    const progress = getProgress();
    return {
      ...progress,
      tasks: [...tasks.values()].map((t) => ({ ...t })),
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    startTask,
    completeTask,
    deferTask,
    failTask,
    retryTask,
    getProgress,
    getSnapshot,
    subscribe,
    getTask: (id) => (tasks.has(id) ? { ...tasks.get(id) } : null),
  };
}

/**
 * Coordinates the 5-stage Hybrid Cinematic + Intelligent Loading sequence:
 *   Stage A (startup) -> Stage B (title) -> Stage C (creator) -> Stage D (loading) -> Stage E (menu)
 * Skipping skips ONLY cinematic presentation and never cancels essential initialization.
 * Replaying runs Stages A->B->C->E cleanly without re-initializing engine tasks or leaking timers.
 */
export function createIntroController({
  loadingManager,
  storage = null,
  onStageChange = null,
  onComplete = null,
  onCue = null,
  timings = { startupMs: 550, titleMs: 1350, creatorMs: 1200, fadeMs: 360 },
} = {}) {
  let stage = 'idle'; // idle | startup | title | creator | loading | menu
  let skipped = false;
  let replaying = false;
  let activeTimers = new Set();
  let unsubscribe = null;
  let completedOnce = false;

  function clearTimers() {
    for (const t of activeTimers) clearTimeout(t);
    activeTimers.clear();
  }

  function schedule(ms, fn) {
    const t = setTimeout(() => {
      activeTimers.delete(t);
      fn();
    }, ms);
    activeTimers.add(t);
    return t;
  }

  function setStage(next) {
    if (stage === next) return;
    stage = next;
    try { onStageChange?.(stage, { skipped, replaying }); } catch {}
  }

  function enterMenu() {
    clearTimers();
    replaying = false;
    markIntroSeen(storage);
    setStage('menu');
    if (!completedOnce) {
      completedOnce = true;
    }
    try { onComplete?.(); } catch {}
  }

  function checkReadyToEnterMenu() {
    if (stage !== 'loading') return;
    const prog = loadingManager ? loadingManager.getProgress() : { ready: true };
    if (prog.ready) {
      schedule(timings.fadeMs, () => {
        if (stage === 'loading') enterMenu();
      });
    }
  }

  function start() {
    if (stage !== 'idle') return false;
    if (loadingManager && !unsubscribe) {
      unsubscribe = loadingManager.subscribe(() => {
        if (stage === 'loading') checkReadyToEnterMenu();
      });
    }
    const playCinematic = shouldPlayCinematicIntro(storage);
    if (!playCinematic) {
      const prog = loadingManager ? loadingManager.getProgress() : { ready: true };
      if (prog.ready) {
        enterMenu();
      } else {
        setStage('loading');
        checkReadyToEnterMenu();
      }
      return true;
    }

    setStage('startup');
    schedule(timings.startupMs, () => {
      if (stage !== 'startup') return;
      setStage('title');
      try { onCue?.('title'); } catch {}
      schedule(timings.titleMs, () => {
        if (stage !== 'title') return;
        setStage('creator');
        try { onCue?.('creator'); } catch {}
        schedule(timings.creatorMs, () => {
          if (stage !== 'creator') return;
          const prog = loadingManager ? loadingManager.getProgress() : { ready: true };
          if (prog.ready) {
            enterMenu();
          } else {
            setStage('loading');
            checkReadyToEnterMenu();
          }
        });
      });
    });
    return true;
  }

  function skip() {
    if (stage === 'menu' || stage === 'idle') return false;
    skipped = true;
    clearTimers();
    if (replaying) {
      enterMenu();
      return true;
    }
    const prog = loadingManager ? loadingManager.getProgress() : { ready: true };
    if (prog.ready) {
      enterMenu();
    } else {
      setStage('loading');
      checkReadyToEnterMenu();
    }
    return true;
  }

  function replay() {
    clearTimers();
    skipped = false;
    replaying = true;
    setStage('startup');
    schedule(timings.startupMs, () => {
      if (stage !== 'startup') return;
      setStage('title');
      try { onCue?.('title'); } catch {}
      schedule(timings.titleMs, () => {
        if (stage !== 'title') return;
        setStage('creator');
        try { onCue?.('creator'); } catch {}
        schedule(timings.creatorMs, () => {
          if (stage !== 'creator') return;
          enterMenu();
        });
      });
    });
    return true;
  }

  function dismissForGameplay() {
    clearTimers();
    replaying = false;
    markIntroSeen(storage);
    setStage('menu');
  }

  function dispose() {
    clearTimers();
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  }

  return {
    start,
    skip,
    replay,
    dismissForGameplay,
    dispose,
    getStage: () => stage,
    isReplaying: () => replaying,
    getActiveTimerCount: () => activeTimers.size,
  };
}
