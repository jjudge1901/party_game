'use strict';

/* ============================================================
   GameArcade — Multi-Room Engine & 3-Channel Broadcaster
   Isolates up to 25 concurrent rooms on io.of('/arcade'),
   enforces two-way spicy_18 age gating, and emits strictly
   separated publicBoardState / privatePlayerState / mcControlState.
   ============================================================ */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  ARCADE_EVENTS,
  AVATAR_CHOICES,
  isYouthTier,
  sanitizeTier,
  sanitizeTopology,
  sanitizeRounds,
  canEnableSpicy,
  sanitizeModifier,
  shuffleArray,
} = require('../../public/shared/arcade-config');
const wouldYouRather = require('../../public/shared/games/wouldYouRather');
const outOfContext = require('../../public/shared/games/outOfContext');
const jeopardy = require('../../public/shared/games/jeopardy');
const { createDontSayItPlugin } = require('./arcadePlugins');
const { constantTimeEquals, createRateLimiter } = require('../auth');

const MAX_ROOMS = 25;
const MAX_ROOMS_PER_HOST = 2;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours idle TTL
const DEMO_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes idle TTL for /demo rooms
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excludes I and O for readability
const PLAYER_ACTION_TYPES = new Set(['VOTE']);
const HOST_ACTION_TYPES = new Set(['REVEAL_NOW', 'NEXT_ROUND', 'END_GAME', 'TIMER_EXPIRED']);
const JEOPARDY_PLAYER_ACTIONS = new Set([
  'SELECT_CLUE',
  'SUBMIT_WAGER',
  'BUZZ',
  'SUBMIT_ANSWER',
  'USE_HINT',
  'PHONE_A_FRIEND',
]);
const JEOPARDY_HOST_ACTIONS = new Set([
  'SELECT_CLUE',
  'SUBMIT_WAGER',
  'OPEN_BUZZ',
  'JUDGE_ANSWER',
  'REVEAL_CLUE',
  'REVEAL_NOW',
  'RETURN_TO_BOARD',
  'NEXT_ROUND',
  'END_GAME',
  'TIMER_EXPIRED',
]);

function loadWouldYouRatherPack(packPath) {
  const target = packPath || path.join(__dirname, '..', '..', 'data', 'wouldYouRatherPack.json');
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  return Array.isArray(parsed.prompts) ? parsed.prompts : [];
}

function loadFillInBlankPack(packPath) {
  const target = packPath || path.join(__dirname, '..', '..', 'data', 'fillInBlankPack.json');
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  return {
    prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
    responses: Array.isArray(parsed.responses) ? parsed.responses : [],
  };
}

function loadJeopardyPack(packPath) {
  const target = packPath || path.join(__dirname, '..', '..', 'data', 'jeopardyPack.json');
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  return Array.isArray(parsed.boards) ? parsed.boards : [];
}

function getSocketById(namespace, socketId) {
  if (!socketId || !namespace || !namespace.sockets) return null;
  if (typeof namespace.sockets.get === 'function') {
    return namespace.sockets.get(socketId) || null;
  }
  return namespace.sockets[socketId] || null;
}

function filterAgeGatedPool(pool, { room, allowSpicy }) {
  return pool.filter((item) => {
    const isItemSpicy = Array.isArray(item.modifiers) && item.modifiers.includes('spicy_18');
    if (isItemSpicy && !allowSpicy) return false;
    if (allowSpicy) return isItemSpicy;
    const tierMatch = Array.isArray(item.tiers) && item.tiers.includes(room.tier);
    const modMatch = Array.isArray(item.modifiers) && item.modifiers.includes(room.modifier);
    return tierMatch && modMatch;
  });
}

function selectAgeGatedItems(pool, { room, count, usedIds, db }) {
  const allowSpicy = room.modifier === 'spicy_18' && canEnableSpicy(room.tier, Array.from(room.seats.values()));
  const eligible = filterAgeGatedPool(pool, { room, allowSpicy });
  if (eligible.length < count && !allowSpicy) {
    const fallback = pool.filter((p) => {
      const isPromptSpicy = Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18');
      return !isPromptSpicy && Array.isArray(p.tiers) && p.tiers.includes(room.tier);
    });
    const existingIds = new Set(eligible.map((p) => p.id));
    for (const p of fallback) {
      if (!existingIds.has(p.id)) eligible.push(p);
    }
  }
  const unseen = eligible.filter((p) => !usedIds.has(p.id));
  let selected = shuffleArray(unseen).slice(0, count);
  if (selected.length < count) {
    if (db && room.hostId && unseen.length === 0) {
      db.clearUsedPrompts(room.hostId, room.gameId);
    }
    const chosenIds = new Set(selected.map((p) => p.id));
    const remainder = shuffleArray(eligible.filter((p) => !chosenIds.has(p.id)));
    selected = selected.concat(remainder.slice(0, count - selected.length));
  }
  return selected;
}

function createWouldYouRatherPlugin(packPath) {
  const prompts = loadWouldYouRatherPack(packPath);
  return {
    id: 'would_you_rather',
    reducer: wouldYouRather,
    allowedPlayerActions: PLAYER_ACTION_TYPES,
    allowedHostActions: HOST_ACTION_TYPES,
    sanitizeMode: (mode) => (mode === 'predict_spotlight' ? 'predict_spotlight' : 'split_vote'),
    selectItems({ room, count, usedIds, db }) {
      return selectAgeGatedItems(prompts, { room, count, usedIds, db });
    },
    createGameState({ seats, items, room, voteDurationMs }) {
      return wouldYouRather.createInitialState({
        seats,
        prompts: items,
        mode: room.mode,
        topology: room.topology,
        tier: room.tier,
        modifier: room.modifier,
        totalRounds: room.totalRounds,
        voteDurationMs,
      });
    },
  };
}

