import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

const SCRYPT_KEYLEN = 64;
export const MAX_FAILURES = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const DELAY_MS = 2 * 1000;

export interface GateState {
  failures: number;
  lockedUntil: number;
}

export function gateHashPath(stageDir: string): string {
  return path.join(stageDir, 'gate.hash');
}

export function gateStatePath(stageDir: string): string {
  return path.join(stageDir, 'gate.state');
}

export async function ensureGateDir(stageDir: string): Promise<void> {
  await fs.promises.mkdir(stageDir, { recursive: true, mode: 0o700 });
}

export async function setupPassphrase(stageDir: string, passphrase: string): Promise<void> {
  await ensureGateDir(stageDir);
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(passphrase, salt);
  const hash = salt.toString('hex') + ':' + derived.toString('hex');
  await fs.promises.writeFile(gateHashPath(stageDir), hash, { mode: 0o600 });
  await writeGateState(stageDir, { failures: 0, lockedUntil: 0 });
}

export function hasPassphrase(stageDir: string): boolean {
  try {
    fs.accessSync(gateHashPath(stageDir));
    return true;
  } catch {
    return false;
  }
}

export async function verifyPassphrase(stageDir: string, passphrase: string): Promise<boolean> {
  await ensureGateDir(stageDir);
  let state: GateState = { failures: 0, lockedUntil: 0 };
  try {
    state = JSON.parse(await fs.promises.readFile(gateStatePath(stageDir), 'utf8'));
  } catch {
    state = { failures: 0, lockedUntil: 0 };
  }
  const now = Date.now();
  if (state.lockedUntil > now) {
    throw new Error(
      `agentroadmap: gate locked. Try again in ${Math.ceil((state.lockedUntil - now) / 1000)}s.`
    );
  }
  let hash = '';
  try {
    hash = await fs.promises.readFile(gateHashPath(stageDir), 'utf8');
  } catch {
    throw new Error(
      'agentroadmap: no gate passphrase set. Run agentroadmap gate setup first.'
    );
  }
  const [saltHex, derivedHex] = hash.split(':');
  if (!saltHex || !derivedHex) {
    throw new Error('agentroadmap: invalid gate hash');
  }
  const salt = Buffer.from(saltHex, 'hex');
  const derived = await scrypt(passphrase, salt);
  const ok = derived.toString('hex') === derivedHex;
  if (ok) {
    await writeGateState(stageDir, { failures: 0, lockedUntil: 0 });
    return true;
  }
  state.failures += 1;
  if (state.failures >= MAX_FAILURES) {
    state.lockedUntil = now + LOCKOUT_MS;
    await writeGateState(stageDir, state);
    await sleep(DELAY_MS);
    throw new Error(
      `agentroadmap: gate locked. Try again in ${Math.ceil(LOCKOUT_MS / 1000)}s.`
    );
  }
  await writeGateState(stageDir, state);
  await sleep(DELAY_MS);
  throw new Error(
    `agentroadmap: incorrect passphrase (${state.failures}/${MAX_FAILURES})`
  );
}

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

function writeGateState(stageDir: string, state: GateState): Promise<void> {
  return fs.promises.writeFile(gateStatePath(stageDir), JSON.stringify(state), {
    mode: 0o600,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
