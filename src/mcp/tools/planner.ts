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
      description:
        'Create a new task (status: planned). Requires at least one acceptance criterion. Planner only.',
      inputSchema: z.object({
        title: z.string().describe('Task title'),
        body: z.string().describe('Task body in markdown'),
        criteria: z
          .array(
            z.object({ text: z.string().describe('Acceptance criterion text') })
          )
          .min(1)
          .describe('At least one acceptance criterion'),
      }),
    },
    async ({ title, body, criteria }) => {
      const id = await memory.sendTask(title, body, criteria);
      return {
        content: [{ type: 'text', text: `Task ${id} created: ${title}` }],
      };
    }
  );

  server.registerTool(
    'check_inbox',
    {
      description:
        'List open coder questions and tasks awaiting review, each with its report, criteria and evidence. Call this first when the human says "check". Planner only.',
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
            lines.push(`  report ${item.report.id}:`);
            if (item.report.gitDiffSummary) {
              lines.push(`    git diff: ${item.report.gitDiffSummary}`);
            }
            if (item.report.criteria.length > 0) {
              lines.push('    criteria:');
              for (const c of item.report.criteria) {
                lines.push(`      ${c.id}: ${c.text}`);
                if (c.evidence) {
                  if (c.evidence.type === 'command') {
                    lines.push(
                      `        command: ${c.evidence.command} exitCode: ${c.evidence.exitCode} output: ${c.evidence.output}`
                    );
                  } else {
                    lines.push(
                      `        explanation: ${c.evidence.text}`
                    );
                  }
                } else {
                  lines.push('        evidence: (none yet)');
                }
              }
            }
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
      description:
        'Approve or request changes to a coder report. Approve only when every criterion has convincing evidence. Notes are required when requesting changes.',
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
      if (result.startsWith('S')) {
        return {
          content: [
            {
              type: 'text',
              text: `Task ${taskId} review staged for approval as ${result}. Run 'agentroadmap approve ${result}' to apply.`,
            },
          ],
        };
      }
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
