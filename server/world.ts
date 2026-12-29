// The building, in metres. Shared by the server (where bodies really are) and the page (what is drawn).
// x runs east, z runs south, heading h faces (sin h, cos h).
export interface Point { x: number; z: number }
export interface Box { x0: number; x1: number; z0: number; z1: number; h: number; kind: 'wall' | 'glass' | 'desk' | 'review' | 'press' | 'rail' | 'paper' | 'bucket' | 'bench' | 'stop' | 'edge' }
export type Zone = 'floor' | 'office' | 'street';

export const CEILING = 3.1;
export const OFFICE_Y = 0.7;
export const ROOM = { x0: -8.5, x1: 8.5, z0: -7, z1: 7 };
export const OFFICE = { x0: -2, x1: 8.5, z0: -12, z1: -7 };
export const STREET = { x0: -14, x1: 14, z0: 7, z1: 18 };
export const RAMP = { x0: 5.7, x1: 7.1, z0: -7, z1: -5.2 };
export const DOOR = { x0: -6.7, x1: -5.2 };
export const DESK = { w: 1.5, d: 0.75, h: 0.74 };
export const REVIEW = { x: 3, z: -9.6, w: 2.2, d: 0.9 };
export const PRESS = { x: 7.3, z: 3 };
export const BUCKET = { x: -7.7, z: -4.2 };

const at = (x: number, z: number, w: number, d: number, h: number, kind: Box['kind']): Box => ({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h, kind });
/** Desks in the order they are given out, middle of the front row first. */
export const DESKS: Point[] = [-3.2, -0.4, 2.4].flatMap((z) => [-1.8, 1, -4.6, 3.8].map((x) => ({ x, z })));
export const seatOf = (desk: number) => ({ x: DESKS[desk]!.x, z: DESKS[desk]!.z + 0.85, h: Math.PI });

export const PAPERS: { x: number; z: number; h: number }[] = [
  { x: -8, z: -1.5, h: 1.7 }, { x: -8, z: -0.8, h: 1.1 }, { x: -7.9, z: 1.2, h: 2.1 }, { x: -8, z: 2.0, h: 1.4 }, { x: 8.05, z: -3.4, h: 1.9 },
  { x: 8, z: -2.7, h: 1.2 }, { x: 8.05, z: -0.6, h: 2.2 }, { x: -3.6, z: 6.5, h: 1.6 }, { x: -2.9, z: 6.55, h: 2.0 }, { x: 0.4, z: 6.5, h: 1.2 }, { x: 5.4, z: 6.5, h: 1.9 },
  { x: -3.2, z: -3.3, h: 0.9 }, { x: 2.4, z: -0.3, h: 1.0 }, { x: -3.2, z: 2.5, h: 1.2 },
];

