import * as fs from 'node:fs';
import * as path from 'node:path';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMcpFactory } from '../mcp/factory.js';
import { Memory } from '../storage/index.js';
import { createHttpServer } from '../http.js';

const DEFAULT_PORT = 3721;

export interface StartOptions {
  port?: string;
  project?: string;
  requireApproval?: boolean;
}

export async function start(opts: StartOptions = {}): Promise<void> {
  const port = Number(opts.port ?? DEFAULT_PORT);
  const project = path.resolve(opts.project ?? process.cwd());
  const agentDir = path.join(project, '.agentroadmap');
  const requireApproval = opts.requireApproval ?? false;

  if (!fs.existsSync(agentDir)) {
    console.error(
      `agentroadmap: .agentroadmap/ not found in ${project}. Run 'agentroadmap init' first.`
    );
    process.exit(1);
  }

  const plannerMemory = new Memory(agentDir, { requireApproval });
  const coderMemory = new Memory(agentDir, { requireApproval });
  await plannerMemory.init();
  await coderMemory.init();

  const plannerHandler = createMcpHandler(createMcpFactory('planner', plannerMemory));
  const coderHandler = createMcpHandler(createMcpFactory('coder', coderMemory));

  const server = createHttpServer(plannerHandler, coderHandler, port);

  await new Promise<void>((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => {
      console.error(
        `agentroadmap: Streamable HTTP on http://127.0.0.1:${port}/mcp/{planner,coder}`
      );
      resolve();
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`agentroadmap: port ${port} is already in use`);
        reject(new Error(`port ${port} is already in use`));
      } else {
        reject(err);
      }
    });
  });
}
