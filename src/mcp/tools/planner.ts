import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { Memory } from '../../storage/index.js';

export function registerPlannerTools(server: McpServer, memory: Memory) {
  server.registerTool(
    'save_spec',
    {
      description: 'Save the project spec (title + body). Writes spec.md.',
      inputSchema: z.object({
        title: z.string().describe('Spec title'),
        body: z.string().describe('Spec body in markdown'),
      }),
    },
    async ({ title, body }) => {
      await memory.saveSpec(title, body);
      return { content: [{ type: 'text', text: `Spec saved: ${title}` }] };
    }
  );

  server.registerTool(
    'send_task',
    {
      description: 'Create a new task (status: planned). Planner only.',
      inputSchema: z.object({
        title: z.string().describe('Task title'),
        body: z.string().describe('Task body in markdown'),
      }),
    },
    async ({ title, body }) => {
      const id = await memory.sendTask(title, body);
      return { content: [{ type: 'text', text: `Task ${id} created: ${title}` }] };
    }
  );

  server.registerTool(
    'check_inbox',
    {
      description: 'List unanswered questions waiting for the planner.',
      inputSchema: z.object({}),
    },
    async () => {
      const items = await memory.checkInbox();
      const lines: string[] = [];
      for (const item of items) {
        if (item.kind === 'question') {
          lines.push(`Q${item.id}: ${item.text}`);
        } else {
          lines.push(`T${item.taskId} (in_review): ${item.title}`);
          if (item.report) {
            lines.push(`  report ${item.report.id}: ${item.report.text}`);
          }
        }
      }
      if (lines.length === 0) {
        lines.push('Inbox empty: no unanswered questions or tasks awaiting review.');
      }
      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        structuredContent: { items },
      };
    }
  );

  server.registerTool(
    'answer_question',
    {
      description: 'Answer a coder question and record the decision.',
      inputSchema: z.object({
        questionId: z.string().describe('Question id, e.g. "1"'),
        answer: z.string().describe('The answer'),
        reason: z.string().describe('Reasoning for the answer'),
      }),
    },
    async ({ questionId, answer, reason }) => {
      await memory.answerQuestion(questionId, answer, reason);
      return {
        content: [{ type: 'text', text: `Question ${questionId} answered: ${answer}` }],
      };
    }
  );

  server.registerTool(
    'review_report',
    {
      description: 'Approve or request changes to a coder report.',
      inputSchema: z.object({
        taskId: z.string().describe('Task id, e.g. "1"'),
        approve: z.boolean().describe('true to approve, false to request changes'),
        notes: z
          .string()
          .optional()
          .describe('Notes when requesting changes (required when approve=false)'),
      }),
    },
    async ({ taskId, approve, notes }) => {
      const result = await memory.reviewReport(taskId, approve, notes);
      if (result === 'done') {
        return { content: [{ type: 'text', text: `Task ${taskId} report approved -> done` }] };
      }
      return {
        content: [
          {
            type: 'text',
            text: `Task ${taskId} report needs changes -> changes_requested. Notes: ${notes ?? ''}`,
          },
        ],
      };
    }
  );
}
