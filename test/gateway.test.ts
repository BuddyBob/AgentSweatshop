import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { Db } from '../server/db.ts';
import { Budget, costOf } from '../server/budget.ts';
import { Gateway, refuseReason } from '../server/gateway.ts';

const KEY = 'sk-real-secret', SONNET = 'claude-sonnet-5-6', HAIKU = 'claude-haiku-5-5';
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean) { for (let i = 0; i < 400; i++) { if (ok()) return; await tick(); } assert.fail('waited too long'); }

interface Seen { url: string; headers: http.IncomingHttpHeaders; body: any; res: http.ServerResponse; gone: boolean }
type Answer = (s: Seen) => unknown;
const json = (status: number, body: any): Answer => (s) => s.res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const sse = (s: Seen, ...events: any[]) => {
  if (!s.res.headersSent) s.res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req_1' });
  for (const e of events) s.res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
};
const start = (usage: any) => ({ type: 'message_start', message: { id: 'm', usage } });
const searchBlock = { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', name: 'web_search' } };
const ok = json(200, { type: 'message', content: [], usage: { input_tokens: 10, output_tokens: 5 } });
const OK_COST = costOf(SONNET, { input_tokens: 10, output_tokens: 5 });

async function setup(t: TestContext, o: { give?: number; robot?: number; total?: number; messages?: Answer; count?: Answer; apiKey?: string; upstream?: string } = {}) {
  const db = new Db(':memory:');
  for (const [i, id] of ['ann', 'bob'].entries())
    db.sql.prepare('INSERT INTO robots (id, name, job, background, model, slot, token) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, id, 'x', 'x', SONNET, i, `tok-${id}`);
  const budget = new Budget(db, { robot: o.robot ?? 100, total: o.total ?? 100 });
  budget.give('ann', o.give ?? 10); budget.give('bob', o.give ?? 10);
  const seen: Seen[] = [], counts: Seen[] = [];
  const model = { messages: o.messages ?? ok, count: o.count ?? json(200, { input_tokens: 10 }) };
  const up = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const s: Seen = { url: req.url!, headers: req.headers, body: JSON.parse(raw), res, gone: false };
    res.on('close', () => { if (!res.writableFinished) s.gone = true; });
    const counting = req.url!.includes('count_tokens');
    (counting ? counts : seen).push(s);
    await (counting ? model.count : model.messages)(s);
  });
  await once(up.listen(0, '127.0.0.1'), 'listening');
  const gw = new Gateway({ db, budget, apiKey: o.apiKey ?? KEY, upstream: o.upstream ?? `http://127.0.0.1:${(up.address() as AddressInfo).port}` });
  await once(gw.server.listen(0, '127.0.0.1'), 'listening');
  const base = `http://127.0.0.1:${(gw.server.address() as AddressInfo).port}`;
  t.after(() => { for (const s of [gw.server, up]) { s.close(); s.closeAllConnections(); } });
  const post = (body: any, x: { path?: string; token?: string; headers?: any; signal?: AbortSignal } = {}) => fetch(base + (x.path ?? '/v1/messages'), {
    method: 'POST', headers: { 'x-api-key': x.token ?? 'tok-ann', 'content-type': 'application/json', ...x.headers },
    body: typeof body === 'string' ? body : JSON.stringify(body), signal: x.signal ?? null,
  });
  const row = () => db.sql.prepare('SELECT * FROM spend ORDER BY id DESC').get() as any;
  let broke = 0; gw.on('broke', () => broke++);
  return { db, budget, gw, base, post, seen, counts, model, row, broke: () => broke, spent: (id = 'ann') => 10 - budget.wallet(id) };
}
const ask = (x: any = {}) => ({ model: SONNET, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }], ...x });
const withBlock = (b: any) => ask({ messages: [{ role: 'user', content: [b] }] });
const search = (x: any = {}) => ask({ stream: true, tools: [{ type: 'web_search_20250305', name: 'web_search', ...x }] });

// ---- What gets out

