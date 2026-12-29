import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { config } from './config.ts';
import type { FromPage, ToPage } from './events.ts';
import { Workplace } from './workplace.ts';

if (!config.apiKey) {
  console.error('No API key. Copy .env.example to .env and put your Anthropic API key in it.');
  process.exit(1);
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf',
};
const HOSTS = new Set([`localhost:${config.port}`, `127.0.0.1:${config.port}`]);
const dist = join(config.root, 'dist');
const pages = new Set<WebSocket>();
const work = new Workplace((m) => { const s = JSON.stringify(m); for (const p of pages) if (p.readyState === p.OPEN) p.send(s); });

const server = http.createServer(async (req, res) => {
  const send = (status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) =>
    res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', ...extra }).end(body);
  try {
    // Other web sites must not be able to reach this server through the browser.
    if (!HOSTS.has(req.headers.host ?? '') || ['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site']))) return send(403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET') return send(405, 'text/plain', 'Read only');
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    if (path === '/api/project') return send(200, 'application/json', JSON.stringify({ files: await work.box.list() }));
    const file = /^\/files\/(?:project|desk\/([^/]+))\/(.+)$/.exec(path);
    if (file) {
      let body: Buffer | string = file[1] ? work.desk.read(file[1], file[2]!) : await work.box.read(file[2]!);
      // Source links open in a new tab when clicked; sites refuse to load inside the preview.
      if (/\.html?$/i.test(path)) body = body.toString().replace(/<head(\s[^>]*)?>/i, '$&<base target="_blank">');
      // Made by robots, so it gets to run nothing and load nothing.
      return send(200, TYPES[extname(path).toLowerCase()] ?? 'text/plain; charset=utf-8', body,
        { 'content-security-policy': "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline' 'self'; font-src data:; frame-ancestors 'self'" });
    }
    const asset = resolve(dist, '.' + (path === '/' ? '/index.html' : path));
    if (!asset.startsWith(dist + sep) || !existsSync(asset)) return send(404, 'text/plain', 'Not found');
    send(200, TYPES[extname(asset)] ?? 'application/octet-stream', readFileSync(asset),
      { 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  } catch (e) { send(404, 'text/plain', (e as Error).message); }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024,
  verifyClient: ({ req, origin }: any) => HOSTS.has(req.headers.host) && [...HOSTS].some((h) => origin === `http://${h}`) });
let closing: NodeJS.Timeout | undefined;
let closed: Promise<void> = Promise.resolve();
wss.on('connection', async (ws) => {
  clearTimeout(closing);
  pages.add(ws);
  const tell = (m: ToPage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  ws.on('message', (raw) => {
    void (async () => work.command(JSON.parse(String(raw)) as FromPage))().catch((e) => tell({ t: 'error', text: e.message }));
  });
  ws.on('close', () => {
    pages.delete(ws);
    if (!pages.size) { clearTimeout(closing); closing = setTimeout(() => { if (!pages.size) closed = work.close(); }, config.closeAfterMs); }
  });
  await closed;
  if (!pages.size) return;
  work.open();
  tell({ t: 'state', state: work.state(true) });
});

let leaving = false;
async function leave() {
  if (leaving) process.exit(1); leaving = true;
  console.log('\nClosing up…');
  clearTimeout(closing);
  for (const p of pages) p.terminate();
  await work.shutdown().catch((e) => console.error(e.message));
  process.exit(0);
}
process.on('SIGINT', leave); process.on('SIGTERM', leave);

try { await work.start(); } catch (e) { console.error((e as Error).message); await work.box.remove(); process.exit(1); }
server.listen(config.port, '127.0.0.1', () => console.log(`The workshop is open at http://localhost:${config.port}  (Ctrl+C to close it)`));
