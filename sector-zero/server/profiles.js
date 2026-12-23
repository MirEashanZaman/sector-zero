import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PgStore, sanitizePgError } from './pg-store.js';
import {
  calculateMatchCompletionXp,
  getUnlockedInventory,
  getNewlyUnlockedItems,
} from '../shared/progression.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROFILES_PATH = path.join(DATA_DIR, 'profiles.json');
const PROFILES_BAK = path.join(DATA_DIR, 'profiles.json.bak');
const SCHEMA_VERSION = 1;

const RANK_TITLES = [
  'RECRUIT',
  'PRIVATE',
  'CORPORAL',
  'SERGEANT',
  'LIEUTENANT',
  'CAPTAIN',
  'MAJOR',
  'COLONEL',
  'GENERAL',
];

export function computeRankInfo(xp) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  const level = Math.floor(Math.sqrt(safeXp / 100)) + 1;
  const titleIdx = Math.min(RANK_TITLES.length - 1, Math.floor((level - 1) / 2));
  const nextLevelXp = level * level * 100;
  return {
    level,
    title: RANK_TITLES[titleIdx],
    xp: safeXp,
    nextLevelXp,
  };
}

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin || ''), salt, 32).toString('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

const ALLOWED_HUD_IDS = new Set([
  'touch-joystick',
  'touch-fire',
  'touch-fire-left',
  'touch-ads',
  'touch-jump',
  'touch-crouch',
  'touch-dash',
  'touch-reload',
  'touch-pause',
]);

function sanitizeHudLayout(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clean = {};
  let count = 0;
  for (const [id, cfg] of Object.entries(raw)) {
    if (!ALLOWED_HUD_IDS.has(id) || !cfg || typeof cfg !== 'object') continue;
    clean[id] = {
      x: Math.max(4, Math.min(96, Number(cfg.x) || 50)),
      y: Math.max(6, Math.min(94, Number(cfg.y) || 50)),
      scale: Math.max(0.6, Math.min(1.7, Number(cfg.scale) || 1)),
      opacity: Math.max(0.25, Math.min(1, Number(cfg.opacity) || 0.85)),
    };
    count += 1;
  }
  return count > 0 ? clean : null;
}

function normalizeKey(callsign) {
  return String(callsign || 'PILOT')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16) || 'PILOT';
}

function getCurrentWeekId() {
  const days = Math.floor(Date.now() / 86400000);
  return Math.floor((days + 3) / 7);
}

const WEEKLY_GOALS = Object.freeze([
  { id: 'kills', label: 'Eliminate 25 Enemies', stat: 'kills', target: 25, rewardXp: 350 },
  { id: 'headshots', label: 'Score 8 Headshots', stat: 'headshots', target: 8, rewardXp: 300 },
  { id: 'wins', label: 'Win 3 Matches', stat: 'wins', target: 3, rewardXp: 400 },
]);

function ensureWeeklyState(rec) {
  const wk = getCurrentWeekId();
  if (!rec.weekly || rec.weekly.weekId !== wk) {
    rec.weekly = { weekId: wk, kills: 0, headshots: 0, wins: 0, claimed: {} };
  }
  return rec.weekly;
}

export class ProfileStore {
  constructor({
    dataDir = DATA_DIR,
    logger = console,
    fsApi = fs,
    databaseUrl = '',
    pgStore = null,
    retryBaseMs = 1000,
    retryMaxMs = 30000,
  } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.profilesPath = path.join(this.dataDir, 'profiles.json');
    this.profilesBak = path.join(this.dataDir, 'profiles.json.bak');
    this.logger = logger || console;
    this.fs = fsApi || fs;
    this.profiles = new Map();
    this.reports = [];
    this.matchHistory = [];
    this._finalizedMatchIds = new Set();
    this.lastSaveOk = true;
    this.lastSaveError = null;
    this.loadedFromBackup = false;
    this.startupReadFailed = false;
    this._primaryKnownValid = false;
    this._saving = false;
    this._pendingSave = false;
    this._writeSeq = 0;

    // PostgreSQL write-through persistence state
    this._pgStore = pgStore || (databaseUrl ? new PgStore({ connectionString: databaseUrl, logger: this.logger }) : null);
    this.isPgEnabled = !!this._pgStore;
    this._initialized = !this.isPgEnabled;
    this._closing = false;
    this._dirtyKeys = new Set();
    this._keyVersions = new Map();
    this._inFlight = new Map();
    this._retryTimer = null;
    this._retryAttempt = 0;
    this._retryBaseMs = Math.max(10, Number(retryBaseMs) || 1000);
    this._retryMaxMs = Math.max(this._retryBaseMs, Number(retryMaxMs) || 30000);

    if (!this.isPgEnabled) {
      this._load();
    }
  }

