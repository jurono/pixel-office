# 🏢 Pixel Office

A Gather-style pixel-art virtual office that visualizes your **live AI coding agents**
as little characters working at their desks — in real time, from your actual
sessions. Supports **Claude Code** and **OpenAI Codex CLI** side by side.

Each session becomes a person who walks in, sits down, and animates by what the
agent is *actually doing* — typing code, reading files, running commands,
researching the web, spawning sub-agents, or waiting for you.

> It reads transcripts locally (`~/.claude/projects` and `~/.codex/sessions`).
> Nothing is sent anywhere — the server and UI run entirely on your machine.
> **Zero dependencies, zero build step.**

---

## Run it

### Standalone (any browser)
```bash
node server/index.js
```
…or double-click **`start.bat`** (Windows). Opens at **http://localhost:4317**.
Requires Node 18+. No `npm install`.

### VS Code / Cursor / Windsurf extension
```bash
node scripts/sync-extension.js          # copy UI + parsers into extension/
cd extension && npx @vscode/vsce package --no-dependencies
code --install-extension pixel-office-*.vsix --force   # reload, then status-bar 🏢 Pixel Office
```
A prebuilt `.vsix` is attached to the latest [Release](../../releases). Dev run: open
`extension/` in VS Code and press **F5**.

Open a Claude Code or Codex terminal in any project and watch an agent walk in.

---

## What you'll see

- **Pods** (desk clusters) = projects, grouped by working directory — so a Claude
  session and a Codex session in the **same folder share a pod** (working together).
- **Team colors:** 🔵 Claude · 🟢 Codex (name + chip + shirt + chest badge). A
  green dashed **collaboration link** connects agents in the same pod.
- **Sandbox office:** walls, a door, a coffee corner, lounge sofa, meeting room,
  server room, plants. Characters take coffee breaks, gather in the meeting room
  when delegating, stand up and raise a red **!** when they need you, and chat 💬
  when idling near each other.
- **Live usage:** a context-fill bar (green→amber→red) + estimated cost under each
  character, and a `Σ tokens · ~$cost` total in the header.

| Bubble | Activity | From |
|---|---|---|
| 🟢 Coding | editing a file | Write/Edit · apply_patch |
| 🔵 Reading | reading/searching | Read/Grep/Glob |
| 🟩 Terminal | running a command | Bash/PowerShell · exec |
| 🟡 Researching | web search/fetch | WebSearch/WebFetch |
| 🟣 Delegating | spawning sub-agents | Task/Workflow |
| 🔴 Needs you | waiting for input | AskUserQuestion |
| ⚪ Thinking / ⚫ Idle | reasoning / turn ended | — |

Controls: scroll = zoom · drag = pan · double-click = fit.

---

## More

- 🎨 **RPG art from ChatGPT** — drop in generated sprite sheets to replace the
  procedural pixel art. See **[ASSETS.md](ASSETS.md)**.
- 🤝 **Codex ⇄ Claude bridge** — let the two CLIs consult / talk to each other.
  See **[bridge/README.md](bridge/README.md)**.

## Project layout
```
server/      zero-dep Node server (HTTP + SSE + fs.watch) + parsers
  parser.js  Claude Code transcripts        codex.js  Codex CLI rollouts
public/      the web UI (canvas pixel renderer, ES modules)
  assets/    optional image sprites (see ASSETS.md)
extension/   VS Code extension (reuses public/ via scripts/sync-extension.js)
bridge/      Codex ⇄ Claude wrappers + capped relay
scripts/     sync-extension.js · gen-assets-manifest.js
```

## Configuration (env)
| Var | Default | Meaning |
|---|---|---|
| `PIXEL_PORT` | `4317` | HTTP port |
| `PIXEL_PROJECTS` | `~/.claude/projects` | Claude transcripts dir |
| `PIXEL_CODEX` | `~/.codex/sessions` | Codex rollouts dir |
| `PIXEL_COCO` | `~/ai-stuff/coco` | Coco launcher workspace (absolute path) |
| `PIXEL_WINDOW_HOURS` | `12` | only show sessions active within this window |

Visual/behaviour tuning lives in `public/js/config.js`.

## Privacy
Runs 100% locally. The office derives activity from your transcripts (file names,
commands, token counts) — keep that in mind before exposing the port publicly.

