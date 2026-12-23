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

const ALTER_PROFILES_MATCHES_SQL = `
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS matches_played INTEGER NOT NULL DEFAULT 0 CHECK (matches_played >= 0);`;

const ALTER_PROFILES_LOSSES_SQL = `
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS losses INTEGER NOT NULL DEFAULT 0 CHECK (losses >= 0);`;

const ALTER_PROFILES_LAST_ACTIVE_SQL = `
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS last_active BIGINT NOT NULL DEFAULT 0;`;

const CREATE_MATCH_HISTORY_SQL = `
CREATE TABLE IF NOT EXISTS match_history (
  match_id     VARCHAR(64) PRIMARY KEY,
  map_id       VARCHAR(24) NOT NULL DEFAULT 'compound',
  mode         VARCHAR(16) NOT NULL DEFAULT 'tdm',
  started_at   BIGINT      NOT NULL,
  ended_at     BIGINT      NOT NULL,
  duration_sec INTEGER     NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  winner_id    VARCHAR(64) NULL,
  winner_name  VARCHAR(64) NOT NULL DEFAULT 'DRAW',
  participants JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const CREATE_MATCH_HISTORY_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_match_history_ended_at
  ON match_history (ended_at DESC);`;

const INSERT_MATCH_HISTORY_SQL = `
INSERT INTO match_history (
  match_id, map_id, mode, started_at, ended_at, duration_sec, winner_id, winner_name, participants
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
ON CONFLICT (match_id) DO NOTHING
RETURNING match_id;`;

const SELECT_MATCH_HISTORY_BY_CALLSIGN_SQL = `
SELECT match_id, map_id, mode, started_at, ended_at, duration_sec, winner_id, winner_name, participants
FROM match_history
WHERE participants @> $1::jsonb
ORDER BY ended_at DESC
LIMIT $2 OFFSET $3;`;

const CREATE_TELEMETRY_SQL = `
CREATE TABLE IF NOT EXISTS beta_telemetry (
  id           BIGSERIAL   PRIMARY KEY,
  event_type   VARCHAR(32) NOT NULL,
  map_id       VARCHAR(24) NOT NULL DEFAULT 'compound',
  weapon_id    VARCHAR(24) NOT NULL DEFAULT 'pulse',
  duration_sec INTEGER     NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  avg_fps      REAL        NULL,
  latency_ms   INTEGER     NULL,
  respawns     INTEGER     NOT NULL DEFAULT 0 CHECK (respawns >= 0),
  quality_tier VARCHAR(16) NOT NULL DEFAULT 'auto',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const CREATE_FEEDBACK_SQL = `
