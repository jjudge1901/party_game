'use strict';

/* ============================================================
   GameArcade — Built-in Node 24 SQLite WAL Store (server/db.js)
   Manages hosts, family profiles, synced offline games, and
   per-host prompt deduplication with zero external npm deps.
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DAILY_TOKEN_CAP = Number(process.env.DAILY_TOKEN_CAP) || 50000;

function resolveDbPath(customPath) {
  if (customPath) return customPath;
  const dataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(__dirname, '..', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'arcade.sqlite');
}

function todayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

function createArcadeDb(customPath) {
  const dbPath = resolveDbPath(customPath);
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  db.exec('PRAGMA busy_timeout = 5000;');
  if (dbPath !== ':memory:') {
    const modeRow = db.prepare('PRAGMA journal_mode;').get();
    if (!modeRow || String(modeRow.journal_mode || '').toLowerCase() !== 'wal') {
      db.exec('PRAGMA journal_mode = WAL;');
    }
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS hosts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      daily_tokens INTEGER NOT NULL DEFAULT 0,
      token_day TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      emoji TEXT NOT NULL DEFAULT '🎮',
      default_tier TEXT NOT NULL DEFAULT 'family_5_12',
      games_played INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      total_points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS synced_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      client_game_uuid TEXT NOT NULL UNIQUE,
      game_id TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS used_prompts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL,
      prompt_id TEXT NOT NULL,
      used_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_profiles_host ON profiles(host_id);
    CREATE INDEX IF NOT EXISTS idx_used_prompts_host_game ON used_prompts(host_id, game_id);
  `);

  const stmts = {
    insertHost: db.prepare(
      'INSERT INTO hosts (username, password_hash, daily_tokens, token_day, created_at) VALUES (?, ?, 0, ?, ?)'
    ),
    getHostByUsername: db.prepare(
      'SELECT id, username, password_hash, daily_tokens, token_day, created_at FROM hosts WHERE username = ?'
    ),
    getHostById: db.prepare(
      'SELECT id, username, daily_tokens, token_day, created_at FROM hosts WHERE id = ?'
    ),
    updateHostTokens: db.prepare(
      'UPDATE hosts SET daily_tokens = ?, token_day = ? WHERE id = ?'
    ),
    listProfiles: db.prepare(
      'SELECT id, host_id, display_name, emoji, default_tier, games_played, wins, total_points, created_at FROM profiles WHERE host_id = ? ORDER BY id ASC'
    ),
    getProfileById: db.prepare(
      'SELECT id, host_id, display_name, emoji, default_tier, games_played, wins, total_points, created_at FROM profiles WHERE id = ? AND host_id = ?'
    ),
    insertProfile: db.prepare(
      'INSERT INTO profiles (host_id, display_name, emoji, default_tier, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    deleteProfile: db.prepare(
      'DELETE FROM profiles WHERE id = ? AND host_id = ?'
    ),
    getSyncedGame: db.prepare(
      'SELECT id, host_id, client_game_uuid, game_id, summary_json, synced_at FROM synced_games WHERE client_game_uuid = ?'
    ),
    insertSyncedGame: db.prepare(
      'INSERT INTO synced_games (host_id, client_game_uuid, game_id, summary_json, synced_at) VALUES (?, ?, ?, ?, ?)'
    ),
    insertUsedPrompt: db.prepare(
      'INSERT INTO used_prompts (host_id, game_id, prompt_id, used_at) VALUES (?, ?, ?, ?)'
    ),
    listUsedPrompts: db.prepare(
      'SELECT prompt_id FROM used_prompts WHERE host_id = ? AND game_id = ? ORDER BY id DESC LIMIT ?'
    ),
    clearUsedPrompts: db.prepare(
      'DELETE FROM used_prompts WHERE host_id = ? AND game_id = ?'
    ),
  };

  function createHost(username, passwordHash) {
    const clean = String(username || '').trim();
    if (clean.length < 2 || clean.length > 32) {
      throw new Error('Username must be between 2 and 32 characters.');
    }
    const now = new Date().toISOString();
    const res = stmts.insertHost.run(clean, passwordHash, todayUtcDate(), now);
    return {
      id: Number(res.lastInsertRowid),
      username: clean,
      daily_tokens: 0,
      token_day: todayUtcDate(),
      created_at: now,
    };
  }

  function getHostByUsername(username) {
    return stmts.getHostByUsername.get(String(username || '').trim()) || null;
  }

  function getHostById(id) {
    return stmts.getHostById.get(Number(id)) || null;
  }

  function recordHostTokens(hostId, tokensUsed, dailyCap = DEFAULT_DAILY_TOKEN_CAP) {
    const host = getHostById(hostId);
    if (!host) throw new Error(`Host ${hostId} not found.`);
    const today = todayUtcDate();
    const current = host.token_day === today ? host.daily_tokens : 0;
    const nextTotal = current + Math.max(0, Number(tokensUsed) || 0);
    if (nextTotal > dailyCap) {
      return { allowed: false, dailyTokens: current, dailyCap };
    }
    stmts.updateHostTokens.run(nextTotal, today, host.id);
    return { allowed: true, dailyTokens: nextTotal, dailyCap };
  }

  function listProfiles(hostId) {
    return stmts.listProfiles.all(Number(hostId));
  }

  function createProfile(hostId, { displayName, emoji = '🎮', defaultTier = 'family_5_12' }) {
    const cleanName = String(displayName || '').trim();
    if (cleanName.length < 1 || cleanName.length > 24) {
      throw new Error('Profile name must be 1–24 characters.');
    }
    const now = new Date().toISOString();
    const res = stmts.insertProfile.run(
      Number(hostId),
      cleanName,
      String(emoji || '🎮').slice(0, 8),
      String(defaultTier || 'family_5_12'),
      now
    );
    return stmts.getProfileById.get(Number(res.lastInsertRowid), Number(hostId));
  }

  function deleteProfile(hostId, profileId) {
    const res = stmts.deleteProfile.run(Number(profileId), Number(hostId));
    return res.changes > 0;
  }

  function recordSyncedGame(hostId, { clientGameUuid, gameId, summary }) {
    const uuid = String(clientGameUuid || '').trim();
    if (!uuid || uuid.length > 80) {
      throw new Error('clientGameUuid is required.');
    }
    const existing = stmts.getSyncedGame.get(uuid);
    if (existing) {
      return { duplicate: true, record: existing };
    }
    const now = new Date().toISOString();
    stmts.insertSyncedGame.run(
      Number(hostId),
      uuid,
      String(gameId || 'unknown'),
      JSON.stringify(summary || {}),
      now
    );
    return { duplicate: false, record: stmts.getSyncedGame.get(uuid) };
  }

  function markPromptsUsed(hostId, gameId, promptIds) {
    if (!hostId || !Array.isArray(promptIds) || promptIds.length === 0) return;
    const validIds = promptIds.filter(Boolean);
    if (validIds.length === 0) return;
    const now = new Date().toISOString();
    const numericHostId = Number(hostId);
    const gameKey = String(gameId);
    db.exec('BEGIN');
    try {
      for (const pid of validIds) {
        stmts.insertUsedPrompt.run(numericHostId, gameKey, String(pid), now);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function getUsedPromptIds(hostId, gameId, limit = 500) {
    if (!hostId) return new Set();
    const rows = stmts.listUsedPrompts.all(Number(hostId), String(gameId), Number(limit));
    return new Set(rows.map((r) => r.prompt_id));
  }

  function clearUsedPrompts(hostId, gameId) {
    if (!hostId) return;
    stmts.clearUsedPrompts.run(Number(hostId), String(gameId));
  }

  function close() {
    db.close();
  }

  return {
    dbPath,
    createHost,
    getHostByUsername,
    getHostById,
    recordHostTokens,
    listProfiles,
    createProfile,
    deleteProfile,
    recordSyncedGame,
    markPromptsUsed,
    getUsedPromptIds,
    clearUsedPrompts,
    close,
  };
}

module.exports = {
  createArcadeDb,
  resolveDbPath,
};
