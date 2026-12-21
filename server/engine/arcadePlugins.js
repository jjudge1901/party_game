'use strict';

/* ============================================================
   Double J's Arcade — Built-In Game Plugin Registry (S18)
   Loads pre-generated local packs and registers isomorphic
   game reducers for RoomManager (0 default runtime LLM calls).
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');

const {
  isYouthTier,
  canEnableSpicy,
  shuffleArray,
} = require('../../public/shared/arcade-config');
const wouldYouRather = require('../../public/shared/games/wouldYouRather');
const dontSayIt = require('../../public/shared/games/dontSayIt');

const WYR_PLAYER_ACTIONS = new Set(['VOTE']);
const WYR_HOST_ACTIONS = new Set(['REVEAL_NOW', 'NEXT_ROUND', 'END_GAME', 'TIMER_EXPIRED']);

function loadJsonArray(packPath, defaultFile, key) {
  const target = packPath || path.join(__dirname, '..', '..', 'data', defaultFile);
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  return Array.isArray(parsed[key]) ? parsed[key] : [];
}

function selectPackItems(pool, { room, count, usedIds, db }) {
  const allowSpicy = room.modifier === 'spicy_18' && canEnableSpicy(room.tier, Array.from(room.seats.values()));
  const eligible = pool.filter((p) => {
    const isItemSpicy = Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18');
    if (isItemSpicy && !allowSpicy) return false;
    if (allowSpicy) return isItemSpicy;
    const tierMatch = Array.isArray(p.tiers) && p.tiers.includes(room.tier);
    const modMatch = Array.isArray(p.modifiers) && p.modifiers.includes(room.modifier);
    return tierMatch && modMatch;
  });
  if (eligible.length < count && !allowSpicy) {
    const fallback = pool.filter((p) => {
      const isItemSpicy = Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18');
      return !isItemSpicy && Array.isArray(p.tiers) && p.tiers.includes(room.tier);
    });
    const existingIds = new Set(eligible.map((p) => p.id));
    for (const p of fallback) {
      if (!existingIds.has(p.id)) eligible.push(p);
    }
  }
  if (eligible.length < count && !allowSpicy) {
    const youthRoom = isYouthTier(room.tier);
    const broadFallback = pool.filter((p) => {
      if (Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18')) return false;
      if (youthRoom) return Array.isArray(p.tiers) && p.tiers.some((t) => isYouthTier(t));
      return true;
    });
    const existingIds = new Set(eligible.map((p) => p.id));
    for (const p of broadFallback) {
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
  const prompts = loadJsonArray(packPath, 'wouldYouRatherPack.json', 'prompts');
  return {
    id: 'would_you_rather',
    reducer: wouldYouRather,
    allowedPlayerActions: WYR_PLAYER_ACTIONS,
    allowedHostActions: WYR_HOST_ACTIONS,
    sanitizeMode: (mode) => (mode === 'predict_spotlight' ? 'predict_spotlight' : 'split_vote'),
    selectItems(ctx) {
      return selectPackItems(prompts, ctx);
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

function createDontSayItPlugin(packPath) {
  const cards = loadJsonArray(packPath, 'tabooPack.json', 'cards');
  return {
    id: 'dont_say_it',
    reducer: dontSayIt,
    allowedPlayerActions: new Set(['START_TURN', 'CORRECT', 'BUZZ', 'SKIP', 'ACTIVATE_JJ']),
    allowedHostActions: new Set(['START_TURN', 'CORRECT', 'BUZZ', 'SKIP', 'ACTIVATE_JJ', 'END_TURN', 'NEXT_TURN', 'END_GAME', 'TIMER_EXPIRED']),
    sanitizeMode: dontSayIt.sanitizeMode,
    getItemCount: (room) => Math.max(24, room.totalRounds * 6),
    selectItems(ctx) {
      return selectPackItems(cards, ctx);
    },
    createGameState({ seats, items, room }) {
      return dontSayIt.createInitialState({
        seats,
        cards: items,
        mode: room.mode,
        topology: room.topology,
        tier: room.tier,
        modifier: room.modifier,
        totalRounds: room.totalRounds,
      });
    },
  };
}

function createDefaultPlugins({ wyrPackPath = null, tabooPackPath = null } = {}) {
  return {
    would_you_rather: createWouldYouRatherPlugin(wyrPackPath),
    dont_say_it: createDontSayItPlugin(tabooPackPath),
  };
}

module.exports = {
  createDefaultPlugins,
  createWouldYouRatherPlugin,
  createDontSayItPlugin,
  selectPackItems,
  WYR_PLAYER_ACTIONS,
  WYR_HOST_ACTIONS,
};
