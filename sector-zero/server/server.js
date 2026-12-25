import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  WEAPONS,
  WEAPON_ORDER,
  MATERIAL_PENETRATION,
  EQUIPMENT,
  applyAttachments,
  computeDamageWithFalloff,
  sampleDiscSpread,
} from '../shared/weapons.js';
import {
  AMMO_PICKUP_INTERACT_RADIUS,
  getArenaHalf,
  getMapData,
  normalizeMapId,
  PLAYER_EYE_HEIGHT,
  PLAYER_RADIUS,
  raycastDestructible,
  raycastArena,
  raycastPlayerHitbox,
  resolvePlayerCollisions,
  getFloorHeightAt,
} from '../shared/arena.js';
import { CHARACTER_ORDER, getCharacter } from '../shared/characters.js';
import { MAPS, MAP_ORDER } from '../shared/maps.js';
import { OPERATOR_SKINS, WEAPON_CAMOS, resolveCosmetic } from '../shared/cosmetics.js';
import { getBotDifficulty, normalizeBotDifficulty } from '../shared/bot-difficulty.js';
import { decodeMovePacket, encodeReconcilePacket } from '../shared/net-protocol.js';
import { ProfileStore } from './profiles.js';
import { createMatchmaker } from './matchmaking.js';
import { PlayerHistoryBuffer, getRewoundPosition } from './player-history.js';
import { StaticCache } from './static-cache.js';

const profileStore = new ProfileStore({
  databaseUrl: process.env.DATABASE_URL || '',
  ...(process.env.DATA_DIR ? { dataDir: process.env.DATA_DIR } : {}),
});
let shuttingDown = false;

const betaTelemetryRing = [];
const wsAuthTokens = new Map();
const WS_AUTH_TOKEN_TTL_MS = Math.max(50, Number(process.env.WS_AUTH_TOKEN_TTL_MS) || 24 * 60 * 60 * 1000);
const WS_AUTH_TOKEN_MAX = 4096;
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true' || Boolean(process.env.RENDER);
const TRUST_PROXY_HOPS = Math.max(1, Number(process.env.TRUST_PROXY_HOPS) || 1);
const AUTH_RATE_WINDOW_MS = Math.max(100, Number(process.env.AUTH_RATE_WINDOW_MS) || 60_000);
const AUTH_IP_CALLSIGN_MAX = Math.max(1, Number(process.env.AUTH_IP_CALLSIGN_MAX) || 10);
const AUTH_IP_MAX = Math.max(1, Number(process.env.AUTH_IP_MAX) || 30);
const REPORT_RATE_WINDOW_MS = Math.max(100, Number(process.env.REPORT_RATE_WINDOW_MS) || 300_000);
const REPORT_IP_MAX = Math.max(1, Number(process.env.REPORT_IP_MAX) || 5);
const RATE_LIMIT_MAX_ENTRIES = Math.max(8, Number(process.env.RATE_LIMIT_MAX_ENTRIES) || 8192);

function expandIpv6(addr) {
  const lower = addr.toLowerCase();
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const full = [...left, ...Array(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  return full.map((g) => g.padStart(4, '0'));
}

function normalizeIp(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zoneIdx = s.indexOf('%');
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);
  if (s.startsWith('::ffff:')) {
    const mapped = s.slice(7);
    if (net.isIP(mapped) === 4) return mapped;
  }
  const v = net.isIP(s);
  if (v === 4) return s;
  if (v === 6) {
    const groups = expandIpv6(s);
    if (!groups) return s;
    const canonical = groups.join(':');
    if (canonical === '0000:0000:0000:0000:0000:0000:0000:0001') return '::1';
    return `${groups.slice(0, 4).join(':')}::/64`;
  }
  return 'unknown';
}

function isValidIpCandidate(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return false;
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.startsWith('::ffff:')) return net.isIP(s.slice(7)) === 4;
  return net.isIP(s) !== 0;
}

function getClientIp(req) {
  if (TRUST_PROXY) {
    const edgeHeader = req?.headers?.['true-client-ip'] || req?.headers?.['cf-connecting-ip'];
    if (edgeHeader && isValidIpCandidate(edgeHeader)) {
      return normalizeIp(edgeHeader);
    }
    if (req?.headers?.['x-forwarded-for']) {
      const parts = String(req.headers['x-forwarded-for'])
        .split(',')
        .map((p) => p.trim())
        .filter((p) => isValidIpCandidate(p));
      if (parts.length > 0) {
        const idx = Math.max(0, parts.length - TRUST_PROXY_HOPS);
        return normalizeIp(parts[idx]);
      }
    }
  }
  return normalizeIp(req?.socket?.remoteAddress || '');
}

function issueWsAuthToken(callsign) {
  const key = profileStore.normalizeCallsign(callsign);
  const now = Date.now();
  if (wsAuthTokens.size >= WS_AUTH_TOKEN_MAX) {
    for (const [tok, entry] of wsAuthTokens.entries()) {
      if (entry.expiresAt <= now) wsAuthTokens.delete(tok);
    }
    if (wsAuthTokens.size >= WS_AUTH_TOKEN_MAX) {
      const oldest = wsAuthTokens.keys().next().value;
      if (oldest) wsAuthTokens.delete(oldest);
    }
  }
  const token = crypto.randomBytes(24).toString('hex');
  wsAuthTokens.set(token, { callsign: key, expiresAt: now + WS_AUTH_TOKEN_TTL_MS });
  return token;
}

function verifyWsAuthToken(token, callsign) {
  if (typeof token !== 'string' || token.length !== 48) return false;
  const entry = wsAuthTokens.get(token);
  if (!entry) return false;
  if (entry.expiresAt <= Date.now()) {
    wsAuthTokens.delete(token);
    return false;
  }
  const key = profileStore.normalizeCallsign(callsign);
  if (entry.callsign.length !== key.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(entry.callsign, 'utf8'), Buffer.from(key, 'utf8'));
  } catch {
    return false;
  }
}
const betaFeedbackRing = [];
const betaRateLimits = new Map();
function pruneExpiredRateLimits(now) {
  for (const [k, entry] of betaRateLimits.entries()) {
    if (now - entry.start >= entry.windowMs) {
      betaRateLimits.delete(k);
    }
  }
}

function checkBetaRateLimit(key, maxHits, windowMs) {
  const now = Date.now();
  const prev = betaRateLimits.get(key);
  if (prev) {
    if (now - prev.start >= prev.windowMs) {
      betaRateLimits.set(key, { start: now, count: 1, windowMs });
      return true;
    }
    if (prev.count >= maxHits) return false;
    prev.count += 1;
    return true;
  }
  if (betaRateLimits.size >= RATE_LIMIT_MAX_ENTRIES) {
    pruneExpiredRateLimits(now);
    if (betaRateLimits.size >= RATE_LIMIT_MAX_ENTRIES) {
      return false;
    }
  }
  betaRateLimits.set(key, { start: now, count: 1, windowMs });
  return true;
}

function isRateLimited(key, maxHits, windowMs) {
  const now = Date.now();
  const prev = betaRateLimits.get(key);
  if (!prev) return false;
  if (now - prev.start >= (prev.windowMs || windowMs)) {
    betaRateLimits.delete(key);
    return false;
  }
  return prev.count >= maxHits;
}

function isAuthRateLimited(ip, normalizedCallsign) {
  const now = Date.now();
  if (isRateLimited('auth:ip:' + ip, AUTH_IP_MAX, AUTH_RATE_WINDOW_MS)) return true;
  if (normalizedCallsign && isRateLimited('auth:ic:' + ip + ':' + normalizedCallsign, AUTH_IP_CALLSIGN_MAX, AUTH_RATE_WINDOW_MS)) {
    return true;
  }
  if (betaRateLimits.size >= RATE_LIMIT_MAX_ENTRIES) {
    pruneExpiredRateLimits(now);
    if (betaRateLimits.size >= RATE_LIMIT_MAX_ENTRIES) {
      return true;
    }
  }
  return false;
}

function recordAuthFailure(ip, normalizedCallsign) {
  checkBetaRateLimit('auth:ip:' + ip, AUTH_IP_MAX, AUTH_RATE_WINDOW_MS);
  if (normalizedCallsign) {
    checkBetaRateLimit('auth:ic:' + ip + ':' + normalizedCallsign, AUTH_IP_CALLSIGN_MAX, AUTH_RATE_WINDOW_MS);
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) raw = raw.slice(0, 65536);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

const IS_PROD_HTTPS = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  ...(IS_PROD_HTTPS ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};

function sendJson(res, status, obj) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function sanitizeRoomCode(code) {
  const clean = String(code || 'PUBLIC')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);
  return clean || 'PUBLIC';
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const THREE_ROOT = fs.existsSync(path.join(ROOT, 'node_modules', 'three'))
  ? path.join(ROOT, 'node_modules', 'three')
  : path.resolve(ROOT, '..', 'node_modules', 'three');
const PORT = Number(process.env.PORT || 3000);

const staticCache = new StaticCache();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.hdr': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
};

const SCANNER_PATH_RE = /(\/\.|wp-|\.(php|sql|bak|zip|tar|gz|rar|7z|env|yml|yaml|ini|key|pem|log|db|sqlite|tfvars|xml|conf)$)/i;

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/favicon.ico') {
    res.writeHead(204, { ...SECURITY_HEADERS, 'Cache-Control': 'public, max-age=604800' });
    res.end();
    return;
  }

  if (SCANNER_PATH_RE.test(urlPath) && !urlPath.startsWith('/.well-known/')) {
    res.writeHead(404, SECURITY_HEADERS);
    res.end();
    return;
  }

  if (urlPath === '/api/profile/login' && req.method === 'POST') {
    if (shuttingDown) {
      sendJson(res, 503, { ok: false, persisted: false, error: 'Server shutting down' });
      return;
    }
    const clientIp = getClientIp(req);
    const body = await readJsonBody(req);
    const reqKey = profileStore.normalizeCallsign(body.callsign);
    if (isAuthRateLimited(clientIp, reqKey)) {
      sendJson(res, 429, { ok: false, error: 'Too many authentication attempts' });
      return;
    }
    const result = profileStore.loginOrCreate(body.callsign, body.pin || '');
    if (!result.ok) {
      recordAuthFailure(clientIp, reqKey);
    }
    if (result.ok && profileStore.isPgEnabled && result.profile) {
      result.persisted = await profileStore.flushKey(result.profile.callsign);
      delete result.persistencePending;
      if (!result.persisted) result.storageError = profileStore.lastSaveError?.code || 'DB_WRITE_FAILED';
    }
    if (result.ok && result.profile) {
      result.authToken = issueWsAuthToken(result.profile.callsign);
    }
    sendJson(res, result.ok ? 200 : 401, result);
    return;
  }
  if (urlPath === '/api/profile/hud' && req.method === 'POST') {
    if (shuttingDown) {
      sendJson(res, 503, { ok: false, persisted: false, profile: null, error: 'Server shutting down' });
      return;
    }
    const clientIp = getClientIp(req);
    const body = await readJsonBody(req);
    const reqKey = profileStore.normalizeCallsign(body.callsign);
    if (isAuthRateLimited(clientIp, reqKey)) {
      sendJson(res, 429, { ok: false, persisted: false, profile: null, error: 'Too many authentication attempts' });
      return;
    }
    const tokenVerified = verifyWsAuthToken(body.authToken, reqKey);
    const result = profileStore.saveHudLayout(body.callsign, body.hudLayout, body.pin || '', { verified: tokenVerified });
    if (result.status === 401) {
      recordAuthFailure(clientIp, reqKey);
    }
    if (result.ok && profileStore.isPgEnabled && result.profile) {
      const saved = await profileStore.flushKey(result.profile.callsign);
      result.persisted = saved;
      if (!saved) {
        result.ok = false;
        result.status = 503;
        result.error = 'Database persistence unavailable';
      }
    }
    sendJson(res, result.status, {
      ok: result.ok,
      persisted: result.persisted,
      profile: result.profile,
      error: result.error,
    });
    return;
  }
  if (urlPath === '/api/leaderboard' && req.method === 'GET') {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const limit = Number(reqUrl.searchParams.get('limit')) || 15;
    const offset = Number(reqUrl.searchParams.get('offset')) || 0;
    sendJson(res, 200, {
      ok: true,
      leaderboard: profileStore.getLeaderboard(limit, offset),
      total: profileStore.profiles.size,
      limit: Math.max(1, Math.min(50, limit)),
      offset: Math.max(0, Math.floor(offset)),
    });
    return;
  }
  if (urlPath === '/api/telemetry' && req.method === 'POST') {
    const ip = getClientIp(req);
    if (!checkBetaRateLimit('tel:' + ip, 30, 60_000)) {
      sendJson(res, 429, { ok: false, error: 'Telemetry rate limit exceeded' });
      return;
    }
    const body = await readJsonBody(req);
    const ALLOWED_EVENTS = new Set(['match_start', 'match_complete', 'match_abandon', 'disconnect', 'reconnect_ok', 'reconnect_fail']);
    if (!body || !ALLOWED_EVENTS.has(body.eventType)) {
      sendJson(res, 400, { ok: false, error: 'Invalid telemetry eventType' });
      return;
    }
    const ev = {
      eventType: body.eventType,
      mapId: MAP_ORDER.includes(body.mapId) ? body.mapId : 'compound',
      weaponId: WEAPONS[body.weaponId] ? body.weaponId : 'pulse',
      durationSec: Math.max(0, Math.min(7200, Math.floor(Number(body.durationSec) || 0))),
      avgFps: Number.isFinite(Number(body.avgFps)) ? Math.max(0, Math.min(360, Number(body.avgFps))) : null,
      latencyMs: Number.isFinite(Number(body.latencyMs)) ? Math.max(0, Math.min(10000, Math.round(Number(body.latencyMs)))) : null,
      respawns: Math.max(0, Math.min(500, Math.floor(Number(body.respawns) || 0))),
      qualityTier: ['auto', 'ultra_low', 'low', 'medium', 'high', 'ultra', 'cinematic'].includes(body.qualityTier) ? body.qualityTier : 'auto',
    };
    betaTelemetryRing.push(ev);
    if (betaTelemetryRing.length > 200) betaTelemetryRing.shift();
    if (profileStore.pgStore) {
      profileStore.pgStore.insertTelemetry(ev).catch(() => {});
    }
    sendJson(res, 202, { ok: true, accepted: true });
    return;
  }
  if (urlPath === '/api/feedback' && req.method === 'POST') {
    const ip = getClientIp(req);
    if (!checkBetaRateLimit('fb:' + ip, 5, 300_000)) {
      sendJson(res, 429, { ok: false, error: 'Feedback rate limit exceeded' });
      return;
    }
    const body = await readJsonBody(req);
    const overall = Number(body?.overallRating);
    if (!Number.isInteger(overall) || overall < 1 || overall > 5) {
      sendJson(res, 400, { ok: false, error: 'overallRating must be integer 1..5' });
      return;
    }
    const optRating = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
    };
    const fb = {
      overallRating: overall,
      weaponRating: optRating(body?.weaponRating),
      mapRating: optRating(body?.mapRating),
      perfRating: optRating(body?.perfRating),
      netRating: optRating(body?.netRating),
      mapId: MAP_ORDER.includes(body?.mapId) ? body.mapId : 'compound',
      comment: String(body?.comment || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500),
    };
    betaFeedbackRing.push(fb);
    if (betaFeedbackRing.length > 100) betaFeedbackRing.shift();
    if (profileStore.pgStore) {
      profileStore.pgStore.insertFeedback(fb).catch(() => {});
    }
    sendJson(res, 200, { ok: true, saved: true });
    return;
  }
  if (urlPath === '/api/report' && req.method === 'POST') {
    if (shuttingDown) {
      sendJson(res, 503, { ok: false, error: 'Server shutting down' });
      return;
    }
    const clientIp = getClientIp(req);
    if (!checkBetaRateLimit('rep:' + clientIp, REPORT_IP_MAX, REPORT_RATE_WINDOW_MS)) {
      sendJson(res, 429, { ok: false, error: 'Report rate limit exceeded' });
      return;
    }
    const body = await readJsonBody(req);
    const rawTarget = typeof body.target === 'string' ? body.target.trim() : '';
    const strippedTarget = rawTarget.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (strippedTarget.length < 2) {
      sendJson(res, 400, { ok: false, error: 'Invalid report target' });
      return;
    }
    if (body.reporter !== undefined && typeof body.reporter !== 'string') {
      sendJson(res, 400, { ok: false, error: 'Invalid reporter field' });
      return;
    }
    if (body.reason !== undefined && typeof body.reason !== 'string') {
      sendJson(res, 400, { ok: false, error: 'Invalid report reason' });
      return;
    }
    const cleanTarget = profileStore.normalizeCallsign(rawTarget);
    const cleanReporter = body.reporter && body.reporter.trim() ? profileStore.normalizeCallsign(body.reporter) : 'ANON';
    const cleanReason = String(body.reason || 'unsporting').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 64) || 'unsporting';
    const result = profileStore.reportPlayer({
      reporter: cleanReporter,
      target: cleanTarget,
      reason: cleanReason,
    });
    if (result.ok && profileStore.isPgEnabled && result.target) {
      result.persisted = await profileStore.flushKey(result.target);
    }
    sendJson(res, result.ok ? 200 : 400, result);
    return;
  }
  if (urlPath.startsWith('/api/profile/') && urlPath.endsWith('/matches') && req.method === 'GET') {
    const rawSegment = urlPath.slice('/api/profile/'.length, -'/matches'.length);
    const callsign = decodeURIComponent(rawSegment || '');
    if (!callsign || callsign.length > 24) {
      sendJson(res, 400, { ok: false, error: 'Invalid callsign' });
      return;
    }
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const limit = Number(reqUrl.searchParams.get('limit')) || 10;
    const offset = Number(reqUrl.searchParams.get('offset')) || 0;
    try {
      const history = await profileStore.getMatchHistory(callsign, { limit, offset });
      sendJson(res, 200, history);
    } catch {
      sendJson(res, 503, { ok: false, error: 'Match history unavailable', matches: [] });
    }
    return;
  }
  if (urlPath.startsWith('/api/profile/') && req.method === 'GET') {
    const callsign = decodeURIComponent(urlPath.slice('/api/profile/'.length));
    const profile = profileStore.getPublic(callsign);
    sendJson(res, profile ? 200 : 404, { ok: !!profile, profile });
    return;
  }

  let filePath;

  if (urlPath === '/' || urlPath === '/index.html') {
    filePath = path.join(ROOT, 'public', 'index.html');
  } else if (urlPath.startsWith('/shared/')) {
    filePath = path.join(ROOT, urlPath.slice(1));
  } else if (urlPath.startsWith('/vendor/three/')) {
    filePath = path.join(THREE_ROOT, urlPath.slice('/vendor/three/'.length));
  } else {
    filePath = path.join(ROOT, 'public', urlPath.slice(1));
  }

  const resolved = path.resolve(filePath);
  const allowedRoots = [
    path.join(ROOT, 'public') + path.sep,
    path.join(ROOT, 'shared') + path.sep,
    THREE_ROOT + path.sep,
  ];
  if (!allowedRoots.some((prefix) => resolved.startsWith(prefix))) {
    res.writeHead(403, SECURITY_HEADERS);
    res.end('Forbidden');
    return;
  }

  const ext = path.extname(resolved);
  const isStaticAsset = urlPath.startsWith('/assets/') || urlPath.startsWith('/vendor/');
  const cacheControl = isStaticAsset
    ? 'public, max-age=604800, immutable'
    : ext === '.html'
      ? 'no-cache'
      : 'public, max-age=3600';
  let entry;
  let encoding = null;
  let payload = null;
  let source = null;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      entry = await staticCache.getFile(resolved, ext);
      if (req.headers['if-none-match'] === entry.etag) {
        res.writeHead(304, {
          ...SECURITY_HEADERS,
          ETag: entry.etag,
          'Cache-Control': cacheControl,
          Vary: 'Accept-Encoding',
        });
        res.end();
        return;
      }

      const ae = String(req.headers['accept-encoding'] || '');
      encoding = entry.compressible
        ? ae.includes('br')
          ? 'br'
          : ae.includes('gzip')
            ? 'gzip'
            : null
        : null;

      if (entry.streamOnly) {
        if (req.method !== 'HEAD') {
          try {
            source = await staticCache.openReadStream(entry);
          } catch (error) {
            if (error.code === 'ERR_STATIC_FILE_CHANGED') continue;
            throw error;
          }
        }
        payload = null;
        break;
      }

      payload = entry.raw;
      if (encoding) {
        try {
          const compressed = await staticCache.getCompressed(entry, encoding);
          if (compressed) payload = compressed;
          else encoding = null;
        } catch (error) {
          console.error(`[static-cache] ${encoding} compression failed for ${resolved}; serving identity`, error);
          encoding = null;
        }
      }
      break;
    }

    if (!entry || (entry.streamOnly && req.method !== 'HEAD' && !source)) {
      throw Object.assign(new Error('Static file changed repeatedly while opening'), {
        code: 'ERR_STATIC_FILE_CHANGED',
      });
    }

    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      ETag: entry.etag,
      Vary: 'Accept-Encoding',
      'Content-Length': entry.streamOnly ? entry.size : payload.length,
    };
    if (encoding) headers['Content-Encoding'] = encoding;

    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    if (entry.streamOnly) {
      pipeline(source, res, (error) => {
        if (error) {
          console.error(`[static-cache] streaming failed for ${resolved}`, error);
          if (!res.destroyed) res.destroy(error);
        }
      });
      return;
    }
    res.end(payload);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ERR_STATIC_FILE_CHANGED') {
      console.error(`[static-cache] failed to serve ${resolved}`, error);
    }
    if (!res.headersSent) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end('Not Found');
    } else if (!res.destroyed) {
      res.destroy(error);
    }
  }
});

