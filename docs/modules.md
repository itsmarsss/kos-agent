# Modules

The kernel is primitives. A feature is a module.

## Built-ins

Tasks, sites, export and builds ship with the kernel and switch off under
Settings, Extensions, Modules. Off takes their tools away at once.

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
things in and is left out of the hash, as `.git` is. In the container `data/`
is also its home and its temp folder, and a module that ends for want of
something shows what it says it was refused on its row. It writes neither
`skills/`, another module nor the top's `node_modules`. What it keeps in
`data/`, a sign-in among it, is in the workspace's snapshots, but for
`data/.cache` and `data/.npm`, and other modules, daemons and commands can
read it: name a secret in `env`, not a file, where you can. A name in
`env` is letters, digits and `_`, and does not start with a digit: with any
other (`foo.bar`, npm's `//registry.example/:_authToken`) the module does not
start, and its row says so. Such a setting goes in the program's own
settings file instead. On a Mac, a name its shell keeps for itself
(`OPTIND`) stops it too, if the value is not one the shell takes. A link in the folder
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
under Settings, Extensions, Modules, or with `modules.instantiate`. A module with both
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
orchestrator and a schedule's thread never get it. So the Main chat, and a
schedule with no project, are not offered `sql`, `export.query` or
`systems.migrate` at all. The Main chat is told to hand such work to its
project; a schedule's run, and a blob's, is told as it starts which active
project each table's name belongs to, up to 20 of them, and to hand that
work over (`chats.handoff`). A job that works
with a project's tables belongs in that project. `kos.log` is offered in
Maintenance's chats alone. The manifest's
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

The same from Settings, Extensions, Modules. Installed is off; the manifest is checked
and a folder that is not a module is not kept.

KOS keeps in its own home where each came from. Update fetches it anew from
there and replaces the folder; the module's `data/` stays. It asks first when
the folder was changed since, names another address, or KOS has no record of
it (installed before Dec 27, or a workspace copied here); from the command
line, `--yes <word>` with the word it gives. Git's own settings are not used,
so a private repository is reached by ssh or `~/.netrc`, and files kept in
git LFS do not come. No redirect is followed: one that moved needs its address
now, and GitLab's want the `.git` at the end. A `node_modules` made in the folder counts as a change.

## Events

The kernel tells modules what happens: a turn starting or ending, a tool
ending, an approval requested or decided, a job firing, a module switched.
An in-process module subscribes through its context; the subscriptions end
when it is switched off. The heartbeat is a module built this way.

## MCP servers that are not modules

`mcp.json` at the workspace root declares servers the way Claude Code does.
A browser, mail, anything with an MCP server. Same floors, same jail, same
`{{secret:NAME}}` injection, for secrets bound to the server (A server's
token). The agent cannot write `mcp.json`. A browser runs its own profile inside the
workspace, never your logged-in one, and KOS never enters a password or a
payment detail.

Three ways to add one, all of which write that file:

```bash
kos mcp add browser --command "npx @playwright/mcp@latest"
kos mcp add mail --url https://mail.example/mcp --token
kos mcp add --json '{"mcpServers":{"browser":{"command":"npx","args":["@playwright/mcp@latest"]}}}'
kos mcp list | enable <name> | disable <name> | remove <name>
```

The same from Settings, Extensions, MCP servers: a name and a command line or URL, or
a block pasted from a README in Claude Code's `mcpServers` shape. A server
added while the host runs is brought up at once and the page says whether
it answered, and in a few words why not: `vault locked`, `no token`, `401,
token refused`, `not reachable`.

### A server's token

The form takes a token for a server at a URL: sent as `Authorization:
Bearer`, or alone in a header you name. It goes into the vault as an API key
bound to that server (`use.mcp.servers`), and `mcp.json` holds only
`Bearer {{secret:<handle>}}`. A key-like header written out in a pasted
block or a registry listing (`Authorization`, `X-API-Key`) goes the same way, and so do both
from `kos mcp add`, whose `--token` asks for one. With the vault locked or
not made yet nothing is written: the page asks for the passphrase there and
then sends the same again. An `env` value of a command's is written as given;
put a reference there for a secret kept in the vault.

The token goes to the scheme, host, port and path the server had when it was
bound. A URL changed in the file does not get it, even once the entry is
approved: set the token again from the server's row. Being bound is your yes
to that server's start with nobody there; "Use it when you're not there"
stays about turns. `KOS_SECRET_NAME_MCP` in the env file still binds by name.

What a server at a URL says is outside text (`untrusted`) from the start: it
is somebody else's program, so each result is fenced as words from outside.
A command's is not, as you run it. Any server's result taints the turn alike. Set either in the form or
the sheet; a pasted entry's own `"untrusted": false` stands.

Once added, a server's sheet opens on its tools. From the row's menu, Token
and tools changes the token, whether what the server says is outside text
(`untrusted`), and each tool: Off, Asks or Safe (`tools`). All ask until you
say so. Safe holds for a tool as it was then: described otherwise, or taking
other inputs, when KOS next lists the tools, it asks again and reads
Changed. The chips beside Tools set every tool at once and leave those that
are off as they are, unless all are; Asks there covers tools the server adds
later. A token changed or
deleted on the Secrets page restarts or stops the server at once. Remove
offers to delete the token too, when no other server or place has it. Plain
http is allowed, and the form says "Sent unencrypted" for any host but this
one.

### A tool that is off

KOS is not told of a tool that is off, in any chat, schedule or sub-agent on
either engine, and a call by its name is refused from the next one on, a
running turn's too. No Always, Auto or Safe runs it. An ask that waits for it
lapses when you say yes. The server's row says how many are off.

Off goes by the tool's name as KOS has it, so `Send-Mail` is off where
`send_mail` is. It stays when the server describes the tool otherwise, drops
it (the sheet then reads "Not listed now", and offers Off and Asks, as nobody
can say yes to what it is) or lists it again. A server cannot
say that it renamed one: the new name is a new tool. So while any tool of a
server is off, by name or glob, one that is new, or is not as it was when the
first was turned off, or as the sheet you turned it off in showed it, asks
until you set it, on a server that is safe whole too, and reads New. It stays New when the last Off goes, however that is: from
the sheet, by adding the server again, or by an edit you approve. On a server
that asks anyway it shows no New tag; added again as safe, that server runs the
tools it listed before and asks for the new ones. A server KOS sees for the
first time with nothing off has its first list taken as known. When the first
Off comes in an entry, pasted, by `kos mcp add` or by an edit you approve, no
sheet has shown you the tools, so each asks but those the entry names. KOS
keeps 500 tools of a server; past that, each it does not know asks and reads
New until you set it. The sheet then says so, and Start over there takes what is
listed as known; it ends that if the server lists 500 or fewer now. Those that
ask go on asking, and a safe one that changes still asks. Removing the server
ends it too. A tool with a `*` in its own name is never safe: it would be a glob. A tool with a name over 256 letters asks until
you set it too. All ask, a safe server and a safe glob leave an off tool off; only its own Asks or Safe turns it on. Turning a tool
off drops its Always, so set to Asks again it asks, and an ask of it is not
asked again from Runs while it is off.

A server added again under its name, from the page or by `kos mcp add`, keeps
its off tools off, unless the new entry has those tools in its own `tools`.
Remove it first and it starts clean.

In mcp.json the off tools are listed in `off`, by name or glob, and stand in
`tools` as `risky`, since a KOS from before Off reads `tools` alone. Such a
KOS finds the entry changed and waits for your yes, and then asks for those
tools. If it writes the file, Off is lost: those tools ask from then on, in a
newer KOS too, until you turn them off again. It does not know which tools are
New either, so each save of a server writes its New tools in `tools` as `risky`
too. KOS takes those it wrote out again, at a later save, once the server lists
them no more; one you set stays. Not written are those that came after the last
save, and any of a server past the 500: from your yes on an older KOS runs them
unasked on a server that is safe whole, and a newer one then takes them as
known. So save such a server's sheet, or set each New tool, before you go back
to an older KOS. KOS changes only the entries it must in mcp.json: the file's
shape, what KOS cannot read there and fields it does not know stay. An
edit to `off` by hand waits for your yes like any other.

Off is for the servers in mcp.json. A connected account's tools, a workspace
module's and KOS's own have none: switch the account, the module or the
built-in part off.

### A server that goes and comes back

Servers come up side by side, behind KOS's start, each with 60 s to connect
and list its tools. One that is not there is tried again by itself: after
5 s, then twice as long each time, up to 5 min. Its row says when. It is not
tried while only you can help: its token is refused, the vault is locked, its
program is not installed, or it is off.

A server that restarted and lost KOS's session refuses the next call. If it
refuses a ping too, KOS connects again, checks the tools as at any start, and
sends that call once more. No other failed call is sent again, as it may have
been done; its error says so.

### Asked at the root

KOS at the root and a project's orchestrator hold no server's tools; the
chats they start do. Each turn they are told which servers those chats reach:
by name, with its tools' names (only their number for an `untrusted` one), or
that it is down or waits for the vault (`kernel/reach.ts`). One that is off is
not named, those waiting for your yes are only counted, and a project is told
only of its own. A question goes to a chat and its answer comes back in the
same turn (`quick`, on `chats.create` and `chats.dispatch`), for a minute of
that turn at most. Stop in that minute stops the chat's work too. After it, or
when you say more or are asked something, the answer lands in the chat you
asked in, as any handed-over work does.

A chat KOS made with `quick` is archived a day after its last answer, with
everything in it (`kernel/quickchats.ts`). KOS still finds it, and asking it
more brings it back. It stays in the list once you write in it, hand it work,
rename it, change its settings, answer its ask, open it on a surface or take
it out of the archive; once KOS gives it work that is not `quick`; while it
works, has work waiting or asks you something; and when it did anything not
known to leave nothing behind: a file, a download, an artifact, a schedule, a
reminder, a blob, a message to anyone but you, or a call of a server's tool,
unless you marked that tool Safe and its server says it only reads.

### A server that says to wait

A request to any HTTP server answered with 429 is sent once more after its
`Retry-After` (seconds or a date), when that is 30 s or less and inside the
call's own time; Stop ends the wait. Otherwise the error tells the model how
long to wait.

A server starts only as the owner approved it. Adding one in any of these
ways approves it; one that comes into the file or changes there by other
means (an editor, a command, a copied workspace) does not start. It waits
in the Inbox with all it would run, open to approve as it is as good as
full access, and Settings says so on its row. What looks like a key is
hidden there and named as hidden; the value is in the file. For a changed
entry the ask says what changed. A no leaves it off; turn it off and on
there to be asked again. Only the switch and `kos mcp enable` turn a
server on: `enabled` changed in the file asks too.

KOS keeps a record of what was approved in `~/.kos/servers.json`, as
hashes. Without one nothing starts: at the first start after the upgrade
that brought this, in a workspace moved or copied here, or once the file
is lost, each server that is on asks once ("Server in mcp.json").

A command runs in the sandbox, on a Mac and in the container. It may use
the network, the workspace but for KOS's own files, `.env`, and (to write)
`skills`, `modules` and `node_modules`, and whatever its entry names by a
whole path: a folder to read and write, a file too, a program with its
package to read, a script in no package alone. A named folder may hold the
workspace: KOS's own files in it stay shut. An entry that names your home, a
folder that holds it, `~/.claude` or `~/.kos` does not start. Its home is
`~/.kos/server-folders/<server>-home`, its own, with what `npx` and `uvx`
fetch and any sign-in; no other server reads it. When its command or
arguments change, a version among them, it starts with an empty one, and what
was there is kept in `<server>-was`, the last such copy alone; its row says
so. Put back as it was, it has that again, and the other is the copy. `env`
alone changed keeps the home it has. A server gone from `mcp.json` by hand
leaves the same copy at KOS's next start, removed a week or more after. Removing it in Settings or with
`kos mcp remove` removes all at once. Data worth keeping belongs in a folder
the entry names. KOS's own program is read-only to every server.

KOS keeps where each path an entry names led when you approved it. One that
leads elsewhere later, or that was not there and appears as a link, asks
before the server starts again, with the new place on the card. A path
through a link that an update moves asks too: name the place itself.

When a server will not start, its sheet has the last lines it printed.

In the container two things differ. It reaches KOS's own ports, as Landlock
knows no address. And it writes in the folders that were at the workspace's
top when it started, not at the top itself: turn it off and on for a new one.
A server by address is held by no sandbox: it runs elsewhere, and gets what
its tools are given.

One that needs more, an app on a Mac, Docker, a file beside the one it
names, fails with the system's own words, and KOS says the sandbox may be why. Its sheet has "Run outside the sandbox"; `kos mcp add ... --outside`
does the same. A headless Playwright server runs inside. Outside, one can read KOS's keys and your files. That is part
of what you approve: `"outside": true` put in the file by anything else
asks first, and one in a block you paste is left out. Where there is no
sandbox to be had (Linux without bubblewrap, outside the container) a
command starts only outside.

A server starts in a folder of KOS's own, not in the workspace, where
a planted `package.json` could stand in for the program `npx` is asked for.
What it writes there stays, a login in a folder such as `.auth` too, but for
what a start could read: code, `*.config.*`, names such as `package.json`, and
the dot-names a runner takes (`.npmrc`, `.env`, `.venv`, `.git`; the list is in
`tools/mcpfolder.ts`). Those are moved at each start to
`~/.kos/server-folders/<server>-aside`, which replaces none and which KOS never
empties, and the server's row says so. A `cwd` of its own keeps them in place.
Give it whole paths, or name
the folder it starts in with `cwd`, from the workspace's top:

```bash
kos mcp add --json '{"mcpServers":{"mine":{"command":"node","args":["tools/s.mjs"],"cwd":"."}}}'
```

An entry that names such a path with no `cwd` does not start, and its row in
Settings says what to write. Add it again under the same name to change it.

`mcp-server-git` gets a git of KOS's own (`sandbox/gitrun.ts`), whoever wrote
its entry. It runs no program a repository names, so a commit is not signed, no
hook checks it, and attributes are not read: in a repository with git LFS,
`git_add` stores the whole file in place of its pointer, and line endings are
kept as they are. Commit there through `shell.run`, which has the hooks but the
same limit on LFS, or in a terminal. Versions before 2026.11.11 run the commit
hooks themselves. Where that git cannot be made, with git older than 2.31 say,
the server does not start and its row says why. A server `uvx` fetches from a
git address (`--from git+https://...`) cannot be fetched with it. To have an older entry take a newer one:

```bash
kos mcp add --json '{"mcpServers":{"git":{"command":"uvx","args":["mcp-server-git>=2026.11.11"],"cwd":"."}}}'
```

Tools are risky until floored safe by name or glob in the
file's `tools` map, or tool by tool in Settings.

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

Chrome runs headless, spoken to over a pipe, with its profile in
`.kos/browser-profile` under the workspace, one tab per conversation in a
window of its own. Settings > Devices > Browser has its window (shown or not), the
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

### Connected accounts: Google and Microsoft

Settings > Connections, or `kos connections`. Several Google and Microsoft
accounts, personal and work or school, each read-only through its own
pinned, jailed MCP server (`workspace-mcp==2.7.0` for Google,
`@softeria/ms-365-mcp-server@0.190.5` for Microsoft), its own tokens under
`~/.kos/connections/<id>` and its own calendar source. KOS is each
server's MCP client and offers the model its own `connections.*` reads,
never a server's tools. docs/connections.md is the contract: the routes,
statuses, sign-ins, admin approval, the tools, and the owner's Google Cloud
and Azure setup. It is the one way to connect either; there is no catalog
pick.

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

The same from Settings, Extensions, Skills. Installed is off: a script from outside and
instructions from outside both wait for you to switch them on. A folder that
is not a skill is not kept, and the reason is said. Update works as a
module's does (Distribution, above).

A script skill, once promoted, runs without asking: `skills.promote`
asks you every time (no Auto and no remembered yes covers it), and on your
yes tests it in the sandbox and commits it; from then on `skills.run` of it
is free while every file in its folder is as you approved it. A change to
any of them, or a link among them, and it asks again. It loads Node's own
modules and files in its folder, nothing else: a package or a file from
elsewhere in the workspace is refused, as it runs and before it is
promoted, by name, and its row says so. Put packages in the skill's own
folder, without links: `npm install --no-bin-links`. Tested or for real,
a script only runs in the jail (the container, or the macOS sandbox: no
owner's home, no KOS settings or keys; under test no network and writes
only to a scratch copy), and where there is none it is refused. In the
container a script cannot make a new file or folder at the workspace's top,
as a command cannot: only inside the folders there.
Settings, Extensions, Skills shows every skill, or one project's own, by kind or by
state, says which scripts are promoted, and opens each one's file; a
project's drawer lists its own. The Schedule page's Run a script template
schedules a promoted one as a fixed-calls job, no model turn.
That is how a job that needs no judgment is kept off the model: KOS writes
the script, you let it through once, and a schedule runs it as an actions
job calling `skills.run`, with no turn and no ask. `KOS_DB` is a script's
own copy of the project tables, made for the run and removed after it, and
a script leaves what it found in a table there. When it exits 0, the rows
it changed go into KOS's database, all of them or none, before the run is
over; ended any other way, none do. If something else changed one of those
rows meanwhile, the run fails and names it. So it is where another row took a
new row's id: the script may have kept that id somewhere, where it would now
mean the other row. A table with no `INTEGER PRIMARY KEY` has no such id, so a
log is best made so.
Putting the rows in may hold KOS's database for 2 seconds, enough for some
200,000 rows; a change that needs longer is taken back and the run says so.
A run that fails so has still done the rest of its work, such as a message
sent or a file written: write that part so that a repeat does no harm. Two
scripts that name the same table take turns, for 10 minutes at most, and the
one that gives up names the one it waited for. A script gets every project table its code names, its own
projects' (`projects` in `skill.json`) and those of no project, or every
project's if it names no project. A table over 32 MB is copied only if the
code names it. It may make, change and drop plain tables and indexes, but
not triggers, views or virtual tables, nor a table named `kos_...`. KOS's own tables (`crons`,
`chat_sessions`, `runs_log` and the like) are not there: a script that names
one does not run, and its row says which. Its 30 seconds do not count the
copy, or the wait for another script. Scheduled,
the job's query reads that row, fresh before each action, and `{column}`
in a later action's arguments carries it, so one job can run the script
and then post what it produced. Switching the skill off in Settings stops
it; it stays promoted until it is removed.

