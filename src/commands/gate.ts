import * as os from 'node:os';
import * as path from 'node:path';
import { Staging } from '../storage/staging.js';
import { setupPassphrase } from '../util/gate.js';
import { stdioIO } from '../util/confirm.js';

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

  const io = stdioIO();
  if (!io.isTTY) {
    throw new Error('agentroadmap: gate setup requires an interactive terminal (TTY)');
  }
  io.write('Set the gate passphrase (used to approve/reject staged planner writes).\n');
  io.write('It will not be shown again.\n');
  io.write('Enter passphrase: ');
  const first = (await io.readLine()).trim();
  io.write('Enter passphrase again: ');
  const second = (await io.readLine()).trim();
  io.close?.();
  if (first === '' || first !== second) {
    throw new Error('agentroadmap: passphrases did not match or were empty');
  }
  await setupPassphrase(stageDir, first);
  io.write('Gate passphrase stored (scrypt hash only, outside the project).\n');
}
