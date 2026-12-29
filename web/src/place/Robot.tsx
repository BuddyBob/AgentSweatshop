import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { RobotView } from '../../../server/events.ts';
import { along, distance, floorY, seatOf } from '../../../server/world.ts';
import { activityWords } from '../words.ts';
import { Sheet, box, merged, wrap } from './kit.ts';
import { lookOf, reach, robotRig, stride } from './rig.ts';
import { me } from './me.ts';
import { sound } from './sound.ts';

const SANS = 'system-ui, sans-serif', damp = THREE.MathUtils.damp;
const turn = (from: number, to: number, k: number, dt: number) => { const d = Math.atan2(Math.sin(to - from), Math.cos(to - from)); return from + d * (1 - Math.exp(-k * dt)); };

function drawTag(s: Sheet, r: RobotView) {
  const { g } = s; g.clearRect(0, 0, 512, 160); g.textAlign = 'center'; g.lineJoin = 'round';
  const line = (text: string, y: number, font: string, color: string) => {
    g.font = font; let t = text; while (t.length > 4 && g.measureText(t).width > 490) t = `${t.slice(0, -2).trimEnd()}…`;
    g.lineWidth = 7; g.strokeStyle = 'rgba(12,15,11,.85)'; g.strokeText(t, 256, y); g.fillStyle = color; g.fillText(t, 256, y);
  };
  line(r.name, 58, `700 56px ${SANS}`, '#f1f5e4'); line(r.job, 98, `400 30px ${SANS}`, '#bcc7ae');
  line(activityWords(r.activity, r.detail), 138, `400 30px ${SANS}`, r.activity === 'out_of_money' ? '#f0a58a' : '#d6eab0');
  s.texture.needsUpdate = true;
}
function drawBubble(s: Sheet, text: string): number {
  const { g } = s; g.clearRect(0, 0, 768, 420); g.font = `600 42px ${SANS}`; g.textAlign = 'left';
  let lines = wrap(g, text.trim(), 690); if (lines.length > 6) { lines = lines.slice(-6); lines[0] = `… ${lines[0]}`; }
  const h = lines.length * 52 + 36, w = Math.max(...lines.map((l) => g.measureText(l).width)) + 56, x = (768 - w) / 2, y = 400 - h;
  g.fillStyle = 'rgba(233,236,219,.96)'; g.beginPath(); g.roundRect(x, y, w, h, 14); g.fill();
  g.beginPath(); g.moveTo(370, 399); g.lineTo(384, 418); g.lineTo(398, 399); g.fill();
  g.fillStyle = '#171a14'; lines.forEach((l, i) => g.fillText(l, x + 28, y + 56 + i * 52));
  s.texture.needsUpdate = true; return h;
}
const sprite = (s: Sheet, w: number) => {
  const o = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.texture, transparent: true, depthWrite: false, fog: false }));
  o.scale.set(w, w * s.canvas.height / s.canvas.width, 1); o.center.set(0.5, 0); return o;
};

