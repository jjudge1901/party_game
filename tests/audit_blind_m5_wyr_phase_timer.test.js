'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomManager } = require('../server/engine/roomManager');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const wyrRenderer = require('../public/arcade/wyrRenderer');
const { ARCADE_EVENTS } = require('../public/shared/arcade-config');

function createFakeNamespace() {
  const sockets = new Map();
  function makeSocket(id) {
    const sock = {
      id,
      emitted: [],
      emit(event, payload) { this.emitted.push({ event, payload }); },
      latest(event) {
        for (let i = this.emitted.length - 1; i >= 0; i -= 1) {
          if (this.emitted[i].event === event) return this.emitted[i].payload;
        }
        return null;
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('Blind M5: server phase timer auto-reveals AFK rounds, re-arms on NEXT_ROUND, and clears cleanly on deleteRoom', async () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns, voteDurationMs: 60 });
  const host = ns.makeSocket('m5-host');
  const p1 = ns.makeSocket('m5-p1');
  const p2 = ns.makeSocket('m5-p2');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' }, topology: 'living_room', totalRounds: 2 });
  const code = created.room.code;
  rm.joinRoom({ socket: p1, roomCode: code, name: 'Maya' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Leo' });
  rm.startGame({ socketId: host.id, roomCode: code });

  const initialPub = host.latest(ARCADE_EVENTS.PUBLIC_STATE);
  assert.equal(initialPub.game.phase, 'PROMPT_VOTE');
  assert.equal(typeof initialPub.game.phaseEndsAt, 'number');
  assert.equal(typeof p1.latest(ARCADE_EVENTS.PRIVATE_STATE).phaseEndsAt, 'number');

  // Only p1 votes; p2 is AFK/offline -> server timer must auto-dispatch TIMER_EXPIRED and reveal
  rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'VOTE', choice: 'A' } });
  assert.equal(rm.getRoom(code).gameState.phase, 'PROMPT_VOTE');

  await new Promise((resolve) => setTimeout(resolve, 110));

  const revealedPub = host.latest(ARCADE_EVENTS.PUBLIC_STATE);
  assert.equal(revealedPub.game.phase, 'REVEAL_DEBATE', 'AFK round must auto-reveal when phaseEndsAt expires');
  assert.equal(revealedPub.game.phaseEndsAt, null, 'REVEAL_DEBATE must clear phaseEndsAt');
  assert.equal(revealedPub.game.reveal.votesA.length, 1);

  // Advancing to Round 2 arms a fresh timer
  rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'NEXT_ROUND' } });
  const round2Pub = host.latest(ARCADE_EVENTS.PUBLIC_STATE);
  assert.equal(round2Pub.game.phase, 'PROMPT_VOTE');
  assert.equal(round2Pub.game.roundNumber, 2);
  assert.equal(typeof round2Pub.game.phaseEndsAt, 'number');

  // Deleting the room cancels the pending timer cleanly (no crash or ghost emit after timer window)
  const emitsBeforeDelete = host.emitted.length;
  rm.deleteRoom(code);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(host.emitted.length, emitsBeforeDelete, 'Deleted room timer must not fire');
});

test('Blind M5: pass_around and car_mode disable auto-expiring vote timers', () => {
  const prompts = [{ id: 'p1', optionA: 'A', optionB: 'B' }];
  const seats = [{ seatId: 's1', name: 'Alice' }, { seatId: 's2', name: 'Bob' }];

  const passState = wouldYouRather.createInitialState({ seats, prompts, topology: 'pass_around', now: 1000 });
  assert.equal(passState.phaseEndsAt, null);

  const carState = wouldYouRather.createInitialState({ seats, prompts, topology: 'car_mode', now: 1000 });
  assert.equal(carState.phaseEndsAt, null);

  const liveState = wouldYouRather.createInitialState({ seats, prompts, topology: 'living_room', now: 1000 });
  assert.equal(liveState.phaseEndsAt, 1000 + wouldYouRather.VOTE_DURATION_MS);
});

test('Blind M5 UI: WyrRenderer renders countdown badges with urgent styling and HTML surfaces include timer pills', () => {
  const makeEl = () => {
    const classes = new Set(['hidden']);
    return {
      textContent: '',
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
        },
        contains(c) { return classes.has(c); },
      },
    };
  };

  const tvTimer = makeEl();
  wyrRenderer.renderCountdownBadge(tvTimer, 10_000 + 18_200, 10_000);
  assert.equal(tvTimer.textContent, '⏱ 19s');
  assert.equal(tvTimer.classList.contains('hidden'), false);
  assert.equal(tvTimer.classList.contains('timer-urgent'), false);

  wyrRenderer.renderCountdownBadge(tvTimer, 10_000 + 4_100, 10_000);
  assert.equal(tvTimer.textContent, '⏱ 5s');
  assert.equal(tvTimer.classList.contains('timer-urgent'), true);

  wyrRenderer.renderCountdownBadge(tvTimer, null, 10_000);
  assert.equal(tvTimer.classList.contains('hidden'), true);
  assert.equal(tvTimer.classList.contains('timer-urgent'), false);

  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');
  const demoHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.html'), 'utf8');
  assert.ok(indexHtml.includes('id="boardTimerBadge"'));
  assert.ok(indexHtml.includes('id="playerTimerBadge"'));
  assert.ok(demoHtml.includes('id="demoTimerPill"'));
  assert.ok(demoHtml.includes('id="demoPhoneTimer"'));
});
