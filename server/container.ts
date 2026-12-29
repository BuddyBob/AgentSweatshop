import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { posix } from 'node:path';
import { config } from './config.ts';

const run = promisify(execFile);
const MAX_FILE = 20 * 1024 * 1024;
/** Used only to read files for the boss; never given to a robot. */
const READER = 'w40';
export const MAX_SLOT = 39;

async function docker(...args: string[]): Promise<string> {
  try { return (await run('docker', args, { maxBuffer: 64 * 1024 * 1024 })).stdout.trim(); }
  catch (e: any) { throw new Error(String(e.stderr || e.message).trim()); }
}
const exists = (...args: string[]) => docker(...args).then(() => true, () => false);

export interface ProjectFile { path: string; size: number; mtime: number }

/** The locked room the robots' processes live in. */
export class Container {
  private name = `${config.prefix}-robots`;
  private relay = `${config.prefix}-relay`;
  private net = `${config.prefix}-inside`;

  /** The address on this computer that only the relay needs to reach. */
  static async gatewayHost(): Promise<string> {
    if (process.platform !== 'linux') return '127.0.0.1'; // Docker Desktop forwards to loopback
    return docker('network', 'inspect', 'bridge', '-f', '{{(index .IPAM.Config 0).Gateway}}');
  }

  async start(gatewayPort: number) {
    if (!(await exists('version', '-f', '{{.Server.Version}}'))) throw new Error('Docker is not running. Start Docker Desktop and try again.');
    if (!(await exists('image', 'inspect', config.image))) throw new Error("The robots' container has not been built yet. Run: npm run image");
    await this.remove();
    if (!(await exists('network', 'inspect', this.net))) {
      // No route out, and "isolated" also removes the route to this computer.
      await docker('network', 'create', '--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', this.net);
    }
    const hard = ['--init', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'];
    await docker('run', '-d', '--name', this.relay, ...hard, '--user', '65534:65534', '--memory', '96m', '--pids-limit', '64',
      '--add-host', 'host.docker.internal:host-gateway', config.image, 'node', '/opt/relay.mjs', 'host.docker.internal', String(gatewayPort));
    await docker('network', 'connect', '--alias', 'relay', this.net, this.relay);
    await docker('run', '-d', '--name', this.name, ...hard, '--user', READER, '--network', this.net,
      '--memory', '2g', '--memory-swap', '2g', '--cpus', '2', '--pids-limit', '400', '--ulimit', 'fsize=1073741824',
      '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777',
      '-v', `${config.prefix}-project:/project`, '-v', `${config.prefix}-homes:/home`, config.image);
  }
  async remove() { await docker('rm', '-f', this.name, this.relay).catch(() => {}); }

  /** Starts a robot's Claude process inside the container, under its own Linux user. */
  spawnClaude(slot: number, args: string[], env: Record<string, string | undefined>): ChildProcess {
    const e = Object.entries(env).flatMap(([k, v]) => (v === undefined ? [] : ['-e', `${k}=${v}`]));
    return spawn('docker', ['exec', '-i', '-u', `w${slot}`, '-w', '/project', ...e, this.name,
      'sh', '-c', 'umask 002; exec "$@"', 'sh', '/opt/claude/claude', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  }
  /** Ends every process of one robot, including anything it left running. */
  async killAll(slot: number) {
    await docker('exec', '-u', `w${slot}`, this.name, 'sh', '-c', 'kill -9 -1').catch(() => {});
  }

  async list(): Promise<ProjectFile[]> {
    const out = await docker('exec', '-u', READER, this.name, 'sh', '-c',
      "find /project -name .git -prune -o -name node_modules -prune -o -type f -printf '%s\\t%T@\\t%P\\n' 2>/dev/null | head -2000");
    return out.split('\n').filter(Boolean).map((l) => {
      const [size, mtime, ...p] = l.split('\t');
      return { path: p.join('\t'), size: Number(size), mtime: Number(mtime) * 1000 };
    }).sort((a, b) => b.mtime - a.mtime);
  }
  /**
   * Reads a project file from inside the container, so a link planted by a robot
   * can only ever lead to the container's own files.
   */
  async read(path: string): Promise<Buffer> {
    const rel = projectPath(path);
    try {
      const r = await run('docker', ['exec', '-u', READER, this.name, 'sh', '-c',
        'p=$(realpath -e -- "/project/$1") || exit 3; case "$p" in /project/*) [ -f "$p" ] || exit 3; exec cat -- "$p";; *) exit 3;; esac', 'sh', rel],
        { encoding: 'buffer', maxBuffer: MAX_FILE });
      return r.stdout;
    } catch (e: any) {
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error(`${rel} is over 20 MB`);
      throw new Error(`There is no readable file ${rel} in /project`);
    }
  }
}

/** Turns what a robot or the page calls a file into a plain path below /project. */
export function projectPath(path: string): string {
  const p = posix.normalize(path.replace(/^\/project\//, ''));
  if (!path || path.includes('\0') || p.startsWith('/') || p === '..' || p.startsWith('../') || p === '.') throw new Error(`"${path}" is not a file in /project`);
  return p;
}