test('swaps the token for the real key and passes the answer on', async (t) => {
  const g = await setup(t);
  const r = await g.post(ask(), { path: '/v1/messages?beta=true&evil=1', headers: { 'anthropic-beta': 'effort-2025-11-24,inline-tools-2026-09-15,code-execution-web-tools-2026-02-09, fast-mode-2026-02-01, context-management-2025-06-27' } });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as any).type, 'message');
  assert.equal(g.seen[0]!.headers['x-api-key'], KEY);
  assert.equal(g.seen[0]!.headers['anthropic-beta'], 'effort-2025-11-24,context-management-2025-06-27');
  assert.equal(g.seen[0]!.url, '/v1/messages?beta=true');
  assert.ok(!JSON.stringify(g.seen[0]!.headers).includes('tok-ann'));
  near(g.spent(), OK_COST);
});

test('only model calls from known robots get out', async (t) => {
  const g = await setup(t);
  for (const token of ['', 'nope', KEY]) assert.equal((await g.post(ask(), { token })).status, 401);
  for (const path of ['/v1/files', '/v1/messages/batches', '/v1/messages/../files', '/v1/models', '//evil.example/v1/files', '/v1/messages/', '/'])
    assert.equal((await g.post(ask(), { path })).status, 403, path);
  assert.equal((await fetch(g.base + '/v1/messages', { headers: { 'x-api-key': 'tok-ann' } })).status, 403);
  assert.equal((await g.post('{')).status, 400);
  for (const x of ['null', '[]', '3', '"x"']) assert.equal((await g.post(x)).status, 403, x);
  assert.equal(g.seen.length + g.counts.length, 0);
});

test('refuses everything that could reach outside or cost differently', () => {
  const no = (b: any) => assert.ok(refuseReason(b, { model: SONNET }), JSON.stringify(b));
  for (const [k, v] of Object.entries({ speed: 'fast', service_tier: 'auto', mcp_servers: [], container: 'c', fallbacks: 'default', thread: { type: 'create' },
    compaction: {}, inference_geo: 'us', fallback_credit_token: 'x', user_profile_id: 'x', betas: ['x'], cache_control: {}, diagnostics: {}, stop_sequences: [], anything_new: 1 })) no(ask({ [k]: v }));
  for (const model of ['claude-opus-5-6', 'claude-fable-5-2', 'claude-haiku-5-5-fast', undefined, null, [SONNET]]) no(ask({ model }));
  assert.ok(refuseReason(ask({ model: 'claude-new' }), { model: 'claude-new' }), 'no known price');
  assert.ok(refuseReason(ask({ model: 'constructor' }), { model: 'constructor' }));
  for (const type of ['web_fetch_20260318', 'code_execution_20260521', 'mcp_toolset', 'advisor_20260301', 'web_search_20260318', 'web_search', ['web_search_20250305'], '']) no(ask({ tools: [{ type, name: 'x' }] }));
  no(ask({ tools: [null] })); no(ask({ tools: {} })); no(ask({ tools: 'x' }));
  no(ask({ tools: [search().tools[0], search().tools[0]] }));
  no(ask({ context_management: { edits: [{ type: 'compact_20260112' }] } }));
  const url = { type: 'image', source: { type: 'url', url: 'http://x' } };
  const blocks = [url, { type: 'document', source: { type: 'url', url: 'http://x' } }, { type: 'document', source: { type: 'file', file_id: 'f' } }, { type: 'image' },
    { type: 'container_upload', file_id: 'f' }, { type: 'compaction', content: 'x' }, { type: 'brand_new' }, { text: 'no type' }, null,
    { type: 'tool_result', tool_use_id: 'x', content: [url] },
    { type: 'tool_result', tool_use_id: 'x', content: url },
    { type: 'tool_result', tool_use_id: 'x', content: [{ type: 'document', source: { type: 'content', content: [url] } }] },
    { type: 'tool_addition', tool: { type: 'tool_definition', definition: { type: 'web_fetch_20260318', name: 'web_fetch' } } },
    { type: 'tool_addition', tool: { type: 'tool_definition', definition: { type: 'web_search_20250305', name: 'web_search', max_uses: 99 } } },
    { type: 'tool_addition', tool: { type: 'tool_definition', definition: { name: 'x', input_schema: {} } } }, { type: 'tool_addition' },
    { type: 'tool_addition', tool: { type: 'mcp_toolset_reference', server_name: 'x' } }];
  for (const b of blocks) { no(withBlock(b)); no(ask({ system: [b] })); }
  no(ask({ messages: [{ role: 'user', content: url }] }));
  no(ask({ messages: undefined }));
  for (const n of [-1, 1.5, '100', NaN, Infinity, {}, true]) { no(ask({ max_tokens: n })); no(search({ max_uses: n })); }
});

