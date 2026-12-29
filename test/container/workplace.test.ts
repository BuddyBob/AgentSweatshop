// The whole workplace with only the model faked: gateway, container, Claude binary, SDK, tools, desk.
// Needs Docker and the image (npm run image).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ToPage, WorldEvent } from '../../server/events.ts';
import { FakeModel } from './fake-model.ts';

const model = new FakeModel();
const prefix = `sweatshop-test-${process.pid}`;
const data = mkdtempSync(join(tmpdir(), 'sweatshop-'));
Object.assign(process.env, { SWEATSHOP_PREFIX: prefix, SWEATSHOP_DATA: data, ANTHROPIC_API_KEY: 'sk-real-key', ANTHROPIC_UPSTREAM: await model.listen(), SECRET_OF_MINE: 'home-secret', SWEATSHOP_WALK_SPEED: '40' });
const { Workplace } = await import('../../server/workplace.ts');
const { config } = await import('../../server/config.ts');
const { distance, seatOf } = await import('../../server/world.ts');

let live: ToPage[] = [];
const events: WorldEvent[] = [];
let work = new Workplace(receive);
function receive(m: ToPage) { live.push(m); if (m.t === 'event') events.push(m.event); }
const inBox = (...cmd: string[]) => execFileSync('docker', ['exec', '-u', 'w2', `${prefix}-robots`, ...cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
async function until<T>(what: string, f: () => T | undefined | false | null, ms = 12_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end;) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); }
  throw new Error(`Timed out waiting for ${what}. Last events: ${JSON.stringify(events.slice(-8), null, 1)}`);
}
const ev = (type: string, from = 0) => events.slice(from).find((e) => e.type === type) as any;
const who = (id: string) => work.robots.find((r) => r.row.id === id)!;
const atDesk = (id: string) => distance(who(id).body.now(), seatOf(who(id).row.slot - 1)) < 0.2;
const idle = () => until('everyone to finish', () => work.robots.every((r) => !(r as any).busy));
const say = (text: string) => work.command({ t: 'say', to: 'ines', text });
const toolNames = (body: any) => (body.tools ?? []).map((t: any) => t.name);
/** Requests of the robot itself, not the binary's own small helper calls. */
const thoughts = () => model.requests.filter((r) => toolNames(r.body).includes('mcp__office__say'));

before(async () => { await work.start(); work.open(); });
after(async () => {
  await work.shutdown().catch(() => {}); model.server.closeAllConnections(); model.server.close();
  execFileSync('sh', ['-c', `docker volume rm -f ${prefix}-project ${prefix}-homes; docker network rm ${prefix}-inside`]);
});

test('without money nothing is sent to the model', async () => {
  await say('Hello, are you there?');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(model.requests.length, 0);
  assert.equal(who('ines').activity, 'out_of_money');
});

test('given money, it reads the waiting words, answers aloud, works, and puts real files on the desk', async () => {
  model.script = (_b, last) => {
    if (last.includes('are you there')) return { delayMs: 15, blocks: [{ tool: 'mcp__office__say', input: { to: 'boss', text: 'Here. "Listening", as ever.' } }, { tool: 'Write', input: { file_path: '/project/story.md', content: '# Rain\nIt rained.' } }] };
    if (last.includes('tool_result') && !last.includes('item ')) {
      if (!last.includes('ran-in-box')) return { blocks: [{ tool: 'Bash', input: { command: 'wc -l /project/story.md && echo ran-in-box', description: 'Count the lines' } }] };
      return { blocks: [{ tool: 'mcp__office__put_on_desk', input: { title: 'Rain', files: ['/project/story.md'] } }] };
    }
    return { blocks: [{ text: 'Done with that.' }] };
  };
  await work.command({ t: 'giveMoney', robotId: 'ines', usd: 3 });
  const item = await until('the desk', () => work.desk.get(ev('desk.submitted')?.itemId));
  await idle();
  assert.equal(events.filter((e) => e.type === 'problem').length, 0, JSON.stringify(ev('problem')));
  assert.equal(work.desk.read(item.id, 'story.md').toString(), '# Rain\nIt rained.');
  assert.equal((events.findLast((e) => e.type === 'speech.ended') as any).heardText, 'Here. "Listening", as ever.');
  const speech = live.filter((m) => m.t === 'live.speech').map((m) => m.text);
  assert.ok(speech.some((t) => t && t !== speech.at(-1)), 'speech arrives before it is complete');
  assert.ok(live.some((m) => m.t === 'live.monitor' && m.text.includes('It rained')));
  assert.ok(events.some((e) => e.type === 'activity.changed' && e.activity === 'typing'));
});