const T = 0.2;
export const BOXES: Box[] = [
  at(-8.6, 0, T, 14.2, CEILING, 'wall'), at(8.6, -2.5, T, 19.2, CEILING, 'wall'),
  { x0: -8.6, x1: DOOR.x0, z0: 6.9, z1: 7.1, h: CEILING, kind: 'wall' }, { x0: DOOR.x1, x1: 8.6, z0: 6.9, z1: 7.1, h: CEILING, kind: 'wall' },
  { x0: -8.6, x1: -2, z0: -7.1, z1: -6.9, h: CEILING, kind: 'wall' },
  { x0: -2, x1: 5.6, z0: -7.1, z1: -6.9, h: CEILING, kind: 'glass' }, { x0: 7.2, x1: 8.6, z0: -7.1, z1: -6.9, h: CEILING, kind: 'wall' },
  at(-2.1, -9.5, T, 5.2, CEILING, 'wall'), at(3.25, -12.1, 10.9, T, CEILING, 'wall'),
  { x0: 5.6, x1: 5.7, z0: -6.9, z1: -5.2, h: 1.5, kind: 'rail' }, { x0: 7.1, x1: 7.2, z0: -6.9, z1: -5.2, h: 1.5, kind: 'rail' },
  ...DESKS.map((d) => at(d.x, d.z, DESK.w, DESK.d, 1.2, 'desk')),
  at(REVIEW.x, REVIEW.z, REVIEW.w, REVIEW.d, OFFICE_Y + 0.8, 'review'),
  at(PRESS.x, PRESS.z, 1.9, 2.8, 2.1, 'press'), at(BUCKET.x, BUCKET.z, 0.36, 0.36, 0.35, 'bucket'),
  ...PAPERS.map((p) => at(p.x, p.z, 0.46, 0.5, p.h, 'paper')),
  { x0: -0.4, x1: 1.4, z0: 8.5, z1: 8.65, h: 0.9, kind: 'bench' },
  { x0: 5.8, x1: 8.4, z0: 8.4, z1: 8.5, h: 2.3, kind: 'stop' }, { x0: 8.3, x1: 8.4, z0: 8.5, z1: 9.7, h: 2.3, kind: 'stop' },
  { x0: -14.2, x1: -8.6, z0: 6.9, z1: 7.1, h: 6, kind: 'edge' }, { x0: 8.6, x1: 14.2, z0: 6.9, z1: 7.1, h: 6, kind: 'edge' },
  at(-14.1, 12.5, T, 11.2, 6, 'edge'), at(14.1, 12.5, T, 11.2, 6, 'edge'), at(0, 18.1, 28.4, T, 6, 'edge'),
];

/** Where a robot can decide to go, besides its desk and the people here. */
export const PLACES: Record<string, Point & { h: number }> = {
  'the review desk': { x: 3, z: -8.75, h: Math.PI },
  'the printing press': { x: 5.8, z: 3, h: Math.PI / 2 },
  'the door': { x: -5.95, z: 6.2, h: 0 },
  'the leak': { x: -7, z: -4.2, h: -Math.PI / 2 },
  'the bench': { x: 0.5, z: 8.98, h: 0 },
  'the bus stop': { x: 7.1, z: 9.1, h: 0 },
};
export const BOSS_START = { x: 0.6, z: -8.1 };

export function zoneOf(p: Point): Zone { return p.z > 7 ? 'street' : p.z < -7 ? 'office' : 'floor'; }
export function floorY(p: Point): number {
  if (p.z <= RAMP.z0) return OFFICE_Y;
  if (p.x > RAMP.x0 && p.x < RAMP.x1 && p.z < RAMP.z1) return OFFICE_Y * (RAMP.z1 - p.z) / (RAMP.z1 - RAMP.z0);
  return 0;
}
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
/** Close enough to follow a normal conversation. Walls and glass stop it. */
export const inEarshot = (a: Point, b: Point) => zoneOf(a) === zoneOf(b) && distance(a, b) < 6;

export function blocked(p: Point, r: number): boolean {
  if (p.z > 18 - r || Math.abs(p.x) > 14 - r || p.z < -12 + r) return true;
  if (p.z < 7 && Math.abs(p.x) > 8.5 - r) return true;
  if (p.z < -7 && p.x < -2 + r) return true;
  return BOXES.some((b) => p.x > b.x0 - r && p.x < b.x1 + r && p.z > b.z0 - r && p.z < b.z1 + r);
}
/** Moves a body, sliding along whatever is in the way. */
export function slide(from: Point, dx: number, dz: number, r: number): Point {
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
  let { x, z } = from;
  for (let i = 0; i < n; i++) {
    if (!blocked({ x: x + dx / n, z }, r)) x += dx / n;
    if (!blocked({ x, z: z + dz / n }, r)) z += dz / n;
  }
  return { x, z };
}

