import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOSS_START, DESKS, PLACES, along, beside, blocked, distance, findPath, floorY, lengthOf, seatOf, zoneOf, slide } from '../server/world.ts';

const spots = [...DESKS.map((_, i) => seatOf(i)), ...Object.values(PLACES), BOSS_START];
test('every place can be walked to from every desk, without passing through anything', () => {
  for (const a of [seatOf(0), seatOf(11), PLACES['the bus stop']!]) for (const b of spots) {
    const path = findPath(a, b);
    assert.ok(path, JSON.stringify([a, b]));
    const n = lengthOf(path);
    for (let d = 0; d <= n; d += 0.05) assert.ok(!blocked(along(path, d), 0.15), JSON.stringify([a, b, along(path, d)]));
    assert.ok(distance(along(path, n), b) < 0.01);
  }
});
test('there is room to stand beside anyone at a desk', () => { for (let i = 0; i < DESKS.length; i++) assert.ok(beside(seatOf(i), PLACES['the door']!)); });
test('the boss cannot leave through walls, and the office is up the ramp', () => {
  for (let a = 0; a < 6.3; a += 0.1) for (const s of spots) {
    const p = slide(s, Math.sin(a) * 40, Math.cos(a) * 40, 0.28);
    assert.ok(Math.abs(p.x) <= 14 && p.z > -12 && p.z < 18);
  }
  assert.equal(floorY(BOSS_START), 0.7); assert.equal(zoneOf(BOSS_START), 'office'); assert.equal(floorY(seatOf(0)), 0);
  let jump = 0; for (let z = -7.5; z < -4; z += 0.01) jump = Math.max(jump, Math.abs(floorY({ x: 6.4, z }) - floorY({ x: 6.4, z: z + 0.01 })));
  assert.ok(jump < 0.02);
});
