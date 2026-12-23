// Centralized animation state foundation for SECTOR ZERO (Phase 9.3).
// Provides explicit state enums, transition priority, interruption rules,
// smooth crossfade blending, zero per-frame allocations, and mixer telemetry.

export const CHAR_ANIM_STATES = Object.freeze({
  IDLE: 'Idle',
  WALK: 'Walk',
  RUN: 'Run',
  JUMP: 'Jump',
  CROUCH: 'Crouch',
  PRONE: 'Prone',
  RELOAD: 'Reload',
  DEATH: 'Death',
});

export const CHAR_STATE_PRIORITY = Object.freeze({
  Idle: 0,
  Walk: 1,
  Run: 2,
  Reload: 3,
  Crouch: 4,
  Prone: 5,
  Jump: 6,
  Death: 10,
});

export const CHAR_BLEND_DURATIONS = Object.freeze({
  Idle: 0.2,
  Walk: 0.16,
  Run: 0.14,
  Jump: 0.12,
  Crouch: 0.14,
  Prone: 0.18,
  Reload: 0.12,
  Death: 0.1,
});

export const VM_ANIM_STATES = Object.freeze({
  IDLE: 'IDLE',
  EQUIP: 'EQUIP',
  SWITCH: 'SWITCH',
  RELOAD: 'RELOAD',
  ADS: 'ADS',
  SPRINT: 'SPRINT',
  SLIDE: 'SLIDE',
  INSPECT: 'INSPECT',
});

export const VM_STATE_PRIORITY = Object.freeze({
  IDLE: 0,
  SPRINT: 1,
  INSPECT: 2,
  ADS: 3,
  SLIDE: 4,
  RELOAD: 5,
  EQUIP: 6,
  SWITCH: 7,
});

// Active mixer/controller registry for live profiling & leak verification.
const activeCharControllers = new Set();

export function getAnimationTelemetry() {
  let activeMixers = 0;
  let activeActions = 0;
  for (const ctrl of activeCharControllers) {
    if (ctrl.hasMixer()) activeMixers += 1;
    activeActions += ctrl.getActiveActionCount();
  }
  return {
    activeControllers: activeCharControllers.size,
    activeMixers,
    activeActions,
  };
}

export function isCharStateInterruptible(fromState, toState) {
  if (fromState === CHAR_ANIM_STATES.DEATH) {
    return toState === CHAR_ANIM_STATES.IDLE;
  }
  const fromPri = CHAR_STATE_PRIORITY[fromState] ?? 0;
  const toPri = CHAR_STATE_PRIORITY[toState] ?? 0;
  return toPri >= fromPri || fromState !== CHAR_ANIM_STATES.DEATH;
}

/**
 * Resolves the target third-person character state from authoritative movement/combat inputs.
 * Priority: DEATH > JUMP > PRONE > CROUCH > RELOAD > RUN > WALK > IDLE.
 */
export function resolveCharacterAnimState({
  alive = true,
  grounded = true,
  stance = 'stand',
  crouching = false,
  reloading = false,
  speed = 0,
  hasWalkClip = false,
} = {}) {
  if (!alive) return CHAR_ANIM_STATES.DEATH;
  if (!grounded) return CHAR_ANIM_STATES.JUMP;
  if (stance === 'prone') return CHAR_ANIM_STATES.PRONE;
  if (crouching || stance === 'crouch') return CHAR_ANIM_STATES.CROUCH;
  if (reloading) return CHAR_ANIM_STATES.RELOAD;
  if (speed > 4.6) return CHAR_ANIM_STATES.RUN;
  if (speed > 0.8 && hasWalkClip) return CHAR_ANIM_STATES.WALK;
  if (speed > 1.2 && !hasWalkClip) return CHAR_ANIM_STATES.RUN;
  return CHAR_ANIM_STATES.IDLE;
}

/**
 * Resolves the concrete AnimationAction clip to play for a logical state,
 * falling back cleanly when a model does not ship a dedicated clip for that state.
 */
export function resolveClipForCharState(state, actions, speed = 0) {
  if (!actions) return null;
  if (actions[state]) return actions[state];
  if (state === CHAR_ANIM_STATES.CROUCH) {
    if (speed > 0.8 && actions.Walk) return actions.Walk;
    return actions.Idle || null;
  }
  if (state === CHAR_ANIM_STATES.RELOAD) {
    if (speed > 4.6 && actions.Run) return actions.Run;
    if (speed > 0.8 && actions.Walk) return actions.Walk;
    return actions.Idle || null;
  }
  if (state === CHAR_ANIM_STATES.DEATH) {
    return actions.Idle || null;
  }
  return actions.Idle || Object.values(actions)[0] || null;
}

/**
 * Centralized third-person character animation state controller.
 * Wraps a Three.js AnimationMixer + mapped AnimationActions with explicit
 * state transitions, priority/interruption handling, and idempotent disposal.
 */
