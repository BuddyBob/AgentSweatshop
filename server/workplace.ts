import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Budget, PRICES } from './budget.ts';
import { DEFAULT_MODEL, config } from './config.ts';
import { Container } from './container.ts';
import { Db } from './db.ts';
import { Desk } from './desk.ts';
import type { FromPage, State, ToPage } from './events.ts';
import { Gateway } from './gateway.ts';
import { Robot } from './robot.ts';

/** Phase 1 has one worker. */
const STAFF = [{
  id: 'ines', name: 'Ines', job: 'reporter',
  background: 'You came to reporting from checking freight manifests, where you learned that the interesting line is the one that does not add up. You would rather have one solid fact than five likely ones.',
}];

/** Everything that exists while the program runs. It works only while a page is open. */
export class Workplace {
  readonly db = new Db(join(config.dataDir, 'sweatshop.db'));
  readonly budget = new Budget(this.db, { robot: config.robotDailyCap, total: config.totalDailyCap });
  readonly box = new Container();
  readonly desk = new Desk(this.db, this.box, config.dataDir);
  readonly gateway = new Gateway({ db: this.db, budget: this.budget, apiKey: config.apiKey, upstream: config.upstream });
  robots: Robot[] = [];
  private stopped = false;
  private isOpen = false;
  private broadcast: (m: ToPage) => void;
  private pending: NodeJS.Timeout | undefined;

  constructor(broadcast: (m: ToPage) => void) {
    this.broadcast = broadcast;
    this.gateway.closed = true;
    this.db.on('event', (event) => broadcast({ t: 'event', event }));
    this.gateway.on('broke', (id) => this.robot(id).outOfMoney());
    this.gateway.on('spent', () => this.changed());
  }

  async start() {
    const known = new Set(this.db.robots().map((r) => r.id));
    STAFF.filter((s) => !known.has(s.id)).forEach((s, i) => this.db.sql
      .prepare('INSERT INTO robots (id, name, job, background, model, slot, token) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(s.id, s.name, s.job, s.background, DEFAULT_MODEL, known.size + i + 1, `robot-${randomBytes(24).toString('hex')}`));
    const host = await Container.gatewayHost();
    await new Promise<void>((res, rej) => this.gateway.server.once('error', rej).listen(0, host, res));
    await this.box.start((this.gateway.server.address() as AddressInfo).port);
    const d = { db: this.db, budget: this.budget, box: this.box, desk: this.desk, live: this.broadcast,
      changed: () => this.changed(), open: () => this.isOpen && !this.stopped };
    this.robots = this.db.robots().map((r) => new Robot(r, d));
  }

  /** The first page was opened. */
  open() {
    if (this.isOpen) return;
    const last = this.db.sql.prepare(`SELECT at FROM events WHERE json_extract(body, '$.type') <> 'activity.changed' ORDER BY seq DESC LIMIT 1`).get() as any;
    const gap = last ? Date.now() - Date.parse(last.at) : null;
    this.isOpen = true; this.gateway.closed = this.stopped;
    this.db.append({ kind: 'system' }, { type: 'program.opened', closedForMs: gap });
    for (const r of this.robots) {
      if (gap && gap > 10 * 60_000 && r.row.session_id) {
        r.tell(`The workshop was closed since ${new Date(last.at).toLocaleString('en-GB')} and has just opened again. Nothing happened in between, and you did nothing.`, false);
      }
      r.pump();
    }
  }
  /** The last page was closed. Nothing runs or spends from here on. */
  async close() {
    if (!this.isOpen) return;
    this.isOpen = false; this.gateway.closed = true;
    await Promise.all(this.robots.map((r) => r.putDown('The workshop closed while you were mid-work and is open again. Carry on from where you were.')));
    this.gateway.abort();
    this.db.append({ kind: 'system' }, { type: 'program.closed' });
  }
  async shutdown() {
    await this.close();
    this.gateway.server.close(); this.gateway.server.closeAllConnections();
    await this.box.remove();
    this.db.sql.close();
  }

  private robot(id: string): Robot {
    const r = this.robots.find((x) => x.row.id === id);
    if (!r) throw new Error('Nobody here by that name');
    return r;
  }
  async command(m: FromPage) {
    const boss = { kind: 'boss' as const };
    switch (m.t) {
      case 'say': {
        const text = String(m.text).trim().slice(0, 20_000); if (!text) return;
        const r = this.robot(m.robotId);
        this.db.append(boss, { type: 'speech.ended', utteranceId: crypto.randomUUID(), to: [r.row.id], heardText: text });
        r.hearBoss(text); break;
      }
      case 'stop': await this.robot(m.robotId).stop(); break;
      case 'pause': {
        const r = this.robot(m.robotId); if (r.row.paused) return;
        const p = r.pause(); this.gateway.abort(r.row.id); // the pause is on record before anything is awaited
        this.db.append(boss, { type: 'staff.paused', robotId: r.row.id }); await p; break;
      }
      case 'resume': { const r = this.robot(m.robotId); this.db.append(boss, { type: 'staff.resumed', robotId: r.row.id }); r.resume(); break; }
      case 'stopAll':
        if (this.stopped) return;
        this.stopped = true; this.gateway.closed = true; this.gateway.abort();
        for (const r of this.robots) this.db.append(boss, { type: 'staff.stopped', robotId: r.row.id });
        this.changed();
        await Promise.all(this.robots.map((r) => r.putDown('The boss stopped everyone, and has now let you all work again.'))); break;
      case 'startAll':
        this.stopped = false; this.gateway.closed = !this.isOpen;
        for (const r of this.robots) { this.db.append(boss, { type: 'staff.resumed', robotId: r.row.id }); r.pump(); } break;
      case 'setModel': {
        if (!Object.hasOwn(PRICES, m.model)) throw new Error('Unknown model');
        const r = this.robot(m.robotId); r.setModel(m.model);
        this.db.append(boss, { type: 'model.changed', robotId: r.row.id, model: m.model }); break;
      }
      case 'giveMoney': {
        const usd = Math.round(Number(m.usd) * 100) / 100;
        if (!(usd > 0 && usd <= 100)) throw new Error('Give between $0.01 and $100');
        const r = this.robot(m.robotId); this.budget.give(r.row.id, usd);
        this.db.append(boss, { type: 'money.given', robotId: r.row.id, usd }); r.moneyGiven(); break;
      }
      case 'review': {
        const item = this.desk.review(m.itemId, m.verdict, m.notes);
        const r = this.robot(item.robotId);
        if (item.status === 'returned') r.tell(`The boss sent back "${item.title}" (item ${item.id}) with these notes: ${item.notes}`, true);
        else r.tell(`The boss approved "${item.title}" (item ${item.id}).${item.notes ? ` They added: ${item.notes}` : ''}`, false);
        break;
      }
      default: throw new Error('Unknown command');
    }
    this.changed();
  }

  state(): State {
    return { robots: this.robots.map((r) => r.view()), desk: this.db.desk(), tasks: this.db.tasks(), events: this.db.recent(500),
      models: Object.keys(PRICES), stopped: this.stopped, caps: { robot: config.robotDailyCap, total: config.totalDailyCap }, spentToday: this.budget.spentToday() };
  }
  private changed() {
    this.pending ??= setTimeout(() => { this.pending = undefined; if (this.isOpen) this.broadcast({ t: 'state', state: this.state() }); }, 100);
  }
}
