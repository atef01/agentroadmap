import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cp from 'child_process';
import { Memory } from '../../src/storage/index.js';
import { atomicWrite } from '../../src/storage/atomic.js';
import { Staging } from '../../src/storage/staging.js';
import { confirmGate, contentHash } from '../../src/util/confirm.js';
import { setupPassphrase, verifyPassphrase, MAX_FAILURES } from '../../src/util/gate.js';
import { approve } from '../../src/commands/approve.js';
import { reject } from '../../src/commands/reject.js';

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

describe('Approval gate (requireApproval)', () => {
  function makeProject(): { project: string; mdir: string; stageDir: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-gate-'));
    const project = path.join(root, 'proj');
    fs.mkdirSync(project, { recursive: true });
    const mdir = path.join(project, '.agentroadmap');
    const stageDir = path.join(root, 'stage');
    return { project, mdir, stageDir };
  }

  function cleanup(p: { project: string; stageDir: string }) {
    fs.rmSync(p.project, { recursive: true, force: true });
    fs.rmSync(p.stageDir, { recursive: true, force: true });
  }

  function crit(text: string) { return { text }; }

  it('stages a task outside the project; project contains no pending text', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      const id = await m.sendTask('Secret task', 'do something secret', [crit('c1')]);
      expect(id).toMatch(/^S\d{3}$/);

      // Not in project state.
      const state = await m.getState();
      expect(state.tasks).toEqual([]);
      expect(state.spec).toBeUndefined();

      // No task file written into the project (init creates empty dirs only).
      const tasksDir = path.join(fx.mdir, 'tasks');
      const taskFiles = fs.existsSync(tasksDir)
        ? fs.readdirSync(tasksDir).filter((f) => f.endsWith('.md'))
        : [];
      expect(taskFiles).toEqual([]);
      expect(fs.existsSync(path.join(fx.mdir, 'spec.md'))).toBe(false);

      // Staging lives outside the project (.agentroadmap).
      expect(fx.stageDir).not.toContain(fx.project);
      const items = await Staging.forProject(fx.project, { stageDir: fx.stageDir }).list();
      expect(items).toHaveLength(1);
      expect(items[0].id).toBe(id);
      expect(items[0].status).toBe('pending_approval');

      // Scanning the whole project folder finds no pending text.
      let projectText = '';
      (function scan(dir: string) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) scan(full);
          else projectText += fs.readFileSync(full, 'utf8') + '\n';
        }
      })(fx.project);
      expect(projectText).not.toContain('Secret task');
      expect(projectText).not.toContain('do something secret');
      expect(projectText).not.toContain('pending_approval');
    } finally {
      cleanup(fx);
    }
  });

  it('stages save_spec outside the project', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      await m.saveSpec('Secret spec', 'hidden body');
      const state = await m.getState();
      expect(state.spec).toBeUndefined();
      expect(fs.existsSync(path.join(fx.mdir, 'spec.md'))).toBe(false);
      const items = await Staging.forProject(fx.project, { stageDir: fx.stageDir }).list();
      expect(items[0].type).toBe('spec');
    } finally {
      cleanup(fx);
    }
  });

  it('stages answer_question outside the project', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      await m.askQuestion('Which framework?');
      await m.answerQuestion('1', 'React', 'popular');
      const state = await m.getState();
      expect(state.decisions).toEqual([]);
      const items = await Staging.forProject(fx.project, { stageDir: fx.stageDir }).list();
      expect(items[0].type).toBe('answer');
    } finally {
      cleanup(fx);
    }
  });

  it('stages review_report outside the project', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      await m.sendTask('T1', 'body', [crit('c1')]);
      // With the gate on, sendTask stages; the task is not planned, so sendReport
      // (which requires in_progress) cannot run yet. review_report stages directly.
      await m.reviewReport('1', false, 'needs work');
      const state = await m.getState();
      expect(state.tasks).toEqual([]);
      const items = await Staging.forProject(fx.project, { stageDir: fx.stageDir }).list();
      expect(items.some((i) => i.type === 'review')).toBe(true);
    } finally {
      cleanup(fx);
    }
  });

  it('get_context and roadmap do not contain staged items', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      await m.sendTask('Hidden task', 'hidden body', [crit('c1')]);
      await m.saveSpec('Hidden spec', 'hidden body');
      const context = await m.getContext();
      expect(context).not.toContain('Hidden task');
      expect(context).not.toContain('Hidden spec');
      const roadmapPath = path.join(fx.mdir, 'roadmap.md');
      if (fs.existsSync(roadmapPath)) {
        expect(fs.readFileSync(roadmapPath, 'utf8')).not.toContain('Hidden task');
      }
    } finally {
      cleanup(fx);
    }
  });

  it('approve applies a staged task into the project as planned', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      const stagedId = await m.sendTask('To approve', 'body', [crit('c1')]);
      const staging = Staging.forProject(fx.project, { stageDir: fx.stageDir });
      await staging.init();
      const item = await staging.get(stagedId);
      expect(item).toBeDefined();
      expect(item!.status).toBe('pending_approval');
      // Simulate approve: read staged content, apply to project with ungated memory.
      const p = item!.payload as Record<string, unknown>;
      const plain = new Memory(fx.mdir, { stageDir: fx.stageDir });
      await plain.init();
      await plain.sendTask(p.title as string, p.body as string, p.criteria as Array<{ text: string }>);
      await staging.apply(stagedId);

      const state = await plain.getState();
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks[0].title).toBe('To approve');
      expect(state.tasks[0].status).toBe('planned');
      expect(fs.existsSync(path.join(fx.mdir, 'tasks', '001.md'))).toBe(true);
    } finally {
      cleanup(fx);
    }
  });

  it('reject discards a staged item without touching the project', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { requireApproval: true, stageDir: fx.stageDir });
      await m.init();
      await m.sendTask('To reject', 'body', [crit('c1')]);
      const { Staging } = await import('../../src/storage/staging.js');
      const staging = Staging.forProject(fx.project, { stageDir: fx.stageDir });
      await staging.init();
      const items = await staging.list();
      expect(items).toHaveLength(1);
      await staging.reject(items[0].id);
      const after = await staging.list();
      expect(after).toHaveLength(0);
      const state = await m.getState();
      expect(state.tasks).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });

  it('without requireApproval, behavior is unchanged (task is planned)', async () => {
    const fx = makeProject();
    try {
      const m = new Memory(fx.mdir, { stageDir: fx.stageDir });
      await m.init();
      const id = await m.sendTask('Normal task', 'body', [crit('c1')]);
      expect(id).toBe('1');
      const state = await m.getState();
      expect(state.tasks).toHaveLength(1);
      expect(state.tasks[0].status).toBe('planned');
      expect(fs.existsSync(path.join(fx.mdir, 'tasks', '001.md'))).toBe(true);
      // No staging dir created.
      expect(fs.existsSync(fx.stageDir)).toBe(false);
    } finally {
      cleanup(fx);
    }
  });
});

