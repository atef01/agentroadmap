import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

export function registerCheckPrompt(server: McpServer) {
  server.registerPrompt(
    'check',
    {
      title: 'Planner check',
      description:
        'Planner workflow: answer inbox questions, then review pending reports against acceptance criteria.',
      argsSchema: z.object({}),
    },
    () => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `Planner check workflow:

1. Call \`check_inbox\` to list unanswered questions.
   - For each question, if it is a product decision, ask the human before answering.
   - Otherwise answer from project knowledge and call \`answer_question\` with a reason.

2. Before approving a report (\`review_report\` with approve=true):
   - Compare the report with the task's acceptance criteria.
   - If evidence (test results, files changed) is missing, ask for it instead of approving.
   - Only approve when the report genuinely satisfies the acceptance criteria.
    - If not satisfied, call \`review_report\` with approve=false and specific notes.

3. Writes staged by the planner while the gate is on (send_task, save_spec,
   answer_question, review_report) wait for local approval. Run
   \`agentroadmap pending\` to list them, then \`agentroadmap approve <id>\` or
   \`agentroadmap reject <id>\` to apply or discard them interactively.

Use \`get_context\` for a compact view of spec, tasks, current task, latest report, and recent decisions.`,
          },
        },
      ],
    })
  );
}
