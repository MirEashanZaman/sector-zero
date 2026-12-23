import assert from 'node:assert/strict';
import { PgStore, sanitizePgError } from '../server/pg-store.js';
import { ProfileStore } from '../server/profiles.js';

function makeMemoryLogger() {
  const logs = { warn: [], error: [] };
  return {
    logs,
    logger: {
      warn: (...a) => logs.warn.push(a.join(' ')),
      error: (...a) => logs.error.push(a.join(' ')),
      log: () => {},
    },
  };
}

function createMockPgPool() {
  const table = new Map();
  let failNextUpserts = 0;
  let failStartup = false;
  let upsertDelayMs = 0;
  let upsertCount = 0;
  let ended = false;
  let tableCreated = false;
  let indexCreated = false;

  const pool = {
    table,
    setFailNextUpserts(n) { failNextUpserts = n; },
    setFailStartup(v) { failStartup = v; },
    setUpsertDelayMs(ms) { upsertDelayMs = ms; },
    getStats() { return { upsertCount, ended, tableCreated, indexCreated }; },
    on() {},
    async query(sql, params = []) {
      const q = String(sql).trim();
      if (q.startsWith('CREATE TABLE IF NOT EXISTS profiles')) {
        if (failStartup) {
          const e = new Error('Connection refused postgres://user:TOPSECRET_PW@neon.tech/db');
          e.code = 'ECONNREFUSED';
          throw e;
        }
        tableCreated = true;
        return { rows: [] };
      }
      if (q.startsWith('CREATE INDEX IF NOT EXISTS idx_profiles_leaderboard')) {
        indexCreated = true;
        return { rows: [] };
      }
      if (
        q.startsWith('CREATE TABLE IF NOT EXISTS beta_telemetry') ||
        q.startsWith('CREATE TABLE IF NOT EXISTS beta_feedback') ||
        q.startsWith('ALTER TABLE profiles ADD COLUMN IF NOT EXISTS') ||
        q.startsWith('CREATE TABLE IF NOT EXISTS match_history') ||
        q.startsWith('CREATE INDEX IF NOT EXISTS idx_match_history_ended_at')
      ) {
        return { rows: [] };
      }
      if (q.startsWith('SELECT')) {
        return { rows: [...table.values()].map((r) => ({ ...r })) };
      }
      if (q.startsWith('INSERT INTO profiles')) {
        if (upsertDelayMs > 0) {
          await new Promise((r) => setTimeout(r, upsertDelayMs));
        }
        if (failNextUpserts > 0) {
          failNextUpserts--;
          const e = new Error('Neon compute waking up: postgres://secret:pw@host/db');
          e.code = '57P01';
          throw e;
        }
        upsertCount++;
        const [
          callsign, salt, pin_hash, xp, kills, deaths, headshots, wins,
          report_count, weeklyJson, skin_id, camo_id, hudJson, created_at,
        ] = params;
        table.set(callsign, {
          callsign,
          salt,
          pin_hash,
          xp,
          kills,
          deaths,
          headshots,
          wins,
          report_count,
          weekly: JSON.parse(weeklyJson),
          skin_id,
          camo_id,
          hud_layout: hudJson ? JSON.parse(hudJson) : null,
          created_at: String(created_at), // pg returns BIGINT as string
        });
        return { rows: [] };
      }
      throw new Error(`Unexpected SQL in mock pool: ${q.slice(0, 60)}`);
    },
    async end() {
      ended = true;
    },
  };
  return pool;
}

// 1. Startup failure when DB is configured must fail fast (no silent fallback) & redact URL
console.log('=== 1. Startup Failure & Credential Redaction ===');
{
  const pool = createMockPgPool();
  pool.setFailStartup(true);
  const { logger, logs } = makeMemoryLogger();
  const pgStore = new PgStore({ pool, logger, maxRetries: 2, retryBaseMs: 5 });
  const store = new ProfileStore({ pgStore, logger });
  let threw = false;
  try {
    await store.init();
  } catch {
    threw = true;
  }
  assert.equal(threw, true, 'init() must throw when PostgreSQL is unavailable');
  assert.equal(store.startupReadFailed, true);
  assert.equal(store.getStorageHealth().backend, 'postgres');
  assert.ok(!logs.error.join('\n').includes('TOPSECRET_PW'), 'DB credentials must be redacted from logs');
  const sanitized = sanitizePgError(new Error('failed postgresql://admin:mysecret@ep-1.neon.tech/neondb'));
  assert.ok(!sanitized.message.includes('mysecret'));
  assert.ok(sanitized.message.includes('[REDACTED_DB_URL]'));
  console.log('  PASS: Startup fails fast without silent JSON fallback; DB credentials redacted');
}

