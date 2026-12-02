import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  WEAPONS,
  WEAPON_ORDER,
  computeDamageWithFalloff,
  sampleDiscSpread,
} from '../shared/weapons.js';
import {
  ARENA_HALF,
  PLAYER_EYE_HEIGHT,
  PLAYER_RADIUS,
  JUMP_PADS,
  PICKUP_SPAWNS,
  SPAWN_POINTS,
  raycastArena,
  raycastPlayerHitbox,
  resolvePlayerCollisions,
} from '../shared/arena.js';
import { CHARACTER_ORDER, getCharacter } from '../shared/characters.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// ---------------- Static HTTP Server ----------------
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath;

  if (urlPath === '/' || urlPath === '/index.html') {
    filePath = path.join(ROOT, 'public', 'index.html');
  } else if (urlPath.startsWith('/shared/')) {
    filePath = path.join(ROOT, urlPath.slice(1));
  } else if (urlPath.startsWith('/vendor/three/')) {
    filePath = path.join(ROOT, 'node_modules', 'three', urlPath.slice('/vendor/three/'.length));
  } else {
    filePath = path.join(ROOT, 'public', urlPath.slice(1));
  }

  // Prevent directory traversal outside ROOT
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------------- Authoritative PvP Game State ----------------
const MAX_KILLS = 15;
const MATCH_DURATION_SEC = 300;
const RESPAWN_TIME_SEC = 3.0;
const MAX_UNLAG_MS = 1000; // Source sv_maxunlag cap

const PLAYER_COLORS = [
  '#00f0ff', '#ff2a85', '#ffaa00', '#39ff14', '#a855f7', '#ff5722', '#38bdf8', '#facc15',
];

const BOT_NAMES = ['VEX-01', 'KRAKEN-9', 'NOVA-7', 'STRIKER-4'];

let nextId = 1;
let nextProjId = 1;

const players = new Map(); // id -> player state
const projectiles = [];
const pickups = PICKUP_SPAWNS.map((p) => ({
  ...p,
  active: true,
  respawnAt: 0,
}));

let matchState = {
  phase: 'playing', // 'playing' | 'ended'
  timeLeft: MATCH_DURATION_SEC,
  winnerId: null,
  winnerName: null,
  resetAt: 0,
  botCount: 2,
};

function pickSpawnPoint(excludeId) {
  let best = SPAWN_POINTS[0];
  let bestMinDist = -1;
  for (const sp of SPAWN_POINTS) {
    let minD = Infinity;
    for (const p of players.values()) {
      if (p.id === excludeId || !p.alive) continue;
      const dx = sp.x - p.x;
      const dz = sp.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < minD) minD = d;
    }
    // Slight randomness among far spawns
    const score = minD + Math.random() * 4;
    if (score > bestMinDist) {
      bestMinDist = score;
      best = sp;
    }
  }
  return best;
}

