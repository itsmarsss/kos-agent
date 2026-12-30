# The dashboard, page by page

The sidebar is the map. `⌘K` opens search and commands from anywhere.

## Keys

`?`, with nothing to type into, opens a sheet of every key there is, by
where it works (`shortcuts.ts`, the one list; a key added to a page goes
there too). `/` goes to the page's search. Escape shuts the menu or sheet
on top and nothing else: it never decides anything. A sheet takes the
focus as it opens, keeps the tab key while it is open and gives the focus
back to what opened it; arriving on a page the focus goes to a chat's box
or the page's region, never back to the top of the document.

## Search and commands

`⌘K` is one box. Nothing typed, it offers the likely actions and the latest
things. Typed, it shows at once what is named that way (actions, pages to
go to, and the @ menu's index: projects, pages, files, chats, schedules,
sites, blobs, builds, channels, approvals), and under them **Everywhere**,
which fills in as the host's full-text search answers, one source at a
time, best first across all of them:

| Prefix | What it searches | Opens |
| --- | --- | --- |
| `msg:` | what you and KOS said in every chat the list shows | the chat, scrolled to that message and lit |
| `text:` | the workspace's text files, as the Files page's Contents search reads them | Files, the file in Quick Look at that line, lit |
| `memory:` | claims, as recall finds them, and the memory pages | the claim on Memory, or the page on its Pages tab |
| `run:` | turns and jobs by their name or error, and tool calls by what they were given | the record over Runs |
| `secret:` | the names of secrets: the vault's while it is open, and the env file's | the secret's sheet |
| `settings:` | the Settings index the Settings page searches | the section |

Each row says its kind and, under its name, the words around the match
with the match marked, two lines at most. A prefix asks that source alone
and leaves names out; the @ menu's prefixes (`file:`, `chat:` and the rest)
ask names alone; `>` is actions only. The actions include each page's
create (New project, New schedule, New claim, which open the page with
`?new` on its address and its sheet open), the theme, Quick ask, KOS's
browser and the keys. The foot of Everywhere says which
sources are still being read, which did not answer in time, or that none
holds the words. The arrows move, the row under the cursor stays put as
rows arrive, Return opens it and Escape closes.

Full text starts at two characters and waits 150 ms on typing. The host
answers `GET /api/search?q=&kinds=&limit=`: each source (`msg`, `text`,
`memory`, `run`, `secret`) gives at most eight hits, all of them answer
within 800 ms or are named in `late`, and each hit carries its words as
plain text with the matched stretches as offsets, never markup, and the
target it opens. The fences are the pages' own: only the owner's chats,
files through the jail without KOS's own files, `.kos` or any hidden name,
claims and pages from the memory store, and a secret's label and handle,
never its value or hint; a locked vault lists only the env file's names.

## Chats

Opening KOS opens a conversation. With nothing open, the landing is a
composer: type, press Enter, and a chat is made, your message sent, the turn
under way. Shift+Enter is a newline. Attach a picture, a text file or a
document: a PDF is read as its text, page by page, on the way in, and a
Word, Excel or PowerPoint file as its paragraphs, rows or slides; the same
holds for one sent on Discord or found in the workspace or at a url.

The list on the left, in one scroll:

- **Search and New chat** sit at the top. Search filters every section at
  once, opens them while it shows what matched, and hides the ones with
  nothing; Escape clears it. New chat (the square beside it) opens the
  landing.
- **KOS** routes work across your chats. Ask it for something that belongs
  in a project and it hands the work on. Under it, each messaging surface's
  own thread (Discord, iMessage), with when it last spoke.
- **Projects**, by name, each with its mark in its colour. A row opens the
  project's page, its overview. A dot says one of its
  threads is working. The + beside the heading makes an empty project, the
  same dialog the Projects page has; hover a row for Delete project (asked
  once beside it).
- **Scheduled** holds the threads jobs run in, folded by default; folded,
  its heading still says how many are running. Standing blobs are not
  listed here: each has a page of its own under Blobs.
- **Chats**, newest first. Hover a row for Rename, Duplicate, Hand off
  (KOS drafts a brief of the thread; you pick a chat or project, edit it,
  say what that chat should do with it, and it goes over as a message
  from this one; a chat does the same with `chats.handoff`, which asks
  you once per target), Archive,
  Delete (two presses).
- Every heading folds, and the rail remembers which you folded. Each row
  has the same shape: a face, glyph, mark or dot, the name, then what it
  is doing.
- **Maintenance** and **Archived** wait at the foot. Maintenance is where
  KOS repairs itself, so it is not among your projects. Archive from a
  chat's header gives you eight seconds to undo.

On a phone the list is one: KOS, then what needs you, then the newest, a
project among the chats at the time its latest chat moved.

- **Chips** over it cut it to Projects, Chats or Schedules, and scroll
  sideways where they do not fit. A schedule's thread is under its own chip,
  whose dot says one has something unread; in All it shows only while it waits
  on you, or has failed and you have not seen it.
- The chip is in the address (`#/chats?show=schedules`), so Back and a reload
  land there. Nothing in the list moves while a finger is on it.
- **⋯** holds New project, Maintenance and Archived, which is a page of its
  own (`#/chats?view=archived`).
- **Hold a row** for its menu, on every row: a project's is the one its row has
  on the Projects page, a schedule's edits it, KOS's and a surface's open and
  configure. Letting go opens nothing.
