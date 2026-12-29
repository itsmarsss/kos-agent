# Memory

KOS remembers in four layers, all in the workspace's SQLite file, all yours
to read and edit from the Memory page.

## The layers

**Log.** Every message in and out, kept forever, with who said it, in which
chat, under which project. Searched by words and by meaning at once (full
text plus vectors). A caller's words are kept at external trust: searchable,
never read as yours. Explicit forgetting hard-deletes, vectors included;
from the Memory page it is held two minutes for Undo first (out of every
read at once, `forgotten_at` on the claims), then swept for good.

**Claims.** What KOS believes: a key, a value, a kind (fact, preference,
decision), tags, and where it applies: everywhere (global), one project, or
one caller. A claim is never overwritten; a change supersedes it and the old
row stays as history. Each claim links to the log events it was drawn from,
so you can see why KOS thinks it. Trust says who it came from: you, an
agent, a tool, outside.

**Observations.** A long thread gets a dated note standing in for its older
exchanges, so the context stays readable. The covered log events are
shadowed, not deleted.

**Pages.** Memory in prose, under `memory/`: one page for you, one per
project, written from current claims. Edit a line in the form
`- key: value` and it reads back as your word.

## The jobs

Memory is maintained by KOS itself, as three scheduled jobs on the cheap
model class, on either engine: on the Claude Agent SDK engine a cheap task
runs on the cheap route's model when the engine can run it, else on the
engine's smallest. Each is off until you switch it on under Memory, Jobs, and each
has a brief you can read and edit on the Schedule page.

- **Read** (`kos.memory`, every six hours, and whenever enough is unread):
  reads what was said since it last looked, keeps what matters with
  evidence. A claim citing events it was not shown is refused by the
  harness. A fixed extractor is the floor when the job is off and
  background extraction is on.
- **Tidy** (`kos.dream`, nightly): merges claims that are one thing,
  archives what has gone stale, writes the pages. A contradiction it
  cannot settle from the values, or a project claim that may be true
  everywhere, it flags with what it would do and how sure it is. Sure
  enough (Settings, Memory & context: 80% by default) and it does that itself,
  on the record as KOS's under Memory, Decisions; below that the question
  comes to the Inbox with the lean in front of you. A lean to leave things
  as they are is carried out without asking, since nothing changes. A
  claim is a line, not a report: `memory.remember` refuses more than 600
  characters and points the detail to a page or a file, and a long one in
  a decision is shown short with the rest a press away.
- **Condense** (`kos.observe`, hourly): writes observations for threads past
  their budget.

A scheduled run is not started when it would be handed nothing: KOS reads
from the store what there is to do (long threads; events not read yet; pairs,
stale claims, pages you edited, pages missing or behind their claims) and
asks no model. Skipping saves tokens and settles nothing: a thing is done
only when the store says so. One a run was handed and left as it was is
handed to three runs, then rests and comes back about weekly, and at once
when it changes (its words, its name, or a day named in it passing). Runs
shows a skipped run as "nothing to do", or "nothing new; 2 left as they
were" while something waits. Run now always runs, and so does a job whose
brief you changed.

A thing counts as handed over only in a run that ended by itself: not one
that failed, was stopped or ran out of steps. Each answer of a job's tools is
sized to reach the model whole on both engines, and says how much is left. A
long conversation is read in parts, and `memory.observe` folds only the
exchanges it was given; `memory.mark_read` goes no further than the last
event it was given.
A job that runs out of steps three runs in a row with nothing done waits for something new or
the weekly round, and Runs says so.

A page is up to date only when every current claim of it is a line on it;
until then the job owes it. One that already has them all, and no line of a
claim that no longer stands, is noted as up to date with no model asked. A
line of a claim that was archived or forgotten keeps the page owed until it
is off; one that says something else under the same name does not. A line
under an older spelling, on a page from before KOS noted which lines are its
own, counts as yours and stays. `memory.recall` with `page` gives all of a
page's claims, in parts. `memory.page` refuses to drop a line whose claim
still stands, or words of the page that are no claim's and not KOS's own,
unless you asked in the chat for that line to go; and an edited page is read
back before it is written: a line typed since then becomes a claim, and one
nobody touched whose claim is gone does not. To have a claim's line off a
page, ask KOS: it stays off until that claim changes. One taken out of the
file is put back, since any chat can write the file.

A run that is started carries its brief, the job's own memory tools and the
time: no other tool, recall, projects or skills. It is handed what is due;
Run now is handed everything. A job whose brief you changed is a whole turn,
as any schedule's.

`kos eval memory`, `kos eval dream` and `kos eval observe` score each job on
a golden set, so a change to a brief is measured rather than felt. `kos eval
recall` scores what a turn is then given from a fixed store, with no model.

Every change a job, a chat or you made to a claim (changed, merged, archived)
is under Memory, Decisions, Changes, with what it said before.

## In a chat

Each turn is given what stands, the claims whose words match the message,
and the log moments that read like it. The chip beside the composer shows
exactly what came along.

- **What stands**: pinned claims and your own preferences in the scopes in
  play, up to eight, with half kept for your preferences however many pins
  there are; your own pins always stand. Pinning a claim puts it in every
  conversation of its scope: a global pin everywhere, a project's pin in
  that project, an agent's in that agent's chats.
- **What matches**: a word of a claim's key always matches it ("sister"
  finds sister and sister_birthday); a word in a value counts by how rare it
  is among the claims, so a word most notes share does not bring them all
  along, and a message of only "can you do that again" matches nothing. Among the
  matches, a claim stated recently, by you, ranks first. One answer per key,
  your word over anyone else's, then the narrower scope's, within about 3000
  characters.

Both engines log what you said and what KOS answered, so the Read job and
recall by meaning see every chat. A guest's words, and work another chat or
a schedule passed on, are not logged as yours.

## Backfill

`kos memory backfill --from 2026-11-02 --to 2026-11-22` logs owner turns
from those days that the log never got (the SDK engine logged nothing
then), read from the chats' transcripts, and has the extractor read them.
`--dry-run` says per chat what it would log and what reading it would cost,
and writes nothing; `--chat <id>` takes one chat; `--batches <n>` bounds a
run's reads (20 by default).

- Only the owner's own words are logged as theirs; a guest's, a passed-on
  hop's, a schedule's and KOS's own (old fix prompts included) are not.
- An answer in a chat that had read outside text by then (a page, a file
  or picture sent with a message, a guest table) is logged as outside
  text's, so a claim drawn from it is external.
- Words are scrubbed of secrets, by value and by shape, before they are
  logged or embedded.
- A turn whose message kept no time (before 18 November) is placed along
  when the chat's turns ended, as its spending recorded.
- Each claim is dated by its turn and never pinned. It is refused when
  anything happened under its key since (a write, an archive, a merge, a
  forget), over a pin or your own word, and, for a placed time, over
  anything the key ever held. A turn near an event you forgot is skipped.
- A marker per turn makes a rerun log nothing twice. The events are read
  by the backfill alone, so a run cut short goes on where it stopped; one
  no answer can be read for is passed over after three runs and reported.

## Callers

Another program can share the memory within a grant: its own token, the
global tags it may read, whether it may write global. It never sees a
project or another caller. `kos memory-mcp`, with the caller's token in
`KOS_CALLER_TOKEN` (not `--token`, which `ps` shows), serves the grant as
an MCP server. On KOS's own machine give it `http://127.0.0.1:<port>`, or
its `https` name: not `http` at its tailnet name, where another program could
hold the port. `@kos/client` has a `CallerClient` for the same.
