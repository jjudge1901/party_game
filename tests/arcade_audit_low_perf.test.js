'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { createArcadeDb } = require('../server/db');

test('P6: db.markPromptsUsed batches inserts inside a single atomic SQLite transaction', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p6-db-'));
  const dbPath = path.join(tmpDir, 'arcade.sqlite');
  const arcadeDb = createArcadeDb(dbPath);
  const rawDb = new DatabaseSync(dbPath);

  try {
    const host = arcadeDb.createHost('p6host', 'scrypt$salt$hash');
    rawDb.exec(`
      CREATE TRIGGER fail_on_boom BEFORE INSERT ON used_prompts
      WHEN NEW.prompt_id = '__boom__'
      BEGIN
        SELECT RAISE(ABORT, 'simulated mid-batch failure');
      END;
    `);

    assert.throws(
      () => arcadeDb.markPromptsUsed(host.id, 'would_you_rather', ['prompt_ok_1', '__boom__', 'prompt_ok_2']),
      /simulated mid-batch failure/
    );

    const usedAfterAbort = arcadeDb.getUsedPromptIds(host.id, 'would_you_rather');
    assert.equal(
      usedAfterAbort.size,
      0,
      `markPromptsUsed must batch inside a transaction so mid-batch failure rolls back earlier inserts (found: ${[...usedAfterAbort].join(', ')})`
    );

    // Valid batch commits cleanly in one transaction
    arcadeDb.markPromptsUsed(host.id, 'would_you_rather', ['p1', 'p2', 'p3']);
    const usedAfterSuccess = arcadeDb.getUsedPromptIds(host.id, 'would_you_rather');
    assert.equal(usedAfterSuccess.size, 3);
  } finally {
    rawDb.close();
    arcadeDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
