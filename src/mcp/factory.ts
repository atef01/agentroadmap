import { McpServer } from '@modelcontextprotocol/server';
import { Memory } from '../storage/index.js';
import { registerSharedTools } from './tools/shared.js';
import { registerPlannerTools } from './tools/planner.js';
import { registerCoderTools } from './tools/coder.js';
import { registerCheckPrompt } from './prompt.js';

export type Role = 'planner' | 'coder';

export function createMcpFactory(role: Role, memory: Memory) {
  return () => {
    const server = new McpServer({ name: 'agentroadmap', version: '0.1.0' });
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
