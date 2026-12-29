import * as THREE from 'three';
import { worn } from './kit.ts';

export interface Look {
  hip: number; torso: [number, number, number]; arm: [number, number]; leg: [number, number]; thick: number; armThick: [number, number];
  paint: string; odd: string; trim: string; glow: string; head: 'lamp' | 'crt' | 'slot' | 'binocular' | 'dish'; neck: number; base: 'legs' | 'tread'; lean: number;
}
/** Five machines you can tell apart by outline alone. */
export const LOOKS: Look[] = [
  // Marlow: tall and stooped, with a desk lamp for a head.
  { hip: 0.98, torso: [0.3, 0.5, 0.2], arm: [0.38, 0.42], leg: [0.5, 0.48], thick: 0.05, armThick: [0.045, 0.045], paint: '#4f6b5a', odd: '#8a8f86', trim: '#2a2d29', glow: '#ffd98a', head: 'lamp', neck: 0.24, base: 'legs', lean: 0.16 },
  // Ines: narrow, with a television head and an aerial.
  { hip: 0.82, torso: [0.32, 0.42, 0.22], arm: [0.31, 0.36], leg: [0.41, 0.41], thick: 0.055, armThick: [0.05, 0.05], paint: '#a8502f', odd: '#c9b27a', trim: '#33302a', glow: '#9fe8c0', head: 'crt', neck: 0.07, base: 'legs', lean: 0.02 },
  // Bram: a boiler on short legs, one arm from a bigger machine.
  { hip: 0.62, torso: [0.62, 0.66, 0.46], arm: [0.32, 0.38], leg: [0.3, 0.32], thick: 0.1, armThick: [0.07, 0.12], paint: '#4a5f78', odd: '#a37a2c', trim: '#272a2e', glow: '#ff9d5c', head: 'slot', neck: 0.0, base: 'legs', lean: 0 },
  // Wren: small, on tracks, two big lenses.
  { hip: 0.42, torso: [0.26, 0.36, 0.24], arm: [0.32, 0.36], leg: [0, 0], thick: 0.05, armThick: [0.035, 0.035], paint: '#b9ae8c', odd: '#6d7f86', trim: '#2b2b28', glow: '#8fd0ff', head: 'binocular', neck: 0.3, base: 'tread', lean: 0.03 },
  // Teo: broad shoulders on a thin waist, a round dish for a face.
  { hip: 0.88, torso: [0.44, 0.46, 0.18], arm: [0.38, 0.42], leg: [0.44, 0.44], thick: 0.045, armThick: [0.06, 0.045], paint: '#7a4a68', odd: '#4f8a83', trim: '#2c282b', glow: '#f3b7e0', head: 'dish', neck: 0.14, base: 'legs', lean: -0.03 },
];

const WHO = ['marlow', 'ines', 'bram', 'wren', 'teo'];
/** Each of the first five has a body of its own, whichever desk it sits at. Later hires share the shapes. */
export const lookOf = (id: string, desk: number) => LOOKS[WHO.includes(id) ? WHO.indexOf(id) : desk % LOOKS.length]!;

let map: THREE.Texture | undefined;
const metal = (color: string) => new THREE.MeshPhongMaterial({ map: map ??= worn(), color, shininess: 25, specular: '#444' });
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, rz = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.set(rx, 0, rz); o.castShadow = true; return o; };
const cyl = (r1: number, r2: number, h: number, n = 10) => new THREE.CylinderGeometry(r1, r2, h, n);
const cube = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const ball = (r: number) => new THREE.SphereGeometry(r, 10, 8);

