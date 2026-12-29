import { useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { BOXES, BUCKET, CEILING, DESK, DESKS, DOOR, OFFICE, OFFICE_Y, PRESS, RAMP, REVIEW, ROOM, STREET } from '../../../server/world.ts';
import { box, brick, concrete, merged, pipe, rng, stained, worn } from './kit.ts';
import { sound } from './sound.ts';

const TUBES: [number, number][] = [[-4.6, -3.4], [1, -3.4], [-4.6, 0.6], [1, 0.6], [5.6, 0.6], [-4.6, 4.6], [1, 4.6], [5.6, 4.6]];
const gentle = matchMedia('(prefers-reduced-motion: reduce)').matches;

function build() {
  const r = rng(3), root = new THREE.Group();
  const lam = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial(o);
  const conc = concrete(), stain = stained(), metalMap = worn(), brickMap = brick();
  const mats = {
    floor: lam({ map: conc, color: '#8d9086' }), wall: lam({ map: stain, color: '#a9ac9c' }), ceiling: lam({ map: conc, color: '#8b8e83' }),
    brick: lam({ map: brickMap }), metal: lam({ map: metalMap, color: '#5d635c' }), dark: lam({ color: '#34382f' }), wood: lam({ map: metalMap, color: '#6d5a43' }),
    paper: lam({ color: '#b9b7a2' }), crt: lam({ map: metalMap, color: '#a29d86' }), road: lam({ map: conc, color: '#7b7e7d' }), pave: lam({ map: conc, color: '#a5a8a4' }),
    rust: lam({ map: metalMap, color: '#7b4a2c' }),
    glass: new THREE.MeshPhongMaterial({ color: '#a9bda8', transparent: true, opacity: 0.14, shininess: 90, depthWrite: false }),
  };
  const p: Record<keyof typeof mats, THREE.BufferGeometry[]> = { floor: [], wall: [], ceiling: [], brick: [], metal: [], dark: [], wood: [], paper: [], crt: [], road: [], pave: [], rust: [], glass: [] };
  const span = (b: { x0: number; x1: number; z0: number; z1: number }, y: number, t: number) => box(b.x1 - b.x0, t, b.z1 - b.z0, (b.x0 + b.x1) / 2, y - t / 2, (b.z0 + b.z1) / 2);

  p.floor.push(span(ROOM, 0, 0.1), span(OFFICE, OFFICE_Y, 0.1));
  p.pave.push(span({ ...STREET, z1: 11 }, 0, 0.1)); p.road.push(span({ ...STREET, z0: 11, z1: 18 }, -0.02, 0.1)); p.pave.push(box(28, 0.06, 0.18, 0, 0.0, 11));
  p.ceiling.push(span({ x0: ROOM.x0, x1: ROOM.x1, z0: OFFICE.z0, z1: ROOM.z1 }, CEILING + 0.1, 0.1));
  // Ramp up to the office, and the face of the raised floor beside it.
  const run = RAMP.z1 - RAMP.z0;
  p.floor.push(box(RAMP.x1 - RAMP.x0, 0.06, Math.hypot(run, OFFICE_Y), (RAMP.x0 + RAMP.x1) / 2, OFFICE_Y / 2 - 0.03, (RAMP.z0 + RAMP.z1) / 2, [Math.atan2(OFFICE_Y, run), 0, 0]));

  for (const b of BOXES) {
    const w = b.x1 - b.x0, d = b.z1 - b.z0, x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2;
    if (b.kind === 'wall') p.wall.push(box(w, b.h, d, x, b.h / 2, z));
    else if (b.kind === 'edge') p.brick.push(box(w, b.h, d, x, b.h / 2, z));
    else if (b.kind === 'glass') {
      p.wall.push(box(w, 1.35, d, x, 0.675, z)); p.glass.push(box(w, CEILING - 1.35, 0.03, x, (CEILING + 1.35) / 2, z));
      for (let i = 0; i <= 5; i++) p.dark.push(box(0.06, CEILING - 1.35, 0.1, b.x0 + w * i / 5, (CEILING + 1.35) / 2, z));
      p.dark.push(box(w, 0.06, 0.14, x, 1.36, z));
    } else if (b.kind === 'rail') { p.rust.push(box(0.05, 0.05, d, x, 1.45, z)); for (const k of [0, 0.5, 1]) p.rust.push(box(0.05, 1.5, 0.05, x, 0.75, b.z0 + 0.05 + (d - 0.1) * k)); }
    else if (b.kind === 'paper') for (let y = 0; y < b.h;) { const t = 0.05 + r() * 0.12; p.paper.push(box(0.36 + r() * 0.04, t - 0.008, 0.42, x + (r() - 0.5) * 0.05, y + t / 2, z + (r() - 0.5) * 0.05, [0, (r() - 0.5) * 0.35, 0])); y += t; }
    else if (b.kind === 'bench') { p.wood.push(box(w, 0.05, 0.42, x, 0.45, z + 0.28), box(w, 0.3, 0.05, x, 0.74, z)); for (const s of [-0.75, 0.75]) p.dark.push(box(0.06, 0.45, 0.4, x + s, 0.22, z + 0.28)); }
    else if (b.kind === 'stop') { p.dark.push(box(w, 0.08, d, x, 2.26, z), box(w, 0.08, d, x, 0.3, z)); p.glass.push(box(Math.max(w, 0.03), 1.9, Math.max(d, 0.03), x, 1.28, z)); }
  }
  // Doorway to the street, and the building above it seen from outside.
  const dx = (DOOR.x0 + DOOR.x1) / 2, dw = DOOR.x1 - DOOR.x0;
  p.wall.push(box(dw, CEILING - 2.3, 0.2, dx, (CEILING + 2.3) / 2, 7)); p.brick.push(box(17.2, 2.9, 0.2, 0, CEILING + 1.45, 7), box(DOOR.x0 + 8.6, CEILING, 0.04, (DOOR.x0 - 8.6) / 2, CEILING / 2, 7.12), box(8.6 - DOOR.x1, CEILING, 0.04, (DOOR.x1 + 8.6) / 2, CEILING / 2, 7.12), box(dw, CEILING - 2.3, 0.04, dx, (CEILING + 2.3) / 2, 7.12));
  p.rust.push(box(0.08, 2.3, 0.26, DOOR.x0, 1.15, 7), box(0.08, 2.3, 0.26, DOOR.x1, 1.15, 7), box(dw, 0.08, 0.26, dx, 2.3, 7), box(0.06, 2.2, 1.4, DOOR.x0 - 0.03, 1.1, 7.8));
  p.wall.push(box(1.6, CEILING - 2.6 , 0.2, 6.4, (CEILING + 2.6) / 2, -7));

  DESKS.forEach((d, i) => {
    p.metal.push(box(DESK.w, 0.05, DESK.d, d.x, DESK.h - 0.025, d.z), box(DESK.w - 0.1, 0.45, 0.03, d.x, 0.48, d.z - 0.34));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.dark.push(box(0.05, 0.7, 0.05, d.x + sx * 0.69, 0.35, d.z + sz * 0.32));
    p.crt.push(box(0.56, 0.46, 0.12, d.x + 0.3, 1.03, d.z + 0.02, [0, -0.25, 0]), box(0.44, 0.38, 0.32, d.x + 0.345, 1.02, d.z - 0.17, [0, -0.25, 0]), box(0.3, 0.06, 0.28, d.x + 0.32, 0.77, d.z - 0.07, [0, -0.25, 0]));
    p.crt.push(box(0.46, 0.03, 0.17, d.x, 0.755, d.z + 0.24)); p.dark.push(box(0.42, 0.012, 0.13, d.x, 0.775, d.z + 0.24));
    for (let y = 0.74, n = 2 + r() * 8; n > 0; n--) { p.paper.push(box(0.22, 0.025, 0.3, d.x - 0.52 + (r() - 0.5) * 0.04, y + 0.013, d.z - 0.1 + (r() - 0.5) * 0.05, [0, (r() - 0.5) * 0.5, 0])); y += 0.027; }
    if (i % 3 === 0) p.paper.push(box(0.21, 0.003, 0.29, d.x - 0.9, 0.003, d.z + 1.1, [0, r() * 3, 0]));
  });
  // The boss's desk.
  p.wood.push(box(REVIEW.w, 0.07, REVIEW.d, REVIEW.x, OFFICE_Y + 0.76, REVIEW.z), box(0.5, 0.72, 0.8, REVIEW.x - 0.8, OFFICE_Y + 0.36, REVIEW.z), box(0.5, 0.72, 0.8, REVIEW.x + 0.8, OFFICE_Y + 0.36, REVIEW.z), box(1.2, 0.5, 0.04, REVIEW.x, OFFICE_Y + 0.48, REVIEW.z + 0.38));
  p.dark.push(box(0.6, 0.08, 0.55, REVIEW.x, OFFICE_Y + 0.48, REVIEW.z - 1), box(0.6, 0.7, 0.08, REVIEW.x, OFFICE_Y + 0.85, REVIEW.z - 1.28), box(0.08, 0.45, 0.08, REVIEW.x, OFFICE_Y + 0.22, REVIEW.z - 1));
  for (let i = 0; i < 4; i++) p.metal.push(box(0.5, 1.4, 0.6, -1.6, OFFICE_Y + 0.7, -11.6 + i * 0.64)); 
  // Pipes under the ceiling.
  for (const [x, rad] of [[-7.9, 0.09], [-7.6, 0.05], [3.0, 0.07], [8.1, 0.11]] as const) p.rust.push(pipe([x, CEILING - 0.22, -6.8], [x, CEILING - 0.22, 6.8], rad));
  for (const z of [-5.3, 2.2, 6.5]) p.rust.push(pipe([-8.4, CEILING - 0.35, z], [8.4, CEILING - 0.35, z], 0.06));
  p.rust.push(pipe([-8.3, 0, -5.3], [-8.3, CEILING, -5.3], 0.08), pipe([8.3, 0, 6.5], [8.3, CEILING, 6.5], 0.1), pipe([-8.35, 1.2, -5.3], [-8.35, 1.2, 0.4], 0.05));
  for (const [x, z] of TUBES) p.dark.push(box(1.7, 0.06, 0.22, x, CEILING - 0.42, z), box(0.02, 0.35, 0.02, x - 0.7, CEILING - 0.2, z), box(0.02, 0.35, 0.02, x + 0.7, CEILING - 0.2, z));
  p.dark.push(box(1.7, 0.06, 0.22, 3, CEILING - 0.1, -9.4));
  // Press: the frame. The part that moves is separate.
  p.rust.push(box(0.35, 2.1, 0.5, PRESS.x, 1.05, PRESS.z - 1.1), box(0.35, 2.1, 0.5, PRESS.x, 1.05, PRESS.z + 1.1), box(0.7, 0.3, 2.7, PRESS.x, 1.95, PRESS.z), box(1.6, 0.8, 2.0, PRESS.x, 0.4, PRESS.z));
  p.paper.push(box(1.0, 0.25, 1.2, PRESS.x - 0.1, 0.92, PRESS.z));
  // Street furniture and the building opposite.
  p.dark.push(pipe([3.6, 0, 10.6], [3.6, 5, 10.6], 0.06), pipe([3.6, 5, 10.6], [3.6, 5, 11.7], 0.05), box(2.7, 0.08, 1.4, 7.1, 2.34, 9), pipe([5.5, 0, 9.9], [5.5, 2.5, 9.9], 0.04)); p.rust.push(box(0.5, 0.5, 0.04, 5.5, 2.3, 9.9));
  for (let i = 0; i < 9; i++) for (const y of [1.6, 4.2]) p.dark.push(box(1.3, 1.5, 0.06, -11.5 + i * 2.9, y, 17.98));

  const bucket = new THREE.CylinderGeometry(0.17, 0.13, 0.3, 14, 1, true).toNonIndexed(); bucket.translate(BUCKET.x, 0.15, BUCKET.z);
  mats.rust.side = THREE.DoubleSide; p.rust.push(bucket);
  const flat = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);
  for (const k of Object.keys(p) as (keyof typeof mats)[]) root.add(merged(p[k].map(flat), mats[k], !['floor', 'ceiling', 'glass', 'pave', 'road'].includes(k)));

  const tubeGeo = new THREE.BoxGeometry(1.5, 0.05, 0.07);
  const tubes = [...TUBES.map(([x, z]) => [x, CEILING - 0.47, z]), [3, CEILING - 0.15, -9.4]].map(([x, y, z]) => {
    const m = new THREE.Mesh(tubeGeo, new THREE.MeshBasicMaterial({ color: '#dcefc6', fog: false })); m.position.set(x!, y!, z!); root.add(m); return m;
  });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffd79a', fog: false })); lamp.position.set(3.6, 4.93, 11.7); root.add(lamp);
  const ram = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 1.5), mats.metal); ram.position.set(PRESS.x, 1.55, PRESS.z); ram.castShadow = true; root.add(ram);
  const water = new THREE.Mesh(new THREE.CircleGeometry(0.15, 16), new THREE.MeshPhongMaterial({ color: '#2b3330', shininess: 120 })); water.rotation.x = -Math.PI / 2; water.position.set(BUCKET.x, 0.2, BUCKET.z); root.add(water);
  const drop = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), new THREE.MeshBasicMaterial({ color: '#c8d6cc' })); drop.position.set(BUCKET.x, 2.8, BUCKET.z); root.add(drop);
  const dustGeo = new THREE.BufferGeometry(), pts = new Float32Array(400 * 3);
  for (let i = 0; i < 400; i++) { pts[i * 3] = ROOM.x0 + r() * 17; pts[i * 3 + 1] = 0.2 + r() * 2.8; pts[i * 3 + 2] = -6.8 + r() * 13.6; }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: '#cfd8b8', size: 0.014, transparent: true, opacity: 0.5, depthWrite: false })); root.add(dust);
  return { root, tubes, ram, drop, dust };
}

