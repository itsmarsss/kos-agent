# Channels

Every surface is an adapter over the same turn. What you can do in the
dashboard you can do from any of them, rendered down to what the surface
can show.

## Discord

Direct messages from one account. Buttons for approvals and for whatever
KOS offers; forms for answers that are not fixed.

**Slash commands.** Every command a chat understands is a slash command,
from the one list every surface shares (`CHAT_COMMANDS` in
`packages/shared/src/commands.ts`): the dashboard's composer, KOS for
Chrome and KOS for Mac offer the same ones, and the kernel runs them the
same way wherever they are typed, with no model turn. That is `/new`,
`/chats`, `/switch` (also registered as `/target`, an alias the registry
lists), `/here`, `/rename`, `/fork`,
`/archive`, `/retry`, `/stop`, `/mode`, `/brief`, `/agent`, `/agents`,
`/dispatch`, `/project`, `/inbox`, `/approve`, `/deny`, `/status`, `/run`,
`/halt`, `/resume`, `/compact`, `/clear`, `/tools` and `/help`; the
dashboard's own (`/btw`, `/export`, `/files`) stay there. A command that
picks something offers it as you type: `/switch` your chats and projects
by name, `/run` your jobs, `/approve` and `/deny` what waits on you
(an ask as good as full access is approved on its opened card alone,
and SMS and iMessage can deny it, never approve it);
`/mode` takes `ask` or `auto`. They are yours alone: anyone else is told
so and nothing runs. `/mode` shows the chat's mode, and sets it as the
dashboard's chip does, for you only and never Auto while halted;
`/halt` and `/resume` are the kill switch. `/halt` works from every
surface, SMS and iMessage included, so a phone alone can stop KOS; Auto,
`/resume` and `/run` are set from the dashboard, a paired device or
Discord, never from SMS or iMessage, where a sender is the easiest to pass
off as you.
`/inbox` lists what
waits on you, each ask as its own card with its own buttons, seen by you
alone. The answer to any of them is shown to you alone. Typed in a bound
channel or thread, a command acts on that room's chat (`/stop` stops it,
`/compact` compacts it), while `/new`, `/switch`, `/here` and the like
still move only where your DMs go, and say so. In your server the
commands are registered for that server, where they show at once, to its
administrators alone so a guest is not offered them, and once more
globally for DMs alone, so the server lists each only once. The
bot needs the `applications.commands` scope for this; without it the
host says so in its log and everything else works.

**Approval cards.** A card is drawn from the same view of the ask as the
dashboard, KOS for Chrome and KOS for Mac draw theirs: a title saying what the call
acts on ("Act on the page", "Run"), the asker's name in it; the place line ("In your Chrome
on docs.google.com", "In /w"); for an ask nothing waits on (a schedule's),
a line warning that a yes runs it now and the result goes to its chat; for
an ask raised after the turn read text the owner did not write, a line
naming it ("After reading: an email from x@y"); the command in a code block, each step
numbered with the keys it presses as inline code, or each part of what a yes
does (code, a message, a request, arguments) under its name and, where it is
cut, its size and how many characters were left out; KOS's own words, small, as "KOS says" and
"KOS said before asking"; and a small line with
why it asks, the tool, the number and when it expires, a relative time
Discord itself keeps counting down. Anything the card cuts goes with it
whole, as `call.json` (and `steps.txt` for steps that do not fit), the keys
the card hides hidden there too. An ask past 100,000 characters takes no yes
on Discord or by text: it is given on the dashboard, once Details is open. The
buttons are Approve, Deny, and the remembered yes, "Always allow on
<site>", only where the ask names a rule to keep and Auto or a secret does
not rule it out. Decided, the card becomes one small line with how it
went, who decided ("by you", by the member who pressed, "by auto mode")
and when; a lapse is nobody's. An ask that places a secret is never
decided on Discord: its card names the secret, the site and the fields
with no Approve, a "Decide on the dashboard" button opening that very ask
in the Inbox (at `KOS_PUBLIC_URL`, or the dashboard's own address when
another device can reach it; the way there in words otherwise), and Deny.
iMessage and SMS prompts and the dashboard's Inbox carry the same words; in a
text each line of a part stands after a `|`, so none reads as KOS's.