  async init() {
    if (!this.isPgEnabled) {
      this._initialized = true;
      return true;
    }
    try {
      await this._pgStore.init();
      const loaded = await this._pgStore.loadAll();
      this.profiles.clear();
      for (const [k, v] of loaded.entries()) {
        this.profiles.set(k, v);
      }
      this._initialized = true;
      this.startupReadFailed = false;
      this.lastSaveOk = true;
      this.lastSaveError = null;
      return true;
    } catch (err) {
      const clean = sanitizePgError(err);
      this.startupReadFailed = true;
      this.lastSaveOk = false;
      this.lastSaveError = { code: clean.code, message: clean.message, at: Date.now() };
      this.logger.error(`[profiles] Fatal PostgreSQL startup error (${clean.code}): ${clean.message}`);
      throw err;
    }
  }

  beginShutdown() {
    this._closing = true;
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  async flushKey(callsign) {
    if (!this.isPgEnabled) return this.lastSaveOk;
    const key = normalizeKey(callsign);
    if (this._inFlight.has(key)) {
      await this._inFlight.get(key);
    }
    if (this._dirtyKeys.has(key)) {
      await this._drainKey(key);
    }
    return !this._dirtyKeys.has(key);
  }

  async flushAll() {
    if (!this.isPgEnabled) {
      return { ok: this.lastSaveOk, failedKeys: this.lastSaveOk ? [] : ['__json__'] };
    }
    if (this._inFlight.size > 0) {
      await Promise.allSettled([...this._inFlight.values()]);
    }
    const keys = [...this._dirtyKeys];
    if (keys.length > 0) {
      await Promise.allSettled(keys.map((k) => this._drainKey(k)));
    }
    const failedKeys = [...this._dirtyKeys];
    return { ok: failedKeys.length === 0, failedKeys };
  }

  async close() {
    this.beginShutdown();
    if (!this.isPgEnabled) {
      return { ok: this.lastSaveOk, failedKeys: this.lastSaveOk ? [] : ['__json__'] };
    }
    const res = await this.flushAll();
    if (res.failedKeys.length > 0) {
      this.logger.error(
        `[profiles] Shutdown flush incomplete; ${res.failedKeys.length} profile(s) could not be persisted`
      );
    }
    try {
      await this._pgStore.close();
    } catch (err) {
      const clean = sanitizePgError(err);
      this.logger.error(`[profiles] Error closing PostgreSQL pool (${clean.code}): ${clean.message}`);
    }
    return res;
  }

  exportSnapshot() {
    return {
      version: SCHEMA_VERSION,
      profiles: Object.fromEntries(this.profiles.entries()),
    };
  }

  getStorageHealth() {
    return {
      backend: this.isPgEnabled ? 'postgres' : 'json',
      dataDir: this.isPgEnabled ? null : this.dataDir,
      initialized: this._initialized,
      closing: this._closing,
      lastSaveOk: this.lastSaveOk,
      lastSaveError: this.lastSaveError,
      loadedFromBackup: this.loadedFromBackup,
      startupReadFailed: this.startupReadFailed,
      primaryKnownValid: this._primaryKnownValid,
      dirtyCount: this._dirtyKeys.size,
      inFlightCount: this._inFlight.size,
      profileCount: this.profiles.size,
    };
  }

  _scheduleRetry() {
    if (this._closing || !this.isPgEnabled || this._dirtyKeys.size === 0 || this._retryTimer) return;
    const delay = Math.min(this._retryMaxMs, this._retryBaseMs * Math.pow(2, this._retryAttempt));
    this._retryAttempt = Math.min(this._retryAttempt + 1, 10);
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this._closing || this._dirtyKeys.size === 0) return;
      for (const k of [...this._dirtyKeys]) {
        if (!this._inFlight.has(k)) {
          this._drainKey(k);
        }
      }
    }, delay);
    if (typeof this._retryTimer.unref === 'function') this._retryTimer.unref();
  }

  _drainKey(key) {
    if (!this.isPgEnabled) return Promise.resolve(true);
    if (this._inFlight.has(key)) return this._inFlight.get(key);

    const p = (async () => {
      while (this._dirtyKeys.has(key)) {
        const snapVer = this._keyVersions.get(key) || 0;
        const latest = this.profiles.get(key);
        this._dirtyKeys.delete(key);
        if (!latest) break;
        const clone = {
          ...latest,
          weekly: latest.weekly ? { ...latest.weekly, claimed: { ...(latest.weekly.claimed || {}) } } : {},
          hudLayout: latest.hudLayout ? JSON.parse(JSON.stringify(latest.hudLayout)) : null,
        };
        try {
          await this._pgStore.upsertProfile(clone);
          // Only mark healthy if no other dirty keys remain
          if (this._dirtyKeys.size === 0) {
            this.lastSaveOk = true;
            this.lastSaveError = null;
            this._retryAttempt = 0;
            if (this._retryTimer) {
              clearTimeout(this._retryTimer);
              this._retryTimer = null;
            }
          }
          // If a newer mutation arrived mid-flight, re-mark dirty so the loop persists it next
          if ((this._keyVersions.get(key) || 0) !== snapVer) {
            this._dirtyKeys.add(key);
          }
        } catch (err) {
          this._dirtyKeys.add(key);
          const clean = sanitizePgError(err);
          this.lastSaveOk = false;
          this.lastSaveError = { code: clean.code, message: clean.message, at: Date.now() };
          this.logger.error(`[profiles] PostgreSQL upsert failed (${clean.code}): ${clean.message}`);
          this._scheduleRetry();
          return false;
        }
      }
      return true;
    })().finally(() => {
      this._inFlight.delete(key);
    });

    this._inFlight.set(key, p);
    return p;
  }

  _markDirtyAndSave(key) {
    if (this._closing) {
      return { ok: false, error: 'SHUTTING_DOWN' };
    }
    if (!this.isPgEnabled) {
      return this._save();
    }
    if (!this._initialized || this.startupReadFailed) {
      this.lastSaveOk = false;
      return { ok: false, error: 'STARTUP_READ_FAILED' };
    }
    this._keyVersions.set(key, (this._keyVersions.get(key) || 0) + 1);
    this._dirtyKeys.add(key);
    this._drainKey(key);
    return { ok: true, pending: true, error: null };
  }

  _load() {
    const f = this.fs;
    const candidates = [
      { file: this.profilesPath, isBackup: false },
      { file: this.profilesBak, isBackup: true },
    ];
    let anyExisted = false;
    let hadReadError = false;
    for (const { file, isBackup } of candidates) {
      let exists = false;
      try {
        exists = f.existsSync(file);
      } catch (err) {
        hadReadError = true;
        this.logger.error(
          `[profiles] Failed to stat ${path.basename(file)}: ${err?.code || err?.message || 'unknown error'}`
        );
        continue;
      }
      if (!exists) continue;
      anyExisted = true;
      try {
        const raw = f.readFileSync(file, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === SCHEMA_VERSION && parsed.profiles && typeof parsed.profiles === 'object') {
          for (const [k, v] of Object.entries(parsed.profiles)) {
            this.profiles.set(k, v);
          }
          if (isBackup) {
            this.loadedFromBackup = true;
            this._primaryKnownValid = false;
            this.logger.warn(
              `[profiles] Recovered ${this.profiles.size} profile(s) from backup (${path.basename(file)})`
            );
          } else {
            this._primaryKnownValid = true;
          }
          return;
        }
        hadReadError = true;
        this.logger.error(`[profiles] Invalid schema in ${path.basename(file)}; skipping`);
      } catch (err) {
        hadReadError = true;
        this.logger.error(
          `[profiles] Failed to read/parse ${path.basename(file)}: ${err?.code || err?.message || 'unknown error'}`
        );
      }
    }
    if ((anyExisted || hadReadError) && this.profiles.size === 0) {
      this.startupReadFailed = true;
      this.lastSaveOk = false;
      this.lastSaveError = {
        code: 'STARTUP_READ_FAILED',
        message: 'Existing profile data could not be read; writes blocked to prevent overwriting data',
        at: Date.now(),
      };
      this.logger.error(
        '[profiles] Existing profile storage unreadable at startup; blocking destructive writes until resolved'
      );
    }
  }

  _save() {
    if (this.startupReadFailed) {
      this.lastSaveOk = false;
      this.logger.error('[profiles] Refusing to persist because startup read failed; existing data preserved');
      return { ok: false, error: 'STARTUP_READ_FAILED' };
    }
    if (this._saving) {
      this._pendingSave = true;
      return { ok: this.lastSaveOk, queued: true, error: this.lastSaveError?.code || null };
    }
    this._saving = true;
    let lastResult = { ok: true, error: null };
    try {
      do {
        this._pendingSave = false;
        lastResult = this._writeOnce();
      } while (this._pendingSave);
    } finally {
      this._saving = false;
    }
    return lastResult;
  }

  _writeOnce() {
    const f = this.fs;
    const tmp = `${this.profilesPath}.${process.pid}.${++this._writeSeq}.tmp`;
    let fd = null;
    try {
      f.mkdirSync(this.dataDir, { recursive: true });
      const payload = JSON.stringify(
        {
          version: SCHEMA_VERSION,
          profiles: Object.fromEntries(this.profiles.entries()),
        },
        null,
        2
      );
      fd = f.openSync(tmp, 'w', 0o600);
      f.writeFileSync(fd, payload, 'utf8');
      try {
        f.fsyncSync(fd);
      } catch {
        // Some virtual/network filesystems do not support fsync; atomic rename still proceeds.
      }
      f.closeSync(fd);
      fd = null;

      // Only rotate primary -> backup if the current primary is known-valid.
      // Never overwrite a valid .bak with a corrupt primary after backup recovery.
      if (this._primaryKnownValid && f.existsSync(this.profilesPath)) {
        try {
          f.copyFileSync(this.profilesPath, this.profilesBak);
        } catch (bakErr) {
          this.logger.warn(
            `[profiles] Backup copy failed (${path.basename(this.profilesBak)}): ${bakErr?.code || bakErr?.message || 'unknown error'}`
          );
        }
      }

      f.renameSync(tmp, this.profilesPath);
      this._primaryKnownValid = true;
      this.lastSaveOk = true;
      this.lastSaveError = null;
      return { ok: true, error: null };
    } catch (err) {
      if (fd !== null) {
        try { f.closeSync(fd); } catch {}
      }
      try {
        if (f.existsSync(tmp)) f.unlinkSync(tmp);
      } catch {}
      const code = err?.code || 'WRITE_FAILED';
      const message = err?.message || 'Unknown filesystem error';
      this.lastSaveOk = false;
      this.lastSaveError = { code, message, at: Date.now() };
      this.logger.error(`[profiles] Persist failed (${code}): ${message}`);
      return { ok: false, error: code };
    }
  }

  _publicView(rec) {
    const rank = computeRankInfo(rec.xp);
    const kd = rec.deaths > 0 ? +(rec.kills / rec.deaths).toFixed(2) : rec.kills;
    const wk = ensureWeeklyState(rec);
    const challenges = WEEKLY_GOALS.map((g) => ({
      id: g.id,
      label: g.label,
      progress: Math.min(g.target, wk[g.stat] || 0),
      target: g.target,
      rewardXp: g.rewardXp,
      completed: (wk[g.stat] || 0) >= g.target,
    }));
    const inv = getUnlockedInventory(rank.level);
    return {
      callsign: rec.callsign,
      xp: rank.xp,
      level: rank.level,
      rankTitle: rank.title,
      nextLevelXp: rank.nextLevelXp,
      kills: rec.kills,
      deaths: rec.deaths,
      headshots: rec.headshots || 0,
      kd,
      wins: rec.wins,
      matchesPlayed: rec.matchesPlayed || 0,
      losses: rec.losses || 0,
      createdAt: rec.createdAt || 0,
      lastActive: rec.lastActive || rec.createdAt || 0,
      unlockedWeapons: inv.weapons,
      unlockedSkins: inv.skins,
      unlockedCamos: inv.camos,
      challenges,
      reportCount: rec.reportCount || 0,
      skinId: rec.skinId || 'standard',
      camoId: rec.camoId || 'matte_black',
      hudLayout: rec.hudLayout || null,
    };
  }

  loginOrCreate(callsign, pin = '') {
    const key = normalizeKey(callsign);
    let rec = this.profiles.get(key);
    if (!rec) {
      if (this._closing) {
        return { ok: false, persisted: false, error: 'Server shutting down' };
      }
      const salt = crypto.randomBytes(8).toString('hex');
      rec = {
        callsign: key,
        salt,
        pinHash: pin ? hashPin(pin, salt) : '',
        xp: 0,
        kills: 0,
        deaths: 0,
        headshots: 0,
        wins: 0,
        matchesPlayed: 0,
        losses: 0,
        reportCount: 0,
        weekly: { weekId: getCurrentWeekId(), kills: 0, headshots: 0, wins: 0, claimed: {} },
        skinId: 'standard',
        camoId: 'matte_black',
        hudLayout: null,
        createdAt: Date.now(),
        lastActive: Date.now(),
      };
      this.profiles.set(key, rec);
      const saveRes = this._markDirtyAndSave(key);
      return {
        ok: true,
        persisted: this.isPgEnabled ? false : saveRes.ok,
        ...(saveRes.pending ? { persistencePending: true } : {}),
        ...(saveRes.ok ? {} : { storageError: saveRes.error }),
        profile: this._publicView(rec),
      };
    }
    if (rec.pinHash) {
      if (!pin || !safeEqualHex(hashPin(pin, rec.salt), rec.pinHash)) {
        return { ok: false, error: 'Invalid PIN for this callsign' };
      }
    }
    return { ok: true, profile: this._publicView(rec) };
  }

  getPublic(callsign) {
    const key = normalizeKey(callsign);
    const rec = this.profiles.get(key);
    return rec ? this._publicView(rec) : null;
  }

  recordEvent(callsign, { xp = 0, kills = 0, deaths = 0, wins = 0, headshots = 0 } = {}) {
    if (this._closing) return null;
    const key = normalizeKey(callsign);
    let rec = this.profiles.get(key);
    if (!rec) {
      this.loginOrCreate(key);
      rec = this.profiles.get(key);
    }
    if (!rec) return null;
    rec.xp = Math.max(0, (rec.xp || 0) + xp);
    rec.kills = Math.max(0, (rec.kills || 0) + kills);
    rec.deaths = Math.max(0, (rec.deaths || 0) + deaths);
    rec.headshots = Math.max(0, (rec.headshots || 0) + headshots);
    rec.wins = Math.max(0, (rec.wins || 0) + wins);
    rec.lastActive = Date.now();

    const wk = ensureWeeklyState(rec);
    wk.kills = (wk.kills || 0) + Math.max(0, kills);
    wk.headshots = (wk.headshots || 0) + Math.max(0, headshots);
    wk.wins = (wk.wins || 0) + Math.max(0, wins);
    for (const g of WEEKLY_GOALS) {
      if ((wk[g.stat] || 0) >= g.target && !wk.claimed[g.id]) {
        wk.claimed[g.id] = true;
        rec.xp += g.rewardXp;
      }
    }

    this._markDirtyAndSave(key);
    return this._publicView(rec);
  }

  getLeaderboard(limit = 15, offset = 0) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    return [...this.profiles.values()]
      .sort((a, b) => (b.xp || 0) - (a.xp || 0) || (b.kills || 0) - (a.kills || 0))
      .slice(safeOffset, safeOffset + safeLimit)
      .map((rec) => this._publicView(rec));
  }

  /**
   * Server-authoritative, idempotent match finalization.
   * Deduplicates by unique matchId; when PostgreSQL is active, uses an atomic
   * transaction so match_history and participant profile updates commit together.
   */
  async finalizeMatch({
    matchId,
    mapId = 'compound',
    mode = 'tdm',
    startedAt = Date.now(),
    endedAt = Date.now(),
    winnerId = null,
    winnerName = 'DRAW',
    participants = [],
  } = {}) {
    const cleanMatchId = String(matchId || '').trim().slice(0, 64);
    if (!cleanMatchId) {
      return { ok: false, duplicate: false, error: 'Missing matchId', summaries: {} };
    }
    if (this._closing) {
      return { ok: false, duplicate: false, error: 'Server shutting down', summaries: {} };
    }
    if (this._finalizedMatchIds.has(cleanMatchId)) {
      return { ok: true, duplicate: true, summaries: {} };
    }

    const durationSec = Math.max(0, Math.min(7200, Math.round((endedAt - startedAt) / 1000)));
    const summaries = {};
    const updatedRecs = [];
    const seenCallsigns = new Set();
    const recordParticipants = [];

    for (const p of participants) {
      if (!p || p.isBot) continue;
      const key = normalizeKey(p.callsign || p.name);
      if (!key || seenCallsigns.has(key)) continue;
      seenCallsigns.add(key);

      let rec = this.profiles.get(key);
      if (!rec) {
        this.loginOrCreate(key);
        rec = this.profiles.get(key);
      }
      if (!rec) continue;

      const prevRank = computeRankInfo(rec.xp);
      const won = Boolean(p.won);
      const xpAwarded = calculateMatchCompletionXp({ won, participated: true });
      const kills = Math.max(0, Math.floor(Number(p.kills) || 0));
      const deaths = Math.max(0, Math.floor(Number(p.deaths) || 0));

      const nextRec = {
        ...rec,
        xp: Math.max(0, (rec.xp || 0) + xpAwarded),
        wins: Math.max(0, (rec.wins || 0) + (won ? 1 : 0)),
        losses: Math.max(0, (rec.losses || 0) + (won ? 0 : 1)),
        matchesPlayed: Math.max(0, (rec.matchesPlayed || 0) + 1),
        lastActive: endedAt,
        weekly: rec.weekly ? { ...rec.weekly, claimed: { ...(rec.weekly.claimed || {}) } } : ensureWeeklyState({}),
      };

      const wk = ensureWeeklyState(nextRec);
      if (won) wk.wins = (wk.wins || 0) + 1;
      for (const g of WEEKLY_GOALS) {
        if ((wk[g.stat] || 0) >= g.target && !wk.claimed[g.id]) {
          wk.claimed[g.id] = true;
          nextRec.xp += g.rewardXp;
        }
      }

      const newRank = computeRankInfo(nextRec.xp);
      const newlyUnlocked = getNewlyUnlockedItems(prevRank.level, newRank.level);

      updatedRecs.push(nextRec);
      recordParticipants.push({
        callsign: key,
        team: p.team || null,
        kills,
        deaths,
        won,
        xpEarned: nextRec.xp - (rec.xp || 0),
      });
      summaries[key] = {
        callsign: key,
        won,
        kills,
        deaths,
        xpEarned: nextRec.xp - (rec.xp || 0),
        prevLevel: prevRank.level,
        newLevel: newRank.level,
        xp: newRank.xp,
        nextLevelXp: newRank.nextLevelXp,
        newlyUnlocked,
        profile: this._publicView(nextRec),
      };
    }

    const matchRecord = {
      matchId: cleanMatchId,
      mapId: String(mapId || 'compound').slice(0, 24),
      mode: String(mode || 'tdm').slice(0, 16),
      startedAt: Math.floor(Number(startedAt) || Date.now()),
      endedAt: Math.floor(Number(endedAt) || Date.now()),
      durationSec,
      winnerId: winnerId ? String(winnerId).slice(0, 64) : null,
      winnerName: String(winnerName || 'DRAW').slice(0, 64),
      participants: recordParticipants,
    };

    if (this.isPgEnabled) {
      try {
        const tx = await this._pgStore.finalizeMatchTransaction(matchRecord, updatedRecs);
        if (tx.duplicate) {
          this._finalizedMatchIds.add(cleanMatchId);
          return { ok: true, duplicate: true, summaries: {} };
        }
      } catch (err) {
        const clean = sanitizePgError(err);
        this.logger.error(`[profiles] Match finalization transaction failed (${clean.code}): ${clean.message}`);
        return { ok: false, duplicate: false, error: clean.message, summaries: {} };
      }
    }

    // Commit in-memory state only after transaction succeeds (or in local JSON mode)
    this._finalizedMatchIds.add(cleanMatchId);
    if (this._finalizedMatchIds.size > 2000) {
      const first = this._finalizedMatchIds.values().next().value;
      this._finalizedMatchIds.delete(first);
    }
    for (const nextRec of updatedRecs) {
      this.profiles.set(nextRec.callsign, nextRec);
      if (!this.isPgEnabled) {
        this._markDirtyAndSave(nextRec.callsign);
      }
    }
    this.matchHistory.unshift(matchRecord);
    if (this.matchHistory.length > 200) this.matchHistory.pop();

    return { ok: true, duplicate: false, matchRecord, summaries };
  }

  async getMatchHistory(callsign, { limit = 10, offset = 0 } = {}) {
    const key = normalizeKey(callsign);
    const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));

    if (this.isPgEnabled) {
      const rows = await this._pgStore.getMatchHistoryForCallsign(key, { limit: safeLimit, offset: safeOffset });
      return {
        ok: true,
        callsign: key,
        limit: safeLimit,
        offset: safeOffset,
        matches: rows.map((m) => {
          const me = m.participants.find((p) => p.callsign === key) || null;
          return {
            matchId: m.matchId,
            mapId: m.mapId,
            mode: m.mode,
            startedAt: m.startedAt,
            endedAt: m.endedAt,
            durationSec: m.durationSec,
            winnerName: m.winnerName,
            won: Boolean(me?.won),
            kills: me?.kills || 0,
            deaths: me?.deaths || 0,
            xpEarned: me?.xpEarned || 0,
          };
        }),
      };
    }

    const filtered = this.matchHistory.filter((m) =>
      m.participants.some((p) => p.callsign === key)
    );
    const page = filtered.slice(safeOffset, safeOffset + safeLimit).map((m) => {
      const me = m.participants.find((p) => p.callsign === key) || null;
      return {
        matchId: m.matchId,
        mapId: m.mapId,
        mode: m.mode,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
        durationSec: m.durationSec,
        winnerName: m.winnerName,
        won: Boolean(me?.won),
        kills: me?.kills || 0,
        deaths: me?.deaths || 0,
        xpEarned: me?.xpEarned || 0,
      };
    });
    return {
      ok: true,
      callsign: key,
      limit: safeLimit,
      offset: safeOffset,
      total: filtered.length,
      matches: page,
    };
  }

  setCosmetics(callsign, { skinId, camoId } = {}) {
    if (this._closing) return null;
    const key = normalizeKey(callsign);
    const rec = this.profiles.get(key);
    if (!rec) return null;
    if (typeof skinId === 'string' && skinId) rec.skinId = skinId;
    if (typeof camoId === 'string' && camoId) rec.camoId = camoId;
    this._markDirtyAndSave(key);
    return this._publicView(rec);
  }

  reportPlayer({ reporter = 'ANON', target = '', reason = 'unsporting' } = {}) {
    if (this._closing) {
      return { ok: false, error: 'Server shutting down' };
    }
    const repKey = normalizeKey(reporter);
    const tgtKey = normalizeKey(target);
    const cleanReason = String(reason || 'unsporting').trim().slice(0, 64) || 'unsporting';
    if (!tgtKey || repKey === tgtKey) {
      return { ok: false, error: 'Invalid report target' };
    }
    const already = this.reports.some((r) => r.reporter === repKey && r.target === tgtKey);
    if (!already) {
      this.reports.push({ reporter: repKey, target: tgtKey, reason: cleanReason, at: Date.now() });
      if (this.reports.length > 500) this.reports.shift();
      const rec = this.profiles.get(tgtKey);
      if (rec) {
        rec.reportCount = (rec.reportCount || 0) + 1;
        this._markDirtyAndSave(tgtKey);
      }
    }
    const totalForTarget = this.reports.filter((r) => r.target === tgtKey).length;
    return {
      ok: true,
      target: tgtKey,
      reports: totalForTarget,
      flagged: totalForTarget >= 3,
    };
  }

  saveHudLayout(callsign, hudLayout, pin = '') {
    if (this._closing) {
      return { ok: false, persisted: false, status: 503, error: 'Server shutting down', profile: null };
    }
    const key = normalizeKey(callsign);
    let rec = this.profiles.get(key);
    if (!rec) {
      this.loginOrCreate(key, pin);
      rec = this.profiles.get(key);
    }
    if (!rec) return { ok: false, status: 400, profile: null };
    if (rec.pinHash) {
      if (!pin || !safeEqualHex(hashPin(pin, rec.salt), rec.pinHash)) {
        return { ok: false, status: 401, error: 'Invalid PIN for this callsign', profile: null };
      }
    }
    const clean = sanitizeHudLayout(hudLayout);
    if (!clean) return { ok: false, status: 400, profile: null };
    rec.hudLayout = clean;
    const saveRes = this._markDirtyAndSave(key);
    return {
      ok: saveRes.ok,
      persisted: this.isPgEnabled ? false : saveRes.ok,
      ...(saveRes.pending ? { persistencePending: true } : {}),
      status: saveRes.ok ? 200 : 500,
      profile: this._publicView(rec),
      ...(saveRes.ok ? {} : { error: `Failed to persist HUD layout (${saveRes.error})` }),
    };
  }
}
