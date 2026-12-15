import { describe, it, expect, afterEach } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMcpFactory } from '../../src/mcp/factory.js';
import { Memory } from '../../src/storage/index.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const PLANNER_TOOLS = [
  'get_context',
  'get_task',
  'save_spec',
  'send_task',
  'check_inbox',
  'answer_question',
  'review_report',
];

const CODER_TOOLS = [
  'get_context',
  'get_task',
  'ask_question',
  'wait_for_answer',
  'send_report',
];

function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentroadmap-mcp-test-'));
  return path.join(dir, '.agentroadmap');
}

async function listTools(role: 'planner' | 'coder'): Promise<string[]> {
  const dir = makeDir();
  const memory = new Memory(dir);
  await memory.init();
  const handler = createMcpHandler(createMcpFactory(role, memory));
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url: URL, init?: RequestInit) =>
      handler.fetch(new Request(url.href, init)),
  });
  const client = new Client(
    { name: 'test-harness', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } }
  );
  await client.connect(transport);
  try {
    const result = await client.listTools();
    return result.tools.map((t) => t.name).sort();
  } finally {
    await client.close();
    await handler.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('MCP role-scoped tools', () => {
  it('planner lists only planner + shared tools', async () => {
    const tools = await listTools('planner');
    expect(tools).toEqual(PLANNER_TOOLS.slice().sort());
    for (const t of ['ask_question', 'wait_for_answer', 'send_report']) {
      expect(tools).not.toContain(t);
    }
  });

  it('coder lists only coder + shared tools', async () => {
    const tools = await listTools('coder');
    expect(tools).toEqual(CODER_TOOLS.slice().sort());
    for (const t of ['save_spec', 'send_task', 'check_inbox', 'answer_question', 'review_report']) {
      expect(tools).not.toContain(t);
    }
  });

  it('both roles share get_context and get_task', async () => {
    const planner = await listTools('planner');
    const coder = await listTools('coder');
    expect(planner).toContain('get_context');
    expect(planner).toContain('get_task');
    expect(coder).toContain('get_context');
    expect(coder).toContain('get_task');
  });

  it('planner advertises the check prompt', async () => {
    const dir = makeDir();
    const memory = new Memory(dir);
    await memory.init();
    const handler = createMcpHandler(createMcpFactory('planner', memory));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
      fetch: (url: URL, init?: RequestInit) =>
        handler.fetch(new Request(url.href, init)),
    });
    const client = new Client(
      { name: 'test-harness', version: '1.0.0' },
      { versionNegotiation: { mode: 'auto' } }
    );
    await client.connect(transport);
    try {
      const result = await client.listPrompts();
      expect(result.prompts.map((p) => p.name)).toContain('check');
    } finally {
      await client.close();
      await handler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('planner tool descriptions mention check_inbox and send_task behavior', async () => {
    const dir = makeDir();
    const memory = new Memory(dir);
    await memory.init();
    const handler = createMcpHandler(createMcpFactory('planner', memory));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
      fetch: (url: URL, init?: RequestInit) =>
        handler.fetch(new Request(url.href, init)),
    });
    const client = new Client(
      { name: 'test-harness', version: '1.0.0' },
      { versionNegotiation: { mode: 'auto' } }
    );
    await client.connect(transport);
    try {
      const result = await client.listTools();
      const byName = Object.fromEntries(result.tools.map((t) => [t.name, t]));
      expect(byName.check_inbox.description).toContain('criteria and evidence');
      expect(byName.check_inbox.description).toContain('"check"');
      expect(byName.send_task.description).toContain('at least one acceptance criterion');
    } finally {
      await client.close();
      await handler.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('planner server advertises instructions; coder does not', async () => {
    for (const role of ['planner', 'coder'] as const) {
      const dir = makeDir();
      const memory = new Memory(dir);
      await memory.init();
      const handler = createMcpHandler(createMcpFactory(role, memory));
      const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url: URL, init?: RequestInit) =>
          handler.fetch(new Request(url.href, init)),
      });
      const client = new Client(
        { name: 'test-harness', version: '1.0.0' },
        { versionNegotiation: { mode: 'auto' } }
      );
      await client.connect(transport);
      try {
        const instructions = client.getInstructions();
        if (role === 'planner') {
          expect(typeof instructions).toBe('string');
          expect(instructions!.length).toBeGreaterThan(0);
        } else {
          expect(instructions).toBeUndefined();
        }
      } finally {
        await client.close();
        await handler.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
