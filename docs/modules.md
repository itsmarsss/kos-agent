# Modules

The kernel is primitives. A feature is a module.

## Built-ins

Tasks, sites, export and builds ship with the kernel and switch off under
Settings, Modules. Off takes their tools away at once.

## Workspace modules

A folder under `modules/` with a `module.json`. Two kinds, which may be
combined:

**A server.** The manifest names a program; KOS runs it from its own folder,
inside the jail, speaking the Model Context Protocol, and its tools register
as `mcp.<module>.<tool>`:

```json
{
  "name": "notes",
  "description": "Short notes with tags, searchable",
  "command": "node",
  "args": ["server.mjs"],
  "tools": { "notes_search": "safe", "notes_list": "safe" },
  "projects": ["journal"]
}
```

Tools are risky unless the manifest floors them safe. `projects` scopes the
module: its tools exist only in those projects' conversations. KOS can write
one with `modules.create`, which scaffolds a dependency-free server. Nothing
runs until you switch it on, and then only as the folder was when you did:
KOS keeps its hash and its manifest, runs it with the floors you saw, and
shows it off again if anything in the folder changes, until you switch it
on again. Its server cannot read or write KOS's database, state or
settings, or write its own folder except `data/`, which is its own to keep
things in and is left out of the hash, as `.git` is. A link in the folder
(pnpm's `node_modules` are links) is pinned by the target it names.

**A blueprint.** A project template: the schema (as the migrator's own list
of changes), the pages and the jobs, with the project's slug replaced by
`{{instance}}`, and none of the data.

```json
{
  "name": "pantry-tracker",
  "description": "A pantry stock tracker",
  "blueprint": { "type": "tracker", "instancing": "multi", "schema": [...], "pages": [...], "jobs": [...] }
}
```

A new instance is a new project made from it: the schema replayed under the
new slug, the pages written for it, its jobs made and left off. Make one
under Settings, Modules, or with `modules.instantiate`. A module with both
a server and a blueprint has its tools scoped to its instances.

## Whose tables are whose

The workspace database holds each project's tables, namespaced to its
slug, and KOS's own: conversations and transcripts, jobs, the approval
queue, the permission rules, memory, the audit log. A chat reaches the
tables of the project it belongs to through `sql` and `export.query`,
and nothing else: not another project's (a refusal says whose the table
is and to hand the question there), not KOS's own (read through the
tools for the job, `cron.list`, `kos.status`, `chats.list` and
`chats.read`, `tasks.list`, `blobs.list`, `memory.recall`,
`discord.threads`), and not
the schema itself (`sqlite_master`, `PRAGMA`). A chat with no project has
no tables; it asks KOS at the root, which routes the question to the
project that owns the data. `kos.status` is KOS's health in
summaries, for any chat but a guest's: over the last 24 hours (`hours`,
up to 168) the runs by kind, ok and failed, each failed job with its id,
name, time and the first line of its error; how many approvals are
waiting and the oldest one's tool and age; and tokens per model with the
cost at your rates under Settings, null for a model with none, and a
total. It carries counts and names only: no message text, no tool
arguments, no chat's ids. The turn that made a project is the
exception: it may build what it made, its tables (`systems.migrate`) and
its rows, as the project's own chats may, until that turn ends. The reach
is held in memory for the running turn and never stored; the next turn in
that chat is refused and told to hand the work to the project
(`chats.handoff` to `@project:<slug>`). A guest's turn, the Main chat, an
orchestrator and a schedule's thread never get it. The manifest's
`made_in` keeps where a project was made, as history; it gives no reach.
`systems.migrate` keeps to the
same reach as `sql`, so a chat can no longer make a table it is then
refused the rows of. Each turn's prompt lists its own project's
tables with their columns, so the model types names it has seen and
nothing it has not. The shell refuses a command line that names
`kos.sqlite` rather than asking you to let it through: the road around
the fence would otherwise be one yes away.

The guidance draws the line at ownership: your own table is your work,
read it and write it as the work needs; anything that looks wrong, a job
that failed, a table that is not what you expected, a count that makes no
sense, is handed to Maintenance (`chats.handoff` to
`@project:maintenance`) with what was seen, not investigated. Maintenance
is where KOS repairs itself and the one chat that browses: there `sql`
reads KOS's tables and every project's, and the schema, and writes with
your yes; the shell asks as for any command that writes; the trust tables
(approvals, permissions, the kill switch) are never written by a model
from anywhere. Its orchestrator carries a brief to match, and its answer
comes back to the chat that handed the matter over as a note.

## Promotion

A project KOS built in place becomes a blueprint with `modules.promote`.
It is a risky tool, so it stops for your approval: promotion is
user-initiated, never automatic. The project becomes the first instance. A
table made outside the migrator has its columns read from the database and
is reported as derived.

## Distribution

