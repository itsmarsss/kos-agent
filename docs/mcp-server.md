# KOS as an MCP server

KOS serves itself over MCP so another program the owner trusts, such as an
outside assistant, can read KOS and hand it work. The endpoint is
streamable HTTP on the host's own listener, at `/mcp`. There is no new
port and no new process.

Code: `packages/harness/src/mcpserver/` (`endpoint.ts` the gate,
`tools.ts` the tools, `call.ts` the rules every call meets, `reads.ts`,
`writes.ts`, `actions.ts`, `ceiling.ts` what an app's work may do,
`ledger.ts`, `budget.ts`, `folder.ts`, `fingerprint.ts`),
`store/origins.ts` and `store/filemakers.ts` (whose each thing is),
`kernel/aftercall.ts` (what a call that ran leaves behind it) and
`kernel/accounttext.ts` (where a connected account's text has gone).

## Before anything: a dashboard token

`/mcp` answers only on a host that has a dashboard token set
(`KOS_DASHBOARD_TOKEN`). Without one it answers every request with 503,
and a grant is refused when it is made.

The reason: on a host with no token the dashboard's own routes are open
to anything that reaches the listener, and the page hands out the key
that authorises changes. A program holding a caller's key could drop the
key and approve its own asks. A key can only be held apart from the
owner where the owner's side needs a secret of its own.

The container sets a token. A host started by hand on a Mac with no token
does not serve MCP until one is set.

## Setup

1. Settings, Memory, Other apps, Add an app. Give it a name and choose
   what it may use: Memory only (no MCP), Read chats and files, or Read
   and run jobs.
2. For Read and run jobs, set its daily budget (20 jobs and 5 dollars
   unless changed) and switch on any connected account its jobs may read
   unasked. None is on by default.
3. For either, name any folders of yours at the workspace's root it may
   open (`notes, papers`). `projects/` and `uploads/` are open to every
   grant; any other folder is shut until it is named.
4. Copy the key. It is shown once and stored only as a hash.

The same over the API, as the owner:

```
POST /api/callers
{ "name": "helper", "grant": { "mode": "act", "dailyJobs": 20, "dailyUsd": 5, "accounts": [], "folders": ["notes"] } }
POST /api/callers/update   { "id": 3, "grant": { "mode": "read" } }
POST /api/callers/update   { "id": 3, "grant": null }
POST /api/callers/revoke   { "id": 3 }
```

A grant also takes `maxSchedules` (5), `maxAsks` (5) and `perMinute`
(120): see Budget. A grant sent to `update` replaces the one the app had;
`null` takes it away and leaves a memory-only app. A change holds at
once, for a turn already running too: with a grant that only reads, or
none, no turn of the app's starts, no call of a running one is let by, no
schedule of its runs and a yes to an old ask does nothing.

## Revoking

Revoking a key ends what the app had going, at once:

- its running jobs stop, and any turn its work set going in another
  chat;
- the messages it has waiting to run are dropped;
- its schedules pause;
- every ask it left, every ask its work raised, and a copy of either
  asked again from Runs, lapses. A yes pressed afterwards does nothing;
- its request ids are forgotten.

Its chats and schedules stay where they are, and stay marked as its own:
a turn in one later, the owner's included, is still held to the rules
below, with nothing granted.

**Before going back to an older KOS, revoke every key.** Code from before
this knows nothing of whose a schedule is: it would run an app's
schedules, and answer its old asks, as the owner's own. A backup keeps
the keys it was made with, so one restored from before a revoke brings
that key back to life: revoke it again before the host is reached, or
make the backup after.

An app's id is never given to another app. Revoking `helper` and making
`helper` again gives a new app, named `helper (2)`, that has none of the
old one's jobs, asks, schedules, claims, files or projects. Those stay
under `helper`, yours to read and clear. No two apps ever go by one name,
so an ask and the log say which one it was.

A host from before this kept claims by name. At its first start they go
to the app that has the key now, but for those last made before that app
was: they stay under the name alone, and no app reads them.

## Connecting a client

The client sends the key as a bearer on every request:

```
URL:     http://<host>:<port>/mcp
Header:  Authorization: Bearer kosc_...
```

Use the address the dashboard is reached at; the Host check that guards
the dashboard guards `/mcp` too. A config entry for a client that takes
one:

```json
{ "mcpServers": { "kos": { "type": "http", "url": "http://<host>:4317/mcp", "headers": { "Authorization": "Bearer kosc_..." } } } }
```

The endpoint is stateless: every request is a POST answered with JSON, no
session is kept and no stream is held open (GET and DELETE answer 405). A
request with an `Origin` header is refused, so a page in a browser cannot
use a key. A body is at most 1 MB and holds one message: a JSON-RPC batch
is refused with 400, whatever is in it. Every message counts, `tools/list`
and the handshake too, and past the key's rate a minute the answer is 429.

What the tools return is data. The server says so when a client connects,
and every answer that may carry words from a page, a mail or another
person has `holds_outside_text`.

If the app also runs an MCP server that KOS is a client of, name that
server in the grant (`"self": "<server name in mcp.json>"`, API only) or
give the app the same name (a number KOS added after it does not count).
KOS never offers that server's tools to a job
the app started.

## Grants

| Grant | What it opens |
| --- | --- |
| none (memory only) | `/api/caller/*` as before. `/mcp` answers 403. |
| `read` | Every read tool. Every action is refused. |
| `act` | Reads, direct actions on what the app made, deletes by approval, and jobs within the daily budget. |

A key opens `/api/caller/*` and `/mcp` and nothing else. Every other
route refuses a request that carries one, whatever else the request
carries, so a caller cannot approve, deny or read the dashboard's API.

Memory keeps its own grant: `memory_recall` shows the app's own claims
and the owner's under the tags it was given, and `memory_remember` adds
to global memory only if the app may. What it adds is kept as outside
text, and it never replaces a claim it did not write. A `read` key may
do that too, and add events, over `/api/caller/*`, which has no rate
limit.

A read grant is broad. It reads chats in full, one at a time, any
file in `projects/`, `uploads/`, the workspace's root itself and the
folders the grant names, every artifact and every run, from every
project. KOS's own files (its database, `mcp.json`, `.kos`,
`profile.json`) and any env file (`.env`, `.env.local`), in whatever
folder, are never among them. Neither are the folders KOS keeps for
itself: `memory/` (what it concluded, mail included), `blobs/`,
`agents/`, `skills/`, `modules/`, `library/`, `artifacts/`, `downloads/`,
`scratch/` but the app's own folder in it, any folder whose name begins
with a dot, and in a project `pages/`, `daemons/` and `downloads/`. They
are not read, listed, searched, copied, deleted or opened by a program,
on a yes either, nor written by a program. `KOS_FOLDERS` in
`kernel/files.ts` is the list. A folder at the root that is not on it is
shut too, whoever made it, until the owner names it in the grant
(`folders`); a folder of KOS's own cannot be named, nor one that is not
there. What is left out of a
listing or a search is counted, not named, and a refusal says why. What an app may have of
them comes by their own tools: `memory_recall`, `artifacts_read`.

