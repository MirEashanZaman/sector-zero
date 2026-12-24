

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

export function resolveCharacterAnimState({
  alive = true,
  grounded = true,
  stance = 'stand',
  crouching = false,
  reloading = false,
  speed = 0,
  hasWalkClip = false,
  currentState = null,
} = {}) {
  if (!alive) return CHAR_ANIM_STATES.DEATH;
  if (!grounded) return CHAR_ANIM_STATES.JUMP;
  if (stance === 'prone') return CHAR_ANIM_STATES.PRONE;
  if (crouching || stance === 'crouch') return CHAR_ANIM_STATES.CROUCH;
  if (reloading) return CHAR_ANIM_STATES.RELOAD;
  const runEnter = 4.6;
  const runExit = currentState === CHAR_ANIM_STATES.RUN ? 4.05 : runEnter;
  const walkEnter = 0.8;
  const walkExit = currentState === CHAR_ANIM_STATES.WALK ? 0.55 : walkEnter;
  if (speed > runExit) return CHAR_ANIM_STATES.RUN;
  if (speed > walkExit && hasWalkClip) return CHAR_ANIM_STATES.WALK;
  if (speed > (currentState === CHAR_ANIM_STATES.RUN ? 0.9 : 1.2) && !hasWalkClip) return CHAR_ANIM_STATES.RUN;
  return CHAR_ANIM_STATES.IDLE;
}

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

export function createCharacterAnimController({ actions = {}, mixer = null, root = null } = {}) {
  let state = CHAR_ANIM_STATES.IDLE;
  let previousState = CHAR_ANIM_STATES.IDLE;
  let currentAction = actions.Idle || Object.values(actions)[0] || null;
  let fireOverlayAction = null;
  let disposed = false;
  let smoothedSpeed = 0;
  let wasGrounded = true;
  let landingImpulse = 0;
  let hitFlinch = 0;
  let turnLean = 0;
  let idleBreathPhase = 0;
  const motionSnapshot = {
    smoothedSpeed: 0,
    landingImpulse: 0,
    hitFlinch: 0,
    turnLean: 0,
    idleBreath: 0,
  };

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
      const safeDt = Math.max(0, Math.min(0.1, Number(dt) || 0));
      const rawSpeed = Math.max(0, Number(input.speed) || 0);
      const alive = input.alive !== false;
      const grounded = input.grounded !== false;
      if (safeDt > 0) {
        const speedAlpha = 1 - Math.exp(-12 * safeDt);
        smoothedSpeed += (rawSpeed - smoothedSpeed) * speedAlpha;
        if (Math.abs(rawSpeed - smoothedSpeed) < 0.04) smoothedSpeed = rawSpeed;
      } else {
        smoothedSpeed = rawSpeed;
      }
      if (!wasGrounded && grounded && alive) {
        landingImpulse = Math.min(1, Math.max(landingImpulse, 0.85));
      }
      wasGrounded = grounded;
      if (!alive) {
        landingImpulse = 0;
        hitFlinch = 0;
        turnLean = 0;
      } else if (safeDt > 0) {
        landingImpulse *= Math.exp(-11 * safeDt);
        if (landingImpulse < 0.005) landingImpulse = 0;
        hitFlinch *= Math.exp(-14 * safeDt);
        if (hitFlinch < 0.005) hitFlinch = 0;
        const targetTurn = Math.max(-1, Math.min(1, (Number(input.turnRate) || 0) * 0.22));
        turnLean += (targetTurn - turnLean) * (1 - Math.exp(-10 * safeDt));
        idleBreathPhase = (idleBreathPhase + safeDt * 1.95) % (Math.PI * 2);
      }

      const nextState = resolveCharacterAnimState({
        alive,
        grounded,
        stance: input.stance || 'stand',
        crouching: Boolean(input.crouching),
        reloading: Boolean(input.reloading),
        speed: rawSpeed,
        hasWalkClip: Boolean(actions.Walk),
        currentState: state,
      });
      transitionToState(nextState, rawSpeed);

      if (actions.Run) {
        actions.Run.timeScale = Math.max(0.75, Math.min(1.55, Math.max(smoothedSpeed, rawSpeed * 0.65) / 7.2));
      }
      if (actions.Walk) {
        actions.Walk.timeScale = Math.max(0.7, Math.min(1.4, Math.max(smoothedSpeed, rawSpeed * 0.65) / 3.4));
      }
      if (mixer && typeof mixer.update === 'function') {
        mixer.update(dt);
      }
      motionSnapshot.smoothedSpeed = smoothedSpeed;
      motionSnapshot.landingImpulse = landingImpulse;
      motionSnapshot.hitFlinch = hitFlinch;
      motionSnapshot.turnLean = turnLean;
      motionSnapshot.idleBreath = alive && rawSpeed < 1.2 ? Math.sin(idleBreathPhase) : 0;
      return state;
    },
    triggerHitReaction(intensity = 0.7) {
      if (disposed || state === CHAR_ANIM_STATES.DEATH) return false;
      hitFlinch = Math.min(1, Math.max(hitFlinch, Math.max(0.15, Number(intensity) || 0.7)));
      return true;
    },
    getMotionSnapshot() {
      return motionSnapshot;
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