test('allows what Claude Code sends', () => {
  const yes = (b: any) => assert.equal(refuseReason(b, { model: SONNET }), null);
  yes(ask({ model: HAIKU })); yes(search({ max_uses: 8 })); yes(ask({ max_tokens: undefined }));
  yes(ask({ system: [{ type: 'text', text: 'x' }], thinking: { type: 'adaptive', display: 'omitted' }, output_config: { effort: 'medium' }, metadata: { user_id: 'x' }, stream: true,
    context_management: { edits: [{ type: 'clear_thinking_20251015', keep: 'all' }] },
    tools: [{ name: 'Bash', description: 'd', input_schema: { type: 'object', properties: { source: { type: 'object' } } }, defer_loading: true }] }));
  for (const b of [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } },
    { type: 'tool_use', id: 't', name: 'x', input: { type: 'container_upload', source: { type: 'url' } } }, { type: 'search_result', source: 'x', title: 'x', content: [{ type: 'text', text: 'x' }] },
    { type: 'tool_result', tool_use_id: 't', content: [{ type: 'tool_reference', tool_name: 'WebSearch' }] },
    { type: 'web_search_tool_result', tool_use_id: 't', content: { type: 'web_search_tool_result_error', error_code: 'x' } },
    { type: 'tool_addition', tool: { type: 'tool_reference', name: 'x' } }]) yes(withBlock(b));
});

test('the real key never comes back', async (t) => {
  const g = await setup(t, { messages: (s) => json(401, { error: `bad key ${s.headers['x-api-key']}` })(s), count: (s) => json(400, { error: s.headers['x-api-key'] })(s) });
  assert.ok(!(await (await g.post(ask())).text()).includes(KEY));
  assert.ok(!(await (await g.post(ask(), { path: '/v1/messages/count_tokens' })).text()).includes(KEY));
  // Such a key can't be sent, and the library's complaint quotes it.
  const h = await setup(t, { apiKey: `${KEY}\u0000x` });
  const r = await h.post(ask());
  assert.equal(r.status, 502);
  assert.ok(!(await r.text()).includes(KEY));
});

test('does not follow a redirect with the key', async (t) => {
  let other = 0;
  const g = await setup(t, { messages: (s) => { if (s.url === '/other') { other++; return ok(s); } s.res.writeHead(307, { location: '/other' }).end(); } });
  assert.equal((await g.post(ask())).status, 502);
  assert.equal(other, 0);
});

// ---- Money

test('streaming: the last usage counts, since the numbers are running totals', async (t) => {
  const g = await setup(t, { messages: (s) => { sse(s, start({ input_tokens: 1000, cache_read_input_tokens: 500, output_tokens: 1 }), { type: 'message_delta', usage: { output_tokens: 20 } },
    { type: 'message_delta', usage: { input_tokens: null, output_tokens: 50 } }, { type: 'message_stop' }); s.res.end(); } });
  const r = await g.post(ask({ stream: true }));
  assert.match(await r.text(), /message_stop/);
  assert.equal(r.headers.get('request-id'), 'req_1');
  near(g.spent(), costOf(SONNET, { input_tokens: 1000, cache_read_input_tokens: 500, output_tokens: 50 }));
});

