import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { brotliDecompressSync, gzip, gunzip, gunzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';
import { StaticCache } from '../server/static-cache.js';

const gunzipAsync = promisify(gunzip);
const PROJECT_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'sector-zero-static-cache-'));

async function createFile(name, contents) {
  const filePath = path.join(tempRoot, name);
  await writeFile(filePath, contents);
  return filePath;
}

function collectStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

async function findAvailablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve, reject) => {
    probe.close((error) => error ? reject(error) : resolve());
  });
  return port;
}

function request(port, route, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: route,
      method,
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.setTimeout(5000, () => req.destroy(new Error('Static cache HTTP test timed out')));
    req.on('error', reject);
    req.end();
  });
}

async function startServer() {
  const port = await findAvailablePort();
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, DATABASE_URL: '', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Static test server failed to start: ${stderr}`)), 8000);
    child.stdout.on('data', (chunk) => {
      if (chunk.includes('SECTOR ZERO PvP server running')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Static test server exited before readiness (${code}): ${stdout}\n${stderr}`));
    });
  });

  try {
    await ready;
  } catch (error) {
    child.kill();
    throw error;
  }
  return { child, port };
}

console.log('=== Static cache module checks ===');
try {
  const original = Buffer.from('Sector Zero static cache test '.repeat(256));
  const compressedFile = await createFile('compressible.js', original);
  const compressionCache = new StaticCache();
  const compressedEntry = await compressionCache.getFile(compressedFile);
  const brotli = await compressionCache.getCompressed(compressedEntry, 'br');
  const gzipBuffer = await compressionCache.getCompressed(compressedEntry, 'gzip');
  assert.deepEqual(brotliDecompressSync(brotli), original);
  assert.deepEqual(await gunzipAsync(gzipBuffer), original);
  assert.equal(
    compressionCache.getStats().bytes,
    original.length + brotli.length + gzipBuffer.length
  );
  const compressedStat = await stat(compressedFile);
  assert.equal(compressedEntry.etag, `W/"${original.length.toString(16)}-${Math.floor(compressedStat.mtimeMs).toString(16)}"`);
  console.log('  PASS: asynchronous Brotli/Gzip preserve source bytes and ETag generation');

  const concurrentFile = await createFile('concurrent.js', original);
  let compressionCalls = 0;
  const deduplicatingCache = new StaticCache({
    gzipCompressor(input, options, callback) {
      compressionCalls += 1;
      setTimeout(() => gzip(input, options, callback), 20);
    },
  });
  const concurrentEntry = await deduplicatingCache.getFile(concurrentFile);
  const concurrentResults = await Promise.all(
    Array.from({ length: 12 }, () => deduplicatingCache.getCompressed(concurrentEntry, 'gzip'))
  );
  assert.equal(compressionCalls, 1);
  assert.ok(concurrentResults.every((result) => result === concurrentResults[0]));
  assert.deepEqual(await gunzipAsync(concurrentResults[0]), original);
  console.log('  PASS: concurrent requests for one file/encoding share one compression operation');

  let releaseCompression;
  const deferredFileA = await createFile('deferred-a.js', original);
  const deferredFileB = await createFile('deferred-b.js', original);
  const boundedCache = new StaticCache({
    maxPendingCompressions: 1,
    gzipCompressor(input, options, callback) {
      releaseCompression = () => gzip(input, options, callback);
    },
  });
  const deferredEntryA = await boundedCache.getFile(deferredFileA);
  const deferredEntryB = await boundedCache.getFile(deferredFileB);
  const pendingCompression = boundedCache.getCompressed(deferredEntryA, 'gzip');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(boundedCache.getStats().pendingCompressions, 1);
  assert.equal(await boundedCache.getCompressed(deferredEntryB, 'gzip'), null);
  releaseCompression();
  await pendingCompression;
  assert.equal(boundedCache.getStats().pendingCompressions, 0);
  console.log('  PASS: distinct cold compressions stay within the configured in-flight limit');

  const lruReads = new Map();
  const lruCache = new StaticCache({
    maxBytes: 12,
    maxFileBytes: 12,
    readFileContents(filePath) {
      lruReads.set(filePath, (lruReads.get(filePath) || 0) + 1);
      return readFile(filePath);
    },
  });
  const fileA = await createFile('a.bin', Buffer.from('aaaaaa'));
  const fileB = await createFile('b.bin', Buffer.from('bbbbbb'));
  const fileC = await createFile('c.bin', Buffer.from('cccccc'));
  await lruCache.getFile(fileA);
  await lruCache.getFile(fileB);
  await lruCache.getFile(fileA);
  await lruCache.getFile(fileC);
  assert.deepEqual(lruCache.getStats(), {
    entries: 2,
    bytes: 12,
    maxBytes: 12,
    maxFileBytes: 12,
    maxPendingCompressions: 2,
    maxPendingLoads: 4,
    pendingCompressions: 0,
    pendingLoads: 0,
  });
  await lruCache.getFile(fileA);
  assert.equal(lruReads.get(fileA), 1, 'Recently used file A should remain cached');
  await lruCache.getFile(fileB);
  assert.equal(lruReads.get(fileB), 2, 'Least-recently-used file B should have been evicted');
  assert.equal(lruCache.getStats().entries, 2);
  assert.equal(lruCache.getStats().bytes, 12);
  console.log('  PASS: least-recently-used entries are evicted and byte budget is maintained');

  const pathStateCache = new StaticCache({ maxBytes: 1, maxFileBytes: 1 });
  let latestPathStateFile;
  for (let index = 0; index < 24; index += 1) {
    latestPathStateFile = await createFile(`path-state-${index}.bin`, Buffer.from('x'));
    await pathStateCache.getFile(latestPathStateFile);
  }
  assert.equal(pathStateCache.getStats().entries, 1);
  assert.equal(pathStateCache._pathStates.size, 1);
  pathStateCache.invalidate(latestPathStateFile);
  assert.equal(pathStateCache._pathStates.size, 0);
  console.log('  PASS: evicted and invalidated paths do not retain version metadata');

  let finishRead;
  const loadFileA = await createFile('load-a.js', original);
  const loadFileB = await createFile('load-b.js', original);
  const loadLimitedCache = new StaticCache({
    maxPendingLoads: 1,
    readFileContents(filePath) {
      return new Promise((resolve, reject) => {
        finishRead = () => readFile(filePath).then(resolve, reject);
      });
    },
  });
  const loadA = loadLimitedCache.getFile(loadFileA);
  await new Promise((resolve) => setImmediate(resolve));
  const loadBEntry = await loadLimitedCache.getFile(loadFileB);
  assert.equal(loadBEntry.streamOnly, true);
  assert.equal(loadLimitedCache.getStats().pendingLoads, 1);
  finishRead();
  await loadA;
  assert.equal(loadLimitedCache.getStats().pendingLoads, 0);
  console.log('  PASS: concurrent file loads are bounded and overflow uses the streaming fallback');

  const budgetFile = await createFile('budget.js', Buffer.alloc(1024, 7));
  const exactBudgetCache = new StaticCache({ maxBytes: 1024, maxFileBytes: 2048 });
  const budgetEntry = await exactBudgetCache.getFile(budgetFile);
  const budgetGzip = await exactBudgetCache.getCompressed(budgetEntry, 'gzip');
  assert.ok(budgetGzip.length > 0);
  assert.equal(exactBudgetCache.getStats().bytes, 1024);
  assert.ok(exactBudgetCache.getStats().bytes <= exactBudgetCache.getStats().maxBytes);
  exactBudgetCache.invalidate(budgetFile);
  assert.equal(exactBudgetCache.getStats().bytes, 0);
  assert.equal(exactBudgetCache.getStats().entries, 0);
  compressionCache.invalidate(compressedFile);
  assert.equal(compressionCache.getStats().bytes, 0);
  console.log('  PASS: raw/compressed byte accounting stays within budget; invalidation subtracts all bytes');

  const oversizedBytes = Buffer.from('oversized-file-stream-content');
  const oversizedFile = await createFile('oversized.js', oversizedBytes);
  const oversizedCache = new StaticCache({ maxBytes: 64, maxFileBytes: 8 });
  const oversizedEntry = await oversizedCache.getFile(oversizedFile);
  assert.equal(oversizedEntry.streamOnly, true);
  assert.equal(oversizedEntry.raw, null);
  assert.equal(oversizedCache.getStats().bytes, 0);
  const streamedBytes = await collectStream(await oversizedCache.openReadStream(oversizedEntry));
  assert.deepEqual(streamedBytes, oversizedBytes);
  assert.equal(oversizedCache.getStats().bytes, 0);
  console.log('  PASS: oversized files stream without entering or exceeding the in-memory cache');

  const changingStreamBytes = Buffer.from('stream-version-check-content');
  const changingStreamFile = await createFile('changing-stream.js', changingStreamBytes);
  const originalStreamStat = await stat(changingStreamFile);
  let streamStatCalls = 0;
  let streamOptions;
  const changingStreamCache = new StaticCache({
    maxBytes: 64,
    maxFileBytes: 4,
    openFile: async () => ({
      async stat() {
        streamStatCalls += 1;
        if (streamStatCalls === 1) return originalStreamStat;
        return {
          ...originalStreamStat,
          size: originalStreamStat.size + 1,
          mtimeMs: originalStreamStat.mtimeMs + 1,
          ctimeMs: originalStreamStat.ctimeMs + 1,
          isFile: () => true,
        };
      },
      createReadStream(options) {
        streamOptions = options;
        return Readable.from([
          changingStreamBytes.subarray(0, 8),
          changingStreamBytes.subarray(8),
        ]);
      },
      async close() {},
    }),
  });
  const changingStreamEntry = await changingStreamCache.getFile(changingStreamFile);
  const partialStreamChunks = [];
  const changingStream = await changingStreamCache.openReadStream(changingStreamEntry);
  await assert.rejects(async () => {
    for await (const chunk of changingStream) partialStreamChunks.push(chunk);
  }, (error) => error.code === 'ERR_STATIC_FILE_CHANGED');
  assert.equal(changingStreamEntry.size, changingStreamBytes.length);
  assert.equal(
    changingStreamEntry.etag,
    `W/"${originalStreamStat.size.toString(16)}-${Math.floor(originalStreamStat.mtimeMs).toString(16)}"`
  );
  assert.equal(streamOptions.end, changingStreamEntry.size - 1);
  assert.equal(Buffer.concat(partialStreamChunks).length < changingStreamEntry.size, true);
  console.log('  PASS: changed streaming files abort before sending the advertised body length');

  let failCompression = true;
  const failureCache = new StaticCache({
    gzipCompressor(input, options, callback) {
      if (failCompression) {
        failCompression = false;
        setImmediate(() => callback(new Error('synthetic compression failure')));
      } else {
        gzip(input, options, callback);
      }
    },
  });
  const failureEntry = await failureCache.getFile(compressedFile);
  await assert.rejects(failureCache.getCompressed(failureEntry, 'gzip'), /synthetic compression failure/);
  assert.equal(failureCache.getStats().pendingCompressions, 0);
  assert.deepEqual(failureEntry.raw, original);
  assert.deepEqual(
    await gunzipAsync(await failureCache.getCompressed(failureEntry, 'gzip')),
    original
  );
  console.log('  PASS: compression errors reject safely, clear pending state, and leave identity data usable');

  let finishOldCompression;
  const changingFile = await createFile('changing.js', original);
  const changingCache = new StaticCache({
    gzipCompressor(input, options, callback) {
      finishOldCompression = () => gzip(input, options, callback);
    },
  });
  const oldEntry = await changingCache.getFile(changingFile);
  const oldCompression = changingCache.getCompressed(oldEntry, 'gzip');
  await new Promise((resolve) => setImmediate(resolve));
  const updatedContents = Buffer.concat([original, Buffer.from('new and longer file contents')]);
  await writeFile(changingFile, updatedContents);
  const newEntry = await changingCache.getFile(changingFile);
  finishOldCompression();
  const oldCompressed = await oldCompression;
  assert.deepEqual(await gunzipAsync(oldCompressed), original);
  assert.notEqual(newEntry.etag, oldEntry.etag);
  assert.deepEqual(newEntry.raw, updatedContents);
  assert.equal(changingCache.getStats().bytes, updatedContents.length);
  console.log('  PASS: an old in-flight compression cannot replace or inflate a newer file entry');

  let finishInvalidatedCompression;
  const invalidatedFile = await createFile('invalidated-compression.js', original);
  const invalidatedCache = new StaticCache({
    gzipCompressor(input, options, callback) {
      finishInvalidatedCompression = () => gzip(input, options, callback);
    },
  });
  const invalidatedEntry = await invalidatedCache.getFile(invalidatedFile);
  const invalidatedCompression = invalidatedCache.getCompressed(invalidatedEntry, 'gzip');
  await new Promise((resolve) => setImmediate(resolve));
  invalidatedCache.invalidate(invalidatedFile);
  assert.equal(invalidatedCache._pathStates.size, 1);
  finishInvalidatedCompression();
  await invalidatedCompression;
  assert.equal(invalidatedCache.getStats().bytes, 0);
  assert.equal(invalidatedCache._pathStates.size, 0);
  console.log('  PASS: invalidation metadata stays alive for active compression, then is reclaimed safely');

  const responsiveBytes = randomBytes(4 * 1024 * 1024);
  const responsiveFile = await createFile('responsive.js', responsiveBytes);
  const responsiveCache = new StaticCache();
  const responsiveEntry = await responsiveCache.getFile(responsiveFile);
  const eventLoopDelay = monitorEventLoopDelay({ resolution: 1 });
  eventLoopDelay.enable();
  let compressionSettled = false;
  const eventLoopStart = performance.now();
  const coldCompression = responsiveCache.getCompressed(responsiveEntry, 'br')
    .then((output) => {
      compressionSettled = true;
      return output;
    });
  const eventLoopTurnBeforeCompression = await new Promise((resolve) => {
    setTimeout(() => resolve(!compressionSettled), 1);
  });
  const responsiveOutput = await coldCompression;
  await new Promise((resolve) => setTimeout(resolve, 10));
  eventLoopDelay.disable();
  assert.equal(eventLoopTurnBeforeCompression, true);
  assert.ok(responsiveOutput.length > 0);
  console.log(`  PASS: event loop timer ran before cold async compression completed (elapsed=${(performance.now() - eventLoopStart).toFixed(2)}ms, sampled max lag=${(eventLoopDelay.max / 1e6).toFixed(2)}ms)`);

  console.log('=== Static HTTP compatibility checks ===');
  const { child, port } = await startServer();
  try {
    const expectedHtml = await readFile(path.join(PROJECT_ROOT, 'public', 'index.html'));
    const identity = await request(port, '/index.html');
    assert.equal(identity.status, 200);
    assert.equal(identity.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(identity.headers['cache-control'], 'no-cache');
    assert.equal(identity.headers.vary, 'Accept-Encoding');
    assert.equal(Number(identity.headers['content-length']), expectedHtml.length);
    assert.deepEqual(identity.body, expectedHtml);

    const brotliResponse = await request(port, '/index.html', 'GET', { 'accept-encoding': 'br' });
    assert.equal(brotliResponse.status, 200);
    assert.equal(brotliResponse.headers['content-encoding'], 'br');
    assert.deepEqual(brotliDecompressSync(brotliResponse.body), expectedHtml);

    const gzipResponse = await request(port, '/index.html', 'GET', { 'accept-encoding': 'gzip' });
    assert.equal(gzipResponse.status, 200);
    assert.equal(gzipResponse.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(gzipResponse.body), expectedHtml);

    const headResponse = await request(port, '/index.html', 'HEAD', { 'accept-encoding': 'gzip' });
    assert.equal(headResponse.status, 200);
    assert.equal(headResponse.headers.etag, gzipResponse.headers.etag);
    assert.equal(headResponse.headers['content-encoding'], 'gzip');
    assert.equal(headResponse.headers['content-length'], gzipResponse.headers['content-length']);
    assert.equal(headResponse.body.length, 0);

    const notModified = await request(port, '/index.html', 'GET', {
      'if-none-match': identity.headers.etag,
      'accept-encoding': 'br',
    });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.headers.etag, identity.headers.etag);
    assert.equal(notModified.headers.vary, 'Accept-Encoding');
    assert.equal(notModified.body.length, 0);
    console.log('  PASS: identity, Brotli, Gzip, ETag/304, HEAD, MIME, length, and cache headers remain compatible');
  } finally {
    const exited = child.exitCode === null ? once(child, 'exit') : Promise.resolve();
    if (child.exitCode === null) child.kill('SIGTERM');
    await Promise.race([
      exited,
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 4000);
        timer.unref();
      }),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}

console.log('\nALL STATIC CACHE CHECKS PASSED!');
