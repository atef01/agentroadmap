import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { Memory } from '../../storage/index.js';
import type { Role } from '../factory.js';

export function registerSharedTools(server: McpServer, memory: Memory, role: Role) {
  server.registerTool(
    'get_context',
    {
      description:
        'Compact project context: spec, tasks, current task, latest report, recent decisions.',
      inputSchema: z.object({}),
    },
    async () => {
      const context = await memory.getContext();
      return { content: [{ type: 'text', text: context }] };
    }
  );

  server.registerTool(
    'get_task',
    {
      description:
        'Get a task by id. Coder-only: moves planned / changes_requested to in_progress and returns review notes. Planner: read-only.',
      inputSchema: z.object({
        taskId: z.string().describe('Task id, e.g. "1"'),
      }),
    },
    async ({ taskId }) => {
      const { task, reviewNotes } = await memory.getTask(taskId, role);
      const lines = [
        `Task ${task.id}: ${task.title}`,
        `Status: ${task.status}`,
        `Link: ${task.link}`,
      ];
      if (reviewNotes) {
        lines.push(`Review notes: ${reviewNotes}`);
      }
      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        structuredContent: { task, reviewNotes },
      };
    }
  );
}