const MAX_KILLS = Math.max(1, Number(process.env.MAX_KILLS) || 15);
const MATCH_DURATION_SEC = 300;
const RESPAWN_TIME_SEC = 3.0;
const MAX_UNLAG_MS = 1000;
const MAX_BOTS = 11;
const MAX_TOTAL_BOTS = 16;
const PLAYER_INTEREST_RADIUS_SQ = 150 * 150;
const ENTITY_INTEREST_RADIUS_SQ = 72 * 72;
const ROSTER_HEARTBEAT_MS = 500;

const PLAYER_COLORS = [
  '#00f0ff', '#ff2a85', '#ffaa00', '#39ff14', '#a855f7', '#ff5722', '#38bdf8', '#facc15',
];

const BOT_NAMES = [
  'VEX-01', 'KRAKEN-2', 'NOVA-3', 'STRIKER-4', 'SPECTER-5', 'REAPER-6',
  'VIPER-7', 'FALCON-8', 'TITAN-9', 'SHADOW-10', 'RAZOR-11', 'GHOST-12',
];

let nextId = 1;
let nextProjId = 1;

const players = new Map();
const projectiles = [];
const grenades = [];
const smokeClouds = [];
const radarPings = [];
const supplyDrops = [];
const recentGunfireByRoom = new Map();
const roomDestructibles = new Map();
let nextGrenadeId = 1;

function getRoomDestructibles(roomCode) {
  const key = roomCode || 'PUBLIC';
  let st = roomDestructibles.get(key);
  if (!st) {
    st = { hp: new Map(), broken: new Set() };
    roomDestructibles.set(key, st);
  }
  return st;
}

function applyDestructibleHit(roomCode, prop, rawDamage = 25) {
  const st = getRoomDestructibles(roomCode);
  if (st.broken.has(prop.id)) return null;
  const matMult = prop.kind === 'glass' ? 1.5 : 1.0;
  const dmg = Math.max(1, Math.round(rawDamage * matMult));
  const cur = st.hp.has(prop.id) ? st.hp.get(prop.id) : prop.maxHp;
  const next = cur - dmg;
  st.hp.set(prop.id, next);
  const broken = next <= 0;
  if (broken) st.broken.add(prop.id);
  broadcast(
    {
      type: 'fx_destructible',
      id: prop.id,
      kind: prop.kind,
      pos: prop.center,
      broken,
      hp: Math.max(0, next),
    },
    null,
    roomCode || 'PUBLIC'
  );
  return { broken, prop };
}
let nextSupplyId = 1;

function createSndState() {
  return {
    round: 1,
    roundResetAt: 0,
    banner: '',
    bomb: {
      state: 'idle',
      siteId: null,
      x: 0,
      z: 0,
      fuseLeft: 35,
      progress: 0,
    },
  };
}

function clonePickupsForMap(mapId) {
  return getMapData(mapId).pickups.map((p) => ({
    ...p,
    active: true,
    respawnAt: 0,
  }));
}

function tryCollectAmmoPickup(player, requestedId = null) {
  if (!player || !player.alive || player.paused) return { ok: false, reason: 'unavailable' };
  const room = getRoomState(player.roomCode);
  if (!room || room.phase !== 'playing') return { ok: false, reason: 'inactive_room' };

  const now = Date.now();
  let chosen = null;
  let bestDist = Infinity;
  for (const pk of room.pickups) {
    if (pk.type !== 'ammo' || !pk.active) continue;
    if (requestedId && pk.id !== requestedId) continue;
    const d = Math.hypot(player.x - pk.x, (player.y + 0.9) - pk.y, player.z - pk.z);
    if (d <= AMMO_PICKUP_INTERACT_RADIUS && d < bestDist) {
      bestDist = d;
      chosen = pk;
    }
  }
  if (!chosen) return { ok: false, reason: 'none_in_range' };

  if (!player.ammo || !player.reserveAmmo) refillPlayerAmmo(player);
  const baseWeapon = WEAPONS[player.weapon] || WEAPONS.pulse;
  const weapon = applyAttachments(baseWeapon, player.attachments || {});
  const curMag = Math.max(0, player.ammo[weapon.id] ?? 0);
  const curReserve = Math.max(0, player.reserveAmmo[weapon.id] ?? 0);
  const maxReserve = weapon.magSize * 4;
  if (curReserve >= maxReserve) {
    if (player.ws) {
      send(player.ws, { type: 'ammo_sync', weapon: weapon.id, ammo: curMag, reserve: curReserve });
    }
    return { ok: false, reason: 'reserve_full' };
  }

  const magsToGrant = Math.max(1, Number(chosen.value) || 2);
  const granted = Math.min(maxReserve - curReserve, weapon.magSize * magsToGrant);
  player.reserveAmmo[weapon.id] = curReserve + granted;

  const envRespawnMs = Number(process.env.AMMO_PICKUP_RESPAWN_MS);
  const respawnMs = Number.isFinite(envRespawnMs) && envRespawnMs >= 200
    ? envRespawnMs
    : Math.max(1000, (Number(chosen.respawnTime) || 18) * 1000);
  chosen.active = false;
  chosen.respawnAt = now + respawnMs;

  if (player.ws) {
    send(player.ws, {
      type: 'ammo_sync',
      weapon: weapon.id,
      ammo: curMag,
      reserve: player.reserveAmmo[weapon.id],
    });
    send(player.ws, {
      type: 'pickup',
      pickupId: chosen.id,
      kind: 'ammo',
      weapon: weapon.id,
      granted,
      ammo: curMag,
      reserve: player.reserveAmmo[weapon.id],
      hp: player.hp,
      shield: player.shield,
    });
  }
  return { ok: true, pickupId: chosen.id, weapon: weapon.id, granted, reserve: player.reserveAmmo[weapon.id] };
}

function cloneDomZonesForMap(mapId) {
  return getMapData(mapId).domZones.map((z) => ({
    ...z,
    owner: null,
    progress: 0,
    capturingTeam: null,
  }));
}

function removeEntitiesForRoom(arr, roomCode) {
  const rc = sanitizeRoomCode(roomCode);
  for (let i = arr.length - 1; i >= 0; i--) {
    if ((arr[i].roomCode || 'PUBLIC') === rc) {
      arr.splice(i, 1);
    }
  }
}

const roomStates = new Map();

function createRoomState(roomCode) {
  const rc = sanitizeRoomCode(roomCode);
  const mapId = 'compound';
  return {
    roomCode: rc,
    matchId: crypto.randomUUID(),
    startedAt: Date.now(),
    finalizedMatchId: null,
    phase: 'playing',
    mode: 'tdm',
    timeLeft: MATCH_DURATION_SEC,
    winnerId: null,
    winnerName: null,
    resetAt: 0,
    botCount: rc === 'PUBLIC' ? 4 : 0,
    botDifficulty: 'medium',
    mapId,
    teamScores: { alpha: 0, bravo: 0 },
    matchVotes: new Map(),
    sndState: createSndState(),
    domZones: cloneDomZonesForMap(mapId),
    pickups: clonePickupsForMap(mapId),
  };
}

function getRoomState(roomCode = 'PUBLIC') {
  const rc = sanitizeRoomCode(roomCode);
  let room = roomStates.get(rc);
  if (!room) {
    room = createRoomState(rc);
    roomStates.set(rc, room);
  }
  return room;
}

getRoomState('PUBLIC');

function buildVoteSummary(room) {
  const counts = {};
  for (const id of MAP_ORDER) counts[id] = 0;
  if (!room) return counts;
  for (const mapId of room.matchVotes.values()) {
    if (counts[mapId] !== undefined) counts[mapId] += 1;
  }
  return counts;
}

function buildVoteOptions() {
  return MAP_ORDER.map((id) => {
    const m = MAPS[id];
    return { id: m.id, name: m.name, timeOfDay: m.timeOfDay || 'noon', half: m.half };
  });
}

function switchRoomMap(room, nextMapId) {
  const clean = normalizeMapId(nextMapId);
  if (room.mapId === clean) return false;
  room.mapId = clean;
  room.pickups = clonePickupsForMap(clean);
  room.domZones = cloneDomZonesForMap(clean);
  roomDestructibles.delete(room.roomCode);
  return true;
}

function resetSndRound(room, incrementRound = false) {
  const rc = room.roomCode;
  if (incrementRound) room.sndState.round += 1;
  room.sndState.roundResetAt = 0;
  room.sndState.banner = '';
  room.sndState.bomb = {
    state: 'idle',
    siteId: null,
    x: 0,
    z: 0,
    fuseLeft: 35,
    progress: 0,
  };
  room.timeLeft = 90;
  removeEntitiesForRoom(projectiles, rc);
  removeEntitiesForRoom(grenades, rc);
  removeEntitiesForRoom(smokeClouds, rc);
  for (const p of players.values()) {
    if ((p.roomCode || 'PUBLIC') !== rc) continue;
    p.bombHolding = false;
    respawnPlayer(p);
  }
}

function awardSndRound(room, team, reason) {
  if (room.sndState.roundResetAt > 0 || room.phase !== 'playing') return;
  room.teamScores[team] = (room.teamScores[team] || 0) + 1;
  room.sndState.banner = `${team.toUpperCase()} WINS ROUND (${reason})`;
  broadcast(
    { type: 'bomb_event', event: 'round_win', team, reason, scores: room.teamScores },
    null,
    room.roomCode
  );
  if (room.teamScores[team] >= 4) {
    endMatch(room.roomCode, { id: team, name: `${team.toUpperCase()} SQUAD` });
  } else {
    room.sndState.roundResetAt = Date.now() + 3500;
  }
}

function isTeamMode(roomCode = 'PUBLIC') {
  const mode = getRoomState(roomCode).mode;
  return mode === 'tdm' || mode === 'domination' || mode === 'snd';
}

function isSameTeam(a, b) {
  if (!a || !b || !a.team || !b.team || a.team !== b.team) return false;
  if (!isSameRoom(a, b)) return false;
  return isTeamMode(a.roomCode || 'PUBLIC');
}

function isSameRoom(a, b) {
  if (!a || !b) return true;
  return (a.roomCode || 'PUBLIC') === (b.roomCode || 'PUBLIC');
}