export function Robot({ robot, says, addressed }: { robot: RobotView; says: string | null; addressed: boolean }) {
  const rig = useMemo(() => robotRig(lookOf(robot.id, robot.desk)), [robot.id, robot.desk]);
  const own = useMemo(() => {
    const tag = new Sheet(512, 160, true), bubble = new Sheet(768, 420, true), t = sprite(tag, 0.95), b = sprite(bubble, 1.75);
    b.renderOrder = 2; t.renderOrder = 1; return { tag, bubble, t, b };
  }, []);
  const seat = seatOf(robot.desk);
  const stool = useMemo(() => rig.look.base === 'tread' ? null : merged([box(0.36, 0.05, 0.36, 0, 0.44, 0), box(0.05, 0.42, 0.05, 0, 0.21, 0), box(0.34, 0.03, 0.06, 0, 0.02, 0), box(0.06, 0.03, 0.34, 0, 0.02, 0)], new THREE.MeshLambertMaterial({ color: '#3c3a33' })), [rig]);
  const seen = useRef({ robot, at: 0 });
  const now = useRef({ phase: 0, sit: 0, key: 0, h: robot.h, ready: false, step: 0 });
  // The server says where a walk began and how long ago, so the page can carry on from there.
  if (seen.current.robot !== robot || !seen.current.at) seen.current = { robot, at: performance.now() };
  useEffect(() => { drawTag(own.tag, robot); }, [own, robot.name, robot.job, robot.activity, robot.detail]);
  useEffect(() => { own.b.visible = !!says; if (says) drawBubble(own.bubble, says); }, [own, says]);

  useFrame(({ clock, camera }, step) => {
    const dt = Math.min(step, 0.1), t = clock.elapsedTime + robot.desk * 1.7, s = now.current, { walk } = robot, a = robot.activity;
    const p = walk ? along(walk.path, (walk.elapsedMs + performance.now() - seen.current.at) / 1000 * walk.speed) : robot;
    const g = rig.root, far = Math.hypot(g.position.x - p.x, g.position.z - p.z), first = !s.ready || far > 2;
    g.position.x = first ? p.x : damp(g.position.x, p.x, 14, dt); g.position.z = first ? p.z : damp(g.position.z, p.z, 14, dt);
    s.h = first ? p.h : turn(s.h, p.h, 9, dt); g.rotation.y = s.h; s.ready = true;
    g.position.y = floorY(g.position);
    me.robots.set(robot.id, { x: g.position.x, z: g.position.z });

    const moving = !!walk, seated = !walk && distance(robot, seat) < 0.2;
    s.sit = first ? +seated : damp(s.sit, +seated, 7, dt);
    const k = rig.look, off = a === 'paused' || a === 'out_of_money';
    if (moving) { s.phase += dt * (walk.speed / 0.34); if (Math.floor(s.phase / Math.PI) !== s.step) { s.step = Math.floor(s.phase / Math.PI); sound.step(g.position); } }
    const swing = moving ? 1 : 0;
    const sitting = k.base === 'legs';
    rig.body.position.y = sitting ? THREE.MathUtils.lerp(k.hip + Math.abs(Math.cos(s.phase)) * 0.025 * swing, 0.47 + k.thick, s.sit) : k.hip;
    if (sitting) {
      stride(s.phase, swing, rig.legs, []);
      const thigh = -Math.PI / 2, y = rig.body.position.y, knee = k.leg[1] >= y ? Math.acos(Math.min(1, y / k.leg[1])) : 0;
      rig.legs.forEach((l) => { l.top.rotation.x = THREE.MathUtils.lerp(l.top.rotation.x, thigh, s.sit); l.mid.rotation.x = THREE.MathUtils.lerp(l.mid.rotation.x, -thigh + knee, s.sit); });
    } else if (moving) rig.tracks.forEach((w) => { w.rotation.x += dt * walk.speed / 0.12; });

    // The body does what the agent is really doing, and nothing else.
    const typing = seated && (a === 'typing' || a === 'searching'), screen = seated && (typing || a === 'running_code' || a === 'reading');
    const lean = off ? 0.32 : k.lean + (screen ? 0.1 : 0);
    rig.torso.rotation.x = damp(rig.torso.rotation.x, lean, 5, dt);
    const lift = Math.sin(t * 17), to = { top: 0, mid: 0 };
    const sy = rig.body.position.y + rig.shoulder;
    rig.arms.forEach((l, i) => {
      let want = { top: 0.04 + (i ? 0.02 : 0), mid: -0.16 };
      if (moving) { const ph = s.phase + (1 - i) * Math.PI; want = { top: -Math.sin(ph) * 0.4, mid: -0.3 }; }
      else if (seated && !off) {
        const pitch = rig.torso.rotation.x, hit = typing ? Math.max(0, i ? lift : Math.sin(t * 13 + 2)) * 0.035 : 0;
        const y = 0.84 + hit - sy, z = 0.56, up = a === 'thinking' && i === 1;
        if (up) reach(l, 0.16 + k.neck * 0.3, 0.2, to); else reach(l, y * Math.cos(pitch) - z * Math.sin(pitch) + rig.shoulder * (1 - Math.cos(pitch)), y * Math.sin(pitch) + z * Math.cos(pitch) - rig.shoulder * Math.sin(pitch), to);
        want = to;
      } else if (a === 'speaking') { reach(l, -0.32 + Math.sin(t * 2.3 + i * 2) * 0.05, 0.3, to); want = to; }
      const speed = typing ? 30 : 9;
      l.top.rotation.x = damp(l.top.rotation.x, want.top, speed, dt); l.mid.rotation.x = damp(l.mid.rotation.x, want.mid, speed, dt);
      l.top.rotation.z = (i ? 1 : -1) * (seated && !off ? -0.13 : 0.06);
    });
    if (typing && t - s.key > 0.11 + Math.random() * 0.12) { s.key = t; sound.key(g.position); }

    let yaw = 0, nod = 0;
    if (off) nod = 0.55;
    else if ((a === 'speaking' || addressed) && distance(me, g.position) < 9) {
      const angle = Math.atan2(me.x - g.position.x, me.z - g.position.z) - s.h;
      yaw = THREE.MathUtils.clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -1.35, 1.35);
    } else if (screen) { yaw = -0.4 + (a === 'reading' ? Math.sin(t * 1.3) * 0.12 : 0); nod = a === 'reading' ? 0.05 + Math.sin(t * 0.5) * 0.06 : 0.1; }
    else if (a === 'thinking') { yaw = Math.sin(t * 0.6) * 0.15; nod = -0.16; }
    rig.head.rotation.y = damp(rig.head.rotation.y, yaw, 6, dt); rig.head.rotation.x = damp(rig.head.rotation.x, nod - lean, 5, dt);
    const talk = a === 'speaking' ? 1 + 7 * Math.abs(Math.sin(t * 9) * Math.sin(t * 5.3)) : 1;
    rig.mouth.scale.y = damp(rig.mouth.scale.y, talk, 25, dt);
    const blink = (t % 4.7) < 0.12 ? 0.1 : 1; rig.eyes.forEach((e) => { e.scale.z = off ? 0.12 : blink; });
    rig.glow.color.set(k.glow).multiplyScalar(a === 'paused' ? 0.12 : a === 'out_of_money' ? 0.22 : a === 'speaking' ? 0.75 + talk * 0.06 : a === 'still' ? 0.6 : 0.85);

    const topY = g.position.y + rig.body.position.y - k.hip + rig.height + 0.1, size = THREE.MathUtils.clamp(camera.position.distanceTo(g.position) / 3.8, 0.55, 2.6);
    own.t.position.set(g.position.x, topY, g.position.z); own.t.scale.set(0.95 * size, 0.297 * size, 1);
    own.b.position.set(g.position.x, topY + 0.3 * size, g.position.z); own.b.scale.set(2 * size, 1.094 * size, 1);
  });
  return (
    <>
      <primitive object={rig.root} /><primitive object={own.t} /><primitive object={own.b} />
      {stool && <group position={[seat.x, 0, seat.z]}><primitive object={stool} /></group>}
    </>
  );
}