test('the robot only has the tools it was given, and the key stays outside', () => {
  const first = thoughts()[0]!;
  assert.deepEqual(toolNames(first.body).sort(), ['Bash', 'Edit', 'Glob', 'Grep', 'Read', 'WebSearch', 'Write',
    'mcp__office__go', 'mcp__office__open_page', 'mcp__office__put_on_desk', 'mcp__office__say', 'mcp__office__send_message', 'mcp__office__track_task'].sort());
  assert.equal(first.body.model, 'claude-sonnet-5-6');
  assert.equal(first.headers['x-api-key'], 'sk-real-key');
  assert.ok(!JSON.stringify(model.requests.map((r) => r.body)).includes('sk-real-key'));
  const env = inBox('sh', '-c', 'cat /proc/[0-9]*/environ 2>/dev/null | tr "\\0" "\\n"');
  assert.match(env, /ANTHROPIC_API_KEY=robot-/);
  assert.ok(!env.includes('sk-real-key') && !env.includes('home-secret'));
  assert.ok(work.budget.spentToday('ines') > 0 && work.budget.wallet('ines') < 3);
});

test('the container has no way out and no way in to other robots or this computer', () => {
  const fails = (...c: string[]) => assert.throws(() => inBox('timeout', '4', ...c));
  const connect = (host: string, port: number) => ['node', '-e', `require('net').connect(${port},'${host}').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))`];
  const port = (work.gateway.server.address() as any).port, host = (work.gateway.server.address() as any).address;
  inBox('timeout', '4', ...connect('relay', 8080)); // the one way that is open
  fails(...connect('1.1.1.1', 443)); fails(...connect(host, port)); fails(...connect('host.docker.internal', port));
  fails('getent', 'hosts', 'example.com');
  fails('touch', '/usr/bin/x'); fails('ls', '/home/w1'); fails('ls', '/var/run/docker.sock');
  assert.equal(inBox('sh', '-c', 'grep CapEff /proc/self/status').trim().split(/\s+/)[1], '0000000000000000');
});

test('a planted link cannot pull a file off this computer', async () => {
  inBox('ln', '-sf', '/etc/hostname', '/project/link'); inBox('ln', '-sfn', '/etc', '/project/dir');
  await assert.rejects(work.box.read('link')); await assert.rejects(work.box.read('dir/hostname'));
  await assert.rejects(work.box.read('../etc/hostname')); await assert.rejects(work.box.read('/etc/hostname'));
});

test('a web search goes through the gateway, and its results become pages it may open', async () => {
  const from = events.length, n = model.requests.length;
  model.script = (b, last) => {
    if (b.tools?.some((t: any) => /^web_search/.test(t.type ?? ''))) return { blocks: [
      { raw: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'rain' } } },
      { raw: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', title: 'Rain report', url: 'https://weather.example/rain', encrypted_content: 'x', page_age: null }] } },
      { text: 'It rains.' }] };
    return last.includes('look up') ? { blocks: [{ tool: 'WebSearch', input: { query: 'rain' } }] } : { blocks: [{ text: '.' }] };
  };
  await say('look up rain');
  const end = await until('the search', () => ev('tool.ended', from));
  assert.ok(end.ok);
  assert.ok(work.db.hasSeenUrl('https://weather.example/rain'));
  assert.ok(!work.db.hasSeenUrl('https://weather.example/rain?stolen=data'));
  if (process.env.SHOW) console.log(model.requests.slice(n).map((r) => [Object.keys(r.body).join(), JSON.stringify(r.body.tools?.filter((t: any) => t.type)), r.headers['anthropic-beta'], r.body.max_tokens]));
  await idle();
});

