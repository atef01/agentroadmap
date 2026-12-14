import * as fs from 'fs';
import * as path from 'path';

const LOCK_NAME = '.lock';
const ACQUIRE_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

export class FileLock {
  private lockPath: string;
  private held = false;

  constructor(dir: string) {
    this.lockPath = path.join(dir, LOCK_NAME);
  }

  async acquire(): Promise<void> {
    const deadline = Date.now() + ACQUIRE_TIMEOUT_MS;
    while (true) {
      try {
        // O_EXCL create: fails if the lock file already exists.
        const fd = await fs.promises.open(this.lockPath, 'wx');
        await fd.write(`${process.pid}-${Date.now()}`);
        await fd.close();
        this.held = true;
        return;
      } catch (err: unknown) {
        const e = err as NodeJS.ErrnoException & { code?: string };
        if (e.code !== 'EEXIST') throw e;
        // Lock exists. If stale, remove it and retry. Otherwise wait.
        if (await isStaleLock(this.lockPath)) {
          try {
            await fs.promises.unlink(this.lockPath);
          } catch {
            // Another remover got there first; retry the create.
          }
          continue;
        }
        if (Date.now() >= deadline) {
          throw new Error(
            'agentroadmap: timed out waiting for storage lock'
          );
        }
        await sleep(POLL_MS);
      }
    }
  }

  release(): void {
    if (!this.held) return;
    try {
      fs.unlinkSync(this.lockPath);
    } catch {
      // Already removed; nothing to do.
    }
    this.held = false;
  }

  isHeld(): boolean {
    return this.held;
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Returns true when the lock file is stale: missing, empty, corrupt, or its
 * holder pid is no longer alive. Safe for concurrent callers: two processes
 * that both observe stale will both attempt unlink (one wins) and then both
 * attempt O_EXCL create (one wins), so no corruption occurs.
 */
async function isStaleLock(lockPath: string): Promise<boolean> {
  let content: string;
  try {
    content = await fs.promises.readFile(lockPath, 'utf8');
  } catch {
    return true; // unreadable => treat as stale
  }
  content = content.trim();
  if (!content) return true; // empty => stale
  const pidPart = content.split('-')[0];
  const pid = Number(pidPart);
  if (!Number.isFinite(pid) || pid <= 0) return true; // corrupt => stale
  try {
    process.kill(pid, 0);
    return false; // alive
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { code?: string };
    return e.code === 'EPERM' ? false : true;
  }
}