export const Building = memo(function Building() {
  const b = useMemo(build, []);
  const { scene, camera } = useThree();
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const last = useRef({ press: 0, drip: 0 });
  const inside = useMemo(() => new THREE.Color('#4a5146'), []), outside = useMemo(() => new THREE.Color('#7d8480'), []);
  useEffect(() => { scene.fog = new THREE.FogExp2('#4a5146', 0.04); scene.background = new THREE.Color('#4a5146'); }, [scene]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const fog = scene.fog as THREE.FogExp2 | null;
    if (fog) { fog.color.lerpColors(inside, outside, THREE.MathUtils.smoothstep(camera.position.z, 5.5, 8.5)); (scene.background as THREE.Color).copy(fog.color); }
    // One tired tube. It dips a little, never strobes.
    const dip = gentle ? 1 : 1 - 0.35 * Math.max(0, Math.sin(t * 1.7) * Math.sin(t * 4.3 + 1)) ** 3;
    b.tubes[3]!.material.color.set('#dcefc6').multiplyScalar(dip);
    if (lights.current[1]) lights.current[1].intensity = 17 * dip;
    const c = (t % 3.2) / 3.2, down = c < 0.12 ? c / 0.12 : c < 0.5 ? 1 - (c - 0.12) / 0.38 : 0;
    b.ram.position.y = 1.55 - down * 0.32;
    if (Math.floor((t + 3.2 * 0.88) / 3.2) !== last.current.press) { last.current.press = Math.floor((t + 3.2 * 0.88) / 3.2); sound.thud(PRESS); }
    const f = t % 2.1; b.drop.visible = f < 0.72; b.drop.position.y = 2.85 - 0.5 * 9.8 * Math.min(f, 0.735) ** 2;
    if (Math.floor((t + 2.1 - 0.72) / 2.1) !== last.current.drip) { last.current.drip = Math.floor((t + 2.1 - 0.72) / 2.1); sound.drip(BUCKET); }
    b.dust.position.y = Math.sin(t * 0.15) * 0.15; b.dust.position.x = Math.sin(t * 0.07) * 0.3;
  });
  return (
    <>
      <primitive object={b.root} />
      <hemisphereLight args={['#d3d9c6', '#85877a', 1.9]} />
      <directionalLight position={[3, 20, 6]} color="#d5e2c0" intensity={0.9} castShadow
        shadow-mapSize={[2048, 2048]} shadow-camera-left={-15} shadow-camera-right={15} shadow-camera-top={16} shadow-camera-bottom={-16} shadow-camera-far={40} shadow-bias={-0.0008} shadow-normalBias={0.03} />
      {([[-3.2, 2.3, -1.4], [2.2, 2.3, -1.4], [-1, 2.3, 4.4], [6, 2.3, 3.5], [3, 2.7, -9.4]] as const).map((at, i) =>
        <pointLight key={i} ref={(l) => { lights.current[i] = l; }} position={at} color="#dfe9c8" intensity={i === 4 ? 9 : 17} distance={11} decay={1.7} />)}
      <pointLight position={[3.6, 4.6, 11.7]} color="#ffcf90" intensity={22} distance={13} decay={1.6} />
    </>
  );
});
