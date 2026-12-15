import * as fs from 'node:fs';
import * as path from 'node:path';
import { Staging } from '../storage/staging.js';
import { verifyPassphrase } from '../util/gate.js';
import {
  confirmGate,
  contentHash,
  stdioIO,
  type ConfirmGateIO,
} from '../util/confirm.js';

export interface RejectOptions {
  id: string;
  project?: string;
  stageDir?: string;
}

function hashPreview(hash: string): string {
  return hash.slice(0, 8);
}

async function readPassphrase(
  io: ConfirmGateIO,
  prompt: string
): Promise<string> {
  io.write(prompt);
  return (await io.readLine()).trim();
}

export async function reject(
  opts: RejectOptions,
  io?: ConfirmGateIO
): Promise<void> {
  const project = path.resolve(opts.project ?? process.cwd());
  const stageDir = opts.stageDir ?? path.join(process.cwd(), '.agentroadmap-staging');
  const staging = Staging.forProject(project, { stageDir });
  await staging.init();

  const gateIo = io ?? stdioIO();
  if (!hasPassphrase(stageDir)) {
    throw new Error(
      'agentroadmap: no gate passphrase set. Run agentroadmap gate setup first.'
    );
  }
  if (!gateIo.isTTY) {
    throw new Error('agentroadmap: reject requires an interactive terminal (TTY)');
  }
  const passphrase = await readPassphrase(gateIo, 'Gate passphrase: ');
  await verifyPassphrase(stageDir, passphrase);

  const item = await staging.get(opts.id);
  if (!item) throw new Error(`agentroadmap: no staged item ${opts.id}`);
  if (item.status !== 'pending_approval') {
    throw new Error(`agentroadmap: staged item ${opts.id} is ${item.status}`);
  }

  const content = JSON.stringify(item.payload, null, 2);
  const hash = contentHash(content);
  gateIo.write('\n--- Content pending rejection ---\n');
  gateIo.write(content.endsWith('\n') ? content : content + '\n');
  gateIo.write('--- End content ---\n');
  gateIo.write(`Content hash (sha256, first 8): ${hashPreview(hash)}\n`);

  const ok = await confirmGate(gateIo, { content, hashPreview: hashPreview(hash) });
  if (!ok) {
    console.log(`Rejected: confirmation code did not match for ${item.id}.`);
    return;
  }

  await staging.reject(item.id);
  console.log(`Rejected staged item ${item.id} (${item.type}).`);
}

function hasPassphrase(stageDir: string): boolean {
  try {
    fs.accessSync(path.join(stageDir, 'gate.hash'));
    return true;
  } catch {
    return false;
  }
}
