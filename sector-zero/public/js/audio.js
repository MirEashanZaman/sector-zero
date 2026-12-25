import { versionedAssetUrl } from './asset-pipeline.js';

const MAP_AMBIENCE_PROFILES = Object.freeze({
  compound: { freq: 230, gain: 0.2, rain: false },
  district: { freq: 270, gain: 0.24, rain: true },
  outpost: { freq: 145, gain: 0.26, rain: false },
  aiub: { freq: 340, gain: 0.16, rain: false },
  killhouse: { freq: 175, gain: 0.22, rain: true },
});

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
    this.musicBus = null;
    this.musicDuckBus = null;
    this.volume = 0.75;
    this.musicVolume = 0.55;
    this.musicMode = 'lobby';
    this._musicTimer = null;
    this._musicStep = 0;
    this.muted = false;
    this._ambienceStarted = false;
    this._ambienceFilter = null;
    this._ambienceGain = null;
    this._mapAmbienceId = 'compound';
    this._warTimer = null;
    this.sampleBuffers = new Map();
    this._samplesRequested = false;
    this._heartbeatTimer = null;
    this._heartbeatActive = false;
    this.lowMemory = false;
    this._throttleAt = new Map();
    this._activeVoices = 0;
    this._throttledEvents = 0;
    this._droppedVoices = 0;
    this._stepParity = 0;
    this._sharedNoiseBuffer = null;
  }

  _canPlay(key, minGapMs = 40) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this._throttleAt.get(key) || 0;
    if (now - prev < minGapMs) {
      this._throttledEvents += 1;
      return false;
    }
    this._throttleAt.set(key, now);
    return true;
  }

  _canAllocateVoice(priority = false) {
    const cap = this.lowMemory ? 12 : 24;
    if (!priority && this._activeVoices >= cap) {
      this._droppedVoices += 1;
      return false;
    }
    return true;
  }

  _trackVoice(durationSec = 0.2) {
    this._activeVoices += 1;
    const ms = Math.max(40, Math.round(durationSec * 1000));
    setTimeout(() => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
    }, ms);
  }

  getAudioTelemetry() {
    return {
      activeVoices: this._activeVoices,
      maxVoices: this.lowMemory ? 12 : 24,
      throttledEvents: this._throttledEvents,
      droppedVoices: this._droppedVoices,
      mapAmbienceId: this._mapAmbienceId,
      muted: this.muted,
      volume: this.volume,
      heartbeatActive: this._heartbeatActive,
    };
  }

  setMapAmbience(mapId = 'compound') {
    const profile = MAP_AMBIENCE_PROFILES[mapId] || MAP_AMBIENCE_PROFILES.compound;
    this._mapAmbienceId = MAP_AMBIENCE_PROFILES[mapId] ? mapId : 'compound';
    this.setRainAmbience(profile.rain);
    if (this.ctx && this._ambienceFilter && this._ambienceGain) {
      const t = this.ctx.currentTime;
      this._ambienceFilter.frequency.setTargetAtTime(profile.freq, t, 0.35);
      this._ambienceGain.gain.setTargetAtTime(profile.gain, t, 0.35);
    }
  }

  stopTransient() {
    this.setLowHpHeartbeat(false);
    this._throttleAt.clear();
  }

  setLowMemoryMode(enabled) {
    this.lowMemory = !!enabled;
  }

  setIndoorAcoustics(isIndoor) {
    if (!this.ctx || !this.reverbBus || this.lowMemory) return;
    const target = isIndoor ? 0.72 : 0.38;
    if (this._lastIndoor !== !!isIndoor) {
      this._lastIndoor = !!isIndoor;
      this.reverbBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
      if (this._rainGain) {
        const rainTarget = this._rainEnabled ? (isIndoor ? 0.07 : 0.24) : 0;
        this._rainGain.gain.setTargetAtTime(rainTarget, this.ctx.currentTime, 0.18);
      }
    }
  }

  setRainAmbience(enabled) {
    this._rainEnabled = !!enabled;
    if (!this.ctx || !this.ambienceBus || this.lowMemory) return;
    if (this._rainEnabled && !this._rainNode) {
      const rate = this.ctx.sampleRate;
      const len = rate * 2;
      const buf = this.ctx.createBuffer(1, len, rate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        data[i] = (b0 + b1 + w * 0.09) * 0.35;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1650;
      bp.Q.value = 0.65;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      src.connect(bp);
      bp.connect(g);
      g.connect(this.ambienceBus);
      src.start();
      this._rainNode = src;
      this._rainGain = g;
    }
    if (this._rainGain) {
      const target = this._rainEnabled ? (this._lastIndoor ? 0.07 : 0.24) : 0;
      this._rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
    }
  }

  _preloadOptionalSamples() {
    if (this._samplesRequested || !this.ctx || this.lowMemory) return;
    this._samplesRequested = true;
    const probe = typeof document !== 'undefined' ? document.createElement('audio') : null;
    const canOgg = !probe || !probe.canPlayType || probe.canPlayType('audio/ogg; codecs="vorbis"') !== '';
    const canM4a = !!probe && !!probe.canPlayType && probe.canPlayType('audio/mp4; codecs="mp4a.40.2"') !== '';
    const ext = canOgg ? 'ogg' : canM4a ? 'm4a' : null;
    if (!ext) return;
    this._sampleExt = ext;
    const keys = [
      'shot_pulse',
      'shot_rail',
      'shot_plasma',
      'shot_pistol',
      'footstep_concrete',
      'footstep_metal',
      'footstep_dirt',
      'footstep_grass',
      'footstep_wood',
      'reload',
      'bullet_crack',
      'heartbeat',
      'frag_explode',
      'flashbang',
      'smoke_hiss',
    ];
    const loadOne = (key) =>
      fetch(versionedAssetUrl(`/assets/audio/${key}.${ext}`))
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
        .then((decoded) => {
          if (decoded) this.sampleBuffers.set(key, decoded);
        })
        .catch(() => {});

    let idx = 0;
    const pump = () => {
      if (!this.ctx || idx >= keys.length) return;
      const batch = keys.slice(idx, idx + 2);
      idx += 2;
      Promise.all(batch.map(loadOne)).finally(() => {
        if (idx < keys.length) setTimeout(pump, 65);
      });
    };
    pump();
  }

  _playSampleBuffer(key, dest, gainVal = 0.85, pitch = 1.0) {
    const buffer = this.sampleBuffers.get(key);
    if (!buffer || !this.ctx) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitch;
    const g = this.ctx.createGain();
    g.gain.value = gainVal;
    src.connect(g);
    g.connect(dest);
    src.start();
    return true;
  }

  _sliderToGain(v) {
    if (v <= 0.001) return 0;
    return v * v;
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

      this.reverbBus = this.ctx.createGain();
      if (!this.lowMemory) {
        this.reverbNode = this.ctx.createConvolver();
        this.reverbNode.buffer = this._buildUrbanReverbIR(1.35, 3.4);
        const revFilter = this.ctx.createBiquadFilter();
        revFilter.type = 'lowpass';
        revFilter.frequency.value = 2200;
        this.reverbBus.gain.value = 0.42;
        this.reverbBus.connect(this.reverbNode);
        this.reverbNode.connect(revFilter);
        revFilter.connect(this.masterGain);
      } else {
        this.reverbBus.gain.value = 0;
      }

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = 0.2;
      this.ambienceBus.connect(this.masterGain);

      this.uiBus = this.ctx.createGain();
      this.uiBus.gain.value = 1.0;
      this.uiBus.connect(this.masterGain);

      this.musicDuckBus = this.ctx.createGain();
      this.musicDuckBus.gain.value = 1.0;
      this.musicDuckBus.connect(this.masterGain);

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this._sliderToGain(this.musicVolume) * 0.42;
      this.musicBus.connect(this.musicDuckBus);

      this._startAmbience();
      this._startMusicLoop();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._preloadOptionalSamples();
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
    const initProfile = MAP_AMBIENCE_PROFILES[this._mapAmbienceId] || MAP_AMBIENCE_PROFILES.compound;
    lp.frequency.value = initProfile.freq;

    const g = this.ctx.createGain();
    g.gain.value = initProfile.gain;
    this._ambienceFilter = lp;
    this._ambienceGain = g;

    src.connect(lp);
    lp.connect(g);
    g.connect(this.ambienceBus);
    src.start();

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

      this._tone(dest, 'sine', 68, 22, 0.9, 0.22);
      this._noiseBurst(dest, 0.95, 240, 0.24, 0.6, 'lowpass');
    } else {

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

  setMusicVolume(v) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicBus && this.ctx) {
      this.musicBus.gain.setTargetAtTime(
        this._sliderToGain(this.musicVolume) * 0.42,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  setMusicMode(mode) {
    this.musicMode = mode;
    this.duckMusic(mode === 'paused');
  }

  duckMusic(active) {
    if (!this.musicDuckBus || !this.ctx) return;
    this.musicDuckBus.gain.setTargetAtTime(
      active ? 0.32 : 1.0,
      this.ctx.currentTime,
      0.18
    );
  }

  _startMusicLoop() {
    if (this._musicTimer || !this.ctx) return;
    const stepMs = (60 / 112 / 2) * 1000;
    const bassSeq = [73.42, 73.42, 87.31, 73.42, 65.41, 65.41, 82.41, 65.41];
    const leadSeq = [293.66, 0, 349.23, 329.63, 293.66, 0, 261.63, 220.0, 293.66, 0, 349.23, 392.0, 349.23, 0, 329.63, 0];

    const playMusicNote = (freq, type, dur, gainVal, cutoff) => {
      if (!this.ctx || !this.musicBus) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(gainVal, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.musicBus);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    };

    const tick = () => {
      if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.musicVolume <= 0.001) {
        return;
      }
      const step = this._musicStep % 16;
      const combat = this.musicMode === 'combat';
      const bassFreq = bassSeq[Math.floor(step / 2) % bassSeq.length];

      if (step % 4 === 0) {
        playMusicNote(bassFreq, 'sawtooth', 0.42, combat ? 0.28 : 0.16, combat ? 340 : 190);
        if (combat) {
          this._tone(this.musicBus, 'sine', 96, 34, 0.14, 0.34);
        }
      } else if (combat && step % 2 === 0) {
        playMusicNote(bassFreq, 'triangle', 0.18, 0.15, 280);
      }

      if (combat && (step === 4 || step === 12)) {
        this._noiseBurst(this.musicBus, 0.09, 1450, 0.14, 0.9, 'bandpass');
      }

      if (step % 8 === 0) {
        playMusicNote(bassFreq * 2, 'sine', 1.45, combat ? 0.1 : 0.12, 420);
      }

      const lead = leadSeq[step];
      if (lead > 0 && (combat || step % 4 === 0)) {
        playMusicNote(lead, 'triangle', 0.24, combat ? 0.085 : 0.045, combat ? 980 : 540);
      }

      this._musicStep = (this._musicStep + 1) % 64;
    };

    this._musicTimer = setInterval(tick, stepMs);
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
    panner.maxDistance = 150;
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

  _getSharedNoiseBuffer() {
    if (this._sharedNoiseBuffer && this._sharedNoiseBuffer.sampleRate === this.ctx.sampleRate) {
      return this._sharedNoiseBuffer;
    }
    const len = Math.max(1024, Math.floor(this.ctx.sampleRate * 1.0));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this._sharedNoiseBuffer = buf;
    return buf;
  }

  _noiseBurst(dest, duration, filterFreq, gainVal, q = 0.7, filterType = 'bandpass', delay = 0) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this._getSharedNoiseBuffer();
    src.loop = true;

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
    const offset = Math.random() * 0.5;
    src.start(now, offset);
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

  playShot(weaponId, isLocal = true, posArr = null, occluded = false, suppressed = false) {
    if (!this._ready()) return;
    if (!isLocal && !this._canPlay(`remote_shot_${weaponId}`, 35)) return;
    this._trackVoice(0.24);
    const v = this._vary();
    const mapCfg = {
      pulse: { key: 'shot_pulse', pitch: 1.0, tail: 0.42, subF: 118, subG: 0.16 },
      scar: { key: 'shot_pulse', pitch: 0.82, tail: 0.58, subF: 96, subG: 0.24 },
      smg: { key: 'shot_pulse', pitch: 1.26, tail: 0.25, subF: 145, subG: 0.11 },
      lmg: { key: 'shot_pulse', pitch: 0.9, tail: 0.52, subF: 102, subG: 0.22 },
      shotgun: { key: 'shot_plasma', pitch: 1.18, tail: 0.65, subF: 78, subG: 0.32 },
      rail: { key: 'shot_rail', pitch: 1.0, tail: 0.72, subF: 88, subG: 0.28 },
      plasma: { key: 'shot_plasma', pitch: 1.0, tail: 0.6, subF: 108, subG: 0.22 },
      pistol: { key: 'shot_pistol', pitch: 1.0, tail: 0.28, subF: 155, subG: 0.12 },
    }[weaponId] || { key: 'shot_pulse', pitch: 1.0, tail: 0.42, subF: 118, subG: 0.16 };

    if (this.sampleBuffers.has(mapCfg.key)) {
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, suppressed ? 0.12 : 0.5);
      const gainScale = (isLocal ? 0.92 : 0.82) * (suppressed ? 0.42 : 1.0);
      this._playSampleBuffer(mapCfg.key, dest, gainScale * v.gain, v.pitch * mapCfg.pitch * (suppressed ? 1.15 : 1.0));
      if (isLocal && !suppressed) {
        this._tone(dest, 'sine', mapCfg.subF * v.pitch, Math.max(36, mapCfg.subF * 0.42), 0.075, mapCfg.subG * v.gain);
        this._tone(dest, 'square', 2200 * v.pitch, 720, 0.015, 0.12);
      }
      if (!suppressed && this.reverbBus) {
        const tailDest = !isLocal && occluded ? dest : this._sendReverb(mapCfg.tail * (isLocal ? 0.55 : 0.35));
        this._noiseBurst(tailDest, 0.18, (occluded ? 620 : 950) * v.pitch, occluded ? 0.14 : 0.28, 0.65, 'lowpass', 0.035);
      }
      if (weaponId === 'shotgun' && this.sampleBuffers.has('shot_pulse')) {
        this._playSampleBuffer('shot_pulse', dest, 0.55 * gainScale, 0.76 * v.pitch);
      }
      return;
    }

    if (suppressed && weaponId !== 'plasma') {
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.12);
      const scale = isLocal ? 0.6 : 0.45;
      this._tone(dest, 'triangle', 320 * v.pitch, 95, 0.045, 0.24 * scale * v.gain);
      this._noiseBurst(dest, 0.055, 1600 * v.pitch, 0.32 * scale * v.gain, 1.1, 'bandpass');
      return;
    }

    if (weaponId === 'pulse') {

      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.45);
      const scale = isLocal ? 1.0 : 0.9;

      this._tone(dest, 'square', 2400 * v.pitch, 900, 0.018, 0.2 * scale);

      this._tone(dest, 'triangle', 195 * v.pitch, 52, 0.075, 0.48 * scale * v.gain);

      this._noiseBurst(dest, 0.095, 2200 * v.pitch, 0.56 * scale * v.gain, 0.65, 'lowpass');
      this._noiseBurst(dest, 0.045, 3400 * v.pitch, 0.34 * scale * v.gain, 0.8, 'bandpass');

      if (isLocal && this.reverbBus) {
        this._noiseBurst(this._sendReverb(0.45), 0.11, 1400 * v.pitch, 0.4, 0.7, 'lowpass');
      }
    } else if (weaponId === 'rail') {

      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.75);
      const scale = isLocal ? 1.0 : 0.92;

      this._tone(dest, 'sine', 150 * v.pitch, 32, 0.28, 0.62 * scale * v.gain);
      this._tone(dest, 'sawtooth', 320 * v.pitch, 60, 0.18, 0.42 * scale * v.gain);

      this._noiseBurst(dest, 0.24, 2400 * v.pitch, 0.68 * scale * v.gain, 0.55, 'lowpass');
      this._noiseBurst(dest, 0.12, 3800 * v.pitch, 0.44 * scale * v.gain, 0.85, 'bandpass');

      if (isLocal) {
        this._tone(dest, 'square', 1100, 740, 0.035, 0.14, 0.34);
        this._tone(dest, 'square', 820, 1280, 0.045, 0.16, 0.44);
        if (this.reverbBus) {
          this._noiseBurst(this._sendReverb(0.75), 0.26, 1500 * v.pitch, 0.55, 0.6, 'lowpass');
        }
      }
    } else if (weaponId === 'plasma') {

      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.55);
      const scale = isLocal ? 1.0 : 0.9;
      this._tone(dest, 'triangle', 175 * v.pitch, 44, 0.22, 0.58 * scale * v.gain);
      this._tone(dest, 'sine', 95 * v.pitch, 36, 0.26, 0.45 * scale * v.gain);
      this._noiseBurst(dest, 0.24, 1100 * v.pitch, 0.48 * scale * v.gain, 0.75, 'bandpass');
      if (isLocal && this.reverbBus) {
        this._noiseBurst(this._sendReverb(0.5), 0.22, 900, 0.4, 0.6, 'lowpass');
      }
    } else if (weaponId === 'pistol') {
      const dest = isLocal ? this.sfxBus : this._createTargetBus(posArr, occluded, 0.35);
      const scale = isLocal ? 0.9 : 0.8;
      this._tone(dest, 'triangle', 260 * v.pitch, 72, 0.055, 0.38 * scale * v.gain);
      this._noiseBurst(dest, 0.068, 2800 * v.pitch, 0.46 * scale * v.gain, 0.75, 'bandpass');
      if (isLocal && this.reverbBus) {
        this._noiseBurst(this._sendReverb(0.32), 0.08, 1700 * v.pitch, 0.28, 0.7, 'lowpass');
      }
    }
  }

  playFootstep(surface = 'concrete', isSlide = false, speedScale = 1.0) {
    if (!this._ready()) return;
    if (!this._canPlay(isSlide ? 'local_slide' : 'local_step', isSlide ? 120 : 140)) return;
    if (!this._canAllocateVoice(true)) return;
    this._trackVoice(isSlide ? 0.26 : 0.14);
    const v = this._vary();
    this._stepParity = 1 - this._stepParity;
    const parityPitch = this._stepParity ? 1.035 : 0.965;
    const gainScale = Math.max(0.45, Math.min(1.15, Number(speedScale) || 1.0));
    if (!isSlide) {
      const key = `footstep_${surface}`;
      if (this.sampleBuffers.has(key)) {
        this._playSampleBuffer(key, this.sfxBus, 0.55 * gainScale * v.gain, v.pitch * parityPitch);
        return;
      }
    }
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
      this._tone(this.sfxBus, 'triangle', 295 * v.pitch * parityPitch, 115, 0.085, 0.24 * gainScale * v.gain);
      this._tone(this.sfxBus, 'sine', 580 * v.pitch * parityPitch, 390, 0.065, 0.14 * gainScale * v.gain);
      this._noiseBurst(this.sfxBus, 0.045, 1900 * v.pitch, 0.16 * gainScale * v.gain, 1.3);
    } else if (surface === 'wood') {
      this._tone(this.sfxBus, 'sine', 195 * v.pitch * parityPitch, 82, 0.07, 0.24 * gainScale * v.gain);
      this._noiseBurst(this.sfxBus, 0.045, 1050 * v.pitch, 0.14 * gainScale * v.gain, 1.0, 'bandpass');
    } else if (surface === 'dirt' || surface === 'grass') {
      this._noiseBurst(this.sfxBus, 0.075, surface === 'grass' ? 1300 * v.pitch : 620 * v.pitch, 0.2 * gainScale * v.gain, 0.8, 'bandpass');
      this._tone(this.sfxBus, 'sine', 110 * v.pitch * parityPitch, 44, 0.06, 0.16 * gainScale * v.gain);
    } else {
      this._tone(this.sfxBus, 'sine', 135 * v.pitch * parityPitch, 48, 0.075, 0.28 * gainScale * v.gain);
      this._noiseBurst(this.sfxBus, 0.055, 760 * v.pitch, 0.2 * gainScale * v.gain, 0.85, 'lowpass');
    }
  }

  playRemoteFootstep(surface = 'concrete', posArr, occluded = false, crouching = false) {
    if (!this._ready() || !posArr) return;
    if (!this._canPlay('remote_step', 65)) return;
    if (!this._canAllocateVoice(false)) return;
    this._trackVoice(0.14);
    const dest = this._createTargetBus(posArr, occluded, 0.1);
    const v = this._vary();
    this._stepParity = 1 - this._stepParity;
    const parityPitch = this._stepParity ? 1.03 : 0.97;
    const crouchGain = crouching ? 0.55 : 1.0;
    const key = `footstep_${surface}`;
    if (this.sampleBuffers.has(key)) {
      this._playSampleBuffer(key, dest, 0.5 * crouchGain * v.gain, v.pitch * parityPitch);
      return;
    }
    if (surface === 'metal') {
      this._tone(dest, 'triangle', 300 * v.pitch * parityPitch, 120, 0.08, 0.24 * crouchGain * v.gain);
      this._noiseBurst(dest, 0.05, 1850 * v.pitch, 0.18 * crouchGain * v.gain, 1.2);
    } else if (surface === 'wood') {
      this._tone(dest, 'sine', 190 * v.pitch * parityPitch, 80, 0.068, 0.22 * crouchGain * v.gain);
      this._noiseBurst(dest, 0.045, 1020 * v.pitch, 0.14 * crouchGain * v.gain, 1.0, 'bandpass');
    } else if (surface === 'dirt' || surface === 'grass') {
      this._noiseBurst(dest, 0.07, surface === 'grass' ? 1250 * v.pitch : 580 * v.pitch, 0.18 * crouchGain * v.gain, 0.8, 'bandpass');
    } else {
      this._tone(dest, 'sine', 140 * v.pitch * parityPitch, 50, 0.07, 0.26 * crouchGain * v.gain);
      this._noiseBurst(dest, 0.05, 750 * v.pitch, 0.18 * crouchGain * v.gain, 0.8, 'lowpass');
    }
  }

  playCasingClink() {
    if (!this._ready()) return;
    const v = this._vary();

    this._tone(this.sfxBus, 'sine', 4200 * v.pitch, 3600 * v.pitch, 0.045, 0.11 * v.gain);
    this._tone(this.sfxBus, 'sine', 5400 * v.pitch, 4900 * v.pitch, 0.03, 0.07 * v.gain, 0.055);
  }

  playNearMiss(posArr) {
    if (!this._ready()) return;
    const dest = this._createTargetBus(posArr, false, 0.25);
    const v = this._vary();
    if (this._playSampleBuffer('bullet_crack', dest, 0.82 * v.gain, v.pitch)) return;

    this._noiseBurst(dest, 0.025, 4200 * v.pitch, 0.55, 0.9, 'bandpass');
    this._tone(dest, 'sawtooth', 1900 * v.pitch, 320, 0.08, 0.28, 0.01);
    this._noiseBurst(dest, 0.1, 1600 * v.pitch, 0.34, 0.9, 'bandpass', 0.015);
  }

  playRicochet(posArr, occluded = false) {
    if (!this._ready()) return;
    const dest = this._createTargetBus(posArr, occluded, 0.3);
    const v = this._vary();

    this._tone(dest, 'sine', 3100 * v.pitch, 980 * v.pitch, 0.18, 0.3);
    this._tone(dest, 'triangle', 4200 * v.pitch, 1600 * v.pitch, 0.12, 0.18, 0.01);
  }

  playHit(headshot = false, killed = false) {
    if (!this._ready()) return;
    if (headshot) {

      this._tone(this.uiBus, 'triangle', 1650, 2250, 0.08, 0.44);
      this._tone(this.uiBus, 'sine', 2600, 3100, 0.12, 0.34, 0.025);
      this._noiseBurst(this.uiBus, 0.04, 2400, 0.26, 1.0);
    } else {

      this._tone(this.uiBus, 'sine', 210, 85, 0.055, 0.3);
      this._tone(this.uiBus, 'triangle', 880, 480, 0.05, 0.28);
    }
    if (killed) {

      this._playRadioChirp(0.05);
    }
  }

  _playRadioChirp(delay = 0) {
    this._tone(this.uiBus, 'sine', 1850, 1850, 0.045, 0.18, delay);
    this._noiseBurst(this.uiBus, 0.055, 2200, 0.14, 1.4, 'bandpass', delay + 0.04);
  }

  playExplosion(posArr = null, occluded = false) {
    if (!this._ready()) return;
    const dest = posArr ? this._createTargetBus(posArr, occluded, 0.85) : this.sfxBus;
    if (this.sampleBuffers.has('frag_explode')) {
      this._playSampleBuffer('frag_explode', dest, 0.92, 0.95 + Math.random() * 0.1);
      return;
    }

    this._noiseBurst(dest, 0.055, 2200, 0.65, 0.5, 'lowpass');

    this._tone(dest, 'sine', 120, 22, 0.65, 0.72);
    this._tone(dest, 'triangle', 190, 34, 0.44, 0.48);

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
    if (kind === 'ammo') {
      this._noiseBurst(this.sfxBus, 0.045, 2200, 0.24, 1.3, 'bandpass', 0);
      this._tone(this.uiBus, 'triangle', 380, 560, 0.09, 0.3, 0);
      this._noiseBurst(this.sfxBus, 0.055, 2800, 0.28, 1.1, 'bandpass', 0.07);
      this._tone(this.uiBus, 'sine', 620, 880, 0.14, 0.28, 0.075);
      return;
    }
    const base = kind === 'health' ? 520 : 660;
    this._tone(this.uiBus, 'sine', base, base * 1.5, 0.16, 0.34);
    this._tone(this.uiBus, 'sine', base * 1.5, base * 2, 0.2, 0.28, 0.07);
  }

  playReload(weaponId = 'pulse') {
    if (!this._ready()) return;
    if (weaponId === 'shotgun') {

      for (let i = 0; i < 3; i++) {
        this._tone(this.sfxBus, 'triangle', 420 + i * 35, 220, 0.045, 0.26, i * 0.22);
        this._noiseBurst(this.sfxBus, 0.04, 1900, 0.22, 1.1, 'bandpass', i * 0.22);
      }
      this._tone(this.sfxBus, 'sawtooth', 320, 620, 0.07, 0.32, 0.72);
      this._noiseBurst(this.sfxBus, 0.08, 2200, 0.3, 1.0, 'bandpass', 0.72);
      return;
    }
    if (weaponId === 'rail') {

      this._tone(this.sfxBus, 'sine', 960, 260, 0.14, 0.24, 0);
      this._tone(this.sfxBus, 'triangle', 220, 110, 0.09, 0.34, 0.34);
      this._noiseBurst(this.sfxBus, 0.08, 1600, 0.28, 0.9, 'bandpass', 0.34);
      this._tone(this.sfxBus, 'sawtooth', 420, 1280, 0.16, 0.26, 0.68);
      return;
    }
    if (weaponId === 'plasma') {

      this._tone(this.sfxBus, 'triangle', 340, 160, 0.07, 0.32, 0);
      for (let i = 0; i < 4; i++) {
        this._tone(this.sfxBus, 'square', 780 + i * 40, 520, 0.025, 0.18, 0.22 + i * 0.09);
      }
      this._tone(this.sfxBus, 'triangle', 240, 115, 0.08, 0.36, 0.66);
      this._noiseBurst(this.sfxBus, 0.06, 1500, 0.28, 1.0, 'bandpass', 0.66);
      return;
    }
    if (weaponId === 'pistol') {

      this._tone(this.sfxBus, 'square', 920, 480, 0.03, 0.22, 0);
      this._tone(this.sfxBus, 'triangle', 380, 220, 0.045, 0.26, 0.22);
      this._tone(this.sfxBus, 'square', 1180, 1640, 0.04, 0.24, 0.42);
      this._noiseBurst(this.sfxBus, 0.045, 3400, 0.24, 1.4, 'bandpass', 0.42);
      return;
    }
    if (this.sampleBuffers.has('reload')) {
      const rate = weaponId === 'lmg' ? 0.86 : weaponId === 'scar' ? 0.92 : weaponId === 'smg' ? 1.12 : 1.0;
      this._playSampleBuffer('reload', this.sfxBus, 0.78, rate);
      return;
    }

    const pitchScale = weaponId === 'lmg' ? 0.82 : weaponId === 'scar' ? 0.9 : weaponId === 'smg' ? 1.16 : 1.0;
    this._tone(this.sfxBus, 'square', 680 * pitchScale, 320 * pitchScale, 0.04, 0.24);
    this._noiseBurst(this.sfxBus, 0.04, 2400 * pitchScale, 0.22, 1.2);

    this._tone(this.sfxBus, 'triangle', 260 * pitchScale, 110 * pitchScale, 0.065, 0.34, 0.28);
    this._noiseBurst(this.sfxBus, 0.055, 1400 * pitchScale, 0.26, 0.9, 'bandpass', 0.28);

    this._tone(this.sfxBus, 'square', 920 * pitchScale, 1340 * pitchScale, 0.05, 0.26, 0.54);
    this._noiseBurst(this.sfxBus, 0.065, 2900 * pitchScale, 0.28, 1.3, 'bandpass', 0.54);
  }

  playDamaged() {
    if (!this._ready()) return;

    this._tone(this.sfxBus, 'sine', 150, 48, 0.18, 0.48);
    this._noiseBurst(this.sfxBus, 0.12, 620, 0.36, 0.8, 'lowpass');
  }

  playWeaponSwitch(weaponId = 'pulse') {
    if (!this._ready()) return;
    const isHeavy = weaponId === 'lmg' || weaponId === 'rail' || weaponId === 'plasma' || weaponId === 'shotgun';
    const isLight = weaponId === 'pistol' || weaponId === 'smg';
    const f1 = isHeavy ? 460 : isLight ? 920 : 720;
    const f2 = isHeavy ? 680 : isLight ? 1320 : 1020;
    const dur = isHeavy ? 0.065 : isLight ? 0.032 : 0.042;
    this._tone(this.sfxBus, 'square', f1, f2, dur, isHeavy ? 0.28 : 0.22);
    this._noiseBurst(this.sfxBus, dur, isHeavy ? 1800 : 2800, 0.22, 1.3);
  }

  playDryFire(weaponId = 'pulse') {
    if (!this._ready()) return;
    const isHeavy = weaponId === 'rail' || weaponId === 'plasma' || weaponId === 'shotgun' || weaponId === 'lmg';
    this._tone(this.sfxBus, 'square', isHeavy ? 880 : 1240, isHeavy ? 340 : 500, 0.032, 0.26);
    this._noiseBurst(this.sfxBus, 0.02, isHeavy ? 2200 : 3400, 0.14, 1.4);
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
  playFlashbang(intensity = 1.0) {
    if (!this._ready()) return;
    if (this.sampleBuffers.has('flashbang')) {
      this._playSampleBuffer('flashbang', this.sfxBus, 0.9 * intensity, 1.0);
      return;
    }
    this._noiseBurst(this.sfxBus, 0.16, 2600, 0.72 * intensity, 0.5, 'lowpass');
    this._tone(this.sfxBus, 'sine', 4200, 3950, 1.8 * intensity, 0.22 * intensity);
  }

  playSmokeHiss(posArr = null) {
    if (!this._ready()) return;
    const dest = posArr ? this._createTargetBus(posArr, false, 0.25) : this.sfxBus;
    if (this.sampleBuffers.has('smoke_hiss')) {
      this._playSampleBuffer('smoke_hiss', dest, 0.65, 1.0);
      return;
    }
    this._noiseBurst(dest, 1.35, 1800, 0.28, 0.65, 'highpass');
  }

  playVault() {
    if (!this._ready()) return;
    const v = this._vary();
    this._tone(this.sfxBus, 'sine', 120 * v.pitch, 58, 0.11, 0.25);
    this._noiseBurst(this.sfxBus, 0.12, 900 * v.pitch, 0.22, 0.8, 'bandpass');
  }

  playBombBeep(urgent = false) {
    if (!this._ready()) return;
    this._tone(this.uiBus, 'sine', urgent ? 1850 : 1420, urgent ? 1850 : 1420, 0.065, 0.22);
  }

  playBombPlanted() {
    if (!this._ready()) return;
    this._tone(this.uiBus, 'square', 880, 1180, 0.09, 0.2, 0);
    this._tone(this.uiBus, 'square', 1180, 1480, 0.12, 0.22, 0.11);
  }

  playBombDefused() {
    if (!this._ready()) return;
    this._tone(this.uiBus, 'triangle', 660, 880, 0.1, 0.22, 0);
    this._tone(this.uiBus, 'triangle', 880, 1320, 0.18, 0.24, 0.12);
  }

  setLowHpHeartbeat(active) {
    this._heartbeatActive = !!active;
    if (!active) {
      if (this._heartbeatTimer) {
        clearInterval(this._heartbeatTimer);
        this._heartbeatTimer = null;
      }
      return;
    }
    if (this._heartbeatTimer) return;
    const beat = () => {
      if (!this._heartbeatActive || !this._ready()) return;
      if (this.sampleBuffers.has('heartbeat')) {
        this._playSampleBuffer('heartbeat', this.sfxBus, 0.55, 1.0);
        return;
      }
      this._tone(this.sfxBus, 'sine', 68, 38, 0.11, 0.34, 0);
      this._tone(this.sfxBus, 'sine', 62, 34, 0.1, 0.24, 0.18);
    };
    beat();
    this._heartbeatTimer = setInterval(beat, 820);
  }

  playLand(impactSpeed = 6, surface = 'concrete', posArr = null, occluded = false) {
    if (!this._ready()) return;
    const isRemote = Boolean(posArr);
    if (!this._canPlay(isRemote ? 'remote_land' : 'land', 120)) return;
    if (!this._canAllocateVoice(!isRemote)) return;
    this._trackVoice(0.18);
    const dest = isRemote ? this._createTargetBus(posArr, occluded, 0.18) : this.sfxBus;
    const mag = Math.max(0.25, Math.min(1.0, Math.abs(impactSpeed) / 14)) * (isRemote ? 0.78 : 1.0);
    const baseHz = surface === 'metal' ? 145 : surface === 'wood' ? 115 : surface === 'dirt' || surface === 'grass' ? 76 : 88;
    const noiseHz = surface === 'metal' ? 1800 : surface === 'grass' ? 1150 : 720;
    this._tone(dest, 'sine', baseHz, 34, 0.12, 0.28 * mag, 0);
    this._noiseBurst(dest, 0.09, noiseHz, 0.2 * mag, 1.1, 'bandpass', 0.01);
  }

  playSurfaceImpact(surface = 'concrete', posArr = null, occluded = false) {
    if (!this._ready()) return;
    if (!this._canPlay(`impact_${surface}`, 55)) return;
    this._trackVoice(0.14);
    const dest = posArr ? this._createTargetBus(posArr, occluded, 0.24) : this.sfxBus;
    const v = this._vary();
    if (surface === 'metal') {
      this._tone(dest, 'triangle', 1650 * v.pitch, 740, 0.08, 0.22, 0);
      this._noiseBurst(dest, 0.045, 3200, 0.16, 2.2, 'bandpass', 0);
    } else if (surface === 'wood') {
      this._tone(dest, 'sine', 240 * v.pitch, 95, 0.07, 0.2, 0);
      this._noiseBurst(dest, 0.05, 950, 0.14, 1.0, 'bandpass', 0);
    } else if (surface === 'dirt' || surface === 'grass') {
      this._noiseBurst(dest, 0.07, 520, 0.16, 0.8, 'lowpass', 0);
    } else {
      this._noiseBurst(dest, 0.055, 1900, 0.16, 1.2, 'bandpass', 0);
      this._tone(dest, 'sine', 165 * v.pitch, 68, 0.05, 0.14, 0);
    }
  }

  playDeath() {
    if (!this._ready()) return;
    if (!this._canPlay('death', 400)) return;
    this._trackVoice(0.5);
    this._tone(this.uiBus, 'sawtooth', 190, 46, 0.38, 0.22, 0);
    this._tone(this.uiBus, 'sine', 110, 36, 0.45, 0.28, 0.04);
  }

  playRespawn() {
    if (!this._ready()) return;
    if (!this._canPlay('respawn', 400)) return;
    this._trackVoice(0.32);
    this._tone(this.uiBus, 'triangle', 520, 780, 0.1, 0.18, 0);
    this._tone(this.uiBus, 'sine', 780, 1040, 0.16, 0.16, 0.08);
  }

  playHitConfirm(headshot = false, kill = false) {
    if (!this._ready()) return;
    const v = this._vary();
    if (headshot) {
      this._tone(this.uiBus, 'triangle', 1480 * v.pitch, 2100, 0.045, 0.28, 0);
      this._noiseBurst(this.uiBus, 0.04, 3400, 0.26, 1.4, 'bandpass', 0);
    } else {
      this._tone(this.uiBus, 'triangle', 920 * v.pitch, 680, 0.035, 0.22, 0);
    }
    if (kill) {
      this._tone(this.uiBus, 'sine', 640, 1280, 0.09, 0.26, 0.04);
    }
  }

  playBotCallout(kind = 'spotted', posArr = null) {
    if (!this._ready()) return;
    const now = performance.now();
    if (this._lastCalloutAt && now - this._lastCalloutAt < 2200) return;
    this._lastCalloutAt = now;
    const dest = posArr ? this._createTargetBus(posArr, false, 0.2) : this.sfxBus;
    const tones = {
      spotted: [780, 1040],
      reloading: [620, 480],
      frag: [1120, 1480],
      down: [520, 320],
    }[kind] || [780, 960];
    this._noiseBurst(dest, 0.03, 2400, 0.14, 2.2, 'bandpass', 0);
    this._tone(dest, 'square', tones[0], tones[1], 0.07, 0.1, 0.02);
    this._noiseBurst(dest, 0.025, 2200, 0.1, 2.2, 'bandpass', 0.095);
  }
}

export const sound = new SoundEngine();