const matchmaker = createMatchmaker({
  roomStates,
  players,
  getRoomState,
  sanitizeRoomCode,
});

function pickBalancedTeam(roomCode = 'PUBLIC', excludePlayerId = null) {
  return matchmaker.balanceTeamForRoom(roomCode, excludePlayerId);
}

function isBlockedBySmoke(ax, az, bx, bz, roomCode = 'PUBLIC') {
  const rc = sanitizeRoomCode(roomCode);
  for (const sm of smokeClouds) {
    if ((sm.roomCode || 'PUBLIC') !== rc) continue;
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz || 1e-6;
    const t = Math.max(0, Math.min(1, ((sm.x - ax) * abx + (sm.z - az) * abz) / lenSq));
    const cx = ax + abx * t;
    const cz = az + abz * t;
    if (Math.hypot(cx - sm.x, cz - sm.z) < sm.radius * 0.85) return true;
  }
  return false;
}

function pickSpawnPoint(excludeId, roomCode = 'PUBLIC') {
  const rc = sanitizeRoomCode(roomCode);
  const spawns = getMapData(getRoomState(rc).mapId).spawns;
  let best = spawns[0];
  let bestMinDist = -1;
  for (const sp of spawns) {
    let minD = Infinity;
    for (const p of players.values()) {
      if (p.id === excludeId || !p.alive || (p.roomCode || 'PUBLIC') !== rc) continue;
      const dx = sp.x - p.x;
      const dz = sp.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < minD) minD = d;
    }

    const score = minD + Math.random() * 4;
    if (score > bestMinDist) {
      bestMinDist = score;
      best = sp;
    }
  }
  return best;
}

function refillPlayerAmmo(p) {
  const att = p.attachments || {};
  p.ammo = {};
  p.reserveAmmo = {};
  for (const wid of WEAPON_ORDER) {
    const mag = applyAttachments(WEAPONS[wid], att).magSize;
    p.ammo[wid] = mag;
    p.reserveAmmo[wid] = mag * 4;
  }
  p.reloadingUntil = 0;
  p.reloadingWeapon = null;
}

function createPlayer({ ws = null, name, isBot = false, colorIndex = 0, characterId = 'vanguard', roomCode = 'PUBLIC' }) {
  const rc = sanitizeRoomCode(roomCode);
  const id = `${isBot ? 'bot' : 'p'}_${nextId++}`;
  const sp = pickSpawnPoint(id, rc);
  const char = getCharacter(characterId);
  const p = {
    id,
    ws,
    name: (name || `PILOT-${nextId}`).slice(0, 16),
    isBot,
    characterId: char.id,
    color: char.color || PLAYER_COLORS[colorIndex % PLAYER_COLORS.length],
    x: sp.x,
    y: sp.y,
    z: sp.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: sp.yaw,
    pitch: 0,
    hp: char.maxHp,
    maxHp: char.maxHp,
    shield: char.maxShield,
    maxShield: char.maxShield,
    alive: true,
    paused: !isBot,
    roomCode: rc,
    team: pickBalancedTeam(rc),
    stance: 'stand',
    lean: 0,
    attachments: {},
    equip: {
      frag: EQUIPMENT.frag.startCount,
      smoke: EQUIPMENT.smoke.startCount,
      flash: EQUIPMENT.flash.startCount,
    },
    lastGrenadeAt: 0,
    bombHolding: false,
    lastMoveAt: Date.now(),
    lastMoveSeq: 0,
    usesBinary: false,
    lastShotAt: 0,
    reloadingUntil: 0,
    ammo: Object.fromEntries(WEAPON_ORDER.map((wid) => [wid, WEAPONS[wid].magSize])),
    cheatStrikes: 0,
    aimSnapStrikes: 0,
    prevYaw: sp.yaw,
    prevYawAt: Date.now(),
    uavReady: false,
    uavActiveUntil: 0,
    supplyReady: false,
    overdriveUntil: 0,
    skinId: 'standard',
    camoId: 'matte_black',
    respawnAt: 0,
    lastDamagedAt: 0,
    weapon: char.defaultWeapon || 'pulse',
    kills: 0,
    deaths: 0,
    streak: 0,
    grounded: true,
    crouching: false,
    history: new PlayerHistoryBuffer(),

    ai: isBot
      ? {
          targetId: null,
          spottedAt: 0,
          nextShotAt: 0,
          strafeDir: Math.random() < 0.5 ? -1 : 1,
          strafeFlipAt: 0,
          waypoint: null,
          jumpAt: 0,
          shotsFiredAtTarget: 0,
        }
      : null,
  };
  players.set(id, p);
  return p;
}

function applyCharacterToPlayer(p, characterId) {
  const char = getCharacter(characterId);
  p.characterId = char.id;
  p.color = char.color;
  p.maxHp = char.maxHp;
  p.maxShield = char.maxShield;
  p.hp = char.maxHp;
  p.shield = char.maxShield;
  p.weapon = char.defaultWeapon || 'pulse';
}

function respawnPlayer(p) {
  const sp = pickSpawnPoint(p.id, p.roomCode || 'PUBLIC');
  p.x = sp.x;
  p.y = sp.y;
  p.z = sp.z;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.yaw = sp.yaw;
  p.pitch = 0;
  p.hp = p.maxHp;
  p.shield = p.maxShield;
  p.alive = true;
  p.crouching = false;
  p.stance = 'stand';
  p.lean = 0;
  p.equip = {
    frag: EQUIPMENT.frag.startCount,
    smoke: EQUIPMENT.smoke.startCount,
    flash: EQUIPMENT.flash.startCount,
  };
  refillPlayerAmmo(p);
  p.respawnAt = 0;
  p.history.clear();
  if (p.ws && p.ws.readyState === 1) {
    send(p.ws, {
      type: 'respawn',
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      hp: p.hp,
      shield: p.shield,
      maxHp: p.maxHp,
      maxShield: p.maxShield,
      characterId: p.characterId,
    });
  }
}

function cleanupRoomBotsIfEmpty(roomCode) {
  const room = sanitizeRoomCode(roomCode);
  if (room === 'PUBLIC') return 0;
  for (const p of players.values()) {
    if (!p.isBot && (p.roomCode || 'PUBLIC') === room) return 0;
  }
  let removed = 0;
  for (const [id, p] of players.entries()) {
    if (p.isBot && (p.roomCode || 'PUBLIC') === room) {
      players.delete(id);
      removed++;
    }
  }
  recentGunfireByRoom.delete(room);
  roomDestructibles.delete(room);
  roomStates.delete(room);
  removeEntitiesForRoom(projectiles, room);
  removeEntitiesForRoom(grenades, room);
  removeEntitiesForRoom(smokeClouds, room);
  removeEntitiesForRoom(radarPings, room);
  removeEntitiesForRoom(supplyDrops, room);
  return removed;
}

function syncBotCount(desired, roomCode = 'PUBLIC') {
  const room = sanitizeRoomCode(roomCode);
  const requested = Math.max(0, Math.min(MAX_BOTS, Math.floor(Number(desired) || 0)));
  const roomBots = [];
  let totalBots = 0;
  for (const p of players.values()) {
    if (!p.isBot) continue;
    totalBots++;
    if ((p.roomCode || 'PUBLIC') === room) roomBots.push(p);
  }
  const otherBots = totalBots - roomBots.length;
  const maxAllowedForRoom = Math.max(0, MAX_TOTAL_BOTS - otherBots);
  const target = Math.min(requested, maxAllowedForRoom);
  while (roomBots.length < target) {
    const idx = roomBots.length;
    const charId = CHARACTER_ORDER[(idx + 1) % CHARACTER_ORDER.length];
    const b = createPlayer({
      isBot: true,
      name: BOT_NAMES[idx % BOT_NAMES.length],
      colorIndex: idx + 1,
      characterId: charId,
      roomCode: room,
    });
    roomBots.push(b);
  }
  while (roomBots.length > target) {
    const removed = roomBots.pop();
    players.delete(removed.id);
  }
  const roomState = getRoomState(room);
  roomState.botCount = roomBots.length;
  return roomBots.length;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcast(obj, excludeId = null, roomCode = null) {
  const msg = JSON.stringify(obj);
  for (const p of players.values()) {
    if (p.id === excludeId) continue;
    if (roomCode && (p.roomCode || 'PUBLIC') !== roomCode) continue;
    if (p.ws && p.ws.readyState === 1) {
      p.ws.send(msg);
    }
  }
}

function applyDamage(attacker, victim, amount, zone, weaponId, hitPoint, knockbackVec = null) {
  const victimRoom = victim.roomCode || 'PUBLIC';
  const room = getRoomState(victimRoom);
  if (!victim.alive || room.phase !== 'playing') return;
  if (attacker && attacker.id !== victim.id && !isSameRoom(attacker, victim)) return;
  const overdriveMult = attacker && (attacker.overdriveUntil || 0) > Date.now() ? 1.2 : 1.0;
  let dmg = Math.max(1, Math.round(amount * overdriveMult));
  victim.lastDamagedAt = Date.now();
  const hadShield = victim.shield > 0;

  if (victim.shield > 0) {
    const absorbed = Math.min(victim.shield, dmg);
    victim.shield -= absorbed;
    dmg -= absorbed;
  }
  if (dmg > 0) {
    victim.hp = Math.max(0, victim.hp - dmg);
  }

  const shieldBroken = hadShield && victim.shield <= 0;
  const killed = victim.hp <= 0;

  if (killed) {
    victim.alive = false;
    victim.deaths += 1;
    victim.streak = 0;
    victim.respawnAt = Date.now() + RESPAWN_TIME_SEC * 1000;

    if (attacker && attacker.id !== victim.id) {
      if (!isSameRoom(attacker, victim) || isSameTeam(attacker, victim)) return;
      attacker.kills += 1;
      attacker.streak += 1;
      if (attacker.streak > 0 && attacker.streak % 3 === 0) {
        attacker.uavReady = true;
        if (attacker.ws) send(attacker.ws, { type: 'uav_ready', streak: attacker.streak });
      }
      if (attacker.streak > 0 && attacker.streak % 5 === 0) {
        attacker.supplyReady = true;
        if (attacker.ws) send(attacker.ws, { type: 'supply_ready', streak: attacker.streak });
      }
      if (room.mode === 'tdm' && attacker.team) {
        room.teamScores[attacker.team] = (room.teamScores[attacker.team] || 0) + 1;
      }
      if (!attacker.isBot) {
        const xpGain = 100 + (zone === 'head' ? 50 : 0);
        const prof = profileStore.recordEvent(attacker.name, {
          xp: xpGain,
          kills: 1,
          headshots: zone === 'head' ? 1 : 0,
        });
        if (attacker.ws && prof) send(attacker.ws, { type: 'profile_update', profile: prof });
      }
    }
    if (!victim.isBot) {
      const prof = profileStore.recordEvent(victim.name, { deaths: 1 });
      if (victim.ws && prof) send(victim.ws, { type: 'profile_update', profile: prof });
    }
  }

  if (attacker && attacker.ws && attacker.id !== victim.id) {
    send(attacker.ws, {
      type: 'hit_confirm',
      targetId: victim.id,
      damage: Math.round(amount),
      zone,
      killed,
      shieldBroken,
      streak: attacker.streak,
      hitPoint,
    });
  }

  if (victim.ws) {
    send(victim.ws, {
      type: 'damaged',
      attackerId: attacker ? attacker.id : null,
      attackerPos: attacker ? [attacker.x, attacker.y + 1.2, attacker.z] : null,
      amount: Math.round(amount),
      hp: victim.hp,
      shield: victim.shield,
      shieldBroken,
      knockback: knockbackVec,
    });
  } else if (victim.isBot && knockbackVec) {
    victim.vx += knockbackVec[0];
    victim.vy += knockbackVec[1];
    victim.vz += knockbackVec[2];
  }

  if (killed) {
    if (victim.ws && !victim.isBot) {
      const trail =
        attacker && attacker.history && typeof attacker.history.getRecent === 'function'
          ? attacker.history.getRecent(16).map((h) => ({
              t: h.t,
              x: +h.x.toFixed(2),
              y: +h.y.toFixed(2),
              z: +h.z.toFixed(2),
              yaw: h.yaw || 0,
              pitch: h.pitch || 0,
              crouching: !!h.crouching,
            }))
          : [];
      send(victim.ws, {
        type: 'killcam',
        killerId: attacker ? attacker.id : null,
        killerName: attacker ? attacker.name : 'ARENA',
        weapon: weaponId,
        headshot: zone === 'head',
        damage: Math.round(amount),
        killerPos: attacker ? [+attacker.x.toFixed(2), +attacker.y.toFixed(2), +attacker.z.toFixed(2)] : null,
        victimPos: [+victim.x.toFixed(2), +victim.y.toFixed(2), +victim.z.toFixed(2)],
        respawnInSec: room.mode === 'snd' ? 0 : RESPAWN_TIME_SEC,
        trail,
      });
    }

    broadcast({
      type: 'kill',
      killerId: attacker ? attacker.id : null,
      killerName: attacker ? attacker.name : 'ARENA',
      victimId: victim.id,
      victimName: victim.name,
      weapon: weaponId,
      headshot: zone === 'head',
      position: [victim.x, victim.y + 1.0, victim.z],
    }, null, victim.roomCode || 'PUBLIC');

    if (room.mode === 'tdm') {
      if (room.teamScores.alpha >= 30) endMatch(victimRoom, { id: 'alpha', name: 'ALPHA SQUAD' });
      else if (room.teamScores.bravo >= 30) endMatch(victimRoom, { id: 'bravo', name: 'BRAVO SQUAD' });
    } else if (room.mode === 'ffa' && attacker && attacker.kills >= MAX_KILLS) {
      endMatch(victimRoom, attacker);
    }
  }
}

function endMatch(roomCode, winner) {
  const rc = sanitizeRoomCode(roomCode);
  const room = getRoomState(rc);
  if (room.phase === 'ended' || room.finalizedMatchId === room.matchId) {
    return;
  }
  const activeMatchId = room.matchId || crypto.randomUUID();
  room.finalizedMatchId = activeMatchId;
  room.phase = 'ended';
  room.winnerId = winner ? winner.id : null;
  room.winnerName = winner ? winner.name : 'DRAW';
  const endedAt = Date.now();
  const durationSec = Math.max(0, Math.round((endedAt - (room.startedAt || endedAt)) / 1000));
  room.resetAt = endedAt + 8000;
  room.matchVotes.clear();

  const participants = [];
  const humanPlayers = [];
  for (const p of players.values()) {
    if (p.isBot || (p.roomCode || 'PUBLIC') !== rc) continue;
    const won = Boolean(winner && (p.id === winner.id || (p.team && p.team === winner.id)));
    humanPlayers.push(p);
    participants.push({
      callsign: p.name,
      team: p.team || null,
      kills: p.kills || 0,
      deaths: p.deaths || 0,
      won,
      isBot: false,
    });
  }

  const basePayload = {
    type: 'match_end',
    matchId: activeMatchId,
    mapId: room.mapId,
    mode: room.mode,
    durationSec,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    scoreboard: buildScoreboard(rc),
    voteOptions: buildVoteOptions(),
    votes: buildVoteSummary(room),
    resetInSec: 8,
  };

  profileStore
    .finalizeMatch({
      matchId: activeMatchId,
      mapId: room.mapId,
      mode: room.mode,
      startedAt: room.startedAt || endedAt,
      endedAt,
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      participants,
    })
    .then((fin) => {
      const summaries = fin?.summaries || {};
      for (const p of humanPlayers) {
        const key = String(p.name || 'PILOT').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16) || 'PILOT';
        const sum = summaries[key] || null;
        if (p.ws && sum?.profile) {
          send(p.ws, { type: 'profile_update', profile: sum.profile });
        }
        if (p.ws) {
          send(p.ws, { ...basePayload, progression: sum });
        }
      }
    })
    .catch(() => {
      broadcast(basePayload, null, rc);
    });
}