export interface Limb { top: THREE.Group; mid: THREE.Group; l1: number; l2: number }
function limb(l1: number, l2: number, r: number, a: THREE.Material, b: THREE.Material, joint: THREE.Material, end: THREE.Object3D, knob = 1.35): Limb {
  const top = new THREE.Group(), mid = new THREE.Group();
  mid.position.y = -l1; end.position.y = -l2;
  top.add(mesh(ball(r * knob), joint), mesh(cyl(r, r * 0.85, l1), a, 0, -l1 / 2), mid);
  mid.add(mesh(ball(r * knob * 0.89), joint), mesh(cyl(r * 0.85, r * 0.7, l2), b, 0, -l2 / 2), end);
  return { top, mid, l1, l2 };
}
/** Bends a two-part limb so its end reaches (y, z) from its top. */
export function reach(l: Limb, y: number, z: number, into: { top: number; mid: number }, elbow = 1) {
  const d = Math.min(l.l1 + l.l2 - 0.005, Math.max(Math.abs(l.l1 - l.l2) + 0.02, Math.hypot(y, z)));
  const a = Math.acos(THREE.MathUtils.clamp((l.l1 ** 2 + d ** 2 - l.l2 ** 2) / (2 * l.l1 * d), -1, 1));
  const b = Math.PI - Math.acos(THREE.MathUtils.clamp((l.l1 ** 2 + l.l2 ** 2 - d ** 2) / (2 * l.l1 * l.l2), -1, 1));
  into.top = Math.atan2(-z, -y) + a * elbow; into.mid = -b * elbow;
}

export interface Rig { root: THREE.Group; body: THREE.Group; torso: THREE.Group; head: THREE.Group; arms: Limb[]; legs: Limb[]; eyes: THREE.Mesh[]; mouth: THREE.Mesh; glow: THREE.MeshBasicMaterial; look: Look; tracks: THREE.Mesh[]; shoulder: number; height: number }

