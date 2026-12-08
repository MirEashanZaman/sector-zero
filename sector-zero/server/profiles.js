import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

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
  constructor() {
    this.profiles = new Map();
    this.reports = [];
    this._load();
  }

  _load() {
    for (const p of [PROFILES_PATH, PROFILES_BAK]) {
      try {
        if (!fs.existsSync(p)) continue;
        const raw = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === SCHEMA_VERSION && parsed.profiles) {
          for (const [k, v] of Object.entries(parsed.profiles)) {
            this.profiles.set(k, v);
          }
          return;
        }
      } catch {}
    }
  }

  _save() {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const payload = JSON.stringify(
        {
          version: SCHEMA_VERSION,
          profiles: Object.fromEntries(this.profiles.entries()),
        },
        null,
        2
      );
      const tmp = `${PROFILES_PATH}.tmp`;
      fs.writeFileSync(tmp, payload, 'utf8');
      if (fs.existsSync(PROFILES_PATH)) {
        try {
          fs.copyFileSync(PROFILES_PATH, PROFILES_BAK);
        } catch {}
      }
      fs.renameSync(tmp, PROFILES_PATH);
    } catch {}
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
        reportCount: 0,
        weekly: { weekId: getCurrentWeekId(), kills: 0, headshots: 0, wins: 0, claimed: {} },
        skinId: 'standard',
        camoId: 'matte_black',
        hudLayout: null,
        createdAt: Date.now(),
      };
      this.profiles.set(key, rec);
      this._save();
      return { ok: true, profile: this._publicView(rec) };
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

    this._save();
    return this._publicView(rec);
  }

  getLeaderboard(limit = 15) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    return [...this.profiles.values()]
      .sort((a, b) => (b.xp || 0) - (a.xp || 0) || (b.kills || 0) - (a.kills || 0))
      .slice(0, safeLimit)
      .map((rec) => this._publicView(rec));
  }

  setCosmetics(callsign, { skinId, camoId } = {}) {
    const key = normalizeKey(callsign);
    const rec = this.profiles.get(key);
    if (!rec) return null;
    if (typeof skinId === 'string' && skinId) rec.skinId = skinId;
    if (typeof camoId === 'string' && camoId) rec.camoId = camoId;
    this._save();
    return this._publicView(rec);
  }

  reportPlayer({ reporter = 'ANON', target = '', reason = 'unsporting' } = {}) {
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
        this._save();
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
    this._save();
    return { ok: true, status: 200, profile: this._publicView(rec) };
  }
}