// 2. Schema init, all 14 fields round-trip, PIN auth, leaderboard & simulated restart
console.log('\n=== 2. 14-Field Round-Trip, Leaderboard & Simulated Restart ===');
{
  const pool = createMockPgPool();
  const { logger, logs } = makeMemoryLogger();
  const pgStore = new PgStore({ pool, logger, retryBaseMs: 5 });
  const store = new ProfileStore({ pgStore, logger, retryBaseMs: 20 });
  await store.init();
  assert.equal(pool.getStats().tableCreated, true);
  assert.equal(pool.getStats().indexCreated, true);

  const created = store.loginOrCreate('ALPHA_PG', '4321');
  assert.equal(created.ok, true);
  assert.equal(created.persisted, false, 'Synchronous return must distinguish in-memory from confirmed DB write');
  assert.equal(created.persistencePending, true);
  const flushedA = await store.flushKey('ALPHA_PG');
  assert.equal(flushedA, true);

  store.recordEvent('ALPHA_PG', { xp: 520, kills: 14, deaths: 3, wins: 1, headshots: 5 });
  store.setCosmetics('ALPHA_PG', { skinId: 'obsidian', camoId: 'arctic_camo' });
  store.saveHudLayout('ALPHA_PG', { 'touch-fire': { x: 80, y: 72, scale: 1.2, opacity: 0.9 } }, '4321');
  store.reportPlayer({ reporter: 'MOD_1', target: 'ALPHA_PG', reason: 'test' });
  store.loginOrCreate('BRAVO_PG', '9999');
  store.recordEvent('BRAVO_PG', { xp: 1200, kills: 30, deaths: 4, wins: 3, headshots: 10 });
  const flushRes = await store.flushAll();
  assert.equal(flushRes.ok, true);
  assert.equal(store.getStorageHealth().dirtyCount, 0);

  // Simulated restart hydrating into a brand-new ProfileStore from the same PostgreSQL table
  const pgStore2 = new PgStore({ pool, logger, retryBaseMs: 5 });
  const restarted = new ProfileStore({ pgStore: pgStore2, logger, retryBaseMs: 20 });
  await restarted.init();
  assert.equal(restarted.loginOrCreate('ALPHA_PG', '0000').ok, false, 'PIN auth must survive Postgres restart');
  const loginOk = restarted.loginOrCreate('ALPHA_PG', '4321');
  assert.equal(loginOk.ok, true);
  const p = loginOk.profile;
  assert.equal(p.xp, 520);
  assert.equal(p.kills, 14);
  assert.equal(p.deaths, 3);
  assert.equal(p.headshots, 5);
  assert.equal(p.wins, 1);
  assert.equal(p.reportCount, 1);
  assert.equal(p.skinId, 'obsidian');
  assert.equal(p.camoId, 'arctic_camo');
  assert.equal(p.hudLayout['touch-fire'].x, 80);
  assert.equal(typeof restarted.profiles.get('ALPHA_PG').createdAt, 'number', 'BIGINT created_at must hydrate as number');
  const lb = restarted.getLeaderboard(10);
  assert.equal(lb[0].callsign, 'BRAVO_PG');
  assert.equal(lb[1].callsign, 'ALPHA_PG');
  assert.equal(logs.error.length, 0);
  console.log('  PASS: All 14 fields, PIN auth, BIGINT timestamp, and leaderboard round-tripped cleanly');
}

