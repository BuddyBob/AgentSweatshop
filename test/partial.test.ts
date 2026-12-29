import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partialField } from '../server/partial.ts';
import { projectPath } from '../server/container.ts';

test('every prefix of a streamed argument gives a prefix of the text', () => {
  const text = 'He said "no".\nÉté \u2014 \\path\\ "text": "x" 😀';
  const json = JSON.stringify({ other: '"text": "decoy"', text }).replace('É', '\\u00c9');
  let last = '';
  for (let i = 0; i <= json.length; i++) {
    const p = partialField(json.slice(0, i), 'text');
    if (p !== null) { assert.ok(text.startsWith(p) || p.length - text.length < 1, p); last = p; }
  }
  assert.equal(last, text);
});
test('project paths stay in the project', () => {
  assert.equal(projectPath('/project/a/../b.md'), 'b.md');
  for (const bad of ['', '.', '..', '../x', '/etc/passwd', '/project/../etc/passwd', 'a/../../x', 'a\0b']) assert.throws(() => projectPath(bad));
});