function resolveVotedMap(room) {
  if (!room || room.matchVotes.size === 0) return room ? room.mapId : 'compound';
  const tally = buildVoteSummary(room);
  let bestId = room.mapId;
  let bestCount = -1;
  for (const id of MAP_ORDER) {
    const c = tally[id] || 0;
    if (c > bestCount) {
      bestCount = c;
      bestId = id;
    }
  }
  return bestCount > 0 ? bestId : room.mapId;
}

function resetMatch(roomCode = 'PUBLIC') {
  const rc = sanitizeRoomCode(roomCode);
  const room = getRoomState(rc);
  const nextMap = resolveVotedMap(room);
  room.matchVotes.clear();
  switchRoomMap(room, nextMap);
  room.matchId = crypto.randomUUID();
  room.startedAt = Date.now();
  room.finalizedMatchId = null;
  room.phase = 'playing';
  room.timeLeft = room.mode === 'snd' ? 90 : MATCH_DURATION_SEC;
  room.winnerId = null;
  room.winnerName = null;
  room.teamScores = { alpha: 0, bravo: 0 };
  room.sndState = createSndState();
  removeEntitiesForRoom(projectiles, rc);
  removeEntitiesForRoom(grenades, rc);
  removeEntitiesForRoom(smokeClouds, rc);
  removeEntitiesForRoom(radarPings, rc);
  removeEntitiesForRoom(supplyDrops, rc);
  recentGunfireByRoom.delete(rc);
  roomDestructibles.delete(rc);
  for (const z of room.domZones) {
    z.owner = null;
    z.progress = 0;
    z.capturingTeam = null;
  }
  for (const pk of room.pickups) {
    pk.active = true;
    pk.respawnAt = 0;
  }
  for (const p of players.values()) {
    if ((p.roomCode || 'PUBLIC') !== rc) continue;
    p.kills = 0;
    p.deaths = 0;
    p.streak = 0;
    respawnPlayer(p);
  }
  broadcast({ type: 'match_reset', mapId: room.mapId }, null, rc);
}

function buildScoreboard(roomCode = null) {
  const rc = roomCode ? sanitizeRoomCode(roomCode) : null;
  return [...players.values()]
    .filter((p) => !rc || (p.roomCode || 'PUBLIC') === rc)
    .map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      kills: p.kills,
      deaths: p.deaths,
      streak: p.streak,
    }))
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
}

function handleFire(shooter, origin, dir, weaponId, clientLatencyMs = 0) {
  const roomCode = shooter.roomCode || 'PUBLIC';
  const room = getRoomState(roomCode);
  const mapId = room.mapId;
  if (!shooter.alive || room.phase !== 'playing') return;
  const baseWeapon = WEAPONS[weaponId] || WEAPONS.pulse;
  const weapon = applyAttachments(baseWeapon, shooter.attachments || {});

  if (!shooter.isBot) {
    const nowMs = Date.now();
    if (nowMs < (shooter.reloadingUntil || 0)) {
      return;
    }
    if (!shooter.ammo || !shooter.reserveAmmo) refillPlayerAmmo(shooter);
    if ((shooter.ammo[weapon.id] ?? 0) <= 0) {
      if (shooter.ws) send(shooter.ws, { type: 'ammo_sync', weapon: weapon.id, ammo: 0, reserve: shooter.reserveAmmo[weapon.id] ?? 0 });
      return;
    }
    const minIntervalMs = (1000 / weapon.fireRate) * 0.72;
    if (nowMs - (shooter.lastShotAt || 0) < minIntervalMs) {
      shooter.cheatStrikes = (shooter.cheatStrikes || 0) + 1;
      return;
    }
    shooter.lastShotAt = nowMs;
    shooter.ammo[weapon.id] = Math.max(0, shooter.ammo[weapon.id] - 1);
    if (shooter.ws) {
      send(shooter.ws, { type: 'ammo_sync', weapon: weapon.id, ammo: shooter.ammo[weapon.id], reserve: shooter.reserveAmmo[weapon.id] ?? 0 });
    }

    const originDist = Math.hypot(
      (origin[0] || 0) - shooter.x,
      (origin[1] || 0) - (shooter.y + 1.2),
      (origin[2] || 0) - shooter.z
    );
    if (originDist > 2.6) {
      shooter.cheatStrikes = (shooter.cheatStrikes || 0) + 1;
      return;
    }
  }

  if (!weapon.suppressed) {
    const gunRoom = shooter.roomCode || 'PUBLIC';
    const nowGun = Date.now();
    radarPings.push({
      id: shooter.id,
      roomCode: gunRoom,
      x: +shooter.x.toFixed(1),
      z: +shooter.z.toFixed(1),
      team: shooter.team,
      expiresAt: nowGun + 2200,
    });
    if (!shooter.isBot) {
      recentGunfireByRoom.set(gunRoom, {
        x: shooter.x,
        z: shooter.z,
        at: nowGun,
        roomCode: gunRoom,
        team: shooter.team,
        shooterId: shooter.id,
      });
    }
  }

  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (len < 1e-6) return;
  const dx = dir[0] / len;
  const dy = dir[1] / len;
  const dz = dir[2] / len;

  if (weapon.type === 'projectile') {
    const id = nextProjId++;
    projectiles.push({
      id,
      ownerId: shooter.id,
      roomCode,
      weaponId: weapon.id,
      x: origin[0] + dx * 0.65,
      y: origin[1] + dy * 0.65,
      z: origin[2] + dz * 0.65,
      vx: dx * weapon.projectileSpeed,
      vy: dy * weapon.projectileSpeed + 1.2,
      vz: dz * weapon.projectileSpeed,
      gravity: weapon.projectileGravity,
      bornAt: Date.now(),
    });
    broadcast(
      {
        type: 'fx_shot',
        shooterId: shooter.id,
        weapon: weapon.id,
        origin,
        end: [origin[0] + dx * 3, origin[1] + dy * 3, origin[2] + dz * 3],
        isProjectile: true,
      },
      null,
      roomCode
    );
    return;
  }

  const unlag = Math.max(0, Math.min(MAX_UNLAG_MS, clientLatencyMs || 0));
  const rewindTime = Date.now() - unlag;

  function findBestPlayerHitDir(ox, oy, oz, rdx, rdy, rdz, distLimit) {
    let hitFound = null;
    for (const target of players.values()) {
      if (target.id === shooter.id || !target.alive || !isSameRoom(shooter, target) || isSameTeam(shooter, target)) continue;
      const pos = target.isBot ? target : getRewoundPosition(target, rewindTime);
      const stanceArg = target.stance === 'prone' ? 'prone' : !!pos.crouching;
      const hit = raycastPlayerHitbox(ox, oy, oz, rdx, rdy, rdz, pos, distLimit, stanceArg);
      if (hit && (!hitFound || hit.distance < hitFound.distance)) {
        hitFound = { target, distance: hit.distance, zone: hit.zone };
      }
    }
    return hitFound;
  }

  const roomDest = getRoomDestructibles(roomCode);

  if (weapon.pellets && weapon.pellets > 1) {
    const pelletHits = new Map();
    const destPelletDmg = new Map();
    let sampleEnd = [origin[0] + dx * weapon.range, origin[1] + dy * weapon.range, origin[2] + dz * weapon.range];
    let sampleNormal = null;
    let sampleSurface = 'concrete';
    const hLen = Math.hypot(dx, dz) || 1;
    const rightX = -dz / hLen;
    const rightZ = dx / hLen;
    const upX = -dy * (dx / hLen);
    const upY = hLen;
    const upZ = -dy * (dz / hLen);
    for (let p = 0; p < weapon.pellets; p++) {
      const sp = sampleDiscSpread(weapon.pelletSpread || 0.048);
      const plx = dx + rightX * sp.x + upX * sp.y;
      const ply = dy + upY * sp.y;
      const plz = dz + rightZ * sp.x + upZ * sp.y;
      const plen = Math.hypot(plx, ply, plz) || 1;
      const rdx = plx / plen;
      const rdy = ply / plen;
      const rdz = plz / plen;
      const aHit = raycastArena(origin[0], origin[1], origin[2], rdx, rdy, rdz, weapon.range, mapId);
      const lim = aHit ? aHit.distance : weapon.range;
      const dHit = raycastDestructible(origin[0], origin[1], origin[2], rdx, rdy, rdz, lim, roomDest.broken, mapId);
      if (dHit) {
        const entry = destPelletDmg.get(dHit.prop.id) || { prop: dHit.prop, dmg: 0 };
        entry.dmg += computeDamageWithFalloff(weapon, dHit.distance, 'body');
        destPelletDmg.set(dHit.prop.id, entry);
      }
      const pHit = findBestPlayerHitDir(origin[0], origin[1], origin[2], rdx, rdy, rdz, lim);
      if (pHit) {
        const prev = pelletHits.get(pHit.target.id) || { target: pHit.target, dmg: 0, zone: pHit.zone, dist: pHit.distance };
        prev.dmg += computeDamageWithFalloff(weapon, pHit.distance, pHit.zone);
        if (pHit.zone === 'head') prev.zone = 'head';
        pelletHits.set(pHit.target.id, prev);
        sampleEnd = [origin[0] + rdx * pHit.distance, origin[1] + rdy * pHit.distance, origin[2] + rdz * pHit.distance];
      } else if (aHit && p === 0) {
        sampleEnd = aHit.point;
        sampleNormal = aHit.normal;
        sampleSurface = aHit.box?.style === 'pillar' || aHit.box?.style === 'platform' ? 'metal' : 'concrete';
      }
    }
    for (const entry of destPelletDmg.values()) {
      applyDestructibleHit(roomCode, entry.prop, entry.dmg);
    }
    for (const h of pelletHits.values()) {
      applyDamage(shooter, h.target, h.dmg, h.zone, weapon.id, sampleEnd);
    }
    broadcast({
      type: 'fx_shot',
      shooterId: shooter.id,
      weapon: weapon.id,
      origin,
      end: sampleEnd,
      hitNormal: sampleNormal,
      hitSurface: sampleSurface,
      hitPlayer: pelletHits.size > 0,
      ricochet: false,
      suppressed: !!weapon.suppressed,
    }, null, shooter.roomCode || 'PUBLIC');
    return;
  }

  let effDx = dx;
  let effDy = dy;
  let effDz = dz;
  const arenaHitPre = raycastArena(origin[0], origin[1], origin[2], dx, dy, dz, weapon.range, mapId);
  const estDist = arenaHitPre ? arenaHitPre.distance : weapon.range;
  let ballisticAdjusted = false;
  if (weapon.ballisticSpeed && estDist > 25) {
    const flightT = estDist / weapon.ballisticSpeed;
    const dropY = 0.5 * (weapon.ballisticGravity || 9.8) * flightT * flightT;
    effDy = dy - dropY / Math.max(1, estDist);
    const nLen = Math.hypot(effDx, effDy, effDz) || 1;
    effDx /= nLen;
    effDy /= nLen;
    effDz /= nLen;
    ballisticAdjusted = true;
  }

  const arenaHit = ballisticAdjusted
    ? raycastArena(origin[0], origin[1], origin[2], effDx, effDy, effDz, weapon.range, mapId)
    : arenaHitPre;
  const maxDist = arenaHit ? arenaHit.distance : weapon.range;
  const destHit = raycastDestructible(origin[0], origin[1], origin[2], effDx, effDy, effDz, maxDist, roomDest.broken, mapId);
  if (destHit) {
    applyDestructibleHit(roomCode, destHit.prop, computeDamageWithFalloff(weapon, destHit.distance, 'body'));
  }

  function findBestPlayerHit(ox, oy, oz, distLimit) {
    return findBestPlayerHitDir(ox, oy, oz, effDx, effDy, effDz, distLimit);
  }

  let bestHit = findBestPlayerHit(origin[0], origin[1], origin[2], maxDist);
  let penetrated = false;
  let penFactor = weapon.penetrationMult || 0;

  if (!bestHit && arenaHit && weapon.penetrationMult > 0) {
    const surfStyle = arenaHit.box?.style || 'concrete';
    const matPen = MATERIAL_PENETRATION[surfStyle] || 0;
    if (matPen > 0) {
      const stepPast = arenaHit.distance + 1.35;
      const remRange = weapon.range - stepPast;
      if (remRange > 1.0) {
        const px = origin[0] + effDx * stepPast;
        const py = origin[1] + effDy * stepPast;
        const pz = origin[2] + effDz * stepPast;
        const secondWall = raycastArena(px, py, pz, effDx, effDy, effDz, remRange, mapId);
        const secondLimit = secondWall ? secondWall.distance : remRange;
        const penHit = findBestPlayerHit(px, py, pz, secondLimit);
        if (penHit) {
          bestHit = { target: penHit.target, distance: stepPast + penHit.distance, zone: penHit.zone };
          penetrated = true;
          penFactor = Math.min(weapon.penetrationMult, matPen);
        }
      }
    }
  }

  let endPoint;
  let hitNormal = null;
  let hitSurface = 'concrete';
  let ricochet = false;

  if (bestHit) {
    endPoint = [
      origin[0] + effDx * bestHit.distance,
      origin[1] + effDy * bestHit.distance,
      origin[2] + effDz * bestHit.distance,
    ];
    let dmg = computeDamageWithFalloff(weapon, bestHit.distance, bestHit.zone);
    if (penetrated) dmg = Math.max(1, Math.round(dmg * penFactor));
    applyDamage(shooter, bestHit.target, dmg, bestHit.zone, weapon.id, endPoint);
  } else if (arenaHit) {
    endPoint = arenaHit.point;
    hitNormal = arenaHit.normal;
    hitSurface =
      arenaHit.box?.style === 'platform' || arenaHit.box?.style === 'bridge' || arenaHit.box?.style === 'ramp'
        ? 'metal'
        : arenaHit.box?.style === 'cover'
          ? 'wood'
          : 'concrete';
    const dot = Math.abs(effDx * hitNormal[0] + effDy * hitNormal[1] + effDz * hitNormal[2]);
    ricochet = dot < 0.34;
  } else {
    endPoint = [
      origin[0] + effDx * weapon.range,
      origin[1] + effDy * weapon.range,
      origin[2] + effDz * weapon.range,
    ];
  }

  const segLen = Math.hypot(endPoint[0] - origin[0], endPoint[1] - origin[1], endPoint[2] - origin[2]);
  for (const target of players.values()) {
    if (target.id === shooter.id || !target.alive || !target.ws || bestHit?.target.id === target.id) continue;
    const tx = target.x - origin[0];
    const ty = target.y + 1.35 - origin[1];
    const tz = target.z - origin[2];
    const proj = tx * dx + ty * dy + tz * dz;
    if (proj > 1.5 && proj < segLen) {
      const cx = origin[0] + dx * proj - target.x;
      const cy = origin[1] + dy * proj - (target.y + 1.35);
      const cz = origin[2] + dz * proj - target.z;
      const d = Math.hypot(cx, cy, cz);
      if (d < 2.1) {
        send(target.ws, {
          type: 'near_miss',
          position: [origin[0] + dx * proj, origin[1] + dy * proj, origin[2] + dz * proj],
        });
      }
    }
  }

  broadcast({
    type: 'fx_shot',
    shooterId: shooter.id,
    weapon: weapon.id,
    origin,
    end: endPoint,
    hitNormal,
    hitSurface,
    ricochet,
    penetrated,
    hitPlayer: !!bestHit,
    headshot: bestHit?.zone === 'head',
    isProjectile: false,
  });
}

