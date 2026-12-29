// Stands in for the Claude API so the real container, the real Claude binary and the real
// SDK can be tested without a key. It is only ever used by tests.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Block = { text: string } | { raw: object } | { tool: string; input: unknown };
export type Reply = { blocks: Block[]; delayMs?: number };
type Script = (body: any, lastUser: string) => Reply;

export class FakeModel {
  script: Script = () => ({ blocks: [{ text: 'ok' }] });
  requests: { headers: http.IncomingHttpHeaders; body: any }[] = [];
  aborted = 0;
  server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = JSON.parse(raw || '{}');
    if (req.url!.includes('count_tokens')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1000}');
    this.requests.push({ headers: req.headers, body });
    let gone = false; res.on('close', () => { if (!res.writableFinished) { gone = true; this.aborted++; } });
    const last = body.messages.findLast((m: any) => m.role === 'user');
    const reply = this.script(body, typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content));
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send('message_start', { message: { id: `msg_${this.requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } });
    let i = 0;
    for (const b of reply.blocks) {
      if ('text' in b) {
        send('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        send('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
      } else if ('raw' in b) {
        send('content_block_start', { index: i, content_block: b.raw });
      } else {
        send('content_block_start', { index: i, content_block: { type: 'tool_use', id: `toolu_${this.requests.length}_${i}`, name: b.tool, input: {} } });
        for (const part of JSON.stringify(b.input).match(/[^]{1,12}/g) ?? []) {
          if (gone) return;
          send('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: part } });
          if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
        }
      }
      send('content_block_stop', { index: i++ });
    }
    send('message_delta', { delta: { stop_reason: reply.blocks.some((b) => 'tool' in b) ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 100 } });
    send('message_stop', {});
    res.end();
  });
  async listen() { await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`; }
}