test('while a call is under way its worst price is held; parallel calls cannot slip past', async (t) => {
  const waiting: Seen[] = [];
  const g = await setup(t, { give: 0.2, messages: (s) => { waiting.push(s); }, count: async (s) => { await tick(20); json(200, { input_tokens: 10 })(s); } });
  const rs = Promise.all(Array.from({ length: 6 }, () => g.post(ask({ max_tokens: 8000 })).then((r) => r.status)));
  await until(() => waiting.length > 0 && g.broke() + waiting.length === 6);
  assert.ok(g.budget.wallet('ann') >= 0);
  const worst = waiting.reduce((sum, s) => sum + costOf(SONNET, { cache_creation_input_tokens: 10, output_tokens: s.body.max_tokens }), 0);
  assert.ok(worst <= 0.2, `${worst}`);
  for (const s of waiting) ok(s);
  const got = await rs;
  assert.equal(got.filter((x) => x === 200).length, waiting.length);
  assert.ok(got.includes(400));
});

for (const [name, caps] of [['robot', { robot: 0.05 }], ['total', { total: 0.05 }]] as const) test(`the daily ${name} cap limits output, then stops calls`, async (t) => {
  const g = await setup(t, { ...caps, messages: (s) => json(200, { type: 'message', usage: { input_tokens: 10, output_tokens: s.body.max_tokens } })(s) });
  assert.equal((await g.post(ask({ max_tokens: 16_000 }))).status, 200);
  assert.ok(g.seen[0]!.body.max_tokens < 5000);
  assert.ok(g.budget.spentToday() <= 0.05);
  const r = await g.post(ask({ max_tokens: 16_000 }), { token: name === 'total' ? 'tok-bob' : 'tok-ann' });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get('x-should-retry'), 'false');
  assert.equal(g.seen.length, 1); assert.equal(g.broke(), 1);
});

test('odd max_tokens', async (t) => {
  const g = await setup(t);
  await g.post(ask({ max_tokens: 0 })); assert.equal(g.seen[0]!.body.max_tokens, 0);
  await g.post(ask({ max_tokens: undefined })); assert.equal(g.seen[1]!.body.max_tokens, 16_000);
  await g.post(ask({ max_tokens: 128_000 })); assert.equal(g.seen[2]!.body.max_tokens, 16_000);
  assert.equal((await g.post(ask({ max_tokens: -1e9 }))).status, 403);
  assert.equal((await g.post('{"model":"claude-sonnet-5-6","messages":[],"max_tokens":1e999}')).status, 403);
  assert.equal(g.seen.length, 3);
});

test('pictures and PDFs are not priced by their bytes', async (t) => {
  const waiting: Seen[] = [];
  const g = await setup(t, { messages: (s) => { waiting.push(s); }, count: json(200, { input_tokens: 200_000 }) });
  const media = (type: string, media_type: string) => ({ type, source: { type: 'base64', media_type, data: 'AAAA' } });
  const p = g.post(withBlock(media('image', 'image/png')));
  await until(() => waiting.length === 1);
  assert.ok(g.row().usd > 4784 * 2.5e-6); ok(waiting[0]!); await p;
  const q = g.post(withBlock({ type: 'tool_result', tool_use_id: 'x', content: [media('document', 'application/pdf')] }));
  await until(() => waiting.length === 2);
  assert.ok(g.row().usd >= 200_000 * 2.5e-6); ok(waiting[1]!); await q;
  g.model.count = json(500, {});
  assert.equal((await g.post(withBlock(media('document', 'application/pdf')))).status, 400);
  assert.equal(waiting.length, 2);
});

test('the one-hour cache is reserved at its higher price', async (t) => {
  const g = await setup(t, { messages: json(200, {}) }); // no usage, so the reservation stands
  const big = 'x'.repeat(100_000);
  await (await g.post(ask({ system: [{ type: 'text', text: big, cache_control: { type: 'ephemeral', ttl: '1h' } }] }))).text();
  assert.ok(g.row().usd >= 100_000 * 4e-6);
});

