import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Db } from '../server/db.ts';

test('a save from the first version opens, with its robot and conversation intact', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sweatshop-db-')), 'sweatshop.db');
  const old = new DatabaseSync(file);
  old.exec(OLD);
  old.prepare("INSERT INTO events (at, actor, body) VALUES ('2026-12-01T10:00:00.000Z', '{\"kind\":\"boss\"}', '{\"type\":\"speech.ended\",\"utteranceId\":\"1\",\"to\":[\"ines\"],\"heardText\":\"Hello\"}')").run();
  old.close();
  const db = new Db(file);
  const [r] = db.robots();
  assert.equal(r!.id, 'ines'); assert.equal(r!.session_id, 's1'); assert.equal(r!.x, null); assert.equal(r!.rev, null);
  assert.equal(db.speechWith('ines', 5)[0]!.heardText, 'Hello');
  db.updateRobot('ines', { x: 1, z: 2, h: 3 }); assert.equal(db.robots()[0]!.z, 2);
  db.setMeta('boss', { x: 1, z: 2 }); assert.deepEqual(db.meta('boss'), { x: 1, z: 2 });
});

const OLD = `
  CREATE TABLE events (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL);
  CREATE TABLE robots (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, job TEXT NOT NULL, background TEXT NOT NULL,
    model TEXT NOT NULL, slot INTEGER NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, session_id TEXT, paused INTEGER NOT NULL DEFAULT 0);
  INSERT INTO robots VALUES ('ines', 'Ines', 'reporter', 'b', 'claude-sonnet-5-6', 1, 't', 's1', 0);`;
