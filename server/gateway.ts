import http from 'node:http';
import { EventEmitter } from 'node:events';
import type { Db, RobotRow } from './db.ts';
import { type Budget, type Usage, PRICES, SEARCH_USD, costOf, worstPrices } from './budget.ts';

const MAX_AT_ONCE = 6;
const MAX_BODY = 32 * 1024 * 1024;
const MAX_OUTPUT = 16_000;
const MIN_OUTPUT = 1_024;
const MAX_SEARCHES = 5;
/** Results of a search are billed as input too, and can't be known beforehand. */
const TOKENS_PER_SEARCH = 12_000;
/** Pictures are charged by their size on screen, not in bytes. The API's own ceiling is 4,784. */
const TOKENS_PER_IMAGE = 5_000;
/** Instructions the API adds by itself when tools are used. */
const HIDDEN_TOKENS = 3_000;
const HELPER_MODEL = 'claude-haiku-5-5';
const SEARCH_TOOL = 'web_search_20250305';

// Everything below fails closed: anything not named is refused, because some request fields make
// Anthropic's servers contact other hosts, open account files, or charge differently.
// The fields and betas are what Claude Code 2.1.358 sends.
const FIELDS = new Set(['model', 'messages', 'system', 'tools', 'tool_choice', 'max_tokens', 'stream', 'metadata',
  'thinking', 'output_config', 'context_management']);
const BLOCKS = new Set(['text', 'image', 'document', 'search_result', 'thinking', 'redacted_thinking', 'tool_use', 'tool_result',
  'tool_reference', 'server_tool_use', 'web_search_tool_result', 'web_search_result', 'tool_addition', 'tool_removal']);
/** Compaction is not here: it is an extra model call that the usage totals leave out. */
const EDITS = new Set(['clear_thinking_20251015', 'clear_tool_uses_20250919']);
/** Others are dropped, not refused. */
const BETAS = new Set(['claude-code-20250219', 'interleaved-thinking-2025-05-14', 'context-management-2025-06-27',
  'per-turn-control-2026-07-01', 'mid-conversation-tool-changes-2026-07-01',
  'thinking-token-count-2026-05-13', 'effort-2025-11-24']);
/** Failures that happen before anything is sent, so nothing can have been charged. */
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

const custom = (t: any) => !!t && typeof t === 'object' && (t.type === undefined || t.type === null || t.type === 'custom');
const wholeNumber = (n: any) => n === undefined || n === null || (Number.isSafeInteger(n) && n >= 0);

/** Checks message content, however deeply nested, and counts what bytes say nothing about. */
function inspect(content: any, seen: { images: number; pdfs: number }): string | null {
  if (content === undefined || content === null || typeof content === 'string' || content.type === 'web_search_tool_result_error') return null;
  if (!Array.isArray(content)) return 'content must be text or a list';
  for (const b of content) {
    if (!BLOCKS.has(b?.type)) return `content of type "${b?.type}" is not allowed`;
    if (b.type === 'image' || b.type === 'document') {
      if (!['base64', 'text', 'content'].includes(b.source?.type)) return 'content from URLs or account files is not allowed';
      if (b.type === 'image') seen.images++; else if (b.source.type === 'base64') seen.pdfs++;
    }
    // A message can also define a new tool, past the check on the tools field. Only naming one from there is allowed.
    if (b.type === 'tool_addition' && b.tool?.type !== 'tool_reference') return 'defining tools inside messages is not allowed';
    const inner = inspect(b.content, seen) ?? inspect(b.source?.content, seen);
    if (inner) return inner;
  }
  return null;
}
function inspectAll(body: any) {
  const seen = { images: 0, pdfs: 0 };
  let reason = inspect(body.system, seen);
  for (const m of body.messages) reason ??= inspect(m?.content, seen);
  return { ...seen, reason };
}

export function refuseReason(body: any, robot: Pick<RobotRow, 'model'>): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'not a request';
  for (const k of Object.keys(body)) if (!FIELDS.has(k)) return `field "${k}" is not allowed`;
  if (body.model !== robot.model && body.model !== HELPER_MODEL) return `model "${body.model}" is not allowed`;
  if (!Object.hasOwn(PRICES, body.model)) return `model "${body.model}" has no known price`;
  if (!Array.isArray(body.messages)) return 'messages missing';
  if (!wholeNumber(body.max_tokens)) return 'max_tokens must be a whole number';
  if (!Array.isArray(body.tools ?? [])) return 'tools must be a list';
  let searches = 0;
  for (const t of body.tools ?? []) {
    if (custom(t)) continue;
    if (t?.type !== SEARCH_TOOL) return `tool type "${t?.type}" is not allowed`;
    if (!wholeNumber(t.max_uses)) return 'max_uses must be a whole number';
    if (++searches > 1) return 'only one search tool is allowed';
  }
  const edits = body.context_management?.edits ?? [];
  if (!Array.isArray(edits) || edits.some((e: any) => !EDITS.has(e?.type))) return 'this context_management is not allowed';
  return inspectAll(body).reason;
}

