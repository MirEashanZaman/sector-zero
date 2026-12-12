import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProfileStore } from '../server/profiles.js';

function makeTempDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sz-storage-${tag}-`));
}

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

const dirsToClean = [];
try {
  // 1. Missing primary & missing backup -> clean empty store, initial creation & schema v1
  console.log('=== 1. Missing Primary/Backup & Initial Profile Creation ===');
  const dir1 = makeTempDir('create');
  dirsToClean.push(dir1);
  const { logger: log1, logs: logs1 } = makeMemoryLogger();
  const store1 = new ProfileStore({ dataDir: dir1, logger: log1 });
  assert.equal(store1.startupReadFailed, false, 'Fresh empty directory must not flag startupReadFailed');
  assert.equal(store1.loadedFromBackup, false);
  const created = store1.loginOrCreate('ALPHA_1', '1234');
  assert.equal(created.ok, true);
  assert.equal(created.persisted, true);
  assert.equal(store1.getStorageHealth().lastSaveOk, true);
  assert.equal(store1.getStorageHealth().primaryKnownValid, true);
  const raw1 = JSON.parse(fs.readFileSync(path.join(dir1, 'profiles.json'), 'utf8'));
  assert.equal(raw1.version, 1, 'Schema version must remain 1');
  assert.ok(raw1.profiles.ALPHA_1, 'ALPHA_1 must exist in profiles.json');
  assert.equal(logs1.error.length, 0);
  console.log('  PASS: Fresh empty dir handled cleanly; initial profile persisted with schema v1');

  // 2. Profile updates, leaderboard & backup creation
  console.log('\n=== 2. Profile Updates, Leaderboard & Backup Creation ===');
  store1.recordEvent('ALPHA_1', { xp: 450, kills: 12, deaths: 3, wins: 1, headshots: 4 });
  store1.setCosmetics('ALPHA_1', { skinId: 'arctic', camoId: 'desert_tan' });
  const hudRes = store1.saveHudLayout('ALPHA_1', { 'touch-fire': { x: 82, y: 74, scale: 1.1, opacity: 0.9 } }, '1234');
  assert.equal(hudRes.ok, true);
  assert.equal(hudRes.persisted, true);
  assert.equal(hudRes.status, 200);
  store1.loginOrCreate('BRAVO_2', '5678');
  store1.recordEvent('BRAVO_2', { xp: 900, kills: 20, deaths: 2, wins: 2, headshots: 7 });
  assert.ok(fs.existsSync(path.join(dir1, 'profiles.json.bak')), 'profiles.json.bak must be created on subsequent saves');
  const lb = store1.getLeaderboard(10);
  assert.equal(lb[0].callsign, 'BRAVO_2');
  assert.equal(lb[1].callsign, 'ALPHA_1');
  console.log('  PASS: Updates, cosmetics, HUD layout, leaderboard, and .bak creation verified');

  // 3. Persistent restart vs. ephemeral restart behavior
  console.log('\n=== 3. Persistent Restart vs. Ephemeral Restart ===');
  const storeRestart = new ProfileStore({ dataDir: dir1, logger: log1 });
  assert.equal(storeRestart.loadedFromBackup, false);
  assert.equal(storeRestart.loginOrCreate('ALPHA_1', '9999').ok, false, 'PIN verification must survive restart');
  const goodPin = storeRestart.loginOrCreate('ALPHA_1', '1234');
  assert.equal(goodPin.ok, true);
  assert.equal(goodPin.profile.xp, 450);
  assert.equal(goodPin.profile.skinId, 'arctic');
  assert.equal(goodPin.profile.hudLayout['touch-fire'].x, 82);

  // Ephemeral restart (new empty directory simulating wiped container filesystem)
  const dirEphemeral = makeTempDir('ephemeral');
  dirsToClean.push(dirEphemeral);
  const storeEphemeral = new ProfileStore({ dataDir: dirEphemeral, logger: log1 });
  assert.equal(storeEphemeral.getPublic('ALPHA_1'), null, 'Ephemeral restart starts without prior profiles');
  assert.equal(storeEphemeral.startupReadFailed, false);
  console.log('  PASS: Persistent restart preserves all fields; ephemeral restart cleanly initializes empty');

  // 4. Backup recovery when primary is missing
  console.log('\n=== 4. Backup Recovery (Missing Primary) ===');
  fs.unlinkSync(path.join(dir1, 'profiles.json'));
  const { logger: log4, logs: logs4 } = makeMemoryLogger();
  const storeMissing = new ProfileStore({ dataDir: dir1, logger: log4 });
  assert.equal(storeMissing.loadedFromBackup, true);
  assert.equal(storeMissing.getStorageHealth().primaryKnownValid, false);
  assert.ok(storeMissing.getPublic('ALPHA_1'), 'ALPHA_1 must recover from .bak');
  assert.ok(logs4.warn.some((m) => m.includes('Recovered')), 'Recovery from backup must be logged');
  console.log('  PASS: Recovered cleanly from profiles.json.bak with warning logged');

  // 5. Corrupt primary + valid backup -> simulated rename failure MUST preserve valid .bak -> then successful save
  console.log('\n=== 5. Corrupt Primary + Rename Failure Preserves Valid Backup ===');
  const validBakBefore = fs.readFileSync(path.join(dir1, 'profiles.json.bak'), 'utf8');
  fs.writeFileSync(path.join(dir1, 'profiles.json'), '{not-valid-json!!!', 'utf8');
  const { logger: log5, logs: logs5 } = makeMemoryLogger();
  const failRenameFs = {
    ...fs,
    renameSync: () => {
      const e = new Error('Simulated rename EIO');
      e.code = 'EIO';
      throw e;
    },
  };
  const storeCorruptFail = new ProfileStore({ dataDir: dir1, logger: log5, fsApi: failRenameFs });
  assert.equal(storeCorruptFail.loadedFromBackup, true);
  assert.equal(storeCorruptFail.getStorageHealth().primaryKnownValid, false);
  assert.ok(storeCorruptFail.getPublic('ALPHA_1'), 'Must recover ALPHA_1 from .bak when primary is corrupt');
  // Attempt a save whose atomic rename fails
  const failedSave = storeCorruptFail.loginOrCreate('CHARLIE_3', 'SECRET_PIN_3');
  assert.equal(failedSave.persisted, false, 'Failed rename must report persisted: false');
  assert.equal(failedSave.storageError, 'EIO');
  // Critical check: valid .bak MUST NOT have been overwritten with the corrupt primary!
  const bakAfterFail = fs.readFileSync(path.join(dir1, 'profiles.json.bak'), 'utf8');
  assert.equal(bakAfterFail, validBakBefore, 'Valid profiles.json.bak must remain untouched after failed rename');
  assert.equal(
    fs.readdirSync(dir1).filter((f) => f.endsWith('.tmp')).length,
    0,
    'Failed rename must clean up stale .tmp file'
  );
  assert.ok(!logs5.error.join('\n').includes('SECRET_PIN_3'), 'Logs must never expose player PINs');

  // Restart again against the same dir -> valid .bak is STILL recoverable, and a subsequent normal save installs valid primary
  const { logger: log5b } = makeMemoryLogger();
  const storeRecoverOk = new ProfileStore({ dataDir: dir1, logger: log5b });
  assert.equal(storeRecoverOk.loadedFromBackup, true);
  assert.ok(storeRecoverOk.getPublic('ALPHA_1'), 'Backup must still be recoverable after prior failed rename');
  const okAfterRecover = storeRecoverOk.loginOrCreate('DELTA_4', '4444');
  assert.equal(okAfterRecover.persisted, true);
  assert.equal(storeRecoverOk.getStorageHealth().primaryKnownValid, true, 'Successful save must mark primary valid');
  const parsedPrimary = JSON.parse(fs.readFileSync(path.join(dir1, 'profiles.json'), 'utf8'));
  assert.ok(parsedPrimary.profiles.ALPHA_1 && parsedPrimary.profiles.DELTA_4, 'New valid primary must contain recovered + new profiles');
  console.log('  PASS: Valid .bak preserved across rename failure and restored cleanly on subsequent save');

  // 6. Transient startup read error must NOT overwrite existing on-disk profiles
  console.log('\n=== 6. Transient Startup Read Error Protection ===');
  const dirTransient = makeTempDir('transient');
  dirsToClean.push(dirTransient);
  const seedStore = new ProfileStore({ dataDir: dirTransient, logger: log1 });
  seedStore.loginOrCreate('EXISTING_VIP', '7777');
  const originalBytes = fs.readFileSync(path.join(dirTransient, 'profiles.json'), 'utf8');

  const { logger: logT, logs: logsT } = makeMemoryLogger();
  const eaccesFs = {
    ...fs,
    readFileSync: (p, enc) => {
      if (String(p).includes('profiles.json')) {
        const e = new Error('Simulated transient EACCES');
        e.code = 'EACCES';
        throw e;
      }
      return fs.readFileSync(p, enc);
    },
  };
  const storeBlocked = new ProfileStore({ dataDir: dirTransient, logger: logT, fsApi: eaccesFs });
  assert.equal(storeBlocked.startupReadFailed, true, 'Unreadable existing file must set startupReadFailed');
  assert.equal(storeBlocked.getStorageHealth().lastSaveOk, false);
  const blockedWrite = storeBlocked.loginOrCreate('NEW_PLAYER', 'PIN_SHOULD_NOT_LOG');
  assert.equal(blockedWrite.persisted, false, 'Writes must be blocked after startup read failure');
  assert.equal(blockedWrite.storageError, 'STARTUP_READ_FAILED');
  assert.equal(
    fs.readFileSync(path.join(dirTransient, 'profiles.json'), 'utf8'),
    originalBytes,
    'Existing on-disk profiles.json must NOT be overwritten after transient startup read failure'
  );
  assert.ok(!logsT.error.join('\n').includes('PIN_SHOULD_NOT_LOG'), 'Logs must not expose PINs');
  console.log('  PASS: Transient startup EACCES blocked destructive writes and preserved existing profiles.json');

  // 7. Unwritable directory / permission failure observability
  console.log('\n=== 7. Unwritable Path / Permission Failure Observability ===');
  const dir6 = makeTempDir('unwritable');
  dirsToClean.push(dir6);
  const blockingFile = path.join(dir6, 'blocked_dir');
  fs.writeFileSync(blockingFile, 'not-a-directory', 'utf8');
  const { logger: log6, logs: logs6 } = makeMemoryLogger();
  const storeFail = new ProfileStore({ dataDir: blockingFile, logger: log6 });
  const failCreate = storeFail.loginOrCreate('SECRET_PILOT', 'TOPSECRET999');
  assert.equal(failCreate.persisted, false, 'Must not report persisted: true when disk write fails');
  assert.ok(failCreate.storageError, 'Must expose storageError code');
  assert.equal(storeFail.getStorageHealth().lastSaveOk, false);
  const failHud = storeFail.saveHudLayout('SECRET_PILOT', { 'touch-fire': { x: 50, y: 50, scale: 1, opacity: 0.8 } }, 'TOPSECRET999');
  assert.equal(failHud.ok, false, 'saveHudLayout must report failure when disk write fails');
  assert.equal(failHud.persisted, false);
  assert.equal(failHud.status, 500);
  assert.ok(logs6.error.length >= 2, 'Disk write failures must be logged');
  assert.ok(!logs6.error.join('\n').includes('TOPSECRET999'), 'Logs must never expose player PINs');
  console.log('  PASS: Write failures observable, logged without PIN leakage, and never reported as persisted');

  // 8. Concurrent & re-entrant save serialization + no stale .tmp files
  console.log('\n=== 8. Concurrent & Re-Entrant Save Serialization ===');
  const dir7 = makeTempDir('concurrent');
  dirsToClean.push(dir7);
  const { logger: log7, logs: logs7 } = makeMemoryLogger();
  const storeConc = new ProfileStore({ dataDir: dir7, logger: log7 });
  storeConc.loginOrCreate('CONC_USER');

  const origWriteOnce = storeConc._writeOnce.bind(storeConc);
  let reentered = false;
  storeConc._writeOnce = function patchedWriteOnce() {
    if (!reentered) {
      reentered = true;
      storeConc.profiles.get('CONC_USER').xp += 50;
      const queuedRes = storeConc._save();
      assert.equal(queuedRes.queued, true, 'Overlapping save must queue instead of colliding');
    }
    return origWriteOnce();
  };
  storeConc.recordEvent('CONC_USER', { xp: 100, kills: 2 });

  await Promise.all(
    Array.from({ length: 25 }, () =>
      Promise.resolve().then(() => storeConc.recordEvent('CONC_USER', { xp: 10, kills: 1 }))
    )
  );
  assert.equal(logs7.error.length, 0);
  assert.equal(fs.readdirSync(dir7).filter((f) => f.endsWith('.tmp')).length, 0, 'No stale .tmp files should remain');
  const reloadedConc = new ProfileStore({ dataDir: dir7, logger: log7 });
  assert.equal(reloadedConc.getPublic('CONC_USER').xp, 100 + 50 + 250 + 350);
  assert.equal(reloadedConc.getPublic('CONC_USER').kills, 27);
  console.log('  PASS: Re-entrant and burst saves serialized cleanly with 0 stale .tmp files and exact final state');

  console.log('\nALL STORAGE RELIABILITY CHECKS PASSED!');
} finally {
  for (const d of dirsToClean) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
