import type { Db } from './db.ts';

interface Price { in: number; out: number; cacheRead: number; longOver?: number; longIn?: number; longOut?: number }
/** USD per million tokens, Claude API list prices (December 2026). A model not listed here is refused. */
export const PRICES: Record<string, Price> = {
  'claude-sonnet-5-6': { in: 2, out: 10, cacheRead: 0.1 },
  'claude-opus-5-6': { in: 4, out: 20, cacheRead: 0.2 },
  'claude-fable-5-2': { in: 8, out: 40, cacheRead: 0.2 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01, longOver: 100_000, longIn: 0.5, longOut: 2.5 },
};
export const SEARCH_USD = 0.01;
/** The dearest way to send input is writing it to the one-hour cache, at twice the input price. */
const WORST_INPUT = 2;

export interface Usage {
  input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
  server_tool_use?: { web_search_requests?: number } | null;
}

export function costOf(model: string, u: Usage): number {
  const p = PRICES[model]!;
  const input = u.input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0;
  const long = !!p.longOver && input + read + write > p.longOver;
  const pin = long ? p.longIn! : p.in, pout = long ? p.longOut! : p.out;
  const w5 = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
  const w1 = u.cache_creation ? write - w5 : write;
  return (input * pin + read * p.cacheRead * (pin / p.in) + w5 * pin * 1.25 + w1 * pin * 2 + (u.output_tokens ?? 0) * pout) / 1e6
    + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH_USD;
}
export function worstPrices(model: string) {
  const p = PRICES[model]!;
  return { in: (p.longIn ?? p.in) * WORST_INPUT / 1e6, out: (p.longOut ?? p.out) / 1e6 };
}

const today = () => new Date().toLocaleDateString('sv');

/**
 * Money the boss has given, less what was spent, under the daily ceilings.
 * A call is entered at its worst-case price before it is sent and corrected afterwards,
 * so parallel calls and crashes can't slip past a limit.
 */
export class Budget {
  private db: Db;
  private caps: { robot: number; total: number };
  constructor(db: Db, caps: { robot: number; total: number }) { this.db = db; this.caps = caps; }

  private sum(where: string, ...args: any[]): number {
    return (this.db.sql.prepare(`SELECT COALESCE(SUM(usd), 0) AS s FROM spend WHERE ${where}`).get(...args) as any).s;
  }
  give(robotId: string, usd: number) {
    this.db.sql.prepare('INSERT INTO grants (at, robot_id, usd) VALUES (?, ?, ?)').run(new Date().toISOString(), robotId, usd);
  }
  wallet(robotId: string): number {
    const g = (this.db.sql.prepare('SELECT COALESCE(SUM(usd), 0) AS s FROM grants WHERE robot_id = ?').get(robotId) as any).s;
    return g - this.sum('robot_id = ?', robotId);
  }
  spentToday(robotId?: string): number {
    return robotId ? this.sum('day = ? AND robot_id = ?', today(), robotId) : this.sum('day = ?', today());
  }
  canSpend(robotId: string): number {
    return Math.max(0, Math.min(this.wallet(robotId), this.caps.robot - this.spentToday(robotId), this.caps.total - this.spentToday()));
  }
  whyBroke(robotId: string): string {
    const wallet = this.wallet(robotId), robot = this.caps.robot - this.spentToday(robotId), total = this.caps.total - this.spentToday();
    if (total <= Math.min(robot, wallet)) return `today's $${this.caps.total} limit for everyone is used up`;
    if (robot <= wallet) return `this robot's $${this.caps.robot} limit for today is used up`;
    return 'it has no money left; give it some to continue';
  }

  /** Returns a reservation id, or null if the money isn't there. */
  reserve(robotId: string, model: string, usd: number): number | null {
    // Written so that NaN and negative amounts, which would add money, are refused too.
    if (!(usd >= 0 && usd <= this.canSpend(robotId))) return null;
    const r = this.db.sql.prepare('INSERT INTO spend (at, day, robot_id, model, usd, settled) VALUES (?, ?, ?, ?, ?, 0)')
      .run(new Date().toISOString(), today(), robotId, model, usd);
    return Number(r.lastInsertRowid);
  }
  settle(id: number, usd: number, usage: Usage | null) {
    this.db.sql.prepare('UPDATE spend SET usd = ?, settled = 1, usage = ? WHERE id = ?').run(usd, usage && JSON.stringify(usage), id);
  }
}
