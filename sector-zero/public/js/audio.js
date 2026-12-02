// Realistic War Combat Spatial Web Audio Engine (audio-design + game-feel + fps-shooter):
// - Bus hierarchy: Master (-1 dB limiter) <- SFX / Reverb (concrete canyon IR) / Ambience / UI
// - Multi-layered ballistic firearms: bolt snap + sub-bass chest thump + muzzle blast + reverb tail
// - Distant warzone ambience (subtle far artillery & skirmish bursts)
// - HRTF 3D PannerNode + wall-occlusion lowpass filtering + surface-aware combat boot footsteps

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxBus = null;
    this.reverbBus = null;
    this.reverbNode = null;
    this.ambienceBus = null;
    this.uiBus = null;
    this.limiter = null;
    this.volume = 0.75;
    this.muted = false;
    this._ambienceStarted = false;
    this._warTimer = null;
  }

  _sliderToGain(v) {
    if (v <= 0.001) return 0;
    return Math.pow(v, 1.45);
  }

  _buildUrbanReverbIR(duration = 1.35, decay = 3.2) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        // Subtle early reflections off concrete walls + smooth tail
        const white = Math.random() * 2 - 1;
        lp = lp * 0.65 + white * 0.35;
        data[i] = lp * env;
      }
    }
    return buf;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();

      // -1 dBTP safety limiter on Master (prevents clipping during heavy firefights)
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5;
      this.limiter.knee.value = 4;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.0015;
      this.limiter.release.value = 0.1;
      this.limiter.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this._sliderToGain(this.volume);
      this.masterGain.connect(this.limiter);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 1.15;
      this.sfxBus.connect(this.masterGain);

      // Concrete battlefield reverb bus (lowpass-filtered so tail sounds warm & distant)
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this._buildUrbanReverbIR(1.35, 3.4);
      const revFilter = this.ctx.createBiquadFilter();
      revFilter.type = 'lowpass';
      revFilter.frequency.value = 2200;
      this.reverbBus = this.ctx.createGain();
      this.reverbBus.gain.value = 0.42;
      this.reverbBus.connect(this.reverbNode);
      this.reverbNode.connect(revFilter);
      revFilter.connect(this.masterGain);

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = 0.2;
      this.ambienceBus.connect(this.masterGain);

      this.uiBus = this.ctx.createGain();
      this.uiBus.gain.value = 1.0;
      this.uiBus.connect(this.masterGain);

      this._startAmbience();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx.state === 'running';
  }

  isRunning() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  _ready() {
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.muted) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  _startAmbience() {
    if (this._ambienceStarted || !this.ctx) return;
    this._ambienceStarted = true;

    // 1. Warzone wind & distant rubble rumble bed
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.035 * (Math.random() * 2 - 1)) / 1.035;
      d[i] = last * 1.5;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 210;

    const g = this.ctx.createGain();
    g.gain.value = 0.22;

    src.connect(lp);
    lp.connect(g);
    g.connect(this.ambienceBus);
    src.start();

    // 2. Subtle distant artillery & far skirmish bursts (never masks local footsteps)
    const scheduleDistantWar = () => {
      const delayMs = 3600 + Math.random() * 5200;
      this._warTimer = setTimeout(() => {
        if (this.ctx && this.ctx.state === 'running' && !this.muted) {
          this._playDistantWarEvent();
        }
        scheduleDistantWar();
      }, delayMs);
    };
    scheduleDistantWar();
  }

  _playDistantWarEvent() {
    if (!this.ctx || this.muted) return;
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    const dest = pan ? pan : this.ambienceBus;
    if (pan) {
      pan.pan.value = (Math.random() * 2 - 1) * 0.85;
      pan.connect(this.ambienceBus);
    }

    if (Math.random() < 0.55) {
      // Distant muffled artillery boom
      this._tone(dest, 'sine', 68, 22, 0.9, 0.22);
      this._noiseBurst(dest, 0.95, 240, 0.24, 0.6, 'lowpass');
    } else {
      // Far-off suppressed 4-round rifle burst
      const rounds = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < rounds; i++) {
        this._noiseBurst(dest, 0.06, 620 + Math.random() * 180, 0.11, 0.8, 'lowpass', i * 0.11);
      }
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this._sliderToGain(this.volume),
        this.ctx.currentTime,
        0.015
      );
    }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.masterGain) {
      this.masterGain.gain.value = this.muted ? 0 : this._sliderToGain(this.volume);
    }
  }

  updateListener(pos, fwd, up) {
    if (!this.ctx || !Number.isFinite(pos.x) || !Number.isFinite(fwd.x)) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fwd.x, t);
      l.forwardY.setValueAtTime(fwd.y, t);
      l.forwardZ.setValueAtTime(fwd.z, t);
      l.upX.setValueAtTime(up.x, t);
      l.upY.setValueAtTime(up.y, t);
      l.upZ.setValueAtTime(up.z, t);
    } else if (l.setPosition) {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }

  _createTargetBus(posArr = null, occluded = false, reverbSend = 0.35) {
    if (!posArr || !Number.isFinite(posArr[0])) return this.sfxBus;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 8.0;
    panner.maxDistance = 90;
    panner.rolloffFactor = 0.85;
    panner.positionX.value = posArr[0];
    panner.positionY.value = posArr[1];
    panner.positionZ.value = posArr[2];

    const occlFilter = this.ctx.createBiquadFilter();
    occlFilter.type = 'lowpass';
    occlFilter.frequency.value = occluded ? 880 : 18000;

    const atten = this.ctx.createGain();
    atten.gain.value = occluded ? 0.65 : 1.0;

    occlFilter.connect(atten);
    atten.connect(panner);
    panner.connect(this.sfxBus);

    if (reverbSend > 0 && this.reverbBus) {
      const sendG = this.ctx.createGain();
      sendG.gain.value = reverbSend;
      panner.connect(sendG);
      sendG.connect(this.reverbBus);
    }
    return occlFilter;
  }

  _noiseBurst(dest, duration, filterFreq, gainVal, q = 0.7, filterType = 'bandpass', delay = 0) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime + delay;
    const len = Math.max(128, Math.floor(this.ctx.sampleRate * duration));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.value = q;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.001, gainVal), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  _tone(dest, type, fStart, fEnd, duration, gainVal, delay = 0) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, fStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), now + duration);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.001, gainVal), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Send dry local SFX + battlefield echo copy to reverbBus
  _sendReverb(gainAmt = 0.35) {
    const g = this.ctx.createGain();
    g.gain.value = gainAmt;
    g.connect(this.reverbBus);
    return g;
  }

  _vary() {
    return {
      pitch: 0.94 + Math.random() * 0.12,
      gain: 0.84 + Math.random() * 0.32,
    };
  }

  // Real War Multi-Layered Firearms
  playShot(weaponId, isLocal = true, posArr = null, occluded = false) {
    if (!this._ready()) return;
    const v = this._vary();

    if (weaponId === 'pulse') {
      // 5.56mm Tactical Assault Carbine: bolt snap + chest punch + muzzle blast + concrete echo
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.45);
      const scale = isLocal ? 1.0 : 0.9;
      // 1. Firing pin / bolt metallic snap
      this._tone(dest, 'square', 2400 * v.pitch, 900, 0.018, 0.2 * scale);
      // 2. Muzzle low-end punch
      this._tone(dest, 'triangle', 195 * v.pitch, 52, 0.075, 0.48 * scale * v.gain);
      // 3. Supersonic propellant blast (lowpass + punch)
      this._noiseBurst(dest, 0.095, 2200 * v.pitch, 0.56 * scale * v.gain, 0.65, 'lowpass');
      this._noiseBurst(dest, 0.045, 3400 * v.pitch, 0.34 * scale * v.gain, 0.8, 'bandpass');
      // 4. Battlefield echo tail
      if (isLocal && this.reverbBus) {
        this._noiseBurst(this._sendReverb(0.45), 0.11, 1400 * v.pitch, 0.4, 0.7, 'lowpass');
      }
    } else if (weaponId === 'rail') {
      // .50 BMG Anti-Materiel Sniper Cannon: thunderous crack + sub shockwave + bolt cycle + canyon echo
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.75);
      const scale = isLocal ? 1.0 : 0.92;
      // 1. Sub-bass chest shockwave
      this._tone(dest, 'sine', 150 * v.pitch, 32, 0.28, 0.62 * scale * v.gain);
      this._tone(dest, 'sawtooth', 320 * v.pitch, 60, 0.18, 0.42 * scale * v.gain);
      // 2. Massive supersonic muzzle crack
      this._noiseBurst(dest, 0.24, 2400 * v.pitch, 0.68 * scale * v.gain, 0.55, 'lowpass');
      this._noiseBurst(dest, 0.12, 3800 * v.pitch, 0.44 * scale * v.gain, 0.85, 'bandpass');
      // 3. Heavy steel bolt-action cycle (delayed)
      if (isLocal) {
        this._tone(dest, 'square', 1100, 740, 0.035, 0.14, 0.34);
        this._tone(dest, 'square', 820, 1280, 0.045, 0.16, 0.44);
        if (this.reverbBus) {
          this._noiseBurst(this._sendReverb(0.75), 0.26, 1500 * v.pitch, 0.55, 0.6, 'lowpass');
        }
      }
    } else if (weaponId === 'plasma') {
      // Heavy RPG / Grenade Launcher: hollow tube thump + rocket ignition whoosh
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.55);
      const scale = isLocal ? 1.0 : 0.9;
      this._tone(dest, 'triangle', 175 * v.pitch, 44, 0.22, 0.58 * scale * v.gain);
      this._tone(dest, 'sine', 95 * v.pitch, 36, 0.26, 0.45 * scale * v.gain);
      this._noiseBurst(dest, 0.24, 1100 * v.pitch, 0.48 * scale * v.gain, 0.75, 'bandpass');
      if (isLocal && this.reverbBus) {
        this._noiseBurst(this._sendReverb(0.5), 0.22, 900, 0.4, 0.6, 'lowpass');
      }
    }
  }

  playFootstep(surface = 'concrete', isSlide = false) {
    if (!this._ready()) return;
    const v = this._vary();
    if (isSlide) {
      this._noiseBurst(
        this.sfxBus,
        0.26,
        surface === 'metal' ? 1650 * v.pitch : 850 * v.pitch,
        0.36 * v.gain,
        0.7,
        'bandpass'
      );
      return;
    }
    if (surface === 'metal') {
      // Heavy combat boots on steel catwalk
      this._tone(this.sfxBus, 'triangle', 295 * v.pitch, 115, 0.085, 0.24 * v.gain);
      this._tone(this.sfxBus, 'sine', 580 * v.pitch, 390, 0.065, 0.14 * v.gain);
      this._noiseBurst(this.sfxBus, 0.045, 1900 * v.pitch, 0.16 * v.gain, 1.3);
    } else {
      // Combat boot + tactical gear rustle on concrete
      this._tone(this.sfxBus, 'sine', 135 * v.pitch, 48, 0.075, 0.28 * v.gain);
      this._noiseBurst(this.sfxBus, 0.055, 760 * v.pitch, 0.2 * v.gain, 0.85, 'lowpass');
    }
  }

  playRemoteFootstep(surface = 'concrete', posArr, occluded = false) {
    if (!this._ready() || !posArr) return;
    const dest = this._createTargetBus(posArr, occluded, 0.1);
    const v = this._vary();
    if (surface === 'metal') {
      this._tone(dest, 'triangle', 300 * v.pitch, 120, 0.08, 0.24 * v.gain);
      this._noiseBurst(dest, 0.05, 1850 * v.pitch, 0.18 * v.gain, 1.2);
    } else {
      this._tone(dest, 'sine', 140 * v.pitch, 50, 0.07, 0.26 * v.gain);
      this._noiseBurst(dest, 0.05, 750 * v.pitch, 0.18 * v.gain, 0.8, 'lowpass');
    }
  }

  playCasingClink() {
    if (!this._ready()) return;
    const v = this._vary();
    // Brass shell bounce ping
    this._tone(this.sfxBus, 'sine', 4200 * v.pitch, 3600 * v.pitch, 0.045, 0.11 * v.gain);
    this._tone(this.sfxBus, 'sine', 5400 * v.pitch, 4900 * v.pitch, 0.03, 0.07 * v.gain, 0.055);
  }

  playNearMiss(posArr) {
    if (!this._ready()) return;
    const dest = this._createTargetBus(posArr, false, 0.25);
    const v = this._vary();
    // Supersonic ballistic whip-crack + Doppler air zip
    this._noiseBurst(dest, 0.025, 4200 * v.pitch, 0.55, 0.9, 'bandpass');
    this._tone(dest, 'sawtooth', 1900 * v.pitch, 320, 0.08, 0.28, 0.01);
    this._noiseBurst(dest, 0.1, 1600 * v.pitch, 0.34, 0.9, 'bandpass', 0.015);
  }

  playRicochet(posArr, occluded = false) {
    if (!this._ready()) return;
    const dest = this._createTargetBus(posArr, occluded, 0.3);
    const v = this._vary();
    // Jagged steel ricochet ZING
    this._tone(dest, 'sine', 3100 * v.pitch, 980 * v.pitch, 0.18, 0.3);
    this._tone(dest, 'triangle', 4200 * v.pitch, 1600 * v.pitch, 0.12, 0.18, 0.01);
  }

  playHit(headshot = false, killed = false) {
    if (!this._ready()) return;
    if (headshot) {
      // Tactical helmet metallic dink!
      this._tone(this.uiBus, 'triangle', 1650, 2250, 0.08, 0.44);
      this._tone(this.uiBus, 'sine', 2600, 3100, 0.12, 0.34, 0.025);
      this._noiseBurst(this.uiBus, 0.04, 2400, 0.26, 1.0);
    } else {
      // Kevlar armor impact thump
      this._tone(this.uiBus, 'sine', 210, 85, 0.055, 0.3);
      this._tone(this.uiBus, 'triangle', 880, 480, 0.05, 0.28);
    }
    if (killed) {
      // Tactical military radio squelch confirm
      this._playRadioChirp(0.05);
    }
  }

  _playRadioChirp(delay = 0) {
    this._tone(this.uiBus, 'sine', 1850, 1850, 0.045, 0.18, delay);
    this._noiseBurst(this.uiBus, 0.055, 2200, 0.14, 1.4, 'bandpass', delay + 0.04);
  }

  // Devastating Artillery / Warhead Detonation
  playExplosion(posArr = null, occluded = false) {
    if (!this._ready()) return;
    const dest = posArr ? this._createTargetBus(posArr, occluded, 0.85) : this.sfxBus;
    // 1. Instant shockwave pressure crack
    this._noiseBurst(dest, 0.055, 2200, 0.65, 0.5, 'lowpass');
    // 2. Massive sub-bass blast
    this._tone(dest, 'sine', 120, 22, 0.65, 0.72);
    this._tone(dest, 'triangle', 190, 34, 0.44, 0.48);
    // 3. Rolling dirt, debris & shrapnel rumble
    this._noiseBurst(dest, 0.72, 680, 0.68, 0.5, 'lowpass');
    this._noiseBurst(dest, 0.38, 1900, 0.28, 0.9, 'bandpass', 0.08);
    if (!posArr && this.reverbBus) {
      this._noiseBurst(this._sendReverb(0.8), 0.6, 520, 0.55, 0.5, 'lowpass');
    }
  }

  playDash() {
    if (!this._ready()) return;
    this._tone(this.sfxBus, 'sine', 240, 740, 0.15, 0.34);
    this._noiseBurst(this.sfxBus, 0.16, 1700, 0.34, 0.85);
  }

  playJump() {
    if (!this._ready()) return;
    const v = this._vary();
    this._tone(this.sfxBus, 'sine', 145 * v.pitch, 300 * v.pitch, 0.095, 0.22);
    this._noiseBurst(this.sfxBus, 0.08, 900 * v.pitch, 0.18, 0.9);
  }

  playJumpPad() {
    if (!this._ready()) return;
    this._tone(this.sfxBus, 'sine', 220, 920, 0.28, 0.42);
    this._noiseBurst(this.sfxBus, 0.22, 1400, 0.28, 0.8);
  }

  playPickup(kind) {
    if (!this._ready()) return;
    const base = kind === 'health' ? 520 : 660;
    this._tone(this.uiBus, 'sine', base, base * 1.5, 0.16, 0.34);
    this._tone(this.uiBus, 'sine', base * 1.5, base * 2, 0.2, 0.28, 0.07);
  }

  // 3-Stage Mechanical Rifle Reload: mag release -> mag slam -> steel bolt rack
  playReload() {
    if (!this._ready()) return;
    // Mag release click
    this._tone(this.sfxBus, 'square', 680, 320, 0.04, 0.24);
    this._noiseBurst(this.sfxBus, 0.04, 2400, 0.22, 1.2);
    // Mag slam into receiver
    this._tone(this.sfxBus, 'triangle', 260, 110, 0.065, 0.34, 0.28);
    this._noiseBurst(this.sfxBus, 0.055, 1400, 0.26, 0.9, 'bandpass', 0.28);
    // Steel charging handle rack (cha-ching)
    this._tone(this.sfxBus, 'square', 920, 1340, 0.05, 0.26, 0.54);
    this._noiseBurst(this.sfxBus, 0.065, 2900, 0.28, 1.3, 'bandpass', 0.54);
  }

  playDamaged() {
    if (!this._ready()) return;
    // Heavy body impact thud + ear ring
    this._tone(this.sfxBus, 'sine', 150, 48, 0.18, 0.48);
    this._noiseBurst(this.sfxBus, 0.12, 620, 0.36, 0.8, 'lowpass');
  }

  playWeaponSwitch() {
    if (!this._ready()) return;
    this._tone(this.sfxBus, 'square', 720, 1020, 0.04, 0.24);
    this._noiseBurst(this.sfxBus, 0.04, 2600, 0.22, 1.3);
  }

  playDryFire() {
    if (!this._ready()) return;
    this._tone(this.sfxBus, 'square', 1200, 480, 0.03, 0.26);
  }

  playShieldBreak() {
    if (!this._ready()) return;
    this._tone(this.sfxBus, 'sawtooth', 980, 180, 0.3, 0.44);
    this._noiseBurst(this.sfxBus, 0.24, 3000, 0.38, 1.0);
  }

  playUiClick() {
    if (!this._ready()) return;
    this._tone(this.uiBus, 'sine', 820, 1120, 0.04, 0.22);
  }

  playKillStreak(streak = 2) {
    if (!this._ready()) return;
    this._playRadioChirp(0);
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const count = Math.min(notes.length, Math.max(2, streak));
    for (let i = 0; i < count; i++) {
      this._tone(this.uiBus, 'triangle', notes[i], notes[i] * 1.02, 0.18, 0.26, 0.08 + i * 0.07);
    }
  }

  playMatchStart() {
    if (!this._ready()) return;
    this._playRadioChirp(0);
    this._tone(this.uiBus, 'sawtooth', 196, 392, 0.28, 0.32, 0.06);
    this._tone(this.uiBus, 'sine', 392, 587.33, 0.38, 0.36, 0.18);
  }

  playMatchEnd(won = false) {
    if (!this._ready()) return;
    this._playRadioChirp(0);
    if (won) {
      this._tone(this.uiBus, 'triangle', 523.25, 523.25, 0.16, 0.34, 0.08);
      this._tone(this.uiBus, 'triangle', 659.25, 659.25, 0.16, 0.34, 0.22);
      this._tone(this.uiBus, 'triangle', 783.99, 1046.5, 0.42, 0.38, 0.36);
    } else {
      this._tone(this.uiBus, 'sawtooth', 311.13, 277.18, 0.24, 0.3, 0.08);
      this._tone(this.uiBus, 'sawtooth', 233.08, 174.61, 0.4, 0.3, 0.28);
    }
  }
}

export const sound = new SoundEngine();
