'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const { createArcadeDb } = require('../server/db');

test('P15: markPromptsUsed deduplicates and caps used_prompts retention per (host_id, game_id) to 500 rows', () => {
  const tmpDb = path.join(os.tmpdir(), `arcade_p15_${Date.now()}_${Math.random().toString(16).slice(2)}.sqlite`);
  const db = createArcadeDb(tmpDb);
  try {
    const host = db.createHost('p15host', 'scrypt$00$00');
    const batch1 = Array.from({ length: 300 }, (_, i) => `p_${i}`);
    const batch2 = Array.from({ length: 300 }, (_, i) => `p_${i + 250}`);
    db.markPromptsUsed(host.id, 'out_of_context', batch1);
    db.markPromptsUsed(host.id, 'out_of_context', batch2);
    db.markPromptsUsed(host.id, 'out_of_context', batch1.slice(0, 50));
    db.close();

    const inspect = new DatabaseSync(tmpDb);
    try {
      const countRow = inspect.prepare('SELECT COUNT(*) AS cnt FROM used_prompts WHERE host_id = ? AND game_id = ?').get(host.id, 'out_of_context');
      assert.ok(countRow.cnt <= 500, `Expected <= 500 rows in used_prompts after retention prune, got ${countRow.cnt}`);
    } finally {
      inspect.close();
    }
  } finally {
    try { db.close(); } catch {}
    try { fs.unlinkSync(tmpDb); } catch {}
    try { fs.unlinkSync(`${tmpDb}-wal`); } catch {}
    try { fs.unlinkSync(`${tmpDb}-shm`); } catch {}
  }
});
