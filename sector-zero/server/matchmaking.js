import crypto from 'node:crypto';

export const MAX_ROOM_HUMANS = 10;
export const MAX_ROOM_TOTAL = 12;

export const MATCHMAKING_STATES = Object.freeze({
  SEARCHING: 'searching',
  MATCH_FOUND: 'match_found',
  JOINING: 'joining',
  IN_MATCH: 'in_match',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
});

const VALID_MODES = new Set(['tdm', 'ffa', 'domination', 'snd']);

export function createMatchmaker({
  roomStates,
  players,
  getRoomState,
  sanitizeRoomCode,
  maxHumans = MAX_ROOM_HUMANS,
} = {}) {
  const queue = new Map(); // playerId -> { playerId, mode, preferredMap, enqueuedAt }

  function countRoomHumans(roomCode, excludePlayerId = null) {
    const rc = sanitizeRoomCode(roomCode);
    let count = 0;
    for (const p of players.values()) {
      if (p.isBot) continue;
      if (excludePlayerId && p.id === excludePlayerId) continue;
      if ((p.roomCode || 'PUBLIC') === rc && !p.paused) {
        count += 1;
      }
    }
    return count;
  }

  function hasCapacity(roomCode, excludePlayerId = null) {
    return countRoomHumans(roomCode, excludePlayerId) < maxHumans;
  }

  function balanceTeamForRoom(roomCode, excludePlayerId = null) {
    const rc = sanitizeRoomCode(roomCode);
    let alphaHumans = 0;
    let bravoHumans = 0;
    let alphaTotal = 0;
    let bravoTotal = 0;
    for (const p of players.values()) {
      if (excludePlayerId && p.id === excludePlayerId) continue;
      if ((p.roomCode || 'PUBLIC') !== rc) continue;
      if (p.team === 'alpha') {
        alphaTotal += 1;
        if (!p.isBot) alphaHumans += 1;
      } else if (p.team === 'bravo') {
        bravoTotal += 1;
        if (!p.isBot) bravoHumans += 1;
      }
    }
    if (alphaHumans !== bravoHumans) {
      return alphaHumans < bravoHumans ? 'alpha' : 'bravo';
    }
    return alphaTotal <= bravoTotal ? 'alpha' : 'bravo';
  }

  function findOrCreateRoom({ mode = 'tdm', preferredMap = null, excludePlayerId = null } = {}) {
    const safeMode = VALID_MODES.has(mode) ? mode : 'tdm';
    let bestRoom = null;
    let bestHumans = -1;

    for (const [rc, room] of roomStates.entries()) {
      // Only matchmake into PUBLIC or Quick Play (QP*) rooms — never intrude on private rooms!
      if (rc !== 'PUBLIC' && !rc.startsWith('QP')) continue;
      if (room.phase !== 'playing') continue;
      if (room.mode !== safeMode) continue;
      const humans = countRoomHumans(rc, excludePlayerId);
      if (humans >= maxHumans) continue;
      if (humans > bestHumans) {
        bestHumans = humans;
        bestRoom = room;
      }
    }

    if (bestRoom) {
      return {
        roomCode: bestRoom.roomCode,
        mode: bestRoom.mode,
        mapId: bestRoom.mapId,
        created: false,
        humanCount: bestHumans,
        maxHumans,
      };
    }

    // Create a fresh Quick Play room
    let newCode = 'QP' + crypto.randomBytes(2).toString('hex').toUpperCase();
    while (roomStates.has(newCode)) {
      newCode = 'QP' + crypto.randomBytes(2).toString('hex').toUpperCase();
    }
    const createdRoom = getRoomState(newCode);
    createdRoom.mode = safeMode;
    if (preferredMap) createdRoom.mapId = preferredMap;
    return {
      roomCode: createdRoom.roomCode,
      mode: createdRoom.mode,
      mapId: createdRoom.mapId,
      created: true,
      humanCount: 0,
      maxHumans,
    };
  }

  return {
    enqueue(playerId, { mode = 'tdm', preferredMap = null } = {}) {
      if (!playerId) {
        return { ok: false, state: MATCHMAKING_STATES.FAILED, error: 'Invalid player' };
      }
      if (queue.has(playerId)) {
        return { ok: false, duplicate: true, state: MATCHMAKING_STATES.SEARCHING, error: 'Already in queue' };
      }
      const safeMode = VALID_MODES.has(mode) ? mode : 'tdm';
      queue.set(playerId, { playerId, mode: safeMode, preferredMap, enqueuedAt: Date.now() });

      const match = findOrCreateRoom({ mode: safeMode, preferredMap, excludePlayerId: playerId });
      queue.delete(playerId);
      return {
        ok: true,
        duplicate: false,
        state: MATCHMAKING_STATES.MATCH_FOUND,
        ...match,
      };
    },
    cancel(playerId) {
      const existed = queue.delete(playerId);
      return {
        ok: true,
        wasQueued: existed,
        state: MATCHMAKING_STATES.CANCELLED,
      };
    },
    removePlayer(playerId) {
      return queue.delete(playerId);
    },
    isQueued(playerId) {
      return queue.has(playerId);
    },
    getQueueSize() {
      return queue.size;
    },
    countRoomHumans,
    hasCapacity,
    balanceTeamForRoom,
  };
}
