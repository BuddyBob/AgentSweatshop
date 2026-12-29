import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../server/db.ts';
import { Budget, PRICES, costOf, worstPrices } from '../server/budget.ts';

const SONNET = 'claude-sonnet-5-6', HAIKU = 'claude-haiku-5-5';
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const make = (robot = 5, total = 15) => { const db = new Db(':memory:'); return { db, b: new Budget(db, { robot, total }) }; };

test('prices each kind of token', () => {
  near(costOf(SONNET, { input_tokens: 1e6 }), 2);
  near(costOf(SONNET, { output_tokens: 1e6 }), 10);
  near(costOf(SONNET, { cache_read_input_tokens: 1e6 }), 0.1);
  near(costOf(SONNET, { cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 0 } }), 2.5);
  near(costOf(SONNET, { cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1e6 } }), 4);
  near(costOf(SONNET, { cache_creation_input_tokens: 1e6 }), 4); // no breakdown: the dearer kind
  near(costOf(SONNET, { server_tool_use: { web_search_requests: 3 } }), 0.03);
});

test('long Haiku prompts cost more, counting cached tokens too', () => {
  near(costOf(HAIKU, { input_tokens: 100_000, output_tokens: 1000 }), 0.0105);
  near(costOf(HAIKU, { input_tokens: 1, cache_read_input_tokens: 100_000, output_tokens: 1000 }), (0.5 + 100_000 * 0.05 + 2500) / 1e6);
});

test('the worst prices are never below the real cost', () => {
  for (const m of Object.keys(PRICES)) for (const n of [1000, 100_000, 100_001, 900_000]) {
    const w = worstPrices(m), out = 5000;
    for (const kind of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'])
      assert.ok(costOf(m, { [kind]: n, output_tokens: out }) <= n * w.in + out * w.out + 1e-12, `${m} ${kind} ${n}`);
  }
});

test('spends no more than the wallet, and only the robot\'s own', () => {
  const { b } = make();
  b.give('a', 1); b.give('b', 1);
  const id = b.reserve('a', SONNET, 0.7)!;
  assert.equal(b.reserve('a', SONNET, 0.31), null);
  b.settle(id, 0.2, null);
  near(b.wallet('a'), 0.8); near(b.wallet('b'), 1);
  assert.ok(b.reserve('a', SONNET, 0.8));
  assert.equal(b.canSpend('a'), 0);
});

test('daily caps for one robot and for everyone', () => {
  const { b } = make(2, 3);
  b.give('a', 100); b.give('b', 100);
  assert.equal(b.reserve('a', SONNET, 2.01), null);
  assert.ok(b.reserve('a', SONNET, 2));
  assert.equal(b.reserve('a', SONNET, 0.01), null);
  assert.equal(b.reserve('b', SONNET, 1.01), null);
  assert.ok(b.reserve('b', SONNET, 1));
  assert.match(b.whyBroke('b'), /everyone/);
});

test('says which limit is the one in the way', () => {
  const { b } = make(2, 10);
  assert.match(b.whyBroke('a'), /no money/);
  b.give('a', 100); b.reserve('a', SONNET, 1.9);
  assert.match(b.whyBroke('a'), /this robot's \$2/);
});

test('refuses amounts that would add money', () => {
  const { b } = make();
  b.give('a', 1);
  for (const x of [-1, NaN, Infinity]) assert.equal(b.reserve('a', SONNET, x), null);
  near(b.wallet('a'), 1);
});

test('a new day resets the caps but not the wallet; a call belongs to the day it began', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 28, 23, 59) });
  const { b } = make(2, 3);
  b.give('a', 3);
  const id = b.reserve('a', SONNET, 2)!;
  t.mock.timers.setTime(new Date(2026, 11, 29, 0, 1).getTime());
  assert.equal(b.spentToday('a'), 0);
  near(b.canSpend('a'), 1); // the wallet still counts the call under way
  b.settle(id, 1.5, null);
  assert.equal(b.spentToday('a'), 0);
  near(b.wallet('a'), 1.5);
});

test('after a crash, an unfinished call still counts at its worst price', () => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  try {
    const caps = { robot: 5, total: 5 }, db = new Db(join(dir, 'x.db')), b = new Budget(db, caps);
    b.give('a', 1); b.reserve('a', SONNET, 0.9);
    const db2 = new Db(join(dir, 'x.db')); // opened without the first ever being closed
    near(new Budget(db2, caps).canSpend('a'), 0.1);
    db.sql.close(); db2.sql.close();
  } finally { rmSync(dir, { recursive: true }); }
});