const CELL = 0.2, X0 = -14, Z0 = -12, NX = 141, NZ = 151, BODY = 0.26;
let free: Uint8Array | undefined;
function grid(): Uint8Array {
  if (free) return free;
  free = new Uint8Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) free[j * NX + i] = blocked({ x: X0 + i * CELL, z: Z0 + j * CELL }, BODY) ? 0 : 1;
  return free;
}
function nearestCell(p: Point): number {
  const g = grid(); let best = -1, bd = Infinity;
  const ci = Math.round((p.x - X0) / CELL), cj = Math.round((p.z - Z0) / CELL);
  for (let j = Math.max(0, cj - 5); j <= Math.min(NZ - 1, cj + 5); j++) for (let i = Math.max(0, ci - 5); i <= Math.min(NX - 1, ci + 5); i++) {
    const d = distance(p, { x: X0 + i * CELL, z: Z0 + j * CELL });
    if (g[j * NX + i] && d < bd) { bd = d; best = j * NX + i; }
  }
  return best;
}
const clear = (a: Point, b: Point) => {
  const n = Math.ceil(distance(a, b) / 0.08);
  for (let k = 1; k < n; k++) if (blocked({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, BODY - 0.02)) return false;
  return true;
};
/** A walkable way from a to b, or null. */
export function findPath(a: Point, b: Point): Point[] | null {
  const g = grid(), s = nearestCell(a), t = nearestCell(b);
  if (s < 0 || t < 0) return null;
  const cost = new Float64Array(NX * NZ).fill(Infinity), came = new Int32Array(NX * NZ).fill(-1);
  const cell = (c: number) => ({ x: X0 + (c % NX) * CELL, z: Z0 + Math.floor(c / NX) * CELL });
  const goal = cell(t), h = (c: number) => distance(cell(c), goal);
  const heap: [number, number][] = [[h(s), s]]; cost[s] = 0;
  const push = (e: [number, number]) => { heap.push(e); for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[p], heap[i]] = [heap[i]!, heap[p]!]; i = p; } };
  const pop = () => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) { heap[0] = last; for (let i = 0; ;) { const l = 2 * i + 1; if (l >= heap.length) break; const c = l + 1 < heap.length && heap[l + 1]![0] < heap[l]![0] ? l + 1 : l; if (heap[i]![0] <= heap[c]![0]) break; [heap[c], heap[i]] = [heap[i]!, heap[c]!]; i = c; } }
    return top;
  };
  while (heap.length) {
    const [f, c] = pop();
    if (c === t) break;
    if (f > cost[c]! + h(c) + 1e-3) continue;
    const i = c % NX, j = Math.floor(c / NX);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj, n = nj * NX + ni;
      if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ || !g[n] || !g[j * NX + ni] || !g[nj * NX + i]) continue;
      const k = cost[c]! + (di && dj ? 1.4142 : 1) * CELL;
      if (k < cost[n]!) { cost[n] = k; came[n] = c; push([k + h(n), n]); }
    }
  }
  if (cost[t] === Infinity) return null;
  const cells: Point[] = [b];
  for (let c = t; c !== -1; c = came[c]!) cells.unshift(cell(c));
  cells[0] = a;
  const out = [a];
  for (let i = 0; i < cells.length - 1;) {
    let k = cells.length - 1;
    while (k > i + 1 && !clear(cells[i]!, cells[k]!)) k--;
    out.push(cells[k]!); i = k;
  }
  return out;
}
export const lengthOf = (path: Point[]) => path.slice(1).reduce((s, p, i) => s + distance(path[i]!, p), 0);
/** Where someone is after walking `d` metres along a path. */
export function along(path: Point[], d: number): Point & { h: number } {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, l = distance(a, b);
    if (l < 1e-6) continue;
    if (d < l || i === path.length - 1) { const k = Math.min(1, d / l); return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, h: Math.atan2(b.x - a.x, b.z - a.z) }; }
    d -= l;
  }
  return { ...path[0]!, h: 0 };
}
/** A free spot to stand beside someone. */
export function beside(who: Point, from: Point): (Point & { h: number }) | null {
  const spots = Array.from({ length: 12 }, (_, i) => ({ x: who.x + Math.sin(i * Math.PI / 6) * 1.05, z: who.z + Math.cos(i * Math.PI / 6) * 1.05 }))
    .filter((p) => !blocked(p, BODY) && zoneOf(p) === zoneOf(who)).sort((a, b) => distance(a, from) - distance(b, from));
  const p = spots[0];
  return p ? { ...p, h: Math.atan2(who.x - p.x, who.z - p.z) } : null;
}
