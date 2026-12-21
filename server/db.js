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
const DEFAULT_MAX_PROFILES_PER_HOST = 24;
const DEFAULT_MAX_SYNCED_GAMES_PER_HOST = 500;
const DEFAULT_MAX_SYNC_SUMMARY_BYTES = 8192;

function createCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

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

function createArcadeDb(customPath, options = {}) {
  const maxProfilesPerHost = Number.isInteger(options.maxProfilesPerHost) && options.maxProfilesPerHost > 0
    ? options.maxProfilesPerHost
    : DEFAULT_MAX_PROFILES_PER_HOST;
  const maxSyncedGamesPerHost = Number.isInteger(options.maxSyncedGamesPerHost) && options.maxSyncedGamesPerHost > 0
    ? options.maxSyncedGamesPerHost
    : DEFAULT_MAX_SYNCED_GAMES_PER_HOST;
  const maxSyncSummaryBytes = Number.isInteger(options.maxSyncSummaryBytes) && options.maxSyncSummaryBytes > 0
    ? options.maxSyncSummaryBytes
    : DEFAULT_MAX_SYNC_SUMMARY_BYTES;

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
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS synced_games (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      client_game_uuid TEXT NOT NULL,
      game_id TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      UNIQUE(host_id, client_game_uuid)
    );

    CREATE TABLE IF NOT EXISTS used_prompts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      game_id TEXT NOT NULL,
      prompt_id TEXT NOT NULL,
      used_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_profiles_host ON profiles(host_id);
    CREATE INDEX IF NOT EXISTS idx_synced_games_host ON synced_games(host_id);
    CREATE INDEX IF NOT EXISTS idx_used_prompts_host_game ON used_prompts(host_id, game_id);
    DELETE FROM used_prompts
      WHERE id NOT IN (SELECT MAX(id) FROM used_prompts GROUP BY host_id, game_id, prompt_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_used_prompts_unique ON used_prompts(host_id, game_id, prompt_id);
    CREATE TABLE IF NOT EXISTS revoked_sessions (
      token_hash TEXT PRIMARY KEY,
      exp_ms INTEGER NOT NULL
    );
  `);

  // L4 migration: upgrade legacy synced_games tables that had a global client_game_uuid UNIQUE constraint
  const syncedSchemaRow = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'synced_games'"
  ).get();
  if (syncedSchemaRow && /client_game_uuid\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(String(syncedSchemaRow.sql || ''))) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE synced_games_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
          client_game_uuid TEXT NOT NULL,
          game_id TEXT NOT NULL,
          summary_json TEXT NOT NULL,
          synced_at TEXT NOT NULL,
          UNIQUE(host_id, client_game_uuid)
        );
        INSERT INTO synced_games_v2 (id, host_id, client_game_uuid, game_id, summary_json, synced_at)
        SELECT id, host_id, client_game_uuid, game_id, summary_json, synced_at FROM synced_games;
        DROP TABLE synced_games;
        ALTER TABLE synced_games_v2 RENAME TO synced_games;
        CREATE INDEX IF NOT EXISTS idx_synced_games_host ON synced_games(host_id);
      `);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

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
      'SELECT id, host_id, display_name, emoji, default_tier, created_at FROM profiles WHERE host_id = ? ORDER BY id ASC'
    ),
    countProfilesForHost: db.prepare(
      'SELECT COUNT(*) AS cnt FROM profiles WHERE host_id = ?'
    ),
    getProfileById: db.prepare(
      'SELECT id, host_id, display_name, emoji, default_tier, created_at FROM profiles WHERE id = ? AND host_id = ?'
    ),
    insertProfile: db.prepare(
      'INSERT INTO profiles (host_id, display_name, emoji, default_tier, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    deleteProfile: db.prepare(
      'DELETE FROM profiles WHERE id = ? AND host_id = ?'
    ),
    getSyncedGame: db.prepare(
      'SELECT id, host_id, client_game_uuid, game_id, summary_json, synced_at FROM synced_games WHERE host_id = ? AND client_game_uuid = ?'
    ),
    countSyncedGamesForHost: db.prepare(
      'SELECT COUNT(*) AS cnt FROM synced_games WHERE host_id = ?'
    ),
    insertSyncedGame: db.prepare(
      'INSERT INTO synced_games (host_id, client_game_uuid, game_id, summary_json, synced_at) VALUES (?, ?, ?, ?, ?)'
    ),
    insertUsedPrompt: db.prepare(
      'INSERT OR REPLACE INTO used_prompts (host_id, game_id, prompt_id, used_at) VALUES (?, ?, ?, ?)'
    ),
    deleteUsedPromptId: db.prepare(
      'DELETE FROM used_prompts WHERE host_id = ? AND game_id = ? AND prompt_id = ?'
    ),
    pruneUsedPrompts: db.prepare(
      'DELETE FROM used_prompts WHERE host_id = ? AND game_id = ? AND id NOT IN (SELECT id FROM used_prompts WHERE host_id = ? AND game_id = ? ORDER BY id DESC LIMIT ?)'
    ),
    listUsedPrompts: db.prepare(
      'SELECT prompt_id FROM used_prompts WHERE host_id = ? AND game_id = ? ORDER BY id DESC LIMIT ?'
    ),
    clearUsedPrompts: db.prepare(
      'DELETE FROM used_prompts WHERE host_id = ? AND game_id = ?'
    ),
    upsertRevokedSession: db.prepare(
      'INSERT OR REPLACE INTO revoked_sessions (token_hash, exp_ms) VALUES (?, ?)'
    ),
    getRevokedSession: db.prepare(
      'SELECT exp_ms FROM revoked_sessions WHERE token_hash = ?'
    ),
    deleteRevokedSession: db.prepare(
      'DELETE FROM revoked_sessions WHERE token_hash = ?'
    ),
    pruneRevokedSessions: db.prepare(
      'DELETE FROM revoked_sessions WHERE exp_ms <= ?'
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
    const clean = typeof username === 'string' ? username.trim() : '';
    if (!clean) return null;
    return stmts.getHostByUsername.get(clean) || null;
  }

  function getHostById(id) {
    return stmts.getHostById.get(Number(id)) || null;
  }

  function listProfiles(hostId) {
    return stmts.listProfiles.all(Number(hostId));
  }

  function createProfile(hostId, { displayName, emoji = '🎮', defaultTier = 'family_5_12' }) {
    const cleanName = typeof displayName === 'string' ? displayName.trim() : '';
    if (cleanName.length < 1 || cleanName.length > 24) {
      throw new Error('Profile name must be 1–24 characters.');
    }
    const numericHostId = Number(hostId);
    const countRow = stmts.countProfilesForHost.get(numericHostId);
    if (countRow && Number(countRow.cnt) >= maxProfilesPerHost) {
      throw createCodedError(
        'PROFILE_LIMIT_EXCEEDED',
        `Maximum ${maxProfilesPerHost} profiles per host reached.`
      );
    }
    const now = new Date().toISOString();
    const res = stmts.insertProfile.run(
      numericHostId,
      cleanName,
      (typeof emoji === 'string' && emoji ? emoji : '🎮').slice(0, 8),
      typeof defaultTier === 'string' && defaultTier ? defaultTier : 'family_5_12',
      now
    );
    return stmts.getProfileById.get(Number(res.lastInsertRowid), numericHostId);
  }

  function deleteProfile(hostId, profileId) {
    const res = stmts.deleteProfile.run(Number(profileId), Number(hostId));
    return res.changes > 0;
  }

  function recordSyncedGame(hostId, { clientGameUuid, gameId, summary }) {
    const uuid = typeof clientGameUuid === 'string' ? clientGameUuid.trim() : '';
    if (!uuid || uuid.length > 80) {
      throw new Error('clientGameUuid is required.');
    }
    const numericHostId = Number(hostId);
    const existing = stmts.getSyncedGame.get(numericHostId, uuid);
    if (existing) {
      return { duplicate: true, record: existing };
    }
    const summaryJson = JSON.stringify(summary || {});
    if (Buffer.byteLength(summaryJson, 'utf8') > maxSyncSummaryBytes) {
      throw createCodedError(
        'SYNC_SUMMARY_TOO_LARGE',
        `Game summary exceeds ${maxSyncSummaryBytes} bytes.`
      );
    }
    const countRow = stmts.countSyncedGamesForHost.get(numericHostId);
    if (countRow && Number(countRow.cnt) >= maxSyncedGamesPerHost) {
      throw createCodedError(
        'SYNCED_GAME_LIMIT_EXCEEDED',
        `Maximum ${maxSyncedGamesPerHost} synced games per host reached.`
      );
    }
    const now = new Date().toISOString();
    stmts.insertSyncedGame.run(
      numericHostId,
      uuid,
      typeof gameId === 'string' && gameId.trim() ? gameId.trim().slice(0, 48) : 'unknown',
      summaryJson,
      now
    );
    return { duplicate: false, record: stmts.getSyncedGame.get(numericHostId, uuid) };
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
        const cleanPid = String(pid);
        stmts.deleteUsedPromptId.run(numericHostId, gameKey, cleanPid);
        stmts.insertUsedPrompt.run(numericHostId, gameKey, cleanPid, now);
      }
      stmts.pruneUsedPrompts.run(numericHostId, gameKey, numericHostId, gameKey, 500);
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

  function revokeSessionHash(tokenHash, expMs) {
    if (!tokenHash) return;
    stmts.upsertRevokedSession.run(String(tokenHash), Number(expMs) || 0);
  }

  function isSessionHashRevoked(tokenHash, now = Date.now()) {
    if (!tokenHash) return false;
    const row = stmts.getRevokedSession.get(String(tokenHash));
    if (!row) return false;
    if (Number(row.exp_ms) <= now) {
      stmts.deleteRevokedSession.run(String(tokenHash));
      return false;
    }
    return true;
  }

  function pruneRevokedSessions(now = Date.now()) {
    stmts.pruneRevokedSessions.run(Number(now) || Date.now());
  }

  function close() {
    db.close();
  }

  return {
    dbPath,
    createHost,
    getHostByUsername,
    getHostById,
    listProfiles,
    createProfile,
    deleteProfile,
    recordSyncedGame,
    markPromptsUsed,
    getUsedPromptIds,
    clearUsedPrompts,
    revokeSessionHash,
    isSessionHashRevoked,
    pruneRevokedSessions,
    close,
  };
}

module.exports = {
  createArcadeDb,
  resolveDbPath,
  DEFAULT_MAX_PROFILES_PER_HOST,
  DEFAULT_MAX_SYNCED_GAMES_PER_HOST,
  DEFAULT_MAX_SYNC_SUMMARY_BYTES,
};