export function createCharacterAnimController({ actions = {}, mixer = null, root = null } = {}) {
  let state = CHAR_ANIM_STATES.IDLE;
  let previousState = CHAR_ANIM_STATES.IDLE;
  let currentAction = actions.Idle || Object.values(actions)[0] || null;
  let fireOverlayAction = null;
  let disposed = false;

  if (currentAction && typeof currentAction.play === 'function') {
    currentAction.play();
  }

  function transitionToState(nextState, speed = 0, durationOverride = null) {
    if (disposed) return false;
    const changed = nextState !== state;
    if (changed) {
      previousState = state;
      state = nextState;
      if (nextState === CHAR_ANIM_STATES.DEATH && fireOverlayAction) {
        fireOverlayAction.stop?.();
        fireOverlayAction = null;
      }
    }

    const nextAction = resolveClipForCharState(nextState, actions, speed);
    if (nextAction && nextAction !== currentAction) {
      const dur = durationOverride ?? CHAR_BLEND_DURATIONS[nextState] ?? 0.16;
      nextAction.reset?.();
      nextAction.play?.();
      if (currentAction && typeof currentAction.crossFadeTo === 'function') {
        currentAction.crossFadeTo(nextAction, dur, false);
      }
      currentAction = nextAction;
      return true;
    }
    return changed;
  }

  const controller = {
    update(dt, input = {}) {
      if (disposed) return state;
      const speed = input.speed || 0;
      const nextState = resolveCharacterAnimState({
        alive: input.alive !== false,
        grounded: input.grounded !== false,
        stance: input.stance || 'stand',
        crouching: Boolean(input.crouching),
        reloading: Boolean(input.reloading),
        speed,
        hasWalkClip: Boolean(actions.Walk),
      });
      transitionToState(nextState, speed);

      if (actions.Run) {
        actions.Run.timeScale = Math.max(0.75, Math.min(1.55, speed / 7.2));
      }
      if (actions.Walk) {
        actions.Walk.timeScale = Math.max(0.7, Math.min(1.4, speed / 3.4));
      }
      if (mixer && typeof mixer.update === 'function') {
        mixer.update(dt);
      }
      return state;
    },
    triggerFire() {
      if (disposed || state === CHAR_ANIM_STATES.DEATH) return false;
      const fireAct = actions.FireUpper || actions.Fire || null;
      if (!fireAct) return false;
      fireAct.reset?.();
      fireAct.setEffectiveWeight?.(1);
      fireAct.play?.();
      fireOverlayAction = fireAct;
      return true;
    },
    getState() {
      return state;
    },
    getPreviousState() {
      return previousState;
    },
    getCurrentAction() {
      return currentAction;
    },
    hasMixer() {
      return !disposed && Boolean(mixer);
    },
    getActiveActionCount() {
      if (disposed) return 0;
      let count = 0;
      if (currentAction) count += 1;
      if (fireOverlayAction && fireOverlayAction.isRunning?.()) count += 1;
      return count;
    },
    isDisposed() {
      return disposed;
    },
    dispose() {
      if (disposed) return false;
      disposed = true;
      activeCharControllers.delete(controller);
      if (fireOverlayAction) {
        fireOverlayAction.stop?.();
        fireOverlayAction = null;
      }
      currentAction = null;
      if (mixer) {
        mixer.stopAllAction?.();
        if (root) mixer.uncacheRoot?.(root);
      }
      return true;
    },
  };

  activeCharControllers.add(controller);
  return controller;
}

/**
 * Centralized first-person weapon animation state controller.
 * Enforces explicit state priority, clean interruption (e.g., switch/fire cancels inspect,
 * switch cancels reload), and zero per-frame object allocations.
 */