test('searches: capped, priced for every re-reading, cheaper when money is short', async (t) => {
  const waiting: Seen[] = [];
  const g = await setup(t, { messages: (s) => { waiting.push(s); } });
  const done = (s: Seen) => { sse(s, start({ input_tokens: 10, output_tokens: 1 }), { type: 'message_delta', usage: { output_tokens: 5, server_tool_use: { web_search_requests: 2 } } }); s.res.end(); };
  const p = g.post(search({ max_uses: 1000 }));
  await until(() => waiting.length === 1);
  assert.equal(waiting[0]!.body.tools[0].max_uses, 5);
  // Five searches: six readings, with 0 to 5 results in them.
  assert.ok(g.row().usd >= 5 * 0.01 + 15 * 12_000 * 2.5e-6);
  done(waiting[0]!); await (await p).text();
  near(g.spent(), costOf(SONNET, { input_tokens: 10, output_tokens: 5 }) + 0.02);

  const poor = await setup(t, { give: 0.3, messages: done });
  await (await poor.post(search())).text();
  assert.ok(poor.seen[0]!.body.tools[0].max_uses < 5);
  assert.equal((await g.post({ ...search(), stream: false })).status, 403);
  assert.equal((await g.post({ ...search(), stream: undefined, max_tokens: undefined })).status, 403);
});

test('a search that goes on past its limit is cut off', async (t) => {
  const g = await setup(t, { messages: (s) => sse(s, start({ input_tokens: 10, output_tokens: 1 }), searchBlock, searchBlock, searchBlock, searchBlock) });
  await assert.rejects(async () => { await (await g.post(search({ max_uses: 2 }))).text(); });
  await until(() => g.seen[0]!.gone && g.row().settled === 1);
  assert.ok(g.spent() > 0.02);
});

test('errors before an answer cost nothing', async (t) => {
  const g = await setup(t);
  for (const status of [400, 429, 500, 529]) {
    g.model.messages = (s) => { s.res.writeHead(status, { 'retry-after': '7' }).end('{"error":1}'); };
    const r = await g.post(ask());
    assert.equal(r.status, status); assert.equal(r.headers.get('retry-after'), '7'); await r.text();
  }
  near(g.spent(), 0); assert.equal(g.row().settled, 1);
  const shut = http.createServer(); await once(shut.listen(0, '127.0.0.1'), 'listening');
  const { port } = shut.address() as AddressInfo; shut.close(); await once(shut, 'close');
  const off = await setup(t, { upstream: `http://127.0.0.1:${port}` }); // nothing there, as when offline
  assert.equal((await off.post(ask())).status, 502);
  near(off.spent(), 0);
});

test('an answer without a price stays at the worst price', async (t) => {
  const g = await setup(t, { messages: (s) => s.res.writeHead(200).end('gibberish') });
  await (await g.post(ask())).text();
  assert.ok(g.spent() >= 100 * 10e-6); assert.equal(g.row().settled, 0);
  g.model.messages = (s) => s.res.destroy();
  const before = g.spent();
  assert.equal((await g.post(ask())).status, 502);
  assert.ok(g.spent() > before);
});

for (const [name, end] of [['an error event', (s: Seen) => { sse(s, { type: 'error', error: { type: 'overloaded_error' } }); s.res.end(); }], ['a lost connection', (s: Seen) => s.res.destroy()]] as const)
  test(`cut short by ${name}: input is charged, output is guessed`, async (t) => {
    const g = await setup(t, { messages: async (s) => { sse(s, start({ input_tokens: 1000, output_tokens: 1 })); await tick(); end(s); } });
    await g.post(ask({ stream: true })).then((r) => r.text()).catch(() => {});
    await until(() => g.row().settled === 1);
    assert.ok(g.spent() >= costOf(SONNET, { input_tokens: 1000, output_tokens: 50 }) - 1e-9);
    assert.ok(g.spent() < 0.01);
  });

