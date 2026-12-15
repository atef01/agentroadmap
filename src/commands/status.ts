import * as fs from 'node:fs';
import * as path from 'node:path';
import { Memory } from '../storage/index.js';

export interface StatusOptions {
  project?: string;
}

export async function status(opts: StatusOptions = {}): Promise<void> {
  const project = path.resolve(opts.project ?? process.cwd());
  const agentDir = path.join(project, '.agentroadmap');

  if (!fs.existsSync(agentDir)) {
    throw new Error(
      `agentroadmap: .agentroadmap/ not found in ${project}. Run 'agentroadmap init' first.`
    );
  }

  const memory = new Memory(agentDir);
  await memory.init();
  const state = await memory.getState();

  const byStatus = new Map<string, number>();
  for (const t of state.tasks) {
    byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);
  }

  const current = state.tasks.find(
    (t) => t.status === 'in_progress' || t.status === 'in_review'
  );
  const latestReport = state.reports[state.reports.length - 1];
  const answeredIds = new Set(state.decisions.map((d) => d.questionId));
  const openQuestions = state.questions.filter(
    (q) => !answeredIds.has(q.id)
  );

  const lines: string[] = [];
  lines.push(`agentroadmap status for ${project}`);
  lines.push('');
  lines.push(`Tasks: ${state.tasks.length}`);
  const statuses: string[] = ['planned', 'in_progress', 'in_review', 'done', 'changes_requested'];
  for (const s of statuses) {
    const n = byStatus.get(s) ?? 0;
    if (n > 0) {
      lines.push(`  ${s}: ${n}`);
    }
  }
  lines.push('');
  if (current) {
    lines.push(`Current task: ${current.id} ${current.title} [${current.status}]`);
  } else {
    lines.push('Current task: none');
  }
  lines.push('');
  lines.push(`Open questions: ${openQuestions.length}`);
  for (const q of openQuestions) {
    lines.push(`  Q${q.id}`);
  }
  lines.push('');
  if (latestReport) {
    lines.push(`Latest report: ${latestReport.id} for task ${latestReport.taskId}`);
  } else {
    lines.push('Latest report: none');
  }
  console.log(lines.join('\n'));
}