- **New chat** is a chat with nothing in it yet: the message box is the one
  every chat has, with Ask KOS, New chat and New project on it. The chat it
  makes gets the mode its chip shows. A command typed there changes no chat's
  settings or history: `/mode` sets that chip, KOS refuses one about a chat
  (`/clear`) with "Needs an open chat", and one about none (`/status`) runs in
  KOS's chat.
- What a turn made stands in the thread, a row that opens it. A project's are
  all in the panel its chat's name opens; KOS's own are under Artifacts in the
  menu a hold on the name opens.

In a chat:

- The header says where it sits: an agent names its project, a project
  chat says it orchestrates the project. When it began and was last used,
  and what it is for, are at the foot of its ⋯.
- **Tokens** stand at the end of a chat's header: new over cached. New is
  what was not read from the cache (what was written to it included) and
  the output. A press opens this turn beside this chat, the sub-agents'
  part, and how much of the model's window the last message took. The
  chat's figure is every use recorded under it, KOS's own small calls for
  it (its name, its memory, a compaction) among them, since
  the chat was made; the turn's is its own
  messages and its sub-agents'. A sub-agent's messages are not streamed, so
  what it writes shows once the turn ends; until then its part is what it
  was sent. It is told as each model message starts and
  ends, to the dashboard alone, never on a channel. A turn's messages
  are filed under its own chat; a small call made with none named goes to
  the chat KOS is in, which with two at once can be the other. The rows are `token_usage`'s.
- On a phone the header is the one every surface has: KOS, or "Can't reach
  KOS" in its place, with an amber hand and count for what waits on you
  and an amber globe where the chat read outside text, over the chat's
  name. Press the name for your chats, a sheet from the foot; hold it for
  the chat's own actions.
- A message sent from Discord, a phone or another tab shows in the chat
  the moment its turn starts, marked with where it came from, rather than
  when the turn ends. One sent while a turn is already running waits
  under it, marked queued and with where it came from. One of your own words
  can be taken back to the box, its files and its quote with it, until its turn
  starts, and then does not run (`POST /api/pending/take`). Any that waits,
  a guest's or another chat's too, can be dropped (`POST /api/pending/drop`);
  its files stay in `uploads/`. KOS's own line after a decision of yours cannot.
  The list says how many wait in each chat, beside the dot,
  as Discord says queued on the message itself.
- In a project, the rail lists its overview, its orchestrator and its
  chats; its schedules are in the panel on the right.
- KOS answers in a house voice on every surface: the answer first, short
  sentences, bullets and headings only where a reply has parts, no
  preamble and no em dashes. An em dash it writes anyway is rewritten on
  the way out, outside code, as the pause it stood for.
