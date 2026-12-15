import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODER_BLOCK = `
<!-- agentroadmap coder instructions -->
The agentroadmap shared mailbox is active. Follow these rules:

1. Always call \`get_context\` first to understand the project state.
2. Ask questions with \`ask_question\`, never in the terminal.
3. When a task is finished, call \`send_report\` with real test results.
4. Never mark your own work as done; the planner reviews and approves reports.
5. On \`next\`: call \`get_task\` for the next planned task (respecting the
   single-active-task rule: only one task may be in_progress or in_review at a
   time). Start work and move it to in_progress.
6. On \`check\` (planner only): call \`check_inbox\`, answer unanswered questions
   (asking the human for product decisions), and review reports against
   acceptance criteria before approving.
<!-- end agentroadmap coder instructions -->
`;

function appendMarkedBlock(filePath: string, block: string): void {
  let existing = '';
  if (fs.existsSync(filePath)) {
    existing = fs.readFileSync(filePath, 'utf8');
  }
  const startMarker = '<!-- agentroadmap coder instructions -->';
  const endMarker = '<!-- end agentroadmap coder instructions -->';
  const trimmed = block.trim();
  const startIdx = existing.indexOf(startMarker);
  const endIdx = startIdx >= 0 ? existing.indexOf(endMarker, startIdx) : -1;
  let content: string;
  if (startIdx >= 0 && endIdx >= 0) {
    // Replace the existing block in place, leaving surrounding text untouched.
    const end = endIdx + endMarker.length;
    content = existing.slice(0, startIdx) + trimmed + existing.slice(end);
    // Normalize blank lines around the replaced block.
    content = content.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  } else if (existing) {
    content = `${existing.trimEnd()}\n\n${trimmed}\n`;
  } else {
    content = `${trimmed}\n`;
  }
  fs.writeFileSync(filePath, content);
}

export interface InitOptions {
  project?: string;
}

export async function init(opts: InitOptions = {}): Promise<void> {
  const project = path.resolve(opts.project ?? process.cwd());
  const agentDir = path.join(project, '.agentroadmap');
  const nodePath = process.execPath;

  // Create directories (idempotent, keep existing data).
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'questions'), { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'reports'), { recursive: true });

  // state.json: source of truth, never overwritten.
  const statePath = path.join(agentDir, 'state.json');
  if (!fs.existsSync(statePath)) {
    fs.writeFileSync(
      statePath,
      JSON.stringify({ tasks: [], questions: [], decisions: [], reports: [] }, null, 2)
    );
  }

  // Append coder instructions to CLAUDE.md and AGENTS.md (marked block, idempotent).
  appendMarkedBlock(path.join(project, 'CLAUDE.md'), CODER_BLOCK);
  appendMarkedBlock(path.join(project, 'AGENTS.md'), CODER_BLOCK);

  const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js');
  const absBin = bin;

  const mcpEntry = (name: string, role: string) => [
    `    "${name}": {`,
    `      "command": "${nodePath}",`,
    `      "args": ["${absBin}", "stdio", "--role", "${role}", "--project", "${project}"]`,
    `    }`,
  ];

  const lines: string[] = [];
  lines.push(`agentroadmap initialized at ${agentDir}`);
  lines.push(`Node: ${nodePath}`);
  lines.push('');

  lines.push('--- Claude Code (coder, stdio) ---');
  lines.push(`Add to your project's .mcp.json:`);
  lines.push('{');
  lines.push('  "mcpServers": {');
  lines.push(...mcpEntry('agentroadmap-coder', 'coder'));
  lines.push('  }');
  lines.push('}');
  lines.push('');
  lines.push(`Or run: claude mcp add agentroadmap-coder -- "${nodePath}" "${absBin}" stdio --role coder --project "${project}"`);
  lines.push('');

  lines.push('--- Claude Desktop (planner, stdio) ---');
  lines.push('Edit the platform config:');
  lines.push('  Linux:        ~/.config/Claude/claude_desktop_config.json');
  lines.push('  macOS:        ~/Library/Application Support/Claude/claude_desktop_config.json');
  lines.push('  Windows:      %APPDATA%\\\\Claude\\\\claude_desktop_config.json');
  lines.push('');
  lines.push('{');
  lines.push('  "mcpServers": {');
  lines.push(...mcpEntry('agentroadmap-planner', 'planner'));
  lines.push('  }');
  lines.push('}');
  lines.push('Then quit and reopen Claude Desktop so it loads the new server.');
  lines.push('');

  lines.push('--- Codex (planner + coder, stdio) ---');
  lines.push(`Add to ~/.codex/config.toml (or .codex/config.toml in the project):`);
  lines.push('');
  lines.push(`[mcp_servers.agentroadmap-coder]`);
  lines.push(`command = "${nodePath}"`);
  lines.push(`args = ["${absBin}", "stdio", "--role", "coder", "--project", "${project}"]`);
  lines.push('');
  lines.push(`[mcp_servers.agentroadmap-planner]`);
  lines.push(`command = "${nodePath}"`);
  lines.push(`args = ["${absBin}", "stdio", "--role", "planner", "--project", "${project}"]`);
  lines.push('');
  lines.push(`Or run: codex mcp add agentroadmap-coder -- "${nodePath}" "${absBin}" stdio --role coder --project "${project}"`);
  lines.push(`And:    codex mcp add agentroadmap-planner -- "${nodePath}" "${absBin}" stdio --role planner --project "${project}"`);
  lines.push('');

  lines.push('--- Streamable HTTP (both roles) ---');
  lines.push(`agentroadmap start --project "${project}"`);
  lines.push('  -> http://127.0.0.1:3721/mcp/planner  and  /mcp/coder');

  console.log(lines.join('\n'));
}
