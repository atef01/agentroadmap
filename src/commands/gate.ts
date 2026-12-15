import * as os from 'node:os';
import * as path from 'node:path';
import { Staging } from '../storage/staging.js';
import { setupPassphrase } from '../util/gate.js';
import { readPassphrase } from '../util/passphrase.js';

const MIN_LENGTH = 12;

export interface GateSetupOptions {
  project?: string;
  stageDir?: string;
}

export async function gateSetup(opts: GateSetupOptions = {}): Promise<void> {
  const project = path.resolve(opts.project ?? process.cwd());
  const stageDir =
    opts.stageDir ?? path.join(os.homedir(), '.agentroadmap', 'staging');
  const staging = Staging.forProject(project, { stageDir });
  await staging.init();

  stdoutWrite('Set the gate passphrase (used to approve/reject staged planner writes).\n');
  stdoutWrite('It will not be shown as you type.\n');
  stdoutWrite(`Minimum length: ${MIN_LENGTH} characters.\n`);
  stdoutWrite('Enter passphrase: ');
  const first = (await readPassphrase('')).trim();
  stdoutWrite('\nConfirm passphrase: ');
  const second = (await readPassphrase('')).trim();
  stdoutWrite('\n');

  if (first === '' || first !== second) {
    throw new Error('passphrases did not match or were empty');
  }
  if (first.length < MIN_LENGTH) {
    throw new Error(
      `passphrase is too short: minimum ${MIN_LENGTH} characters required`
    );
  }
  await setupPassphrase(stageDir, first);
  stdoutWrite('Gate passphrase stored (scrypt hash only, outside the project).\n');
}

function stdoutWrite(text: string): void {
  process.stdout.write(text);
}
