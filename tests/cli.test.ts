import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import http from 'node:http';
import { init } from '../src/commands/init.js';
import { status } from '../src/commands/status.js';

const BIN = path.join(process.cwd(), 'dist', 'index.js');

const dirs: string[] = [];
const procs: cp.ChildProcess[] = [];

function makeProjectDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-cli-test-'));
  dirs.push(root);
  const agent = path.join(root, '.agentroadmap');
  fs.mkdirSync(path.join(agent, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(agent, 'questions'), { recursive: true });
  fs.mkdirSync(path.join(agent, 'reports'), { recursive: true });
  fs.writeFileSync(
    path.join(agent, 'state.json'),
    JSON.stringify({ tasks: [], questions: [], decisions: [], reports: [] })
  );
  return root;
}

function postJson(
  port: number,
  pathName: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: pathName,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body: data }));
      }
    );
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

function startServer(port: number, project: string): cp.ChildProcess {
  return cp.spawn(process.execPath, [BIN, 'start', '--port', String(port), '--project', project], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function waitForServer(port: number, ms = 10000): Promise<void> {
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      http
        .get(
          {
            hostname: '127.0.0.1',
            port,
            path: '/mcp/planner',
            headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` },
          },
          () => resolve()
        )
        .on('error', () => {
          if (Date.now() >= deadline) reject(new Error('server did not start'));
          else setTimeout(tryOnce, 100);
        });
    };
    tryOnce();
  });
}

beforeAll(() => {
  // Ensure dist is built.
  if (!fs.existsSync(BIN)) {
    throw new Error('dist/index.js not found; run `npm run build` first');
  }
});

afterEach(() => {
  for (const p of procs) {
    try { p.kill('SIGTERM'); } catch { /* ignore */ }
  }
  procs.length = 0;
  for (const d of dirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  dirs.length = 0;
});

describe('CLI as child process', () => {
  it('start launches the HTTP server on 127.0.0.1', async () => {
    const project = makeProjectDir();
    const port = 3741;
    const p = startServer(port, project);
    procs.push(p);
    await waitForServer(port);
    await new Promise((r) => setTimeout(r, 300));
    // Server accepted connections (no error thrown above).
    expect(true).toBe(true);
  });

  it('rejects invalid Host header', async () => {
    const project = makeProjectDir();
    const port = 3742;
    const p = startServer(port, project);
    procs.push(p);
    await waitForServer(port);
    const res = await postJson(port, '/mcp/planner', {}, { Host: 'evil.com', Origin: `http://127.0.0.1:${port}` });
    expect(res.statusCode).toBe(403);
  });

  it('rejects invalid Origin header', async () => {
    const project = makeProjectDir();
    const port = 3743;
    const p = startServer(port, project);
    procs.push(p);
    await waitForServer(port);
    const res = await postJson(port, '/mcp/planner', {}, { Host: `127.0.0.1:${port}`, Origin: 'http://evil.com' });
    expect(res.statusCode).toBe(403);
  });

  it('rejects missing Origin header', async () => {
    const project = makeProjectDir();
    const port = 3744;
    const p = startServer(port, project);
    procs.push(p);
    await waitForServer(port);
    const res = await postJson(port, '/mcp/planner', {}, { Host: `127.0.0.1:${port}` });
    expect(res.statusCode).toBe(403);
  });

  it('stdio tool call returns planner tools only', async () => {
    const project = makeProjectDir();
    const p = cp.spawn(process.execPath, [BIN, 'stdio', '--role', 'planner', '--project', project], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    procs.push(p);

    const initMsg = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    }) + '\n';
    const listMsg = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n';

    let stdout = '';
    p.stdout?.on('data', (d) => (stdout += d.toString()));
    p.stdin?.write(initMsg);
    p.stdin?.write(listMsg);
    p.stdin?.end();

    await new Promise((r) => setTimeout(r, 1500));
    const lines = stdout.trim().split('\n').filter(Boolean);
    const tools = JSON.parse(lines[1]).result.tools as { name: string }[];
    const names = tools.map((t) => t.name);
    expect(names).toContain('get_context');
    expect(names).toContain('send_task');
    expect(names).not.toContain('ask_question');
    expect(names).not.toContain('send_report');
  });

  it('init prints Node path, Codex setup, Claude Code and Claude Desktop', async () => {
    const project = makeProjectDir();
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (msg: string) => logs.push(msg);
    try {
      await init({ project });
    } finally {
      console.log = origLog;
    }
    const output = logs.join('\n');
    expect(output).toContain(`Node: ${process.execPath}`);
    expect(output).toContain('--- Codex (planner + coder, stdio) ---');
    expect(output).toContain('--- Claude Code (coder, stdio) ---');
    expect(output).toContain('--- Claude Desktop (planner, stdio) ---');
    // Codex writes a TOML config.toml entry (not JSON) plus a CLI command.
    expect(output).toContain('[mcp_servers.agentroadmap-coder]');
    expect(output).toContain(`command = "${process.execPath}"`);
    expect(output).toContain(`codex mcp add agentroadmap-coder -- "${process.execPath}"`);
    // Claude Code / Desktop use JSON mcpServers entries.
    expect(output).toContain(`"command": "${process.execPath}"`);
  });

  it('init AGENTS.md block includes next and check instructions', async () => {
    const project = makeProjectDir();
    await init({ project });
    const agentsMd = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    expect(agentsMd).toContain('agentroadmap coder instructions');
    expect(agentsMd).toContain('On `next`:');
    expect(agentsMd).toContain('get_task');
    expect(agentsMd).toContain('single-active-task');
    expect(agentsMd).toContain('On `check`');
    expect(agentsMd).toContain('check_inbox');
  });

  it('init AGENTS.md block is idempotent (no duplication)', async () => {
    const project = makeProjectDir();
    await init({ project });
    await init({ project });
    const agentsMd = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    const startMarker = '<!-- agentroadmap coder instructions -->';
    const endMarker = '<!-- end agentroadmap coder instructions -->';
    expect((agentsMd.match(new RegExp(startMarker, 'g')) || []).length).toBe(1);
    expect((agentsMd.match(new RegExp(endMarker, 'g')) || []).length).toBe(1);
  });

  it('init AGENTS.md block updates existing block without touching other text', async () => {
    const project = makeProjectDir();
    // Pre-existing AGENTS.md with custom text and an OLD block (no next/check).
    const oldBlock = `
<!-- agentroadmap coder instructions -->
The agentroadmap shared mailbox is active. Follow these rules:

1. Always call \`get_context\` first to understand the project state.
<!-- end agentroadmap coder instructions -->
`;
    fs.writeFileSync(
      path.join(project, 'AGENTS.md'),
      '# My Project\n\nCustom notes here.\n' + oldBlock
    );
    await init({ project });
    const agentsMd = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    expect(agentsMd).toContain('# My Project');
    expect(agentsMd).toContain('Custom notes here.');
    expect(agentsMd).toContain('On `next`:');
    expect(agentsMd).toContain('get_task');
    expect(agentsMd).toContain('On `check`');
    expect(agentsMd).toContain('check_inbox');
    // Old block replaced, not duplicated.
    const startMarker = '<!-- agentroadmap coder instructions -->';
    expect((agentsMd.match(new RegExp(startMarker, 'g')) || []).length).toBe(1);
  });

  it('status prints a compact summary for an initialized project', async () => {
    const project = makeProjectDir();
    await init({ project });
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (msg: string) => logs.push(msg);
    try {
      await status({ project });
    } finally {
      console.log = origLog;
    }
    const output = logs.join('\n');
    expect(output).toContain(`agentroadmap status for ${project}`);
    expect(output).toContain('Tasks: 0');
    expect(output).toContain('Current task: none');
    expect(output).toContain('Open questions: 0');
    expect(output).toContain('Latest report: none');
  });

  it('status shows tasks, current task, open questions, and latest report', async () => {
    const project = makeProjectDir();
    await init({ project });
    const { Memory } = await import('../src/storage/index.js');
    const mem = new Memory(path.join(project, '.agentroadmap'));
    await mem.init();
    await mem.sendTask('Add login', 'Implement login.', [{ text: 'User can log in' }]);
    await mem.sendTask('Build API', 'Build the API.', [{ text: 'Endpoint works' }]);
    await mem.getTask('1', 'coder');
    await mem.askQuestion('Which framework?');

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (msg: string) => logs.push(msg);
    try {
      await status({ project });
    } finally {
      console.log = origLog;
    }
    const output = logs.join('\n');
    expect(output).toContain('Tasks: 2');
    expect(output).toContain('planned: 1');
    expect(output).toContain('in_progress: 1');
    expect(output).toContain('Current task: 1 Add login [in_progress]');
    expect(output).toContain('Open questions: 1');
    expect(output).toContain('Q1');
    expect(output).toContain('Latest report: none');
  });

  it('status errors when .agentroadmap is missing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-status-missing-'));
    dirs.push(root);
    // No .agentroadmap/ at all.
    let threw = false;
    try {
      await status({ project: root });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  });
});