function createPlayer({ ws = null, name, isBot = false, colorIndex = 0, characterId = 'vanguard' }) {
  const id = `${isBot ? 'bot' : 'p'}_${nextId++}`;
  const sp = pickSpawnPoint(id);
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
    respawnAt: 0,
    lastDamagedAt: 0,
    weapon: char.defaultWeapon || 'pulse',
    kills: 0,
    deaths: 0,
    streak: 0,
    grounded: true,
    crouching: false,
    history: [], // { t, x, y, z, crouching } for lag compensation
    // Bot AI state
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
  const sp = pickSpawnPoint(p.id);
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
  p.respawnAt = 0;
  p.history = [];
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

function syncBotCount(desired) {
  const clamped = Math.max(0, Math.min(4, desired | 0));
  matchState.botCount = clamped;
  const bots = [...players.values()].filter((p) => p.isBot);
  while (bots.length < clamped) {
    const idx = bots.length;
    const charId = CHARACTER_ORDER[(idx + 1) % CHARACTER_ORDER.length];
    const b = createPlayer({
      isBot: true,
      name: BOT_NAMES[idx % BOT_NAMES.length],
      colorIndex: idx + 1,
      characterId: charId,
    });
    bots.push(b);
  }
  while (bots.length > clamped) {
    const removed = bots.pop();
    players.delete(removed.id);
  }
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcast(obj, excludeId = null) {
  const msg = JSON.stringify(obj);
  for (const p of players.values()) {
    if (p.ws && p.ws.readyState === 1 && p.id !== excludeId) {
      p.ws.send(msg);
    }
  }
}

function getRewoundPosition(target, rewindTime) {
  const hist = target.history;
  if (!hist.length) return { x: target.x, y: target.y, z: target.z };
  if (rewindTime <= hist[0].t) return hist[0];
  for (let i = hist.length - 1; i >= 1; i--) {
    if (hist[i - 1].t <= rewindTime && rewindTime <= hist[i].t) {
      const span = Math.max(1, hist[i].t - hist[i - 1].t);
      const a = (rewindTime - hist[i - 1].t) / span;
      return {
        x: hist[i - 1].x + (hist[i].x - hist[i - 1].x) * a,
        y: hist[i - 1].y + (hist[i].y - hist[i - 1].y) * a,
        z: hist[i - 1].z + (hist[i].z - hist[i - 1].z) * a,
      };
    }
  }
  return { x: target.x, y: target.y, z: target.z };
}

function applyDamage(attacker, victim, amount, zone, weaponId, hitPoint, knockbackVec = null) {
  if (!victim.alive || matchState.phase !== 'playing') return;
  let dmg = Math.max(1, Math.round(amount));
  victim.lastDamagedAt = Date.now();
  const hadShield = victim.shield > 0;

  // Shield absorbs first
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
      attacker.kills += 1;
      attacker.streak += 1;
    }
  }

  // Notify attacker of hit confirmation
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

  // Notify victim of damage & directional indicator + knockback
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
    broadcast({
      type: 'kill',
      killerId: attacker ? attacker.id : null,
      killerName: attacker ? attacker.name : 'ARENA',
      victimId: victim.id,
      victimName: victim.name,
      weapon: weaponId,
      headshot: zone === 'head',
      position: [victim.x, victim.y + 1.0, victim.z],
    });

    if (attacker && attacker.kills >= MAX_KILLS) {
      endMatch(attacker);
    }
  }
}

function endMatch(winner) {
  matchState.phase = 'ended';
  matchState.winnerId = winner ? winner.id : null;
  matchState.winnerName = winner ? winner.name : 'DRAW';
  matchState.resetAt = Date.now() + 8000;
  broadcast({
    type: 'match_end',
    winnerId: matchState.winnerId,
    winnerName: matchState.winnerName,
    scoreboard: buildScoreboard(),
  });
}

function resetMatch() {
  matchState.phase = 'playing';
  matchState.timeLeft = MATCH_DURATION_SEC;
  matchState.winnerId = null;
  matchState.winnerName = null;
  projectiles.length = 0;
  for (const pk of pickups) {
    pk.active = true;
    pk.respawnAt = 0;
  }
  for (const p of players.values()) {
    p.kills = 0;
    p.deaths = 0;
    p.streak = 0;
    respawnPlayer(p);
  }
  broadcast({ type: 'match_reset' });
}