test('new words cut in on a long step and are answered', async () => {
  const from = events.length;
  model.script = (_b, last) => last.includes('start the long job')
    ? { blocks: [{ tool: 'Bash', input: { command: 'sleep 100', description: 'Long job' } }] }
    : last.includes('Forget it') ? { blocks: [{ tool: 'mcp__office__say', input: { to: 'boss', text: 'Dropped.' } }] } : { blocks: [{ text: '.' }] };
  await say('start the long job');
  await until('the long job', () => ev('tool.started', from));
  const t = Date.now();
  await say('Forget it, talk to me.');
  await until('the answer', () => events.slice(from).find((e) => e.type === 'speech.ended' && e.heardText === 'Dropped.'));
  assert.ok(Date.now() - t < 12_000);
  await idle();
  assert.equal(events.slice(from).filter((e) => e.type === 'problem').length, 0);
});

test('stop ends the work at once, mid-sentence', async () => {
  const from = events.length; live = [];
  model.script = () => ({ delayMs: 120, blocks: [{ tool: 'mcp__office__say', input: { to: 'boss', text: 'word '.repeat(400) } }] });
  await say('Tell me everything.');
  await until('speech', () => live.some((m) => m.t === 'live.speech' && m.text.length > 20));
  await work.command({ t: 'stop', robotId: 'ines' });
  const end = await until('silence', () => events.slice(from).find((e) => e.type === 'speech.ended' && e.actor.kind === 'robot') as any, 6000);
  assert.equal(end.cutOff, true);
  await idle();
  const n = model.requests.length;
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(model.requests.length, n, 'no more model calls');
});

test('stopping everyone kills processes and closes the gateway; letting them work resumes the task', async () => {
  const from = events.length;
  model.script = (_b, last) => last.includes('hum along')
    ? { blocks: [{ tool: 'Bash', input: { command: 'nohup sleep 7777 & sleep 100', description: 'Hum' } }] } : { blocks: [{ tool: 'mcp__office__say', input: { to: 'boss', text: 'Back at it.' } }] };
  await say('hum along');
  await until('the humming', () => ev('tool.started', from));
  await new Promise((r) => setTimeout(r, 700));
  assert.match(inBox('ps', 'ax'), /sleep 7777/);
  await work.command({ t: 'stopAll' });
  assert.doesNotMatch(inBox('ps', 'ax'), /sleep 7777|claude/);
  const n = model.requests.length;
  await say('Are you there now?');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(model.requests.length, n);
  model.script = (_b, last) => last.includes('tool_result') ? { blocks: [{ text: '.' }] } : { blocks: [{ tool: 'mcp__office__say', input: { to: 'boss', text: 'Back at it.' } }] };
  await work.command({ t: 'startAll' });
  await until('it to resume', () => events.slice(from).find((e) => e.type === 'speech.ended' && e.heardText === 'Back at it.'));
  await idle();
});

test('sent-back work wakes it with the notes; approved work is filed without spending', async () => {
  const item = work.desk.get((ev('desk.submitted') as any).itemId)!;
  const n = model.requests.length;
  await work.command({ t: 'review', itemId: item.id, verdict: 'returned', notes: 'Too short.' });
  await until('the notes to arrive', () => model.requests.slice(n).some((r) => JSON.stringify(r.body.messages.at(-1)).includes('Too short.')));
  await idle();
  const again = await work.desk.submit('ines', 'Rain, longer', ['story.md']);
  const m = model.requests.length;
  await work.command({ t: 'review', itemId: again.id, verdict: 'approved' });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(model.requests.length, m);
  const [dir] = readdirSync(join(data, 'approved'));
  assert.equal(readFileSync(join(data, 'approved', dir!, 'story.md'), 'utf8'), '# Rain\nIt rained.');
});

