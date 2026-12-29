import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { Budget } from '../server/budget.ts';
import { Db } from '../server/db.ts';
import { Gateway } from '../server/gateway.ts';

const db = new Db(':memory:');
db.sql.exec(`INSERT INTO robots (id, name, job, background, model, slot, token) VALUES ('a', 'A', '', '', 'claude-sonnet-5-6', 1, 'tok')`);
const gw = new Gateway({ db, budget: new Budget(db, { robot: 5, total: 5 }), apiKey: 'k', upstream: 'http://127.0.0.1:1' });
await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
const { port } = gw.server.address() as AddressInfo;
after(() => { gw.server.closeAllConnections(); gw.server.close(); });

function upload() {
  const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/v1/messages', headers: { 'x-api-key': 'tok' }, agent: false });
  const status = new Promise<number>((r) => { req.on('response', (x) => { x.resume(); r(x.statusCode!); }); req.on('error', () => r(0)); });
  req.write('{'); // and never finishes
  return { req, status };
}
test('a robot can hold only a few calls open, and gets its places back', async () => {
  const held = Array.from({ length: 6 }, upload);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await upload().status, 429);
  for (const h of held) h.req.destroy();
  await new Promise((r) => setTimeout(r, 200));
  const again = upload(); again.req.end('nonsense');
  assert.equal(await again.status, 400);
});