function buildScoreboard() {
  return [...players.values()]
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
  if (!shooter.alive || matchState.phase !== 'playing') return;
  const weapon = WEAPONS[weaponId] || WEAPONS.pulse;

  // Normalize direction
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
    broadcast({
      type: 'fx_shot',
      shooterId: shooter.id,
      weapon: weapon.id,
      origin,
      end: [origin[0] + dx * 3, origin[1] + dy * 3, origin[2] + dz * 3],
      isProjectile: true,
    });
    return;
  }

  // Hitscan with lag compensation + thin-cover penetration + near-miss whiz
  const arenaHit = raycastArena(origin[0], origin[1], origin[2], dx, dy, dz, weapon.range);
  const maxDist = arenaHit ? arenaHit.distance : weapon.range;

  const unlag = Math.max(0, Math.min(MAX_UNLAG_MS, clientLatencyMs || 0));
  const rewindTime = Date.now() - unlag;

  function findBestPlayerHit(ox, oy, oz, distLimit) {
    let hitFound = null;
    for (const target of players.values()) {
      if (target.id === shooter.id || !target.alive) continue;
      const pos = target.isBot ? target : getRewoundPosition(target, rewindTime);
      const hit = raycastPlayerHitbox(ox, oy, oz, dx, dy, dz, pos, distLimit, !!pos.crouching);
      if (hit && (!hitFound || hit.distance < hitFound.distance)) {
        hitFound = { target, distance: hit.distance, zone: hit.zone };
      }
    }
    return hitFound;
  }

  let bestHit = findBestPlayerHit(origin[0], origin[1], origin[2], maxDist);
  let penetrated = false;

  // Thin tactical cover penetration (e.g. 'cover' style walls <= 1.25m thick)
  if (!bestHit && arenaHit && arenaHit.box?.style === 'cover' && weapon.penetrationMult > 0) {
    const stepPast = arenaHit.distance + 1.35;
    const remRange = weapon.range - stepPast;
    if (remRange > 1.0) {
      const px = origin[0] + dx * stepPast;
      const py = origin[1] + dy * stepPast;
      const pz = origin[2] + dz * stepPast;
      const secondWall = raycastArena(px, py, pz, dx, dy, dz, remRange);
      const secondLimit = secondWall ? secondWall.distance : remRange;
      const penHit = findBestPlayerHit(px, py, pz, secondLimit);
      if (penHit) {
        bestHit = { target: penHit.target, distance: stepPast + penHit.distance, zone: penHit.zone };
        penetrated = true;
      }
    }
  }

  let endPoint;
  let hitNormal = null;
  let ricochet = false;

  if (bestHit) {
    endPoint = [
      origin[0] + dx * bestHit.distance,
      origin[1] + dy * bestHit.distance,
      origin[2] + dz * bestHit.distance,
    ];
    let dmg = computeDamageWithFalloff(weapon, bestHit.distance, bestHit.zone);
    if (penetrated) dmg = Math.max(1, Math.round(dmg * weapon.penetrationMult));
    applyDamage(shooter, bestHit.target, dmg, bestHit.zone, weapon.id, endPoint);
  } else if (arenaHit) {
    endPoint = arenaHit.point;
    hitNormal = arenaHit.normal;
    const dot = Math.abs(dx * hitNormal[0] + dy * hitNormal[1] + dz * hitNormal[2]);
    ricochet = dot < 0.34;
  } else {
    endPoint = [
      origin[0] + dx * weapon.range,
      origin[1] + dy * weapon.range,
      origin[2] + dz * weapon.range,
    ];
  }

  // Near-miss supersonic bullet whiz for players near the ray path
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
    ricochet,
    penetrated,
    hitPlayer: !!bestHit,
    headshot: bestHit?.zone === 'head',
    isProjectile: false,
  });
}