## License
MIT

## Coco activity (standalone browser)

Start Codex from `~/ai-stuff/coco/start`. The Coco section appears automatically
when the office finds a recent Codex session in that workspace. Select a role
to center its character and inspect the timeline. The stream includes recorded
task assignments, messages and result receipts. Use **Messages only** to hide
tool activity. Each session keeps its latest 40 entries.

The workflow label comes from an SI command in the prompt. Activity labels
are estimates based on tool calls. Only actual Codex sessions get desks.
The Coco feed omits prompt text, command arguments, results and message bodies.

## Ruflo live swarm monitor (standalone browser)

This fork adds a read-only native reader for Ruflo's project-local
`.claude-flow` agent, task, swarm and hive-mind registries (schema verified
against Ruflo 3.88.1). Existing Claude and Codex session visualization remains.

Run `npm start` and open http://localhost:4317. Pixel Office checks session
working directories, their ancestors, linked Git worktrees and registries
under `~/.local/state/*/.claude-flow` (or `$XDG_STATE_HOME/*/.claude-flow`).
It checks direct state subdirectories only, skips directory symlinks and
tracks up to 64 roots. New stores appear without restarting the server.
The sidebar lists all swarms together and labels agents and tasks by project and swarm.

For additional locations, set `PIXEL_RUFLO_ROOTS` to project directories
containing `.claude-flow`, separated by colons on Unix or semicolons on Windows.
Set `PIXEL_CODEX` to a custom Codex sessions directory if needed. The sidebar
updates automatically, normally within two seconds of a local file update.

- Every registered Ruflo agent is listed, including idle, queued and terminated
  agents. The roster is searchable and can hide terminated agents.
- All registry tasks, including unassigned work, and swarm topology/status
  are visible. Task descriptions are opt-in via `PIXEL_RUFLO_SHOW_TASKS=1`.
- Select an agent or character to inspect assignment, linkage, timestamped
  observed tool calls/returns and execution evidence. A busy registry entry
  is not proof of actual execution.
- Codex subagent lifecycle events are displayed even if no child transcript
  is available. To correlate a Ruflo agent with its real Codex worker, include
  `[RUFLO_AGENT_ID=exact-agent-id]` in the worker's initial task prompt, or
  set `PIXEL_RUFLO_LINKS` to a JSON file with this structure:

```json
{"links":[{"projectRoot":"/absolute/path/to/jurono","agentId":"exact-agent-id","sessionId":"exact-codex-session-id"}]}
```

The registry alone does not provide a complete per-agent tool trace.
Workers without readable, explicitly correlated transcripts are marked as
registry-only. Unlinked sessions remain visible separately. No inferred or
fabricated execution is shown. Remote workers need their registry/transcripts
available locally. The integration does not start or control Ruflo, call
external services, or publish logs. Tool arguments, raw outputs and registry
configuration are not exported by the new adapter. Keep the loopback server
local; optional task descriptions may contain sensitive information.

The standalone web server is the supported target of this integration; the
VS Code extension host has not been upgraded to read Ruflo registries yet.

Run synthetic fixture and HTTP integration tests with `npm test`.

### Swarm stream

The sidebar shows the latest 100 events across discovered projects, newest first.
Search by node or project, or select **Messages only**. Task timestamps come
from the current registry snapshot, so assignments reflect the current owner.
For local workers using matching `role.id` (task ID) and `role.result` files,
a result event means a file was written. It does not confirm delivery.

For directed messages, have the sender log a copy after sending, from the
directory containing the swarm's `.claude-flow` folder. For example, with
two registered agent IDs and an absolute path to this checkout in PIXEL_HOME,

```sh
printf '%s' 'Ready for review' | node "$PIXEL_HOME/scripts/log-message.js" builder reviewer
```

This appends a newline-delimited JSON record (`at` ISO timestamp, `from`,
`to`, `message`) to `pixel-messages.jsonl`. It does not send messages or
intercept private Ruflo traffic. The dashboard reads the last 128 KiB.
Keep this plaintext log out of version control and exclude secrets.
The server hides message and result bodies by default. Launch with
`PIXEL_RUFLO_SHOW_MESSAGES=1 npm start` to expose up to 500 characters
of each to local dashboard and API clients across all discovered projects.