export function createViewmodelAnimController() {
  let state = VM_ANIM_STATES.IDLE;
  let previousState = VM_ANIM_STATES.IDLE;
  let swapTimer = 0;
  let swapDuration = 0.28;
  let swapKind = VM_ANIM_STATES.SWITCH;
  let inspectTimer = 0;
  let inspectDuration = 1.55;
  let adsBlend = 0;
  let sprintBlend = 0;
  let slideBlend = 0;
  let reloadBlend = 0;
  let airBlend = 0;
  let interruptedReload = false;

  // Reusable snapshot object to guarantee zero per-frame allocations.
  const snapshot = {
    state: VM_ANIM_STATES.IDLE,
    previousState: VM_ANIM_STATES.IDLE,
    swapTimer: 0,
    swapProgress: 0,
    inspectTimer: 0,
    inspectProgress: 0,
    adsBlend: 0,
    sprintBlend: 0,
    slideBlend: 0,
    reloadBlend: 0,
    airBlend: 0,
    interruptedReload: false,
  };

  function setState(next) {
    if (next !== state) {
      previousState = state;
      state = next;
    }
  }

  return {
    triggerEquip(duration = 0.28) {
      if (state === VM_ANIM_STATES.RELOAD || reloadBlend > 0.05) interruptedReload = true;
      swapKind = VM_ANIM_STATES.EQUIP;
      swapDuration = Math.max(0.01, duration);
      swapTimer = swapDuration;
      inspectTimer = 0;
      setState(VM_ANIM_STATES.EQUIP);
    },
    triggerSwitch(duration = 0.28) {
      if (state === VM_ANIM_STATES.RELOAD || reloadBlend > 0.05) interruptedReload = true;
      swapKind = VM_ANIM_STATES.SWITCH;
      swapDuration = Math.max(0.01, duration);
      swapTimer = swapDuration;
      inspectTimer = 0;
      setState(VM_ANIM_STATES.SWITCH);
    },
    triggerInspect(duration = 1.55) {
      // Cannot start inspect during higher-priority actions
      if (
        swapTimer > 0 ||
        state === VM_ANIM_STATES.RELOAD ||
        state === VM_ANIM_STATES.ADS ||
        state === VM_ANIM_STATES.SLIDE
      ) {
        return false;
      }
      inspectDuration = Math.max(0.1, duration);
      inspectTimer = inspectDuration;
      setState(VM_ANIM_STATES.INSPECT);
      return true;
    },
    triggerFire() {
      sprintBlend = 0;
      if (inspectTimer > 0) {
        inspectTimer = 0;
        if (state === VM_ANIM_STATES.INSPECT) setState(VM_ANIM_STATES.IDLE);
      }
    },
    cancelInspect() {
      inspectTimer = 0;
      if (state === VM_ANIM_STATES.INSPECT) setState(VM_ANIM_STATES.IDLE);
    },
    update(dt, { isReloading = false, isAds = false, isSliding = false, isSprinting = false, grounded = true, moveSpeed = 0 } = {}) {
      if (swapTimer > 0) swapTimer = Math.max(0, swapTimer - dt);

      // Interrupt inspect immediately on higher-priority state or sprint movement
      if (inspectTimer > 0) {
        if (swapTimer > 0 || isReloading || isAds || isSliding || isSprinting || moveSpeed > 6.5) {
          inspectTimer = 0;
        } else {
          inspectTimer = Math.max(0, inspectTimer - dt);
        }
      }

      const activeReload = isReloading && swapTimer <= 0;
      const targetReload = activeReload ? 1 : 0;
      reloadBlend += (targetReload - reloadBlend) * (1 - Math.exp(-(activeReload ? 18 : 14) * dt));
      if (reloadBlend < 0.005 && !activeReload) {
        reloadBlend = 0;
        interruptedReload = false;
      }

      const targetAir = grounded ? 0 : 1;
      airBlend += (targetAir - airBlend) * (1 - Math.exp(-10 * dt));

      const targetAds = isAds && !activeReload && !isSliding && swapTimer <= 0 ? 1 : 0;
      adsBlend += (targetAds - adsBlend) * (1 - Math.exp(-15 * dt));

      const targetSlide = isSliding ? 1 : 0;
      slideBlend += (targetSlide - slideBlend) * (1 - Math.exp(-12 * dt));

      const targetSprint = isSprinting && !isAds && !activeReload && !isSliding && swapTimer <= 0 ? 1 : 0;
      sprintBlend += (targetSprint - sprintBlend) * (1 - Math.exp(-10 * dt));

      // Authoritative priority resolution: SWITCH/EQUIP > RELOAD > SLIDE > ADS > INSPECT > SPRINT > IDLE
      if (swapTimer > 0) {
        setState(swapKind);
      } else if (activeReload) {
        setState(VM_ANIM_STATES.RELOAD);
      } else if (isSliding) {
        setState(VM_ANIM_STATES.SLIDE);
      } else if (isAds) {
        setState(VM_ANIM_STATES.ADS);
      } else if (inspectTimer > 0) {
        setState(VM_ANIM_STATES.INSPECT);
      } else if (isSprinting) {
        setState(VM_ANIM_STATES.SPRINT);
      } else {
        setState(VM_ANIM_STATES.IDLE);
      }

      snapshot.state = state;
      snapshot.previousState = previousState;
      snapshot.swapTimer = swapTimer;
      snapshot.swapProgress = swapTimer > 0 ? swapTimer / swapDuration : 0;
      snapshot.inspectTimer = inspectTimer;
      snapshot.inspectProgress = inspectTimer > 0 ? 1 - inspectTimer / inspectDuration : 0;
      snapshot.adsBlend = adsBlend;
      snapshot.sprintBlend = sprintBlend;
      snapshot.slideBlend = slideBlend;
      snapshot.reloadBlend = reloadBlend;
      snapshot.airBlend = airBlend;
      snapshot.interruptedReload = interruptedReload;
      return snapshot;
    },
    getState() {
      return state;
    },
    getPreviousState() {
      return previousState;
    },
    getSnapshot() {
      return snapshot;
    },
  };
}
