import * as fs from 'node:fs';
import * as path from 'node:path';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createMcpFactory } from '../mcp/factory.js';
import { Memory } from '../storage/index.js';

export interface StdioOptions {
  role: string;
  project: string;
  requireApproval?: boolean;
}

export async function stdio(opts: StdioOptions): Promise<void> {
  const role = opts.role as 'planner' | 'coder';
  const project = path.resolve(opts.project);
  const agentDir = path.join(project, '.agentroadmap');

  if (!fs.existsSync(agentDir)) {
    console.error(
      `agentroadmap: .agentroadmap/ not found in ${project}. Run 'agentroadmap init' first.`
    );
    process.exit(1);
  }

  const memory = new Memory(agentDir, { requireApproval: opts.requireApproval ?? false });
  await memory.init();

  // serveStdio writes MCP messages to stdout. All logs go to stderr only so
  // stdout stays a clean MCP channel.
  serveStdio(createMcpFactory(role, memory));
}