function explodeProjectile(proj, hitPos, directVictimId = null) {
  const projRoom = proj.roomCode || 'PUBLIC';
  const weapon = WEAPONS[proj.weaponId] || WEAPONS.plasma;
  const attacker = players.get(proj.ownerId) || null;

  for (const target of players.values()) {
    if (!target.alive || (target.roomCode || 'PUBLIC') !== projRoom) continue;
    const tx = target.x;
    const ty = target.y + 0.95;
    const tz = target.z;
    const dx = tx - hitPos[0];
    const dy = ty - hitPos[1];
    const dz = tz - hitPos[2];
    const dist = Math.hypot(dx, dy, dz);

    if (target.id === directVictimId) {
      const char = getCharacter(target.characterId);
      const dmg = Math.round(weapon.damage * (char.blastResist ?? 1.0));
      const kScale = weapon.knockback;
      const inv = 1 / Math.max(0.2, dist);
      applyDamage(attacker, target, dmg, 'body', weapon.id, hitPos, [
        dx * inv * kScale,
        4.5,
        dz * inv * kScale,
      ]);
    } else if (dist < weapon.splashRadius) {
      const char = getCharacter(target.characterId);
      const falloff = 1 - dist / weapon.splashRadius;
      const selfMult = target.id === proj.ownerId ? 0.45 : 1.0;
      const dmg = Math.round(weapon.splashDamage * (0.25 + 0.75 * falloff) * selfMult * (char.blastResist ?? 1.0));
      const inv = 1 / Math.max(0.25, dist);
      const kScale = weapon.knockback * (0.4 + 0.6 * falloff);
      applyDamage(attacker, target, dmg, 'body', weapon.id, hitPos, [
        dx * inv * kScale,
        3.5 + 3.5 * falloff,
        dz * inv * kScale,
      ]);
    }
  }

  broadcast(
    {
      type: 'fx_explosion',
      position: hitPos,
      radius: weapon.splashRadius,
    },
    null,
    projRoom
  );
}

const BOT_TARGET_SCAN_MS = 150;

function updateBot(bot, dt, now) {
  const ai = bot.ai;
  const roomCode = bot.roomCode || 'PUBLIC';
  const room = getRoomState(roomCode);
  const mapId = room.mapId;
  const mapData = getMapData(mapId);
  const diffCfg = getBotDifficulty(room.botDifficulty);

  let bestTarget = null;
  let bestDist = Infinity;
  let hasLOS = false;

  let cachedValid = false;
  if (ai.cachedTargetId != null) {
    const prev = players.get(ai.cachedTargetId);
    if (prev && prev.alive && !prev.paused && isSameRoom(bot, prev) && !isSameTeam(bot, prev)) {
      bestTarget = prev;
      hasLOS = !!ai.cachedHasLOS;
      bestDist = Math.hypot(prev.x - bot.x, prev.y + 1.2 - (bot.y + PLAYER_EYE_HEIGHT), prev.z - bot.z);
      cachedValid = true;
    } else {
      ai.cachedTargetId = null;
      ai.cachedHasLOS = false;
    }
  }

  if (ai.nextTargetScanAt === undefined) {

    const idHash = Math.abs(parseInt(String(bot.id).replace(/\D/g, ''), 10) || 0) % 3;
    ai.nextTargetScanAt = now + idHash * 50;
  }

  if (now >= ai.nextTargetScanAt || (!cachedValid && ai.targetId != null)) {
    bestTarget = null;
    bestDist = Infinity;
    hasLOS = false;
    for (const other of players.values()) {
      if (other.id === bot.id || !other.alive || other.paused || !isSameRoom(bot, other) || isSameTeam(bot, other)) continue;
      if (isBlockedBySmoke(bot.x, bot.z, other.x, other.z, roomCode)) continue;
      const dx = other.x - bot.x;
      const dy = other.y + 1.2 - (bot.y + PLAYER_EYE_HEIGHT);
      const dz = other.z - bot.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < bestDist) {
        const wall = raycastArena(
          bot.x,
          bot.y + PLAYER_EYE_HEIGHT,
          bot.z,
          dx / dist,
          dy / dist,
          dz / dist,
          dist - 0.5,
          mapId
        );
        if (!wall) {
          bestDist = dist;
          bestTarget = other;
          hasLOS = true;
        } else if (!hasLOS && dist < bestDist) {
          bestDist = dist;
          bestTarget = other;
        }
      }
    }
    ai.cachedTargetId = bestTarget ? bestTarget.id : null;
    ai.cachedHasLOS = hasLOS;
    ai.nextTargetScanAt = now + BOT_TARGET_SCAN_MS;
  }

  if (bestTarget && hasLOS) {
    if (ai.targetId !== bestTarget.id) {
      ai.targetId = bestTarget.id;
      ai.spottedAt = now;
      ai.shotsFiredAtTarget = 0;
    }
    ai.lastKnownPos = { x: bestTarget.x, z: bestTarget.z };
    ai.lastSeenAt = now;
  } else {
    ai.targetId = null;
    const recentGunfire = recentGunfireByRoom.get(roomCode);
    if (
      recentGunfire &&
      now - recentGunfire.at < 2600 &&
      recentGunfire.shooterId !== bot.id &&
      (room.mode === 'ffa' || recentGunfire.team !== bot.team)
    ) {
      const hearDist = Math.hypot(recentGunfire.x - bot.x, recentGunfire.z - bot.z);
      if (hearDist < 28 && (!ai.lastKnownPos || now - (ai.lastSeenAt || 0) > 1200)) {
        ai.lastKnownPos = { x: recentGunfire.x, z: recentGunfire.z };
        ai.lastSeenAt = now;
      }
    }
  }

  let moveX = 0;
  let moveZ = 0;
  const char = getCharacter(bot.characterId);
  const botSpeed = char.moveSpeed * diffCfg.moveSpeedScale;
  const isReloading = now < (ai.reloadUntil || 0);
  const isLowHp = bot.hp < char.maxHp * 0.36;

  let seekPickup = null;
  if (bot.hp < diffCfg.pickupHpThreshold) {
    let minPk = Infinity;
    for (const pk of room.pickups) {
      if (!pk.active) continue;
      const d = Math.hypot(pk.x - bot.x, pk.z - bot.z);
      if (d < minPk) {
        minPk = d;
        seekPickup = pk;
      }
    }
  }

  if (seekPickup) {
    bot.crouching = false;
    bot.stance = 'stand';
    const dx = seekPickup.x - bot.x;
    const dz = seekPickup.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    moveX = (dx / d) * botSpeed;
    moveZ = (dz / d) * botSpeed;
  } else if (bestTarget && hasLOS) {
    if (now > ai.strafeFlipAt) {
      ai.strafeDir = -ai.strafeDir;
      ai.strafeFlipAt = now + diffCfg.strafeFlipMinMs + Math.random() * diffCfg.strafeFlipRangeMs;
    }
    const dx = bestTarget.x - bot.x;
    const dz = bestTarget.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    const fwdX = dx / d;
    const fwdZ = dz / d;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let fwdFactor = 0;
    if (isLowHp || isReloading) {
      fwdFactor = -0.85;
    } else if (d > 17) {
      fwdFactor = 0.75;
    } else if (d < 9) {
      fwdFactor = -0.65;
    }

    bot.crouching = !isLowHp && !isReloading && diffCfg.crouchInCombat && d >= 10 && d <= 22 && bot.grounded;
    bot.stance = bot.crouching ? 'crouch' : 'stand';
    const combatSpeed = bot.crouching ? botSpeed * 0.65 : botSpeed;

    moveX = (fwdX * fwdFactor + rightX * ai.strafeDir * diffCfg.strafeWeight) * combatSpeed;
    moveZ = (fwdZ * fwdFactor + rightZ * ai.strafeDir * diffCfg.strafeWeight) * combatSpeed;
  } else if (ai.lastKnownPos && now - (ai.lastSeenAt || 0) < diffCfg.memoryMs) {
    bot.crouching = false;
    bot.stance = 'stand';
    const dx = ai.lastKnownPos.x - bot.x;
    const dz = ai.lastKnownPos.z - bot.z;
    const d = Math.hypot(dx, dz);
    if (
      room.botDifficulty !== 'easy' &&
      d >= 8 &&
      d <= 22 &&
      now - (ai.lastSeenAt || 0) < 1800 &&
      now > (ai.nextGrenadeAt || 0)
    ) {
      const invD = 1 / (d || 1);
      const throwBlocked = raycastArena(bot.x, bot.y + 1.4, bot.z, dx * invD, 0.18, dz * invD, 4.5, mapId);
      let allyNearTarget = false;
      for (const other of players.values()) {
        if (other.id !== bot.id && other.alive && isSameRoom(bot, other) && isSameTeam(bot, other)) {
          if (Math.hypot(other.x - ai.lastKnownPos.x, other.z - ai.lastKnownPos.z) < 5.5) {
            allyNearTarget = true;
            break;
          }
        }
      }
      if (!throwBlocked && !allyNearTarget) {
        const cfg = EQUIPMENT.frag;
        ai.nextGrenadeAt = now + (room.botDifficulty === 'hard' ? 14000 : 20000);
        grenades.push({
          id: `g_${nextGrenadeId++}`,
          kind: cfg.id,
          ownerId: bot.id,
          roomCode: bot.roomCode || 'PUBLIC',
          x: bot.x,
          y: bot.y + 1.4,
          z: bot.z,
          vx: dx * invD * cfg.throwSpeed * 0.85,
          vy: 4.8,
          vz: dz * invD * cfg.throwSpeed * 0.85,
          gravity: cfg.gravity,
          detonateAt: now + cfg.fuseSec * 1000,
        });
      }
    }
    if (d < 2.0) {
      ai.lastKnownPos = null;
    } else {
      moveX = (dx / d) * botSpeed;
      moveZ = (dz / d) * botSpeed;
    }
  } else {
    bot.crouching = false;
    bot.stance = 'stand';
    if (!ai.stuckCheckAt) {
      ai.stuckCheckAt = now;
      ai.stuckCheckPos = { x: bot.x, z: bot.z };
    } else if (now - ai.stuckCheckAt >= 2000) {
      const moved = Math.hypot(bot.x - ai.stuckCheckPos.x, bot.z - ai.stuckCheckPos.z);
      if (moved < 0.5) ai.waypoint = null;
      ai.stuckCheckAt = now;
      ai.stuckCheckPos = { x: bot.x, z: bot.z };
    }

    if (!ai.waypoint || Math.hypot(ai.waypoint.x - bot.x, ai.waypoint.z - bot.z) < 2.8) {
      const candidates = [];
      if (room.mode === 'domination') {
        for (const z of room.domZones) {
          if (z.owner !== bot.team) candidates.push({ x: z.x, z: z.z });
        }
      } else if (room.mode === 'snd') {
        for (const s of mapData.bombSites) candidates.push({ x: s.x, z: s.z });
      }
      for (const co of mapData.callouts) candidates.push({ x: co.x, z: co.z });
      for (const sp of mapData.spawns) candidates.push({ x: sp.x * 0.72, z: sp.z * 0.72 });
      ai.waypoint = candidates[Math.floor(Math.random() * candidates.length)] || { x: 0, z: 0 };
    }
    const dx = ai.waypoint.x - bot.x;
    const dz = ai.waypoint.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    let dirX = dx / d;
    let dirZ = dz / d;
    const aheadHit = raycastArena(bot.x, bot.y + 0.9, bot.z, dirX, 0, dirZ, 2.2, mapId);
    if (aheadHit) {
      const turn = ai.strafeDir >= 0 ? 1.15 : -1.15;
      const cs = Math.cos(turn);
      const sn = Math.sin(turn);
      const rx = dirX * cs - dirZ * sn;
      const rz = dirX * sn + dirZ * cs;
      dirX = rx;
      dirZ = rz;
    }
    moveX = dirX * botSpeed;
    moveZ = dirZ * botSpeed;
  }

  const accel = 1 - Math.exp(-8 * dt);
  bot.vx += (moveX - bot.vx) * accel;
  bot.vz += (moveZ - bot.vz) * accel;

  if (bot.grounded && now > ai.jumpAt && Math.random() < diffCfg.jumpChance) {
    bot.vy = 8.4;
    bot.grounded = false;
    ai.jumpAt = now + 1800;
  }

  bot.vy -= 22.0 * dt;
  const nx = bot.x + bot.vx * dt;
  const ny = bot.y + bot.vy * dt;
  const nz = bot.z + bot.vz * dt;
  const botDestBroken = getRoomDestructibles(roomCode).broken;
  const res = resolvePlayerCollisions(nx, ny, nz, bot.vy, PLAYER_RADIUS, undefined, botDestBroken, mapId);
  bot.x = res.x;
  bot.y = res.y;
  bot.z = res.z;
  bot.vy = res.vy;
  bot.grounded = res.grounded;

  for (const pad of mapData.jumpPads) {
    if (Math.hypot(bot.x - pad.x, bot.z - pad.z) < pad.radius && bot.y < 1.2) {
      bot.vy = pad.boostY;
      bot.vx += pad.boostX;
      bot.vz += pad.boostZ;
      bot.grounded = false;
    }
  }

  if (bestTarget && hasLOS) {
    const dx = bestTarget.x - bot.x;
    const dy = bestTarget.y + diffCfg.aimHeightOffset - (bot.y + PLAYER_EYE_HEIGHT);
    const dz = bestTarget.z - bot.z;
    const horiz = Math.hypot(dx, dz) || 1;
    const targetYaw = Math.atan2(-dx, -dz);
    const targetPitch = Math.atan2(dy, horiz);

    let diff = targetYaw - bot.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const turnAlpha = 1 - Math.exp(-diffCfg.aimTurnRate * dt);
    bot.yaw += diff * turnAlpha;
    bot.pitch += (targetPitch - bot.pitch) * turnAlpha;

    if (bestDist > 26) bot.weapon = 'rail';
    else if (bestDist < 11) bot.weapon = 'plasma';
    else bot.weapon = 'pulse';

    if (!ai.ammoByWeapon) ai.ammoByWeapon = {};
    const curWepCfg = WEAPONS[bot.weapon] || WEAPONS.pulse;
    const curWepCap = curWepCfg.magSize ? Math.min(curWepCfg.magSize, 20) : 14;
    if (ai.reloadingWeapon && now >= (ai.reloadUntil || 0)) {
      const rw = WEAPONS[ai.reloadingWeapon] || WEAPONS.pulse;
      ai.ammoByWeapon[ai.reloadingWeapon] = rw.magSize ? Math.min(rw.magSize, 20) : 14;
      ai.reloadingWeapon = null;
    }
    if (ai.ammoByWeapon[bot.weapon] === undefined) {
      ai.ammoByWeapon[bot.weapon] = curWepCap;
    }

    if (!isReloading && now - ai.spottedAt > diffCfg.reactionMs && now >= ai.nextShotAt) {
      const w = curWepCfg;
      const intervalMs = (1000 / w.fireRate) * diffCfg.fireIntervalScale;
      ai.nextShotAt = now + intervalMs;

      const spreadRad =
        ai.shotsFiredAtTarget < diffCfg.earlyMissShots ? diffCfg.earlySpread : diffCfg.settledSpread;
      const spread = sampleDiscSpread(spreadRad);
      const yaw = bot.yaw + spread.x;
      const pitch = Math.max(-1.4, Math.min(1.4, bot.pitch + spread.y));
      const cp = Math.cos(pitch);
      const dir = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
      const origin = [bot.x, bot.y + PLAYER_EYE_HEIGHT, bot.z];
      handleFire(bot, origin, dir, bot.weapon, 0);
      ai.shotsFiredAtTarget += 1;
      ai.ammoByWeapon[bot.weapon] = Math.max(0, ai.ammoByWeapon[bot.weapon] - 1);
      if (ai.ammoByWeapon[bot.weapon] <= 0) {
        ai.reloadingWeapon = bot.weapon;
        ai.reloadUntil = now + 1350;
      }
    }
  } else if (Math.hypot(bot.vx, bot.vz) > 0.6) {
    const moveYaw = Math.atan2(-bot.vx, -bot.vz);
    let diff = moveYaw - bot.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    bot.yaw += diff * (1 - Math.exp(-7 * dt));
    bot.pitch += (0 - bot.pitch) * (1 - Math.exp(-7 * dt));
  }
}

const TICK_MS = 50;
let lastTick = Date.now();

syncBotCount(getRoomState('PUBLIC').botCount, 'PUBLIC');