interface Options { db: Db; budget: Budget; apiKey: string; upstream: string }

/**
 * The robots' only way to reach a model. Swaps the robot's token for the real key,
 * lets through nothing but model calls, and enforces the money limits.
 */
export class Gateway extends EventEmitter<{ broke: [string]; spent: [string] }> {
  readonly server: http.Server;
  /** Set by "stop everyone": no model call gets out, whatever a robot process does. */
  closed = false;
  private o: Options;
  private live = new Map<string, Set<AbortController>>();
  private atOnce = new Map<string, number>();

  constructor(o: Options) {
    super();
    this.o = o;
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        // Not the message: for a malformed key, it contains the key.
        if (!res.headersSent) fail(res, 502, 'api_error', `Could not reach the model: ${e.cause?.code ?? e.name}`); else res.destroy();
      });
    });
  }

  /** Cuts off calls already under way. */
  abort(robotId?: string) {
    for (const [id, set] of this.live) if (!robotId || id === robotId) for (const c of set) c.abort();
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const token = String(req.headers['x-api-key'] ?? req.headers.authorization?.replace(/^Bearer /, '') ?? '');
    const robot = token ? this.o.db.robotByToken(token) : undefined;
    if (!robot) return fail(res, 401, 'authentication_error', 'Unknown robot');
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const counting = path === '/v1/messages/count_tokens';
    if (req.method !== 'POST' || (path !== '/v1/messages' && !counting)) return fail(res, 403, 'permission_error', 'Not available here');

    // Counted from before the upload, so a robot can't fill this computer's memory.
    const n = this.atOnce.get(robot.id) ?? 0;
    if (n >= MAX_AT_ONCE) return fail(res, 429, 'rate_limit_error', 'Too many calls at once');
    this.atOnce.set(robot.id, n + 1);
    res.on('close', () => this.atOnce.set(robot.id, this.atOnce.get(robot.id)! - 1));

    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) return fail(res, 413, 'request_too_large', 'Too large'); chunks.push(c); }
    let body: any;
    try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return fail(res, 400, 'invalid_request_error', 'Bad JSON'); }

    // From here on, stopping the robot or losing its connection ends the call, whatever stage it is at.
    const ctl = new AbortController();
    const mine = this.live.get(robot.id) ?? new Set(); mine.add(ctl); this.live.set(robot.id, mine);
    res.on('close', () => { if (!res.writableFinished) ctl.abort(); });
    if (res.destroyed) ctl.abort();
    try { await this.forward(req, res, body, token, ctl.signal); } finally { mine.delete(ctl); }
  }

  private async forward(req: http.IncomingMessage, res: http.ServerResponse, body: any, token: string, signal: AbortSignal) {
    // Read again after every wait: the boss may have just pressed stop.
    const current = () => {
      const r = this.o.db.robotByToken(token);
      return this.closed || signal.aborted || !r || r.paused ? null : r;
    };
    const robot = current();
    if (!robot) return fail(res, 403, 'permission_error', 'The boss has stopped you');
    const reason = refuseReason(body, robot);
    if (reason) return fail(res, 403, 'permission_error', reason);

    const url = new URL(req.url!, 'http://x');
    const query = url.searchParams.get('beta') === 'true' ? '?beta=true' : '';
    const headers: Record<string, string> = {
      'content-type': 'application/json', 'x-api-key': this.o.apiKey, 'accept-encoding': 'identity',
      'anthropic-version': String(req.headers['anthropic-version'] ?? '2023-06-01'),
    };
    const betas = String(req.headers['anthropic-beta'] ?? '').split(',').map((b) => b.trim()).filter((b) => BETAS.has(b));
    if (betas.length) headers['anthropic-beta'] = betas.join(',');
    const send = (path: string, content: any) => fetch(this.o.upstream + path + query,
      { method: 'POST', headers, body: JSON.stringify(content), signal, redirect: 'error' });

    if (url.pathname.endsWith('/count_tokens')) {
      const r = await send('/v1/messages/count_tokens', body);
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(this.withoutKey(await r.text()));
      return;
    }

    const search = body.tools?.find((t: any) => t.type === SEARCH_TOOL);
    // Without the stream, a search that goes on too long can't be seen and cut off.
    if (search && body.stream !== true) return fail(res, 403, 'permission_error', 'searching needs stream: true');

    const price = worstPrices(body.model);
    // The worst input price is for the one-hour cache. The five-minute one costs 1.25 times the base, not 2.
    // In our own JSON, this text can only be the real field: inside a string its quotes are escaped.
    const inPrice = JSON.stringify(body).includes('"ttl":"1h"') ? price.in : price.in * 0.625;
    let uses = search ? Math.min(search.max_uses ?? MAX_SEARCHES, MAX_SEARCHES) : 0;
    const wanted = Math.min(body.max_tokens ?? MAX_OUTPUT, MAX_OUTPUT);
    const least = Math.min(MIN_OUTPUT, wanted);
    const can = () => this.o.budget.canSpend(robot.id);

    // Text is at most one token per byte, so bytes are a safe upper bound. Only ask for the exact
    // count, which costs a round trip, when that bound doesn't fit or, for PDFs, doesn't hold.
    const { images, pdfs } = inspectAll(body);
    let tokens = pdfs ? Infinity : HIDDEN_TOKENS + images * TOKENS_PER_IMAGE
      + Buffer.byteLength(JSON.stringify({ s: body.system, m: body.messages, t: body.tools, o: body.output_config }));
    // The model reads everything again after each search, results so far included. One search over
    // the limit just gets an error back; at the second the call is cut off. Hence two more readings.
    const inputUsd = (n: number) => n === 0 && !search ? tokens * inPrice
      : n * SEARCH_USD + (tokens * (n + 3) + TOKENS_PER_SEARCH * n * (n + 5) / 2) * inPrice;
    if (inputUsd(uses) + wanted * price.out > can()) {
      const pick = Object.fromEntries(['model', 'messages', 'system', 'tools', 'tool_choice', 'thinking', 'output_config'].filter((k) => k in body).map((k) => [k, body[k]]));
      const n = await send('/v1/messages/count_tokens', pick).then(async (r) => r.ok ? ((await r.json()) as any).input_tokens : null).catch(() => null);
      if (!current()) return fail(res, 403, 'permission_error', 'The boss has stopped you');
      if (Number.isFinite(n)) tokens = Math.min(tokens, n * 1.05);
      if (tokens === Infinity) return fail(res, 400, 'invalid_request_error', 'Could not work out what this PDF would cost');
    }
    while (uses > 1 && inputUsd(uses) + least * price.out > can()) uses--;
    if (search) search.max_uses = uses;

    // No waiting between looking at the money and reserving it.
    body.max_tokens = Math.min(wanted, Math.floor((can() - inputUsd(uses)) / price.out));
    const reserved = inputUsd(uses) + body.max_tokens * price.out;
    const id = body.max_tokens >= least ? this.o.budget.reserve(robot.id, body.model, reserved) : null;
    if (id === null) {
      this.emit('broke', robot.id);
      return fail(res, 400, 'invalid_request_error', 'Out of money');
    }

    const sentAt = Date.now();
    let usage: Usage | null = null, finished = false, free = false, searched = 0;
    const learn = (m: any) => {
      const u = m?.type === 'message_start' ? m.message?.usage : m?.usage;
      if (u) usage = { ...usage, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null)) };
      if (m?.type === 'message_delta' || m?.type === 'message') finished = true;
      if (m?.type === 'content_block_start' && m.content_block?.type === 'server_tool_use') searched++;
    };
    const runaway = () => searched > uses + 1 && !finished;
    try {
      const up = await send('/v1/messages', body);
      free = !up.ok;
      const out: Record<string, string> = { 'content-type': up.headers.get('content-type') ?? 'application/json' };
      for (const h of ['request-id', 'retry-after']) if (up.headers.get(h)) out[h] = up.headers.get(h)!;
      res.writeHead(up.status, out);
      if (!up.ok) return void res.end(this.withoutKey(await up.text()));
      const sse = out['content-type']!.includes('event-stream');
      const dec = new TextDecoder(); let buf = '';
      for await (const chunk of up.body ?? []) {
        res.write(chunk);
        buf += dec.decode(chunk, { stream: true });
        if (sse) {
          const lines = buf.split('\n'); buf = lines.pop()!;
          for (const l of lines) if (l.startsWith('data:')) try { learn(JSON.parse(l.slice(5))); } catch { /* not JSON */ }
          if (runaway()) break; // Leaving the loop closes the connection to the model.
        }
      }
      if (!sse) try { learn(JSON.parse(buf)); } catch { /* stays at the reserved price */ }
      if (runaway()) res.destroy(); else res.end();
    } catch (e) {
      if (NEVER_SENT.has((e as any).cause?.code)) free = true;
      if (!signal.aborted) throw e;
      res.destroy();
    } finally {
      if (free) this.o.budget.settle(id, 0, null);
      else if (usage && finished) this.o.budget.settle(id, costOf(body.model, usage), usage);
      else if (usage) {
        // Cut off midway: the final count never came. Assume a fast model ran the whole time.
        const guess = Math.min(body.max_tokens, Math.ceil((Date.now() - sentAt) / 1000 * 200) + 50);
        const u: Usage = { ...(usage as Usage), output_tokens: guess };
        // While searching, the usage so far is only that of the first reading.
        const usd = search ? inputUsd(Math.min(searched, uses)) + guess * price.out : costOf(body.model, u);
        this.o.budget.settle(id, Math.min(usd, reserved), u);
      }
      // With no usage at all the reservation stands: better to overcount than overspend.
      this.emit('spent', robot.id);
    }
  }

  private withoutKey(text: string) { return this.o.apiKey ? text.replaceAll(this.o.apiKey, '[key]') : text; }
}

function fail(res: http.ServerResponse, status: number, type: string, message: string) {
  // `x-should-retry: false` stops the client library from repeating a refusal.
  res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify({ type: 'error', error: { type, message } }));
}