describe('confirmGate', () => {
  it('refuses when stdin is not a TTY', async () => {
    await expect(
      confirmGate(
        { isTTY: false, write: () => {}, readLine: () => Promise.resolve('') },
        { content: 'x', contentHash: 'h' }
      )
    ).rejects.toThrow(/interactive terminal/);
  });

  async function runConfirmGate(mode: 'match' | 'mismatch') {
    const writes: string[] = [];
    let callCount = 0;
    const io = {
      isTTY: true,
      write: (t: string) => writes.push(t),
      readLine: async () => {
        callCount++;
        const code = writes
          .map((w) => w.match(/Confirmation code: ([A-Z0-9]+)/))
          .find((m) => !!m)?.[1];
        const hash = writes
          .map((w) => w.match(/Content hash \(sha256\): ([a-f0-9]+)/))
          .find((m) => !!m)?.[1];
        if (callCount === 1) {
          return mode === 'match' ? (code ?? '') : 'WRONG-CODE';
        }
        return mode === 'match' ? (hash ?? '') : 'WRONG-HASH';
      },
    };
    const ok = await confirmGate(io, { content: 'hello', contentHash: contentHash('hello') });
    return { ok, writes };
  }

  it('returns true when code and hash match', async () => {
    const { ok } = await runConfirmGate('match');
    expect(ok).toBe(true);
  });

  it('returns false when code or hash mismatch', async () => {
    const { ok } = await runConfirmGate('mismatch');
    expect(ok).toBe(false);
  });
});

