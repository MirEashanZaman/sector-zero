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

export class ProfileStore {
  constructor() {
    this.profiles = new Map();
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
    return {
      callsign: rec.callsign,
      xp: rank.xp,
      level: rank.level,
      rankTitle: rank.title,
      nextLevelXp: rank.nextLevelXp,
      kills: rec.kills,
      deaths: rec.deaths,
      kd,
      wins: rec.wins,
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
        wins: 0,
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

  recordEvent(callsign, { xp = 0, kills = 0, deaths = 0, wins = 0 } = {}) {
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
    rec.wins = Math.max(0, (rec.wins || 0) + wins);
    this._save();
    return this._publicView(rec);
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