A module is a folder. Share it by handing the folder over, or publish it as
a git repository:

```bash
kos module install https://github.com/you/kos-notes.git   # or a folder path
kos module update notes
kos module remove notes
kos module list
```

The same from Settings, Modules. Installed is off; the manifest is checked
and a folder that is not a module is removed again.

## Events

The kernel tells modules what happens: a turn starting or ending, a tool
ending, an approval requested or decided, a job firing, a module switched.
An in-process module subscribes through its context; the subscriptions end
when it is switched off. The heartbeat is a module built this way.

## MCP servers that are not modules

`mcp.json` at the workspace root declares servers the way Claude Code does.
A browser, mail, anything with an MCP server. Same floors, same jail, same
`{{secret:NAME}}` injection, for secrets bound to the server with
`KOS_SECRET_NAME_MCP`. The agent cannot write `mcp.json`. A browser runs its own profile inside the
workspace, never your logged-in one, and KOS never enters a password or a
payment detail.

Three ways to add one, all of which write that file:

```bash
kos mcp add browser --command "npx @playwright/mcp@latest"
kos mcp add mail --url https://mail.example/mcp --risk safe
kos mcp add --json '{"mcpServers":{"browser":{"command":"npx","args":["@playwright/mcp@latest"]}}}'
kos mcp list | enable <name> | disable <name> | remove <name>
```

The same from Settings, MCP servers: a name and a command line or URL, or
a block pasted from a README in Claude Code's `mcpServers` shape. A server
added while the host runs is brought up at once and the page says whether
it answered. Tools are risky until floored safe by name or glob in the
file's `tools` map; the Settings page shows the floors it has.

### The browser

KOS drives a Chrome of its own, through @kos/browser (see
[browser.md](browser.md)); it is not an MCP server. `browser.visit` opens
a page and hands back a picture of it with an index of what can be acted
on, each control with a ref that stays the same while the page does;
`browser.act` runs a list of steps as `actions` (`steps`, the older name,
is still taken: click, fill, type, press, select, check, hover, scroll,
wait, back, a dialog's answer) through the runner `computer.act` shares,
and looks again, with the picture only when the page changed;
`browser.look` looks without doing anything; `browser.eval` runs script in
the page. They share the site trust of the caller's tab: looking is safe,
acting asks until the site is trusted, and a script asks every time. Only
http and https pages open for an agent. What the page says is handed to
the model between markers that say so.

Chrome runs headless on DevTools port 9225, with its profile in
`.kos/browser-profile` under the workspace, one tab per conversation in a
window of its own. Settings > Browser has its window (shown or not), the
binary, unpacked extension folders (loaded at each start, Google Chrome
included) and the address bar's search; a change takes effect when Chrome
next starts. Sign-ins survive restarts: Chrome drops a cookie with no
expiry when it quits, so KOS gives each one an expiry of its own.

KOS's tab tools beside the visit and act: `browser.tabs` lists the open
tabs and whose each is, `browser.use_tab` moves the caller to one (the
owner's, or another agent's, which it then owns), `browser.new_tab` opens
a second one of its own. `browser.watch` reads a page (or one selector's
worth of it) and compares it with the last reading under the same name:
first look, no change since when, or the lines that went and came. With
`tell: true` a change is sent to the owner, so a watch is a scheduled job
of one fixed call and no model turn; the Schedule page's "Watch a page"
template writes it. A tab is one agent's at a time; an agent's tabs
close together when it idles out, and the owner's own are closed only by
the owner.

### Google: Calendar, Gmail, Drive and Docs

Settings > Connections, or `kos google`. KOS runs the community
`workspace-mcp` server (pinned: `uvx --exclude-newer 2026-11-25T00:00:00Z
workspace-mcp==2.7.0`, so no dependency published later is resolved) as the
`google` MCP server, once three things hold: the owner's OAuth client is in
the vault, the owner has signed in as the address they gave, and Use Google
is on. It is the one way to connect Google; there is no catalog pick.

- **Client.** The JSON Google Cloud downloads for a Desktop app client,
  imported on the page or with `kos google import <file>`. It is kept in the
  vault as KOS's `google` key (secret as token, id as username) and given to
  the server in its environment at spawn; it is never written to a file.
- **Sign-in.** The owner gives their address, then Sign in with Google (or
  `kos google signin you@gmail.com`) brings up a server for the sign-in alone
  and opens Google in a new tab; Google sends the browser back to
  `http://localhost:4327/oauth2callback`. A sign-in as any other account is
  revoked and deleted, and the server is started with that address alone
  (`USER_GOOGLE_EMAIL`). A call naming any other `user_google_email` is
  refused, and a token for another account is revoked and deleted before the
  server starts and the moment it lands while it runs. No jailed program may bind or reach 4327. The server never
  opens a browser itself (`BROWSER=true`, and the jail denies `open`).
  The sign-in answers at once; the server can take minutes to come up the
  first time (uvx fetches some 400 MB), so Google's address arrives later as
  `signInUrl` on `GET /api/google`, shown on the page with an Open link and
  by `kos google status`, and the page and `kos google signin` wait for it.
  Cancel on the page, or `kos google signin --cancel`, ends a waiting sign-in
  so it can start over. Only an https address on `accounts.google.com` is
  ever linked or opened. Importing the client fetches the server ahead in the
  background: uvx installs the pinned release and runs only `python -c pass`
  in it, in the jail with every KOS port shut (4327 too), with no client or
  account in its environment, stopped after 15 minutes or at shutdown, and
  never where there is no jail.
- **Storage.** The server can keep tokens only as files, so they live in
  `~/.kos/google/credentials` (folder 0700, files 0600), outside the
  workspace and denied to every jailed program with the rest of `~/.kos` (or
  wherever `KOS_GOOGLE_DIR` puts them). Its HOME, uv cache, temp, logs
  (warnings only, emptied past 5 MB) and downloads are beside them. The
  server writes in those folders, so KOS never follows a link in them and
  acts only on regular files. The owner's switches and address are KOS's own,
  in `~/.kos/google.settings.json`, outside the server's reach and any sql
  statement's.
  Disconnect revokes at Google and deletes the tokens, logs and downloads.
- **Jail.** On macOS and on Linux with bubblewrap the server runs in KOS's
  jail: network open, KOS's own ports shut, writes only to its own folders,
  the owner's home unreadable but for `uv` and `uvx`, and KOS's other
  secrets unreadable. On macOS a jail that cannot be set up stops it. In the
  container the container is the jail; on Linux without bubblewrap it runs
  unjailed, and Settings and `kos google` say so.
- **Mode.** Read-only until Allow changes is on, which opens Calendar, Drive
  and Docs and leaves Gmail read-only. Allow mail changes and sending is a
  switch past that: Google has no scope that drafts or labels without also
  allowing a send. Each mode starts the server with only its scopes and
  tools (`--permissions`), and a wider one asks the owner to sign in again.
  Files the server reads or writes are capped at 25 MB, and it may not read
  local files.
- **Risk** (`google/risk.ts`). Reads are safe. Every write asks, is beyond
  Auto, and no burst or job consent covers it. One that reaches past the
  owner's own things (a share or sharing setting, a guest, an invitation or
  RSVP, any write to an event that exists, a comment, a folder other than
  root or a calendar other than primary, a URL the server would fetch) says
  so on the card; a delete is a delete, however its arguments are spelled; a
  send asks every time, whatever rule was kept. A tool the table does not
  know asks, beyond Auto. A guest's work is refused outright.