const tickTimer = setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - lastTick) / 1000, 0.1);
  lastTick = now;

  const dtMs = dt * 1000;
  const roomHumanCounts = new Map();
  const roomActiveHumanCounts = new Map();
  let totalHumans = 0;

  for (const p of players.values()) {
    if (!p.isBot) {
      totalHumans += 1;
      const rc = p.roomCode || 'PUBLIC';
      roomHumanCounts.set(rc, (roomHumanCounts.get(rc) || 0) + 1);
      if (!p.paused) {
        roomActiveHumanCounts.set(rc, (roomActiveHumanCounts.get(rc) || 0) + 1);
      }
    }
  }

  for (const [rc, room] of [...roomStates.entries()]) {
    if (room.phase === 'ended' && now >= room.resetAt) {
      resetMatch(rc);
    }
  }

  if (totalHumans === 0) {
    return;
  }

  const activeRooms = new Set();
  const pausedRooms = new Set();
  for (const [rc, room] of roomStates.entries()) {
    const humans = roomHumanCounts.get(rc) || 0;
    const activeHumans = roomActiveHumanCounts.get(rc) || 0;
    if (room.phase !== 'playing') continue;
    if (humans > 0 && activeHumans === 0) {
      pausedRooms.add(rc);
    } else if (activeHumans > 0) {
      activeRooms.add(rc);
    }
  }

  if (pausedRooms.size > 0) {
    for (const p of players.values()) {
      const rc = p.roomCode || 'PUBLIC';
      if (pausedRooms.has(rc) && !p.alive && p.respawnAt > 0) p.respawnAt += dtMs;
    }
    for (const rc of pausedRooms) {
      const room = roomStates.get(rc);
      if (!room) continue;
      for (const pk of room.pickups) {
        if (!pk.active && pk.respawnAt > 0) pk.respawnAt += dtMs;
      }
    }
    for (const pr of projectiles) {
      if (pausedRooms.has(pr.roomCode || 'PUBLIC')) pr.bornAt += dtMs;
    }
    for (const gr of grenades) {
      if (pausedRooms.has(gr.roomCode || 'PUBLIC')) gr.detonateAt += dtMs;
    }
    for (const sm of smokeClouds) {
      if (pausedRooms.has(sm.roomCode || 'PUBLIC')) sm.expiresAt += dtMs;
    }
    for (const sd of supplyDrops) {
      if (pausedRooms.has(sd.roomCode || 'PUBLIC')) sd.expiresAt += dtMs;
    }
  }

  for (const rc of [...activeRooms]) {
    const room = roomStates.get(rc);
    if (!room || room.phase !== 'playing') {
      activeRooms.delete(rc);
      continue;
    }
    room.timeLeft = Math.max(0, room.timeLeft - dt);
    if (room.timeLeft <= 0) {
      if (room.mode === 'snd') {
        if (room.sndState.bomb.state === 'idle' && room.sndState.roundResetAt === 0) {
          awardSndRound(room, 'bravo', 'TIME EXPIRED');
        }
      } else {
        const sb = buildScoreboard(rc);
        const top = sb[0] ? players.get(sb[0].id) : null;
        endMatch(rc, top);
        activeRooms.delete(rc);
      }
    }
  }

  for (const p of players.values()) {
    const rc = p.roomCode || 'PUBLIC';
    if (!activeRooms.has(rc)) continue;
    const room = roomStates.get(rc);
    if (!room) continue;
    if (!p.alive) {
      if (room.mode !== 'snd' && now >= p.respawnAt) respawnPlayer(p);
      continue;
    }

    if (p.isBot) {
      updateBot(p, dt, now);
    }

    const char = getCharacter(p.characterId);
    if (
      char.shieldRegenRate > 0 &&
      p.shield < p.maxShield &&
      now - p.lastDamagedAt >= char.shieldRegenDelay * 1000
    ) {
      const prevShield = Math.floor(p.shield);
      p.shield = Math.min(p.maxShield, p.shield + char.shieldRegenRate * dt);
      if (p.ws && Math.floor(p.shield) !== prevShield) {
        send(p.ws, { type: 'regen', hp: p.hp, shield: Math.round(p.shield) });
      }
    }

    p.history.push(now, p.x, p.y, p.z, +p.yaw.toFixed(3), +p.pitch.toFixed(3), !!p.crouching);

    for (const pk of room.pickups) {
      if (!pk.active) continue;
      const d = Math.hypot(p.x - pk.x, p.y + 0.9 - pk.y, p.z - pk.z);
      if (d < 1.55) {
        let used = false;
        if (pk.type === 'health' && p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + pk.value);
          used = true;
        } else if (pk.type === 'shield' && p.shield < p.maxShield) {
          p.shield = Math.min(p.maxShield, p.shield + pk.value);
          used = true;
        }
        if (used) {
          pk.active = false;
          pk.respawnAt = now + pk.respawnTime * 1000;
          if (p.ws) {
            send(p.ws, {
              type: 'pickup',
              pickupId: pk.id,
              kind: pk.type,
              hp: p.hp,
              shield: p.shield,
            });
          }
        }
      }
    }
  }

  for (const rc of activeRooms) {
    const room = roomStates.get(rc);
    if (!room) continue;
    for (const pk of room.pickups) {
      if (!pk.active && now >= pk.respawnAt) {
        pk.active = true;
      }
    }
  }

  for (let i = supplyDrops.length - 1; i >= 0; i--) {
    const sd = supplyDrops[i];
    if (!activeRooms.has(sd.roomCode || 'PUBLIC')) continue;
    if (now >= sd.expiresAt) {
      supplyDrops.splice(i, 1);
      continue;
    }
    if (sd.y > sd.landingY) {
      sd.y = Math.max(sd.landingY, sd.y - 7.5 * dt);
      continue;
    }
    let collector = null;
    for (const p of players.values()) {
      if (!p.alive || (p.roomCode || 'PUBLIC') !== sd.roomCode) continue;
      if (Math.hypot(p.x - sd.x, p.y - sd.landingY, p.z - sd.z) <= 2.2) {
        collector = p;
        break;
      }
    }
    if (collector) {
      collector.hp = collector.maxHp;
      collector.shield = collector.maxShield;
      collector.overdriveUntil = now + 12000;
      refillPlayerAmmo(collector);
      collector.equip = {
        frag: EQUIPMENT.frag.startCount,
        smoke: EQUIPMENT.smoke.startCount,
        flash: EQUIPMENT.flash.startCount,
      };
      if (collector.ws) {
        send(collector.ws, {
          type: 'supply_collected',
          hp: collector.hp,
          shield: collector.shield,
          equip: collector.equip,
          overdriveSec: 12,
        });
      }
      broadcast(
        { type: 'supply_event', kind: 'collected', by: collector.name, id: sd.id },
        null,
        sd.roomCode
      );
      supplyDrops.splice(i, 1);
    }
  }

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    const prRoom = pr.roomCode || 'PUBLIC';
    if (!activeRooms.has(prRoom)) continue;
    const prMapId = getRoomState(prRoom).mapId;
    if (now - pr.bornAt > 5000) {
      projectiles.splice(i, 1);
      continue;
    }
    const prevX = pr.x;
    const prevY = pr.y;
    const prevZ = pr.z;
    pr.vy -= pr.gravity * dt;
    const nextX = prevX + pr.vx * dt;
    const nextY = prevY + pr.vy * dt;
    const nextZ = prevZ + pr.vz * dt;

    const segX = nextX - prevX;
    const segY = nextY - prevY;
    const segZ = nextZ - prevZ;
    const segLen = Math.hypot(segX, segY, segZ) || 1e-6;
    const dx = segX / segLen;
    const dy = segY / segLen;
    const dz = segZ / segLen;

    let hitTarget = null;
    let bestT = segLen;
    for (const p of players.values()) {
      if (!p.alive || p.id === pr.ownerId || (p.roomCode || 'PUBLIC') !== prRoom) continue;
      const hit = raycastPlayerHitbox(prevX, prevY, prevZ, dx, dy, dz, p, bestT);
      if (hit) {
        bestT = hit.distance;
        hitTarget = p;
      }
    }

    const wallHit = raycastArena(prevX, prevY, prevZ, dx, dy, dz, bestT, prMapId);
    if (wallHit) {
      explodeProjectile(pr, wallHit.point, null);
      projectiles.splice(i, 1);
    } else if (hitTarget) {
      const pt = [prevX + dx * bestT, prevY + dy * bestT, prevZ + dz * bestT];
      explodeProjectile(pr, pt, hitTarget.id);
      projectiles.splice(i, 1);
    } else {
      pr.x = nextX;
      pr.y = nextY;
      pr.z = nextZ;
    }
  }

  for (let i = radarPings.length - 1; i >= 0; i--) {
    if (now >= radarPings[i].expiresAt) radarPings.splice(i, 1);
  }
  for (let i = smokeClouds.length - 1; i >= 0; i--) {
    if (now >= smokeClouds[i].expiresAt) smokeClouds.splice(i, 1);
  }

  for (let i = grenades.length - 1; i >= 0; i--) {
    const gr = grenades[i];
    const grRoom = gr.roomCode || 'PUBLIC';
    if (!activeRooms.has(grRoom)) continue;
    const grMapId = getRoomState(grRoom).mapId;
    gr.vy -= gr.gravity * dt;
    let nx = gr.x + gr.vx * dt;
    let ny = gr.y + gr.vy * dt;
    let nz = gr.z + gr.vz * dt;
    const floorY = getFloorHeightAt(nx, nz, gr.y + 0.5, grMapId) + 0.14;
    if (ny <= floorY) {
      ny = floorY;
      gr.vy = -gr.vy * 0.42;
      gr.vx *= 0.68;
      gr.vz *= 0.68;
    }
    const grSpd = Math.hypot(gr.vx, gr.vy, gr.vz);
    const wall =
      grSpd > 0.01
        ? raycastArena(gr.x, gr.y, gr.z, gr.vx / grSpd, gr.vy / grSpd, gr.vz / grSpd, grSpd * dt + 0.2, grMapId)
        : null;
    if (wall && wall.normal) {
      const dot = gr.vx * wall.normal[0] + gr.vy * wall.normal[1] + gr.vz * wall.normal[2];
      gr.vx = (gr.vx - 2 * dot * wall.normal[0]) * 0.55;
      gr.vy = (gr.vy - 2 * dot * wall.normal[1]) * 0.55;
      gr.vz = (gr.vz - 2 * dot * wall.normal[2]) * 0.55;
    } else {
      const arenaHalfNow = getArenaHalf(grMapId);
      gr.x = Math.max(-arenaHalfNow + 0.5, Math.min(arenaHalfNow - 0.5, nx));
      gr.y = ny;
      gr.z = Math.max(-arenaHalfNow + 0.5, Math.min(arenaHalfNow - 0.5, nz));
    }

    if (now >= gr.detonateAt) {
      const owner = players.get(gr.ownerId) || null;
      const pos = [gr.x, gr.y, gr.z];
      if (gr.kind === 'frag') {
        const cfg = EQUIPMENT.frag;
        broadcast({ type: 'explosion', position: pos, radius: cfg.splashRadius, ownerId: gr.ownerId, kind: 'frag' }, null, grRoom);
        for (const p of players.values()) {
          if (!p.alive || (p.roomCode || 'PUBLIC') !== grRoom || (owner && p.id !== owner.id && isSameTeam(owner, p))) continue;
          const d = Math.hypot(p.x - gr.x, p.y + 0.9 - gr.y, p.z - gr.z);
          if (d <= cfg.splashRadius) {
            const falloff = 1 - (d / cfg.splashRadius) * 0.72;
            const dmg = cfg.splashDamage * falloff * (p.id === gr.ownerId ? 0.5 : 1.0);
            const inv = 1 / Math.max(0.25, d);
            applyDamage(p, owner, dmg, 'body', 'frag', [
              (p.x - gr.x) * inv * cfg.knockback * falloff,
              3.5 * falloff,
              (p.z - gr.z) * inv * cfg.knockback * falloff,
            ], pos);
          }
        }
      } else if (gr.kind === 'smoke') {
        const cfg = EQUIPMENT.smoke;
        smokeClouds.push({
          id: gr.id,
          roomCode: grRoom,
          x: gr.x,
          y: gr.y,
          z: gr.z,
          radius: cfg.radius,
          expiresAt: now + cfg.durationSec * 1000,
        });
        broadcast({ type: 'smoke_deploy', position: pos, duration: cfg.durationSec, radius: cfg.radius }, null, grRoom);
      } else if (gr.kind === 'flash') {
        const cfg = EQUIPMENT.flash;
        broadcast({ type: 'flash_burst', position: pos, radius: cfg.radius }, null, grRoom);
        for (const p of players.values()) {
          if (!p.alive || !p.ws || (p.roomCode || 'PUBLIC') !== grRoom || (owner && p.id !== owner.id && isSameTeam(owner, p))) continue;
          const d = Math.hypot(p.x - gr.x, p.y + 1.2 - gr.y, p.z - gr.z);
          if (d <= cfg.radius) {
            const intensity = Math.max(0.25, 1 - d / cfg.radius);
            send(p.ws, { type: 'flashed', intensity, duration: cfg.blindDurationSec * intensity });
          }
        }
      }
      grenades.splice(i, 1);
    }
  }

  for (const rc of [...activeRooms]) {
    const room = roomStates.get(rc);
    if (!room || room.phase !== 'playing') continue;

    if (room.mode === 'domination') {
      for (const z of room.domZones) {
        let aCount = 0;
        let bCount = 0;
        for (const p of players.values()) {
          if (!p.alive || p.paused || (p.roomCode || 'PUBLIC') !== rc) continue;
          if (Math.hypot(p.x - z.x, p.z - z.z) <= z.radius) {
            if (p.team === 'alpha') aCount += 1;
            else if (p.team === 'bravo') bCount += 1;
          }
        }
        if (aCount > 0 && bCount === 0) {
          if (z.owner !== 'alpha') {
            z.capturingTeam = 'alpha';
            z.progress = Math.min(1, z.progress + dt * 0.35 * aCount);
            if (z.progress >= 1) {
              z.owner = 'alpha';
              z.progress = 0;
              z.capturingTeam = null;
            }
          }
        } else if (bCount > 0 && aCount === 0) {
          if (z.owner !== 'bravo') {
            z.capturingTeam = 'bravo';
            z.progress = Math.min(1, z.progress + dt * 0.35 * bCount);
            if (z.progress >= 1) {
              z.owner = 'bravo';
              z.progress = 0;
              z.capturingTeam = null;
            }
          }
        } else {
          z.capturingTeam = null;
        }
        if (z.owner) {
          room.teamScores[z.owner] = Math.min(100, room.teamScores[z.owner] + dt * 1.15);
        }
      }
      if (room.teamScores.alpha >= 100) {
        endMatch(rc, { id: 'alpha', name: 'ALPHA SQUAD' });
        continue;
      }
      if (room.teamScores.bravo >= 100) {
        endMatch(rc, { id: 'bravo', name: 'BRAVO SQUAD' });
        continue;
      }
    }

    if (room.mode === 'snd') {
      const snd = room.sndState;
      const bombSites = getMapData(room.mapId).bombSites;
      if (snd.roundResetAt > 0) {
        if (now >= snd.roundResetAt) {
          resetSndRound(room, true);
        }
      } else {
        const bomb = snd.bomb;
        if (bomb.state === 'idle') {
          let planter = null;
          let site = null;
          for (const p of players.values()) {
            if (!p.alive || p.paused || (p.roomCode || 'PUBLIC') !== rc || p.team !== 'alpha' || !p.bombHolding) continue;
            for (const s of bombSites) {
              if (Math.hypot(p.x - s.x, p.z - s.z) <= s.radius) {
                planter = p;
                site = s;
                break;
              }
            }
            if (planter) break;
          }
          if (planter && site) {
            bomb.siteId = site.id;
            bomb.progress = Math.min(1, bomb.progress + dt / 3.0);
            if (bomb.progress >= 1) {
              bomb.state = 'planted';
              bomb.x = planter.x;
              bomb.z = planter.z;
              bomb.fuseLeft = 35;
              bomb.progress = 0;
              broadcast({ type: 'bomb_event', event: 'planted', siteId: site.id, position: [bomb.x, 0.2, bomb.z] }, null, rc);
            }
          } else {
            bomb.progress = 0;
          }
        } else if (bomb.state === 'planted') {
          bomb.fuseLeft = Math.max(0, bomb.fuseLeft - dt);
          let defuser = null;
          for (const p of players.values()) {
            if (!p.alive || p.paused || (p.roomCode || 'PUBLIC') !== rc || p.team !== 'bravo' || !p.bombHolding) continue;
            if (Math.hypot(p.x - bomb.x, p.z - bomb.z) <= 3.4) {
              defuser = p;
              break;
            }
          }
          if (defuser) {
            bomb.progress = Math.min(1, bomb.progress + dt / 4.0);
            if (bomb.progress >= 1) {
              bomb.state = 'defused';
              bomb.progress = 0;
              broadcast({ type: 'bomb_event', event: 'defused', siteId: bomb.siteId }, null, rc);
              awardSndRound(room, 'bravo', 'BOMB DEFUSED');
            }
          } else {
            bomb.progress = 0;
          }
          if (bomb.state === 'planted' && bomb.fuseLeft <= 0) {
            bomb.state = 'exploded';
            broadcast({ type: 'explosion', position: [bomb.x, 0.6, bomb.z], radius: 12, ownerId: null, kind: 'bomb' }, null, rc);
            broadcast({ type: 'bomb_event', event: 'exploded', siteId: bomb.siteId }, null, rc);
            awardSndRound(room, 'alpha', 'TARGET DESTROYED');
          }
        }

        if (snd.roundResetAt === 0 && room.phase === 'playing') {
          let alphaTotal = 0;
          let alphaAlive = 0;
          let bravoTotal = 0;
          let bravoAlive = 0;
          for (const p of players.values()) {
            if ((p.roomCode || 'PUBLIC') !== rc) continue;
            if (p.team === 'alpha') {
              alphaTotal += 1;
              if (p.alive) alphaAlive += 1;
            } else if (p.team === 'bravo') {
              bravoTotal += 1;
              if (p.alive) bravoAlive += 1;
            }
          }
          if (bravoTotal > 0 && bravoAlive === 0) {
            awardSndRound(room, 'alpha', 'DEFENDERS ELIMINATED');
          } else if (alphaTotal > 0 && alphaAlive === 0 && bomb.state === 'idle') {
            awardSndRound(room, 'bravo', 'ATTACKERS ELIMINATED');
          }
        }
      }
    }
  }

  const allPlayers = [...players.values()];
  const humanRecipients = [];
  for (let i = 0; i < allPlayers.length; i++) {
    const r = allPlayers[i];
    if (r.ws && r.ws.readyState === 1) humanRecipients.push(r);
  }
  if (humanRecipients.length === 0) return;

  const roomSnapshots = new Map();
  const getRoomSnapshot = (rc) => {
    let snap = roomSnapshots.get(rc);
    if (snap) return snap;
    const room = getRoomState(rc);
    const snd = room.sndState;
    snap = {
      mode: room.mode,
      mapId: room.mapId,
      botDifficulty: room.botDifficulty,
      timeLeftCeil: Math.ceil(room.timeLeft),
      snd: {
        round: snd.round,
        banner: snd.banner,
        bomb: {
          state: snd.bomb.state,
          siteId: snd.bomb.siteId,
          x: +snd.bomb.x.toFixed(1),
          z: +snd.bomb.z.toFixed(1),
          fuseLeft: Math.ceil(snd.bomb.fuseLeft),
          progress: +snd.bomb.progress.toFixed(2),
        },
      },
      teamScores: {
        alpha: Math.floor(room.teamScores.alpha),
        bravo: Math.floor(room.teamScores.bravo),
      },
      domZones: room.domZones.map((z) => ({
        id: z.id,
        x: z.x,
        z: z.z,
        owner: z.owner,
        progress: +z.progress.toFixed(2),
      })),
      pickups: room.pickups.map((pk) => ({ id: pk.id, active: pk.active })),
    };
    roomSnapshots.set(rc, snap);
    return snap;
  };

  const playerSnaps = new Array(allPlayers.length);
  const rosterSnaps = new Array(allPlayers.length);
  const roomUav = new Map();
  const roomBotCounts = new Map();
  for (let i = 0; i < allPlayers.length; i++) {
    const p = allPlayers[i];
    if (!p.isBot && p.reloadingWeapon && p.reloadingUntil > 0 && now >= p.reloadingUntil) {
      const rw = applyAttachments(WEAPONS[p.reloadingWeapon] || WEAPONS.pulse, p.attachments || {});
      if (!p.ammo || !p.reserveAmmo) refillPlayerAmmo(p);
      const cur = Math.max(0, p.ammo[rw.id] ?? 0);
      const res = Math.max(0, p.reserveAmmo[rw.id] ?? 0);
      const take = Math.min(Math.max(0, rw.magSize - cur), res);
      p.ammo[rw.id] = cur + take;
      p.reserveAmmo[rw.id] = res - take;
      p.reloadingUntil = 0;
      p.reloadingWeapon = null;
      if (p.ws) {
        send(p.ws, { type: 'ammo_sync', weapon: rw.id, ammo: p.ammo[rw.id], reserve: p.reserveAmmo[rw.id] });
      }
    }
    const rc = p.roomCode || 'PUBLIC';
    if (p.isBot) roomBotCounts.set(rc, (roomBotCounts.get(rc) || 0) + 1);
    if ((p.uavActiveUntil || 0) > now) {
      let u = roomUav.get(rc);
      if (!u) {
        u = { alpha: false, bravo: false, ids: new Set() };
        roomUav.set(rc, u);
      }
      u.ids.add(p.id);
      if (p.team === 'alpha') u.alpha = true;
      else if (p.team === 'bravo') u.bravo = true;
    }
    const snap = {
      id: p.id,
      name: p.name,
      color: p.color,
      skinId: p.skinId || 'standard',
      camoId: p.camoId || 'matte_black',
      team: p.team,
      isBot: p.isBot,
      x: +p.x.toFixed(2),
      y: +p.y.toFixed(2),
      z: +p.z.toFixed(2),
      yaw: +p.yaw.toFixed(2),
      hp: Math.round(p.hp),
      shield: Math.round(p.shield),
      alive: p.alive,
      crouching: !!p.crouching,
      stance: p.stance || 'stand',
      grounded: !!p.grounded,
      weapon: p.weapon,
      reloading: p.isBot ? (p.ai?.reloadUntil || 0) > now : (p.reloadingUntil || 0) > now,
      kills: p.kills,
      deaths: p.deaths,
    };
    if (p.characterId && p.characterId !== 'vanguard') snap.characterId = p.characterId;
    if ((p.overdriveUntil || 0) > now) snap.overdrive = true;
    if (Math.abs(p.pitch || 0) > 0.01) snap.pitch = +p.pitch.toFixed(2);
    if (Math.abs(p.lean || 0) > 0.01) snap.lean = +p.lean.toFixed(2);
    if (p.maxHp !== 100) snap.maxHp = p.maxHp;
    if (p.maxShield !== 50) snap.maxShield = p.maxShield;
    playerSnaps[i] = snap;
    rosterSnaps[i] = {
      id: p.id,
      name: p.name,
      color: p.color,
      team: p.team,
      isBot: p.isBot,
      alive: p.alive,
      kills: p.kills,
      deaths: p.deaths,
    };
  }

  const grenadeSnaps = grenades.map((gr) => ({
    roomCode: gr.roomCode || 'PUBLIC',
    rawX: gr.x,
    rawZ: gr.z,
    dto: { id: gr.id, kind: gr.kind, x: +gr.x.toFixed(2), y: +gr.y.toFixed(2), z: +gr.z.toFixed(2) },
  }));
  const projSnaps = projectiles.map((pr) => ({
    roomCode: pr.roomCode || 'PUBLIC',
    rawX: pr.x,
    rawZ: pr.z,
    dto: { id: pr.id, x: +pr.x.toFixed(2), y: +pr.y.toFixed(2), z: +pr.z.toFixed(2) },
  }));
  const supplySnaps = supplyDrops.map((sd) => ({
    roomCode: sd.roomCode,
    dto: {
      id: sd.id,
      x: +sd.x.toFixed(2),
      y: +sd.y.toFixed(2),
      landingY: +sd.landingY.toFixed(2),
      z: +sd.z.toFixed(2),
      landed: sd.y <= sd.landingY + 0.05,
    },
  }));

  for (let rIdx = 0; rIdx < humanRecipients.length; rIdx++) {
    const recipient = humanRecipients[rIdx];
    const rc = recipient.roomCode || 'PUBLIC';
    const roomSnap = getRoomSnapshot(rc);
    const uEntry = roomUav.get(rc);
    const hasTeamUav = !!(
      uEntry &&
      (uEntry.ids.has(recipient.id) ||
        (roomSnap.mode !== 'ffa' && ((recipient.team === 'alpha' && uEntry.alpha) || (recipient.team === 'bravo' && uEntry.bravo))))
    );

    const activeRadarPings = [];
    for (let i = 0; i < radarPings.length; i++) {
      const rp = radarPings[i];
      if ((rp.roomCode || 'PUBLIC') === rc) {
        activeRadarPings.push({ id: rp.id, x: rp.x, z: rp.z, team: rp.team });
      }
    }

    const visiblePlayers = [];
    const roomRoster = [];
    let rosterSig = '';
    for (let i = 0; i < allPlayers.length; i++) {
      const p = allPlayers[i];
      if ((p.roomCode || 'PUBLIC') !== rc) continue;
      const rs = rosterSnaps[i];
      roomRoster.push(rs);
      rosterSig += `${rs.id}:${rs.team || ''}:${rs.alive ? 1 : 0}:${rs.kills}:${rs.deaths}|`;
      const sameTeamOrSelf = p.id === recipient.id || isSameTeam(recipient, p);
      if (hasTeamUav && p.alive && !sameTeamOrSelf) {
        activeRadarPings.push({ id: p.id, x: +p.x.toFixed(1), z: +p.z.toFixed(1), team: p.team });
      }
      if (sameTeamOrSelf) {
        visiblePlayers.push(playerSnaps[i]);
      } else {
        const dx = p.x - recipient.x;
        const dz = p.z - recipient.z;
        if (dx * dx + dz * dz <= PLAYER_INTEREST_RADIUS_SQ) {
          visiblePlayers.push(playerSnaps[i]);
        }
      }
    }

    const visibleGrenades = [];
    for (let i = 0; i < grenadeSnaps.length; i++) {
      const g = grenadeSnaps[i];
      if (g.roomCode !== rc) continue;
      const dx = g.rawX - recipient.x;
      const dz = g.rawZ - recipient.z;
      if (dx * dx + dz * dz <= ENTITY_INTEREST_RADIUS_SQ) visibleGrenades.push(g.dto);
    }

    const visibleProjectiles = [];
    for (let i = 0; i < projSnaps.length; i++) {
      const pr = projSnaps[i];
      if (pr.roomCode !== rc) continue;
      const dx = pr.rawX - recipient.x;
      const dz = pr.rawZ - recipient.z;
      if (dx * dx + dz * dz <= ENTITY_INTEREST_RADIUS_SQ) visibleProjectiles.push(pr.dto);
    }

    const visibleSupplies = [];
    for (let i = 0; i < supplySnaps.length; i++) {
      if (supplySnaps[i].roomCode === rc) visibleSupplies.push(supplySnaps[i].dto);
    }

    const includeRoster =
      rosterSig !== recipient._lastRosterSig ||
      now - (recipient._lastRosterSentAt || 0) >= ROSTER_HEARTBEAT_MS;
    if (includeRoster) {
      recipient._lastRosterSig = rosterSig;
      recipient._lastRosterSentAt = now;
    }

    const statePayload = {
      type: 'state',
      t: now,
      mode: roomSnap.mode,
      teamScores: roomSnap.teamScores,
      timeLeft: roomSnap.timeLeftCeil,
      botCount: roomBotCounts.get(rc) || 0,
      botDifficulty: roomSnap.botDifficulty,
      mapId: roomSnap.mapId,
      players: visiblePlayers,
      pickups: roomSnap.pickups,
    };
    if (includeRoster) statePayload.roster = roomRoster;
    if (roomSnap.snd) statePayload.snd = roomSnap.snd;
    if (roomSnap.domZones && roomSnap.domZones.length > 0) statePayload.domZones = roomSnap.domZones;
    if (activeRadarPings.length > 0) statePayload.radarPings = activeRadarPings;
    if (hasTeamUav) statePayload.uavActive = true;
    if (visibleGrenades.length > 0) statePayload.grenades = visibleGrenades;
    if (visibleProjectiles.length > 0) statePayload.projectiles = visibleProjectiles;
    if (visibleSupplies.length > 0) statePayload.supplyDrops = visibleSupplies;

    send(recipient.ws, statePayload);
  }
}, TICK_MS);

