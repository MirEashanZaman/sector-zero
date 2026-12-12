import pg from 'pg';

const { Pool } = pg;

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS profiles (
  callsign      VARCHAR(16) PRIMARY KEY,
  salt          TEXT        NOT NULL DEFAULT '',
  pin_hash      TEXT        NOT NULL DEFAULT '',
  xp            INTEGER     NOT NULL DEFAULT 0 CHECK (xp >= 0),
  kills         INTEGER     NOT NULL DEFAULT 0 CHECK (kills >= 0),
  deaths        INTEGER     NOT NULL DEFAULT 0 CHECK (deaths >= 0),
  headshots     INTEGER     NOT NULL DEFAULT 0 CHECK (headshots >= 0),
  wins          INTEGER     NOT NULL DEFAULT 0 CHECK (wins >= 0),
  report_count  INTEGER     NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  weekly        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  skin_id       VARCHAR(64) NOT NULL DEFAULT 'standard',
  camo_id       VARCHAR(64) NOT NULL DEFAULT 'matte_black',
  hud_layout    JSONB       NULL,
  created_at    BIGINT      NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const CREATE_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_profiles_leaderboard
  ON profiles (xp DESC, kills DESC);`;

const SELECT_ALL_SQL = `
SELECT
  callsign,
  salt,
  pin_hash,
  xp,
  kills,
  deaths,
  headshots,
  wins,
  report_count,
  weekly,
  skin_id,
  camo_id,
  hud_layout,
  created_at
FROM profiles;`;

const UPSERT_SQL = `
INSERT INTO profiles (
  callsign,
  salt,
  pin_hash,
  xp,
  kills,
  deaths,
  headshots,
  wins,
  report_count,
  weekly,
  skin_id,
  camo_id,
  hud_layout,
  created_at,
  updated_at
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13::jsonb, $14, NOW()
)
ON CONFLICT (callsign) DO UPDATE SET
  salt         = EXCLUDED.salt,
  pin_hash     = EXCLUDED.pin_hash,
  xp           = EXCLUDED.xp,
  kills        = EXCLUDED.kills,
  deaths       = EXCLUDED.deaths,
  headshots    = EXCLUDED.headshots,
  wins         = EXCLUDED.wins,
  report_count = EXCLUDED.report_count,
  weekly       = EXCLUDED.weekly,
  skin_id      = EXCLUDED.skin_id,
  camo_id      = EXCLUDED.camo_id,
  hud_layout   = EXCLUDED.hud_layout,
  created_at   = EXCLUDED.created_at,
  updated_at   = NOW();`;

function isLocalDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1';
  } catch {
    return false;
  }
}

export function sanitizePgError(err) {
  const code = err?.code || 'PG_ERROR';
  // Strip any accidental connection string credentials if present in message
  const rawMsg = String(err?.message || 'PostgreSQL operation failed').replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    '[REDACTED_DB_URL]'
  );
  return { code, message: rawMsg };
}

function rowToProfile(row) {
  return {
    callsign: String(row.callsign),
    salt: String(row.salt || ''),
    pinHash: String(row.pin_hash || ''),
    xp: Math.max(0, Number(row.xp) || 0),
    kills: Math.max(0, Number(row.kills) || 0),
    deaths: Math.max(0, Number(row.deaths) || 0),
    headshots: Math.max(0, Number(row.headshots) || 0),
    wins: Math.max(0, Number(row.wins) || 0),
    reportCount: Math.max(0, Number(row.report_count) || 0),
    weekly: row.weekly && typeof row.weekly === 'object' ? row.weekly : {},
    skinId: String(row.skin_id || 'standard'),
    camoId: String(row.camo_id || 'matte_black'),
    hudLayout: row.hud_layout && typeof row.hud_layout === 'object' ? row.hud_layout : null,
    createdAt: Number(row.created_at) || Date.now(),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PgStore {
  constructor({
    connectionString,
    pool = null,
    logger = console,
    maxRetries = 3,
    retryBaseMs = 2000,
    connectionTimeoutMillis = 15000,
    idleTimeoutMillis = 30000,
    max = 5,
  } = {}) {
    if (!pool && !connectionString) {
      throw new Error('PgStore requires either a connectionString or an injected pool');
    }
    this.logger = logger || console;
    this.maxRetries = Math.max(1, Number(maxRetries) || 3);
    this.retryBaseMs = Math.max(0, Number(retryBaseMs) ?? 2000);
    this._closed = false;
    this._ownsPool = !pool;

    if (pool) {
      this.pool = pool;
    } else {
      const useSsl = !isLocalDatabaseUrl(connectionString);
      this.pool = new Pool({
        connectionString,
        max,
        idleTimeoutMillis,
        connectionTimeoutMillis,
        ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {}),
      });
    }

    if (typeof this.pool.on === 'function') {
      this.pool.on('error', (err) => {
        const clean = sanitizePgError(err);
        this.logger.error(`[pg-store] Idle client error (${clean.code}): ${clean.message}`);
      });
    }
  }

  async init() {
    let lastErr = null;
    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        await this.pool.query(CREATE_TABLE_SQL);
        await this.pool.query(CREATE_INDEX_SQL);
        return true;
      } catch (err) {
        lastErr = err;
        const clean = sanitizePgError(err);
        this.logger.error(
          `[pg-store] Startup init attempt ${attempt}/${this.maxRetries} failed (${clean.code}): ${clean.message}`
        );
        if (attempt < this.maxRetries) {
          await sleep(this.retryBaseMs * attempt);
        }
      }
    }
    throw lastErr;
  }

  async loadAll() {
    const res = await this.pool.query(SELECT_ALL_SQL);
    const out = new Map();
    for (const row of res.rows || []) {
      const rec = rowToProfile(row);
      out.set(rec.callsign, rec);
    }
    return out;
  }

  async upsertProfile(rec) {
    const params = [
      rec.callsign,
      rec.salt || '',
      rec.pinHash || '',
      Math.max(0, Math.floor(Number(rec.xp) || 0)),
      Math.max(0, Math.floor(Number(rec.kills) || 0)),
      Math.max(0, Math.floor(Number(rec.deaths) || 0)),
      Math.max(0, Math.floor(Number(rec.headshots) || 0)),
      Math.max(0, Math.floor(Number(rec.wins) || 0)),
      Math.max(0, Math.floor(Number(rec.reportCount) || 0)),
      JSON.stringify(rec.weekly && typeof rec.weekly === 'object' ? rec.weekly : {}),
      rec.skinId || 'standard',
      rec.camoId || 'matte_black',
      rec.hudLayout ? JSON.stringify(rec.hudLayout) : null,
      Math.floor(Number(rec.createdAt) || Date.now()),
    ];
    await this.pool.query(UPSERT_SQL, params);
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    if (this._ownsPool && typeof this.pool.end === 'function') {
      await this.pool.end();
    } else if (typeof this.pool.end === 'function') {
      await this.pool.end();
    }
  }
}