Text from a connected account (mail, an account's files or calendar) is
held back unless the grant covers it:

- a chat in which KOS used an account is given by title only, and by no
  title at all where KOS wrote that title from its words; its runs by the
  names of their steps, with no error text;
- a chat such text was told to is held back the same way: the main chat
  that keeps a notice, the chat an answer came back to, a fork;
- a file or an artifact KOS wrote, edited or copied with such text in
  front of the turn is given by name only, and so is a file a program of
  that turn changed;
- a project's description written then is left out, and a calendar or task
  title written after reading any outside text is given as only that;
- a chat that read a table such a turn wrote, searched up such a file, or
  ran a program where one is, is held back as the chat that wrote it is.

A mark says which account the text is from, where KOS knows; where it
does not (words that reached a chat some other way), only a grant of
every account covers it. The grant is the one the key has now, so one
narrowed since shuts what it opened, the app's own chats and its own
folder included.

The same rule holds the app's jobs, so a job reads no more than its key:
a job's read or copy of a marked file or artifact asks the owner. A yes
lends that text to that app: it may read the chat the answer came to and
what that chat goes on to write, and no other app may. The file itself
stays shut, and the loan ends when more of that account's text reaches
the chat any other way.

These marks spread: a chat that runs a program in a project holding one
marked file is marked, and so is each file it then writes, so a key may
in time lose most of a project. `/trust project`, typed by the owner in
one of the project's chats (not from a text message), says what it would
open and to which apps: the files, tables, artifacts and description
held back now, to every app with read access, later ones too, for good.
`/trust project yes`, in the same chat, does it. If what is held back or
who reads has changed since, it says so and asks again, as it does after
ten minutes. The project's
chats stay kept from apps, and what is written from one later is marked
anew, so go on in a new chat. If a mark cannot be written (a
full disk), the thing is held back from every key without all accounts
until one can, and health says so.

Chats from before this version are marked from the audit log, once, the
first time an app asks for a chat (or, with an app there, one chat's
words are passed to another), and what was written or copied from one
before that is marked then too. It is one pass over
the log, which can hold the host for some seconds when the log has
hundreds of thousands of calls. No part of the start waits for it, and a
KOS with no app never does it.

What this does not catch, so what a read key may still see of an account:
a marked file a program in the owner's chat at the root opened by a name
its command does not say, words the owner typed or pasted, a claim under a tag the key may
read, a table's rows shown in an artifact, a calendar title KOS mentions
from the day's note in its prompt, and a file, a table or an artifact
written before this version, which left no mark. Give a read grant only
to a program that may see those.

An act grant is broader still: a job can ask the owner for more.

## Tools

Twenty. Lists come a page at a time with a `more` cursor; long text comes
in parts the same way. Every action takes a `request_id`.

| Tool | Kind | What it does |
| --- | --- | --- |
| `kos_health` | read | Running or halted, chats working, asks waiting, failing jobs. |
| `kos_capabilities` | read | This key's grant, limits, folder, budget used today, and which tools are open to it. |
| `chats_read` | read | Chats by title and last line. With `id`, one chat's words in full. |
| `inbox_read` | read | How many asks wait, this key's own asks in words, failures, counts. |
| `projects_read` | read | Projects; with `project`, its artifacts, schedules and chats. |
| `artifacts_read` | read | Artifacts by title; with `id`, its words (`detail` for the source). |
| `files_read` | read | A workspace folder, or a file as text. |
| `memory_recall` | read | Claims this key may see. |
| `schedules_read` | read | Schedules and next runs; with `calendar_days`, KOS's own calendar. |
| `runs_read` | read | Recent runs; with `id`, its steps. |
| `usage_read` | read | Spend by model and day, and this key's budget. |
| `approval_status` | read | Where one of this key's asks stands, and what was done. |
| `job_status` | read | A job's state, last reply, asks and cost. |
| `schedule_create` | action | A schedule that runs the app's prompt as its job. |
| `schedule_change` | action | Change, pause or resume a schedule the app made. No other. |
| `memory_remember` | action | Keep a claim. |
| `delete_request` | action, approval | Ask to delete a schedule, a claim or a file. |
| `job_start` | action, approval past budget | Hand KOS a job. |
| `job_reply` | action, approval past budget | Say more in a job. |
| `job_stop` | action | Stop a job. |

Not served, on purpose: deciding approvals, sign-in and sessions,
secrets, security and behaviour settings, managing apps, trust and Auto,
devices and computer use, installers, the browser, and posting straight to
a channel.

## Jobs

`job_start` returns a job id at once and the job runs behind it. Poll
`job_status`: `working`, `waiting_for_owner`, `failed` or `done`.

A job is the app's request, not the owner's:

- It runs in a chat of its own (channel `mcp`), titled with the app's
  name and shown as from the app.
- Every turn in it is marked as outside text (taint kind `agent`), even
  when the words claim to quote the owner.
- It is unattended. An ask does not hold the turn; it goes to the Inbox
  and the job carries on when the owner decides.
- It is not offered what is past the ceiling (below), or the app's own
  MCP server.
- It is never in Maintenance, KOS's own repair project: naming it for a
  job or a schedule is refused.
- It is reminded of the claims its key may recall, and of no other
  memory and no other chat.
- A name written as a mention (`@schedule:[...]`) looks nothing up.

### What a job does without asking

Every tool is on one of three lists in `ceiling.ts`: never, asks, or
unasked. A tool on none of them, one added to KOS later included, is
refused.

**Never**, whatever chat the work runs in, and whoever says yes. The
check is made where every call runs (`ToolRegistry.execute`), and below
the tools where a file is opened (`Workspace.resolve`), a table is read
(`tools/fence.ts`) or a program's sandbox is drawn:

- KOS's own files and tables, and Maintenance's or the root's reach;
- secrets, the owner's computer and Chrome, a browsing grant;
- handing work to another chat (`chats.handoff`);
- KOS's log and status, and the memory job's own tools;
- what would run on as KOS's own: a skill, a module, a build, a daemon,
  a new blob, a suggestion;
- Discord's own tools;
- the shell, Python and TeX on a host with no sandbox of KOS's own around
  each run (a container without one).

**Asks**: everything else that is not in the table below. The owner's yes
lets that one call by, and no saved yes covers it. An approved shell or
Python run writes only the app's own folder and its job's project, and
reads no env file and none of the folders KOS keeps for itself. Its card
says when it may read what holds an account's text the grant does not
cover.

Whatever the tool and whoever says yes, a write is refused where it would
land in what KOS runs or takes its instructions from: `blobs/`, `agents/`,
`skills/`, `modules/` and `memory/`, and, in any folder, `CLAUDE.md`,
`CLAUDE.local.md`, `AGENTS.md`, `.claude/` and `.mcp.json`, which a build
would read. The path is judged as the disk resolves it, and the same names
are shut in the sandbox of an approved shell run.

**Unasked**:

| Unasked | Limit |
| --- | --- |
| `files.read`, `files.ls`, `cron.list`, `artifacts.list`, `artifacts.get`, `artifacts.files`, `artifacts.guide`, `systems.project_list` | What a read grant reads anyway, through the tools' own fences. One that holds an account's text the grant does not cover asks. |
| `files.write`, `files.edit`, `files.mkdir`, `files.cp`, `files.mv`, `files.rm` | Only inside the app's own folder, `scratch/apps/<name>-<id>`, up to 100 MB and 1000 files; past that a write asks, and a file already there may still be changed. Copying in what holds an account's text asks as reading it does. |
| `cron.remove`, `cron.run` | Only a schedule the app made. |
| `connections.mail_search`, `mail_read`, `files_search`, `file_read` | Only an account the grant names. |
| `connections.accounts` | Only if the grant names every account. |

So these all ask: a file anywhere else (a project's included), memory,
the calendar, tasks, a notice to the owner, a new schedule made from
inside a job (up to the grant's `maxSchedules`, never a `kos.` name), the shell and Python, the
web, another MCP server's tools, another chat, and any schedule the app
did not make. KOS's own rules still apply on top of the list.

### Origin sticks

Whose a thing is, is written with it, in one table (`caller_origins`) and
by the stores that make it: a chat, a schedule, an ask, an artifact, a
project, a claim, a task, an event, a file. A message waiting in a queue and a message in a chat carry it too, and each
model call paid for is recorded with it. Everything a turn of an app's
makes is that app's, by whatever tool, and so is a copy: a fork, a
waiting message taken into a chat of its own, a message sent again
(Retry), an ask asked again from Runs, a copy of an artifact.

So these all run under the app's rules, whoever speaks or presses the
button: a job, a reply in it, a run of a schedule it made (through
`schedule_create` or from inside a job, prompt or fixed steps), a repair
of its schedule or of one of its runs, a turn resumed after an approval,
the owner typing in its chat, an aside beside it, and work it sent to
another chat. A schedule's thread stays the app's once the schedule is
deleted. Nothing lifts this: to take the work on as your own, start a
chat of your own.

What outlives the work that made it is nobody's. A timer or a socket
opened while an app's call runs (saving a schedule sets every schedule's
timer again) is made outside that call, so the owner's own schedules,
reminders and polls never run as an app's. A run of a schedule is its
maker's, its failure and its repair included.

What an app left with the owner's yes keeps the app's name where it is
read again: a project's description and a claim in the prompt
(`from helper, an outside app: "..."`), a task (`made_by`), an event and
its reminder, and a file, whose reader is told whose words it holds and
is marked as having read outside text. A file the owner's own work writes
over whole is the owner's again.

A call the owner approved after its turn went on is followed by the same
code as any other (`kernel/aftercall.ts`). The tables it changed are
outside text to whoever reads them after, by sql or as tasks; a file a
program, an export or TeX wrote is the app's by name; and what a page the
app made saves into a table is marked as well. The mark is on the rows: a
chat of the owner's that reads one has read outside text, and Auto asks
more there, until the row is reworded, ticked off or deleted
(docs/security.md). A project an app made marks a chat that lists it
until the owner writes its description anew. The ask names the task or
the project it is about. A project's name stays the one the app chose,
said as KOS's own once the description is the owner's, so rename it too
if it misleads. Only what the program's sandbox could write is
taken for the app's, so a file saved beside it stays the owner's.

Not marked: a chat of the owner's that an app's work was sent to stays the
owner's, and only the turn that work started is the app's; and what
another MCP server keeps is that server's.

A schedule the app made that fails is reported, and KOS does not start a
repair of its own for it. A repair the owner starts runs as the app's, in
a chat outside Maintenance.

### In whose voice

What an app's work says to the owner is said as that app's. A notice it
sent (each one asks) reads `helper, an outside app, says:` with every
line quoted, on every surface, with no card, button or schedule's own
thread. A failing schedule of its is told in KOS's words, with the name
the app gave it in quotes and `made by helper, an outside app`, and the
error left in Runs. What a run of its schedule answers stays in the
schedule's thread and in Runs. The main chat is marked as holding outside
text when it keeps an app's words.

When the owner mentions something an app made (a schedule, a job chat, an
ask, an artifact, a file in the app's folder) in their own chat, or KOS
lists its schedules there, what it holds is outside text from that app.

## Approvals

`delete_request`, and `job_start` or `job_reply` past the daily budget,
return `{ status: "waiting_for_owner", approval, preview }` and leave an
ask in the owner's Inbox, named as from the app. Nothing is done until
the owner approves it there. `approval_status` tells the app where it
stands and, once approved, what was done. Denied, nothing happens.

A delete's ask keeps a mark of the thing as it was shown: a file's size
and content, a folder's whole listing, a schedule's fields, a claim's
value. If the thing under that name is another by the time the owner
says yes, nothing is deleted and the app is told to ask again.

It takes no more than `files.rm` would let an app: not KOS's own folders,
a project's or a blob's folder, an artifact, or a coding agent's file. And
the ask says all that goes: a schedule with its thread and every answer in
it, for good; a claim with what was said that it was learned from; a
folder, and how many files it holds.

No tool decides an ask, and the decide routes refuse a caller's key.

## Budget

Per app, per day in the owner's time zone:

- **Turns** (`dailyJobs`): a job started, more said in a job, a run of a
  schedule it made, a repair of one, a turn resumed after an approval,
  the owner typing in its chat. This is the bound when the model has no
  price. A schedule's run counts as it fires, so those due together are
  each held to what the ones before left.
- **Dollars** (`dailyUsd`): what its work cost today, by when each call
  was paid for, in whatever chat and whenever the turn began. On the
  owner's Claude account nothing is billed: there it is the engine's own
  figure, what the same tokens cost at API prices.

Before a turn starts, a share of the dollars is held for it: half of what
is left and not already held, and all of it once that is 25 cents or
less. Twenty jobs asked for at once share the day; those there is nothing
left to hold for wait for the owner. What a turn did not use is free
again when it ends.

Whichever is reached first, `job_start` and `job_reply` become asks, and
a scheduled run is skipped and shows in Runs as skipped. A running turn
is checked against the day at each model call it pays for and stopped
there; `job_status` then says `budget_spent`. On the SDK engine, which
says what a turn cost only once it ends, the turn's share is handed to
the engine as its own limit (`maxBudgetUsd`), which it checks after each
step. A turn the owner had go on past the cap (approved an ask, or typed
in the chat) may spend up to one more day's dollars. Every ask of an
app's says so on its card. It is for that one chat, so yeses in several
add up. A no adds nothing, and an app given 0 dollars a day runs no turn,
on a yes either.

What can still overshoot: the one model call under way when a limit is
reached, on either engine, for each turn running; a turn the owner had go
on; and a model KOS has no price for, or a turn cut off before the SDK
engine said what it cost, which add no dollars at all, so there only the
turn count is a bound.

Also per app: `maxSchedules` live schedules (5), `maxAsks` asks waiting
on the owner at once (5; past it a request is refused, not queued), and
`perMinute` requests a minute (120), each one message.

## Repeats

A `request_id` is remembered per app for 24 hours. Sending it again with
the same tool and the same input returns the first answer and does
nothing. Reused for another tool, or with other input, it is refused. A
request that failed did nothing, so its id may be sent again. An id whose
request was cut off by a restart is free again after two minutes.

## Audit

Every call, reads too, is in the audit log as `caller.<tool>` under
`caller:<name>`, with its arguments passed through secret redaction and a
one-line summary of the answer. A request refused at the door (no token
on the host, a wrong key, no grant, over the rate, a bad body, an unknown
tool) is logged as `caller.refused`, and a call whose input the schema
refuses under its tool's name: at most 20 refusals a minute and 300 a
day per key, and the same for all unknown keys together, then one row
saying the rest are not logged. A key made, changed or revoked is logged
as `caller.made`, `caller.changed` (with what the app may do) or
`caller.revoked`, and `/trust project yes` as `caller.opened`. A claim or
an event an app keeps over `/api/caller/*` is logged by its kind
(`caller.memory`, `caller.memory_delete`, `caller.ingest`), without its
words; reads there are not logged. Actions an owner approved are logged as
`outside.*` with the approval. Answers are
scrubbed of every saved secret before they leave.
