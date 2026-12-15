import { McpServer } from '@modelcontextprotocol/server';
import { Memory } from '../storage/index.js';
import { registerSharedTools } from './tools/shared.js';
import { registerPlannerTools } from './tools/planner.js';
import { registerCoderTools } from './tools/coder.js';
import { registerCheckPrompt } from './prompt.js';

export type Role = 'planner' | 'coder';

export function createMcpFactory(role: Role, memory: Memory) {
  return () => {
    const server = new McpServer(
      { name: 'agentroadmap', version: '0.1.0' },
      {
        instructions:
          role === 'planner'
            ? 'You are the planner for agentroadmap. Use check_inbox to list open questions and tasks awaiting review. Answer questions with answer_question (ask the human for product decisions). Review reports with review_report against acceptance criteria before approving. Run this whole workflow with the check MCP prompt, or tell the model "Check agentroadmap". Only one task is active at a time.'
            : undefined,
      }
    );
    registerSharedTools(server, memory, role);
    if (role === 'planner') {
      registerPlannerTools(server, memory);
      registerCheckPrompt(server);
    } else {
      registerCoderTools(server, memory);
    }
    return server;
  };
}
