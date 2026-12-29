import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

function usd(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw ? Number(raw) : fallback;
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a dollar amount, got "${raw}"`);
  return n;
}

export const config = {
  root,
  dataDir: resolve(process.env.SWEATSHOP_DATA ?? join(root, 'data')),
  port: Number(process.env.PORT ?? 4310),
  apiKey: process.env.ANTHROPIC_API_KEY ?? '',
  upstream: process.env.ANTHROPIC_UPSTREAM ?? 'https://api.anthropic.com',
  robotDailyCap: usd('ROBOT_DAILY_CAP_USD', 5),
  totalDailyCap: usd('TOTAL_DAILY_CAP_USD', 15),
  image: process.env.SWEATSHOP_IMAGE ?? 'agent-sweatshop:0.1',
  /** Names the containers, network and volumes, so tests can't touch real ones. */
  prefix: process.env.SWEATSHOP_PREFIX ?? 'sweatshop',
  /** With no page open for this long, the workplace is closed. */
  closeAfterMs: Number(process.env.SWEATSHOP_CLOSE_AFTER_MS ?? 30_000),
  /** Metres per second. */
  walkSpeed: Number(process.env.SWEATSHOP_WALK_SPEED ?? 1.7),
  /** An idle robot's process is shut to free memory; its session resumes when spoken to. */
  idleProcessMs: 5 * 60_000,
};
mkdirSync(config.dataDir, { recursive: true });

export const DEFAULT_MODEL = 'claude-sonnet-5-6';
