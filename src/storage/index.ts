import * as fs from 'fs';
import * as path from 'path';
import { StateSchema, EMPTY_STATE, type State, type Task, validateId, TaskStatus } from './types.js';
import { FileLock } from './lock.js';
import { atomicWrite, readJson, ensureDir } from './atomic.js';
import { taskLink, questionLink, reportLink, renderGenerated } from './render.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readFileText(dir: string, rel: string): Promise<string> {
  try {
    return await fs.promises.readFile(path.join(dir, rel), 'utf8');
  } catch {
    return '';
  }
}

/**
 * Parse a task .md file written by renderTaskFile back into body + review notes.
 * Format:
 *   # Task {id}
 *   (blank)
 *   ## {title}
 *   (blank)
 *   Status: {status}
 *   (blank)
 *   {body...}
 *   [blank]
 *   Review notes: {notes}   (optional)
 */
function parseTaskFile(raw: string): { body: string; reviewNotes: string | undefined } {
  const lines = raw.split('\n');
  // Header occupies lines 0..5 ('# Task', '', '## title', '', 'Status: x', '').
  let bodyLines = lines.length > 6 ? lines.slice(6) : [];
  const notesIdx = bodyLines.findIndex((l) => l.startsWith('Review notes:'));
  let reviewNotes: string | undefined = undefined;
  if (notesIdx !== -1) {
    reviewNotes = bodyLines[notesIdx].slice('Review notes:'.length).trim();
    bodyLines = bodyLines.slice(0, notesIdx);
  }
  return { body: bodyLines.join('\n').trimEnd(), reviewNotes };
}

/**
 * Extract the question body from a questions/NNN.md file written by
 * renderQuestionFile. Everything between the header and the answer/unanswered
 * marker is the question text.
 */
function parseQuestionFile(raw: string): string {
  const lines = raw.split('\n');
  // lines[0] = '# Question', lines[1] = '', body starts at line 2.
  let bodyLines = lines.length > 2 ? lines.slice(2) : [];
  const endIdx = bodyLines.findIndex(
    (l) => l.startsWith('**Answer:**') || l.startsWith('*Unanswered*')
  );
  if (endIdx !== -1) bodyLines = bodyLines.slice(0, endIdx);
  return bodyLines.join('\n').trimEnd();
}

/**
 * Parse decisions.md into a list of { id, questionId, answer, reason }.
 * Format per entry:
 *   ## {id} (question {questionId})
 *   (blank)
 *   {answer}
 *   (blank)
 *   Reason: {reason}
 */
