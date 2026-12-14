import { describe, it, expect, afterEach } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMcpFactory } from '../../src/mcp/factory.js';
import { Memory } from '../../src/storage/index.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

function makeDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-e2e-'));
  const agent = path.join(root, '.agentroadmap');
  fs.mkdirSync(path.join(agent, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(agent, 'questions'), { recursive: true });
  fs.mkdirSync(path.join(agent, 'reports'), { recursive: true });
  fs.writeFileSync(
    path.join(agent, 'state.json'),
    JSON.stringify({ tasks: [], questions: [], decisions: [], reports: [] })
  );
  return root;
}

interface Harness {
  planner: Client;
  coder: Client;
  close: () => Promise<void>;
}

async function makeHarness(dir: string): Promise<Harness> {
  const mem = new Memory(dir);
  await mem.init();

  const plannerHandler = createMcpHandler(createMcpFactory('planner', mem));
  const coderHandler = createMcpHandler(createMcpFactory('coder', mem));

  function connect(handler: { fetch: (req: Request) => Promise<Response> }) {
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
      fetch: (url: URL, init?: RequestInit) => handler.fetch(new Request(url.href, init)),
    });
    const client = new Client(
      { name: 'test-harness', version: '1.0.0' },
      { versionNegotiation: { mode: 'auto' } }
    );
    return { client, transport };
  }

  const p = connect(plannerHandler);
  const c = connect(coderHandler);
  await p.client.connect(p.transport);
  await c.client.connect(c.transport);

  return {
    planner: p.client,
    coder: c.client,
    close: async () => {
      await p.client.close();
      await c.client.close();
      await plannerHandler.close();
      await coderHandler.close();
    },
  };
}

function idFrom(text: string, label: string): string {
  const m = text.match(new RegExp(`${label} (\\d+)`));
  if (!m) throw new Error(`could not parse ${label} id from: ${text}`);
  return m[1];
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<any> {
  const result = await client.callTool({ name, arguments: args });
  return result;
}

describe('agentroadmap e2e loop (MCP tools only)', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs) {
      try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    dirs.length = 0;
  });

  it('send_task -> ask_question -> answer_question -> send_report -> request changes -> send_report -> approve', async () => {
    const dir = makeDir();
    dirs.push(dir);
    const { planner, coder, close } = await makeHarness(dir);
    try {
      // 1. Planner sends a task with acceptance criteria in the body.
      const sendTask = await call(planner, 'send_task', {
        title: 'Add login',
        body: 'Acceptance criteria: user can log in; tests pass.',
      });
      const taskId = idFrom(sendTask.content[0].text, 'Task');
      expect(taskId).toBe('1');

      // 2. Coder gets the task: full body + status moves to in_progress.
      const got = await call(coder, 'get_task', { taskId });
      const task = got.structuredContent.task;
      expect(task.status).toBe('in_progress');
      expect(task.body).toContain('Acceptance criteria: user can log in; tests pass.');

      // 3. Coder asks a question.
      const asked = await call(coder, 'ask_question', {
        text: 'Which framework?',
      });
      const questionId = idFrom(asked.content[0].text, 'Question');
      expect(questionId).toBe('1');

      // 4. Planner sees the open question in the inbox with full text.
      const inbox1 = await call(planner, 'check_inbox', {});
      const items1 = inbox1.structuredContent.items;
      const q1 = items1.find((i: any) => i.kind === 'question' && i.id === questionId);
      expect(q1).toBeDefined();
      expect(q1.text).toBe('Which framework?');

      // 5. Planner answers the question.
      await call(planner, 'answer_question', {
        questionId,
        answer: 'React',
        reason: 'Team knows React.',
      });

      // 6. Coder waits for and receives the answer.
      const answer = await call(coder, 'wait_for_answer', { questionId });
      expect(answer.content[0].text).toBe('React');

      // 7. Coder sends a report (task -> in_review).
      const sentReport = await call(coder, 'send_report', {
        taskId,
        summary: 'Implemented login.',
        filesChanged: ['src/auth.ts'],
        testResults: 'all pass',
        openIssues: 'none',
      });
      const reportId = idFrom(sentReport.content[0].text, 'Report');
      expect(reportId).toBe('1');

      // 8. Planner sees the task in review WITH its report in the inbox.
      const inbox2 = await call(planner, 'check_inbox', {});
      const items2 = inbox2.structuredContent.items;
      const review = items2.find(
        (i: any) => i.kind === 'task_review' && i.taskId === taskId
      );
      expect(review).toBeDefined();
      expect(review.report.text).toContain('Implemented login.');
      expect(review.report.text).toContain('src/auth.ts');

      // 9. Planner requests changes (task -> changes_requested).
      const review1 = await call(planner, 'review_report', {
        taskId,
        approve: false,
        notes: 'Missing error handling.',
      });
      expect(review1.content[0].text).toContain('changes_requested');

      // 10. Coder resumes: gets full review notes, status back to in_progress.
      const got2 = await call(coder, 'get_task', { taskId });
      const task2 = got2.structuredContent.task;
      expect(task2.status).toBe('in_progress');
      expect(got2.structuredContent.reviewNotes).toBe('Missing error handling.');

      // 11. Coder sends the report again (new report, task -> in_review).
      const sentReport2 = await call(coder, 'send_report', {
        taskId,
        summary: 'Implemented login with error handling.',
        filesChanged: ['src/auth.ts'],
        testResults: 'all pass',
        openIssues: 'none',
      });
      const reportId2 = idFrom(sentReport2.content[0].text, 'Report');
      expect(reportId2).toBe('2');

      // 12. Planner sees the new report.
      const inbox3 = await call(planner, 'check_inbox', {});
      const items3 = inbox3.structuredContent.items;
      const review2 = items3.find(
        (i: any) => i.kind === 'task_review' && i.taskId === taskId
      );
      expect(review2).toBeDefined();
      expect(review2.report.id).toBe(reportId2);
      expect(review2.report.text).toContain('error handling');

      // 13. Planner approves (task -> done).
      const review3 = await call(planner, 'review_report', {
        taskId,
        approve: true,
      });
      expect(review3.content[0].text).toContain('done');

      // 14. Planner confirms the task is done (read-only; coder cannot mark own
      // work done, and get_task on a done task is coder-rejected).
      const got3 = await call(planner, 'get_task', { taskId });
      const task3 = got3.structuredContent.task;
      expect(task3.status).toBe('done');
    } finally {
      await close();
    }
  });
});