CREATE TABLE IF NOT EXISTS beta_feedback (
  id             BIGSERIAL    PRIMARY KEY,
  overall_rating SMALLINT     NOT NULL CHECK (overall_rating BETWEEN 1 AND 5),
  weapon_rating  SMALLINT     NULL CHECK (weapon_rating BETWEEN 1 AND 5),
  map_rating     SMALLINT     NULL CHECK (map_rating BETWEEN 1 AND 5),
  perf_rating    SMALLINT     NULL CHECK (perf_rating BETWEEN 1 AND 5),
  net_rating     SMALLINT     NULL CHECK (net_rating BETWEEN 1 AND 5),
  map_id         VARCHAR(24)  NOT NULL DEFAULT 'compound',
  comment        VARCHAR(500) NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);`;

const INSERT_TELEMETRY_SQL = `
INSERT INTO beta_telemetry (
  event_type, map_id, weapon_id, duration_sec, avg_fps, latency_ms, respawns, quality_tier
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);`;

const INSERT_FEEDBACK_SQL = `
INSERT INTO beta_feedback (
  overall_rating, weapon_rating, map_rating, perf_rating, net_rating, map_id, comment
) VALUES ($1, $2, $3, $4, $5, $6, $7);`;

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
  matches_played,
  losses,
  last_active,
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
  matches_played,
  losses,
  last_active,
  updated_at
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13::jsonb, $14, $15, $16, $17, NOW()
)
ON CONFLICT (callsign) DO UPDATE SET
  salt           = EXCLUDED.salt,
  pin_hash       = EXCLUDED.pin_hash,
  xp             = EXCLUDED.xp,
  kills          = EXCLUDED.kills,
  deaths         = EXCLUDED.deaths,
  headshots      = EXCLUDED.headshots,
  wins           = EXCLUDED.wins,
  report_count   = EXCLUDED.report_count,
  weekly         = EXCLUDED.weekly,
  skin_id        = EXCLUDED.skin_id,
  camo_id        = EXCLUDED.camo_id,
  hud_layout     = EXCLUDED.hud_layout,
  created_at     = EXCLUDED.created_at,
  matches_played = EXCLUDED.matches_played,
  losses         = EXCLUDED.losses,
  last_active    = EXCLUDED.last_active,
  updated_at     = NOW();`;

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
    matchesPlayed: Math.max(0, Number(row.matches_played) || 0),
    losses: Math.max(0, Number(row.losses) || 0),
    lastActive: Number(row.last_active) || Number(row.created_at) || Date.now(),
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
        await this.pool.query(ALTER_PROFILES_MATCHES_SQL);
        await this.pool.query(ALTER_PROFILES_LOSSES_SQL);
        await this.pool.query(ALTER_PROFILES_LAST_ACTIVE_SQL);
        await this.pool.query(CREATE_MATCH_HISTORY_SQL);
        await this.pool.query(CREATE_MATCH_HISTORY_INDEX_SQL);
        await this.pool.query(CREATE_TELEMETRY_SQL);
        await this.pool.query(CREATE_FEEDBACK_SQL);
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

  _profileParams(rec) {
    return [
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
      Math.max(0, Math.floor(Number(rec.matchesPlayed) || 0)),
      Math.max(0, Math.floor(Number(rec.losses) || 0)),
      Math.floor(Number(rec.lastActive) || Date.now()),
    ];
  }

  async upsertProfile(rec) {
    await this.pool.query(UPSERT_SQL, this._profileParams(rec));
  }

  async finalizeMatchTransaction(matchRecord, updatedProfiles = []) {
    const useClient = typeof this.pool.connect === 'function';
    const client = useClient ? await this.pool.connect() : this.pool;
    try {
      await client.query('BEGIN');
      const ins = await client.query(INSERT_MATCH_HISTORY_SQL, [
        String(matchRecord.matchId).slice(0, 64),
        String(matchRecord.mapId || 'compound').slice(0, 24),
        String(matchRecord.mode || 'tdm').slice(0, 16),
        Math.floor(Number(matchRecord.startedAt) || Date.now()),
        Math.floor(Number(matchRecord.endedAt) || Date.now()),
        Math.max(0, Math.floor(Number(matchRecord.durationSec) || 0)),
        matchRecord.winnerId ? String(matchRecord.winnerId).slice(0, 64) : null,
        String(matchRecord.winnerName || 'DRAW').slice(0, 64),
        JSON.stringify(Array.isArray(matchRecord.participants) ? matchRecord.participants : []),
      ]);
      if (!ins.rows || ins.rows.length === 0) {
        await client.query('ROLLBACK');
        return { inserted: false, duplicate: true };
      }
      for (const rec of updatedProfiles) {
        await client.query(UPSERT_SQL, this._profileParams(rec));
      }
      await client.query('COMMIT');
      return { inserted: true, duplicate: false };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch {}
      throw err;
    } finally {
      if (useClient && typeof client.release === 'function') {
        client.release();
      }
    }
  }

  async getMatchHistoryForCallsign(callsign, { limit = 10, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
    const filterJson = JSON.stringify([{ callsign }]);
    const res = await this.pool.query(SELECT_MATCH_HISTORY_BY_CALLSIGN_SQL, [
      filterJson,
      safeLimit,
      safeOffset,
    ]);
    return (res.rows || []).map((r) => ({
      matchId: String(r.match_id),
      mapId: String(r.map_id),
      mode: String(r.mode),
      startedAt: Number(r.started_at) || 0,
      endedAt: Number(r.ended_at) || 0,
      durationSec: Math.max(0, Number(r.duration_sec) || 0),
      winnerId: r.winner_id || null,
      winnerName: String(r.winner_name || 'DRAW'),
      participants: Array.isArray(r.participants) ? r.participants : [],
    }));
  }

  async insertTelemetry(ev) {
    await this.pool.query(INSERT_TELEMETRY_SQL, [
      String(ev.eventType).slice(0, 32),
      String(ev.mapId || 'compound').slice(0, 24),
      String(ev.weaponId || 'pulse').slice(0, 24),
      Math.max(0, Math.min(7200, Math.floor(Number(ev.durationSec) || 0))),
      ev.avgFps != null && Number.isFinite(Number(ev.avgFps)) ? Math.max(0, Math.min(360, Number(ev.avgFps))) : null,
      ev.latencyMs != null && Number.isFinite(Number(ev.latencyMs)) ? Math.max(0, Math.min(10000, Math.round(Number(ev.latencyMs)))) : null,
      Math.max(0, Math.min(500, Math.floor(Number(ev.respawns) || 0))),
      String(ev.qualityTier || 'auto').slice(0, 16),
    ]);
  }

  async insertFeedback(fb) {
    await this.pool.query(INSERT_FEEDBACK_SQL, [
      fb.overallRating,
      fb.weaponRating ?? null,
      fb.mapRating ?? null,
      fb.perfRating ?? null,
      fb.netRating ?? null,
      String(fb.mapId || 'compound').slice(0, 24),
      String(fb.comment || '').slice(0, 500),
    ]);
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
