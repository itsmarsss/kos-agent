# KOS as an MCP server

KOS serves itself over MCP so another program the owner trusts, such as an
outside assistant, can read KOS and hand it work. The endpoint is
streamable HTTP on the host's own listener, at `/mcp`. There is no new
port and no new process.

Code: `packages/harness/src/mcpserver/` (`endpoint.ts` the gate,
`tools.ts` the tools, `call.ts` the rules every call meets, `reads.ts`,
`writes.ts`, `actions.ts`, `unasked.ts` what a job does without asking,
`ledger.ts`, `budget.ts`, `fingerprint.ts`).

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
3. Copy the key. It is shown once and stored only as a hash.

The same over the API, as the owner:

```
POST /api/callers
{ "name": "helper", "grant": { "mode": "act", "dailyJobs": 20, "dailyUsd": 5, "accounts": [] } }
POST /api/callers/update   { "id": 3, "grant": { "mode": "read" } }
POST /api/callers/update   { "id": 3, "grant": null }
POST /api/callers/revoke   { "id": 3 }
```

A grant also takes `maxSchedules` (5), `maxAsks` (5) and `perMinute`
(120): see Budget. A grant sent to `update` replaces the one the app had;
`null` takes it away and leaves a memory-only app. A change holds from
the app's next call.

## Revoking

Revoking a key ends what the app had going, at once:

- its running jobs stop;
- its schedules pause;
- every ask it left, and every ask a job of its raised, lapses. A yes
  pressed afterwards does nothing;
- its request ids are forgotten.

Its chats and schedules stay where they are, and stay marked as its own:
a turn in one later, the owner's included, is still held to the rules
below, with nothing granted.

An app's id is never given to another app. Revoking `helper` and making
`helper` again gives a new app that has none of the old one's jobs, asks
or schedules. (Its memory scope is by name, so it does keep the old
app's own claims.)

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
use a key. A body is at most 1 MB. Past the key's calls a minute the
answer is 429.

If the app also runs an MCP server that KOS is a client of, name that
server in the grant (`"self": "<server name in mcp.json>"`, API only) or
give the app the same name. KOS never offers that server's tools to a job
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
text, and it never replaces a claim it did not write.

A read grant is broad. It reads chats in full, one at a time, and any
workspace file the file tools may read. One limit: a chat in which KOS
used a connected account (read or sent mail, an account's files or
calendar) is given by title only, and its runs by the names of their
steps, unless the grant names every connected account. An act
grant is broader still: a job can ask the owner for more. Give a grant
only to a program you would let read KOS.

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
- It is not offered `chats.handoff`, the computer and Chrome tools, the
  secrets tools, or the app's own MCP server.
- It is reminded of the claims its key may recall, and of no other
  memory and no other chat.
- A name written as a mention (`@schedule:[...]`) looks nothing up.

### What a job does without asking

Deny by default. A call runs unasked only if it is on this list
(`unasked.ts`); every other call, of any tool, waits in the Inbox for the
owner, and no saved yes covers it.

| Unasked | Limit |
| --- | --- |
| `files.read`, `files.ls`, `files.list`, `cron.list`, `artifacts.list`, `artifacts.get`, `artifacts.files`, `artifacts.guide`, `systems.project_list` | What a read grant reads anyway, through the tools' own fences. |
| `files.write`, `files.edit`, `files.mkdir`, `files.cp`, `files.mv`, `files.rm` | Only inside the app's own folder, `scratch/apps/<name>-<id>`. |
| `cron.schedule` | Up to the grant's `maxSchedules`. Never a `kos.` name. |
| `cron.remove`, `cron.run` | Only a schedule the app made. |
| `connections.mail_search`, `mail_read`, `files_search`, `file_read` | Only an account the grant names. |
| `connections.accounts` | Only if the grant names every account. |

So these all ask: a file anywhere else (a project's included), memory,
the calendar, tasks, a notice to the owner, the shell and Python, the
web, another MCP server's tools, another chat, and any schedule the app
did not make. KOS's own rules still apply on top of the list.

### Origin sticks

What an app makes is marked as its own for good: its jobs' chats, the
schedules it makes (through `schedule_create` or from inside a job), and
any chat KOS opens because of them, such as a Fix chat for its failed
schedule. Every turn in one runs under the rules above, whoever speaks:
a run of the schedule, a turn resumed after an approval, and the owner
typing in the job's chat. Nothing lifts this yet.

A schedule the app made that fails is reported like any failure, and KOS
does not start a repair of its own for it. A repair the owner starts
runs as the app's.

When the owner mentions something an app made (a schedule, a job chat, an
ask, an artifact, a file in the app's folder) in their own chat, what it
holds is quoted as outside text from that app.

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

No tool decides an ask, and the decide routes refuse a caller's key.

## Budget

Per app, per day in the owner's time zone:

- **Turns** (`dailyJobs`): a job started, more said in a job, a run of a
  schedule it made, a repair of one, a turn resumed after an approval,
  the owner typing in its chat. This is the bound when the model has no
  price.
- **Dollars** (`dailyUsd`): the recorded cost of those chats today.

Whichever is reached first, `job_start` and `job_reply` become asks, and
a scheduled run is skipped and shows in Runs as skipped. A running turn
is checked against the dollar cap at each model call it pays for and
stopped there; `job_status` then says `budget_spent`. A turn the owner
had go on past the cap (approved the ask, or typed in the chat) may spend
up to one more day's dollars. (On the SDK engine cost is reported when the turn ends, so
there the turn count is the bound within a turn.)

Also per app: `maxSchedules` live schedules (5), `maxAsks` asks waiting
on the owner at once (5; past it a request is refused, not queued), and
`perMinute` calls a minute (120; a batch counts each call).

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
saying the rest are not logged. A revoke is logged as `caller.revoked`. Actions an owner
approved are logged as `outside.*` with the approval. Answers are
scrubbed of every saved secret before they leave.
