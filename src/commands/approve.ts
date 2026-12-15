import * as fs from 'node:fs';
import * as path from 'node:path';
import { Staging } from '../storage/staging.js';
import { Memory } from '../storage/index.js';
import { verifyPassphrase } from '../util/gate.js';
import {
  confirmGate,
  contentHash,
  stdioIO,
  type ConfirmGateIO,
} from '../util/confirm.js';

export interface ApproveOptions {
  id: string;
  project?: string;
  stageDir?: string;
}

function payloadOf(item: { payload: unknown }): Record<string, unknown> {
  return item.payload as Record<string, unknown>;
}

function hashPreview(hash: string): string {
  return hash.slice(0, 8);
}

async function readPassphrase(
  io: ConfirmGateIO,
  prompt: string
): Promise<string> {
  io.write(prompt);
  const answer = (await io.readLine()).trim();
  return answer;
}

export async function approve(
  opts: ApproveOptions,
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
    throw new Error('agentroadmap: approve requires an interactive terminal (TTY)');
  }
  const passphrase = await readPassphrase(gateIo, 'Gate passphrase: ');
  await verifyPassphrase(stageDir, passphrase);

  const item = await staging.get(opts.id);
  if (!item) throw new Error(`agentroadmap: no staged item ${opts.id}`);
  if (item.status !== 'pending_approval') {
    throw new Error(`agentroadmap: staged item ${opts.id} is ${item.status}`);
  }

  // Read the staged item once into memory; apply that same in-memory copy.
  const content = JSON.stringify(item.payload, null, 2);
  const hash = contentHash(content);
  gateIo.write('\n--- Content pending approval ---\n');
  gateIo.write(content.endsWith('\n') ? content : content + '\n');
  gateIo.write('--- End content ---\n');
  gateIo.write(`Content hash (sha256, first 8): ${hashPreview(hash)}\n`);

  const ok = await confirmGate(gateIo, { content, hashPreview: hashPreview(hash) });
  if (!ok) {
    console.log(`Rejected: confirmation code did not match for ${item.id}.`);
    return;
  }

  // Stale checks before applying to the project.
  const memory = new Memory(path.join(project, '.agentroadmap'), {
    requireApproval: false,
    stageDir,
  });
  await memory.init();
  const state = await memory.getState();

  switch (item.type) {
    case 'review': {
      const p = payloadOf(item);
      const task = state.tasks.find((t) => t.id === p.taskId);
      if (!task || task.status !== 'in_review') {
        await staging.reject(item.id);
        throw new Error(
          `agentroadmap: stale staged review for task ${p.taskId}; it is no longer in_review`
        );
      }
      await memory.reviewReport(
        p.taskId as string,
        Boolean(p.approve),
        p.notes as string | undefined
      );
      break;
    }
    case 'answer': {
      const p = payloadOf(item);
      const already = state.decisions.some((d) => d.questionId === p.questionId);
      const question = state.questions.find((q) => q.id === p.questionId);
      if (!question || already) {
        await staging.reject(item.id);
        throw new Error(
          `agentroadmap: stale staged answer for question ${p.questionId}; it is already answered`
        );
      }
      await memory.answerQuestion(
        p.questionId as string,
        p.answer as string,
        p.reason as string
      );
      break;
    }
    case 'task': {
      const p = payloadOf(item);
      await memory.sendTask(
        p.title as string,
        p.body as string,
        p.criteria as Array<{ text: string }>
      );
      break;
    }
    case 'spec': {
      const p = payloadOf(item);
      await memory.saveSpec(p.title as string, p.body as string);
      break;
    }
  }
  await staging.apply(item.id);
  console.log(`Approved and applied staged item ${item.id} (${item.type}).`);
}

function hasPassphrase(stageDir: string): boolean {
  try {
    fs.accessSync(path.join(stageDir, 'gate.hash'));
    return true;
  } catch {
    return false;
  }
}
