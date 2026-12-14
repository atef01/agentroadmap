#!/usr/bin/env node
import { Command } from 'commander';
import { init } from './commands/init.js';
import { start } from './commands/start.js';
import { stdio } from './commands/stdio.js';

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

program.parseAsync(process.argv).catch((err: Error) => {
  console.error(`agentroadmap: ${err.message}`);
  process.exit(1);
});