export function robotRig(k: Look): Rig {
  const root = new THREE.Group(), body = new THREE.Group(), torso = new THREE.Group(), head = new THREE.Group();
  const paint = metal(k.paint), odd = metal(k.odd), trim = metal(k.trim), dark = new THREE.MeshPhongMaterial({ color: '#0d100d', shininess: 80 });
  const glow = new THREE.MeshBasicMaterial({ color: k.glow, fog: false });
  const [w, h, d] = k.torso;
  root.add(body); body.add(torso); body.position.y = k.hip;

  if (k.head === 'slot') {
    torso.add(mesh(cyl(w / 2, w / 2.3, h, 16), paint, 0, h / 2), mesh(cyl(w / 2 + 0.015, w / 2 + 0.015, 0.05, 16), odd, 0, h * 0.72), mesh(cyl(w / 2 + 0.01, w / 2 + 0.01, 0.04, 16), odd, 0, h * 0.25), mesh(cyl(0.055, 0.055, 0.42), trim, -0.17, h + 0.1, -0.16), mesh(cyl(0.09, 0.09, 0.03, 14), odd, 0, h * 0.48, w / 2, Math.PI / 2));
  } else if (k.head === 'dish') {
    torso.add(mesh(cube(w, h * 0.5, d), paint, 0, h * 0.75), mesh(cyl(0.07, 0.09, h * 0.55), trim, 0, h * 0.25), mesh(cube(0.14, 0.16, 0.03), odd, 0.1, h * 0.76, d / 2 + 0.01));
  } else if (k.head === 'lamp') {
    torso.add(mesh(cube(w, h, d), paint, 0, h / 2), mesh(cube(w * 0.8, 0.12, 0.03), trim, 0, h * 0.7, d / 2 + 0.01), mesh(cube(0.1, 0.2, 0.03), odd, -0.07, h * 0.35, d / 2 + 0.01), mesh(cube(0.2, 0.3, 0.1), odd, 0, h * 0.55, -d / 2 - 0.05));
  } else if (k.head === 'binocular') {
    torso.add(mesh(cube(w, h, d), paint, 0, h / 2), mesh(cube(w * 0.7, h * 0.45, 0.02), trim, 0, h * 0.5, d / 2 + 0.01));
  } else {
    torso.add(mesh(cube(w, h, d), paint, 0, h / 2), mesh(cyl(0.1, 0.13, 0.12), trim, 0, -0.02), mesh(cube(0.16, 0.12, 0.02), odd, 0.05, h * 0.65, d / 2 + 0.01), mesh(cube(0.02, h * 0.8, 0.02), odd, -0.1, h / 2, d / 2 + 0.01));
  }
  if (k.neck) torso.add(mesh(cyl(0.028, 0.035, k.neck + 0.04), trim, 0, h + k.neck / 2));
  head.position.set(0, h + k.neck, 0); torso.add(head);

  const eyes: THREE.Mesh[] = [];
  let mouth: THREE.Mesh, top = 0.3;
  const eye = (x: number, y: number, z: number, r: number) => { const e = mesh(cyl(r, r, 0.012, 16), glow, x, y, z, Math.PI / 2); e.castShadow = false; eyes.push(e); return e; };
  const bar = (y: number, z: number, wide: number) => { const m = mesh(cube(wide, 0.012, 0.012), glow, 0, y, z); m.castShadow = false; return m; };
  if (k.head === 'lamp') {
    head.add(mesh(ball(0.05), trim), mesh(cyl(0.07, 0.17, 0.24, 16), paint, 0, 0.07, 0.08, Math.PI / 2 - 0.15 + Math.PI), mesh(cyl(0.155, 0.155, 0.01, 16), dark, 0, 0.09, 0.2, Math.PI / 2 - 0.15), eye(0, 0.1, 0.206, 0.075));
    mouth = bar(-0.0, 0.2, 0.12); head.add(mouth); top = 0.28;
  } else if (k.head === 'crt') {
    head.add(mesh(cube(0.36, 0.3, 0.26), paint, 0, 0.16, 0), mesh(cube(0.24, 0.2, 0.12), trim, 0, 0.15, -0.18), mesh(cube(0.29, 0.22, 0.012), dark, 0, 0.17, 0.132), eye(-0.065, 0.2, 0.14, 0.026), eye(0.065, 0.2, 0.14, 0.026), mesh(cyl(0.006, 0.006, 0.3, 5), trim, 0.1, 0.44, 0, 0, -0.35), mesh(cyl(0.006, 0.006, 0.22, 5), trim, -0.08, 0.4, 0, 0, 0.5));
    mouth = bar(0.115, 0.14, 0.13); head.add(mouth); top = 0.58;
  } else if (k.head === 'slot') {
    head.add(mesh(new THREE.SphereGeometry(0.2, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), odd, 0, 0), mesh(cube(0.24, 0.05, 0.02), dark, 0, 0.09, 0.185), eye(-0.05, 0.092, 0.198, 0.017), eye(0.05, 0.092, 0.198, 0.017));
    mouth = bar(0.03, 0.205, 0.14); head.add(mouth); top = 0.32;
  } else if (k.head === 'binocular') {
    head.add(mesh(cube(0.12, 0.09, 0.12), trim, 0, 0.05, -0.02));
    for (const s of [-1, 1]) head.add(mesh(cyl(0.085, 0.07, 0.17, 14), s < 0 ? paint : odd, s * 0.092, 0.09, 0.03, Math.PI / 2), mesh(cyl(0.075, 0.075, 0.01, 14), dark, s * 0.092, 0.09, 0.117, Math.PI / 2), eye(s * 0.092, 0.09, 0.124, 0.035));
    mouth = bar(-0.01, 0.06, 0.08); head.add(mouth); top = 0.22;
  } else {
    head.add(mesh(cyl(0.21, 0.16, 0.07, 20), paint, 0, 0.17, 0, Math.PI / 2), mesh(cyl(0.18, 0.18, 0.01, 20), dark, 0, 0.17, 0.037, Math.PI / 2), mesh(cube(0.05, 0.12, 0.08), trim, 0, 0.05, -0.05), eye(-0.07, 0.21, 0.046, 0.03), eye(0.07, 0.21, 0.046, 0.022));
    mouth = bar(0.1, 0.046, 0.14); head.add(mouth); top = 0.4;
  }

  const shoulder = h * (k.head === 'slot' ? 0.78 : 0.88);
  const arms = [-1, 1].map((s, i) => {
    const r = k.armThick[i]!, hand = new THREE.Group();
    hand.add(mesh(cube(r * 1.5, 0.05, r * 1.3), trim, 0, 0)); for (const f of [-1, 0, 1]) hand.add(mesh(cube(r * 0.35, 0.07, r * 0.4), trim, f * r * 0.55, -0.05, 0));
    const l = limb(k.arm[0], k.arm[1], r * 0.8, i ? odd : paint, i ? paint : trim, trim, hand);
    l.top.position.set(s * (w / 2 + r), shoulder, 0); torso.add(l.top); return l;
  });
  const legs: Limb[] = [], tracks: THREE.Mesh[] = [];
  if (k.base === 'legs') for (const s of [-1, 1]) {
    const foot = new THREE.Group(); foot.add(mesh(cube(k.thick * 2.4, 0.06, 0.26), trim, 0, 0.0, 0.05));
    const l = limb(k.leg[0], k.leg[1], k.thick, s < 0 ? paint : trim, s < 0 ? trim : odd, trim, foot);
    l.top.position.set(s * Math.max(0.09, w * 0.27), 0, 0); body.add(l.top); legs.push(l);
  } else {
    body.add(mesh(cube(0.3, 0.14, 0.4), trim, 0, -0.1), mesh(cyl(0.05, 0.06, 0.2), odd, 0, 0));
    for (const s of [-1, 1]) for (const z of [-0.19, 0, 0.19]) { const t = mesh(cyl(0.12, 0.12, 0.1, 9), z ? paint : trim, s * 0.2, -0.3, z, 0, Math.PI / 2); tracks.push(t); body.add(t); }
    for (const s of [-1, 1]) body.add(mesh(cube(0.11, 0.03, 0.42), dark, s * 0.2, -0.17), mesh(cube(0.11, 0.03, 0.42), dark, s * 0.2, -0.41));
  }
  return { root, body, torso, head, arms, legs, eyes, mouth, glow, look: k, tracks, shoulder, height: k.hip + h + k.neck + top };
}

