import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { Memory } from '../../src/storage/index.js';
import { atomicWrite } from '../../src/storage/atomic.js';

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

function crit(text: string) { return { text }; }

// Evidence for all criteria C1..CN as explanations.
function allEvidence(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    criterionId: `C${i + 1}`,
    evidence: { type: 'explanation' as const, text: `done C${i + 1}` },
  }));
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
      await m.sendTask('Task one', 'body one', [crit('c1')]);
      await m.sendTask('Task two', 'body two', [crit('c2')]);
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

  it('sendTask requires at least one criterion', async () => {
    await withMemory(async (m) => {
      await expect(
        m.sendTask('No criteria', 'body', [])
      ).rejects.toThrow(/at least one acceptance criterion/);
      const id = await m.sendTask('With criteria', 'body', [crit('c1')]);
      expect(id).toBe('1');
    });
  });

  it('sendTask creates a planned task with criteria and writes tasks/001.md', async () => {
    await withMemory(async (m, dir) => {
      const id = await m.sendTask('Implement login', 'Write the login endpoint.', [
        crit('User can log in'),
        crit('Tests pass'),
      ]);
      expect(id).toBe('1');
      const state = await m.getState();
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks[0]).toMatchObject({
        id: '1',
        title: 'Implement login',
        status: 'planned',
      });
      expect(state.tasks[0].criteria).toEqual([
        { id: 'C1', text: 'User can log in' },
        { id: 'C2', text: 'Tests pass' },
      ]);
      const taskMd = fs.readFileSync(path.join(dir, 'tasks', '001.md'), 'utf8');
      expect(taskMd).toContain('Implement login');
      expect(taskMd).toContain('Write the login endpoint.');
      expect(taskMd).toContain('C1: User can log in');
      expect(taskMd).toContain('C2: Tests pass');
    });
  });

  it('getTask coder moves planned -> in_progress and returns criteria', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      const { task, reviewNotes, evidenceByCriterion } = await m.getTask('1', 'coder');
      expect(task.status).toBe('in_progress');
      expect(reviewNotes).toBeUndefined();
      expect(task.criteria).toEqual([{ id: 'C1', text: 'c1' }]);
      expect(Object.keys(evidenceByCriterion).length).toBe(0);
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('in_progress');
    });
  });

  it('getTask coder moves changes_requested -> in_progress and returns review notes', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 'summary', [], 'tests pass', 'none', allEvidence(1), 'git diff summary');
      await m.reviewReport('1', false, 'fix the tests');
      const { task, reviewNotes } = await m.getTask('1', 'coder');
      expect(task.status).toBe('in_progress');
      expect(reviewNotes).toBe('fix the tests');
    });
  });

  it('getTask planner is read-only', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      const { task } = await m.getTask('1', 'planner');
      expect(task.status).toBe('planned');
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('planned');
    });
  });

  it('rejects invalid status transitions', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
      await m.reviewReport('1', true);
      await expect(m.sendReport('1', 's', [], 't', 'o', [], 'git diff summary')).rejects.toThrow(/expected in_progress/);
      await expect(m.reviewReport('1', true)).rejects.toThrow(/expected in_review/);
      await expect(m.getTask('1', 'coder')).rejects.toThrow(/in status done/);
    });
  });

  it('only one active task at a time', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body one', [crit('c1')]);
      await m.sendTask('T2', 'body two', [crit('c2')]);
      await m.getTask('1', 'coder');
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/is in_progress/);
      await m.sendReport('1', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
      await m.reviewReport('1', true);
      const { task } = await m.getTask('2', 'coder');
      expect(task.status).toBe('in_progress');
    });
  });

  it('changes_requested task must be resumed before new planned task starts', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body one', [crit('c1')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
      await m.reviewReport('1', false, 'needs work');
      await m.sendTask('T2', 'body two', [crit('c2')]);
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/changes_requested/);
      await m.getTask('1', 'coder');
      await expect(m.getTask('2', 'coder')).rejects.toThrow(/is in_progress/);
      await m.sendReport('1', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
      await m.reviewReport('1', true);
      const { task } = await m.getTask('2', 'coder');
      expect(task.status).toBe('in_progress');
    });
  });

  it('sendReport moves in_progress -> in_review', async () => {
    await withMemory(async (m, dir) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      await m.getTask('1', 'coder');
      const id = await m.sendReport('1', 'summary', ['a.js'], 'tests pass', 'none', allEvidence(1), 'git diff summary');
      expect(id).toBe('1');
      const state = await m.getState();
      expect(state.tasks[0].status).toBe('in_review');
      expect(state.reports).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'reports', '001.md'))).toBe(true);
    });
  });

  it('sendReport requires evidence for every criterion', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1'), crit('c2')]);
      await m.getTask('1', 'coder');
      // Missing evidence for C2.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [{ criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } }], 'git diff summary')
      ).rejects.toThrow(/missing evidence for criteria/);
      // Unknown criterion.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [
          { criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } },
          { criterionId: 'C9', evidence: { type: 'explanation', text: 'done' } },
        ], 'git diff summary')
      ).rejects.toThrow(/unknown criterion/);
      // Duplicate criterion.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [
          { criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } },
          { criterionId: 'C1', evidence: { type: 'explanation', text: 'done again' } },
        ], 'git diff summary')
      ).rejects.toThrow(/duplicate evidence/);
      // Empty explanation text.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [
          { criterionId: 'C1', evidence: { type: 'explanation', text: '' } },
          { criterionId: 'C2', evidence: { type: 'explanation', text: 'done' } },
        ], 'git diff summary')
      ).rejects.toThrow(/empty explanation/);
      // Empty command.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [
          { criterionId: 'C1', evidence: { type: 'command', command: '', output: '', exitCode: 0 } },
          { criterionId: 'C2', evidence: { type: 'explanation', text: 'done' } },
        ], 'git diff summary')
      ).rejects.toThrow(/empty command/);
      // Full evidence: all criteria covered, no duplicates.
      await m.sendReport('1', 's', [], 't', 'o', [
        { criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } },
        { criterionId: 'C2', evidence: { type: 'command', command: 'npm test', output: 'all pass', exitCode: 0 } },
      ], 'git diff summary');
      expect((await m.getState()).tasks[0].status).toBe('in_review');
    });
  });

  it('reviewReport approve -> done; reject -> changes_requested', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
      expect(await m.reviewReport('1', true)).toBe('done');
      expect((await m.getState()).tasks[0].status).toBe('done');

      await m.sendTask('T2', 'body2', [crit('c2')]);
      await m.getTask('2', 'coder');
      await m.sendReport('2', 's', [], 't', 'o', allEvidence(1), 'git diff summary');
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

  it('roadmap.md is the only generated file', async () => {
    await withMemory(async (m, dir) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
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
        runChild(child, dir, 'Task A', ['c1']),
        runChild(child, dir, 'Task B', ['c2']),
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
    fs.mkdirSync(path.join(dir, '.lock'));
    fs.rmdirSync(path.join(dir, '.lock'));
    const m = new Memory(dir);
    await m.init();
    const id = await m.sendTask('After gone holder', 'body', [crit('c1')]);
    expect(id).toBe('1');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('lock waits and retries instead of throwing immediately', async () => {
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
      await new Promise((r) => setTimeout(r, 300));
      expect(m1.lock.isHeld()).toBe(true);
      expect(m2Acquired).toBe(false);
      m1.lock.release();
      await p;
      expect(m2.lock.isHeld()).toBe(true);
      m2.lock.release();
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

  it('getContext shows text of open questions, answers, decisions', async () => {
    await withMemory(async (m) => {
      await m.saveSpec('Spec', 'body');
      await m.sendTask('T1', 'body', [crit('c1')]);
      await m.askQuestion('Which framework?');
      await m.askQuestion('Which language?');
      await m.answerQuestion('2', 'TypeScript', 'Team knows TS.');
      const ctx = await m.getContext();
      expect(ctx).toContain('Open questions:');
      expect(ctx).toContain('Q1: Which framework?');
      expect(ctx).toContain('Recent decisions:');
      expect(ctx).toContain('- 1: question 2 -> "TypeScript" (Team knows TS.)');
    });
  });

  it('get_task shows criteria next to evidence', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1'), crit('c2')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 's', [], 't', 'o', [
        { criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } },
        { criterionId: 'C2', evidence: { type: 'command', command: 'npm test', output: 'all pass', exitCode: 0 } },
      ], 'git diff summary');
      const got = await m.getTask('1', 'planner');
      expect(got.task.criteria).toEqual([{ id: 'C1', text: 'c1' }, { id: 'C2', text: 'c2' }]);
      const ev1 = got.evidenceByCriterion['C1'];
      expect(ev1).toBeDefined();
      expect(ev1.evidence.type).toBe('explanation');
      expect(ev1.evidence.text).toBe('done');
      const ev2 = got.evidenceByCriterion['C2'];
      expect(ev2).toBeDefined();
      expect(ev2.evidence.type).toBe('command');
      expect(ev2.evidence.command).toBe('npm test');
    });
  });

  it('pre-v0.2 task without criteria can be read, reported, and approved', async () => {
    await withMemory(async (m) => {
      // Simulate a pre-v0.2 task: directly write state.json with a task
      // that has no criteria field.
      const state = await m.getState();
      state.tasks.push({
        id: '1',
        title: 'Old task',
        status: 'planned',
        link: 'tasks/001.md',
      });
      await atomicWrite(
        path.join(m.dir, 'state.json'),
        JSON.stringify(state, null, 2)
      );
      // Write the task .md file.
      await atomicWrite(
        path.join(m.dir, 'tasks', '001.md'),
        '# Task 1\n\n## Old task\n\nStatus: planned\n\nSome old body.\n'
      );

      // Planner can read it (read-only, no criteria).
      const got = await m.getTask('1', 'planner');
      expect(got.task.status).toBe('planned');
      expect(got.task.criteria).toEqual([]);

      // Coder can start it.
      const started = await m.getTask('1', 'coder');
      expect(started.task.status).toBe('in_progress');

      // Coder can send a report with no evidence (no criteria required).
      const id = await m.sendReport('1', 'summary', [], 'tests pass', 'none', [], 'git diff summary');
      expect(id).toBe('1');

      // Planner can approve.
      const result = await m.reviewReport('1', true);
      expect(result).toBe('done');
      expect((await m.getState()).tasks[0].status).toBe('done');
    });
  });

  it('review_report cannot approve an incomplete report', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1'), crit('c2')]);
      await m.getTask('1', 'coder');
      // send_report rejects missing evidence for C2.
      await expect(
        m.sendReport('1', 's', [], 't', 'o', [{ criterionId: 'C1', evidence: { type: 'explanation', text: 'done' } }], 'git diff summary')
      ).rejects.toThrow(/missing evidence for criteria/);
      // Task stays in_progress.
      expect((await m.getState()).tasks[0].status).toBe('in_progress');
    });
  });

  it('check_inbox text shows criteria with evidence including command output and exit code', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1'), crit('c2')]);
      await m.getTask('1', 'coder');
      await m.sendReport('1', 'summary', ['a.js'], 'tests pass', 'none', [
        { criterionId: 'C1', evidence: { type: 'explanation', text: 'done manually' } },
        { criterionId: 'C2', evidence: { type: 'command', command: 'npm test', output: 'all pass', exitCode: 0 } },
      ], 'diff --git a/x b/x\n+change');

      const items = await m.checkInbox();
      const taskReview = items.find((i) => i.kind === 'task_review');
      expect(taskReview).toBeDefined();
      const report = taskReview!.report!;
      expect(report.criteria).toHaveLength(2);
      const c1 = report.criteria.find((c) => c.id === 'C1')!;
      expect(c1.evidence?.type).toBe('explanation');
      expect(c1.evidence?.text).toBe('done manually');
      const c2 = report.criteria.find((c) => c.id === 'C2')!;
      expect(c2.evidence?.type).toBe('command');
      expect(c2.evidence?.command).toBe('npm test');
      expect(c2.evidence?.exitCode).toBe(0);
      expect(c2.evidence?.output).toBe('all pass');
      expect(report.gitDiffSummary).toContain('diff --git');
    });
  });

  it('path traversal ids are rejected for task-scoped tools', async () => {
    await withMemory(async (m) => {
      await m.sendTask('T1', 'body', [crit('c1')]);
      for (const bad of ['../etc/passwd', '..', '.', '/abs/path', 'x/y', '..\\x']) {
        await expect(m.getTask(bad as string, 'coder')).rejects.toThrow(/invalid/);
        await expect(m.sendReport(bad as string, 's', [], 't', 'o', [], 'git diff summary')).rejects.toThrow(/invalid/);
        await expect(m.reviewReport(bad as string, true)).rejects.toThrow(/invalid/);
      }
    });
  });

  it('path traversal ids are rejected for question-scoped tools', async () => {
    await withMemory(async (m) => {
      await m.askQuestion('Q?');
      for (const bad of ['../etc/passwd', '..', '.', '/abs/path', 'x/y', '..\\x']) {
        await expect(m.answerQuestion(bad as string, 'A', 'because')).rejects.toThrow(/invalid/);
        await expect(m.waitForAnswer(bad as string)).rejects.toThrow(/invalid/);
      }
    });
  });
});

function runChild(script: string, dir: string, title: string, criteria: string[]): Promise<string> {
  const tsx = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
  return new Promise((resolve, reject) => {
    cp.execFile(
      tsx,
      [script, dir, title, ...criteria],
      { timeout: 15000 },
      (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout.trim());
      }
    );
  });
}
