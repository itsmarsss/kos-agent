# Blobs

A blob is a responsibility KOS keeps for you, with a face. KOS has a face of its own; each thing it keeps up for you gets one too. "Keep an eye on this
listing", "handle my travel", "every Saturday, plan the evening": each needs
somewhere to live between asks, and that is what a blob is. KOS makes one
from the sentence; nothing about it is code, and nothing is written for any
one job. The shopper, the researcher and the Saturday planner are the same
four tools with different briefs.

## What one is

A folder of its own, `blobs/<name>/`, with a file `blob.md` in it that you
can read and edit. The rest of the folder is the blob's: it is told to keep
its notes and anything it makes there, the way a project keeps its files
in its own folder. The file:

```
---
name: price-watch
description: Watches one listing and says when it drops
tools: browser, memory
memory: own
task: cheap
schedule: 0 */6 * * *
prompt: Look at the listing and compare with what you remember.
---

You watch one Walmart listing for the owner. Keep the last price you saw in
memory. When it drops below the target, tell the owner once, with the link.
Never buy anything; that is the owner's press.
```

The head says what it may reach and when it runs; the body is its brief.

- `tools`: tool families it may use (`browser`, `memory`, `files`, ...).
  Absent is the full toolkit; `none`, or a line with nothing on it, is no
  tools at all. KOS leaves this unset unless you asked to limit the blob,
  and a rewrite that says nothing of it leaves it as it was.
- `memory`: `own` (the default) gives it a scope of its own, `blob:<name>`,
  read in its turns beside your global claims, so its working notes stay
  its own. `shared` is the ordinary rule: the project it is in, or global.
- `task`: `reasoning` (the default) or `cheap`, which model class answers.
- `schedule` and `prompt`: a cron expression and what it is told on each
  run. Without a schedule it works only when dispatched or spoken to.

KOS reads the file on every turn, so an edit is the next turn's brief. A
file that does not parse is listed as invalid with the reason, and its
thread carries on with what it had.

## Its face

Each blob has a face: a flat blob with two eyes and a small smile, whose
colour, silhouette, gait and eyes come from its name, so it looks the same in the rail, on its page, in
a chat header and in an `@blob:` chip, and no two look alike by accident.
It is alive rather than animated: one smooth shape that breathes, squashes
when you hover, wobbles like jelly when poked and settles, fidgets now and
then, looks at your cursor and leans in when you are close, blinks, and
grins with its eyes. The face says what it is doing: it glances
about while working, hops with a mark when it needs you, sags with slanted
eyes on an error, and sleeps when its schedule is off. With reduced
motion on, it holds still.

The silhouette grows from a word: the name, unless another is given. The
word picks the proportions and a few broad lumps (two, three and four
bulges round the body, weaker as they get finer, quieter toward the base
so it still sits flat), and lumps that would dent the body are eased back
until it bulges out all round. So any word gives a creature that is
organic and never a splat, and the same word gives the same one
everywhere.

Any of it can be set by hand, in the file (`face: hue 210, eyes sparkle,
gait 2, shape mochi`, or `colour #3b82f6` for any colour at all; hue 0 to
359, eyes round, half or sparkle, gait 0 to 3, shape any word) or in Edit
on the blob's page, where the dice beside Shape rolls a new word: a row
of colours to pick from, and Custom, which opens a picker of the page's
own (a square and a hue strip, with the hex) for any other. A picked colour
is the body as you chose it; its hue colours the accents around the blob,
and the eyes go pale on a dark body so they still show. The eyes and gait
are choices; what is left unset still comes from the name. KOS has a face of the same kind, in the sidebar, the
chat rail, the landing and the tab icon, set under Settings, General, Appearance.

The face is also a file: `face.png` and `face.svg` sit in the blob's
folder beside `blob.md`, drawn by KOS from the same numbers the dashboard
animates and redrawn when the look changes, so anything can reuse them. On
Discord a blob's messages wear it as their avatar.

## Where it lives

Each blob has one standing thread, `blob:<name>`, on the blob's own page
under Blobs, not in the Chats tab. Talk to it there as you would to any
chat, or from Discord, iMessage or SMS by starting a message with its name
(`@recap what did I get done`): the exchange lands in this same thread and
the reply comes back to you there tagged as the blob's, as is anything it
sends you with `notify` (its name in bold on Discord, its colour on a card;
"Recap: …" on iMessage and SMS). Its schedule runs in
that same thread, so a run can be watched while it happens and asked about
afterwards, and what the blob remembers is the blob's own.

## Who it belongs to

A blob is yours. A project can ask it for help, and the work it does is
still the blob's: it shows under the blob, never in the project's list of
chats as if the project had made it.