function explodeProjectile(proj, hitPos, directVictimId = null) {
  const weapon = WEAPONS[proj.weaponId] || WEAPONS.plasma;
  const attacker = players.get(proj.ownerId) || null;

  for (const target of players.values()) {
    if (!target.alive) continue;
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

  broadcast({
    type: 'fx_explosion',
    position: hitPos,
    radius: weapon.splashRadius,
  });
}

// ---------------- Bot AI Update (fps-shooter fair AI rules) ----------------
function updateBot(bot, dt, now) {
  const ai = bot.ai;

  // Find closest visible alive opponent
  let bestTarget = null;
  let bestDist = Infinity;
  let hasLOS = false;

  for (const other of players.values()) {
    if (other.id === bot.id || !other.alive) continue;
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
        dist - 0.5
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

  // Track reaction delay when acquiring a new target (0.38s human-like reaction)
  if (bestTarget && hasLOS) {
    if (ai.targetId !== bestTarget.id) {
      ai.targetId = bestTarget.id;
      ai.spottedAt = now;
      ai.shotsFiredAtTarget = 0;
    }
  } else {
    ai.targetId = null;
  }

  // Movement intent (scaled by character class speed)
  let moveX = 0;
  let moveZ = 0;
  const char = getCharacter(bot.characterId);
  const botSpeed = char.moveSpeed * 0.76;

  // Seek health pickup if low HP
  let seekPickup = null;
  if (bot.hp < 55) {
    let minPk = Infinity;
    for (const pk of pickups) {
      if (!pk.active) continue;
      const d = Math.hypot(pk.x - bot.x, pk.z - bot.z);
      if (d < minPk) {
        minPk = d;
        seekPickup = pk;
      }
    }
  }

  if (seekPickup) {
    const dx = seekPickup.x - bot.x;
    const dz = seekPickup.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    moveX = (dx / d) * botSpeed;
    moveZ = (dz / d) * botSpeed;
  } else if (bestTarget && hasLOS) {
    // Strafe and maintain ideal arena range (12–18m)
    if (now > ai.strafeFlipAt) {
      ai.strafeDir = -ai.strafeDir;
      ai.strafeFlipAt = now + 900 + Math.random() * 1100;
    }
    const dx = bestTarget.x - bot.x;
    const dz = bestTarget.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    const fwdX = dx / d;
    const fwdZ = dz / d;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let fwdFactor = 0;
    if (d > 17) fwdFactor = 0.75;
    else if (d < 9) fwdFactor = -0.65;

    moveX = (fwdX * fwdFactor + rightX * ai.strafeDir * 0.85) * botSpeed;
    moveZ = (fwdZ * fwdFactor + rightZ * ai.strafeDir * 0.85) * botSpeed;
  } else {
    // Roam toward waypoints / arena center
    if (!ai.waypoint || Math.hypot(ai.waypoint.x - bot.x, ai.waypoint.z - bot.z) < 2.5) {
      const sp = SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)];
      ai.waypoint = { x: sp.x * 0.65, z: sp.z * 0.65 };
    }
    const dx = ai.waypoint.x - bot.x;
    const dz = ai.waypoint.z - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    moveX = (dx / d) * botSpeed;
    moveZ = (dz / d) * botSpeed;
  }

  // Smooth horizontal velocity
  const accel = 1 - Math.exp(-8 * dt);
  bot.vx += (moveX - bot.vx) * accel;
  bot.vz += (moveZ - bot.vz) * accel;

  // Occasional tactical jump
  if (bot.grounded && now > ai.jumpAt && Math.random() < 0.025) {
    bot.vy = 8.4;
    bot.grounded = false;
    ai.jumpAt = now + 1800;
  }

  // Gravity & collision
  bot.vy -= 22.0 * dt;
  const nx = bot.x + bot.vx * dt;
  const ny = bot.y + bot.vy * dt;
  const nz = bot.z + bot.vz * dt;
  const res = resolvePlayerCollisions(nx, ny, nz, bot.vy);
  bot.x = res.x;
  bot.y = res.y;
  bot.z = res.z;
  bot.vy = res.vy;
  bot.grounded = res.grounded;

  // Jump pads
  for (const pad of JUMP_PADS) {
    if (Math.hypot(bot.x - pad.x, bot.z - pad.z) < pad.radius && bot.y < 1.2) {
      bot.vy = pad.boostY;
      bot.vx += pad.boostX;
      bot.vz += pad.boostZ;
      bot.grounded = false;
    }
  }

  // Aiming & weapon selection
  if (bestTarget) {
    const dx = bestTarget.x - bot.x;
    const dy = bestTarget.y + 1.25 - (bot.y + PLAYER_EYE_HEIGHT);
    const dz = bestTarget.z - bot.z;
    const horiz = Math.hypot(dx, dz) || 1;
    const targetYaw = Math.atan2(-dx, -dz);
    const targetPitch = Math.atan2(dy, horiz);

    // Smooth turn
    let diff = targetYaw - bot.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    bot.yaw += diff * (1 - Math.exp(-9 * dt));
    bot.pitch += (targetPitch - bot.pitch) * (1 - Math.exp(-9 * dt));

    // Pick weapon by distance
    if (bestDist > 26) bot.weapon = 'rail';
    else if (bestDist < 11) bot.weapon = 'plasma';
    else bot.weapon = 'pulse';

    // Shoot after reaction delay (0.38s), with deliberate early misses
    if (hasLOS && now - ai.spottedAt > 380 && now >= ai.nextShotAt) {
      const w = WEAPONS[bot.weapon];
      const intervalMs = (1000 / w.fireRate) * 1.45; // slightly slower than max human rof
      ai.nextShotAt = now + intervalMs;

      const earlyMiss = ai.shotsFiredAtTarget < 2 ? 0.085 : 0.032;
      const spread = sampleDiscSpread(earlyMiss);
      const yaw = bot.yaw + spread.x;
      const pitch = Math.max(-1.4, Math.min(1.4, bot.pitch + spread.y));
      const cp = Math.cos(pitch);
      const dir = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
      const origin = [bot.x, bot.y + PLAYER_EYE_HEIGHT, bot.z];
      handleFire(bot, origin, dir, bot.weapon, 0);
      ai.shotsFiredAtTarget += 1;
    }
  }
}

// ---------------- Simulation Loop (20 Hz authoritative tick) ----------------
const TICK_MS = 50;
let lastTick = Date.now();

syncBotCount(matchState.botCount);

setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - lastTick) / 1000, 0.1);
  lastTick = now;

  if (matchState.phase === 'ended') {
    if (now >= matchState.resetAt) {
      resetMatch();
    }
    return;
  }

  matchState.timeLeft = Math.max(0, matchState.timeLeft - dt);
  if (matchState.timeLeft <= 0) {
    const sb = buildScoreboard();
    const top = sb[0] ? players.get(sb[0].id) : null;
    endMatch(top);
    return;
  }

  // Update players & bots
  for (const p of players.values()) {
    if (!p.alive) {
      if (now >= p.respawnAt) respawnPlayer(p);
      continue;
    }

    if (p.isBot) {
      updateBot(p, dt, now);
    }

    // Chrono passive out-of-combat shield regeneration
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

    // Record lag-compensation history (keep last 1.2s)
    p.history.push({ t: now, x: p.x, y: p.y, z: p.z, crouching: !!p.crouching });
    while (p.history.length > 0 && now - p.history[0].t > 1200) {
      p.history.shift();
    }

    // Check pickups
    for (const pk of pickups) {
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

  // Respawn pickups
  for (const pk of pickups) {
    if (!pk.active && now >= pk.respawnAt) {
      pk.active = true;
    }
  }

  // Update plasma projectiles
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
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

    // Check player hit
    let hitTarget = null;
    let bestT = segLen;
    for (const p of players.values()) {
      if (!p.alive || p.id === pr.ownerId) continue;
      const hit = raycastPlayerHitbox(prevX, prevY, prevZ, dx, dy, dz, p, bestT);
      if (hit) {
        bestT = hit.distance;
        hitTarget = p;
      }
    }

    // Check arena hit
    const wallHit = raycastArena(prevX, prevY, prevZ, dx, dy, dz, bestT);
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

  // Broadcast snapshot
  const snapshot = {
    type: 'state',
    t: now,
    timeLeft: Math.ceil(matchState.timeLeft),
    botCount: matchState.botCount,
    players: [...players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      characterId: p.characterId,
      isBot: p.isBot,
      x: +p.x.toFixed(3),
      y: +p.y.toFixed(3),
      z: +p.z.toFixed(3),
      yaw: +p.yaw.toFixed(3),
      pitch: +p.pitch.toFixed(3),
      hp: Math.round(p.hp),
      maxHp: p.maxHp,
      shield: Math.round(p.shield),
      maxShield: p.maxShield,
      alive: p.alive,
      crouching: !!p.crouching,
      grounded: !!p.grounded,
      weapon: p.weapon,
      kills: p.kills,
      deaths: p.deaths,
    })),
    projectiles: projectiles.map((pr) => ({
      id: pr.id,
      x: +pr.x.toFixed(2),
      y: +pr.y.toFixed(2),
      z: +pr.z.toFixed(2),
    })),
    pickups: pickups.map((pk) => ({ id: pk.id, active: pk.active })),
  };
  broadcast(snapshot);
}, TICK_MS);

// ---------------- WebSocket Connections ----------------
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const colorIdx = players.size;
  const player = createPlayer({ ws, name: `PILOT-${nextId}`, colorIndex: colorIdx });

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
    botCount: matchState.botCount,
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'join') {
      if (typeof msg.name === 'string' && msg.name.trim()) {
        player.name = msg.name.trim().slice(0, 16);
      }
      if (typeof msg.characterId === 'string') {
        applyCharacterToPlayer(player, msg.characterId);
        respawnPlayer(player);
      }
      if (typeof msg.botCount === 'number') {
        syncBotCount(msg.botCount);
      }
    } else if (msg.type === 'restart_match') {
      resetMatch();
    } else if (msg.type === 'set_bots' && typeof msg.botCount === 'number') {
      syncBotCount(msg.botCount);
    } else if (msg.type === 'move' && player.alive) {
      // Clamp to arena bounds
      const limit = ARENA_HALF - PLAYER_RADIUS;
      player.x = Math.max(-limit, Math.min(limit, Number(msg.x) || 0));
      player.y = Math.max(0, Math.min(25, Number(msg.y) || 0));
      player.z = Math.max(-limit, Math.min(limit, Number(msg.z) || 0));
      player.yaw = Number(msg.yaw) || 0;
      player.pitch = Math.max(-1.56, Math.min(1.56, Number(msg.pitch) || 0));
      player.crouching = !!msg.crouching;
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

  ws.on('close', () => {
    players.delete(player.id);
  });
});

server.listen(PORT, () => {
  console.log(`SECTOR ZERO PvP server running at http://localhost:${PORT}`);
});
