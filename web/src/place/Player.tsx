import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { FromPage, RobotView } from '../../../server/events.ts';
import { BOXES, CEILING, REVIEW, blocked, distance, floorY, slide, zoneOf } from '../../../server/world.ts';
import { me } from './me.ts';
import { bossRig, stride } from './rig.ts';
import { sound } from './sound.ts';

export type Near = { kind: 'robot'; id: string } | { kind: 'review' } | null;
const R = 0.28, damp = THREE.MathUtils.damp;

function open(x: number, y: number, z: number): boolean {
  if (z < 7.15 && y > CEILING - 0.12) return false;
  if (y < floorY({ x, z }) + 0.12 || Math.abs(x) > 13.8 || z > 17.8) return false;
  if (Math.abs(z - 7) < 0.25 && y > 2.2) return false;
  return !BOXES.some((b) => y < (b.kind === 'desk' ? 1.3 : b.h) + 0.05 && x > b.x0 - 0.12 && x < b.x1 + 0.12 && z > b.z0 - 0.12 && z < b.z1 + 0.12);
}

const amountStill = (q: { vx: number; vz: number }) => Math.hypot(q.vx, q.vz) < 0.3;

export function Player({ robots, busy, facing, send, onNear }: { robots: RobotView[]; busy: boolean; /** The robot being spoken to. */ facing: string | null; send: (m: FromPage) => boolean; onNear: (n: Near) => void }) {
  const rig = useMemo(bossRig, []);
  const { gl, camera } = useThree();
  const keys = useRef(new Set<string>());
  const s = useRef({ vx: 0, vz: 0, phase: 0, step: 0, h: me.yaw, dist: 2.4, shift: 0, sent: 0, sx: NaN, sz: NaN, near: '', look: 0, y: floorY(me) });
  const live = useRef({ busy, robots, facing, onNear, send }); live.current = { busy, robots, facing, onNear, send };

  useEffect(() => { if (busy) keys.current.clear(); }, [busy]);
  useEffect(() => {
    const typing = (e: Event) => e.target instanceof HTMLElement && !!e.target.closest('input, textarea, select, dialog');
    const down = (e: KeyboardEvent) => {
      if (live.current.busy || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if (e.code === 'KeyV' && !e.repeat) { me.first = !me.first; localStorage.setItem('view', me.first ? 'first' : 'third'); }
      keys.current.add(e.code); sound.start();
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => keys.current.clear();
    const el = gl.domElement; let held = false;
    const press = () => {
      held = true; sound.start(); if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (!live.current.busy) void Promise.resolve(el.requestPointerLock()).catch(() => { /* dragging still turns the view */ });
    };
    const release = () => { held = false; };
    const move = (e: MouseEvent) => {
      if (live.current.busy || (document.pointerLockElement !== el && !held)) return;
      me.yaw -= e.movementX * 0.0024; me.pitch = THREE.MathUtils.clamp(me.pitch - e.movementY * 0.0021, -1.1, 0.9);
    };
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur);
    el.addEventListener('mousedown', press); addEventListener('mouseup', release); addEventListener('mousemove', move);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur); el.removeEventListener('mousedown', press); removeEventListener('mouseup', release); removeEventListener('mousemove', move); };
  }, [gl]);

  useFrame(({ size }, step) => {
    const dt = Math.min(step, 0.1), k = keys.current, q = s.current, has = (...c: string[]) => +c.some((x) => k.has(x));
    if (!live.current.busy) me.yaw += (has('ArrowLeft') - has('ArrowRight')) * dt * 2.2;
    // Look at whoever you are talking to, and keep them clear of the panel on the right.
    const other = live.current.facing && me.robots.get(live.current.facing);
    if (other) {
      const d = Math.atan2(other.x - me.x, other.z - me.z) - me.yaw, k = 1 - Math.exp(-6 * dt);
      me.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * k; me.pitch += (-0.1 - me.pitch) * k; if (amountStill(q)) q.h = me.yaw;
    }
    const aside = live.current.facing && size.width > 700 ? 215 : 0;
    q.shift = damp(q.shift, aside, 7, dt);
    if (q.shift > 0.5) (camera as THREE.PerspectiveCamera).setViewOffset(size.width, size.height, q.shift, 0, size.width, size.height); else if ((camera as THREE.PerspectiveCamera).view) (camera as THREE.PerspectiveCamera).clearViewOffset();
    const f = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown'), r = has('KeyD') - has('KeyA'), n = Math.hypot(f, r) || 1, v = has('ShiftLeft', 'ShiftRight') ? 4.6 : 2.6;
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    q.vx = damp(q.vx, (sin * f - cos * r) / n * v, 12, dt); q.vz = damp(q.vz, (cos * f + sin * r) / n * v, 12, dt);
    const from = { x: me.x, z: me.z }; let to = slide(from, q.vx * dt, q.vz * dt, R);
    // Robots are solid, but one walking into you can't pin you in place.
    for (const p of me.robots.values()) {
      const d = distance(to, p); if (d >= 0.52 || d >= distance(from, p) || d < 1e-3) continue;
      const out = { x: p.x + (to.x - p.x) * 0.52 / d, z: p.z + (to.z - p.z) * 0.52 / d };
      to = blocked(out, R) || distance(out, from) > 0.5 ? from : out; // slide around it
    }
    me.x = to.x; me.z = to.z; q.y = damp(q.y, floorY(me), 18, dt); sound.at = me;
    const moved = distance(from, to), going = moved / Math.max(dt, 1e-4), amount = Math.min(1, going / 2);
    q.phase += moved / 0.36;
    if (going > 0.4 && Math.floor(q.phase / Math.PI) !== q.step) { q.step = Math.floor(q.phase / Math.PI); sound.step(me); }
    if (going > 0.4) { const want = Math.atan2(q.vx, q.vz), d = Math.atan2(Math.sin(want - q.h), Math.cos(want - q.h)); q.h += d * (1 - Math.exp(-11 * dt)); }
    rig.root.position.set(me.x, q.y, me.z); rig.root.rotation.y = q.h; rig.body.position.y = 0.88 + Math.abs(Math.cos(q.phase)) * 0.03 * amount;
    stride(q.phase, amount, rig.legs, rig.arms);

    const cp = Math.cos(me.pitch), dx = sin * cp, dy = Math.sin(me.pitch), dz = cos * cp;
    let px = me.x, pz = me.z; const py = q.y + 1.62;
    let dist = 0;
    if (!me.first) {
      for (let i = 1; i <= 9 && open(me.x - cos * i * 0.05, py, me.z + sin * i * 0.05); i++) { px = me.x - cos * i * 0.05; pz = me.z + sin * i * 0.05; }
      for (let d = 0.1; d <= 2.4; d += 0.08) { if (!open(px - dx * d, py + 0.12 - dy * d, pz - dz * d)) break; dist = d; }
    }
    q.dist = dist < q.dist ? dist : damp(q.dist, dist, 5, dt);
    camera.position.set(px - dx * q.dist, py + (me.first ? 0 : 0.12) - dy * q.dist, pz - dz * q.dist);
    camera.lookAt(camera.position.x + dx, camera.position.y + dy, camera.position.z + dz);
    rig.root.visible = !me.first && q.dist > 0.75;

    const t = performance.now();
    if (t - q.look > 100) {
      q.look = t; let best: Near = null, score = Infinity;
      for (const b of live.current.robots) {
        const p = me.robots.get(b.id); if (!p || zoneOf(p) !== zoneOf(me)) continue;
        const d = distance(p, me), facing = ((p.x - me.x) * sin + (p.z - me.z) * cos) / (d || 1);
        if (d < 2.5 && (facing > 0.3 || d < 0.8) && d - facing < score) { score = d - facing; best = { kind: 'robot', id: b.id }; }
      }
      if (!best && distance(me, REVIEW) < 2.1) best = { kind: 'review' };
      const name = best ? best.kind === 'robot' ? best.id : 'review' : '';
      if (name !== q.near) { q.near = name; live.current.onNear(best); }
    }
    if (t - q.sent > 250 && (me.x !== q.sx || me.z !== q.sz)) { q.sent = t; if (live.current.send({ t: 'at', x: me.x, z: me.z })) { q.sx = me.x; q.sz = me.z; } }
  });
  return <primitive object={rig.root} />;
}
