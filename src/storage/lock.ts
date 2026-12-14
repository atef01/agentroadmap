import { createRequire } from 'node:module';
import * as path from 'path';

const require = createRequire(import.meta.url);
const lockfile = require('proper-lockfile');

const LOCK_NAME = '.lock';
const STALE_MS = 30_000;
const UPDATE_MS = 1_000;

/**
 * Cross-process file lock built on proper-lockfile.
 *
 * Acquire waits and retries (with backoff) for up to ~30s instead of throwing
 * at once when another live process holds the lock.
 *
 * Stale-lock safety:
 * - Staleness is judged by file age (mtime), not by pid liveness or file
 *   contents. A live lock is refreshed every UPDATE_MS so its mtime stays
 *   fresh and is never mistaken for stale.
 * - Two processes that both observe a stale lock race on O_EXCL create: only
 *   one creates; the other sees a fresh mtime and waits. No double-hold.
 * - An empty/corrupt lock file created moments ago has a fresh mtime, so it is
 *   not treated as stale and is not stolen.
 */
export class FileLock {
  private lockPath: string;
  private releaseFn?: () => Promise<void>;
  private held = false;

  constructor(dir: string) {
    this.lockPath = path.join(dir, LOCK_NAME);
  }

  async acquire(): Promise<void> {
    if (this.held) return;
    const release = await lockfile.lock(this.lockPath, {
      lockfilePath: this.lockPath,
      stale: STALE_MS,
      update: UPDATE_MS,
      retries: { retries: 300, minTimeout: 100, maxTimeout: 1000 },
      realpath: false,
    });
    this.releaseFn = release;
    this.held = true;
  }

  release(): void {
    if (!this.held || !this.releaseFn) return;
    try {
      void this.releaseFn();
    } catch {
      // Ignore: best effort.
    }
    this.releaseFn = undefined;
    this.held = false;
  }

  isHeld(): boolean {
    return this.held;
  }
}
