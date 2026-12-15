import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import pty from 'node-pty';

const BIN = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
const INDEX = path.join(process.cwd(), 'src', 'index.ts');

function makeProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-pty-'));
  const project = path.join(root, 'proj');
  fs.mkdirSync(path.join(project, '.agentroadmap'), { recursive: true });
  fs.mkdirSync(path.join(project, '.agentroadmap', 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(project, '.agentroadmap', 'questions'), { recursive: true });
  fs.mkdirSync(path.join(project, '.agentroadmap', 'reports'), { recursive: true });
  fs.writeFileSync(
    path.join(project, '.agentroadmap', 'state.json'),
    JSON.stringify({ tasks: [], questions: [], decisions: [], reports: [] }, null, 2)
  );
  return project;
}

function cleanup(project: string) {
  try { fs.rmSync(path.dirname(project), { recursive: true, force: true }); } catch { /* ignore */ }
}

function spawnPty(args: string[]) {
  const term = pty.spawn(BIN, [INDEX, ...args], {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: process.cwd(),
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  let output = '';
  term.on('data', (d: string) => { output += d; });
  return { term, get output(): string { return output; } };
}

async function waitFor(getOutput: () => string, needle: string, ms = 10000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    await new Promise((r) => setTimeout(r, 50));
    if (getOutput().includes(needle)) return;
  }
  throw new Error(`pty did not output "${needle}" within ${ms}ms. Got: ${JSON.stringify(getOutput())}`);
}

function typeInto(term: pty.IPty, text: string) {
  term.write(text);
}

describe('gate setup via pseudo-terminal', () => {
  it('rejects a passphrase shorter than 12 chars', async () => {
    const project = makeProject();
    try {
      const result = spawnPty(['gate', 'setup', '--project', project]);
      await waitFor(() => result.output, 'Enter passphrase: ');
      typeInto(result.term, 'short\n');
      await waitFor(() => result.output, 'Confirm passphrase: ');
      typeInto(result.term, 'short\n');
      await waitFor(() => result.output, 'too short');
      result.term.kill();
      expect(result.output).toContain('too short');
      expect(result.output).not.toContain('stored (scrypt hash only');
    } finally {
      cleanup(project);
    }
  });

  it('does not echo the passphrase and uses two separate prompts', async () => {
    const project = makeProject();
    try {
      const result = spawnPty(['gate', 'setup', '--project', project]);
      await waitFor(() => result.output, 'Enter passphrase: ');
      const pass = 'correct-pass-12345';
      typeInto(result.term, pass + '\n');
      await waitFor(() => result.output, 'Confirm passphrase: ');
      const beforeSecond = result.output;
      // Passphrase must not be echoed after the first entry.
      expect(beforeSecond).not.toContain(pass);
      typeInto(result.term, pass + '\n');
      await waitFor(() => result.output, 'stored (scrypt hash only');
      const afterConfirm = result.output;
      // Passphrase must not appear anywhere in scrollback.
      expect(afterConfirm).not.toContain(pass);
      expect(beforeSecond).toContain('Confirm passphrase: ');
      expect(afterConfirm).toContain('stored (scrypt hash only');
      result.term.kill();
    } finally {
      cleanup(project);
    }
  });

  it('requires a TTY and rejects piped stdin', async () => {
    const project = makeProject();
    try {
      const child = spawn(BIN, [INDEX, 'gate', 'setup', '--project', project], {
        cwd: process.cwd(),
        env: { ...process.env, FORCE_COLOR: '0' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let err = '';
      child.stderr.on('data', (d) => { err += d; });
      await new Promise((r) => { child.on('exit', r); child.stdin.end(); });
      expect(err).toMatch(/requires an interactive terminal/);
      child.kill();
    } finally {
      cleanup(project);
    }
  });
});

describe('gate lockout (unit)', () => {
  it('locks after repeated failures', async () => {
    const { verifyPassphrase, setupPassphrase } = await import('../../src/util/gate.js');
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-lock-'));
    try {
      await setupPassphrase(stageDir, 'correct-pass-12345');
      for (let i = 1; i < 5; i++) {
        await expect(verifyPassphrase(stageDir, 'wrong')).rejects.toThrow(/incorrect passphrase/);
      }
      await expect(verifyPassphrase(stageDir, 'wrong')).rejects.toThrow(/gate locked/);
    } finally {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  });
});
