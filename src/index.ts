#!/usr/bin/env node
import { Command } from 'commander';
import { init } from './commands/init.js';
import { start } from './commands/start.js';
import { stdio } from './commands/stdio.js';
import { status } from './commands/status.js';

const MIN_NODE = '22.19.0';
function parseVersion(v: string): number[] {
  return v.split('.').map((n) => Number(n));
}
function nodeSatisfies(min: string): boolean {
  const cur = parseVersion(process.versions.node);
  const want = parseVersion(min);
  for (let i = 0; i < want.length; i++) {
    if (cur[i] > want[i]) return true;
    if (cur[i] < want[i]) return false;
  }
  return true;
}

if (!nodeSatisfies(MIN_NODE)) {
  console.error(
    `agentroadmap: requires Node.js ${MIN_NODE} or later (found ${process.versions.node}).`
  );
  process.exit(1);
}

const program = new Command();
program
  .name('agentroadmap')
  .version('0.1.0')
  .description(
    'Local MCP mailbox and project memory for planner/coder agent collaboration'
  );

program
  .command('init')
  .description('Create .agentroadmap/ in the project and print connection setup')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => init(opts));

program
  .command('start')
  .description('Run Streamable HTTP on 127.0.0.1: /mcp/planner and /mcp/coder')
  .option('--port <number>', 'Port to listen on (default: 3721)', '3721')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => start(opts));

program
  .command('stdio')
  .description('Run the same tools over stdio (one role per process)')
  .requiredOption('--role <planner|coder>', 'Agent role')
  .requiredOption('--project <path>', 'Project directory')
  .action((opts) => stdio(opts));

program
  .command('status')
  .description('Print a compact project status summary')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => status(opts));

program.parseAsync(process.argv).catch((err: Error) => {
  console.error(`agentroadmap: ${err.message}`);
  process.exit(1);
});
