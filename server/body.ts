import { config } from './config.ts';
import { type Point, along, distance, findPath, lengthOf } from './world.ts';

export interface Walk { path: Point[]; elapsedMs: number; speed: number; to: string }

/** Where a robot is. Walking takes the time it takes, and can be cut short anywhere. */
export class Body {
  private pos: Point & { h: number };
  private walk: { path: Point[]; start: number; to: string; h: number; timer: NodeJS.Timeout; done: (arrived: boolean) => void; end: Promise<boolean> } | null = null;
  private moved: () => void;
  constructor(pos: Point & { h: number }, moved: () => void) { this.pos = pos; this.moved = moved; }

  now(): Point & { h: number } {
    return this.walk ? along(this.walk.path, (Date.now() - this.walk.start) / 1000 * config.walkSpeed) : this.pos;
  }
  walking(): Walk | null {
    return this.walk && { path: this.walk.path, elapsedMs: Date.now() - this.walk.start, speed: config.walkSpeed, to: this.walk.to };
  }
  isAt(p: Point) { return !this.walk && distance(this.pos, p) < 0.15; }

  /** Resolves true on arrival, false if stopped on the way or there is no way. */
  go(to: Point & { h: number }, name: string): Promise<boolean> {
    if (this.isAt(to)) { if (this.pos.h !== to.h) { this.pos = { ...to }; this.moved(); } return Promise.resolve(true); }
    if (this.walk?.to === name && distance(this.walk.path.at(-1)!, to) < 0.05) return this.walk.end;
    this.stop();
    const path = findPath(this.pos, to);
    if (!path) return Promise.resolve(false);
    let done!: (arrived: boolean) => void;
    const end = new Promise<boolean>((r) => { done = r; });
    const timer = setTimeout(() => { this.walk = null; this.pos = { ...to }; this.moved(); done(true); }, lengthOf(path) / config.walkSpeed * 1000);
    this.walk = { path, start: Date.now(), to: name, h: to.h, timer, done, end };
    this.moved();
    return end;
  }
  stop() {
    const w = this.walk; if (!w) return;
    this.pos = this.now(); this.walk = null;
    clearTimeout(w.timer); this.moved(); w.done(false);
  }
}
