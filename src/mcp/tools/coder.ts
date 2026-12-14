import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { Memory } from '../../storage/index.js';

export function registerCoderTools(server: McpServer, memory: Memory) {
  server.registerTool(
    'ask_question',
    {
      description: 'Ask the planner a question. Writes questions/NNN.md.',
      inputSchema: z.object({
        text: z.string().describe('The question to ask'),
      }),
    },
    async ({ text }) => {
      const id = await memory.askQuestion(text);
      return { content: [{ type: 'text', text: `Question ${id} asked: ${text}` }] };
    }
  );

  server.registerTool(
    'wait_for_answer',
    {
      description:
        'Wait up to 50 seconds for a question to be answered. Returns the answer, or "pending" if not answered yet.',
      inputSchema: z.object({
        questionId: z.string().describe('Question id, e.g. "1"'),
      }),
    },
    async ({ questionId }) => {
      const answer = await memory.waitForAnswer(questionId);
      return { content: [{ type: 'text', text: answer }] };
    }
  );

  server.registerTool(
    'send_report',
    {
      description:
        'Send a task report (summary, files changed, test results, open issues). Moves task to in_review.',
      inputSchema: z.object({
        taskId: z.string().describe('Task id, e.g. "1"'),
        summary: z.string().describe('Report summary'),
        filesChanged: z.array(z.string()).describe('List of files changed'),
        testResults: z.string().describe('Test results'),
        openIssues: z.string().describe('Open issues'),
      }),
    },
    async ({ taskId, summary, filesChanged, testResults, openIssues }) => {
      const id = await memory.sendReport(
        taskId,
        summary,
        filesChanged,
        testResults,
        openIssues
      );
      return {
        content: [{ type: 'text', text: `Report ${id} sent for task ${taskId} (in_review)` }],
      };
    }
  );
}
