# KOS

[![Nightly tests](https://github.com/itsmarsss/kos-agent/actions/workflows/ci.yml/badge.svg?branch=main&event=schedule)](https://github.com/itsmarsss/kos-agent/actions/workflows/ci.yml?query=event%3Aschedule)

**A personal agent with its own workspace, its own toolkit, its own memory,
and its own schedule. Runs on your machine, in one directory it cannot
leave.**

Ask it for a pantry tracker and it will design the schema, migrate the
database, write the page, serve it, schedule itself a weekly check, and
message you with buttons to log what ran out. Promote that tracker and it
becomes a module you can hand to someone else. Tell it something once and it
will remember, in words you can read and edit.

### Set up with an agent

Point your coding agent (Claude Code, Codex, Cursor) at this repository and
ask it to set KOS up. It reads [AGENTS.md](AGENTS.md) and follows
[docs/setup.md](docs/setup.md), a step-by-step runbook with a check for
each step, and hands you anything that needs your keys or your clicks.
To run KOS on a cloud VM over Tailscale, [docs/vm.md](docs/vm.md) is one
script and a short list of manual steps.

### By the numbers

| | |
| --- | --- |
| **19 tool families** | files, SQL, migrations, HTTP, shell, Python, TeX, search, memory, projects, pages, sites, daemons, schedules, sub-agents, skills, modules, export, delegation |
| **5 surfaces** | web dashboard, terminal REPL, Discord, iMessage, SMS |
| **28 tables, 107 API routes** | one SQLite file, one local server |

**Stack:** TypeScript, Node 22, React, SQLite with vector search, Docker,
Anthropic, OpenAI or any OpenAI-compatible endpoint, Discord, Twilio,
AppleScript.

---

## The dashboard

Open `http://127.0.0.1:4317` and you land in a conversation. The sidebar is
the whole map:

| | |
| --- | --- |
| **Chats** | Where you talk to KOS. KOS at the top routes work across your chats; each project has a chat that orchestrates it; the agents a project spawns sit under it. A chip beside the composer says what memory the last turn was given. |
| **Inbox** | Everything waiting on you, in one list with the buttons to clear it: tool calls that need a yes, memory questions the tidy job could not settle, jobs failing now. The badge in the sidebar counts all three. |
| **Overview** | A dashboard you arrange: what needs you, what is running, what broke, the blobs and what each is up to, memory at a glance, modules, projects, activity, recent chats, spend. |
| **Projects** | What KOS is keeping for you. A card opens the project's details: its tables, pages, sites, schedules, chat, folder and schema history. |
| **Files** | The workspace, browsed. |
| **Memory** | Claims, Decisions, Pages, Log, Jobs, Callers. See [docs/memory.md](docs/memory.md). |
| **Blobs** | The standing helpers, each with a face: its page, its thread, its folder, Run now. See [docs/blobs.md](docs/blobs.md). |
| **Runs** | History (everything KOS has done), Schedule (the jobs and their editor), Builds (coding sub-agents). |
| **Settings** | Account, Conduct, Extensions, Access, Housekeeping. Models, keys, behaviour, appearance, skills, modules, permissions, network, spend, workspace. |

`⌘K` finds anything: a chat, a file, a page, a schedule, a setting, a
command. The full page-by-page guide is in
[docs/dashboard.md](docs/dashboard.md). The dashboard, the Chrome extension
and KOS for Mac share one look, written down in
[docs/design.md](docs/design.md), and one set of components, listed in
[docs/components.md](docs/components.md). How screen work and long documents
were made fast, and how that was measured, is in [docs/speed.md](docs/speed.md).
How KOS makes artifacts (pages, docs, decks and sheets, as HTML in a
sandboxed frame) is in [docs/artifacts.md](docs/artifacts.md).

---

## A turn

```
 STARTED BY      you  ·  a schedule  ·  the agent itself  ·  a hook  ·  a caller
                                │
                                ▼
 ┌────────────────────────────────────────────────────────────┐
 │  AGENT LOOP    model  →  tool calls  →  results  →  repeat │
 │                with what memory recalled for this message  │
 └────────────────────────────────────────────────────────────┘
                                │
                                ▼
 ┌────────────────────────────────────────────────────────────┐
 │  EVERY CALL    risk tier  →  approval if risky  →  audited │
 └────────────────────────────────────────────────────────────┘
                                │
                                ▼
 ┌────────────────────────────────────────────────────────────┐
 │  WORKSPACE     tools · SQLite · files · sites · daemons    │
 │                one directory, and no path may leave it     │
 └────────────────────────────────────────────────────────────┘
```

Conversations run in parallel, one lane each: a follow-up in a chat waits
behind that chat's turn and nothing else. Scheduled jobs and dispatched
turns have lanes of their own.

---

## What it does on its own

**Prompts itself.** A self-prompt schedule hands the agent an instruction and
lets it decide what to do with it. Each job names its model class, reasoning
or cheap.

**Delegates.** KOS, the root conversation, dispatches work to project chats.
A project chat spawns conversations for its work and sees only its own. A
spawned conversation cannot spawn, so delegation is bounded.

**Runs sub-agents.** Larger builds go to a Claude Code sub-agent working in
one folder of the workspace. Chat turns can run on your Claude subscription
the same way, with KOS's own tools and nothing else.

**Remembers.** Every exchange is logged. What KOS believes is a claim, scoped
to a project or global, with the evidence it came from. Three jobs maintain
it, each off until you switch it on. [docs/memory.md](docs/memory.md).

**Keeps responsibilities.** "Keep an eye on this listing" or "handle my
travel" becomes a blob: a standing helper with a face, a folder under `blobs/`
with a file you can edit, a thread of its own and a schedule if it needs one. KOS
makes it from the sentence; nothing is written per job. [docs/blobs.md](docs/blobs.md).

**Looks around.** A heartbeat, off by default, wakes on an interval you set,
checks what changed, and says nothing unless something is worth saying.

**Answers a hook.** `POST /api/hooks/<job name>` with the hook secret starts
the named job, and nothing else.

**Supervises daemons.** Programs it spawns are restarted with backoff.

**Extends itself.** Skills are sandbox-tested in a jailed child process
against a throwaway database copy, with no network, and promoted only when
you say yes to their files; any change after that and they ask again.
Modules it writes do not run until you switch them on.

**Uses your computer, when you let it.** Pair a Mac running KOS for Mac
(Settings, Devices) and a chat can see its screen, move its pointer and type.
You allow each session on the Mac; while it runs, a glowing border, KOS's
own cursor and a Stop bar show it, and touching the mouse or keyboard hands
control back. The device dials out, so the host Mac and a laptop across the
internet are the same case. [docs/computer.md](docs/computer.md).

**On your phone, as an app.** Over https (Tailscale Serve), the dashboard
installs to a phone's Home Screen and puts KOS's asks, reminders and
failures on its lock screen, no app store or developer account needed.
[docs/pwa.md](docs/pwa.md).

**Promotes what it built.** A project can become a blueprint module: its
schema, pages and jobs, none of its data. A new instance is a new project
from it. [docs/modules.md](docs/modules.md).

---

## Constraints

| | |
| --- | --- |
| **Path jail** | One `resolvePath()` gate. Rejects `..`, NUL bytes, absolute escapes, and all symlinks |
| **Container** | The container is the jail for unattended work. On macOS a sandbox profile confines shell commands to the workspace. `python.run` and `tex.pdf` get a narrower one: KOS's own files and the owner's home hidden, writes only to their own folder, and for Python no network, which is why they run without asking. Every jailed program, an approved one included, sends no Apple Events, writes no preferences, and cannot run `open`, `osascript`, `automator`, `shortcuts`, `defaults` or `launchctl` (so `gh auth login --web` cannot open a browser, and `vite --open` only warns), sees the environment, open files and memory of no process but its own, and signals no other (a server an earlier command left running is yours to stop, in a terminal). What stays open on the Mac: an approved run keeps mach lookups, so a program that calls LaunchServices itself (or a copy of `open`) can still start an app outside the sandbox; only the container closes that. A command reaches Docker, tmux or ssh-agent only when it asks for that by name, and you are asked every time, as it is as good as full access. It can also read other programs' arguments, though not their environment, through `pgrep` |
| **Risk tiers** | A static floor per tool, escalated deterministically by arguments, and relaxed the same way: a shell line that provably only reads (ls, cat, grep, git status) runs without asking, by allow-list. The model is never asked whether something is safe |
| **Own tables** | The sql tool reaches a project's tables and not KOS's own: conversations, the approval queue, permission rules, memory, the audit log are refused, reads included. Maintenance, where KOS repairs itself, may read them; the trust tables are written by nobody but you |
| **Approvals** | Interactive turns suspend and resume on your decision. Scheduled runs queue the action and finish. A decision remembered with Always covers that shape, in that project, and nothing wider. Once a turn has read text you did not write (a page, an email, a guest's message), no Always, burst or Auto covers what it does next that reaches outside, and the ask says what it read |
| **Schema changes** | A guarded `migrate` primitive: versioned, git-snapshotted, restorable |
| **Audit** | Every call logged with arguments, result, risk tier, caller |
| **Secrets** | Held outside the workspace, referenced by name, injected at call time, redacted from logs. Child processes get an allow-listed environment |
| **Outside code** | MCP servers and workspace modules are risky by default; you floor tools safe one at a time, by name or glob. The harness never guesses a tool is safe |
| **Computers** | Reached only through KOS for Mac, which dials out and proves KOS's key on every connection. Each session is allowed on the computer, is visible the whole time, pauses when you touch the mouse or keyboard, never types into a password field, and cannot see apps you hide |
| **One owner** | iMessage reads one thread, SMS answers one number, Discord one account. A stranger is dropped, never answered |

Nothing in the repository holds a credential, a phone number or a handle.
Those live in `.env`.

---

## Quick start

Node 22.5 or newer, and pnpm.

```bash
pnpm install
pnpm build              # TypeScript + UI assets
cp .env.example .env    # set at least one model key
pnpm doctor             # preflight
pnpm start              # API + dashboard + cron + channels
```

Open `http://127.0.0.1:4317`, or attach a REPL with `pnpm kos`.

`pnpm start` leaves a detached process. On macOS, `pnpm kos service install`
makes the host a launchd agent that restarts after a crash and starts at
login; `kos service status` says which is running. For unattended use
anywhere else, `docker compose up` runs the host in the container that is its
jail.

Then, in Settings:

1. **Models.** Which model answers, which one is cheap, and where builds run.
   Any OpenAI-compatible endpoint works as the custom provider.
2. **Behaviour.** Whether KOS tries to fix its own failures, how hard it
   tries, and the budget for unattended work.
3. **Memory, Jobs.** Switch on Read, Tidy and Condense when you are ready
   for KOS to maintain its own memory.

[docs/configuration.md](docs/configuration.md) lists every setting and
variable. [docs/channels.md](docs/channels.md) covers Discord, iMessage, SMS
and hooks.

---

## Connecting from outside

`@kos/client` is a typed, dependency-free client for a running host: a turn
in a project's conversation, the shared memory, approvals, modules, a job's
hook. Another program borrows KOS rather than carrying an agent of its own.

```ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { KosClient } from "@kos/client";

// A change (a turn included) needs this boot's write key, or the dashboard token when one is set.
const writeKey = readFileSync(join(homedir(), ".kos", "write.key"), "utf8").trim();
const kos = new KosClient({ baseUrl: "http://127.0.0.1:4317", writeKey, token: process.env.KOS_DASHBOARD_TOKEN });
const { reply } = await kos.ask("resume-ops", "tailor the summary to this posting: ...");
```

`@kos/client` is a workspace package, not published: use it from a program
in this repository, or depend on it by path. Each request gives up after
30 s (`timeoutMs`), a turn after 20 min (`turnTimeoutMs`).

A **caller** is another program with its own token and its own corner of
memory, made under Memory, Callers. It reads your global claims only under
the tags you grant. `KOS_CALLER_TOKEN=kosc_... kos memory-mcp` serves that
grant as an MCP server to Claude Code or any agent that takes one (`--token`
works too, but shows the token in `ps`).

---

## Architecture

| Package | Role |
| --- | --- |
| `packages/harness` | The kernel: agent loop, jail, store, tools, cron, memory, channels, modules, ops |
| `packages/ui` | The dashboard: a React shell that also renders agent-authored page specs |
| `packages/cli` | The `kos` command: host, REPL, service, modules, evals, doctor |
| `packages/client` | `@kos/client` and the caller client |
| `packages/browser` | `@kos/browser`: KOS's Chrome, its live view, and the hands the `browser.*` tools are made of |
| `packages/computer` | `@kos/computer`: pairing, the device socket, sessions and the `computer.*` tools |
| `packages/device-macos` | KOS for Mac, the menu bar app on a Mac KOS may use (Swift) |
| `packages/browser-extension` | KOS for Chrome: KOS works in tabs you give it, in your own Chrome |
| `packages/shared` | Contracts both sides import |

- **The kernel is primitives; a feature is a module.** Files, SQL, shell,
  HTTP, search, memory, schedules, daemons, delegation, skills, MCP are the
  kernel. Tasks, sites, export and builds are built-in modules you can switch
  off. Everything else is a folder under `modules/`.
- **Modules compose through shared surfaces**: the workspace, the tool
  registry, the project manifest, and the event bus. Never through each
  other.
- **Conversations are the unit of work**, each with a brief and a tool
  allow-list set by you.
- **SQLite only.** One workspace file, JSON columns for documents,
  `sqlite-vec` for embeddings.
- **The agent emits JSON, not React.** Page specs render through a fixed
  library of eight widget kinds; `custom_html` renders in a sandboxed frame.

---

## Testing

Tests are written per failure mode, and the load-bearing ones were checked
by reintroducing the bug and watching them fail: the path jail refusing a
symlinked component, the iMessage reader reaching another conversation, a
scheduled run blocking on an approval, the orchestrator calling a tool it was
not granted, an undeliverable message taking down the host, a second
instance's tables being claimed by the first.

CI runs typecheck, lint, the suite, a UI build and the container build on
every pull request.

---

## Status

Everything in the build order is in place: store and jail, agent loop and
router, channels, tools with risk tiers and the sandbox, memory, the project
builder, cron with the container jail, the operational spine, the dashboard.
Above it: conversations and orchestration, the memory system, callers and
the client, workspace modules with blueprints and git distribution, module
events, the subscription engine, SMS, PDF export.

Deferred by design: voice and telephony; multi-user beyond the identity seam.
Not verified against live accounts: SMS (needs a Twilio account and a public
URL) and the external classifier endpoint.

---

## License

Apache-2.0. See `LICENSE`.