function parseDecisionsFile(raw: string): Array<{ id: string; questionId: string; answer: string; reason: string }> {
  const entries: Array<{ id: string; questionId: string; answer: string; reason: string }> = [];
  const blocks = raw.split(/\n---\n/);
  for (const block of blocks) {
    const m = block.match(/^##\s+(\S+)\s+\(question\s+(\S+)\)\n\n([\s\S]*?)\n\nReason:\s*(.*)$/m);
    if (m) {
      entries.push({ id: m[1], questionId: m[2], answer: m[3].trim(), reason: m[4].trim() });
    }
  }
  return entries;
}

function renderSpecFile(title: string, body: string): string {
  return `# Spec\n\n## ${title}\n\n${body}\n`;
}

function renderTaskFile(task: Task, body: string, reviewNotes?: string): string {
  const lines = [
    `# Task ${task.id}`,
    '',
    `## ${task.title}`,
    '',
    `Status: ${task.status}`,
    '',
    body,
  ];
  if (reviewNotes) {
    lines.push('', `Review notes: ${reviewNotes}`);
  }
  lines.push('');
  return lines.join('\n');
}

function renderQuestionFile(text: string, answer?: string): string {
  const lines = [`# Question`, '', text];
  if (answer) {
    lines.push('', `**Answer:** ${answer}`);
  } else {
    lines.push('', '*Unanswered*');
  }
  lines.push('');
  return lines.join('\n');
}

function renderReportFile(
  id: string,
  taskId: string,
  summary: string,
  filesChanged: string[],
  testResults: string,
  openIssues: string
): string {
  const lines = [
    `# Report ${id}`,
    '',
    `Task: ${taskId}`,
    '',
    `## Summary`,
    '',
    summary,
    '',
    `## Files changed`,
    '',
    ...filesChanged.map((f) => `- ${f}`),
    '',
    `## Test results`,
    '',
    testResults,
    '',
    `## Open issues`,
    '',
    openIssues,
    '',
  ];
  return lines.join('\n');
}

type ContentWrite = { rel: string; content: string; append?: boolean };

type ReportInfo = { id: string; taskId: string; link: string; text: string };
type InboxItem =
  | { kind: 'question'; id: string; text: string; link: string }
  | {
      kind: 'task_review';
      taskId: string;
      title: string;
      status: TaskStatus;
      link: string;
      report?: ReportInfo;
    };

export class Memory {
  readonly dir: string;
  private statePath: string;
  readonly lock: FileLock;

  constructor(dir: string) {
    this.dir = dir;
    this.statePath = path.join(dir, 'state.json');
    this.lock = new FileLock(dir);
  }

  async init(): Promise<void> {
    await ensureDir(this.dir);
    await ensureDir(path.join(this.dir, 'tasks'));
    await ensureDir(path.join(this.dir, 'questions'));
    await ensureDir(path.join(this.dir, 'reports'));

    const existing = await readJson<State>(this.statePath);
    if (!existing) {
      await atomicWrite(this.statePath, JSON.stringify(EMPTY_STATE, null, 2));
    }
  }

  /**
   * Mutation inside the lock: read fresh state, run `fn` (mutates state and
   * returns content-file writes), then write content files first, commit
   * state.json, then write roadmap.md last. state.json never points to a
   * missing file, and roadmap.md never shows an uncommitted state.
   */
  private async withLock<T>(
    fn: (state: State) => Promise<{ result: T; writes: ContentWrite[] }>
  ): Promise<T> {
    await this.lock.acquire();
    try {
      const state = await this.getStateLocked();
      const { result, writes } = await fn(state);
      // 1. Content files first (each individually atomic).
      for (const w of writes) {
        if (w.append) {
          await fs.promises.appendFile(path.join(this.dir, w.rel), w.content, 'utf8');
        } else {
          await atomicWrite(path.join(this.dir, w.rel), w.content);
        }
      }
      // 2. Commit the source of truth only after content files exist.
      await atomicWrite(this.statePath, JSON.stringify(state, null, 2));
      // 3. Generated file last: never shows an uncommitted state.
      await renderGenerated(this.dir, state.tasks);
      return result;
    } finally {
      this.lock.release();
    }
  }

  private async getStateLocked(): Promise<State> {
    const raw = await fs.promises.readFile(this.statePath, 'utf8');
    return StateSchema.parse(JSON.parse(raw));
  }

  async getState(): Promise<State> {
    const stored = await readJson<State>(this.statePath);
    if (!stored) return EMPTY_STATE;
    return StateSchema.parse(stored);
  }

  private async readTaskBody(task: Task): Promise<{ body: string; reviewNotes: string | undefined }> {
    const raw = await readFileText(this.dir, task.link);
    return parseTaskFile(raw);
  }

  async saveSpec(title: string, body: string): Promise<void> {
    await this.withLock(async (state) => {
      state.spec = { id: 'spec', title, link: 'spec.md' };
      return {
        result: undefined,
        writes: [{ rel: 'spec.md', content: renderSpecFile(title, body) }],
      };
    });
  }

  async sendTask(title: string, body: string): Promise<string> {
    return this.withLock(async (state) => {
      const id = (state.tasks.length + 1).toString();
      const link = taskLink(id);
      state.tasks.push({ id, title, status: 'planned', link });
      return {
        result: id,
        writes: [{ rel: link, content: renderTaskFile({ id, title, status: 'planned', link }, body) }],
      };
    });
  }

  async getTask(
    taskId: string,
    role: 'planner' | 'coder'
  ): Promise<{ task: Task & { body: string }; reviewNotes: string | undefined }> {
    validateId(taskId, 'task');
    return this.withLock(async (state) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`agentroadmap: no such task ${taskId}`);

      const { body, reviewNotes } = await this.readTaskBody(task);

      if (role === 'coder') {
        // Only the coder changes status: planned / changes_requested -> in_progress.
        if (task.status === 'in_progress' || task.status === 'in_review') {
          throw new Error(
            `agentroadmap: task ${taskId} is already ${task.status}`
          );
        }
        if (task.status !== 'planned' && task.status !== 'changes_requested') {
          throw new Error(
            `agentroadmap: cannot start task ${taskId} in status ${task.status}`
          );
        }
        // Only one active task at a time (in_progress / in_review).
        const active = state.tasks.some(
          (t) => t.status === 'in_progress' || t.status === 'in_review'
        );
        if (active) {
          const activeTask = state.tasks.find(
            (t) => t.status === 'in_progress' || t.status === 'in_review'
          );
          throw new Error(
            `agentroadmap: task ${activeTask?.id} is ${activeTask?.status}; finish or review it before starting ${taskId}`
          );
        }
        // A changes_requested task must be resumed before a new planned task starts.
        if (task.status === 'planned') {
          const changesRequested = state.tasks.find(
            (t) => t.status === 'changes_requested'
          );
          if (changesRequested) {
            throw new Error(
              `agentroadmap: task ${changesRequested.id} is changes_requested; resume it before starting a new planned task`
            );
          }
        }
        task.status = 'in_progress';
        return {
          result: { task: { ...task, body }, reviewNotes },
          writes: [{ rel: task.link, content: renderTaskFile(task, body, reviewNotes) }],
        };
      }

      // planner: read-only, no status change.
      return {
        result: { task: { ...task, body }, reviewNotes },
        writes: [],
      };
    });
  }

  async sendReport(
    taskId: string,
    summary: string,
    filesChanged: string[],
    testResults: string,
    openIssues: string
  ): Promise<string> {
    validateId(taskId, 'task');
    return this.withLock(async (state) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`agentroadmap: no such task ${taskId}`);
      if (task.status !== 'in_progress') {
        throw new Error(
          `agentroadmap: cannot send report for task ${taskId} in status ${task.status}; expected in_progress`
        );
      }
      task.status = 'in_review';
      const id = (state.reports.length + 1).toString();
      const link = reportLink(id);
      state.reports.push({ id, taskId, link });
      return {
        result: id,
        writes: [
          {
            rel: link,
            content: renderReportFile(id, taskId, summary, filesChanged, testResults, openIssues),
          },
          { rel: task.link, content: renderTaskFile(task, '') },
        ],
      };
    });
  }

  async reviewReport(
    taskId: string,
    approve: boolean,
    notes?: string
  ): Promise<string> {
    validateId(taskId, 'task');
    return this.withLock(async (state) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`agentroadmap: no such task ${taskId}`);
      if (task.status !== 'in_review') {
        throw new Error(
          `agentroadmap: cannot review task ${taskId} in status ${task.status}; expected in_review`
        );
      }
      if (approve) {
        task.status = 'done';
      } else {
        task.status = 'changes_requested';
      }
      return {
        result: approve ? 'done' : 'changes_requested',
        writes: [
          {
            rel: task.link,
            content: renderTaskFile(task, '', approve ? undefined : notes),
          },
        ],
      };
    });
  }

  async checkInbox(): Promise<InboxItem[]> {
    const state = await this.getState();
    const answeredIds = new Set(state.decisions.map((d) => d.questionId));
    const items: InboxItem[] = [];
    for (const q of state.questions) {
      if (answeredIds.has(q.id)) continue;
      const text = parseQuestionFile(await readFileText(this.dir, q.link));
      items.push({ kind: 'question', id: q.id, text, link: q.link });
    }
    // Tasks in review, each with its latest report so the planner can review.
    for (const t of state.tasks) {
      if (t.status !== 'in_review') continue;
      const reportsForTask = state.reports.filter((r) => r.taskId === t.id);
      const report = reportsForTask[reportsForTask.length - 1]; // latest
      let reportInfo: ReportInfo | undefined;
      if (report) {
        const text = await readFileText(this.dir, report.link);
        reportInfo = { id: report.id, taskId: report.taskId, link: report.link, text };
      }
      items.push({
        kind: 'task_review',
        taskId: t.id,
        title: t.title,
        status: t.status,
        link: t.link,
        report: reportInfo,
      });
    }
    return items;
  }

  async answerQuestion(
    questionId: string,
    answer: string,
    reason: string
  ): Promise<void> {
    validateId(questionId, 'question');
    await this.withLock(async (state) => {
      const q = state.questions.find((q) => q.id === questionId);
      if (!q) throw new Error(`agentroadmap: no such question ${questionId}`);
      if (state.decisions.some((d) => d.questionId === questionId)) {
        throw new Error(`agentroadmap: question ${questionId} already answered`);
      }
      // Read the question text from its .md file (not duplicated in state).
      const text = parseQuestionFile(await readFileText(this.dir, q.link));
      const id = (state.decisions.length + 1).toString();
      state.decisions.push({ id, questionId: q.id, link: 'decisions.md' });
      return {
        result: undefined,
        writes: [
          { rel: questionLink(q.id), content: renderQuestionFile(text, answer) },
          {
            rel: 'decisions.md',
            content: `\n---\n## ${id} (question ${questionId})\n\n${answer}\n\nReason: ${reason}\n`,
            append: true,
          },
        ],
      };
    });
  }

  async askQuestion(text: string): Promise<string> {
    return this.withLock(async (state) => {
      const id = (state.questions.length + 1).toString();
      const link = questionLink(id);
      state.questions.push({ id, link });
      return {
        result: id,
        writes: [{ rel: link, content: renderQuestionFile(text) }],
      };
    });
  }

  async waitForAnswer(questionId: string): Promise<string> {
    validateId(questionId, 'question');
    const deadline = Date.now() + 50_000;
    // Never hold the lock while waiting; poll state.json only.
    while (Date.now() < deadline) {
      const state = await this.getState();
      const decided = state.decisions.some((d) => d.questionId === questionId);
      if (decided) {
        // Read the answer text from the question's .md file. Retry briefly in
        // case the content-file write has not yet landed.
        for (let i = 0; i < 10; i++) {
          const q = state.questions.find((q) => q.id === questionId);
          if (q) {
            try {
              const raw = await fs.promises.readFile(path.join(this.dir, q.link), 'utf8');
              const match = raw.match(/\*\*Answer:\*\*\s*(.*)/);
              if (match) return match[1].trim();
            } catch {
              // File may not be written yet; retry.
            }
          }
          await sleep(100);
        }
        return 'answered';
      }
      await sleep(1000);
    }
    return 'pending';
  }

  async getContext(): Promise<string> {
    const state = await this.getState();
    const lines: string[] = [];
    if (state.spec) {
      lines.push(`Spec: ${state.spec.title} (${state.spec.link})`);
    } else {
      lines.push('Spec: none');
    }
    lines.push(`Tasks: ${state.tasks.length}`);
    const current = state.tasks.find(
      (t) => t.status === 'in_progress' || t.status === 'in_review'
    );
    if (current) {
      lines.push(`Current task: ${current.id} ${current.title} [${current.status}]`);
    } else {
      lines.push('Current task: none');
    }
    const latestReport = state.reports[state.reports.length - 1];
    if (latestReport) {
      lines.push(`Latest report: ${latestReport.id} for task ${latestReport.taskId}`);
    } else {
      lines.push('Latest report: none');
    }
    const recent = state.decisions.slice(-3);
    if (recent.length) {
      const decisionsText = await readFileText(this.dir, 'decisions.md');
      const parsed = parseDecisionsFile(decisionsText);
      const byId = new Map(parsed.map((d) => [d.id, d]));
      lines.push('Recent decisions:');
      for (const d of recent) {
        const p = byId.get(d.id);
        lines.push(`- ${d.id}: question ${d.questionId} -> "${p?.answer ?? ''}" (${p?.reason ?? ''})`);
      }
    } else {
      lines.push('Recent decisions: none');
    }
    const openQuestions = state.questions.filter(
      (q) => !state.decisions.some((d) => d.questionId === q.id)
    );
    if (openQuestions.length) {
      lines.push('Open questions:');
      for (const q of openQuestions.slice(-3)) {
        lines.push(`- Q${q.id}: ${parseQuestionFile(await readFileText(this.dir, q.link))}`);
      }
    } else {
      lines.push('Open questions: none');
    }
    return lines.join('\n');
  }
}
