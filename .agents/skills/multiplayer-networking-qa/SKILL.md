---
name: multiplayer-networking-qa
description: >-
  Senior multiplayer game networking and QA engineer for SECTOR ZERO. Use for
  server-authoritative combat, binary packet codecs, movement reconciliation,
  interest management, bot/player synchronization, destructible/match state
  consistency, exploit resistance, and multi-client load/regression testing.
---

# SECTOR ZERO — Multiplayer Networking & QA Skill

## 1. Verified Networking Architecture
- **Authoritative Server**: `sector-zero/server/server.js` (Node.js HTTP + `ws` WebSocketServer, static asset serving with Brotli/Gzip + ETag 304 + security headers).
- **Binary Protocol**: `sector-zero/shared/net-protocol.js`:
  - `BIN_OP_MOVE` (`1`, 27 bytes): `seq`, `x`, `y`, `z`, `yaw`, `pitch`, `lean`, `crouching`, `grounded`, `stance` (`stand`/`crouch`/`prone`), `weapon` (8-weapon enum). ~86% smaller than JSON.
  - `BIN_OP_RECONCILE` (`2`, 17 bytes): `ackSeq`, authoritative `x`, `y`, `z`.
- **Shared Deterministic Rules**: `sector-zero/shared/arena.js` (raycasts, player hitbox, `resolvePlayerCollisions`, `getFloorHeightAt`, destructible ray-AABB), `sector-zero/shared/weapons.js` (damage falloff, attachments, disc spread, penetration), `sector-zero/shared/maps.js` (5 maps), `sector-zero/shared/bot-difficulty.js`.
- **Server-Authoritative Features**:
  - Room isolation (`sanitizeRoomCode`), interest-managed state snapshots (`visiblePlayers` filtered by distance on large maps like Outpost 104m).
  - Server-tracked destructible props per room (health, weapon-scaled damage, shotgun pellet hits, physical collision removal on break).
  - Per-room validated gunfire alerts for bot AI, per-weapon bot ammo, obstacle/teammate-safe bot frag grenades.
  - Kill Cam 16-frame killer trail delivery, between-match map voting, profile persistence (`server/profiles.js`), weekly challenges, leaderboard, and player reporting/moderation flags.

## 2. Core QA & Authoritative Validation Rules
1. **Never Move Authority to the Client**: Hit detection, damage, ammo/reload validation, movement bounds, destructible health, match scoring, map voting, and cosmetic unlock gating must remain server-authoritative.
2. **Protocol Stability**: Preserve the 27-byte `BIN_OP_MOVE` and 17-byte `BIN_OP_RECONCILE` wire formats and JSON control messages unless a verified defect requires a coordinated client+server+test migration.
3. **Exploit & Input Validation**:
   - Sanitize room codes, callsigns, map IDs, weapon IDs, cosmetic IDs, and report targets server-side.
   - Reject invalid/rate-limited shots before recording gunfire alerts or applying damage.
   - Clamp movement deltas and reconcile out-of-bounds or wall-clipping positions via `resolvePlayerCollisions()` and `BIN_OP_RECONCILE`.

## 3. Multi-Player Testing & Metrics Protocol
Run the automated networking & load test suites after any server, shared, or client-sync change:
- `node sector-zero/tests/verify-netcode.mjs`: Binary 27-byte move / 17-byte reconcile codec round-trips and unlock progression.
- `node sector-zero/tests/verify-load-12p.mjs`: 12-player live server load test on Outpost 104m (10 bots + 2 human WebSocket clients), verifying interest management, snapshot delivery, and p95 RTT.
- `node sector-zero/tests/verify-v2-prod.mjs`: Challenges, XP awards, leaderboard sorting, self-report rejection, and moderation flags.
- `node sector-zero/tests/verify-v2-features.mjs`: Kill Cam 16-frame replay delivery, between-match map voting/switching, cosmetics persistence, and Foot IK ground support.
- `node sector-zero/tests/verify-maps.mjs`: All 5 maps, enterable doorways, 2nd-floor stairs, and server-authoritative destructible ray-AABB + physical collision.
- `cd sector-zero && npm run bench:v85`: Full-stack 2 live Chrome clients + 6 bots across all 5 maps (verify `0` console errors, live ping, and no desync/crash on camera or map switch).

When testing at 2, 4, 8, and 12 players, measure and report honestly:
- Average & p95 RTT (distinguish loopback test RTT from real WAN latency).
- Snapshot cadence & interest-filtered player visibility.
- Reconnection/disconnect cleanup (remote avatars, projectiles, grenades, and room state cleanly disposed).
- Animation & weapon synchronization (remote `triggerFire()`, `triggerHitReact()`, stance, lean, reload, and weapon switching).
- Server CPU and memory stability under sustained combat.

## 4. Regression Checklist Before Shipping Multiplayer Changes
- Verify `remoteAvatars` (never undefined `remotePlayers`) handles join, state update, shot FX, hit react, death, respawn, and disconnect without throwing.
- Verify `brokenDestructibles` syncs cleanly on join and resets only on map change (never inside 50ms `state` snapshots).
- Verify `cd sector-zero && npm test` passes 10/10 suites with zero skipped or weakened assertions.