### A script that checks first

A schedule that asks KOS, a blob's included, may have a script skill check
first (`cron.set_check`): its run starts the model only when the script finds
something new. Tell KOS in a sentence ("only wake up for this when something
changed"); it writes the script and asks you once, on a card with all of it,
the project tables it is given and that it has the network; Approve waits until
all of the script has been on screen. On your yes it runs once for real, is
kept as promoted, and its first reading is the start. Check first in the
schedule's editor picks one you promoted already, or takes it off.

The script reads its last reading (JSON, `null` the first time) from the
file `KOS_CHECK` names, looks, and prints one line of JSON last:
`{"news": "what changed" or null, "seen": <its reading>}`. It runs in the jail
with the network, its own folder and a copy of the tables its code named when
you said yes, sees nothing else of the workspace, and keeps nothing it writes:
KOS keeps the reading, in one write with the news (8,000 characters of news,
64 KB of reading). It must fail when it cannot read what it looks at, since
`null` means nothing new.

- Nothing new: no model, none of the hour's runs, and Runs says "nothing new".
- News: the turn starts with it beside the job's prompt, as outside text.
  It waits until a turn it was handed to ended well, over failures and
  restarts; later news is added to it.
- A check that fails, runs out of its 30 seconds, was changed since your yes,
  or is switched off or gone fails the run, which says why and reaches you as
  any failed job does; what the script itself said is on the run alone. News
  already waiting still goes to its turn.
- Run now, a hook too, runs the check, and then the turn whatever it said.
- A condition is read before the check, and again before the turn.

A KOS from before this ignores the check and starts the model every run. A
blueprint does not carry one.
