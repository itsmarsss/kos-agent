# KOS as an MCP server

KOS serves itself over MCP so another program the owner trusts, such as an
outside assistant, can read KOS and hand it work. The endpoint is
streamable HTTP on the host's own listener, at `/mcp`. There is no new
port and no new process.

Code: `packages/harness/src/mcpserver/` (`endpoint.ts` the gate,
`tools.ts` the tools, `call.ts` the rules every call meets, `reads.ts`,
`writes.ts`, `actions.ts`, `ledger.ts`, `budget.ts`).

## Setup

1. Settings, Memory, Other apps, Add an app. Give it a name and choose
   what it may use: Memory only (no MCP), Read KOS, or Read and act.
2. For Read and act, set its daily budget (20 jobs and 5 dollars unless
   changed) and switch on any connected account its jobs may read unasked.
   None is on by default.
3. Copy the key. It is shown once and stored only as a hash.

The same over the API, as the owner:

```
POST /api/callers
{ "name": "helper", "grant": { "mode": "act", "dailyJobs": 20, "dailyUsd": 5, "accounts": [] } }
POST /api/callers/update   { "id": 3, "grant": { "mode": "read" } }
POST /api/callers/update   { "id": 3, "grant": null }
POST /api/callers/revoke   { "id": 3 }
```

A grant sent to `update` replaces the one the app had; `null` takes it
away and leaves a memory-only app. A change holds from the app's next
call. Revoking the key ends everything, including asks of its that still
wait: an approval given later does nothing.

## Connecting a client

The client sends the key as a bearer on every request:

```
URL:     http://127.0.0.1:<port>/mcp
Header:  Authorization: Bearer kosc_...
```

On the same machine as the host use the loopback address and the host's
port (4317 unless configured). From another machine use the address the
dashboard is reached at; the Host check that guards the dashboard guards
`/mcp` too. A config entry for a client that takes one:

```json
{ "mcpServers": { "kos": { "type": "http", "url": "http://127.0.0.1:4317/mcp", "headers": { "Authorization": "Bearer kosc_..." } } } }
```

The endpoint is stateless: every request is a POST answered with JSON, no
session is kept and no stream is held open (GET and DELETE answer 405). A
request with an `Origin` header is refused, so a page in a browser cannot
use a key. A body is at most 1 MB.

If the app also runs an MCP server that KOS is a client of, name that
server in the grant (`"self": "<server name in mcp.json>"`, API only) or
give the app the same name. KOS never offers that server's tools to a job
the app started.

## Grants

| Grant | What it opens |
| --- | --- |
| none (memory only) | `/api/caller/*` as before. `/mcp` answers 403. |
| `read` | Every read tool. Every action is refused. |
| `act` | Reads, direct actions, deletes by approval, and jobs within the daily budget. |

A key opens `/api/caller/*` and `/mcp` and nothing else. Every other
route refuses a request that carries one, whatever else the request
carries, so a caller cannot approve, deny or read the dashboard's API.

Memory keeps its own grant: `memory_recall` shows the app's own claims
and the owner's under the tags it was given, and `memory_remember` adds
to global memory only if the app may. What it adds is kept as outside
text.

A read grant is broad. It reads chats in full, one at a time, and any
workspace file the file tools may read. An act grant is broader still: a
job can use KOS's own tools, so it can read what the tag grant would not
show directly. Give a grant only to a program you would let read KOS.

## Tools

Twenty. Lists come a page at a time with a `more` cursor; long text comes
in parts the same way. Every action takes a `request_id`.

| Tool | Kind | What it does |
| --- | --- | --- |
| `kos_health` | read | Running or halted, chats working, asks waiting, failing jobs. |
| `kos_capabilities` | read | This key's grant, budget used today, and which tools are open to it. |
| `chats_read` | read | Chats by title and last line. With `id`, one chat's words in full. |
| `inbox_read` | read | Pending approvals in words with who asked, failures, counts. |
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
| `schedule_change` | action | Pause any schedule; change or resume one the app made. |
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

- It runs in a chat of its own (channel `mcp`), shown as from the app.
- Every turn in it is marked as outside text (taint kind `agent`), even
  when the words claim to quote the owner. KOS's own approval rules apply
  unchanged: anything that sends, deletes or reaches outside asks.
- It is unattended. An ask does not hold the turn; it goes to the Inbox
  and the job carries on when the owner decides.
- A read of a connected account waits for the owner unless the grant
  names that account. The calendar tools show no account's events.
- It is not offered `chats.handoff`, the computer and Chrome tools, the
  secrets tools, or the app's own MCP server.

A schedule the app makes runs the same way, each run counted as a job.

## Approvals

`delete_request`, and `job_start` or `job_reply` past the daily budget,
return `{ status: "waiting_for_owner", approval, preview }` and leave an
ask in the owner's Inbox, named as from the app. Nothing is done until
the owner approves it there. `approval_status` tells the app where it
stands and, once approved, what was done. Denied, nothing happens.

No tool decides an ask, and the decide routes refuse a caller's key.

## Budget

Per app, per day in the owner's time zone: a count of jobs (jobs started
plus runs of schedules it made) and dollars (the recorded cost of its job
chats). Whichever is reached first, `job_start` becomes an ask, and so
does `job_reply` once the dollars are spent. A scheduled run past the
budget is skipped and shows in Runs as skipped. The budget is checked
when a job or a reply starts; a turn already running is not cut short.

## Repeats

A `request_id` is remembered per app for 24 hours. Sending it again with
the same tool returns the first answer and does nothing. Reused for
another tool it is refused. A request that failed did nothing, so its id
may be sent again.

## Audit

Every call, reads too, is in the audit log as `caller.<tool>` under
`caller:<name>`, with its arguments passed through secret redaction and a
one-line summary of the answer. Actions an owner approved are logged as
`outside.*` with the approval. Answers are scrubbed of every saved secret
before they leave.
