import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Db } from './db.ts';
import type { DeskItem } from './events.ts';
import { type Container, projectPath } from './container.ts';

/** The boss's desk. Submitting takes a copy, so what the boss reviews can't change underneath. */
export class Desk {
  private db: Db; private box: Pick<Container, 'read'>; private dir: string;
  constructor(db: Db, box: Pick<Container, 'read'>, dir: string) { this.db = db; this.box = box; this.dir = dir; }

  async submit(robotId: string, title: string, files: string[], note?: string): Promise<DeskItem> {
    const names = [...new Set(files.map(projectPath))];
    if (!names.length) throw new Error('Nothing to put on the desk: name at least one file');
    const contents = await Promise.all(names.map((n) => this.box.read(n)));
    const id = randomUUID().slice(0, 8);
    names.forEach((n, i) => {
      const to = join(this.dir, 'desk', id, n);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, contents[i]!);
    });
    this.db.sql.prepare('INSERT INTO desk VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(id, robotId, title, note ?? null, JSON.stringify(names), 'waiting', new Date().toISOString());
    this.db.append({ kind: 'robot', id: robotId }, { type: 'desk.submitted', itemId: id, title, note, files: names });
    return this.get(id)!;
  }
  get(id: string): DeskItem | undefined { return this.db.desk().find((d) => d.id === id); }

  read(id: string, path: string): Buffer {
    if (!this.get(id)?.files.includes(path)) throw new Error('No such file on the desk');
    return readFileSync(join(this.dir, 'desk', id, path));
  }

  review(id: string, verdict: 'approved' | 'returned', notes?: string): DeskItem {
    const item = this.get(id);
    if (!item || item.status !== 'waiting') throw new Error('That is not waiting for review');
    if (verdict === 'returned' && !notes?.trim()) throw new Error('Say what should change before sending it back');
    if (verdict === 'approved') {
      const slug = item.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'work';
      const to = join(this.dir, 'approved', `${new Date().toLocaleDateString('sv')} ${slug} ${id}`);
      if (!existsSync(to)) cpSync(join(this.dir, 'desk', id), to, { recursive: true });
    }
    this.db.sql.prepare('UPDATE desk SET status = ?, notes = ? WHERE id = ?').run(verdict, notes?.trim() || null, id);
    this.db.append({ kind: 'boss' }, { type: 'desk.reviewed', itemId: id, verdict, notes: notes?.trim() || undefined });
    return this.get(id)!;
  }
}