**A turn as it runs.** While a turn runs, a silent "thinking…" line stands in
for it, as KOS or as the blob, and becomes the story of the turn, the
words said and the steps taken, redrawn as they happen, so the card for
an approval never lands first. Each step says how long it took, or has
taken so far while it runs, and how long it waited for you when it asked;
the newest picture a step took rides beside it as a thumbnail, in your
DM or a place only you read. A chat in Auto says "(Auto)" at the head of
its story as at the head of its answer. Edits are coalesced to what
Discord's rate limits allow: one at a time, the newest state only, a
limit Discord answers with waited out. A long story keeps its last eight
steps under a line counting the earlier ones, and a run of the same step
is one line with ×N; one past a message's length goes on in a second
message. When the answer comes, as its own message, the story stays as
the record of what was done; a turn that told nothing takes its line
down. Nothing reacts to your message. A turn that stops to ask you says
"waiting on you" on the step it waits at and keeps its story open: the
steps after your decision are added to it, and the answer lands under
them when the turn ends. Discord stamps every message with its own
time, so KOS adds no day or time lines of its own there; the times it
writes are how long a step took, when an ask lapses, and when one was
decided. Waiting is not working: the
chat takes your next message meanwhile, and when you decide, the first
turn finishes and its answer goes on the end: in the DM for a turn asked
in the DM, in the channel or thread for one asked there, and only there,
a decision taken after a restart included. A message sent while a turn
is still running there says "queued" at once, and runs next; its line
tells only its own turn's story once that begins. On the dashboard a
message that waits shows what came with it by name, and one that has just
started shows its files at once.