describe('Gate passphrase', () => {
  function makeGate(): { stageDir: string; project: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-gate-'));
    const project = path.join(root, 'proj');
    fs.mkdirSync(project, { recursive: true });
    const stageDir = path.join(root, 'stage');
    return { stageDir, project };
  }
  function cleanup(g: { stageDir: string; project: string }) {
    fs.rmSync(g.project, { recursive: true, force: true });
    fs.rmSync(g.stageDir, { recursive: true, force: true });
  }

  it('setup then verify correct passphrase returns true', async () => {
    const g = makeGate();
    try {
      await setupPassphrase(g.stageDir, 's3cr3t-pass');
      expect(await verifyPassphrase(g.stageDir, 's3cr3t-pass')).toBe(true);
    } finally {
      cleanup(g);
    }
  });

  it('verify wrong passphrase counts failures and locks out', async () => {
    const g = makeGate();
    try {
      await setupPassphrase(g.stageDir, 'correct-pass');
      for (let i = 1; i < MAX_FAILURES; i++) {
        await expect(verifyPassphrase(g.stageDir, 'wrong')).rejects.toThrow(
          /incorrect passphrase/
        );
      }
      await expect(verifyPassphrase(g.stageDir, 'wrong')).rejects.toThrow(/locked/);
    } finally {
      cleanup(g);
    }
  });

  it('staging directory is 0700 and staged files are 0600', async () => {
    const g = makeGate();
    try {
      const mdir = path.join(g.project, '.agentroadmap');
      const m = new Memory(mdir, { requireApproval: true, stageDir: g.stageDir });
      await m.init();
      await m.sendTask('T1', 'body', [{ text: 'c1' }]);
      const st = fs.statSync(g.stageDir);
      expect((st.mode & 0o777).toString(8)).toBe('700');
      const staging = Staging.forProject(g.project, { stageDir: g.stageDir });
      await staging.init();
      const items = await staging.list();
      expect(items).toHaveLength(1);
      const fileStat = fs.statSync(path.join(staging.dir, `${items[0].id}.json`));
      expect((fileStat.mode & 0o777).toString(8)).toBe('600');
      const indexStat = fs.statSync(path.join(staging.dir, 'index.json'));
      expect((indexStat.mode & 0o777).toString(8)).toBe('600');
    } finally {
      cleanup(g);
    }
  });

  function fakeTTYIO(passphrase: string) {
    const writes: string[] = [];
    return {
      isTTY: true,
      write: (t: string) => writes.push(t),
      readLine: async () => {
        const last = writes[writes.length - 1] ?? '';
        if (/Gate passphrase:/.test(last)) return passphrase;
        const codeLine = writes.find((w) => /Confirmation code:/.test(w));
        const m = codeLine ? codeLine.match(/Confirmation code: ([A-Z0-9]+)/) : null;
        return m ? m[1] : '';
      },
      close: () => {},
      readPassphrase: async () => passphrase,
    };
  }

  it('stale staged review is rejected with a clear message', async () => {
    const g = makeGate();
    try {
      await setupPassphrase(g.stageDir, 'pass');
      const mdir = path.join(g.project, '.agentroadmap');
      const m = new Memory(mdir, { requireApproval: true, stageDir: g.stageDir });
      await m.init();
      // Stage a review for a task that is not in_review (does not exist).
      const stagedId = await m.reviewReport('1', false, 'needs work');
      const io = fakeTTYIO('pass');
      await expect(
        approve({ id: stagedId, project: g.project, stageDir: g.stageDir }, io, io.readPassphrase)
      ).rejects.toThrow(/stale staged review/);
      const items = await Staging.forProject(g.project, { stageDir: g.stageDir }).list();
      expect(items).toHaveLength(0);
    } finally {
      cleanup(g);
    }
  });

  it('stale staged answer is rejected with a clear message', async () => {
    const g = makeGate();
    try {
      await setupPassphrase(g.stageDir, 'pass');
      const mdir = path.join(g.project, '.agentroadmap');
      // Apply the first answer with an ungated memory so a decision exists.
      const applied = new Memory(mdir, { stageDir: g.stageDir });
      await applied.init();
      await applied.askQuestion('Q?');
      await applied.answerQuestion('1', 'first', 'because');
      // Stage a second answer with the gated memory.
      const gated = new Memory(mdir, { requireApproval: true, stageDir: g.stageDir });
      await gated.init();
      await gated.answerQuestion('1', 'second', 'because');
      const stagedId = (await Staging.forProject(g.project, { stageDir: g.stageDir }).list())[0].id;
      const io = fakeTTYIO('pass');
      await expect(
        approve({ id: stagedId, project: g.project, stageDir: g.stageDir }, io, io.readPassphrase)
      ).rejects.toThrow(/stale staged answer/);
      const items = await Staging.forProject(g.project, { stageDir: g.stageDir }).list();
      expect(items).toHaveLength(0);
    } finally {
      cleanup(g);
    }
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