test('a robot that hangs up ends the call and still pays', async (t) => {
  const g = await setup(t, { messages: (s) => sse(s, start({ input_tokens: 1000, output_tokens: 1 })) });
  const c = new AbortController();
  const r = await g.post(ask({ stream: true }), { signal: c.signal });
  await r.body!.getReader().read(); c.abort();
  await until(() => g.seen[0]!.gone && g.row().settled === 1);
  assert.ok(g.spent() >= costOf(SONNET, { input_tokens: 1000, output_tokens: 50 }) - 1e-9);
});

// ---- Stopping

test('paused, stopped or fired robots get nothing out', async (t) => {
  const g = await setup(t);
  g.db.updateRobot('ann', { paused: 1 });
  assert.equal((await g.post(ask())).status, 403);
  assert.equal((await g.post(ask(), { path: '/v1/messages/count_tokens' })).status, 403);
  assert.equal((await g.post(ask(), { token: 'tok-bob' })).status, 200);
  g.gw.closed = true;
  assert.equal((await g.post(ask(), { token: 'tok-bob' })).status, 403);
  g.gw.closed = false; g.db.sql.exec("DELETE FROM robots WHERE id = 'bob'");
  assert.equal((await g.post(ask(), { token: 'tok-bob' })).status, 401);
  assert.equal(g.seen.length, 1);
});

test('abort cuts off calls under way, for one robot or for all', async (t) => {
  const g = await setup(t, { messages: (s) => sse(s, start({ input_tokens: 10, output_tokens: 1 })) });
  const calls = ['tok-ann', 'tok-bob'].map((token) => g.post(ask({ stream: true }), { token }).then((r) => r.text()).catch(() => 'cut'));
  await until(() => g.seen.length === 2);
  g.gw.abort('ann');
  await until(() => g.seen.filter((s) => s.gone).length === 1);
  await tick(20); assert.equal(g.seen.filter((s) => s.gone).length, 1);
  g.gw.abort();
  assert.deepEqual(await Promise.all(calls), ['cut', 'cut']);
  await until(() => g.seen.every((s) => s.gone));
});

for (const how of ['pause', 'pause without abort', 'stop everyone', 'hang up'] as const) test(`${how} while tokens are being counted: the call never goes out`, async (t) => {
  let release = () => {};
  const g = await setup(t, { give: 0.03, count: async (s) => { await new Promise<void>((r) => { release = r; }); json(200, { input_tokens: 10 })(s); } });
  const c = new AbortController();
  const p = g.post(ask({ max_tokens: 2000, system: 'x'.repeat(5000) }), { signal: c.signal }).then((r) => r.status).catch(() => 'gone');
  await until(() => g.counts.length === 1); await tick();
  if (how === 'hang up') c.abort();
  if (how.startsWith('pause')) g.db.updateRobot('ann', { paused: 1 });
  if (how === 'pause') g.gw.abort('ann');
  if (how === 'stop everyone') { g.gw.closed = true; g.gw.abort(); }
  await tick(20); release();
  assert.equal(await p, how === 'hang up' ? 'gone' : 403);
  await tick(20);
  assert.equal(g.seen.length, 0); assert.equal(g.row(), undefined);
});

test('the model and pause are checked after the upload, not before', async (t) => {
  const g = await setup(t);
  const slow = async (change: () => void, body: any) => {
    const req = http.request(g.base + '/v1/messages', { method: 'POST', headers: { 'x-api-key': 'tok-ann' } });
    const text = JSON.stringify(body); req.write(text.slice(0, 10)); await tick(20);
    change(); req.end(text.slice(10));
    const [res] = await once(req, 'response'); res.resume(); return res.statusCode;
  };
  assert.equal(await slow(() => g.db.updateRobot('ann', { model: HAIKU }), ask()), 403);
  assert.equal(await slow(() => g.db.updateRobot('ann', { paused: 1 }), ask({ model: HAIKU })), 403);
  assert.equal(g.seen.length, 0);
});
