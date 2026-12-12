export const HISTORY_RETENTION_MS = 1200;
export const HISTORY_CAPACITY = 32;

/**
 * Fixed-capacity circular buffer for per-player lag-compensation history.
 * Pre-allocates sample slots to avoid per-tick object and array allocations
 * while preserving chronological ordering and the 1200ms retention window.
 */
export class PlayerHistoryBuffer {
  constructor(capacity = HISTORY_CAPACITY, retentionMs = HISTORY_RETENTION_MS) {
    if (!Number.isInteger(capacity) || capacity < 2) {
      throw new RangeError(`PlayerHistoryBuffer capacity must be an integer >= 2, got ${capacity}`);
    }
    this._capacity = capacity;
    this._retentionMs = Math.max(0, Number(retentionMs) || 0);
    this._slots = new Array(capacity);
    for (let i = 0; i < capacity; i++) {
      this._slots[i] = { t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, crouching: false };
    }
    this._head = 0;
    this._count = 0;
  }

  get capacity() {
    return this._capacity;
  }

  get retentionMs() {
    return this._retentionMs;
  }

  get length() {
    return this._count;
  }

  clear() {
    this._head = 0;
    this._count = 0;
  }

  /**
   * Append a new sample in-place and expire samples older than retentionMs.
   */
  push(t, x, y, z, yaw = 0, pitch = 0, crouching = false) {
    let writeIdx;
    if (this._count === this._capacity) {
      writeIdx = this._head;
      this._head = (this._head + 1) % this._capacity;
    } else {
      writeIdx = (this._head + this._count) % this._capacity;
      this._count += 1;
    }

    const slot = this._slots[writeIdx];
    slot.t = t;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.yaw = yaw;
    slot.pitch = pitch;
    slot.crouching = !!crouching;

    const cutoff = t - this._retentionMs;
    while (this._count > 0 && this._slots[this._head].t < cutoff) {
      this._head = (this._head + 1) % this._capacity;
      this._count -= 1;
    }
  }

  /**
   * Access sample by chronological index (0 = oldest, length - 1 = newest).
   */
  at(index) {
    if (index < 0 || index >= this._count) return undefined;
    return this._slots[(this._head + index) % this._capacity];
  }

  oldest() {
    return this._count > 0 ? this._slots[this._head] : null;
  }

  newest() {
    return this._count > 0 ? this._slots[(this._head + this._count - 1) % this._capacity] : null;
  }

  /**
   * Return up to `limit` newest samples in chronological order as plain copies
   * (safe for serialization such as killcam trails).
   */
  getRecent(limit = 16) {
    const n = Math.min(this._count, Math.max(0, limit | 0));
    if (n === 0) return [];
    const out = new Array(n);
    const start = this._count - n;
    for (let i = 0; i < n; i++) {
      const s = this._slots[(this._head + start + i) % this._capacity];
      out[i] = {
        t: s.t,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        pitch: s.pitch,
        crouching: s.crouching,
      };
    }
    return out;
  }
}

/**
 * Compute a target's rewound position at `rewindTime` using chronological
 * interpolation across the circular buffer (including across wrap boundaries).
 */
export function getRewoundPosition(target, rewindTime) {
  const hist = target && target.history;
  const count = hist ? hist.length : 0;
  if (!count) {
    return { x: target.x, y: target.y, z: target.z, crouching: !!target.crouching };
  }

  const first = hist.at(0);
  if (rewindTime <= first.t) {
    return {
      t: first.t,
      x: first.x,
      y: first.y,
      z: first.z,
      yaw: first.yaw,
      pitch: first.pitch,
      crouching: first.crouching,
    };
  }

  for (let i = count - 1; i >= 1; i--) {
    const curr = hist.at(i);
    const prev = hist.at(i - 1);
    if (prev.t <= rewindTime && rewindTime <= curr.t) {
      const span = Math.max(1, curr.t - prev.t);
      const a = (rewindTime - prev.t) / span;
      return {
        x: prev.x + (curr.x - prev.x) * a,
        y: prev.y + (curr.y - prev.y) * a,
        z: prev.z + (curr.z - prev.z) * a,
        crouching: a < 0.5 ? prev.crouching : curr.crouching,
      };
    }
  }

  return { x: target.x, y: target.y, z: target.z, crouching: !!target.crouching };
}