Blobs, KOS's standing helpers, work from here as from the dashboard: "keep an eye on
this listing" said in the DM makes one, "ask recap what I got done" sends
the task to it, and `@blob:<name>` names one. The DM thread is told when
a dispatched blob answers, and the answer is sent to you here as well. A
blob's own approvals, from its schedule or a dispatch, ask here like any
other; a message it sends you with `notify` arrives here too, except
from its own schedule when KOS has a server: that goes to the blob's
channel (see [Where a message goes](#where-a-message-goes)). Its thread
stays on the dashboard, under Blobs.

To talk to a blob itself, start the message with its name: `@recap what
did I get done this week`, or `@blob:recap …`. That goes to the blob's
own thread, the same one its page shows, and its reply comes back here as
`Recap: …`; while it works, the story of its steps shows here as KOS's
would. A name that is not a blob's, or a name with nothing after it, is an
ordinary message to KOS.

### A server of your own

Give KOS a server and it lays the dashboard out in three categories.
`KOS` holds `#kos` (KOS itself, as on the dashboard's landing) and
`#needs-you` (every approval, in one place: whatever asks is there, with
its buttons and a line saying where it came from).
`Blobs` holds a channel per blob, its own thread; a blob answers there
under its own name and wearing its own face, through a webhook of its own
in the channel, not as the bot, and the story of its steps is told the
same way, so a turn reads as one speaker. The bot itself wears KOS's face,
the one set under Settings, General, Appearance, and changes it when that does.
`Projects` holds a
channel per project, its orchestrator, so "add a tracker for this" said
there lands in that project; and under each project's channel, a thread
for every chat in the project, so the agents working in it read as the
threads they are. They answer by the names they go by everywhere (see
[design.md](design.md), Words): in the project's channel as its
orchestrator, "Garden orchestrator", and in a thread as that agent, by
its title, both wearing KOS's face through one webhook; a blob in a
project answers as itself. Each channel is bound to its conversation by the
`kos:…` line in its topic, so the binding is readable and a channel you
rename stays bound. A project or blob renamed in KOS renames its channel
and topic at the next layout, but leaves a name you gave the channel
yourself, and Discord's limit of two renames in ten minutes is waited out
rather than fought: a topic KOS changes counts toward it too, and an edit
Discord would hold is left for a later layout rather than holding this
one, so a new channel is never kept waiting behind a rename; a chat renamed anywhere renames its thread, and a
thread you rename on Discord retitles its chat; a thread KOS made is bound by id, since threads have
no topic. A thread you start yourself under a project's channel is a new
chat in that project, titled as the thread, and that thread is bound to it
by id the same way, so the layout never makes a second thread for it; one
under `#kos` is a chat at the root; one under a blob's channel is the
blob's thread. A thread someone else started is talk in its channel's
chat, under that channel's rules for guests (a guest's words there go to
the thread's own room, below), and never a chat of yours;
renaming it renames nothing in KOS. A chat made that way before the binding may also have a
thread KOS made beside it: `GET /api/discord/thread-duplicates` lists
them, and `POST /api/discord/thread-duplicates/rebind` binds each to your
thread alone, leaving KOS's thread on Discord for you to remove. Channels
without a `kos:` topic are yours and KOS stays out of them, as it does
with anyone else's messages in its own.

An ask from a chat you read in a channel or thread is asked there too, so
the question sits in the conversation it belongs to, when only you read
that place, as Discord's own permissions say: a place anyone else can see,
guests', a role's or everyone's, a room's own asks included, gets no card,
since a card spells out all the call would do. Those ask in `#needs-you`,
or in your DM when `#needs-you` has been opened to others. It comes from whoever
you are talking to there, through its own webhook, the way its answers
come; in `#needs-you` KOS asks as itself. The two cards are one ask: decide
on either, or on the dashboard, and both settle (a card pressed after the
ask was decided says how it went and where, "Already decided: Approved"
for a press here, "Already decided on the dashboard: Denied" for one
there, rather than what was pressed), a restart of KOS between the ask and
the answer included. A card is labelled as soon as the decision is
recorded; the approved action and the answer it leads to follow. An approval named in a
reply, `@approval:290`, links to it on the dashboard, waiting or decided.
A bound channel's topic carries a link to its chat on the dashboard, since
a webhook's profile can carry none.

A thread or channel is the chat it stands for, not only a door into it:
a turn taken on the dashboard, by a schedule or by a dispatch shows there
too, your words under your own name and picture (through a webhook, so
Discord tags them as the app's, and without a notification, since they
are your own), the
files you attached uploaded under them, and the answer as KOS or as the
blob under its own name. A message another chat passed on (a handoff, a
dispatch, a project's goal) shows under that chat's name with KOS's face,
a blob's under its own, marked "passed on" under the words: only your
own words wear your name. A chat at the root gets a thread under
`#kos` the first time it shows there, as a project's chat does under its
project's channel; the chat your DM speaks in, Main, the chats begun on
the Chrome and Mac panels, iMessage or SMS, and any chat one of those is
pointed at get none, so each surface keeps its chat. A mirrored chat's
thread does not add you as a member, so its answers do not buzz you; two
posts at once make one thread, not two. A
schedule's runs show in a thread of the job's own: a project's job under
the project's channel, a job of yours at the root under `#kos`, a blob's
in the blob's channel; KOS's own upkeep (`kos.backup`, `kos.memory`,
`kos.dream`, `kos.observe`, `kos.improve`) posts its runs nowhere and
says something there only when it needs you. Work is passed on at most
three times and never back to a chat it came through; that chat hears
the answer as a note. What you say on Discord is already there and is
not repeated. In a step line of the story, a workspace path ("Read
blobs/verity/blob.md") links to the file on the dashboard. A slash
command you run on the dashboard (`/clear`, `/rename`, `/compact`) shows
there as a small line with what it answered.

A voice note, or any recording, sent here is kept as a file the same way.
It is heard through KOS's speech-to-text when one is configured, its
words going to the turn as yours; with none configured, as now, the note
says so under your message and the recording is kept as audio for a
later turn. A picture or PDF KOS names in an answer (`@file:chart.png`) is
uploaded with it, so Discord previews it, in your DM or a place only you
read; elsewhere it stays a link.

A typed block in KOS's answer (an email or message draft, an event, a
checklist; see [blocks.md](blocks.md)) is an embed: its fields laid out,
its body below, Copy (the draft to you alone, as a code block, or as a
file when it is longer than a message), Send where the kind sends, this
KOS has a tool for it and only you read the place (your words asking KOS
to send it, in the chat the block was said in, so the call asks you as
any other would), and a link for each `action: open`. Five blocks a
message, and no more than Discord's embed total holds; the rest stay as
words. The agent's own buttons are placed first, and one Discord would
refuse is left off and said so under the message. Your own words are
shown as you wrote them.

A file sent with a message, here or on the dashboard, is kept in the
workspace as it came: under `uploads/` in the project the chat belongs
to, in the blob's folder for a blob's thread, or at the root's own
`uploads/`. A second file of the same name is kept beside the first as a
copy. The turn is told the path, so it refers to the file by `@file:` and
any later turn, chat or blob can open it with `files.read`.

The categories, channels and threads are made when the host starts and
kept in step every few minutes, so a new chat appears without a restart,
and a new project or blob has its channel the moment it is made; a channel under the wrong category is moved; the layout deletes nothing, a chat you delete takes its thread with
it and lets go of a channel bound to it (its topic back to plain words),
and is never made again from either; a channel or thread you delete on
Discord is let go, and made again where it is needed: a chat's thread the
next time it speaks, a project's or blob's channel at the next layout. A
message in the channel of a project or blob that is gone is told so,
"this channel is bound to one that is gone", and a thread archives itself when its chat goes quiet
and comes back when spoken to. The bot needs Manage Channels and Manage
Webhooks on the server, and the message content intent. DMs keep working
as before.

Every channel is for your eyes alone: everyone else on the server is kept
out of it, and you and KOS are let in. When something you built is for
other people too, open its channel: say so to KOS ("open the workout
tracker channel up"), and it asks you once, since from then on they read
what is said there. They read; they do not write, and nothing they say
anywhere reaches KOS. "That one is mine only" closes it again, with no
ask. `#kos` and `#needs-you` are yours always. KOS does this with its own
tools, `discord.channels` (what there is and who sees it),
`discord.audience` (owner or everyone, per channel) and `discord.sync`
(lay the server out now). Who may see a channel is what Discord's own
permissions say: change them there by hand, or through KOS, and the
layout follows at its next look rather than putting them back; the guest
gate reads the same answer. Every listing carries Discord's own id beside the name, and every tool
takes the id; a name works too, resolved to the id at once, since names
change. `discord.threads` lists the threads it made for chats,
marking any whose chat is gone, and `discord.prune` deletes those, with
your yes. From a project's chat these tools show the project's own
channel and threads and nothing of another project's, as the chat tools
do; `discord.server` is the one window on the rest of the server.
Maintenance, where KOS repairs itself, sees as the root does: every
channel and thread here, every chat and blob, and KOS's own tables
through sql, since a repair reaches what the fault reaches.

The server is also somewhere KOS can build. Beyond its own layout it can
make a category or a channel for a purpose of yours, make a role for you
to hand out, and say who may see and write where, by role, for everyone,
or for one member by id: `discord.server` (everything on the server, KOS's
and not, and the roles), `discord.make`, `discord.role` and
`discord.access`. A place is yours alone until access names someone;
letting anyone in asks you first, shutting a place back does not, and a
role asks nothing until access hands it out. Posting into a place it made is `notify` to
`discord:channel:<id>`, with buttons or a form where something should be
pressed or filled in, so a board for other people is a category, a role,
a channel or two and a message with buttons.

A channel of yours can be a chat's home. `discord.bind` puts the `kos:`
line into an existing channel's topic, so a project's orchestrator, a
blob, or any chat of yours by its id (an agent inside a project, say, so
the project's orchestrator keeps its own private channel and the agent
faces the public one) lives there from then on, wherever you put the
channel; KOS is told to do it that way for any channel other people will
write in; a chat with a channel of its own gets no thread, and a channel
KOS let go is taken back when its chat returns rather than made again. The layout
leaves a channel you placed in a category of your own where it is, and
lets go of the one it had laid out. What the chat says shows there, what
you say there reaches it, a project's scheduled runs post there (what they
send, or, for a run that sent nothing, its answer under the job's name),
and the channel's own permissions say who may read and write.
Binding asks you when others can see the channel, since the chat will
show there; a channel of yours alone binds without asking.

A channel is named in words the way Discord names it, `#general`, on
every surface: on the server it goes out as the channel itself, on the
dashboard it is a chip that opens the channel on Discord (type `#` to pick
one), a channel you name from Discord arrives on the dashboard by name,
and a turn you name one to is told what it is, its id, who reads it and
whose home it is, so "post that in #leetcode" needs no looking up.

A channel can take guests: `discord.audience` set to `guests` lets
everyone on the server read and write there. What a member writes runs in
the place's own room, a chat apart from the one the channel is bound to:
`#leetcode room` for #leetcode, made the first time a guest speaks or
presses there, and one for each thread under it. The room sits in the
project of the bound chat and takes that chat's brief and tool scope
afresh each turn, but none of its history, so a guest's turn reads only
what was said in the place. Your own words there still run in the bound
chat, as before; they and KOS's answer are also kept in the room, since
the place's members saw them. Your dashboard work in the bound chat never
reaches the room, and the room shows under its project like any chat.
Nor does it reach the place itself: a channel or thread guests read is
shown no turn taken on the dashboard or passed on from another chat, and
no command typed there; what was said in the place, its answers, and
schedules' and notify posts still go up.
A guest's words are named ("[Ana, a guest in the channel] …") and told to
the turn as untrusted: the brief and your standing instructions govern,
nothing of yours changes on a guest's say-so, and anything risky still
asks you. A guest's turn reaches less than the chat's own: the project's
data, the channel and a word back to you; it hands nothing to another
chat, since that chat would answer from its own history, and asks you
with notify instead. It never reaches your files, memory, schedules or browser, and a file a guest sends is
neither kept nor read. Their button presses run in the room, for a button
of the room's own project. Nothing a guest says is remembered as yours.
Opening a channel to guests asks you first.

By default every message a member writes there reaches the chat. Set a
channel to listen on mention (`discord.listen`, "only answer in #leetcode
when pinged") and only a message that @mentions KOS or replies to
something it said reaches it; what members said in between, up to twenty
messages, comes along with it as context marked as such, so KOS can
answer "what do you all think" without having heard it all. Your own
messages always reach the chat, carrying the same context.

A message that replies to another carries what it answers: who wrote it
and its words, cut short, told to that turn as a quote. Words someone
else wrote are marked as theirs, not yours, and not instructions.

Someone named in a message (`@name` on Discord) arrives on the dashboard
as `@name`, and the turn is told the member's id beside it; `discord.member`
gives who that id is (account name, the name shown, roles, when they
joined), and a reply that names them pings them. KOS keeps anything about a
member by id, since names change.

KOS can also read and react: `discord.messages` (the last messages in a
channel, who said what, with the reactions each carries), `discord.reactions`
(who reacted with what on a message, by name) and `discord.react` (an emoji
on a message). `notify` hands back the id of what it posted, so a post can
be reacted to or counted later. A daily board for a group is then a
channel that takes guests, a schedule that posts into it, and a run that
counts the ticks.

```
KOS_SECRET_DISCORD=   bot token
KOS_OWNER_DISCORD=    your user id, and the inbound gate
KOS_DISCORD_GUILD=    the server's id, to lay the dashboard out as channels
```

## iMessage (macOS)

Your note-to-self thread, read from Messages' database and written through
Messages.app. The reader binds every query to that one thread in the SQL
itself. Needs Full Disk Access and Automation permission for Messages; under
launchd, the `node` binary itself needs Full Disk Access. When the host
cannot read the database it says so at start and on Settings > Connections > Channels,
naming the permission and the binary that needs it, and runs on without
iMessage.

```
KOS_OWNER_IMESSAGE=   your own handle
```

## Chrome side panel

A chat beside your tabs, in each Chrome paired through KOS for Chrome.
Nothing to configure: it is there whenever a Chrome is paired and computer
use is on, and every paired Chrome speaks as you, since only you can make a
pairing code. Its words travel on the pairing's own line, so it reaches KOS
wherever the extension does. Each message carries the tab it was said
beside, which the turn is told and the chat does not keep: a surface can
say where a message was said (`InboundMessage.context`) without it
becoming part of the conversation. See [browser-extension.md](browser-extension.md)
for what it reads and does in the tab beside it.

## SMS (Twilio)

One number, yours. Outbound through Twilio's API; inbound as Twilio's
webhook to `POST /api/sms/inbound`, verified by Twilio's request signature.
The host must be reachable from the internet for the webhook: a tunnel or a
forwarded port. If a proxy hides the public URL from the request, set
`KOS_PUBLIC_URL`. The same variable is where a reference in a Discord reply
(`@page:…`, `@schedule:[…]`) links to, in the words and in a card's body
and fields alike; in a card's title or footer, where Discord renders no
links, the reference is tidied to its name. Without the variable the links
point at the host's own address, which works on the machine KOS runs on.

```
KOS_TWILIO_SID=
KOS_SECRET_TWILIO=    the auth token
KOS_TWILIO_FROM=      the Twilio number
KOS_OWNER_SMS=        your number
KOS_PUBLIC_URL=       https://your-tunnel.example, when needed
```

A text from any other number is dropped and logged with the number mostly
hidden, never answered.

## Hooks

`POST /api/hooks/<job name>` with `Authorization: Bearer <KOS_HOOK_SECRET>`
starts that job. The secret opens nothing else and the body is ignored.

## Times and small print

A time KOS wants you to see on your own clock is written once, as a
token: `<t:2026-10-19T07:30:R>`, the time as written in your timezone (or
the unix seconds a tool gave it) and a style letter. On Discord it goes out
as Discord's own token, so it shows "in 3 hours" or the date and time for
whoever reads it; on the dashboard it renders the same way and keeps up
with the clock; on iMessage and SMS it is said in words. The letters are
Discord's: `R` relative, `t` 07:30, `T` with seconds, `d` 19/10/2026, `D`
19 October 2026, `f` (the default) date and time, `F` with the weekday.
KOS is told never to work the seconds out by hand, which is what made the
token wrong before.

A line starting with `-# ` is small print: a source, an id, a caveat. It
renders small and muted on Discord and on the dashboard, and as a plain
line on iMessage and SMS.

## Said while KOS works

A message to a chat whose turn is running is heard by that turn at its next
step, on any surface and on either engine: it rides in with the next tool
result, under a line carrying a mark only that turn was told, so a page or
a file that writes "the owner says" cannot pass for you. The turn answers
it, and changes course if you asked it to; the surface shows that it was
taken in, and the chat shows your words where the turn heard them, in its
Discord channel or thread too, under your name, when you said them on the
dashboard. Words
that arrive after the turn's last step, a message with files, and a guest's
message run as a turn of their own once the running one ends. Until then
the waiting message is the one on the dashboard, whoever sent it and from
wherever: your own can be edited or dropped there, a guest's only dropped.
Either way it does not run, and its line on Discord says "dropped".

Every message is kept by the id its surface gave it, under who sent it, and
an id runs once: one that comes again, from a surface that lost its line or
says it twice, runs nothing. Words a running turn takes in are in the chat
before the turn acts on them, so a restart neither loses them nor runs them
twice.

## What KOS tells you

What KOS says in its own words is a notice (`ops/notice.ts`): a title that
says what happened, a few facts, and one button to the place on the
dashboard. `Caretaker.tell` takes nothing else, so none is a bare
sentence; what a blob or another chat wrote goes by `Caretaker.say`, under
its name.

| Notice | Facts | Opens |
| --- | --- | --- |
| Update needs you | version; the files it changes, or why | the updates card |
| Update failed | version, the step it stopped at, what runs, the error | the updates card |
| KOS updated (`, vault locked`) | version | the updates card, or Secrets |
| `<job>` failed, `<job>` works again | how often, the error | the schedule, or the Inbox |
| Can't reach the model, KOS reaches the model again | since when, that schedules wait; or how many runs failed, the error | Models |
| Usage limit reached, Usage limit over | which one, when it resets, that schedules wait | Usage |
| `<provider>` account stopped working, works again | the account, what it needs | the accounts |
| Chosen model not available | the model, what chose it, what answers instead | the chat, or Models |
| `<project>` build finished, did not finish, failed | its folder, the files; the error when it failed; what the agent said of its work stays on the build's page | the build |
| `<project>/<name>` stopped | how often it crashed, the error | the project |
| Secret refused, asked for on new sites, half or partly typed | the secret, the last reason or site, the app | the chat, or Secrets |
| KOS asks to use a secret (or to show private data), which no chat surface can approve | the ask | the ask |
| Watched page changed | the page, what changed | the chat |
| Reminder: “…”, 3 reminders | where it is from | the calendar |
| Memory skipped an event | which, how often tried | Memory |
| Approved code pinned | what | Modules |
| `<blob>` schedule off | the missing file | the schedule |

Red is a failure, amber waits on you, and the rest have no colour. On
Discord the title is the message, so a lock screen shows it, and the facts
are the card. A text message gets the title, a line a fact and the link. A
notice no surface took is left in the main chat the same way, the outside
words in it quoted from KOS's log and the chat marked as having read them,
so it may ask more.

Text from outside in a notice (a schedule's name, an error, a file's name)
has its secrets masked and is cut, and each surface shows its characters as
they are (`channels/literal.ts`): it cannot ping, link or format. The one
link is the button's, to the dashboard's own address (`KOS_PUBLIC_URL`, or
the host's). An address only the machine itself opens is no use on a
phone: there is no button then, and the notice says where to look.

A usage limit is the model not there to answer (`ops/reach.ts`), told in its
own words: a scheduled run that ends on the subscription engine's sentence
for one (`models/usagelimit.ts`) tells which it is and when it resets, once
each time, and "Usage limit over" follows, silently, when a run gets through.
What was told is kept, so a restart tells none again. A limit on one model is
told without an end, as the others still answer; one with no reset time is
told again only after a call on that model went through. A run that met
the account's limit before it did anything is owed one run once it is over, at
the reset or at the first call that goes through, one after another
(`cron/scheduler.ts`). Its own next time takes its place if that comes first;
one whose next time is within three hours of the reset just goes on, and one
paused, edited or run since is owed none. Runs says "Waiting for the usage limit" meanwhile.
An owed run that then meets something else is tried again each hour: past a
day of anything but a usage limit or a dropped connection it is given up,
and Runs says so.

## Where a message goes

`notify` from a turn goes to you on the first surface wired, or to a named
surface. From a scheduled run, a `notify` that names nowhere goes to the
run's own place on the server instead of your DM: the job's thread (under
its project's channel, or under `#kos` for a job at the root) or the
blob's channel. You are made a member of that thread (a job's, a blob's,
or KOS upkeep's, and no other) before it is posted in, so you are notified
as the DM did; nothing that used to reach you goes silent. When Discord
will not add you, the message goes to your DM as well, once however often
its send is tried, and a thread that is gone or the bot may not add you to
is not tried again for ten minutes; Discord not answering is no refusal,
and the next post tries again. A run whose message reached you, there or
in the DM, does not send its closing words after it, unless something in
the run failed afterwards. A fixed-actions
job's message, a blob's included, is a reminder in your own words, so it
@mentions you there and pings; a prompted run's does not. `to: "owner"`
(or `"discord"`) still reaches you directly, for a job that should.

A job's failing is told in its place with an @mention, and its recovery
there without one; KOS's upkeep (`kos.*`) tells both in one `#kos` thread,
"KOS upkeep", not a thread per job. A place guests can read is not used:
the message goes to your DM. A thread deleted under a job is let go and a
new one made for the post; if that fails too, or the place refuses the
post (no access, a locked thread), the message goes to your DM. With Discord down, a post whose thread is still to be made waits in
the send queue and the thread is made once Discord is back. Without a
server, or before it is laid out, all of these go to you as before. A
moved job's thread is let go and made again under its new project. A
turn asked in the DM that waited on an approval is answered in the DM,
even when its chat also has a thread. Approvals from a schedule still ask in `#needs-you`. A surface that is wired but not connected at that moment (Discord
still logging in, or dropped by the gateway) is not an error: a message for
you is left in the primary chat on the dashboard and the turn is told so.
A message for a channel or another person has nowhere else to go, so that
one fails. What a running turn sends meanwhile, an answer, a card, a post
mirrored into a thread, waits and goes out in order once Discord is back,
and an ask still waiting with no card anywhere gets one then. Up and down
are what the gateway's shard events last said. A send is a web request
rather than the gateway, so one that fails on the network (a name that
will not resolve, a dropped socket, a timeout, a 5xx) waits the same way
and goes again, first, on the reconnect or after half a minute. Files
wait up to 25 MB in all; past that a message waits as its words, which say
what was not kept. A channel or thread found gone when what waited for it
goes out is let go, as it would have been live, and the log says so. A dropped
gateway is one line in the log when it drops, one a minute while it stays
down, and one when it is back.

What you said on Discord while KOS was away, stopped or dropped, is read
when it is back: in the DM and in every channel and thread it last heard
in, oldest first, through the same gates as if it had come live, so a
guest's words are still a guest's. It reads only what came after the
last message it heard there, three rooms at a time, and only after a new
session: a resumed one is replayed its missed events by Discord. It reads
at most the last fifty messages and six hours of each, and says so there
when it left some out; a room quiet for longer than that, or no longer
bound, is let go until it next speaks;
an answer to one of them says "sent while KOS was offline" under it. What
is more than ten minutes old by then, the owner's or a guest's, is not
run: the room gets one note listing it ("These were sent while KOS was
offline and not run: ... Reply to run them."), one note for each person
who spoke, every line naming who said it, so a guest's words never ride
as yours; and so does its chat on the dashboard. Where catch-up reads from
moves past a message only once the harness has taken it, and not while
the room still waits to be read after a new session, so nothing said
while KOS was away is skipped.
Nothing is run twice, however it arrives.

A restart in the middle of a turn is said where the turn was: its story
on Discord, the line that would have become the record of what was done,
ends "interrupted by a restart", and its chat on the dashboard says the
same. What was waiting behind a turn when KOS stopped is not lost: your
own messages run, in order, once KOS is back, as they were going to, and
a guest's runs as that guest's while the room is still open to guests,
each answered where it was asked; anything else waiting (a schedule's,
work another chat passed on, a guest's in a room shut since, or anything
that waited more than ten minutes) is named in its chat for you to send
again.

No link KOS sends on Discord unfurls: every URL goes out in angle
brackets, so Discord draws no preview card for it and its crawler does not
visit the page. A card you see under a message is one KOS sent on purpose.

A blob's message is tagged as the blob's, since the bot is KOS and the
speaker is not. On Discord the words open with its name in bold; a card
takes the blob's colour as its stripe and, when there are no words above
it, its name as the author line. On iMessage and SMS the name comes first,
"Recap: …". The same tag is on a blob's answer when you spoke to it by name
from a surface, and on a notice left in the primary chat while the surface
was down. KOS's own messages carry no tag. An approval is asked on every wired surface, and the first answer
wins; the other prompts settle to say how it went, and so does a prompt
whose ask lapsed because nobody answered in time.
