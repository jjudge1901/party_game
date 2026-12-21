'use strict';

/* ============================================================
   GameArcade — Portfolio /demo Sandbox & Bot Driver (A1)
   Creates isolated 1-click demo rooms with 3 automated bots
   and streams live 3-channel state snapshots to the "Under
   the Hood" inspector without weakening /arcade Host Auth.
   ============================================================ */

const { ARCADE_EVENTS } = require('../../public/shared/arcade-config');
const { getSocketById } = require('./roomManager');

const DEMO_BOTS = Object.freeze([
  { name: 'Nova (Bot)', emoji: '🦊', tier: 'adult_standard', delayMs: 650 },
  { name: 'Kai (Bot)', emoji: '🚀', tier: 'adult_standard', delayMs: 1250 },
  { name: 'Luna (Bot)', emoji: '🦉', tier: 'family_5_12', delayMs: 1850 },
]);

const INSPECTOR_EVENT = ARCADE_EVENTS.INSPECTOR_EVENT;
const START_DEMO_EVENT = ARCADE_EVENTS.START_DEMO;
const DEFAULT_MAX_DEMO_ROOMS = 10;
const DEFAULT_MAX_DEMO_ROOMS_PER_IP = 2;

function normalizeCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function parseDemoRounds(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(3, Math.min(8, value || 5));
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(3, Math.min(8, parsed || 5));
  }
  return 5;
}

function hasNestedKey(value, targetKey) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => hasNestedKey(item, targetKey));
  if (Object.prototype.hasOwnProperty.call(value, targetKey)) return true;
  for (const key of Object.keys(value)) {
    if (hasNestedKey(value[key], targetKey)) return true;
  }
  return false;
}