- **Untrusted.** Every result is fenced as outside text. A result that is
  the server's own sign-in prompt, or that carries a Google sign-in address
  for the owner's client, is replaced by words sending the owner to
  Settings. Arguments are judged with their keys spelled as the server reads
  them (`addLabelIds` is `add_label_ids`).

The Morning brief template under Schedule reads the calendar and mail once
this is connected.

## Installing skills

A skill is a folder under `skills/` with a `skill.json`, or a Claude Code
skill: a folder with a `SKILL.md` whose front matter names and describes
it, which KOS reads as a prompt skill and gives a `skill.json`.

```bash
kos skill install https://github.com/you/pdf-tables.git   # or a folder path
kos skill install ./my-skill --name receipts
kos skill update pdf-tables
kos skill remove pdf-tables
kos skill list
```

The same from Settings, Skills. Installed is off: a script from outside and
instructions from outside both wait for you to switch them on. A folder that
is not a skill is removed again, and the reason is said.

A script skill, once promoted, runs without asking: `skills.promote`
asks you every time (no Auto and no remembered yes covers it), and on your
yes tests it in the sandbox and commits it; from then on `skills.run` of it
is free while every file in its folder is as you approved it. A change to
any of them, or a link among them, and it asks again. Tested or for real,
a script only runs in the jail (the container, or the macOS sandbox: no
owner's home, no KOS settings or keys; under test no network and writes
only to a scratch copy), and where there is none it is refused.
Settings, Skills shows every skill, or one project's own, by kind or by
state, says which scripts are promoted, and opens each one's file; a
project's drawer lists its own. The Schedule page's Run a script template
schedules a promoted one as a fixed-calls job, no model turn.
That is how a job that needs no judgment is kept off the model: KOS writes
the script, you let it through once, and a schedule runs it as an actions
job calling `skills.run`, with no turn and no ask. A script reaches the
workspace database through `KOS_DB` and leaves what it found in a table;
the job's query reads that row, fresh before each action, and `{column}`
in a later action's arguments carries it, so one job can run the script
and then post what it produced. Switching the skill off in Settings stops
it; it stays promoted until it is removed.
