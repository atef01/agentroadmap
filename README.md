# agentroadmap
 
A local MCP server that connects a chat agent (the planner) with a CLI coding agent (the coder), so you stop copying prompts, questions and reports between them.
 
> **Status: early development.** The storage layer is built. The MCP tools and CLI commands are in progress, so the app is not usable yet.
 
## The problem
 
You plan a feature in a chat app, paste the prompt into a coding agent, paste its questions back into the chat, then paste its final report back for review. agentroadmap gives both agents a shared mailbox and project memory instead.
 
## How it will work
 
```
Planner (Claude Desktop) ──┐
                           ├── agentroadmap ── .agentroadmap/
Coder (Claude Code) ───────┘
```
 
1. The planner saves the spec and sends a task.
2. The coder picks up the task and builds it.
3. The coder posts questions, and the planner answers them.
4. The coder sends a report.
5. The planner approves it or requests changes.
 
In the first version you still type short commands such as "check" to tell an agent to look at the mailbox. agentroadmap calls no LLM API itself.
 
## Task status
 
```
planned → in_progress → in_review → done
               ↑             ↓
          changes_requested ←┘
```
 
Only one task is active at a time.
 
## Project memory
 
```
.agentroadmap/
  state.json     task and question status
  spec.md        what you are building
  roadmap.md     generated task overview
  decisions.md   decisions and their reasons
  tasks/         one file per task
  questions/     questions and answers
  reports/       coder reports
```
 
A new chat or coding session can continue from these files.
 
## Roadmap
 
- [x] Storage, file locking and status rules
- [ ] MCP tools for planner and coder
- [ ] `init`, `start` and `stdio` commands
- [ ] End-to-end test and setup guide
- [ ] Tunnel and login for web access
 
## Development
 
Requires Node.js 22.19 or later.
 
```bash
npm install
npx vitest run
npx tsc --noEmit
```
 
## Safety
 
The server is designed for local use. Do not expose it to the internet: login is not built yet, and anyone with access could send tasks to your coding agent.
 