function createDemoSandbox({ roomManager, namespace, rateLimiter = null, botDelayScale = 1, maxDemoRooms = DEFAULT_MAX_DEMO_ROOMS, maxDemoRoomsPerIp = DEFAULT_MAX_DEMO_ROOMS_PER_IP }) {
  const demoRooms = new Map(); // roomCode -> { hostSocketId, clientIp, humanSeatId, timers: Set<Timeout>, botSeatIds: string[] }
  let unsubscribeChannel = null;

  function syncChannelSubscription() {
    if (demoRooms.size > 0 && !unsubscribeChannel && typeof roomManager.addChannelListener === 'function') {
      unsubscribeChannel = roomManager.addChannelListener(onChannelEmit);
    } else if (demoRooms.size === 0 && unsubscribeChannel) {
      unsubscribeChannel();
      unsubscribeChannel = null;
    }
  }

  function clearRoomTimers(roomCode) {
    const meta = demoRooms.get(roomCode);
    if (!meta) return;
    for (const t of meta.timers) clearTimeout(t);
    meta.timers.clear();
  }

  function cleanupDemoRoom(roomCode) {
    clearRoomTimers(roomCode);
    demoRooms.delete(roomCode);
    syncChannelSubscription();
    if (typeof roomManager.deleteRoom === 'function') {
      roomManager.deleteRoom(roomCode);
    }
  }

  function syncExpiredDemoRooms() {
    if (typeof roomManager.pruneExpiredRooms === 'function') {
      roomManager.pruneExpiredRooms();
    }
    for (const code of Array.from(demoRooms.keys())) {
      if (!roomManager.getRoom(code)) {
        clearRoomTimers(code);
        demoRooms.delete(code);
      }
    }
    syncChannelSubscription();
  }

  function scheduleBotVotes(roomCode) {
    const meta = demoRooms.get(roomCode);
    const room = roomManager.getRoom(roomCode);
    if (!meta || !room || !room.gameState || room.gameState.phase !== 'PROMPT_VOTE') return;

    clearRoomTimers(roomCode);
    const roundIdx = room.gameState.roundIndex;

    meta.botSeatIds.forEach((botSeatId, idx) => {
      const botDef = DEMO_BOTS[idx] || { delayMs: 900 + idx * 500 };
      const waitMs = Math.max(20, Math.round(botDef.delayMs * botDelayScale));
      const timer = setTimeout(() => {
        meta.timers.delete(timer);
        const currentRoom = roomManager.getRoom(roomCode);
        if (!currentRoom || !currentRoom.gameState) return;
        if (currentRoom.gameState.phase !== 'PROMPT_VOTE' || currentRoom.gameState.roundIndex !== roundIdx) return;
        if (currentRoom.gameState.votes && currentRoom.gameState.votes[botSeatId]) return;

        // Deterministic-feeling varied split so rooms show engaging debates
        const pick = ((roundIdx + idx) % 3 === 0) ? 'B' : 'A';
        try {
          roomManager.applyBotAction({
            roomCode,
            seatId: botSeatId,
            action: { type: 'VOTE', choice: pick },
          });
        } catch (err) {
          console.error(`[DemoSandbox] Bot vote timer error in room ${roomCode}:`, err && err.message ? err.message : err);
        }
      }, waitMs);
      if (typeof timer.unref === 'function') timer.unref();
      meta.timers.add(timer);
    });
  }

  function onChannelEmit(snapshot) {
    const meta = demoRooms.get(snapshot.roomCode);
    if (!meta) return;

    const hostSocket = getSocketById(namespace, meta.hostSocketId);
    const pub = snapshot.publicBoardState;
    const privMap = snapshot.privatePlayerStates || {};
    const humanPriv = (meta.humanSeatId && privMap[meta.humanSeatId]) || null;

    // Schedule bot votes whenever a new PROMPT_VOTE round begins
    if (pub && pub.game && pub.game.phase === 'PROMPT_VOTE' && pub.game.lockedCount === 0) {
      scheduleBotVotes(snapshot.roomCode);
    }

    if (hostSocket) {
      const isVoting = Boolean(pub && pub.game && pub.game.phase === 'PROMPT_VOTE');
      const leakedVotes = isVoting && hasNestedKey(pub, 'votes');
      hostSocket.emit(INSPECTOR_EVENT, {
        timestamp: snapshot.timestamp,
        roomCode: snapshot.roomCode,
        phase: (pub && pub.game && pub.game.phase) || (pub && pub.status) || 'LOBBY',
        publicBoardState: pub,
        privatePlayerState: humanPriv,
        mcControlState: snapshot.mcControlState,
        securityAssertions: {
          zeroUnrevealedVotesInPublic: !leakedVotes,
          lookUpLockActive: Boolean(humanPriv && humanPriv.screenMode === 'LOOK_UP'),
          channelCount: 3,
        },
      });
    }
  }

  function createDemoSession({ hostSocket, topology = 'living_room', mode = 'split_vote', tier = 'adult_standard', totalRounds = 5, clientIp = 'unknown' }) {
    syncExpiredDemoRooms();

    let replacingOwnRoom = false;
    if (hostSocket && hostSocket.id) {
      for (const meta of demoRooms.values()) {
        if (meta.hostSocketId === hostSocket.id) {
          replacingOwnRoom = true;
          break;
        }
      }
      handleHostDisconnect(hostSocket.id);
    }

    // M2: Only brand-new demo rooms consume the per-IP rate limit; reconfiguring an open tab is exempt
    if (!replacingOwnRoom && rateLimiter) {
      if (rateLimiter.isBlocked(clientIp)) {
        return { ok: false, code: 'RATE_LIMITED', error: 'Demo sandbox rate limit reached. Wait a few minutes and try again.' };
      }
      rateLimiter.recordFailure(clientIp);
    }

    // M2: Cap active concurrent demo rooms per IP so one visitor cannot exhaust global demo capacity
    if (clientIp && clientIp !== 'unknown') {
      let activeForIp = 0;
      for (const meta of demoRooms.values()) {
        if (meta.clientIp === clientIp) activeForIp += 1;
      }
      if (activeForIp >= maxDemoRoomsPerIp) {
        return { ok: false, code: 'DEMO_IP_LIMIT_REACHED', error: `You already have ${maxDemoRoomsPerIp} active demo rooms open. Close another /demo tab to start a new one.` };
      }
    }

    if (demoRooms.size >= maxDemoRooms) {
      return { ok: false, code: 'MAX_DEMO_ROOMS_REACHED', error: 'Demo sandbox capacity reached. Please try again in a moment.' };
    }

    // Public /demo NEVER enables spicy_18 (always safe weird_wild showcase prompts)
    const created = roomManager.createRoom({
      hostSocket,
      hostUser: { id: null, username: 'Portfolio Demo' },
      topology: topology === 'airport' ? 'airport' : 'living_room',
      tier: tier === 'family_5_12' ? 'family_5_12' : 'adult_standard',
      modifier: 'weird_wild',
      gameId: 'would_you_rather',
      mode: mode === 'predict_spotlight' ? 'predict_spotlight' : 'split_vote',
      totalRounds: parseDemoRounds(totalRounds),
      isDemo: true,
    });
    if (!created.ok) return created;

    const roomCode = created.room.code;

    const botSeatIds = [];
    for (const bot of DEMO_BOTS) {
      const joined = roomManager.joinRoom({
        socket: null,
        roomCode,
        name: bot.name,
        emoji: bot.emoji,
        tier: bot.tier,
        isBot: true,
      });
      if (joined.ok) botSeatIds.push(joined.seat.seatId);
    }

    demoRooms.set(roomCode, {
      hostSocketId: hostSocket ? hostSocket.id : null,
      clientIp: clientIp || 'unknown',
      humanSeatId: null,
      botSeatIds,
      timers: new Set(),
    });
    syncChannelSubscription();

    return { ok: true, roomCode, botSeatIds };
  }

  function bindHumanSeat(roomCode, seatId) {
    const meta = demoRooms.get(normalizeCode(roomCode));
    if (!meta || meta.humanSeatId) return false;
    meta.humanSeatId = seatId;
    return true;
  }

  function handleHostDisconnect(socketId) {
    for (const [code, meta] of demoRooms.entries()) {
      if (meta.hostSocketId === socketId) {
        cleanupDemoRoom(code);
      }
    }
  }

  return {
    DEMO_BOTS,
    INSPECTOR_EVENT,
    START_DEMO_EVENT,
    createDemoSession,
    bindHumanSeat,
    scheduleBotVotes,
    onChannelEmit,
    cleanupDemoRoom,
    handleHostDisconnect,
    isDemoRoom: (code) => demoRooms.has(normalizeCode(code)),
  };
}

module.exports = {
  createDemoSandbox,
  DEMO_BOTS,
  INSPECTOR_EVENT,
  START_DEMO_EVENT,
  DEFAULT_MAX_DEMO_ROOMS,
  DEFAULT_MAX_DEMO_ROOMS_PER_IP,
};
