const LAYOUT_STORAGE_KEY = 'sector_zero_hud_layout_v1';
const LAYOUT_BACKUP_KEY = 'sector_zero_hud_layout_v1_bak';
const LAYOUT_VERSION = 1;

export const HUD_PRESETS = {
  twoFinger: {
    'touch-joystick': { x: 13, y: 72, scale: 1.0, opacity: 0.85 },
    'touch-fire': { x: 86, y: 69, scale: 1.15, opacity: 0.92 },
    'touch-fire-left': { x: 11, y: 34, scale: 0.92, opacity: 0.82 },
    'touch-ads': { x: 89, y: 42, scale: 1.0, opacity: 0.85 },
    'touch-jump': { x: 76, y: 78, scale: 0.95, opacity: 0.85 },
    'touch-crouch': { x: 67, y: 80, scale: 0.92, opacity: 0.85 },
    'touch-dash': { x: 75, y: 58, scale: 0.92, opacity: 0.85 },
    'touch-reload': { x: 78, y: 39, scale: 0.9, opacity: 0.85 },
    'touch-pause': { x: 94, y: 12, scale: 0.85, opacity: 0.85 },
  },
  fourFingerClaw: {
    'touch-joystick': { x: 13, y: 74, scale: 1.0, opacity: 0.85 },
    'touch-fire': { x: 88, y: 72, scale: 1.05, opacity: 0.85 },
    'touch-fire-left': { x: 12, y: 24, scale: 1.25, opacity: 0.94 },
    'touch-ads': { x: 88, y: 24, scale: 1.2, opacity: 0.92 },
    'touch-jump': { x: 79, y: 36, scale: 1.0, opacity: 0.88 },
    'touch-crouch': { x: 79, y: 54, scale: 1.0, opacity: 0.88 },
    'touch-dash': { x: 22, y: 38, scale: 0.95, opacity: 0.85 },
    'touch-reload': { x: 70, y: 78, scale: 0.95, opacity: 0.85 },
    'touch-pause': { x: 50, y: 12, scale: 0.85, opacity: 0.85 },
  },
};