const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });

wss.on('connection', (ws, req) => {
  const colorIdx = players.size;
  const player = createPlayer({ ws, name: `PILOT-${nextId}`, colorIndex: colorIdx });
  player.clientIp = getClientIp(req);
  const initialRoom = getRoomState(player.roomCode || 'PUBLIC');

  send(ws, {
    type: 'welcome',
    id: player.id,
    name: player.name,
    color: player.color,
    characterId: player.characterId,
    maxHp: player.maxHp,
    maxShield: player.maxShield,
    spawn: { x: player.x, y: player.y, z: player.z, yaw: player.yaw },
    maxKills: MAX_KILLS,
    botCount: initialRoom.botCount,
    botDifficulty: initialRoom.botDifficulty,
    mapId: initialRoom.mapId,
    brokenDestructibles: [...getRoomDestructibles(player.roomCode || 'PUBLIC').broken],
  });

  ws.on('message', (raw, isBinary) => {
    let msg;
    if (isBinary) {
      msg = decodeMovePacket(raw);
      if (!msg) return;
      player.usesBinary = true;
    } else {
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
    }

    if (msg.type === 'quickplay_join') {
      if (!checkBetaRateLimit('qp:' + player.id, 10, 30_000)) {
        send(ws, { type: 'matchmaking_status', state: 'failed', error: 'Rate limit exceeded' });
        return;
      }
      send(ws, { type: 'matchmaking_status', state: 'searching' });
      const res = matchmaker.enqueue(player.id, {
        mode: typeof msg.mode === 'string' ? msg.mode : 'tdm',
        preferredMap: typeof msg.mapId === 'string' && MAP_ORDER.includes(msg.mapId) ? msg.mapId : null,
      });
      if (!res.ok) {
        send(ws, { type: 'matchmaking_status', state: res.state, error: res.error || 'Matchmaking unavailable' });
        return;
      }
      send(ws, {
        type: 'matchmaking_status',
        state: 'match_found',
        roomCode: res.roomCode,
        mode: res.mode,
        mapId: res.mapId,
      });
      send(ws, {
        type: 'matchmaking_status',
        state: 'joining',
        roomCode: res.roomCode,
        mode: res.mode,
        mapId: res.mapId,
      });
      return;
    }

    if (msg.type === 'quickplay_cancel') {
      const res = matchmaker.cancel(player.id);
      send(ws, { type: 'matchmaking_status', state: res.state });
      return;
    }

    if (msg.type === 'join') {
      matchmaker.removePlayer(player.id);
      const prevRoom = player.roomCode || 'PUBLIC';
      const nextRoom = typeof msg.roomCode === 'string' ? sanitizeRoomCode(msg.roomCode) : prevRoom;

      const reqName = typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim().slice(0, 16) : '';
      const effectiveName = reqName || player.name || '';
      let authLoginRes = null;
      let authNormalizedKey = effectiveName ? profileStore.normalizeCallsign(effectiveName) : null;
      if (authNormalizedKey && profileStore.isPinProtected(authNormalizedKey)) {
        const clientIp = player.clientIp || 'unknown';
        if (isAuthRateLimited(clientIp, authNormalizedKey)) {
          player.paused = true;
          send(ws, {
            type: 'join_rejected',
            reason: 'Too many authentication attempts',
            code: 'AUTH_RATE_LIMITED',
            roomCode: nextRoom,
          });
          send(ws, { type: 'matchmaking_status', state: 'failed', error: 'Too many authentication attempts' });
          return;
        }
        const tokenValid = verifyWsAuthToken(msg.authToken, authNormalizedKey);
        const alreadyAuthed = player.authenticatedCallsign === authNormalizedKey;
        if (tokenValid || alreadyAuthed) {
          const pub = profileStore.getPublic(authNormalizedKey);
          authLoginRes = pub ? { ok: true, profile: pub } : { ok: false, error: 'Profile unavailable' };
        } else if (typeof msg.pin === 'string' && msg.pin.length > 0) {
          authLoginRes = profileStore.loginOrCreate(authNormalizedKey, msg.pin);
        } else {
          authLoginRes = { ok: false, error: 'Authentication required for this callsign' };
        }
        if (!authLoginRes || !authLoginRes.ok) {
          recordAuthFailure(clientIp, authNormalizedKey);
          player.paused = true;
          send(ws, {
            type: 'join_rejected',
            reason: 'Authentication required for this callsign',
            code: 'AUTH_REQUIRED',
            roomCode: nextRoom,
          });
          send(ws, { type: 'matchmaking_status', state: 'failed', error: 'Authentication required for this callsign' });
          return;
        }
      } else if (reqName) {
        authLoginRes = profileStore.loginOrCreate(reqName);
      }

      if (!matchmaker.hasCapacity(nextRoom, player.id)) {
        send(ws, { type: 'join_rejected', reason: 'Room is full', roomCode: nextRoom });
        send(ws, { type: 'matchmaking_status', state: 'failed', error: 'Room is full' });
        return;
      }
      player.paused = false;
      const switchedRoom = prevRoom !== nextRoom;
      if (switchedRoom) {
        roomStates.get(prevRoom)?.matchVotes.delete(player.id);
        player.roomCode = nextRoom;
        player._lastRosterSig = '';
        player._lastRosterSentAt = 0;
        cleanupRoomBotsIfEmpty(prevRoom);
      }

      let otherHumansInRoom = 0;
      for (const other of players.values()) {
        if (!other.isBot && other.id !== player.id && (other.roomCode || 'PUBLIC') === nextRoom && !other.paused) {
          otherHumansInRoom += 1;
        }
      }

      const room = getRoomState(nextRoom);
      let shouldResetRoom = false;
      if (otherHumansInRoom === 0) {
        if (typeof msg.mapId === 'string') {
          if (switchRoomMap(room, msg.mapId)) {
            shouldResetRoom = true;
          }
        }
        if (typeof msg.mode === 'string' && ['tdm', 'ffa', 'domination', 'snd'].includes(msg.mode)) {
          if (room.mode !== msg.mode) {
            room.mode = msg.mode;
            shouldResetRoom = true;
          }
        }
        if (typeof msg.botDifficulty === 'string') {
          room.botDifficulty = normalizeBotDifficulty(msg.botDifficulty);
        }
      }
      if (msg.attachments && typeof msg.attachments === 'object') {
        player.attachments = msg.attachments;
        refillPlayerAmmo(player);
      }
      if (reqName || (authLoginRes && authLoginRes.ok)) {
        if (reqName) player.name = reqName;
        if (authLoginRes && authLoginRes.ok) {
          player.authenticatedCallsign = authNormalizedKey;
          if (player.ws) {
            const lvl = authLoginRes.profile.level || 1;
            const reqSkin = msg.skinId || authLoginRes.profile.skinId || 'standard';
            const reqCamo = msg.camoId || authLoginRes.profile.camoId || 'matte_black';
            player.skinId = resolveCosmetic(OPERATOR_SKINS, 'standard', reqSkin, lvl).id;
            player.camoId = resolveCosmetic(WEAPON_CAMOS, 'matte_black', reqCamo, lvl).id;
            const synced = profileStore.setCosmetics(player.name, { skinId: player.skinId, camoId: player.camoId }) || authLoginRes.profile;
            send(player.ws, { type: 'profile_update', profile: synced });
          }
        }
      }
      if (switchedRoom) {
        player.team = pickBalancedTeam(nextRoom, player.id);
      }
      if (typeof msg.characterId === 'string') {
        applyCharacterToPlayer(player, msg.characterId);
      }
      if (shouldResetRoom) {
        resetMatch(nextRoom);
      } else if (switchedRoom || typeof msg.characterId === 'string') {
        respawnPlayer(player);
      }
      if (typeof msg.botCount === 'number' && otherHumansInRoom === 0) {
        syncBotCount(msg.botCount, nextRoom);
      }
    } else if (msg.type === 'set_paused') {
      player.paused = !!msg.paused;
    } else if (msg.type === 'bomb_interact') {
      player.bombHolding = !!msg.holding;
    } else if (msg.type === 'throw_grenade' && player.alive && getRoomState(player.roomCode).phase === 'playing') {
      const cfg = EQUIPMENT[msg.kind];
      const nowMs = Date.now();
      if (
        cfg &&
        player.equip &&
        player.equip[cfg.id] > 0 &&
        nowMs - (player.lastGrenadeAt || 0) >= 400 &&
        Array.isArray(msg.origin) &&
        Array.isArray(msg.dir)
      ) {
        player.equip[cfg.id] -= 1;
        player.lastGrenadeAt = nowMs;
        const dlen = Math.hypot(msg.dir[0], msg.dir[1], msg.dir[2]) || 1;
        const cooked = Math.max(0, Math.min(cfg.fuseSec - 0.15, Number(msg.cookedSec) || 0));
        grenades.push({
          id: `g_${nextGrenadeId++}`,
          kind: cfg.id,
          ownerId: player.id,
          roomCode: player.roomCode || 'PUBLIC',
          x: player.x,
          y: player.y + 1.4,
          z: player.z,
          vx: (msg.dir[0] / dlen) * cfg.throwSpeed,
          vy: (msg.dir[1] / dlen) * cfg.throwSpeed + 3.8,
          vz: (msg.dir[2] / dlen) * cfg.throwSpeed,
          gravity: cfg.gravity,
          detonateAt: nowMs + (cfg.fuseSec - cooked) * 1000,
        });
      }
    } else if (msg.type === 'vote_map' && getRoomState(player.roomCode).phase === 'ended') {
      const room = getRoomState(player.roomCode);
      const voted = normalizeMapId(msg.mapId);
      room.matchVotes.set(player.id, voted);
      broadcast({ type: 'map_votes', tally: buildVoteSummary(room) }, null, room.roomCode);
    } else if (msg.type === 'restart_match') {
      player.paused = false;
      resetMatch(player.roomCode || 'PUBLIC');
    } else if (msg.type === 'set_bots' && typeof msg.botCount === 'number') {
      syncBotCount(msg.botCount, player.roomCode || 'PUBLIC');
    } else if (msg.type === 'set_bot_difficulty' && typeof msg.difficulty === 'string') {
      getRoomState(player.roomCode).botDifficulty = normalizeBotDifficulty(msg.difficulty);
    } else if (msg.type === 'activate_uav' && player.alive && getRoomState(player.roomCode).phase === 'playing') {
      if (player.uavReady) {
        player.uavReady = false;
        player.uavActiveUntil = Date.now() + 15000;
        broadcast(
          { type: 'uav_event', by: player.name, team: player.team, durationSec: 15 },
          null,
          player.roomCode || 'PUBLIC'
        );
      }
    } else if (msg.type === 'activate_supply_drop' && player.alive && getRoomState(player.roomCode).phase === 'playing') {
      if (player.supplyReady) {
        player.supplyReady = false;
        const dropRoom = player.roomCode || 'PUBLIC';
        const dropMapId = getRoomState(dropRoom).mapId;
        const limit = getArenaHalf(dropMapId) - 2.2;
        const dropX = Math.max(-limit, Math.min(limit, player.x - Math.sin(player.yaw) * 3.0));
        const dropZ = Math.max(-limit, Math.min(limit, player.z - Math.cos(player.yaw) * 3.0));
        const landingY = getFloorHeightAt(dropX, dropZ, player.y + 4, dropMapId);
        const sd = {
          id: `sd_${nextSupplyId++}`,
          roomCode: player.roomCode || 'PUBLIC',
          ownerId: player.id,
          x: dropX,
          y: Math.max(18, landingY + 18),
          landingY,
          z: dropZ,
          expiresAt: Date.now() + 45000,
        };
        supplyDrops.push(sd);
        broadcast(
          { type: 'supply_event', kind: 'called', by: player.name, id: sd.id, x: +sd.x.toFixed(2), landingY: +sd.landingY.toFixed(2), z: +sd.z.toFixed(2) },
          null,
          sd.roomCode
        );
      }
    } else if (msg.type === 'set_cosmetics') {
      const normalizedSelf = profileStore.normalizeCallsign(player.name);
      if (profileStore.isPinProtected(normalizedSelf) && player.authenticatedCallsign !== normalizedSelf) {
        return;
      }
      const prof = profileStore.getPublic(player.name);
      const lvl = prof ? prof.level : 1;
      if (typeof msg.skinId === 'string') {
        player.skinId = resolveCosmetic(OPERATOR_SKINS, 'standard', msg.skinId, lvl).id;
      }
      if (typeof msg.camoId === 'string') {
        player.camoId = resolveCosmetic(WEAPON_CAMOS, 'matte_black', msg.camoId, lvl).id;
      }
      const updated = profileStore.setCosmetics(player.name, { skinId: player.skinId, camoId: player.camoId });
      if (updated && player.ws) send(player.ws, { type: 'profile_update', profile: updated });
    } else if (msg.type === 'reload' && player.alive && getRoomState(player.roomCode).phase === 'playing') {
      const baseWeapon = WEAPONS[msg.weapon] || WEAPONS[player.weapon] || WEAPONS.pulse;
      const weapon = applyAttachments(baseWeapon, player.attachments || {});
      const nowMs = Date.now();
      if (nowMs >= (player.reloadingUntil || 0)) {
        if (!player.ammo || !player.reserveAmmo) refillPlayerAmmo(player);
        const cur = Math.max(0, player.ammo[weapon.id] ?? 0);
        const res = Math.max(0, player.reserveAmmo[weapon.id] ?? 0);
        if (cur < weapon.magSize && res > 0) {
          player.reloadingUntil = nowMs + Math.round(weapon.reloadTime * 1000 * 0.85);
          player.reloadingWeapon = weapon.id;
        } else if (player.ws) {
          send(player.ws, { type: 'ammo_sync', weapon: weapon.id, ammo: cur, reserve: res });
        }
      }
    } else if (msg.type === 'cancel_reload') {
      if (player.reloadingWeapon || (player.reloadingUntil || 0) > 0) {
        const wid = player.reloadingWeapon || player.weapon || 'pulse';
        player.reloadingUntil = 0;
        player.reloadingWeapon = null;
        if (player.ws && player.ammo && player.reserveAmmo) {
          send(player.ws, { type: 'ammo_sync', weapon: wid, ammo: player.ammo[wid] ?? 0, reserve: player.reserveAmmo[wid] ?? 0 });
        }
      }
    } else if (msg.type === 'pickup_interact') {
      const reqId = typeof msg.pickupId === 'string' ? msg.pickupId.slice(0, 48) : null;
      tryCollectAmmoPickup(player, reqId);
    } else if (msg.type === 'move' && player.alive) {
      const limit = getArenaHalf(getRoomState(player.roomCode).mapId) - PLAYER_RADIUS;
      const nx = Math.max(-limit, Math.min(limit, Number(msg.x) || 0));
      const ny = Math.max(0, Math.min(25, Number(msg.y) || 0));
      const nz = Math.max(-limit, Math.min(limit, Number(msg.z) || 0));
      if (typeof msg.seq === 'number') {
        player.lastMoveSeq = msg.seq >>> 0;
      }

      const nowMs = Date.now();
      const moveDt = Math.max(0.02, Math.min(0.6, (nowMs - (player.lastMoveAt || nowMs)) / 1000));
      const char = getCharacter(player.characterId);
      const overdriveSpeed = (player.overdriveUntil || 0) > nowMs ? 1.18 : 1.0;
      const maxAllowedDist = (char.moveSpeed * 2.2 * overdriveSpeed + 16) * moveDt + 2.5;
      const movedDist = Math.hypot(nx - player.x, ny - player.y, nz - player.z);
      player.lastMoveAt = nowMs;

      if (movedDist > maxAllowedDist) {
        player.cheatStrikes = (player.cheatStrikes || 0) + 1;
        if (player.usesBinary && ws.readyState === 1) {
          ws.send(Buffer.from(encodeReconcilePacket({ ackSeq: player.lastMoveSeq, x: player.x, y: player.y, z: player.z })));
        } else {
          send(ws, { type: 'reconcile', ackSeq: player.lastMoveSeq, x: player.x, y: player.y, z: player.z });
        }
      } else {
        player.x = nx;
        player.y = ny;
        player.z = nz;
      }
      const nextYaw = Number(msg.yaw) || 0;
      const yawDt = Math.max(16, nowMs - (player.prevYawAt || nowMs));
      let yawDelta = Math.abs(nextYaw - (player.prevYaw || nextYaw));
      while (yawDelta > Math.PI) yawDelta = Math.abs(yawDelta - Math.PI * 2);
      if (yawDelta > 2.35 && yawDt <= 60) {
        player.aimSnapStrikes = (player.aimSnapStrikes || 0) + 1;
      } else {
        player.aimSnapStrikes = Math.max(0, (player.aimSnapStrikes || 0) - 0.1);
      }
      player.prevYaw = nextYaw;
      player.prevYawAt = nowMs;
      player.yaw = nextYaw;
      player.pitch = Math.max(-1.56, Math.min(1.56, Number(msg.pitch) || 0));
      player.crouching = !!msg.crouching;
      if (typeof msg.stance === 'string') player.stance = msg.stance;
      if (typeof msg.lean === 'number') player.lean = Math.max(-1, Math.min(1, msg.lean));
      if (typeof msg.grounded === 'boolean') player.grounded = msg.grounded;
      if (WEAPON_ORDER.includes(msg.weapon)) {
        player.weapon = msg.weapon;
      }
    } else if (msg.type === 'fire') {
      if (Array.isArray(msg.origin) && Array.isArray(msg.dir)) {
        handleFire(player, msg.origin, msg.dir, msg.weapon, msg.latencyMs || 0);
      }
    } else if (msg.type === 'ping') {
      send(ws, { type: 'pong', t: msg.t });
    }
  });

  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('close', () => {
    matchmaker.removePlayer(player.id);
    const leavingRoom = player.roomCode || 'PUBLIC';
    roomStates.get(leavingRoom)?.matchVotes.delete(player.id);
    players.delete(player.id);
    cleanupRoomBotsIfEmpty(leavingRoom);
  });
});

const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {}
  }
}, 30000);

function shutdownGracefully() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(tickTimer);
  clearInterval(heartbeatTimer);
  profileStore.beginShutdown();
  const forceTimer = setTimeout(() => process.exit(1), 5000);
  forceTimer.unref();
  wss.close(() => {
    server.close(async () => {
      const closeRes = await profileStore.close();
      clearTimeout(forceTimer);
      process.exit(closeRes.ok ? 0 : 1);
    });
  });
}

process.on('SIGTERM', shutdownGracefully);
process.on('SIGINT', shutdownGracefully);

try {
  await profileStore.init();
} catch (err) {
  console.error('[server] Failed to initialize profile storage; refusing to start.');
  process.exit(1);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SECTOR ZERO PvP server running at http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  LAN / Mobile URL: http://${net.address}:${PORT}`);
      }
    }
  }
});
