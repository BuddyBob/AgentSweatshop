import { inEarshot, type Point } from '../../../server/world.ts';

/** The room's own noises, made on the spot. Keys are heard only when a robot is really typing. */
class Sound {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = localStorage.getItem('muted') === '1';
  at: Point = { x: 0, z: 0 };

  /** Browsers allow sound only after a click or key press. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = this.ctx = new AudioContext();
    this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.5; this.out.connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate / 2, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    for (const [f, v] of [[100, 0.012], [200, 0.007], [400, 0.002]] as const) {
      const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.value = f; g.gain.value = v;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; o.connect(lp).connect(g).connect(this.out); o.start();
    }
  }
  setMuted(m: boolean) { this.muted = m; localStorage.setItem('muted', m ? '1' : '0'); if (this.out) this.out.gain.value = m ? 0 : 0.5; }
  private burst(from: Point, loud: number, freq: number, length: number, type: BiquadFilterType, reach: number) {
    const c = this.ctx; if (!c || !this.out || this.muted || c.state !== 'running') return;
    const d = Math.hypot(from.x - this.at.x, from.z - this.at.z);
    const v = loud / (1 + (d / 1.8) ** 2) * (d < 6 && !inEarshot(from, this.at) ? 0.3 : 1);
    if (d > reach || v < 0.002) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 0.2, length);
  }
  key(from: Point) { this.burst(from, 0.35, 1800 + Math.random() * 1500, 0.035, 'bandpass', 9); }
  thud(from: Point) { this.burst(from, 2.2, 95, 0.28, 'lowpass', 16); }
  drip(from: Point) { this.burst(from, 0.3, 1300, 0.06, 'bandpass', 6); }
  step(from: Point) { this.burst(from, 0.35, 260, 0.07, 'lowpass', 8); }
}
export const sound = new Sound();
