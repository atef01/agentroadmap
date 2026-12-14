# agentroadmap

Local MCP mailbox and project memory so a planner (chat agent) and a coder
(CLI agent) exchange specs, tasks, questions, answers, decisions and reports
directly — no copy-paste between them. It calls no LLM API.

## Stack

- TypeScript (strict, ESM), Node.js 22.19+
- MCP TypeScript SDK v2 (`@modelcontextprotocol/server` + `@modelcontextprotocol/node`)
- Zod 4, Commander, Vitest

## Install

```bash
npm install
npm run build
```

The built CLI is at `dist/index.js` and exposed as `agentroadmap` via the
`bin` field (runs with plain `node`, no `tsx` needed).

## Commands

### `agentroadmap init --project <path>`

Create `.agentroadmap/` in the project, write the initial `state.json`
(source of truth), and append the coder instructions to `CLAUDE.md` and
`AGENTS.md` (a marked block, never overwrites, safe to run twice).

Prints ready-to-copy setup for Claude Code and Claude Desktop.

### `agentroadmap start --port <n> --project <path>`

Run Streamable HTTP on `127.0.0.1` with two endpoints:

- `http://127.0.0.1:<port>/mcp/planner`
- `http://127.0.0.1:<port>/mcp/coder`

Default port: `3721`. Binds to `127.0.0.1` only and validates `Host` and
`Origin` headers. Errors clearly if the port is in use or
`.agentroadmap/` is missing.

### `agentroadmap stdio --role planner|coder --project <path>`

Run the same tools over stdio (one role per process). Writes nothing to
stdout except MCP messages; logs go to stderr only.

## Memory layout (in the user's project)

```
.agentroadmap/
  state.json        # source of truth: ids, statuses, links only
  spec.md           # project spec
  roadmap.md        # generated from state (tasks table)
  decisions.md      # generated from state (answers + reasons)
  tasks/001.md      # task body + status
  questions/001.md  # question body + answer
  reports/001.md    # report body
```

A new chat or coder session can continue from these files alone.

## Tools

**Both roles:** `get_context`, `get_task`

**Planner only:** `save_spec`, `send_task`, `check_inbox`,
`answer_question`, `review_report` (approve / request-changes with notes)

**Coder only:** `ask_question`, `wait_for_answer` (max 50s, then "pending"),
`send_report` (summary, files changed, test results, open issues)

**Planner prompt:** `check` — check inbox, answer product decisions (ask the
human), review reports against acceptance criteria before approving.

Task status: `planned -> in_progress -> in_review -> done`, or
`changes_requested -> in_progress`. Invalid transitions are rejected with a
clear error. Only one active task at a time.

## Safety

- Bound to `127.0.0.1` only; `Host` and `Origin` headers validated.
- No tool runs shell commands or reads/writes outside `.agentroadmap/`.
- Cross-process file lock (`proper-lockfile`) with stale-lock recovery; lock
  never held while `wait_for_answer` waits.
- IDs validated to block path traversal; content files written before
  `state.json`, `roadmap.md` written last, so state never points to a missing
  file.

## Connecting the agents

Run `agentroadmap init --project <your-project>` to print the exact config.

### Claude Code (coder, stdio)

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "agentroadmap-coder": {
      "command": "node",
      "args": ["/abs/path/to/agentroadmap/dist/index.js", "stdio", "--role", "coder", "--project", "/abs/path/to/your-project"]
    }
  }
}
```

Or: `claude mcp add agentroadmap-coder -- node "/abs/path/to/agentroadmap/dist/index.js" stdio --role coder --project "/abs/path/to/your-project"`

### Claude Desktop (planner, stdio)

Edit `claude_desktop_config.json`:

- Linux: `~/.config/Claude/claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "agentroadmap-planner": {
      "command": "node",
      "args": ["/abs/path/to/agentroadmap/dist/index.js", "stdio", "--role", "planner", "--project", "/abs/path/to/your-project"]
    }
  }
}
```

Then quit and reopen Claude Desktop.

## Development

```bash
npm run build     # compile TypeScript
npm run typecheck # tsc --noEmit
npm test          # vitest run
```

## Scope

Phase 1 only. No tunneling, OAuth, or web access. The server must never be
exposed publicly before login exists (phase 2).