/** The boss: a person in a long coat and hat, seen mostly from behind. */
export function bossRig() {
  const cloth = (color: string) => new THREE.MeshLambertMaterial({ color });
  const coat = cloth('#6b5a45'), trousers = cloth('#3a3d47'), shoe = cloth('#17150f'), skin = cloth('#a07f66'), hat = cloth('#4a4238'), band = cloth('#6b3a28');
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body); body.position.y = 0.88;
  body.add(mesh(cyl(0.19, 0.16, 0.56, 12), coat, 0, 0.3), mesh(cyl(0.17, 0.25, 0.42, 12, ), coat, 0, -0.14), mesh(cube(0.42, 0.1, 0.2), coat, 0, 0.53), mesh(cyl(0.06, 0.07, 0.1), skin, 0, 0.62), mesh(new THREE.SphereGeometry(0.115, 14, 12), skin, 0, 0.75), mesh(cyl(0.2, 0.21, 0.02, 18), hat, 0, 0.82), mesh(cyl(0.1, 0.125, 0.13, 16), hat, 0, 0.89), mesh(cyl(0.128, 0.128, 0.03, 16), band, 0, 0.845));
  const arms = [-1, 1].map((s) => { const e = new THREE.Group(); e.add(mesh(ball(0.05), skin)); const l = limb(0.29, 0.28, 0.062, coat, coat, coat, e, 1.02); l.top.position.set(s * 0.24, 0.52, 0); body.add(l.top); return l; });
  const legs = [-1, 1].map((s) => { const e = new THREE.Group(); e.add(mesh(cube(0.1, 0.07, 0.27), shoe, 0, 0.0, 0.05)); const l = limb(0.43, 0.42, 0.07, trousers, trousers, trousers, e, 1.02); l.top.position.set(s * 0.085, 0, 0); body.add(l.top); return l; });
  return { root, body, arms, legs };
}
/** Arms and legs swinging to match real ground speed. */
export function stride(phase: number, amount: number, legs: Limb[], arms: Limb[]) {
  legs.forEach((l, i) => { const p = phase + i * Math.PI; l.top.rotation.x = -Math.sin(p) * 0.55 * amount; l.mid.rotation.x = Math.max(0, Math.cos(p)) * 0.9 * amount + 0.04; });
  arms.forEach((l, i) => { const p = phase + (1 - i) * Math.PI; l.top.rotation.x = -Math.sin(p) * 0.4 * amount; l.mid.rotation.x = -0.25; });
}