Asked by a project (by that project's orchestrator, or by KOS with a
project named), the blob works in a thread of its own for that project,
under the same brief. For that work it reads the project's tables and
files, exactly as a chat of the project would, and is told that what it
makes goes in the project's folder, so it lands with the project; its own
folder stays for its notes. It has one such thread per project that asks:
asked again, the task goes to the thread it already has, so its work for
a project reads as one thread.

That thread is listed on the blob's page under Asked by projects, named
for the project, and says "Asked by Career" over its messages. The project
keeps two short marks where it asked: a line, "Asked Follow ups to draft
the thank-you notes · Open", linking to the blob's thread, and when the
blob is done, a small card with the gist of its answer. The full answer
stays in the blob's thread. The project's orchestrator does not list or
search the thread among its chats and cannot archive or delete it, but it
may still read it and ask the blob more. On Discord the thread sits under
the blob's channel.

Whose a thread is follows from what it runs as: a thread that runs as a
blob is the blob's, and the project it carries is the one that asked.
Threads asked for before this was so moved under their blob with nothing
rewritten.

## On the dashboard

Blobs, in the sidebar, lists them with what each is up to and opens each
one's page: its thread, its work for the projects that asked, and beside the thread
its schedule (Run now, Pause), its file as fields (Edit), Open in Files and
Delete. `@blob:<name>` names one in a chat
or as a handoff target (`chats.handoff` takes it, as it takes `@chat:` and
`@project:`): the chat is told what the blob is for and where its thread
is. Coding sub-agents, the builds, are `@build:<id>` and live under Runs.

## How KOS makes one

The root, a project's orchestrator and the thread a surface talks to KOS
in (your Discord DM, iMessage or SMS) have six tools, and no other chat
does, so a blob cannot spawn more of itself:

- `blobs.list`: what exists, with what each is for and its state as the
  scheduler holds it: scheduled (with when it last ran and next will, in
  your timezone and in words, "today 18:00"), paused, or on request when it
  has no schedule. A schedule in the file
  says what was asked; only the job says whether it fires, so the list
  reads the job.
- `cron.set_check` has a script check before each run of a blob's schedule, so a run
  with nothing new starts no model (docs/modules.md, A script that checks
  first). It is kept with the schedule, never in the file, and goes when the
  schedule does.
- `blobs.create`: the file, its thread, and its schedule if it has one.
  An existing name is refused unless `replace` is set. With `report:
  always` (After each run, Tell me, on its page) every scheduled run's
  answer is sent to you on your surface, tagged as the blob's; otherwise a
  run's answer stays in its thread and you hear only what the brief says
  to tell you. Work you dispatch to a blob is always reported back when it
  answers.
- `blobs.dispatch`: a task to a blob. Sent from your own turn, while you
  wait on that chat, it is handed over: the chat gets a line linking to the
  blob's thread at once, and a short card of the answer when it answers
  (after its turn, if it is mid-turn). You are told as well only when you
  asked where that chat's notes are not shown (Discord, iMessage). Sent
  from anything else (a schedule's run, work another chat passed on), it
  waits for the blob's answer and returns it; if the blob stopped to ask
  you something, its card lands once you decide.
- `blobs.pause` and `blobs.resume`: the Pause button on the blob's page,
  for when you say it in a chat instead ("pause the recap", "wake watch
  back up"). A paused blob still takes dispatches; one with no schedule
  has nothing to pause, and is told so.
- `blobs.remove`: the file and the schedule go; the thread stays as an
  ordinary chat you can keep or delete. This one asks first.

A blob made from inside a project is that project's: `project: <slug>` in
its file. Every orchestrator sees every blob and may dispatch to any; only
the project that owns one, or KOS at the root, or Maintenance, may rewrite, pause, resume
or remove it, and the list says whose each is (`owner`) and whether it is
yours. A blob KOS makes at the root is KOS's own, and a project's
orchestrator is told to ask rather than change it.

KOS is told to tell a responsibility from a task: a question gets an answer,
an ongoing piece of your life gets a project, and something you want kept
up over time gets a blob. A blob keeps no tables or pages of its own;
work that needs them is dispatched into a project.

## What applies to it

Everything that applies to every other turn: the jail, the risk tiers and
approvals with their expiry, self-prompts per hour, the kill switch. A
purchase, a message to someone else, or anything else risky asks you, on
whichever surface you are on, however the blob was started. The web is
reachable through KOS's own browser: opening a page, scrolling it and
waiting for it to render are reads and run unasked, so a watcher can check
its pages every run on its own; clicking, typing or filling a form asks you
first, once per site if you say to remember it: everywhere, when said from
the blob's own thread, and within the project when said from a project's.
