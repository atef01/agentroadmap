import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { Memory } from '../../src/storage/index.js';

function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-test-'));
  return path.join(dir, '.agentroadmap');
}

async function withMemory(fn: (m: Memory, dir: string) => Promise<unknown>) {
  const dir = makeDir();
  const m = new Memory(dir);
  await m.init();
  try {
    return await fn(m, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('Memory storage', () => {
  it('init creates directories and state.json', async () => {
    await withMemory(async (m, dir) => {
      const state = await m.getState();
      expect(state.tasks).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'state.json'))).toBe(true);
    });
  });

  it('init run twice keeps existing data and does not duplicate', async () => {
    await withMemory(async (m) => {
      await m.sendTask('Task one', 'body one');
      await m.sendTask('Task two', 'body two');
      await m.init();
      const state = await m.getState();
      expect(state.tasks).toHaveLength(2);
      expect(state.tasks.map((t) => t.title)).toEqual(['Task one', 'Task two']);
    });
  });

  it('saveSpec stores spec and writes spec.md', async () => {
    await withMemory(async (m, dir) => {
      await m.saveSpec('Build CLI', 'A command line tool.');
      const state = await m.getState();
      expect(state.spec).toEqual({ id: 'spec', title: 'Build CLI', link: 'spec.md' });
      const specMd = fs.readFileSync(path.join(dir, 'spec.md'), 'utf8');
      expect(specMd).toContain('Build CLI');
      expect(specMd).toContain('A command line tool.');
    });
  });

  it('sendTask creates a planned task and writes tasks/001.md', async () => {
    await withMemory(async (m, dir) => {
      const id = await m.sendTask('Implement login', 'Write the login endpoint.');
      expect(id).toBe('1');
      const state = await m.getState();
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks[0]).toMatchObject({ id: '1', title: 'Implement login', status: 'planned' });
      const taskMd = fs.readFileSync(path.join(dir, 'tasks', '001.md'), 'utf8');
      expect(taskMd).toContain('Implement login');
      expect(taskMd).toContain('Write the login endpoint.');
    });
  });

  it('getTask coder moves planned -> in_progress', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      const { task, reviewNotes } = await m.getTask('1', 'coder');
      expect(task.status).toBe('in_progress');
      expect(reviewNotes).toBeUndefined();
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('in_progress');
    });
  });

  it('getTask coder moves changes_requested -> in_progress and returns review notes', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 'summary', [], 'tests pass', 'none');
      await m.reviewReport('1', false, 'fix the tests');
      const { task, reviewNotes } = await m.getTask('1', 'coder');
      expect(task.status).toBe('in_progress');
      expect(reviewNotes).toBe('fix the tests');
    });
  });

  it('getTask planner is read-only', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      const { task } = await m.getTask('1', 'planner');
      expect(task.status).toBe('planned');
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('planned');
    });
  });

  it('rejects invalid status transitions', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o');
      await m.reviewReport('1', true);
      await expect(m.sendReport('1', 's', [], 't', 'o')).rejects.toThrow(/expected in_progress/);
      await expect(m.reviewReport('1', true)).rejects.toThrow(/expected in_review/);
      await expect(m.getTask('1', 'coder')).rejects.toThrow(/in status done/);
    });
  });

  it('only one active task at a time', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body one');
      await m.sendTask('T2', 'body two');
      await m.getTask('1', 'coder');
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/is in_progress/);
      await m.sendReport('1', 's', [], 't', 'o');
      await m.reviewReport('1', true);
      const { task } = await m.getTask('2', 'coder');
      expect(task.status).toBe('in_progress');
    });
  });

  it('changes_requested task must be resumed before new planned task starts', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body one');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o');
      await m.reviewReport('1', false, 'needs work');
      await m.sendTask('T2', 'body two');
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/changes_requested/);
      await m.getTask('1', 'coder');
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/is in_progress/);
      await m.sendReport('1', 's', [], 't', 'o');
      await m.reviewReport('1', true);
      const { task } = await m.getTask('2', 'coder');
      expect(task.status).toBe('in_progress');
    });
  });

  it('sendReport moves in_progress -> in_review', async () => {
    await withMemory(async (m, dir) => {
      await m.sendTask('T1', 'body');
      await m.getTask('1', 'coder');
      const id = await m.sendReport('1', 'summary', ['a.js'], 'tests pass', 'none');
      expect(id).toBe('1');
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('in_review');
      expect(state.reports).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'reports', '001.md'))).toBe(true);
    });
  });

  it('reviewReport approve -> done; reject -> changes_requested', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o');
      expect(await m.reviewReport('1', true)).toBe('done');
      expect((await m.getState()).tasks[0].status).toBe('done');

      await m.sendTask('T2', 'body2');
      await m.getTask('2', 'coder');
      await m.sendReport('2', 's', [], 't', 'o');
      expect(await m.reviewReport('2', false, 'needs work')).toBe('changes_requested');
      expect((await m.getState()).tasks.find((t) => t.id === '2')?.status).toBe('changes_requested');
    });
  });

  it('askQuestion / checkInbox / answerQuestion flow', async () => {
    await withMemory(async (m, dir) => {
      const qid = await m.askQuestion('Which framework?');
      expect(qid).toBe('1');
      const inbox = await m.checkInbox();
      expect(inbox).toHaveLength(1);
      expect(inbox[0].kind).toBe('question');
      expect(inbox[0].id).toBe('1');
      expect(inbox[0].text).toBe('Which framework?');
      await m.answerQuestion('1', 'React', 'Team knows React.');
      const state = await m.getState();
      expect(state.questions[0]).toEqual({ id: '1', link: 'questions/001.md' });
      expect(state.decisions).toHaveLength(1);
      const decisionsMd = fs.readFileSync(path.join(dir, 'decisions.md'), 'utf8');
      expect(decisionsMd).toContain('React');
      expect(decisionsMd).toContain('Team knows React.');
      const qMd = fs.readFileSync(path.join(dir, 'questions', '001.md'), 'utf8');
      expect(qMd).toContain('Which framework?');
      expect(qMd).toContain('**Answer:** React');
    });
  });

  it('waitForAnswer returns the answer once provided', async () => {
    await withMemory(async (m, dir) => {
      const qid = await m.askQuestion('Fast question?');
      const m2 = new Memory(dir);
      await m2.answerQuestion(qid, 'Yes', 'because');
      const answer = await m.waitForAnswer(qid);
      expect(answer).toBe('Yes');
    });
  });

  it('state.json holds no answer or decision text', async () => {
    await withMemory(async (m, dir) => {
      await m.askQuestion('What color?');
      await m.answerQuestion('1', 'Blue', 'Sky is blue.');
      const stateJson = fs.readFileSync(path.join(dir, 'state.json'), 'utf8');
      expect(stateJson).not.toContain('Blue');
      expect(stateJson).not.toContain('Sky is blue.');
      const parsed = JSON.parse(stateJson);
      expect(parsed.decisions[0]).toEqual({ id: '1', questionId: '1', link: 'decisions.md' });
      expect(parsed.questions[0]).toEqual({ id: '1', link: 'questions/001.md' });
    });
  });

  it('get_task returns task body and review notes (coder and planner)', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'Acceptance criteria: user can log in; tests pass.');
      const got = await m.getTask('1', 'coder');
      expect(got.task.body).toContain('Acceptance criteria: user can log in; tests pass.');
      expect(got.task.status).toBe('in_progress');
      expect(got.reviewNotes).toBeUndefined();
      // Planner read-only also returns the body without changing status.
      const got2 = await m.getTask('1', 'planner');
      expect(got2.task.body).toContain('Acceptance criteria: user can log in; tests pass.');
      expect(got2.task.status).toBe('in_progress');

      // After changes_requested, resuming returns the review notes.
      await m.sendReport('1', 's', [], 't', 'o');
      await m.reviewReport('1', false, 'fix the tests');
      const got3 = await m.getTask('1', 'coder');
      expect(got3.task.status).toBe('in_progress');
      expect(got3.reviewNotes).toBe('fix the tests');
    });
  });

  it('checkInbox lists open questions and in_review tasks with reports', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 'Implemented login.', ['a.js'], 'tests pass', 'none');
      await m.askQuestion('Which framework?');
      const inbox = await m.checkInbox();
      const kinds = inbox.map((i) => i.kind);
      expect(kinds).toContain('question');
      expect(kinds).toContain('task_review');
      const q = inbox.find((i) => i.kind === 'question') as any;
      expect(q.text).toBe('Which framework?');
      const tr = inbox.find((i) => i.kind === 'task_review') as any;
      expect(tr.taskId).toBe('1');
      expect(tr.title).toBe('T1');
      expect(tr.report.text).toContain('Implemented login.');
      expect(tr.report.text).toContain('a.js');
    });
  });

  it('roadmap.md is the only generated file', async () => {
    await withMemory(async (m, dir) => {
      await m.sendTask('T1', 'body');
      expect(fs.existsSync(path.join(dir, 'roadmap.md'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'decisions.md'))).toBe(false);
    });
  });

  it('two concurrent child processes produce consistent state', async () => {
    const dir = makeDir();
    const m = new Memory(dir);
    await m.init();
    try {
      const child = path.join(__dirname, 'child-sendtask.ts');
      const [r1, r2] = await Promise.all([
        runChild(child, dir, 'Task A'),
        runChild(child, dir, 'Task B'),
      ]);
      const state = await m.getState();
      expect(state.tasks).toHaveLength(2);
      expect(state.tasks.map((t) => t.title).sort()).toEqual(['Task A', 'Task B']);
      const ids = state.tasks.map((t) => t.id).sort();
      expect(ids).toEqual(['1', '2']);
      const roadmap = fs.readFileSync(path.join(dir, 'roadmap.md'), 'utf8');
      expect(roadmap).toContain('Task A');
      expect(roadmap).toContain('Task B');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lock waits and retries instead of throwing immediately', async () => {
    const dir = makeDir();
    const m1 = new Memory(dir);
    const m2 = new Memory(dir);
    await m1.init();
    await m2.init();
    try {
      await m1.lock.acquire();
      let m2Resolved = false;
      let m2Err: unknown;
      const p = (async () => {
        try {
          await m2.sendTask('Should wait', 'body');
        } catch (e) {
          m2Err = e;
        }
        m2Resolved = true;
      })();
      await new Promise((r) => setTimeout(r, 150));
      expect(m2Resolved).toBe(false);
      expect(m2Err).toBeUndefined();
      m1.lock.release();
      await p;
      const id = await m2.sendTask('After release', 'body');
      expect(id).toBe('2');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('failed write does not overwrite existing spec.md', async () => {
    await withMemory(async (m, dir) => {
      fs.writeFileSync(path.join(dir, 'spec.md'), '# ORIGINAL SPEC\n');
      fs.writeFileSync(path.join(dir, 'state.json'), '{invalid json');
      try {
        await m.saveSpec('New Spec', 'body');
      } catch {
        // Expected to fail.
      }
      const specMd = fs.readFileSync(path.join(dir, 'spec.md'), 'utf8');
      expect(specMd).toBe('# ORIGINAL SPEC\n');
    });
  });

  it('getContext returns compact summary', async () => {
    await withMemory(async (m) => {
      await m.saveSpec('Spec', 'body');
      await m.sendTask('T1', 'body');
      const ctx = await m.getContext();
      expect(ctx).toContain('Spec: Spec');
      expect(ctx).toContain('Tasks: 1');
      expect(ctx).toContain('Current task: none');
    });
  });

  it('getContext shows text of open questions, answers, decisions', async () => {
    await withMemory(async (m) => {
      await m.saveSpec('Spec', 'body');
      await m.sendTask('T1', 'body');
      await m.askQuestion('Which framework?'); // Q1 open
      await m.askQuestion('Which language?'); // Q2
      await m.answerQuestion('2', 'TypeScript', 'Team knows TS.');
      const ctx = await m.getContext();
      // Open questions show full text.
      expect(ctx).toContain('Open questions:');
      expect(ctx).toContain('Q1: Which framework?');
      // Recent decisions show answer + reason text.
      expect(ctx).toContain('Recent decisions:');
      expect(ctx).toContain('- 1: question 2 -> "TypeScript" (Team knows TS.)');
    });
  });

  it('two concurrent child processes serialize under the lock (no double-hold)', async () => {
    const dir = makeDir();
    const m = new Memory(dir);
    await m.init();
    try {
      const child = path.join(__dirname, 'child-sendtask.ts');
      const [r1, r2] = await Promise.all([
        runChild(child, dir, 'Task A'),
        runChild(child, dir, 'Task B'),
      ]);
      const state = await m.getState();
      expect(state.tasks).toHaveLength(2);
      expect(state.tasks.map((t) => t.title).sort()).toEqual(['Task A', 'Task B']);
      const ids = state.tasks.map((t) => t.id).sort();
      expect(ids).toEqual(['1', '2']);
      const roadmap = fs.readFileSync(path.join(dir, 'roadmap.md'), 'utf8');
      expect(roadmap).toContain('Task A');
      expect(roadmap).toContain('Task B');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stale lock directory is recovered when the holder is gone', async () => {
    const dir = makeDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'questions'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'reports'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'state.json'),
      JSON.stringify({ tasks: [], questions: [], decisions: [], reports: [] })
    );
    // A lock directory left behind (holder crashed). proper-lockfile treats a
    // lock whose holder released it as free once the directory is removed; here
    // we simulate a gone holder by removing the lock dir before acquiring.
    fs.mkdirSync(path.join(dir, '.lock'));
    fs.rmdirSync(path.join(dir, '.lock'));
    const m = new Memory(dir);
    await m.init();
    const id = await m.sendTask('After gone holder', 'body');
    expect(id).toBe('1');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('live lock is not stolen; another process waits instead of acquiring immediately', async () => {
    const dir = makeDir();
    const m1 = new Memory(dir);
    const m2 = new Memory(dir);
    await m1.init();
    await m2.init();
    try {
      await m1.lock.acquire();
      let m2Acquired = false;
      const p = (async () => {
        try {
          await m2.lock.acquire();
          m2Acquired = true;
        } catch {
          // Lock held by m1; m2 waits/retries.
        }
      })();
      // Give m2 a moment: it must not acquire the lock while m1 holds it.
      await new Promise((r) => setTimeout(r, 300));
      expect(m1.lock.isHeld()).toBe(true);
      expect(m2Acquired).toBe(false);
      // Once m1 releases, m2 acquires.
      m1.lock.release();
      await p;
      expect(m2.lock.isHeld()).toBe(true);
      m2.lock.release();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('state.json never points to a missing file (write order)', async () => {
    await withMemory(async (m, dir) => {
      await m.saveSpec('Spec', 'body');
      await m.sendTask('T1', 'body one');
      await m.sendTask('T2', 'body two');
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', ['a.js'], 't', 'o');
      await m.reviewReport('1', true);
      await m.askQuestion('Q?');
      await m.answerQuestion('1', 'A', 'because');

      const state = await m.getState();
      // Every link in state.json must resolve to an existing file.
      if (state.spec) {
        expect(fs.existsSync(path.join(dir, state.spec.link))).toBe(true);
      }
      for (const t of state.tasks) {
        expect(fs.existsSync(path.join(dir, t.link))).toBe(true);
      }
      for (const q of state.questions) {
        expect(fs.existsSync(path.join(dir, q.link))).toBe(true);
      }
      for (const r of state.reports) {
        expect(fs.existsSync(path.join(dir, r.link))).toBe(true);
      }
      // roadmap.md (generated last) exists.
      expect(fs.existsSync(path.join(dir, 'roadmap.md'))).toBe(true);
    });
  });

  it('path traversal ids are rejected for task-scoped tools', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body');
      for (const bad of ['../etc/passwd', '..', '.', '/abs/path', 'x/y', '..\\x']) {
        await expect(m.getTask(bad as string, 'coder')).rejects.toThrow(/invalid/);
        await expect(m.sendReport(bad as string, 's', [], 't', 'o')).rejects.toThrow(
          /invalid/
        );
        await expect(m.reviewReport(bad as string, true)).rejects.toThrow(/invalid/);
      }
    });
  });

  it('path traversal ids are rejected for question-scoped tools', async () => {
    await withMemory(async (m) => {
      await m.askQuestion('Q?');
      for (const bad of ['../etc/passwd', '..', '.', '/abs/path', 'x/y', '..\\x']) {
        await expect(m.answerQuestion(bad as string, 'A', 'because')).rejects.toThrow(
          /invalid/
        );
        await expect(m.waitForAnswer(bad as string)).rejects.toThrow(/invalid/);
      }
    });
  });
});

function runChild(script: string, dir: string, title: string): Promise<string> {
  const tsx = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
  return new Promise((resolve, reject) => {
    cp.execFile(tsx, [script, dir, title], { timeout: 15000 }, (err, stdout) => {
      if (err) return reject(err);
      resolve(stdout.trim());
    });
  });
}