// 3. Concurrent updates & latest-state coalescing (stale write cannot overwrite newer state)
console.log('\n=== 3. Concurrent Updates & Stale-Write Protection ===');
{
  const pool = createMockPgPool();
  pool.setUpsertDelayMs(15);
  const { logger } = makeMemoryLogger();
  const pgStore = new PgStore({ pool, logger });
  const store = new ProfileStore({ pgStore, logger, retryBaseMs: 15 });
  await store.init();

  store.loginOrCreate('BURST_1');
  store.loginOrCreate('BURST_2');
  for (let i = 0; i < 15; i++) {
    store.recordEvent('BURST_1', { xp: 10, kills: 1 });
    store.recordEvent('BURST_2', { xp: 20, kills: 2 });
  }
  const res = await store.flushAll();
  assert.equal(res.ok, true);
  assert.equal(pool.table.get('BURST_1').xp, 150);
  assert.equal(pool.table.get('BURST_1').kills, 15);
  // BURST_2 reaches 30 kills -> triggers +350 weekly kills bonus (target 25)
  assert.equal(pool.table.get('BURST_2').kills, 30);
  assert.equal(pool.table.get('BURST_2').xp, 300 + 350);
  assert.ok(pool.getStats().upsertCount < 32, 'Coalescing should avoid redundant writes per burst');
  console.log(`  PASS: Latest state preserved with zero stale overwrites (coalesced to ${pool.getStats().upsertCount} upserts)`);
}

// 4. Temporary outage -> dirty-key retention -> automatic backoff retry & recovery
console.log('\n=== 4. Outage Handling, Exponential Backoff & Recovery ===');
{
  const pool = createMockPgPool();
  const { logger, logs } = makeMemoryLogger();
  const pgStore = new PgStore({ pool, logger });
  const store = new ProfileStore({ pgStore, logger, retryBaseMs: 25, retryMaxMs: 100 });
  await store.init();

  pool.setFailNextUpserts(2);
  store.loginOrCreate('OUTAGE_P1');
  store.recordEvent('OUTAGE_P1', { xp: 250, kills: 5 });
  const firstFlush = await store.flushKey('OUTAGE_P1');
  assert.equal(firstFlush, false, 'Must report unpersisted during outage');
  assert.equal(store.getStorageHealth().lastSaveOk, false);
  assert.equal(store.getStorageHealth().dirtyCount, 1);
  assert.ok(!logs.error.join('\n').includes('postgres://'), 'Outage error logs must redact DB URL');

  // Wait for automatic backoff retry to succeed once outage clears
  await new Promise((r) => setTimeout(r, 140));
  assert.equal(store.getStorageHealth().dirtyCount, 0, 'Backoff retry must flush dirty key after reconnect');
  assert.equal(store.getStorageHealth().lastSaveOk, true);
  assert.equal(pool.table.get('OUTAGE_P1').xp, 250);
  console.log('  PASS: Outage retained dirty key and automatically recovered via backoff without idle polling');
}

// 5. Graceful shutdown blocks new mutations, flushes pending writes, and reports failures honestly
console.log('\n=== 5. Graceful Shutdown Guard & Honest Close Failure ===');
{
  const pool = createMockPgPool();
  const { logger } = makeMemoryLogger();
  const pgStore = new PgStore({ pool, logger });
  const store = new ProfileStore({ pgStore, logger, retryBaseMs: 25 });
  await store.init();

  store.loginOrCreate('SHUTDOWN_OK');
  store.recordEvent('SHUTDOWN_OK', { xp: 100, kills: 1 });
  store.beginShutdown();
  assert.equal(store.recordEvent('SHUTDOWN_OK', { xp: 999, kills: 9 }), null, 'Mutations must be blocked during shutdown');
  assert.equal(store.loginOrCreate('NEW_DURING_SHUTDOWN').ok, false);
  assert.equal(store.saveHudLayout('SHUTDOWN_OK', { 'touch-fire': { x: 50, y: 50, scale: 1, opacity: 1 } }).status, 503);
  const closeOk = await store.close();
  assert.equal(closeOk.ok, true);
  assert.equal(closeOk.failedKeys.length, 0);
  assert.equal(pool.table.get('SHUTDOWN_OK').xp, 100);
  assert.equal(pool.getStats().ended, true);

  // Now verify honest failure reporting when DB is down during close()
  const pool2 = createMockPgPool();
  const pgStore2 = new PgStore({ pool: pool2, logger });
  const store2 = new ProfileStore({ pgStore: pgStore2, logger, retryBaseMs: 5000 });
  await store2.init();
  pool2.setFailNextUpserts(5);
  store2.loginOrCreate('SHUTDOWN_FAIL');
  const closeFail = await store2.close();
  assert.equal(closeFail.ok, false, 'close() must report ok: false when dirty keys cannot flush');
  assert.deepEqual(closeFail.failedKeys, ['SHUTDOWN_FAIL']);
  console.log('  PASS: Shutdown blocks mutations, flushes pending writes, and reports failed flushes honestly');
}

console.log('\nALL POSTGRESQL STORAGE RELIABILITY CHECKS PASSED!');