test('they walk over to talk, and walk back to their own desk to work', async () => {
  const from = events.length;
  await work.command({ t: 'giveMoney', robotId: 'bram', usd: 1 });
  model.script = (b, last) => {
    const ines = JSON.stringify(b.system).includes('You are Ines');
    if (ines && last.includes('ask Bram')) return { blocks: [{ tool: 'mcp__office__say', input: { to: 'Bram', text: 'Did the lorry come?' } }] };
    if (ines && last.includes('arrives on your computer')) return { blocks: [{ tool: 'Bash', input: { command: 'echo back', description: 'Back to it' } }] };
    if (!ines && last.includes('Did the lorry come')) return { blocks: [{ tool: 'mcp__office__send_message', input: { to: 'ines', text: 'It did not.' } }] };
    return { blocks: [{ text: '.' }] };
  };
  await say('Please ask Bram about the lorry');
  const heard = await until('Ines to speak', () => events.slice(from).find((e) => e.type === 'speech.ended' && e.to.includes('bram')) as any);
  assert.equal(heard.bossHears, false, 'the boss is up in the office');
  assert.ok(distance(who('ines').body.now(), who('bram').body.now()) < 1.5);
  assert.ok(events.slice(from).some((e) => e.type === 'activity.changed' && e.activity === 'walking' && e.detail === 'to Bram'));
  await until('the note', () => ev('message.sent', from));
  await until('Ines to work again', () => events.slice(from).find((e) => e.type === 'tool.ended' && e.actor.kind === 'robot' && e.actor.id === 'ines'));
  assert.ok(atDesk('ines'));
  await idle();
});

test('stopped on the way, it stays where it is and delivers nothing', async () => {
  const from = events.length, had = work.db.desk().length;
  (config as any).walkSpeed = 1;
  model.script = (_b, last) => last.includes('Deliver it') ? { blocks: [{ tool: 'mcp__office__put_on_desk', input: { title: 'Late', files: ['story.md'] } }] } : { blocks: [{ text: '.' }] };
  await say('Deliver it');
  await until('it to set off', () => who('ines').body.walking());
  await new Promise((r) => setTimeout(r, 600));
  await work.command({ t: 'stop', robotId: 'ines' });
  await idle(); (config as any).walkSpeed = 40;
  assert.ok(!who('ines').body.walking() && !atDesk('ines'));
  assert.equal(work.db.desk().length, had);
  assert.equal(events.slice(from).filter((e) => e.type === 'problem').length, 0);
});

test('a shout reaches everyone who can think, and only them', async () => {
  const n = model.requests.length;
  model.script = () => ({ blocks: [{ text: '.' }] });
  await work.command({ t: 'say', to: 'room', text: 'Fire drill' });
  await until('both to hear', () => ['Ines', 'Bram'].every((x) => model.requests.slice(n).some((r) => JSON.stringify(r.body.system).includes(`You are ${x}`) && JSON.stringify(r.body.messages).includes('Fire drill'))));
  await idle();
  assert.ok(!model.requests.slice(n).some((r) => /You are (Marlow|Wren|Teo)/.test(JSON.stringify(r.body.system))));
});

test('closed, nothing runs; reopened after a restart, the same session goes on', async () => {
  const session = who('ines').row.session_id;
  await work.close();
  assert.doesNotMatch(inBox('ps', 'ax'), /claude/);
  await work.shutdown();
  work = new Workplace(receive);
  await work.start(); work.open();
  const n = model.requests.length;
  await say('Do you remember the rain?');
  const r = await until('a thought', () => model.requests.slice(n).find((x) => toolNames(x.body).includes('mcp__office__say')));
  assert.ok(JSON.stringify(r.body.messages).includes('are you there'), 'earlier conversation is still there');
  await idle();
  assert.equal(who('ines').row.session_id, session);
  assert.ok(existsSync(join(data, 'sweatshop.db')));
});

test('a session begun under older instructions is replaced, and the robot is told what came before', async () => {
  const old = who('ines').row.session_id;
  await work.shutdown();
  work = new Workplace(receive); work.db.updateRobot('ines', { rev: null });
  await work.start(); work.open();
  who('ines').row.rev = null;
  const n = model.requests.length;
  await say('Still with us?');
  const r = await until('a thought', () => model.requests.slice(n).find((x) => toolNames(x.body).includes('mcp__office__say')));
  const text = JSON.stringify(r.body.messages);
  assert.ok(text.includes('You have worked here before') && text.includes('Do you remember the rain?') && text.includes('Marlow, editor'));
  await idle();
  assert.notEqual(who('ines').row.session_id, old);
});
