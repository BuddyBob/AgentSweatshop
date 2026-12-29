import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A repeatable random source, so the place looks the same every time. */
export function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function painted(size: number, draw: (g: CanvasRenderingContext2D, r: () => number) => void, seed: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function speckle(g: CanvasRenderingContext2D, r: () => number, n: number, light: string, dark: string) {
  const s = g.canvas.width;
  for (let i = 0; i < n; i++) { g.fillStyle = r() > 0.5 ? light : dark; g.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2); }
}
function blotch(g: CanvasRenderingContext2D, x: number, y: number, rad: number, color: string) {
  const s = g.canvas.width;
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    const f = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
    f.addColorStop(0, color); f.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = f; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
  }
}
export const concrete = () => painted(512, (g, r) => {
  g.fillStyle = '#9a9c92'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 40; i++) blotch(g, r() * 512, r() * 512, 30 + r() * 110, r() > 0.4 ? 'rgba(50,48,38,.1)' : 'rgba(190,195,180,.1)');
  speckle(g, r, 5000, 'rgba(220,225,210,.13)', 'rgba(20,20,15,.18)');
  g.strokeStyle = 'rgba(25,25,20,.45)'; g.lineWidth = 1;
  for (let i = 0; i < 5; i++) { let x = r() * 512, y = r() * 512; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 12; k++) g.lineTo(x += (r() - 0.5) * 50, y += r() * 26); g.stroke(); }
}, 7);
export const stained = () => painted(512, (g, r) => {
  g.fillStyle = '#8f9185'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 25; i++) blotch(g, r() * 512, r() * 512, 40 + r() * 90, 'rgba(45,42,30,.1)');
  for (let i = 0; i < 26; i++) {
    const x = r() * 512, l = 120 + r() * 380, w = 3 + r() * 20, f = g.createLinearGradient(0, 0, 0, l);
    f.addColorStop(0, `rgba(${60 + r() * 50},45,22,.42)`); f.addColorStop(1, 'rgba(60,45,22,0)'); g.fillStyle = f; g.fillRect(x, 0, w, l);
  }
  speckle(g, r, 4000, 'rgba(220,225,210,.1)', 'rgba(20,20,15,.18)');
  g.fillStyle = 'rgba(20,20,16,.35)'; g.fillRect(0, 0, 512, 3); g.fillRect(0, 0, 3, 512);
}, 21);
export const brick = () => painted(512, (g, r) => {
  g.fillStyle = '#6b6a65'; g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 16; y++) for (let x = -1; x < 8; x++) { const v = 104 + r() * 30; g.fillStyle = `rgb(${v + 6},${v},${v - 5})`; g.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28); }
  for (let i = 0; i < 20; i++) blotch(g, r() * 512, r() * 512, 60 + r() * 90, 'rgba(20,20,20,.14)');
  speckle(g, r, 3000, 'rgba(200,200,200,.1)', 'rgba(0,0,0,.2)');
}, 5);
/** Near white with rust and scratches, so a paint colour can be laid over it. */
export const worn = () => painted(256, (g, r) => {
  g.fillStyle = '#d9d9d4'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 16; i++) blotch(g, r() * 256, r() * 256, 8 + r() * 30, `rgba(${90 + r() * 40},45,15,.75)`);
  for (let i = 0; i < 12; i++) blotch(g, r() * 256, r() * 256, 10 + r() * 40, 'rgba(20,20,20,.2)');
  for (let i = 0; i < 60; i++) { g.strokeStyle = r() > 0.4 ? 'rgba(250,250,245,.6)' : 'rgba(30,25,20,.6)'; g.beginPath(); const x = r() * 256, y = r() * 256; g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 30); g.stroke(); }
}, 11);

/** A box whose texture keeps its real-world scale. */
export function box(w: number, h: number, d: number, x: number, y: number, z: number, rot: [number, number, number] = [0, 0, 0], tile = 2.5) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv!;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * dims[f]![0]! / tile + x * 0.37, uv.getY(i) * dims[f]![1]! / tile + (f > 1 && f < 4 ? z * 0.37 : 0));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)));
  return g;
}
export function pipe(from: [number, number, number], to: [number, number, number], r: number) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, dir.length(), 8);
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1)));
  return g;
}
export function merged(parts: THREE.BufferGeometry[], mat: THREE.Material, cast = true): THREE.Mesh {
  const m = new THREE.Mesh(mergeGeometries(parts), mat);
  parts.forEach((p) => p.dispose());
  m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false;
  return m;
}

/** A sheet to draw words on, shown in the world. */
export class Sheet {
  readonly canvas = document.createElement('canvas');
  readonly g: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  constructor(w: number, h: number, small = false) {
    this.canvas.width = w; this.canvas.height = h; this.g = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas); this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    if (!small) { this.texture.generateMipmaps = false; this.texture.minFilter = THREE.LinearFilter; }
  }
}
export function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      let w = word;
      if (line && g.measureText(`${line} ${w}`).width <= width) { line += ` ${w}`; continue; }
      if (line) out.push(line);
      while (g.measureText(w).width > width && w.length > 1) { let n = w.length; while (n > 1 && g.measureText(w.slice(0, n)).width > width) n = Math.ceil(n * 0.8) - (n < 6 ? 1 : 0) || 1; out.push(w.slice(0, n)); w = w.slice(n); }
      line = w;
    }
    out.push(line);
  }
  return out;
}
