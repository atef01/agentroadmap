import * as fs from 'fs';
import * as path from 'path';

/**
 * Write file atomically: write to a temp file in the same directory, then
 * rename over the target. Same-directory rename is atomic on POSIX.
 */
export async function atomicWrite(filePath: string, data: string): Promise<void> {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmp = path.join(dir, `.${base}.tmp.${process.pid}-${Date.now()}`);
  await fs.promises.writeFile(tmp, data, { encoding: 'utf8' });
  await fs.promises.rename(tmp, filePath);
}

export function atomicWriteSync(filePath: string, data: string): void {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmp = path.join(dir, `.${base}.tmp.${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, data, { encoding: 'utf8' });
  fs.renameSync(tmp, filePath);
}

export async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { code?: string };
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

export async function ensureDir(dir: string): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
}
