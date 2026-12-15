![agentroadmap](assets/cover.jpeg)
# agentroadmap
 
A local MCP server that gives a planner (chat agent) and a coder (CLI agent) a shared mailbox and project memory. They exchange specs, tasks, questions, answers and reports without you copying and pasting them. It calls no LLM API.
 
Tried with Claude Desktop as planner and Codex as coder. Early version, local only.
 
```
Planner (Claude Desktop) ──┐
                           ├── .agentroadmap/ in your project
Coder (Codex) ─────────────┘
```
 
## Requirements
 
- Node.js 22.19 or later
- A planner that supports local MCP servers, such as Claude Desktop
- A coder: Codex or Claude Code
 
## Install
 
```bash
git clone https://github.com/atef01/agentroadmap.git
cd agentroadmap
npm install
npm run build
npm link            # makes the agentroadmap command available
```
 
## Quick start
 
### 1. Initialize your project
 
```bash
cd /path/to/your-project
agentroadmap init --project "$PWD"
```
 
This creates `.agentroadmap/` and adds the coder instructions to `AGENTS.md` and `CLAUDE.md`.
 
### 2. Connect the coder
 
Run these from your project folder.
 
Codex:
 
```bash
codex mcp add agentroadmap-coder -- "$(which node)" "$(realpath "$(which agentroadmap)")" stdio --role coder --project "$PWD"
```
 
Claude Code:
 
```bash
claude mcp add agentroadmap-coder -- "$(which node)" "$(realpath "$(which agentroadmap)")" stdio --role coder --project "$PWD"
```
 
### 3. Connect the planner
 
Quit Claude Desktop, then add the planner entry printed by `init` to its config file. Keep any settings already in the file.
 
- Linux: `~/.config/Claude/claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
 
Use full paths to Node and to the CLI, because desktop apps may not see your shell's `PATH`. Reopen the app and ask it to list the agentroadmap tools.
 
### 4. Run your first task

| Who | What you type |
|---|---|
| Planner | Save a spec for a greeting script and send it as a task with acceptance criteria. |
| Coder | `next` — pick up the next planned task. |
| Planner | `check` — answer inbox questions and review pending reports. |

`next` and `check` are short instructions, not new tools. The coder acts on `next` by calling the existing `get_task` tool; the planner acts on `check` by calling the existing `check_inbox`, `answer_question`, and `review_report` tools (also exposed as the `check` MCP prompt). No new `next` tool is added.

If the planner requests changes, tell the coder to `next` again. You still type these short prompts: the server cannot wake an agent by itself.
 
## Task status
 
```
planned → in_progress → in_review → done
               ↑             ↓
          changes_requested ←┘
```
 
Only one task is active at a time.
 
## Tools
 
| Role | Tools |
|---|---|
| Both | `get_context`, `get_task` |
| Planner | `save_spec`, `send_task`, `check_inbox`, `answer_question`, `review_report` |
| Coder | `ask_question`, `wait_for_answer`, `send_report` |
 
`wait_for_answer` waits up to 50 seconds, then returns `pending`. The planner also has a `check` MCP prompt.

Short instructions: the coder acts on `next` via the existing `get_task` tool; the planner acts on `check` via the existing `check_inbox`, `answer_question`, and `review_report` tools (also exposed as the `check` MCP prompt). No new `next` tool is added.

The planner server also sets the MCP `instructions` field so hosts that load it (Claude Code, Codex) brief the model at connect time. Claude Desktop does not surface server `instructions` to the model; instead it exposes the `check` MCP prompt as a slash command when you type `/`. Plain text `check` does nothing there outside a Project — pick the `check` prompt from the menu, or explicitly say "Check agentroadmap".

Reliable setup for Claude Desktop: create a Claude Project and paste the planner instructions below into the project's instructions. Manual test: plain "check" as the first message in a new Claude Desktop chat did nothing; inside a Claude Project with these instructions, plain "check" called `check_inbox` correctly. This gives Claude Desktop the same briefing the MCP `instructions` field gives Claude Code and Codex, so plain `check` and `next` work as the model expects.

```
You are the planner for an agentroadmap project. When I type "check", call check_inbox. Answer open questions (ask me for product decisions), or review any report against each acceptance criterion and its evidence. Approve only if every criterion is proven. If the inbox is empty, say so.
```
 
## Project memory
 
```
.agentroadmap/
  state.json       task status and links
  spec.md          project spec
  roadmap.md       generated task overview
  decisions.md     answers given, with reasons
  tasks/001.md
  questions/001.md
  reports/001.md
```
 
A new chat or coder session can continue from these files.
 
## HTTP mode (optional)
 
```bash
agentroadmap start --project /path/to/your-project --port 3721
```
 
This serves `/mcp/planner` and `/mcp/coder` on `127.0.0.1`. You don't need it for the stdio setup above.

## Status

```bash
agentroadmap status --project /path/to/your-project
```

Prints a compact summary: task counts by status, the current task, open questions, and the latest report. Use it to check where a project stands without opening `.agentroadmap/`.

## Planner approval gate

When the gate is on (`agentroadmap start --require-approval` or stdio `--require-approval`), planner writes that the coder consumes are held outside the project instead of being applied immediately:

- `send_task`, `save_spec`, `answer_question`, `review_report`

Staged items live outside the project folder (never in `.agentroadmap/`), so `get_task`, `get_context`, `roadmap.md` and `decisions.md` do not contain them. Run `agentroadmap pending` to see the full content of each staged item. Then run `agentroadmap approve <id>` or `agentroadmap reject <id>` to apply or discard it interactively.

Both `approve` and `reject` require an interactive TTY and the gate passphrase, which is set once with `agentroadmap gate setup`. The passphrase is stored only as a scrypt hash outside the project (0600); the staging directory is 0700 and staged files are 0600. Approve/reject never accept the passphrase as an argument or environment variable, and never print it. Failed attempts are rate-limited with a delay and a lockout after repeated failures.

The gate is a **guardrail, not a sandbox**: it gates writes at the planner boundary, but the coder should still run with its own approval prompts on and review what it executes. Existing local HTTP and stdio behavior is unchanged without `--require-approval`.

## Safety and limits
 
- Local only. Do not expose the server publicly: there is no login yet.
- The tools run no shell commands and stay inside `.agentroadmap/`.
- HTTP mode binds to `127.0.0.1` and checks `Host` and `Origin` headers.
- No tunneling or web access yet.
 
## Development
 
```bash
npm run build
npm run typecheck
npm test
```
 
## License
 
MIT
 