- **Configure**, in the chat's ⋯ (and `/tools`), opens a sheet from the
  right, from the foot on a phone, the same for a chat, a project's chat
  and a blob's thread: the chat's name over its rows
  ([design.md](design.md), Rows first). Model (on an engine with models of
  its own, this chat's over the default; on the API loop the one model every
  chat runs on, with a pick the chat still carries from an engine to clear);
  Mode (Ask or Auto, how long Auto lasts, Start sessions too); Brief
  (standing instructions, added to the system prompt for this chat only);
  Tools (Everything, None, or a switch per group, a group partly on saying
  how many, each family under Tool families). Thinking at its default and
  Tools at Everything wait behind More. Its ⋯ has Rename where the host lets
  the thread be renamed (not KOS's, a project's, a blob's or a schedule's
  own), Model settings and Reset to defaults. Brief and Tools are only read
  here wherever KOS sets them itself and an edit would be gone by the next
  turn, the chat's `setBy` saying who: a blob's thread, both, from the
  blob's file ("Set by its blob", with Edit <blob> opening where they are
  set); KOS's own chat, its brief ("KOS's own"; its tools stay the owner's);
  a guest room, both, from the chat it stands beside ("Set by its room",
  with Its home chat while that chat exists); a schedule's thread, its
  tools, from the job on each run when the job was given a scope ("Set by
  its schedule", with Its schedule). A scoped chat is told its own
  limits so it says "not here" rather than improvising.
  It is one draft and one write: nothing is sent until Save, and then only
  what changed, as one change KOS makes whole or not at all. A
  row that differs has the dot, and the foot names each thing that lets the
  chat do more ("Adds Run code, goes ahead without asking, Start sessions
  too"); how long Auto lasts is on its row and counts from the save. The
  toast says all that changed. With any such thing the button reads Allow and save, and only a
  press on it saves: a tool family added, Auto set, Auto that may last
  longer, sessions started too; it is asked again at the
  press, since an hour from then may end later than one from when it was
  drawn. Longer is a later clock time, until off
  after anything, and this task against a clock time either way round,
  since a task may outlast the hour. A sooner clock time, anything after
  until off, sessions off, tools taken away, a name, a brief and a model
  are a plain Save, which Enter in the name makes too. A change KOS refuses
  (a model its engine cannot run) writes nothing and is said on its row.
  The settings have a version, moved by every write to them from any
  surface (the message box's menu, `/mode`, a rename, a schedule), and by
  every end of Auto: with its task, by the clock, by Halt KOS, whichever
  process threw it and whether or not it was released before anything
  read it (the switch counts its flips). A save is held against the
  settings as they are when it arrives, the mode read first. While KOS is
  halted Auto is refused, here and in the message box's menu ("KOS is halted.
  Resume it, then set Auto."), rather than saved and then cleared. Written
  elsewhere while the sheet is open, they come in under the draft: what
  was not touched here follows them, what was stays, and the sheet says so
  ("Changed elsewhere: Tools. Save keeps yours."). A save made
  over an older version is refused whole and treated the same way, the
  line and the button worked out again, for another press; a press in the
  half second after does not count. While a save is on its way the fields
  are held and the sheet stays. A changed draft is asked about before it
  is left (the ×, Cancel, Escape, Back, another chat opened under it), and
  on a phone a pull does not shut it. The name is also the page bar's
  Rename, and the model and mode the message box's menu, which sets theirs
  at once.
- `@` references a project, page, file, schedule, chat, site or blob.
- `#` names a channel on your Discord server, written as Discord writes
  it (`#leetcode`): the picker offers the channels, the chip opens the
  channel on Discord, and the turn is told what the channel is, who reads
  it and whose home it is. A `#` that names no channel (`fix #3`) stays
  words.
  `/` opens commands: `/new`, `/chats`, `/switch`, `/rename`, `/archive`,
  `/compact`, `/clear`, `/tools`, `/help`. `/clear` and `/compact` take the
  chat out of KOS's context without taking it off your screen: what was
  said stays above a dashed line saying so, and KOS starts afresh below it.
  What is said while `/compact` writes its summary stays below it; `/clear`
  waits for a chat that is working, as Edit and Retry do.
  A chat deleted outright takes that with it.
- A reply renders as markdown: emphasis, code, lists, quotes, tables, and
  two things Discord has that a chat wants too: a line starting with
  `-# ` is small print, and a time token (`<t:2026-10-19T07:30:R>`) shows
  on your own clock, "in 3 hours" or the date, with the full date on hover.
  Math in LaTeX is typeset: `$...$` in a line, `$$...$$` or `\[...\]` on
  lines of its own. A price is not math: `$5 and $10` stays as written.
- A message that was not typed here says where it came from, in a small
  line under the bubble: the channel, thread or DM on Discord (the channel
  a link to it), iMessage, SMS, the schedule that fired (linked to its
  job), the chat that sent it (linked), or a guest's name and the channel
  they wrote in. The line is there from the moment the turn starts, not
  only once it ends. A message you typed here carries no line; that is the
  ordinary case, not a label.
- While a reply is being written the view follows it only while you are
  at the bottom: scroll up and it stays where you put it.
- A file attached to a message is kept, as it came, under `uploads/` in
  the project the chat belongs to (the blob's folder for a blob's thread,
  the root's `uploads/` otherwise), and the turn is told the path, so a
  later turn or another chat can open it. On a Discord server the same
  file is uploaded under the mirrored message. Clicking the attachment in
  the chat opens it in the same window the Files page opens a file in: the
  file itself, a PDF in the browser's viewer, an Office file as its text,
  with Open in Files and Download, and File | Raw to see the words KOS
  reads out of a document instead of the document.
- Under the message box's plus: files, commands, mentions, how full the
  conversation is, and what memory the last turn was given. Open that to
  see each claim with its scope and the log moments that came along. The
  chip beside the plus is the model and the mode, in one menu.
- Where your browser has speech recognition the box has a microphone: a
  press, or a hold, sends what you say; hands-free listens again after
  each thing said until you mute it, press the cross or Escape (which
  keeps the words), or go to another chat, whose box is its own: what you
  had typed, attached or said stays in the chat it was for, other pages
  opened meanwhile or not, until the page is reloaded. A Stop leaves hands-free as it was, muted or not. Unmuted,
  hands-free carries on from the words the mute held: what is heard next
  follows them, and all of it goes at the pause. With anything of yours added,
  and for whatever else is in the box, a Stop's words too, only Send takes it,
  and what is heard next is a message of its own. The tab's
  title says when a tab out of sight is listening. It is the browser's own recognition. Where that cannot stay on the
  computer, the first press hears nothing and says where your voice goes
  ("Sends your voice to Google."), with Allow: Escape, typing or the
  microphone again puts that away until the next press. Asked once in each browser,
  and forgotten with the site's data. What it hears is sent as heard, as from KOS for
  Chrome ([browser-extension.md](browser-extension.md)): never a command,
  held for your yes where it was heard while KOS worked a device of yours,
  and what a Stop, a mute or a lost line cut off waits in the box, marked.
- What looks like a card number, a key or a password is not sent the first
  time, typed or said: the box says so and, with the vault open, offers to
  keep it as a secret. Send again sends it.
- A tool call that needs a yes shows who is asking (the blob, the project's
  chat, or KOS itself), then Approve, Always and Deny in place. The same
  name heads the prompt on Discord, iMessage and SMS.
  Always remembers the decision for that shape in that project. Once a
  turn has read text you did not write (a page, an email, a guest's
  message, rows guests wrote), no Always, burst, job consent or Auto covers
  what it does next that reaches outside, and its card says what it read:
  "After reading: an email from x@y, a page on example.com". The chat
  keeps that taint: its header says "Read outside text" (an amber globe on
  a phone, in Chrome and on the Mac), which opens **Trust this chat
  again**, until you press it (or `/trust`, `/clear`, a new chat). See
  [security](security.md#taint-the-chat).

## Browser

KOS browses the web through one real Chrome, a tab per agent, and you can
watch any of them. The sidebar's **Browser** opens a window with a strip of
the open tabs and whose each is; the one you pick streams live as that
agent moves, the title line says what it is doing, and the window opens on
its own the first time a turn works a page in KOS's browser (close it, and it
stays shut for that turn). A turn working in your own Chrome never opens it,
nor does a turn only listing the tabs: opening it starts KOS's Chrome. The working agent's tab is shown first. Drag the header to
move it, pull an edge to resize it; it remembers where it was. Maximize
fills the page (double-click the bar does the same), Full screen takes the
whole screen, and when the browser has several tabs a strip under the bar
says which one you are looking at. The page is rendered at 1600 by 1000 and
drawn at your screen's own pixel density, so it reads at any size.

`⌘⇧B` shows and hides the window. **Following** keeps it on whoever is
working; pick a tab yourself and it is **Pinned** until you say follow
again. Each browser step in a thread keeps a small picture of the page as
the agent left it, under the turn's steps; click it to see it large. That is the
record of what a reply was looking at.

**Your own tabs.** The strip ends in a **+**: a tab of your own, nobody's
until you send an agent to it. Under the strip is an address bar with
back, forward and reload beside it: type an address and it goes there,
type words and they are searched (DuckDuckGo unless Settings > Devices > Browser
says otherwise), press Enter with no tab open and one is made. Every tab
has an **x**; closing an agent's gives it a fresh one on its next step.
Your tabs are dashed in the strip and are never closed for being idle.

**Pointing an agent at a page.** Type `@tab:` in any chat and the picker
lists the open tabs by their page, with whose each is. The agent is told
what the tab shows and takes it over with `browser.use_tab`, so "look at
@tab:… and tell me what it says" works on a page you opened yourself, or
on another agent's. The chip in the thread opens the window on that tab.
Agents can list tabs (`browser.tabs`) and open a second one of their own
(`browser.new_tab`); an agent's tabs all close together when it idles out.

**Settings > Devices > Browser** runs the Chrome: show its window on this machine
(headless otherwise), which binary to run, unpacked extension folders,
and the address bar's search. Extensions live in KOS's own profile and
stay. The sure way to install one is to show the window, open
`chrome://extensions` (there is a button for it), and use the Web Store
or Load unpacked; the folders list uses Chrome's `--load-extension` flag,
which Google Chrome 137 and later ignores while Chromium and Chrome for
Testing honour it. **Restart the browser** applies a change; every tab
goes with it.

A file an agent downloads lands in its project, under `downloads`, with the
name the site gave it (or in a `downloads` folder at the workspace root for
a chat with no project), and the thread says so with a file card. Tabs
nobody has used for twenty minutes are closed; an agent that comes back
gets a fresh one. `browser.look` lets an agent see its tab as a picture
when the snapshot is not enough; the picture goes to the model, not just
to you.

**Take over** gives you that tab: your clicks, scrolling and typing go to
it instead of to the dashboard, with the window's border lit to say whose
hand is on it, and the agent's hands wait. An agent that reaches for the
tab meanwhile waits for you (the title says so) and is told, once you let
go, that the page may have changed. **Let go** hands it back; closing the
window or the dashboard does too.

The live view, the turn in progress and an agent's build log share one
connection per dashboard tab, so any number of dashboard tabs can be open
at once without one starving another.

**Sign in with your hands.** When an agent reaches a login, a code, a
captcha or a payment, it asks for your hands rather than guessing. The
window opens on that tab with the ask across the top: Take over, do the
thing, then **Done**. The agent's turn waits for you and carries on with
the page as you left it; sign-ins stay in the browser's profile, through restarts, so every
agent is signed in from then on. **Can't** sends it back empty-handed.
The same ask sits in the Inbox with an "Open the browser" button.

A visit hands the agent a picture of the tab, the title and a short index
of what can be acted on (role, label, ref), the way you would look at a
page yourself; the whole element tree or the page's text come on request.
One visit can take up to four pages in a row, so a two-site question is
one call. KOS drives the browser itself (@kos/browser); there is nothing
to install. Looking is safe by default: opening a page, reading it,
scrolling, waiting, switching tabs. Acting asks you first: clicks,
typing, form fields, running script. The approval shows a picture of the
page the action is aimed at and names the site. **Always** on one of those
trusts that site for every browser action from then on (running script in
the page is the exception and always asks); the rule shows under Settings
› Permissions as `browser.*` on `site:<host>`, revocable like any other.

## Inbox

Everything waiting on you: tool approvals (each quoting what KOS said
just before it asked, with a link to the chat that
asked), memory decisions (only the ones KOS was not sure enough to settle
itself; each leads with what it leans to and a Do that button, then keep
one side, both, promote, dismiss), and jobs
failing now (open, put KOS on it, dismiss). The sidebar badge counts all
three. A job has one fix chat, under Maintenance: when it fails again,
KOS goes on in that chat with what it found last time rather than
opening another.

An approval does not wait forever. A turn holds for the minutes Settings >
Behaviour gives it and then treats the silence as a refusal; the ask
lapses with it. An ask nobody ever waited on, from a scheduled job, keeps
for the hours set there (a day by default) and then lapses too. Either
way it leaves the Inbox, the prompt for it on Discord or iMessage settles
as lapsed, and the chat that asked is told nothing was done. Each card
says when it expires.

An ask whose turn has gone (a restart or shutdown under it, a Stop, the
kill switch) never runs later for nobody: it lapses, and its chat is told
("its chat stopped before you decided"). The exceptions are tools whose
effect is the point on their own (`ToolRisk.detached: "runs"`: a
notification to someone else, a schedule made, a channel's audience),
whose ask stays with a warning on its card: "The chat that asked has
stopped; approving runs it now and the result goes to its chat." A
schedule's ask, which nothing ever waited on, carries the same kind of
warning. A Stop or the kill switch lapses every ask its turn held,
whatever its tool; a tool marked `detached: "never"` (the clipboard read)
and a secret's use never run detached at all. A yes pressed after the
turn went lapses the ask the same way, so an orphan missed by the boot
pass still runs nothing.

From the keys: a card you went to (Tab) takes Enter as Approve and ⌘⌫ as
Deny; Escape never denies. Decided, the focus goes to the next card, not
its Approve, and that card takes no Enter until you go to it yourself, so
a doubled Enter never approves the next ask unread. Each card arrives and
leaves with a fade and an 8 px rise; the toast after says how it went, a
no in the quiet tone, never the green check.

A chat's mode is chosen in its message box's menu, Ask and Auto alike; in
Auto the chip is lit and says how much of it is left.

An approval is a reference like anything else: `@approval:290` in a chat
is a chip that opens it here, and the Inbox keeps every approval after it
is decided, approved, denied or lapsed, with where it was decided and
when ("Approved on Discord, 2:11 PM", "Approved by a typed command on SMS",
"Lapsed: nobody decided in 30 minutes"), and the paired device that
pressed it, so the link still lands. Every path that settles an ask keeps
its place (`pending_actions.decided_via`, `decided_device`): a surface, a
typed command on one, Auto, a remembered rule, the clock, a Stop, the
kill switch, a deleted chat, a restart or shutdown. A row from before this
was kept says where is unknown. The audit of a call an ask let run keeps
the same place and the ask's number, and a step's drawer says it under
Allowed. Decided comes last, under everything still waiting: the
latest five, one line each, older ones a page at a time (Load older),
filtered by outcome with each one counted, and searched once there are
many; a row opens to its tool, times and the chat, and a link to one reads
it on its own if it is older and opens it. The page reads the history
again only when something new is decided, not on every refresh.

An ask says what it would do in words, with names beside the ids (the
channel as #leetcode, the project by its name, the job by its name), and
why it asks: "other people can see #leetcode", "changes or removes rows",
"deletes the chat for good".

What asks for your yes: money, a message to anyone but you or into a
place others read, deleting or removing anything, a shell command that
writes, clicking or typing on a web page, opening a channel or role to
others, code that runs unattended (a daemon, a build, a promoted module
or skill), and a sql update or delete. Everything else runs: reading,
writing in the workspace, a row added to a table, a schedule made or run,
a brief handed to another of your chats, a task list, a channel of yours
bound to a chat, a role made. A yes with Always is remembered for that
file's folder, host, table, site, command, handoff target or destination.

## Overview

Panels you arrange with the Arrange button: Needs you, Last 24 hours, Blobs
(each with its face and what it is up to: working,
needs you, failed, paused, its next run, or when it last spoke; a row opens
its page), Builds, What broke, Map, Activity, Projects, Chats, Schedule,
Spend, Memory, Modules, Note. Each answers one question and says so when
the answer is nothing.

## Projects

The list pages' bar (the count, a search over names, kinds and what each is
for, and New project), then a card per project, because each has a figure:
its mark in its colour, its name and kind, what it is for in two lines, the
figure a page offers, and a foot of what it holds (chats, tables, artifacts)
and when anything in it last moved. A card says when the project wants the
owner, and is otherwise quiet: Schedule failing (its reason said under the
name), Needs you, Chat failed, Working, or a status other than active.
Projects are grouped by status only when there is more than one, by name,
Maintenance last. The card's name is a link over the whole card, so a press
opens the project and a modified one a tab. The list's keys walk the cards
(j and k, Enter to open, Space for the details, e to edit, Escape).
**Details** opens the kit's pane ([components.md](components.md), Lists):
beside the cards at a desk, a sheet when narrower, the page on a phone. It
holds the status (a select, saved as it is picked, with Undo in the toast),
the kind, the folder, when it was made and last touched, its tables,
artifacts (a row opens one), schedules (the live list, each saying Failed,
Running or Off; a row opens the editor), sites, skills, the schema's history and
what was last done in it, then Open, Edit, and Delete at its foot, asked
once: its tables, artifacts and files go for good, its chats are kept,
archived at the root, and its schedules are turned off. Maintenance has
neither Edit nor Delete.

**A project's own page** (`#/project/<slug>`) is its overview: what its
orchestrator last said and a box to ask it for more (the words go to the
orchestrator and its chat opens on the turn), then what the project holds,
each a group of the kit's rows under its count: Chats (the orchestrator
first, then newest first, each with its state; the first few, the rest
behind All; the count is of the rows, the orchestrator's among them),
Schedules (when each runs and next runs, a failing one marked with why, one
running or off said so, New; a row opens the editor), Blobs working for it (a row opens
that work on the blob's page), Artifacts (cards, having pictures; All goes
to Artifacts with this project chosen as the owner, `#/artifacts?owner=<slug>`), Tables (rows and columns), Files (the folder's newest, Open
in Files) and Sites. The list's keys walk the rows that open something. The
bar: Projects / the name with its mark; one chip while something wants the
owner or the status is not active; the title's details card (what it is
for, kind, status, the headline figure, colour, created); the title renamed
in place; Open in Files; a ⋯ (Edit, New schedule, Archive or Unarchive,
which act at once with Undo, and Delete project, asked once); and New chat,
which starts a chat for one piece of the project's work, named by its first
message. On a phone New chat is in the ⋯, so the name stays whole. What is
asked and does not reach the orchestrator is back in the box. A quick
question asked on this page is asked beside the project's orchestrator. A
back named for a place goes to it: a chat's "Back to <project>" opens this
page and this page's "Back to Projects" opens Projects, wherever the chat
was reached from.
**Edit** is one sheet: the name, what it is for, the kind and the colour (a
swatch, anything from the picker, or From the name), nothing written until
Save and then only what the owner changed in the sheet: a field they did
not touch follows the project, so a change made elsewhere meanwhile is
never written back over, and one made to a field they did change is said
before Save ("Changed elsewhere: Name. Save keeps yours."). A changed sheet
asks before it is left, by the ×, Cancel, Escape or Back, and a pull does
not shut it. The slug stays, since it names the folder
and the tables. **New project** makes an empty one: a name and a kind, then
a chat of its own and nothing else until you or KOS put something there.

**A chat in a project** (`#/project/<slug>/<chat>`, the orchestrator's
included) is the chat between two columns. On the left its rail: Overview
first, the way back to the project's page, then the orchestrator, then its
chats with a + for a new one. On the right the project's panel, the
overview's sections compact, in the same rows: Artifacts (one opens in
place of the thread), Schedules (New; a row opens the editor), Tables, its
folder browsed in place, and Sites; its head names the project and links to
the overview. The bar's crumbs are Projects / the project / the chat. Where
the page has no room for the panel (a container query on it, so the nav
open or shut counts) the panel toggle opens it as a drawer over the chat,
shut by the toggle, its backdrop or Escape; on a phone it is a sheet from
the foot, pulled down or shut by Back, and the chat has no rail: its back
goes to the project's page, which lists the chats.

## Blobs

The blobs, KOS's standing helpers, a row each on the kit's list
([components.md](components.md), Lists): its face (a blob drawn from its
name that glances about while it works, bounces when it needs you, droops
on an error and sleeps when paused), its name, what it is for and when it
runs, then its state (Working, Needs you, Failed, Off) and when it
last ran (its schedule's last run, failed or not; a blob with no schedule,
when it last spoke). One reading of its state (`blobstate.ts`) is said by
the row, the pane's head, its Now line and its Last run, and the blob
page's bar; those working, then waiting, then failed come first, the rest
by name. Under the pointer Open its chat, Run now (a play) and Pause or
Resume (a play after a bar) take the time's place. The search is the
bar's, Escape in it clearing it and going back to the list; the filters
are All, Working, Needs you (failed ones too) and On a schedule (paused
ones too), each counting what the search leaves, a filter with none
quieter. A row opens its pane:
what it is doing now (working, waiting on you, its last turn or run failed, or
the last thing it said), its schedule, next and last run, how it reports
and its model, its reach, its last runs as rows with their state and how
long each took, then Run now (a toast that says how the run went once it
has: the run route answers when the run is done; its error cut to a line,
the whole of it in the chat), Open its chat, Pause or Resume, and Edit in
the head as the blob page has it (on a phone, Pause and Edit in the bar's
⋯; Edit is its file as a form: its
face, name and what it is for; the brief; the tool families it may reach
as a list to tick, whether its memory is its own, the model class; the
schedule as choices, read back in words, and the prompt for each run), and
Delete at the pane's foot, which asks first, removes the file and the
schedule, leaves the thread as an ordinary chat, and keeps the folder if
the blob made anything in it. Chosen rows (x, or a press on the face)
swap the filters for the verbs that apply (Pause, Resume, the one for
more of them first) and Delete; each blob is its own call, so a pause
says how many went and why the rest did not, with Undo for those that
went, and a delete says how many went and keeps the rest chosen. Delete
waits while a blob's run started here is going. The keys are
the list's: j and k (Shift to choose on the way), Enter, Space, x, e to
edit, o to open its chat, Escape. Open its chat goes to the blob's own page, with no
chat rail: its thread, where you talk to it and where its schedule runs,
under a bar that says the blob's state in a word and holds Run now, with
Edit and Delete in its ⋯; and beside the thread its panel in the project
panel's sections: its head (its state, what it is up to, Open in Files and
Edit), Schedule (when it runs, Next and Last run apart, and Pause; Run
now is the bar's), Chats (its own, then each one a project asked it for,
each with its rail's live marks), its folder
as tall as its files, its artifacts, its reach, and Delete at the foot. New
blob writes one by hand; asking KOS in a chat is the usual way. A file
under `blobs/` that does not read as a blob is listed apart, with the
reason, counted in the bar and All, reached by j and k, gone under a
filter or a search it does not match, and opens the file. See docs/blobs.md.

## Files

The workspace as a calm explorer (`ui/src/finder/`), on the same rows, bars
and pane as every list page, and the same file manager in a project's or a
blob's panel, kept inside its folder.

- **The bar**: the page's own. Back and forward, the path as its
  breadcrumb (**Files / Bakery / menus**: a project goes by its name, the
  `projects` folder is never a step), the view, the search (by name or,
  with Contents, inside text files too, never a hidden one such as a
  project's `.env`, over the folder and everything below it), New folder,
  the preview's toggle, a ⋯ and Upload.
- **Places**, at the left: Workspace, Recents (the files changed lately),
  Downloads and Uploads when the workspace has them, each project, each
  blob's folder, and the Trash at the foot. Each folder there takes a drop;
  the Trash takes one and moves what was dropped into it.
- **Views**: List (Name, Modified, Size, Kind, each sortable; a folder
  opens in place by the chevron at its row's end), Columns (the path as
  panes, the chosen file's preview the last column) and Gallery (cards with
  a picture of each thing where there is one: a photo, a PDF's first page,
  an Office or iWork file's first page or slide). The view is remembered
  per folder. The count is under the list.
- **The preview pane**, at the right from 1100 px: the file pointed at, its
  kind, size and dates, where it is, and Open, Ask KOS, Download and a ⋯.
  Its toggle in the bar puts it away; Info (Cmd+I) then opens it over the
  list.
- **Quick Look**: Space on a file opens it large over the page (pictures,
  PDFs, text and code coloured, markdown as a page, Office files drawn by
  the viewers below, sound and video in a player); the arrows step, Space
  or Escape closes. On a phone it is a sheet from the bottom.
- **Choosing**: a press points at one thing. A press on a row's mark, Cmd
  or Shift with a press (Cmd adds to the row already pointed at), Shift
  with the arrows, or Cmd+A picks; what is picked shows its box, and the
  bar under the page's holds Move, Download, Trash and More. What is picked
  is always among the rows shown: shutting a folder, searching or going
  elsewhere lets go of the rest. The keys: the arrows, Return to open,
  Space, Escape, typing a name's first letters to go to it, F2 to rename in
  place, Cmd+Delete to the Trash, Cmd+Down to open, Cmd+Up to go up, the
  left and right arrows to shut and open a folder in place, Cmd+I for Info,
  Cmd+D to duplicate, Shift+Cmd+N for a new folder, Cmd+1 to 3 for the
  views.
- **Doing**: upload by a drop from the desktop or the button (100 MB a
  file), download, rename, new folder, move by a drag (or Move to…),
  duplicate, copy the path, Ask KOS about this (KOS's chat, or the
  project's beside it, with the file referenced in the composer), and Move
  to trash with Undo. A drop on a folder of the bar's path moves there
  too. The Trash lists what is there with Restore and Delete forever, each
  asked once; Empty trash asks first. Nothing is deleted any other
  way. The workspace's own files (`.kos`, the database, its settings) and
  its top-level folders are not moved.
- **On a phone** it drills in: Files opens on the list of places, a folder
  is pushed, back goes up a level, and a tapped file is its own page with
  Ask KOS and Open at the thumb. A long press, or Select in the ⋯, picks.
  Between a phone's width and 860 px the bar's crumbs are folded away, and
  its back goes up a level.

A file opened by its address (`#/files/<path>`) opens its folder with the
file chosen and in Quick Look; `?line=<n>` on it shows the text as written
with that line lit, as a search hit opens it. A PDF or an Office file has File | Raw in
its header: the document itself, or the words KOS reads out of it.

### Office files

Word, Excel and PowerPoint files (and their OpenDocument, iWork, RTF, CSV
and TSV kin) are converted on the server to a view (`GET
/api/file/office`), once per version of the file, in a bounded worker,
and drawn here; see [files.md](files.md).

## Memory

Three sub-pages under one head: Claims, Notes and Conversations (the log).
See [memory.md](memory.md) for what each holds. Memory's upkeep schedules
and the apps that share it are cards in Settings, Memory.
Claims are grouped by subject (their first tag), the questions memory could
not settle first, a row each: the claim's words, who said it, Inferred or
From outside when it is not the owner's word, how often it is used, its key.
Search, Pinned, Preferences, To decide and a subject narrow the list; a
subject shows eight, the rest a press away. Pin, Edit and Forget sit on a
row under the pointer (e edits in place, p pins, Delete forgets); a row
opens its pane: where it applies, its trust, where it came from, what it
said before. Forget is held by KOS for two minutes for the toast's Undo,
out of every read at once, then swept for good; a forget still in its hold
is listed at the head (Recently forgotten) with its Undo, after a reload too.
The page follows changes made elsewhere (memory's mark, checked every ten
seconds while in view), and an edit begun from a claim changed or forgotten
since is refused rather than written back over it.

## Runs

- **History**: what KOS has done, a run to a row, newest first, by day: a
  chat's reply, a schedule's run, a blob's, KOS's own upkeep, each with its
  project, kind, steps and time taken. A run's steps fold under it; a row
  opens its pane, a failure quoted with Fix in a chat. Calls no run holds
  (what you did on the dashboard, an approval carried out after its run had
  gone, KOS on its own) are a row a day under Outside a run; an approval
  carried out that failed offers Try again, which asks it again in the Inbox
  (never runs it without a yes; its card, on every surface, says "Asked again
  from Runs; first asked" and when), and its chat; once asked again, the
  original says "Asked again; see the copy". A failure the model's route
  caused offers Try again in place of Fix in a chat. Filter by kind, Failed
  and project (or No project), and search the runs' names, errors and steps:
  the host keeps the matching runs, a page at a time, a search reading the
  newest 2,000 runs a press and saying so ("Search older"). `#/history?run=<id>`
  opens one run, as a fix chat's link to its run does.
- **Schedules**: the jobs, grouped by project, each with its last outcome,
  what it has cost and when it runs next. A row opens its sheet, as rows
  ([design.md](design.md), Rows first): Last run (why it failed under it;
  opened, the runs before it, what they cost, and Open its chat), What to do
  (Ask KOS with a prompt, or Fixed steps), When (as choices: daily, weekdays,
  the days you pick, every so many hours or minutes, a day of the month; the
  cron line itself is there to edit for anything else), Model, and, under More
  until they are set, Check first (a promoted script that runs before each run,
  which starts KOS only when it has news; the row then says "Checked 11:59 AM,
  last news Dec 9", and a run with none "Nothing new"), Project and Fixed post.
  Pause and Run now are in its foot until something is changed, then Cancel and
  Save. One Save sends the schedule, its check and its fixed post, each by its
  own call: one refused keeps its row as it was typed and says why, the rest
  saved. Its ⋯ has Rename, Open its chat, Copy its hook address (where the host
  takes [hooks](channels.md#hooks)), Clear saved permissions and Delete, which
  asks. KOS's own are read, not changed, and a blob's is named by its blob.
  A new job can start from a template: **Morning brief** (weekdays at
  7:30: today's calendar, mail that needs an answer, what KOS has planned,
  sent to you with notify), **Weekly review** (Mondays at 8), **Watch a
  page** (every six hours: the browser reads the page, keeps what it said,
  and tells you which lines changed, with no model turn), **Run a script**
  (a promoted script skill, picked from a list under the job; no model
  turn, no ask) or **Run a command** (a shell line in the workspace; it
  asks the first time, and Always on that ask remembers a program
  Auto knows, but for a line KOS can see deletes, writes over a file or
  into your settings, or uses the network, which asks each run; what a script or a program does by itself
  is not seen). A
  fixed-calls job of any kind has the script pick: chosen, it is the first
  call, and the calls after it stay. The brief
  reads your calendar and mail once those servers are added under Settings
  > MCP servers (the Google Calendar and Gmail picks, each with a one-time
  sign-in step it spells out), and until then says what it could not read.
  A job that reports on KOS itself (what failed overnight, what is waiting
  on you, what was spent) reads it with `kos.status` rather than `sql`,
  which keeps KOS's own tables to Maintenance; a fixed-calls job can call
  it, and a job held to an allow-list reaches it by naming it.
- **Builds**: coding sub-agents, each confined to one folder. New build asks
  for the folder and the task.

## Settings

Nine tabs in one flat rail, each opening with a strip of three facts; a tab
that needs the owner shows a dot or a count beside its name. A search finds
any row by a few letters (`settingsindex.ts`). Every old address
(`#/settings/providers`, `#/settings/spend`, ...) lands on its new home.
The updates card has an address of its own, `#/settings/system/updates`,
which opens System at the card (`CARDS` in `settingsindex.ts`).

- **General**: Needs you (sign-ins, the vault, a halt), You (name, time
  zone, owner id, standing rules), Appearance (theme, density for this
  browser, KOS's face). The theme is KOS's own, which every tab and every
  device following the dashboard draws; each tab reports the palette it draws
  in, System read in its browser, to `POST /api/settings/theme/drawn`
  (`{ "drawn": "light" | "dark" }`) on load, on a change of theme and on a
  change of the browser's appearance, once per half second at most and only
  when it differs from what the status last said.
- **Models**: the chat engine, its default model and thinking, the build
  model (from the engine's own list), each task's model in an Edit sheet,
  provider keys, your own server, the classifier folded away, a link to Usage.
- **Connections**: Accounts, Channels (Discord, iMessage, webhooks),
  Calendars.
- **Devices**: paired devices and Add a device or the cloud browser,
  sessions, which browser KOS works in and KOS's own Chrome, phones, updates.
- **Behaviour**: unattended work, approvals, effort, builds.
- **Memory & context**: what a chat rereads, background memory, undo.
- **Security**: the dashboard token and remembered browsers, the network,
  sites KOS may reach, remembered approvals, the vault, a danger zone.
- **Extensions**: Skills, MCP servers, Modules; Remove asks first.
- **System**: where KOS runs, the command to turn it back on when something
  turned its launchd job off, Show in Finder on a Mac host, Restart KOS (once
  no chat is mid-turn and no coding agent is running; the page says what it
  waits on, and Cancel takes it back), and Halt KOS in a danger zone.

One save model: a change is written as it is made and its toast carries
Undo; a failure says why and the control goes back. Write-only secrets keep
Replace and their own Save; flows keep their steps; the danger zone asks.
`GET /api/settings` carries `host` (`contained`, `platform`, `finder`,
`imessage`): on a VM a Mac-host row is left out (General says how many,
with Show them) or greyed with a "Mac host only" pill, and what the compose
file sets is read-only, "Set by the VM".

What KOS spent is a page of its own, **Usage**, under the sidebar's System
group, in few words: the figures (Spent with its change), cost per
day by model, then by model and by schedule or blob, over 7, 30 or 90 days
on the owner's clock (their profile's time zone; UTC, and a note saying
so, when none is set). Money is priced call by call, the one rule Usage, a
job's sheet, Home's Spend card and the status tool share: what the
provider said a call cost (a zero is a real $0),
else the owner's rate for its model, else the call is unpriced, counted
apart in one line ("129 calls unpriced · Set a rate"), never counted as free.
The rates are in the pane beside it: a price in and out per million tokens
(0 to 1,000) and a context window, saved as typed, refused whole by the
host when out of bounds (a rate kept from before the bounds is shown as
wrong with Remove, and never stops a save for another model), a rate
taken off only by Remove. Home's Spend card is the last seven calendar
days on the owner's clock, today included, reckoned the same way, with
the same UTC note; its Set rates opens the Rates pane (`#/usage/rates`).

On a phone the tabs are a page with a line of state each, and a tab opens
with a way back.

## Phone width

The sidebar is a drawer behind the menu button. Chats show one pane at a
time: the list until a chat is open, then the chat, with the list a drawer
from the toggle beside the title.
