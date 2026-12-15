#!/usr/bin/env node
import { Command } from 'commander';
import { init } from './commands/init.js';
import { start } from './commands/start.js';
import { stdio } from './commands/stdio.js';
import { status } from './commands/status.js';
import { pending } from './commands/pending.js';
import { approve } from './commands/approve.js';
import { reject } from './commands/reject.js';
import { gateSetup } from './commands/gate.js';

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
  .option('--require-approval', 'Gate planner writes behind local approve/reject')
  .action((opts) => start(opts));

program
  .command('stdio')
  .description('Run the same tools over stdio (one role per process)')
  .requiredOption('--role <planner|coder>', 'Agent role')
  .requiredOption('--project <path>', 'Project directory')
  .option('--require-approval', 'Gate planner writes behind local approve/reject')
  .action((opts) => stdio(opts));

program
  .command('status')
  .description('Print a compact project status summary')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => status(opts));

program
  .command('pending')
  .description('List staged items awaiting local approval (with full content)')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => pending(opts));

program
  .command('approve <id>')
  .description('Approve a staged item (interactive TTY: confirmation code + content hash)')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => approve(opts));

program
  .command('reject <id>')
  .description('Reject a staged item (interactive TTY: passphrase + confirmation code)')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => reject(opts));

const gate = program
  .command('gate')
  .description('Gate passphrase management (setup passphrase for approve/reject)');
gate
  .command('setup')
  .description('Set the gate passphrase (stored as scrypt hash outside the project)')
  .option('--project <path>', 'Project directory (default: cwd)')
  .action((opts) => gateSetup(opts));

program.parseAsync(process.argv).catch((err: Error) => {
  console.error(`agentroadmap: ${err.message}`);
  process.exit(1);
});
