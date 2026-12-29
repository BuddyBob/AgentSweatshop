import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import type { Actor, DeskItem, EventBody, Task, TaskStatus, WorldEvent } from './events.ts';

export interface RobotRow {
  id: string; name: string; job: string; background: string; model: string;
  slot: number; token: string; session_id: string | null; paused: number;
  /** Fingerprint of the instructions the session was begun with. */
  rev: string | null;
  x: number | null; z: number | null; h: number | null;
}

/** The saved world. Everything survives a crash because it is written as it happens. */
export class Db extends EventEmitter<{ event: [WorldEvent] }> {
  readonly sql: DatabaseSync;
  constructor(file: string) {
    super();
    this.sql = new DatabaseSync(file);
    this.sql.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS robots (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, job TEXT NOT NULL, background TEXT NOT NULL,
        model TEXT NOT NULL, slot INTEGER NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
        session_id TEXT, paused INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, robot_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, note TEXT);
      CREATE TABLE IF NOT EXISTS desk (id TEXT PRIMARY KEY, robot_id TEXT NOT NULL, title TEXT NOT NULL, note TEXT,
        files TEXT NOT NULL, status TEXT NOT NULL, notes TEXT, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS grants (id INTEGER PRIMARY KEY, at TEXT NOT NULL, robot_id TEXT NOT NULL, usd REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS spend (id INTEGER PRIMARY KEY, at TEXT NOT NULL, day TEXT NOT NULL, robot_id TEXT NOT NULL,
        model TEXT NOT NULL, usd REAL NOT NULL, settled INTEGER NOT NULL, usage TEXT);
      CREATE INDEX IF NOT EXISTS spend_day ON spend (day, robot_id);
      CREATE TABLE IF NOT EXISTS seen_urls (url TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY, robot_id TEXT NOT NULL, text TEXT NOT NULL, wakes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const have = new Set((this.sql.prepare('PRAGMA table_info(robots)').all() as any[]).map((c) => c.name));
    for (const [c, type] of [['rev', 'TEXT'], ['x', 'REAL'], ['z', 'REAL'], ['h', 'REAL']]) if (!have.has(c)) this.sql.exec(`ALTER TABLE robots ADD COLUMN ${c} ${type}`);
  }

  append(actor: Actor, body: EventBody): WorldEvent {
    const at = new Date().toISOString();
    const r = this.sql.prepare('INSERT INTO events (at, actor, body) VALUES (?, ?, ?)').run(at, JSON.stringify(actor), JSON.stringify(body));
    const event = { seq: Number(r.lastInsertRowid), at, actor, ...body } as WorldEvent;
    this.emit('event', event);
    return event;
  }
  recent(limit: number): WorldEvent[] {
    const rows = this.sql.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT ?').all(limit) as any[];
    return rows.reverse().map((r) => ({ seq: r.seq, at: r.at, actor: JSON.parse(r.actor), ...JSON.parse(r.body) }));
  }

  /** The latest things said to or by one robot, oldest first. */
  speechWith(robotId: string, limit: number): (WorldEvent & { type: 'speech.ended' })[] {
    const rows = this.sql.prepare(`SELECT * FROM events WHERE json_extract(body, '$.type') = 'speech.ended'
      AND (json_extract(actor, '$.id') = ?1 OR EXISTS (SELECT 1 FROM json_each(body, '$.to') WHERE value IN (?1, 'room'))) ORDER BY seq DESC LIMIT ?2`).all(robotId, limit) as any[];
    return rows.reverse().map((r) => ({ seq: r.seq, at: r.at, actor: JSON.parse(r.actor), ...JSON.parse(r.body) }));
  }

  robots(): RobotRow[] { return this.sql.prepare('SELECT * FROM robots ORDER BY slot').all() as any; }
  robotByToken(token: string): RobotRow | undefined { return this.sql.prepare('SELECT * FROM robots WHERE token = ?').get(token) as any; }
  updateRobot(id: string, set: Partial<Pick<RobotRow, 'model' | 'session_id' | 'paused' | 'rev' | 'x' | 'z' | 'h'>>) {
    for (const [k, v] of Object.entries(set)) this.sql.prepare(`UPDATE robots SET ${k} = ? WHERE id = ?`).run(v as any, id);
  }

  meta<T>(key: string): T | undefined {
    const r = this.sql.prepare('SELECT value FROM meta WHERE key = ?').get(key) as any;
    return r && JSON.parse(r.value);
  }
  setMeta(key: string, value: unknown) { this.sql.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(key, JSON.stringify(value)); }

  tasks(robotId?: string): Task[] {
    const rows = this.sql.prepare('SELECT * FROM tasks WHERE ?1 IS NULL OR robot_id = ?1 ORDER BY rowid').all(robotId ?? null) as any[];
    return rows.map((r) => ({ id: r.id, robotId: r.robot_id, title: r.title, status: r.status, note: r.note }));
  }
  saveTask(t: { id: string; robotId: string; title: string; status: TaskStatus; note?: string }) {
    this.sql.prepare(`INSERT INTO tasks VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET status = excluded.status, note = excluded.note`)
      .run(t.id, t.robotId, t.title, t.status, t.note ?? null);
  }

  desk(): DeskItem[] {
    const rows = this.sql.prepare('SELECT * FROM desk ORDER BY at DESC').all() as any[];
    return rows.map((r) => ({ id: r.id, robotId: r.robot_id, title: r.title, note: r.note, files: JSON.parse(r.files), status: r.status, notes: r.notes, at: r.at }));
  }

  /** Things a robot hasn't been told yet. Only `wakes` items are worth starting a turn for. */
  queue(robotId: string, text: string, wakes: boolean) {
    this.sql.prepare('INSERT INTO inbox (robot_id, text, wakes) VALUES (?, ?, ?)').run(robotId, text, wakes ? 1 : 0);
  }
  hasWaking(robotId: string): boolean {
    return !!this.sql.prepare('SELECT 1 FROM inbox WHERE robot_id = ? AND wakes = 1').get(robotId);
  }
  takeInbox(robotId: string): string[] {
    return (this.sql.prepare('DELETE FROM inbox WHERE robot_id = ? RETURNING id, text').all(robotId) as any[])
      .sort((a, b) => a.id - b.id).map((r) => r.text);
  }

  seeUrls(urls: Iterable<string>) {
    const st = this.sql.prepare('INSERT OR IGNORE INTO seen_urls VALUES (?)');
    for (const u of urls) { const n = normalizeUrl(u); if (n) st.run(n); }
  }
  hasSeenUrl(url: string): boolean {
    const n = normalizeUrl(url);
    return !!n && !!this.sql.prepare('SELECT 1 FROM seen_urls WHERE url = ?').get(n);
  }
}

export function normalizeUrl(u: string): string | null {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    x.hash = ''; x.username = ''; x.password = '';
    return x.href;
  } catch { return null; }
}
export function urlsIn(text: string): string[] {
  return (text.match(/https?:\/\/[^\s"'<>()\\\]}]+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, ''));
}
