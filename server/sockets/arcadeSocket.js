'use strict';

/* ============================================================
   GameArcade — Isolated /arcade Socket.IO Namespace Handler
   ============================================================ */

const { ARCADE_EVENTS } = require('../../public/shared/arcade-config');
const { START_DEMO_EVENT } = require('../engine/demoSandbox');

function safeArcadeOn(socket, event, handler) {
  socket.on(event, (...args) => {
    try {
      return handler(...args);
    } catch (err) {
      const msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : 'Unexpected error';
      console.error(`[Arcade] Handler error on ${event}:`, msg);
      const replyErr = { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid request payload.' };
      if (event !== 'disconnect') {
        socket.emit(ARCADE_EVENTS.ERROR, replyErr);
      }
      const maybeAck = args.length > 0 && typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
      if (maybeAck) maybeAck(replyErr);
      return undefined;
    }
  });
}

function registerArcadeSocket(arcadeNamespace, {
  auth,
  arcadeDb,
  roomManager,
  demoSandbox,
  sessionSecret,
  sessionRevocations,
  joinRateLimiter,
  isLoopbackAddress,
}) {
  if (!arcadeNamespace) return;

  arcadeNamespace.on('connection', (socket) => {
    const cookies = auth.parseCookies(socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie);
    const sessionToken = cookies[auth.SESSION_COOKIE_NAME];
    const isLocalLanHost = !auth.isCloudMode() && isLoopbackAddress(socket.handshake && socket.handshake.address);

    function isSessionRevoked() {
      return Boolean(sessionToken && sessionRevocations && sessionRevocations.isRevoked(sessionToken));
    }

    function rejectRevokedHost(reply) {
      const err = { ok: false, code: 'HOST_AUTH_REQUIRED', error: 'Your host session was signed out. Sign in again to continue.' };
      socket.emit(ARCADE_EVENTS.ERROR, err);
      return reply(err);
    }

    function resolveHostUser() {
      if (!sessionToken) return null;
      if (sessionRevocations && sessionRevocations.isRevoked(sessionToken)) return null;
      const session = auth.verifySessionToken(sessionToken, sessionSecret);
      return session ? arcadeDb.getHostById(session.hostId) : null;
    }

    function ensureActiveHostSession(roomCode) {
      const room = roomManager.getRoom(roomCode);
      if (!room || room.hostId == null) return null;
      const hostUser = resolveHostUser();
      if (!hostUser || hostUser.id !== room.hostId) {
        return { ok: false, code: 'HOST_AUTH_REQUIRED', error: 'Host session expired or signed out. Sign in again.' };
      }
      return null;
    }

    safeArcadeOn(socket, ARCADE_EVENTS.CREATE_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const hostUser = resolveHostUser();
      if (!hostUser && !isLocalLanHost) {
        const err = { ok: false, code: 'HOST_AUTH_REQUIRED', error: 'Sign in as a Host to create a room.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.createRoom({
        hostSocket: socket,
        hostUser: hostUser || { id: null, username: 'Local Host' },
        topology: cfg.topology,
        tier: cfg.tier,
        modifier: cfg.modifier,
        gameId: cfg.gameId,
        mode: cfg.mode,
        totalRounds: cfg.totalRounds,
        clientIp: auth.getClientIp(socket),
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      return reply({ ok: true, roomCode: result.room.code, hostToken: result.room.hostReconnectToken });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.RECLAIM_HOST, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const ip = auth.getClientIp(socket);
      if (joinRateLimiter.isBlocked(ip)) {
        const err = { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid host reclaim attempts. Wait 1 minute and try again.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const data = (payload && typeof payload === 'object') ? payload : {};
      const hostUser = resolveHostUser();
      const result = roomManager.reclaimHost({
        socket,
        roomCode: data.roomCode,
        hostToken: data.hostToken,
        hostUser,
        requireHostSession: auth.isCloudMode(),
        clientIp: ip,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true, roomCode: result.room.code } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.UPDATE_ROOM_CONFIG, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (isSessionRevoked()) return rejectRevokedHost(reply);
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const authErr = ensureActiveHostSession(cfg.roomCode);
      if (authErr) { socket.emit(ARCADE_EVENTS.ERROR, authErr); return reply(authErr); }
      const result = roomManager.updateRoomConfig({
        socketId: socket.id,
        roomCode: cfg.roomCode,
        gameId: cfg.gameId,
        topology: cfg.topology,
        tier: cfg.tier,
        modifier: cfg.modifier,
        mode: cfg.mode,
        totalRounds: cfg.totalRounds,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.LIST_MY_ROOMS, (_payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const hostUser = resolveHostUser();
      if (!hostUser && !isLocalLanHost) {
        return reply({ ok: true, rooms: [] });
      }
      const rooms = roomManager.listHostRooms({
        hostUser,
        clientIp: auth.getClientIp(socket),
      });
      return reply({ ok: true, rooms });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.CLOSE_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (isSessionRevoked()) return rejectRevokedHost(reply);
      const data = (payload && typeof payload === 'object') ? payload : {};
      const authErr = ensureActiveHostSession(data.roomCode);
      if (authErr) { socket.emit(ARCADE_EVENTS.ERROR, authErr); return reply(authErr); }
      const hostUser = resolveHostUser();
      const result = roomManager.closeRoom({
        socketId: socket.id,
        roomCode: data.roomCode,
        hostUser,
        clientIp: auth.getClientIp(socket),
        hostToken: data.hostToken,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result);
    });

    safeArcadeOn(socket, START_DEMO_EVENT, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const result = demoSandbox.createDemoSession({
        hostSocket: socket,
        topology: cfg.topology,
        mode: cfg.mode,
        tier: cfg.tier,
        totalRounds: cfg.totalRounds,
        clientIp: auth.getClientIp(socket),
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      return reply({ ok: true, roomCode: result.roomCode, botCount: result.botSeatIds.length });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.JOIN_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const ip = auth.getClientIp(socket);
      if (joinRateLimiter.isBlocked(ip)) {
        const err = { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid room codes. Wait 1 minute and try again.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.joinRoom({
        socket,
        roomCode: data.roomCode,
        name: data.name,
        emoji: data.emoji,
        tier: data.tier,
        confirmed18Plus: Boolean(data.confirmed18Plus),
        clientIp: ip,
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      if (demoSandbox.isDemoRoom(result.room.code)) {
        demoSandbox.bindHumanSeat(result.room.code, result.seat.seatId);
      }
      return reply({ ok: true, roomCode: result.room.code, seatId: result.seat.seatId, reconnectToken: result.seat.reconnectToken });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.REJOIN_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const ip = auth.getClientIp(socket);
      if (joinRateLimiter.isBlocked(ip)) {
        const err = { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid reconnect attempts. Wait 1 minute and try again.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.rejoinRoom({
        socket,
        roomCode: data.roomCode,
        seatId: data.seatId,
        reconnectToken: data.reconnectToken,
        clientIp: ip,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true, roomCode: result.room.code, seatId: result.seat.seatId } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.START_GAME, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (isSessionRevoked()) return rejectRevokedHost(reply);
      const data = (payload && typeof payload === 'object') ? payload : {};
      const authErr = ensureActiveHostSession(data.roomCode);
      if (authErr) { socket.emit(ARCADE_EVENTS.ERROR, authErr); return reply(authErr); }
      const result = roomManager.startGame({ socketId: socket.id, roomCode: data.roomCode });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.PLAYER_ACTION, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.applyPlayerAction({
        socketId: socket.id,
        roomCode: data.roomCode,
        seatIdOverride: data.seatId,
        action: data.action,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.HOST_ACTION, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (isSessionRevoked()) return rejectRevokedHost(reply);
      const data = (payload && typeof payload === 'object') ? payload : {};
      const authErr = ensureActiveHostSession(data.roomCode);
      if (authErr) { socket.emit(ARCADE_EVENTS.ERROR, authErr); return reply(authErr); }
      const result = roomManager.applyHostAction({
        socketId: socket.id,
        roomCode: data.roomCode,
        action: data.action,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, 'disconnect', () => {
      demoSandbox.handleHostDisconnect(socket.id);
      roomManager.handleDisconnect(socket.id);
    });
  });
}

module.exports = { registerArcadeSocket, safeArcadeOn };
