export function applyRadialDeadzone(x, y, deadzone = 0.18, curve = 1.65) {
  if (!(deadzone >= 0 && deadzone < 1 && curve > 0)) {
    return { x: 0, y: 0 };
  }
  const mag = Math.hypot(x, y);
  if (mag <= deadzone) {
    return { x: 0, y: 0 };
  }
  const scaled = Math.min((mag - deadzone) / (1 - deadzone), 1);
  const curved = Math.pow(scaled, curve);
  return {
    x: (x / mag) * curved,
    y: (y / mag) * curved,
  };
}

export class ActionBuffer {
  constructor(windowSec = 0.15) {
    this.window = windowSec;
    this._pressedAt = new Map();
  }

  press(action, now) {
    this._pressedAt.set(action, now);
  }

  consume(action, now) {
    const t = this._pressedAt.get(action);
    if (t === undefined || now - t > this.window) {
      return false;
    }
    this._pressedAt.delete(action);
    return true;
  }

  clear() {
    this._pressedAt.clear();
  }
}

export class InputManager {
  constructor({ onDeviceChange = null } = {}) {
    this.isTouchCapable =
      window.matchMedia?.('(pointer: coarse)').matches ?? navigator.maxTouchPoints > 0;
    this.activeDevice = this.isTouchCapable ? 'touch' : 'keyboard';
    this.onDeviceChange = onDeviceChange;
    this.gamepadConnected = false;
    this.buffer = new ActionBuffer(0.15);
    this._prevPadButtons = new Array(17).fill(false);

    window.addEventListener('gamepadconnected', () => {
      this.gamepadConnected = true;
      this.setActiveDevice('gamepad');
    });
    window.addEventListener('gamepaddisconnected', () => {
      this.gamepadConnected = this._getFirstGamepad() !== null;
      if (!this.gamepadConnected) {
        this.setActiveDevice(this.isTouchCapable ? 'touch' : 'keyboard');
      }
    });
  }

  setActiveDevice(device) {
    if (this.activeDevice === device) return;
    this.activeDevice = device;
    document.body.dataset.inputDevice = device;
    this.onDeviceChange?.(device);
  }

  _getFirstGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (p && p.connected) return p;
    }
    return null;
  }

  pollGamepad(dt, now, { isAds = false, adsScale = 1.0, sensitivity = 0.0022 } = {}) {
    const pad = this._getFirstGamepad();
    if (!pad) {
      return {
        connected: false,
        moveX: 0,
        moveY: 0,
        lookX: 0,
        lookY: 0,
        fireHeld: false,
        adsHeld: false,
        crouchHeld: false,
        jumpPressed: false,
        dashPressed: false,
        reloadPressed: false,
        weaponNextPressed: false,
        weaponPrevPressed: false,
        pausePressed: false,
        confirmPressed: false,
      };
    }

    const left = applyRadialDeadzone(pad.axes[0] || 0, pad.axes[1] || 0, 0.18, 1.35);
    const right = applyRadialDeadzone(pad.axes[2] || 0, pad.axes[3] || 0, 0.16, 1.85);

    const btn = (idx) => {
      const b = pad.buttons[idx];
      return !!(b && (b.pressed || b.value > 0.35));
    };
    const justPressed = (idx) => {
      const cur = btn(idx);
      const prev = this._prevPadButtons[idx];
      this._prevPadButtons[idx] = cur;
      return cur && !prev;
    };

    const jumpPressed = justPressed(0);
    const crouchHeld = btn(1);
    const reloadPressed = justPressed(2);
    const weaponNextPressed = justPressed(3) || justPressed(5);
    const dashPressed = justPressed(4) || justPressed(10);
    const adsHeld = btn(6);
    const fireHeld = btn(7);
    const pausePressed = justPressed(9);
    const confirmPressed = jumpPressed;
    const weaponPrevPressed = justPressed(14);

    if (
      Math.abs(left.x) > 0 ||
      Math.abs(left.y) > 0 ||
      Math.abs(right.x) > 0 ||
      Math.abs(right.y) > 0 ||
      fireHeld ||
      adsHeld ||
      jumpPressed ||
      pausePressed
    ) {
      this.setActiveDevice('gamepad');
    }

    if (jumpPressed) this.buffer.press('jump', now);
    if (dashPressed) this.buffer.press('dash', now);
    if (reloadPressed) this.buffer.press('reload', now);

    const turnRate = (1.6 + sensitivity * 460) * (isAds ? adsScale : 1.0);
    return {
      connected: true,
      moveX: left.x,
      moveY: -left.y,
      lookX: right.x * turnRate * dt,
      lookY: right.y * turnRate * dt,
      fireHeld,
      adsHeld,
      crouchHeld,
      jumpPressed,
      dashPressed,
      reloadPressed,
      weaponNextPressed,
      weaponPrevPressed,
      pausePressed,
      confirmPressed,
    };
  }
}

export async function requestMobileFullscreenLandscape() {
  try {
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) {
      await root.requestFullscreen();
    }
  } catch {}
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
    }
  } catch {}
}

export function detectHardwareTier(gl = null) {
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  let gpu = '';
  let maxTex = 4096;
  if (gl) {
    try {
      maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(
        ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || ''
      ).toLowerCase();
    } catch {}
  }

  if (/swiftshader|llvmpipe|software|basic render|angle.*warp/.test(gpu) || maxTex < 4096) {
    return 'low';
  }
  if (/intel.*(hd graphics|uhd graphics [0-5]|iris 5)|mali-t|mali-g5|adreno.*(3\d\d|4\d\d|5\d\d|61\d)|powervr/.test(gpu)) {
    return 'low';
  }
  if (isMobile) {
    if (/adreno.*(65\d|66\d|7\d\d)|apple gpu|xclipse|immortalis|mali-g7[789]|mali-g71/.test(gpu) && cores >= 6) {
      return mem >= 8 ? 'high' : 'medium';
    }
    if (mem >= 6 && cores >= 8) return 'medium';
    return 'low';
  }
  if (/rtx|gtx 1[06]|radeon rx|apple m[1-9]|arc a/.test(gpu) && cores >= 6) {
    return 'high';
  }
  if (cores <= 4 && mem <= 4) {
    return 'low';
  }
  if (cores >= 12 && mem >= 8) {
    return 'high';
  }
  return 'medium';
}