function clonePreset(name) {
  const src = HUD_PRESETS[name] || HUD_PRESETS.twoFinger;
  const out = {};
  for (const [id, cfg] of Object.entries(src)) {
    out[id] = { x: cfg.x, y: cfg.y, scale: cfg.scale, opacity: cfg.opacity };
  }
  return out;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function validateControls(raw) {
  const base = clonePreset('twoFinger');
  if (!raw || typeof raw !== 'object') return base;
  for (const id of Object.keys(base)) {
    const item = raw[id];
    if (item && typeof item === 'object') {
      base[id] = {
        x: clamp(Number(item.x) || base[id].x, 4, 96),
        y: clamp(Number(item.y) || base[id].y, 6, 94),
        scale: clamp(Number(item.scale) || base[id].scale, 0.6, 1.7),
        opacity: clamp(Number(item.opacity) || base[id].opacity, 0.25, 1.0),
      };
    }
  }
  return base;
}

export class TouchLayoutManager {
  constructor() {
    this.controls = this.load();
    this.editing = false;
    this.selectedId = null;
    this._dragId = null;
    this._dragPointerId = null;
    this._editorBar = document.getElementById('hud-editor-bar');
    this._selectedLabel = document.getElementById('hud-ed-selected');
    this._sizeSlider = document.getElementById('hud-ed-size');
    this._sizeVal = document.getElementById('hud-ed-size-val');
    this._opacitySlider = document.getElementById('hud-ed-opacity');
    this._opacityVal = document.getElementById('hud-ed-opacity-val');
    this._presetSelect = document.getElementById('hud-ed-preset');
    this._btnReset = document.getElementById('hud-ed-reset');
    this._btnSave = document.getElementById('hud-ed-save');
    this._onClose = null;
    this.onCloudSave = null;

    this._bindEditorUI();
    this.applyAll();
  }

  syncFromCloud(cloudControls) {
    if (!cloudControls || typeof cloudControls !== 'object') return;
    this.controls = validateControls(cloudControls);
    this.applyAll();
    try {
      localStorage.setItem(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({ version: LAYOUT_VERSION, controls: this.controls })
      );
    } catch {}
  }

  load() {
    for (const key of [LAYOUT_STORAGE_KEY, LAYOUT_BACKUP_KEY]) {
      try {
        const str = localStorage.getItem(key);
        if (!str) continue;
        const parsed = JSON.parse(str);
        if (parsed && parsed.version === LAYOUT_VERSION && parsed.controls) {
          return validateControls(parsed.controls);
        }
      } catch {}
    }
    return clonePreset('twoFinger');
  }

  save() {
    const payload = JSON.stringify({
      version: LAYOUT_VERSION,
      controls: this.controls,
    });
    try {
      const prev = localStorage.getItem(LAYOUT_STORAGE_KEY);
      if (prev) localStorage.setItem(LAYOUT_BACKUP_KEY, prev);
      localStorage.setItem(LAYOUT_STORAGE_KEY, payload);
    } catch {}
    this.onCloudSave?.(this.controls);
  }

  applyControl(id) {
    const el = document.getElementById(id);
    const cfg = this.controls[id];
    if (!el || !cfg) return;
    el.style.left = `${cfg.x}%`;
    el.style.top = `${cfg.y}%`;
    el.style.transform = `translate(-50%, -50%) scale(${cfg.scale})`;
    el.style.opacity = String(cfg.opacity);
  }

  applyAll() {
    for (const id of Object.keys(this.controls)) {
      this.applyControl(id);
    }
  }

  selectControl(id) {
    this.selectedId = id;
    for (const cid of Object.keys(this.controls)) {
      const el = document.getElementById(cid);
      if (el) el.classList.toggle('hud-ed-active', cid === id);
    }
    const cfg = this.controls[id];
    if (!cfg) return;
    if (this._selectedLabel) {
      this._selectedLabel.textContent = id.replace('touch-', '').toUpperCase();
    }
    if (this._sizeSlider) {
      this._sizeSlider.value = String(Math.round(cfg.scale * 100));
    }
    if (this._sizeVal) {
      this._sizeVal.textContent = `${Math.round(cfg.scale * 100)}%`;
    }
    if (this._opacitySlider) {
      this._opacitySlider.value = String(Math.round(cfg.opacity * 100));
    }
    if (this._opacityVal) {
      this._opacityVal.textContent = `${Math.round(cfg.opacity * 100)}%`;
    }
  }

  openEditor(onClose = null) {
    this.editing = true;
    this._onClose = onClose;
    document.body.classList.add('hud-editing');
    this._editorBar?.classList.remove('hidden');
    this.applyAll();
    this.selectControl(this.selectedId || 'touch-fire');
  }

  closeEditor(saveChanges = true) {
    if (saveChanges) this.save();
    this.editing = false;
    this._dragId = null;
    this._dragPointerId = null;
    document.body.classList.remove('hud-editing');
    this._editorBar?.classList.add('hidden');
    for (const cid of Object.keys(this.controls)) {
      document.getElementById(cid)?.classList.remove('hud-ed-active');
    }
    this._onClose?.();
  }

  _bindEditorUI() {
    for (const id of Object.keys(this.controls)) {
      const el = document.getElementById(id);
      if (!el) continue;

      el.addEventListener('pointerdown', (e) => {
        if (!this.editing) return;
        e.preventDefault();
        e.stopPropagation();
        this.selectControl(id);
        this._dragId = id;
        this._dragPointerId = e.pointerId;
        el.setPointerCapture?.(e.pointerId);
      });

      el.addEventListener('pointermove', (e) => {
        if (!this.editing || this._dragId !== id || e.pointerId !== this._dragPointerId) return;
        e.preventDefault();
        const xPct = clamp((e.clientX / Math.max(1, window.innerWidth)) * 100, 4, 96);
        const yPct = clamp((e.clientY / Math.max(1, window.innerHeight)) * 100, 6, 94);
        this.controls[id].x = Number(xPct.toFixed(1));
        this.controls[id].y = Number(yPct.toFixed(1));
        this.applyControl(id);
      });

      const endDrag = (e) => {
        if (this._dragId === id && e.pointerId === this._dragPointerId) {
          this._dragId = null;
          this._dragPointerId = null;
        }
      };
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
    }

    this._sizeSlider?.addEventListener('input', () => {
      if (!this.selectedId || !this.controls[this.selectedId]) return;
      const pct = Number(this._sizeSlider.value);
      this.controls[this.selectedId].scale = clamp(pct / 100, 0.6, 1.7);
      if (this._sizeVal) this._sizeVal.textContent = `${pct}%`;
      this.applyControl(this.selectedId);
    });

    this._opacitySlider?.addEventListener('input', () => {
      if (!this.selectedId || !this.controls[this.selectedId]) return;
      const pct = Number(this._opacitySlider.value);
      this.controls[this.selectedId].opacity = clamp(pct / 100, 0.25, 1.0);
      if (this._opacityVal) this._opacityVal.textContent = `${pct}%`;
      this.applyControl(this.selectedId);
    });

    this._presetSelect?.addEventListener('change', () => {
      const presetName = this._presetSelect.value;
      this.controls = clonePreset(presetName);
      this.applyAll();
      this.selectControl(this.selectedId || 'touch-fire');
    });

    this._btnReset?.addEventListener('click', () => {
      const presetName = this._presetSelect?.value || 'twoFinger';
      this.controls = clonePreset(presetName);
      this.applyAll();
      this.selectControl(this.selectedId || 'touch-fire');
    });

    this._btnSave?.addEventListener('click', () => {
      this.closeEditor(true);
    });
  }
}
