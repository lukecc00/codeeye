import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'fs';
import { createConnection } from 'net';
import { homedir } from 'os';
import { join } from 'path';

/**
 * Registry of long-lived (keep-alive / background) CodeEye servers on this machine.
 *
 * - At most `maxServers` instances live at once; when full, the least recently used one is
 *   stopped so its slot (and usually its port) is recycled.
 * - Starting the same review again reuses the running instance instead of stacking a new one.
 * - Records whose process is gone (or whose pid now belongs to another program) are pruned.
 */

export const DEFAULT_MAX_SERVERS = 3;
// Longer than the server's own bounded shutdown, so it can stop its Agents before any SIGKILL.
const STOP_TIMEOUT_MS = 8_000;

export interface InstanceRecord {
  pid: number;
  port: number;
  url: string;
  key: string;
  repoPath: string;
  startedAt: number;
  lastUsedAt: number;
  /** Entry script of the server process, used to tell it apart from an unrelated process reusing the pid. */
  entry?: string;
}

export function getInstancesDir(): string {
  return process.env.CODEEYE_STATE_DIR ?? join(homedir(), '.codeeye', 'instances');
}

function recordPath(pid: number): string {
  return join(getInstancesDir(), `${pid}.json`);
}

/** Identity of a review: same working directory and same diff-affecting arguments. */
export function createInstanceKey(cwd: string, argv: string[]): string {
  let physicalCwd = cwd;
  try {
    physicalCwd = realpathSync(cwd);
  } catch {
    // keep the logical path
  }
  const args: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--background' || arg === '--keep-alive' || arg === '--no-open') continue;
    if (arg === '--port' || arg === '--max-servers' || arg === '--idle-timeout') {
      i += 1;
      continue;
    }
    if (/^--(port|max-servers|idle-timeout)=/u.test(arg)) continue;
    args.push(arg);
  }
  return createHash('sha256')
    .update(JSON.stringify({ cwd: physicalCwd, args }))
    .digest('hex')
    .slice(0, 16);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Guards against pid reuse: the pid must still run the same CodeEye entry script. */
function isCodeEyeProcess(record: Pick<InstanceRecord, 'pid' | 'entry'>): boolean {
  if (!isAlive(record.pid)) return false;
  if (process.platform === 'win32') return true;
  try {
    const command = execFileSync('ps', ['-p', String(record.pid), '-o', 'command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    // Records written before `entry` existed fall back to the CodeEye CLI path shape.
    return record.entry
      ? command.includes(record.entry)
      : /[/\\](codeeye|difit)[/\\].*cli[/\\]index\.js|[/\\]\.bin[/\\](codeeye|difit)\b/iu.test(
          command,
        );
  } catch {
    return false;
  }
}

/** The entry script exactly as `ps` shows it (the path the process was launched with). */
export function currentEntry(): string | undefined {
  return process.argv[1] || undefined;
}

function removeRecord(pid: number): void {
  try {
    unlinkSync(recordPath(pid));
  } catch {
    // already gone
  }
}

/** Live instances, oldest use first. Stale records are deleted as a side effect. */
export function listInstances(): InstanceRecord[] {
  let names: string[];
  try {
    names = readdirSync(getInstancesDir());
  } catch {
    return [];
  }
  const live: InstanceRecord[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = join(getInstancesDir(), name);
    let record: InstanceRecord | undefined;
    try {
      record = JSON.parse(readFileSync(file, 'utf8')) as InstanceRecord;
    } catch {
      record = undefined;
    }
    if (!record || !Number.isInteger(record.pid) || !isCodeEyeProcess(record)) {
      try {
        unlinkSync(file);
      } catch {
        // ignore
      }
      continue;
    }
    live.push(record);
  }
  return live.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
}

export function registerInstance(record: InstanceRecord): void {
  mkdirSync(getInstancesDir(), { recursive: true, mode: 0o700 });
  writeFileSync(recordPath(record.pid), JSON.stringify(record), { mode: 0o600 });
  const cleanup = () => removeRecord(record.pid);
  process.once('exit', cleanup);
}

export function touchInstance(record: InstanceRecord): void {
  try {
    writeFileSync(recordPath(record.pid), JSON.stringify({ ...record, lastUsedAt: Date.now() }), {
      mode: 0o600,
    });
  } catch {
    // best effort
  }
}

const ACTIVITY_WRITE_INTERVAL_MS = 60_000;

/**
 * Returns a throttled callback that marks this server as recently used while a browser is
 * viewing it, so LRU recycling stops the idle servers rather than the one being read.
 */
export function createActivityRecorder(record: InstanceRecord): () => void {
  let lastWrite = record.lastUsedAt;
  return () => {
    const now = Date.now();
    if (now - lastWrite < ACTIVITY_WRITE_INTERVAL_MS) return;
    lastWrite = now;
    touchInstance({ ...record, lastUsedAt: now });
  };
}

// "localhost" may resolve to ::1 only, so probe both loopback families.
async function isPortOpen(port: number): Promise<boolean> {
  for (const host of ['127.0.0.1', '::1']) {
    if (await canConnect(host, port)) return true;
  }
  return false;
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(1_000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export async function findReusableInstance(key: string): Promise<InstanceRecord | undefined> {
  for (const record of listInstances().reverse()) {
    if (record.key === key && (await isPortOpen(record.port))) {
      return record;
    }
  }
  return undefined;
}

async function stopInstance(record: InstanceRecord): Promise<void> {
  try {
    process.kill(record.pid, 'SIGTERM');
  } catch {
    removeRecord(record.pid);
    return;
  }
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (Date.now() < deadline && isAlive(record.pid)) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (isAlive(record.pid)) {
    try {
      process.kill(record.pid, 'SIGKILL');
    } catch {
      // ignore
    }
  }
  removeRecord(record.pid);
}

/** Stops least recently used instances until there is room for one more. */
export async function makeRoomForInstance(
  maxServers: number,
  selfPid: number,
): Promise<InstanceRecord[]> {
  if (maxServers <= 0) return [];
  const others = listInstances().filter((record) => record.pid !== selfPid);
  const evicted: InstanceRecord[] = [];
  while (others.length >= maxServers) {
    const oldest = others.shift();
    if (!oldest) break;
    await stopInstance(oldest);
    evicted.push(oldest);
  }
  return evicted;
}