const OOC_PLAYER_ACTIONS = new Set(['SUBMIT_CARDS', 'PICK_WINNER', 'VOTE_ENTRY']);

function createOutOfContextPlugin(packPath) {
  const pack = loadFillInBlankPack(packPath);
  return {
    id: 'out_of_context',
    reducer: outOfContext,
    allowedPlayerActions: OOC_PLAYER_ACTIONS,
    allowedHostActions: HOST_ACTION_TYPES,
    sanitizeMode: (mode) => (mode === 'crowd_vote' ? 'crowd_vote' : 'judge_pick'),
    selectItems({ room, count, usedIds, db }) {
      return selectAgeGatedItems(pack.prompts, { room, count, usedIds, db });
    },
    createGameState({ seats, items, room, voteDurationMs }) {
      const allowSpicy = room.modifier === 'spicy_18' && canEnableSpicy(room.tier, seats);
      const eligibleResponses = filterAgeGatedPool(pack.responses, { room, allowSpicy });
      if (!allowSpicy && eligibleResponses.length < outOfContext.HAND_SIZE * Math.max(2, seats.length)) {
        const fallback = pack.responses.filter((r) => {
          const isRespSpicy = Array.isArray(r.modifiers) && r.modifiers.includes('spicy_18');
          return !isRespSpicy && Array.isArray(r.tiers) && r.tiers.includes(room.tier);
        });
        const existingIds = new Set(eligibleResponses.map((r) => r.id));
        for (const r of fallback) {
          if (!existingIds.has(r.id)) eligibleResponses.push(r);
        }
      }
      if (!allowSpicy && eligibleResponses.length < outOfContext.HAND_SIZE) {
        const safeAnyTier = pack.responses.filter((r) => !(Array.isArray(r.modifiers) && r.modifiers.includes('spicy_18')));
        const existingIds = new Set(eligibleResponses.map((r) => r.id));
        for (const r of safeAnyTier) {
          if (!existingIds.has(r.id)) eligibleResponses.push(r);
        }
      }
      return outOfContext.createInitialState({
        seats,
        prompts: items,
        responses: shuffleArray(eligibleResponses),
        mode: room.mode,
        topology: room.topology,
        tier: room.tier,
        modifier: room.modifier,
        totalRounds: room.totalRounds,
        submitDurationMs: voteDurationMs,
        judgeDurationMs: voteDurationMs,
      });
    },
  };
}

function createJeopardyPlugin(packPath) {
  const boards = loadJeopardyPack(packPath);
  return {
    id: 'jeopardy',
    reducer: jeopardy,
    allowedPlayerActions: JEOPARDY_PLAYER_ACTIONS,
    allowedHostActions: JEOPARDY_HOST_ACTIONS,
    sanitizeMode: (mode) => (mode === 'auto_judge' ? 'auto_judge' : 'reveal_judge'),
    sanitizeHostAction: (action) => {
      const clean = { type: action.type };
      if (action.type === 'SELECT_CLUE') {
        clean.categoryIndex = parseSafeNumber(action.categoryIndex, -1);
        clean.clueIndex = parseSafeNumber(action.clueIndex, -1);
      } else if (action.type === 'JUDGE_ANSWER') {
        clean.correct = Boolean(action.correct);
      } else if (action.type === 'SUBMIT_WAGER') {
        clean.amount = parseSafeNumber(action.amount, 100);
      }
      return clean;
    },
    selectItems({ room, usedIds, db }) {
      const allowSpicy = room.modifier === 'spicy_18' && canEnableSpicy(room.tier, Array.from(room.seats.values()));
      let eligible = boards.filter((b) => {
        const isBoardSpicy = Array.isArray(b.modifiers) && b.modifiers.includes('spicy_18');
        if (isBoardSpicy && !allowSpicy) return false;
        return Array.isArray(b.tiers) && b.tiers.includes(room.tier);
      });
      if (eligible.length === 0) {
        eligible = boards.filter((b) => !(Array.isArray(b.modifiers) && b.modifiers.includes('spicy_18')));
      }
      const unseen = eligible.filter((b) => !usedIds.has(b.id));
      if (unseen.length > 0) {
        return [shuffleArray(unseen)[0]];
      }
      if (db && room.hostId && eligible.length > 0) {
        db.clearUsedPrompts(room.hostId, room.gameId);
      }
      return eligible.length > 0 ? [shuffleArray(eligible)[0]] : [];
    },
    createGameState({ seats, items, room }) {
      return jeopardy.createInitialState({
        seats,
        board: items[0],
        mode: room.mode,
        topology: room.topology,
        tier: room.tier,
        modifier: room.modifier,
      });
    },
  };
}

function normalizeRoomCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function parseSafeNumber(value, fallback) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function createRoomManager({ namespace, db = null, joinRateLimiter = null, seatJoinLimiter = null, wyrPackPath = null, oocPackPath = null, jeopardyPackPath = null, tabooPackPath = null, onChannelEmit = null, plugins = null, voteDurationMs = undefined }) {
  const rooms = new Map(); // roomCode -> RoomSession
  const roomTimers = new Map(); // roomCode -> Timeout
  const socketToRoom = new Map(); // socketId -> { roomCode, role: 'host' | 'player', seatId? }
  const effectiveSeatJoinLimiter = seatJoinLimiter || createRateLimiter({ max: 24, windowMs: 60 * 1000 });
  const channelListeners = new Set();
  if (typeof onChannelEmit === 'function') channelListeners.add({ fn: onChannelEmit, demoOnly: false });
  const pluginRegistry = Object.assign(
    {
      would_you_rather: createWouldYouRatherPlugin(wyrPackPath),
      out_of_context: createOutOfContextPlugin(oocPackPath),
      jeopardy: createJeopardyPlugin(jeopardyPackPath),
      dont_say_it: createDontSayItPlugin(tabooPackPath),
    },
    plugins && typeof plugins === 'object' ? plugins : {}
  );

  function getPlugin(gameId) {
    if (typeof gameId === 'string' && Object.prototype.hasOwnProperty.call(pluginRegistry, gameId)) {
      return pluginRegistry[gameId];
    }
    return pluginRegistry.would_you_rather;
  }

  function addChannelListener(listener, { demoOnly = false } = {}) {
    if (typeof listener !== 'function') return () => {};
    const entry = { fn: listener, demoOnly: Boolean(demoOnly) };
    channelListeners.add(entry);
    return () => { channelListeners.delete(entry); };
  }

  function generateRoomCode() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        const idx = crypto.randomInt(0, ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[idx];
      }
      if (!rooms.has(code)) return code;
    }
    throw new Error('Unable to allocate unique 4-letter room code.');
  }

  function clearRoomTimer(roomCode) {
    const code = normalizeRoomCode(roomCode);
    const existing = roomTimers.get(code);
    if (existing) {
      clearTimeout(existing);
      roomTimers.delete(code);
    }
  }

  function syncRoomTimer(room) {
    if (!room) return;
    clearRoomTimer(room.code);
    const endsAt = room.gameState && typeof room.gameState.phaseEndsAt === 'number' ? room.gameState.phaseEndsAt : null;
    if (!endsAt) return;

    const expectedPhase = room.gameState.phase;
    const delayMs = Math.max(0, endsAt - Date.now());
    const timer = setTimeout(() => {
      if (roomTimers.get(room.code) !== timer) return;
      roomTimers.delete(room.code);
      const current = rooms.get(room.code);
      if (!current || !current.gameState) return;
      if (current.gameState.phase !== expectedPhase || current.gameState.phaseEndsAt !== endsAt) return;
      try {
        const plugin = getPlugin(current.gameId);
        current.gameState = plugin.reducer.applyAction(current.gameState, { type: 'TIMER_EXPIRED' });
        syncRoomTimer(current);
        emitChannels(current);
      } catch (err) {
        console.error(`[RoomManager] Timer callback error in room ${room.code}:`, err && err.message ? err.message : err);
      }
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    roomTimers.set(room.code, timer);
  }

  function deleteRoom(roomCode) {
    const code = normalizeRoomCode(roomCode);
    const room = rooms.get(code);
    if (!room) return false;
    clearRoomTimer(code);
    rooms.delete(code);
    for (const [sockId, mapping] of socketToRoom.entries()) {
      if (mapping && mapping.roomCode === code) {
        socketToRoom.delete(sockId);
      }
    }
    return true;
  }

  function pruneExpiredRooms(now = Date.now()) {
    for (const [code, room] of rooms.entries()) {
      const ttl = room.isDemo ? DEMO_ROOM_TTL_MS : ROOM_TTL_MS;
      if (now - room.lastActivityAt > ttl) {
        deleteRoom(code);
      }
    }
  }

  const pruneSweepInterval = setInterval(() => pruneExpiredRooms(), 5 * 60 * 1000);
  if (typeof pruneSweepInterval.unref === 'function') pruneSweepInterval.unref();

  function selectItemsForRoom(room, count) {
    const plugin = getPlugin(room.gameId);
    let guestSet = null;
    if (!(db && room.hostId)) {
      if (!room.guestUsedPromptIds) room.guestUsedPromptIds = new Map();
      guestSet = room.guestUsedPromptIds.get(room.gameId);
      if (!guestSet) {
        guestSet = new Set();
        room.guestUsedPromptIds.set(room.gameId, guestSet);
      }
    }
    const usedIds = db && room.hostId
      ? db.getUsedPromptIds(room.hostId, room.gameId)
      : guestSet;
    const selected = plugin.selectItems({ room, count, usedIds, db });
    const selectedIds = selected.map((p) => p && p.id).filter(Boolean);
    if (db && room.hostId && selectedIds.length > 0) {
      db.markPromptsUsed(room.hostId, room.gameId, selectedIds);
    } else if (guestSet && selectedIds.length > 0) {
      if (selectedIds.some((id) => guestSet.has(id))) {
        guestSet.clear();
      }
      for (const id of selectedIds) guestSet.add(id);
    }
    return selected;
  }

  function serializeSeatsPublic(room) {
    return Array.from(room.seats.values()).map((seat) => ({
      seatId: seat.seatId,
      name: seat.name,
      emoji: seat.emoji,
      tier: seat.tier,
      isYouth: seat.isYouth,
      connected: seat.connected,
      isBot: Boolean(seat.isBot),
    }));
  }

  function buildPublicState(room, shared) {
    const seats = (shared && shared.seats) || serializeSeatsPublic(room);
    const spicyAllowed = shared ? shared.spicyAllowed : (!room.isDemo && canEnableSpicy(room.tier, seats));
    return {
      roomCode: room.code,
      status: room.gameState ? 'PLAYING' : 'LOBBY',
      topology: room.topology,
      tier: room.tier,
      modifier: room.modifier,
      spicyAllowed,
      gameId: room.gameId,
      mode: room.mode,
      totalRounds: room.totalRounds,
      hostName: room.hostName,
      seats,
      game: room.gameState ? getPlugin(room.gameId).reducer.projectPublic(room.gameState) : null,
    };
  }

  function buildPrivateState(room, seat, precomputedBoard = null) {
    if (!room.gameState) {
      return {
        roomCode: room.code,
        status: 'LOBBY',
        seatId: seat.seatId,
        name: seat.name,
        emoji: seat.emoji,
        tier: seat.tier,
        topology: room.topology,
        screenMode: room.topology === 'living_room' ? 'LOOK_UP' : 'LOBBY',
        message: room.topology === 'living_room'
          ? 'LOOK UP! Waiting for Host to start the game.'
          : 'Waiting in lobby for Host to start.',
      };
    }
    const projected = getPlugin(room.gameId).reducer.projectPrivate(room.gameState, seat.seatId, precomputedBoard);
    return Object.assign({
      roomCode: room.code,
      status: 'PLAYING',
      topology: room.topology,
      name: seat.name,
      emoji: seat.emoji,
    }, projected);
  }

  function buildMcState(room, shared) {
    const seats = (shared && shared.seats) || serializeSeatsPublic(room);
    const spicyAllowed = shared ? shared.spicyAllowed : (!room.isDemo && canEnableSpicy(room.tier, seats));
    return {
      roomCode: room.code,
      status: room.gameState ? 'PLAYING' : 'LOBBY',
      topology: room.topology,
      tier: room.tier,
      modifier: room.modifier,
      spicyAllowed,
      gameId: room.gameId,
      mode: room.mode,
      totalRounds: room.totalRounds,
      seatCount: seats.length,
      canStart: seats.length >= 2 && !room.gameState,
      game: room.gameState ? getPlugin(room.gameId).reducer.projectMc(room.gameState) : null,
    };
  }

  function joinSocketRoom(socket, code) {
    if (socket && typeof socket.join === 'function') {
      socket.join(`arcade:${code}`);
    }
  }

  function leaveSocketRoom(socket, code) {
    if (socket && typeof socket.leave === 'function') {
      socket.leave(`arcade:${code}`);
    }
  }

  function detachSocket(socket) {
    if (!socket || !socket.id) return;
    const prev = socketToRoom.get(socket.id);
    if (!prev) return;
    leaveSocketRoom(socket, prev.roomCode);
    handleDisconnect(socket.id);
  }

  function emitChannels(room) {
    room.lastActivityAt = Date.now();
    const seats = serializeSeatsPublic(room);
    const shared = { seats, spicyAllowed: !room.isDemo && canEnableSpicy(room.tier, seats) };
    const publicPayload = buildPublicState(room, shared);
    const mcPayload = buildMcState(room, shared);
    const precomputedBoard = publicPayload.game && publicPayload.game.leaderboard ? publicPayload.game.leaderboard : null;
    const useRoomBroadcast = Boolean(namespace && typeof namespace.to === 'function');

    // 1. Public board broadcasts once via Socket.IO room when supported (fallback per-socket for mock namespaces)
    if (useRoomBroadcast) {
      namespace.to(`arcade:${room.code}`).emit(ARCADE_EVENTS.PUBLIC_STATE, publicPayload);
    }
    const hostSocket = getSocketById(namespace, room.hostSocketId);
    if (hostSocket) {
      if (!useRoomBroadcast) hostSocket.emit(ARCADE_EVENTS.PUBLIC_STATE, publicPayload);
      hostSocket.emit(ARCADE_EVENTS.MC_STATE, mcPayload);
    }

    // 2. Private player state goes ONLY to each individual player socket
    const activeListeners = [];
    for (const entry of channelListeners) {
      if (!entry.demoOnly || room.isDemo) activeListeners.push(entry.fn);
    }
    const hasObserver = activeListeners.length > 0;
    const privateSnapshots = hasObserver ? {} : null;
    for (const seat of room.seats.values()) {
      const pSock = getSocketById(namespace, seat.socketId);
      if (!pSock && (!hasObserver || seat.isBot)) continue;
      const privatePayload = buildPrivateState(room, seat, precomputedBoard);
      if (hasObserver) privateSnapshots[seat.seatId] = privatePayload;
      if (pSock) {
        if (!useRoomBroadcast) pSock.emit(ARCADE_EVENTS.PUBLIC_STATE, publicPayload);
        pSock.emit(ARCADE_EVENTS.PRIVATE_STATE, privatePayload);
      }
    }

    if (hasObserver) {
      const snapshot = {
        roomCode: room.code,
        timestamp: Date.now(),
        publicBoardState: publicPayload,
        privatePlayerStates: privateSnapshots,
        mcControlState: mcPayload,
      };
      for (const listener of activeListeners) {
        try {
          listener(snapshot);
        } catch (err) {
          console.error(`[RoomManager] Channel listener error in room ${room.code}:`, err && err.message ? err.message : err);
        }
      }
    }
  }

  function createRoom({ hostSocket, hostUser, topology = 'living_room', tier = 'adult_standard', modifier = 'classic', gameId = 'would_you_rather', mode = 'split_vote', totalRounds = 5, isDemo = false, clientIp = 'unknown' }) {
    pruneExpiredRooms();

    // M3: Close any previous room still owned by this same host socket so one socket never orphans rooms
    if (hostSocket && hostSocket.id) {
      const prev = socketToRoom.get(hostSocket.id);
      if (prev && prev.role === 'host') {
        deleteRoom(prev.roomCode);
      }
    }

    // M3: Enforce per-host (or per-LAN-device) cap on active non-demo rooms
    if (!isDemo) {
      const ownerId = hostUser && hostUser.id != null ? hostUser.id : null;
      if (ownerId != null) {
        let owned = 0;
        for (const r of rooms.values()) {
          if (!r.isDemo && r.hostId === ownerId) owned += 1;
        }
        if (owned >= MAX_ROOMS_PER_HOST) {
          return { ok: false, code: 'HOST_ROOM_LIMIT_REACHED', error: `You already have the maximum number of active rooms (${MAX_ROOMS_PER_HOST}).` };
        }
      } else if (clientIp && clientIp !== 'unknown') {
        let ownedByIp = 0;
        for (const r of rooms.values()) {
          if (!r.isDemo && r.hostId == null && r.hostIp === clientIp) ownedByIp += 1;
        }
        if (ownedByIp >= MAX_ROOMS_PER_HOST) {
          return { ok: false, code: 'HOST_ROOM_LIMIT_REACHED', error: `This device already has the maximum number of active rooms (${MAX_ROOMS_PER_HOST}).` };
        }
      }
    }

    if (rooms.size >= MAX_ROOMS) {
      return { ok: false, code: 'MAX_ROOMS_REACHED', error: 'Server room capacity reached (25 active rooms).' };
    }

    const cleanTier = sanitizeTier(tier);
    const cleanTopology = sanitizeTopology(topology);
    const cleanModifier = isDemo && modifier === 'spicy_18'
      ? 'weird_wild'
      : sanitizeModifier(modifier, cleanTier, []);
    const cleanGame = typeof gameId === 'string' && Object.prototype.hasOwnProperty.call(pluginRegistry, gameId)
      ? gameId
      : 'would_you_rather';
    const plugin = getPlugin(cleanGame);
    const cleanRounds = sanitizeRounds(parseSafeNumber(totalRounds, 5), 5);

    const code = generateRoomCode();
    const room = {
      code,
      hostId: hostUser ? hostUser.id : null,
      hostIp: clientIp || 'unknown',
      hostName: hostUser ? hostUser.username : 'Host',
      hostSocketId: hostSocket ? hostSocket.id : null,
      hostReconnectToken: crypto.randomBytes(16).toString('hex'),
      isDemo: Boolean(isDemo),
      topology: cleanTopology,
      tier: cleanTier,
      modifier: cleanModifier,
      gameId: cleanGame,
      mode: typeof plugin.sanitizeMode === 'function' ? plugin.sanitizeMode(mode) : 'standard',
      totalRounds: cleanRounds,
      seats: new Map(),
      gameState: null,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
    };

    rooms.set(code, room);
    if (hostSocket) {
      joinSocketRoom(hostSocket, code);
      socketToRoom.set(hostSocket.id, { roomCode: code, role: 'host' });
    }
    emitChannels(room);
    return { ok: true, room };
  }

  function updateRoomConfig({ socketId, roomCode, gameId, topology, tier, modifier, mode, totalRounds }) {
    const room = rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found.' };
    if (room.hostSocketId !== socketId) {
      return { ok: false, code: 'FORBIDDEN', error: 'Only the Host can update room settings.' };
    }
    if (room.gameState) {
      return { ok: false, code: 'GAME_IN_PROGRESS', error: 'Return to lobby before changing settings.' };
    }

    const nextGameId = (typeof gameId === 'string' && Object.prototype.hasOwnProperty.call(pluginRegistry, gameId))
      ? gameId
      : room.gameId;
    const plugin = getPlugin(nextGameId);
    const nextTopology = topology !== undefined ? sanitizeTopology(topology) : room.topology;
    const nextTier = tier !== undefined ? sanitizeTier(tier) : room.tier;
    const modeInput = mode !== undefined ? mode : (nextGameId !== room.gameId ? undefined : room.mode);
    const nextMode = typeof plugin.sanitizeMode === 'function'
      ? plugin.sanitizeMode(modeInput)
      : room.mode;
    const nextTotalRounds = totalRounds !== undefined
      ? sanitizeRounds(parseSafeNumber(totalRounds, 5), 5)
      : room.totalRounds;

    const seatsArr = Array.from(room.seats.values());
    if (modifier === 'spicy_18' && room.isDemo) {
      return {
        ok: false,
        code: 'DEMO_SPICY_FORBIDDEN',
        error: 'Spicy 18+ prompts are disabled in the public /demo sandbox.',
      };
    }
    if (modifier === 'spicy_18' && !canEnableSpicy(nextTier, seatsArr)) {
      return {
        ok: false,
        code: 'SPICY_BLOCKED_BY_YOUTH',
        error: 'Spicy 18+ is locked while room tier is Youth or a Youth player is seated.',
      };
    }
    if (modifier === 'spicy_18' && seatsArr.some((seat) => !seat.isBot && !seat.confirmed18Plus)) {
      return {
        ok: false,
        code: 'AGE_GATE_18_REQUIRED',
        error: 'All seated players must confirm 18+ before switching to Spicy 18+.',
      };
    }

    let nextModifier = room.modifier;
    if (modifier !== undefined) {
      nextModifier = sanitizeModifier(modifier, nextTier, seatsArr);
    } else if (nextModifier === 'spicy_18' && (room.isDemo || !canEnableSpicy(nextTier, seatsArr))) {
      nextModifier = room.isDemo ? 'weird_wild' : 'classic';
    }

    // Commit atomically only after every validation check succeeds
    room.gameId = nextGameId;
    room.topology = nextTopology;
    room.tier = nextTier;
    room.mode = nextMode;
    room.totalRounds = nextTotalRounds;
    room.modifier = nextModifier;

    emitChannels(room);
    return { ok: true, room };
  }

  function joinRoom({ socket, roomCode, name, emoji, tier = 'family_5_12', confirmed18Plus = false, isBot = false, clientIp = 'unknown' }) {
    pruneExpiredRooms();
    const code = normalizeRoomCode(roomCode);
    const room = rooms.get(code);

    if (!room) {
      if (joinRateLimiter) {
        const hit = joinRateLimiter.recordFailure(clientIp);
        if (hit.blocked) {
          return { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid room codes. Wait 1 minute and try again.' };
        }
      }
      return { ok: false, code: 'ROOM_NOT_FOUND', error: `Room "${code}" not found.` };
    }

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 20) : '';
    if (!cleanName) {
      return { ok: false, code: 'INVALID_NAME', error: 'Please enter a player name.' };
    }

    if (room.gameState) {
      return { ok: false, code: 'GAME_IN_PROGRESS', error: 'Game is already in progress. Wait for the Host to return to lobby.' };
    }

    if (room.isDemo && !isBot) {
      for (const existingSeat of room.seats.values()) {
        if (!existingSeat.isBot) {
          return { ok: false, code: 'DEMO_ROOM_LOCKED', error: 'Demo room already has its player seat.' };
        }
      }
    }

    if (room.seats.size >= 12) {
      return { ok: false, code: 'ROOM_FULL', error: 'Room is full (max 12 players).' };
    }

    // H4: Count successful human joins toward a per-IP burst limit (8/min allows a home-Wi-Fi family, blocks 12-seat floods).
    // Exempt /demo rooms here because demoSandbox enforces demoRateLimiter + maxDemoRoomsPerIp + 1-human DEMO_ROOM_LOCKED.
    if (!isBot && !room.isDemo && clientIp && clientIp !== 'unknown' && effectiveSeatJoinLimiter.isBlocked(clientIp)) {
      return { ok: false, code: 'RATE_LIMITED', error: 'Too many room joins from your network. Wait 1 minute and try again.' };
    }

    const cleanTier = sanitizeTier(tier);
    const seatIsYouth = isYouthTier(cleanTier);

    // Layer 8: Two-way server spicy_18 age gate on Guest join
    if (room.modifier === 'spicy_18') {
      if (seatIsYouth) {
        return {
          ok: false,
          code: 'YOUTH_BLOCKED_FROM_SPICY',
          error: 'Youth profiles (K–5 / 5–12) cannot join an active Spicy 18+ room.',
        };
      }
      if (!confirmed18Plus) {
        return {
          ok: false,
          code: 'AGE_GATE_18_REQUIRED',
          error: 'This room uses Spicy 18+ prompts. Confirm you are 18+ to join.',
        };
      }
    }

    const cleanEmoji = AVATAR_CHOICES.includes(emoji) ? emoji : AVATAR_CHOICES[room.seats.size % AVATAR_CHOICES.length];
    const seatId = `seat_${crypto.randomBytes(6).toString('hex')}`;
    const reconnectToken = crypto.randomBytes(16).toString('hex'); // 128-bit seat token

    const seat = {
      seatId,
      socketId: socket ? socket.id : null,
      name: cleanName,
      emoji: cleanEmoji,
      tier: cleanTier,
      isYouth: seatIsYouth,
      confirmed18Plus: Boolean(confirmed18Plus),
      reconnectToken,
      connected: true,
      isBot: Boolean(isBot),
    };

    room.seats.set(seatId, seat);
    if (!isBot && !room.isDemo && clientIp && clientIp !== 'unknown') {
      effectiveSeatJoinLimiter.recordFailure(clientIp);
    }

    // Defensive double-check: if a youth seat joins a non-spicy room, spicy stays impossible
    if (seat.isYouth && room.modifier === 'spicy_18') {
      room.modifier = 'classic';
    }

    if (socket) {
      detachSocket(socket);
      joinSocketRoom(socket, code);
      socketToRoom.set(socket.id, { roomCode: code, role: 'player', seatId });
      socket.emit(ARCADE_EVENTS.ROOM_JOINED, {
        roomCode: code,
        seatId,
        reconnectToken,
        name: seat.name,
        emoji: seat.emoji,
        tier: seat.tier,
      });
    }

    emitChannels(room);
    return { ok: true, room, seat };
  }

  function failJoinRateLimit(clientIp, rateMsg, fallback) {
    if (joinRateLimiter && joinRateLimiter.recordFailure(clientIp).blocked) {
      return { ok: false, code: 'RATE_LIMITED', error: rateMsg };
    }
    return fallback;
  }

  function rebindSocketToRoom(oldSocketId, newSocket, code, mapping) {
    if (oldSocketId && oldSocketId !== newSocket.id) {
      socketToRoom.delete(oldSocketId);
      leaveSocketRoom(getSocketById(namespace, oldSocketId), code);
    }
    joinSocketRoom(newSocket, code);
    socketToRoom.set(newSocket.id, mapping);
  }

  function dispatchReducerAction(room, plugin, reducerAction) {
    const nextState = plugin.reducer.applyAction(room.gameState, reducerAction);
    if (nextState === room.gameState) return { ok: true, room };
    room.gameState = nextState;
    syncRoomTimer(room);
    emitChannels(room);
    return { ok: true, room };
  }

  function rejoinRoom({ socket, roomCode, seatId, reconnectToken, clientIp = 'unknown' }) {
    const rateMsg = 'Too many invalid reconnect attempts. Wait 1 minute and try again.';
    if (joinRateLimiter && joinRateLimiter.isBlocked(clientIp)) {
      return { ok: false, code: 'RATE_LIMITED', error: rateMsg };
    }
    const code = normalizeRoomCode(roomCode);
    const room = rooms.get(code);
    if (!room) {
      return failJoinRateLimit(clientIp, rateMsg, { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found.' });
    }

    const seat = typeof seatId === 'string' ? room.seats.get(seatId) : null;
    const validToken = Boolean(
      seat &&
      !seat.kicked &&
      typeof seat.reconnectToken === 'string' &&
      typeof reconnectToken === 'string' &&
      reconnectToken.length > 0 &&
      constantTimeEquals(reconnectToken, seat.reconnectToken)
    );
    if (!validToken) {
      return failJoinRateLimit(clientIp, rateMsg, { ok: false, code: 'INVALID_RECONNECT_TOKEN', error: 'Invalid seat reconnect token.' });
    }

    detachSocket(socket);
    // L6: Evict stale socket control and room membership before rebinding seat to new socket
    rebindSocketToRoom(seat.socketId, socket, code, { roomCode: code, role: 'player', seatId });
    seat.socketId = socket.id;
    seat.connected = true;
    socket.emit(ARCADE_EVENTS.ROOM_JOINED, {
      roomCode: code,
      seatId,
      reconnectToken,
      name: seat.name,
      emoji: seat.emoji,
      tier: seat.tier,
      reconnected: true,
    });
    emitChannels(room);
    return { ok: true, room, seat };
  }

  function reclaimHost({ socket, roomCode, hostToken, hostUser = null, requireHostSession = false, clientIp = 'unknown' }) {
    const rateMsg = 'Too many invalid host reclaim attempts. Wait 1 minute and try again.';
    if (joinRateLimiter && joinRateLimiter.isBlocked(clientIp)) {
      return { ok: false, code: 'RATE_LIMITED', error: rateMsg };
    }
    const code = normalizeRoomCode(roomCode);
    const room = rooms.get(code);
    if (!room || room.isDemo) {
      return failJoinRateLimit(clientIp, rateMsg, { ok: false, code: 'ROOM_NOT_FOUND', error: 'That room is no longer available.' });
    }

    const ownerOk = Boolean(hostUser && room.hostId != null && hostUser.id === room.hostId);
    const wrongHostSession = Boolean(room.hostId != null && hostUser && hostUser.id !== room.hostId);
    const tokenOk = typeof hostToken === 'string' && hostToken.length > 0 && constantTimeEquals(hostToken, room.hostReconnectToken);
    const missingRequiredSession = Boolean(requireHostSession && room.hostId != null && !ownerOk);

    if (wrongHostSession || missingRequiredSession || (!tokenOk && !ownerOk)) {
      return failJoinRateLimit(clientIp, rateMsg, { ok: false, code: 'FORBIDDEN', error: 'Invalid host reclaim credentials.' });
    }

    detachSocket(socket);
    rebindSocketToRoom(room.hostSocketId, socket, room.code, { roomCode: room.code, role: 'host' });
    room.hostSocketId = socket.id;
    room.lastActivityAt = Date.now();
    emitChannels(room);
    return { ok: true, room };
  }

  function startGame({ socketId, roomCode }) {
    const room = rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found.' };
    if (room.hostSocketId !== socketId) {
      return { ok: false, code: 'FORBIDDEN', error: 'Only the Host can start the game.' };
    }
    if (room.gameState) {
      return { ok: false, code: 'GAME_IN_PROGRESS', error: 'Game is already in progress.' };
    }
    const seatsArr = Array.from(room.seats.values());
    if (seatsArr.length < 2) {
      return { ok: false, code: 'NOT_ENOUGH_PLAYERS', error: 'At least 2 players are needed to start.' };
    }

    // Re-enforce spicy_18 safety (demo lock + youth isolation + 18+ seat confirmation) right before game launch
    if (room.isDemo && room.modifier === 'spicy_18') {
      room.modifier = 'weird_wild';
    }
    room.modifier = sanitizeModifier(room.modifier, room.tier, seatsArr);
    if (room.modifier === 'spicy_18' && seatsArr.some((seat) => !seat.isBot && !seat.confirmed18Plus)) {
      room.modifier = 'classic';
    }

    const plugin = getPlugin(room.gameId);
    const itemCount = typeof plugin.getItemCount === 'function' ? plugin.getItemCount(room) : room.totalRounds;
    const items = selectItemsForRoom(room, itemCount);
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, code: 'NO_ELIGIBLE_ITEMS', error: 'No eligible content items available for these settings.' };
    }
    room.gameState = plugin.createGameState({ seats: seatsArr, items, room, voteDurationMs });

    syncRoomTimer(room);
    emitChannels(room);
    return { ok: true, room };
  }

  function applyPlayerAction({ socketId, seatIdOverride, roomCode, action }) {
    const mapping = socketId ? socketToRoom.get(socketId) : null;
    const code = normalizeRoomCode(roomCode) || (mapping && mapping.roomCode) || '';
    const room = rooms.get(code);
    if (!room || !room.gameState) {
      return { ok: false, code: 'NO_ACTIVE_GAME', error: 'No active game in this room.' };
    }

    const plugin = getPlugin(room.gameId);
    const allowedActions = plugin.allowedPlayerActions || PLAYER_ACTION_TYPES;
    if (!action || typeof action !== 'object' || !allowedActions.has(action.type)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Action not allowed for players.' };
    }

    // Pass-around topology lets the Host submit votes for a chosen human seat
    let actingSeatId = null;
    if (room.topology === 'pass_around' && room.hostSocketId === socketId && seatIdOverride) {
      actingSeatId = seatIdOverride;
    } else if (mapping && mapping.role === 'player' && mapping.roomCode === code) {
      actingSeatId = mapping.seatId;
    }

    const seat = actingSeatId ? room.seats.get(actingSeatId) : null;
    if (!seat || seat.isBot) {
      return { ok: false, code: 'FORBIDDEN', error: 'Not a seated player in this room.' };
    }

    return dispatchReducerAction(room, plugin, Object.assign({}, action, { seatId: actingSeatId, isHost: false }));
  }

  function applyBotAction({ roomCode, seatId, action }) {
    const room = rooms.get(normalizeRoomCode(roomCode));
    if (!room || !room.gameState) {
      return { ok: false, code: 'NO_ACTIVE_GAME', error: 'No active game in this room.' };
    }
    const plugin = getPlugin(room.gameId);
    const allowedActions = plugin.allowedPlayerActions || PLAYER_ACTION_TYPES;
    if (!action || typeof action !== 'object' || !allowedActions.has(action.type)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Action not allowed for bots.' };
    }
    const seat = room.seats.get(seatId);
    if (!seat || !seat.isBot) {
      return { ok: false, code: 'FORBIDDEN', error: 'Seat is not a bot.' };
    }

    return dispatchReducerAction(room, plugin, Object.assign({}, action, { seatId, isHost: false }));
  }

  function applyHostAction({ socketId, roomCode, action }) {
    const mapping = socketToRoom.get(socketId);
    const code = normalizeRoomCode(roomCode) || (mapping && mapping.roomCode) || '';
    const room = rooms.get(code);
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found.' };
    if (room.hostSocketId !== socketId) {
      return { ok: false, code: 'FORBIDDEN', error: 'Only the Host can run MC controls.' };
    }

    if (action && action.type === 'KICK_SEAT') {
      const targetSeatId = typeof action.seatId === 'string' ? action.seatId : '';
      const seat = room.seats.get(targetSeatId);
      if (!seat || seat.isBot) {
        return { ok: false, code: 'SEAT_NOT_FOUND', error: 'Player seat not found.' };
      }
      if (seat.socketId) {
        const kickedSocket = getSocketById(namespace, seat.socketId);
        socketToRoom.delete(seat.socketId);
        leaveSocketRoom(kickedSocket, room.code);
        if (kickedSocket) {
          kickedSocket.emit(ARCADE_EVENTS.ERROR, {
            ok: false,
            code: 'KICKED',
            error: 'You were removed from the room by the Host.',
          });
        }
      }
      if (!room.gameState) {
        room.seats.delete(targetSeatId);
      } else {
        seat.connected = false;
        seat.kicked = true;
        seat.reconnectToken = null;
        seat.socketId = null;
      }
      emitChannels(room);
      return { ok: true, room };
    }

    if (action && action.type === 'RETURN_LOBBY') {
      clearRoomTimer(room.code);
      room.gameState = null;
      for (const [sid, s] of Array.from(room.seats.entries())) {
        if (!s.connected && !s.isBot) room.seats.delete(sid);
      }
      emitChannels(room);
      return { ok: true, room };
    }

    if (!room.gameState) {
      return { ok: false, code: 'NO_ACTIVE_GAME', error: 'No active game.' };
    }

    const plugin = getPlugin(room.gameId);
    const allowedHostActions = plugin.allowedHostActions || HOST_ACTION_TYPES;
    if (!action || typeof action !== 'object' || !allowedHostActions.has(action.type)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Action not allowed for Host MC controls.' };
    }
    const sanitizedAction = typeof plugin.sanitizeHostAction === 'function'
      ? Object.assign({ isHost: true }, plugin.sanitizeHostAction(action))
      : { type: action.type, isHost: true };
    return dispatchReducerAction(room, plugin, sanitizedAction);
  }

  function handleDisconnect(socketId) {
    const mapping = socketToRoom.get(socketId);
    if (!mapping) return;
    socketToRoom.delete(socketId);

    const room = rooms.get(mapping.roomCode);
    if (!room) return;

    if (mapping.role === 'player' && mapping.seatId) {
      const seat = room.seats.get(mapping.seatId);
      if (seat && seat.socketId === socketId) {
        if (!room.gameState && !seat.isBot) {
          // H4: Free disconnected lobby seats immediately so abandoned/flood sockets cannot hold room capacity
          room.seats.delete(mapping.seatId);
        } else {
          seat.connected = false;
        }
        emitChannels(room);
      }
    } else if (mapping.role === 'host' && room.hostSocketId === socketId) {
      room.hostSocketId = null;
    }
  }

  function listHostRooms({ hostUser = null, clientIp = 'unknown' } = {}) {
    pruneExpiredRooms();
    const ownerId = hostUser && hostUser.id != null ? hostUser.id : null;
    const out = [];
    for (const r of rooms.values()) {
      if (r.isDemo) continue;
      const owned = ownerId != null
        ? r.hostId === ownerId
        : (r.hostId == null && clientIp && clientIp !== 'unknown' && r.hostIp === clientIp);
      if (!owned) continue;
      out.push({
        roomCode: r.code,
        gameId: r.gameId,
        mode: r.mode,
        status: r.gameState ? 'PLAYING' : 'LOBBY',
        seatCount: r.seats.size,
        totalRounds: r.totalRounds,
        tier: r.tier,
        modifier: r.modifier,
        createdAt: r.createdAt,
        hostToken: r.hostReconnectToken,
      });
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  function closeRoom({ socketId = null, roomCode, hostUser = null, clientIp = 'unknown', hostToken = null }) {
    const code = normalizeRoomCode(roomCode);
    const room = rooms.get(code);
    if (!room || room.isDemo) {
      return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found.' };
    }
    const isActiveHost = Boolean(socketId && room.hostSocketId === socketId);
    const isAccountOwner = Boolean(hostUser && hostUser.id != null && room.hostId === hostUser.id);
    const isLanOwner = Boolean(room.hostId == null && clientIp && clientIp !== 'unknown' && room.hostIp === clientIp);
    const hasValidToken = typeof hostToken === 'string' && hostToken.length > 0 && constantTimeEquals(hostToken, room.hostReconnectToken);
    if (!isActiveHost && !isAccountOwner && !isLanOwner && !hasValidToken) {
      return { ok: false, code: 'FORBIDDEN', error: 'Only the Host can close this room.' };
    }
    for (const seat of room.seats.values()) {
      if (seat.socketId) {
        const pSock = getSocketById(namespace, seat.socketId);
        leaveSocketRoom(pSock, code);
        if (pSock) {
          pSock.emit(ARCADE_EVENTS.ERROR, {
            ok: false,
            code: 'ROOM_CLOSED',
            error: 'The Host closed this room.',
          });
        }
      }
    }
    if (room.hostSocketId) {
      leaveSocketRoom(getSocketById(namespace, room.hostSocketId), code);
    }
    deleteRoom(code);
    return { ok: true, roomCode: code };
  }

  function getRoom(roomCode) {
    return rooms.get(normalizeRoomCode(roomCode)) || null;
  }

  return {
    MAX_ROOMS,
    MAX_ROOMS_PER_HOST,
    DEMO_ROOM_TTL_MS,
    addChannelListener,
    createRoom,
    deleteRoom,
    closeRoom,
    listHostRooms,
    pruneExpiredRooms,
    updateRoomConfig,
    joinRoom,
    rejoinRoom,
    reclaimHost,
    startGame,
    applyPlayerAction,
    applyBotAction,
    applyHostAction,
    handleDisconnect,
    getRoom,
    buildPublicState,
    buildPrivateState,
    buildMcState,
    roomCount: () => rooms.size,
  };
}

module.exports = {
  createRoomManager,
  getSocketById,
  MAX_ROOMS,
  MAX_ROOMS_PER_HOST,
};
