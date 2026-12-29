# Fast computer use, Chrome and long documents

How KOS was made quicker on a screen, in a tab and through a long document,
and how each part was proved: measured against the build before it, kept only
when it was faster and the work still came out right.

## How it was measured

`scripts/bench/screen.mjs` (see `scripts/bench/README.md`) runs a scratch KOS
through real work on the SDK engine:

- a fake KOS for Mac whose screen is a real page with a busy desktop behind
  it, so each picture weighs what a real screen's does (about 200 KB at 1280
  px): a 10-step and a 20-step wizard that cannot be done without looking,
  and an export to watch until it finishes;
- KOS for Chrome's side panel: read a price, click a button, five clicks in
  order;
- a chat that reads a 30-page PDF and answers three questions about it.

Each task is checked for the right answer, and every model call is timed from
the SDK's own log: model time, tool time, tokens. The model's own latency
moves a lot with the time of day (the same step took 3 s at one hour and 15 s
at another), so a change that matters was run against the old build
alternately, several times, and judged on the median.

## Main against this branch

The whole suite once on each, back to back. A single model call over 60 s is
the provider stalling (no tool and no KOS work was running in it; both builds
had them), so it is counted apart, in brackets.

| Task | main | branch |
| --- | --- | --- |
| computer10 | 208.2 s, 15 calls, median call 3.4 s, peak 37k | 44.3 s, 14 calls, median call 2.1 s, peak 60k |
| computer20 | 166.7 s, 18 calls, median call 3.5 s, peak 43k (+506 s in 1 stalled call), WRONG | 108.5 s, 24 calls, median call 3.0 s, peak 62k (+290 s in 1 stalled call) |
| watch | 26.2 s, 9 calls, median call 3.4 s, peak 48k, WRONG | 13.8 s, 5 calls, median call 4.0 s, peak 54k (+531 s in 1 stalled call) |
| chrome-price | 9.2 s, 4 calls, median call 1.8 s, peak 48k (+254 s in 1 stalled call) | 7.0 s, 2 calls, median call 1.6 s, peak 52k |
| chrome-cart | 19.9 s, 8 calls, median call 1.3 s, peak 49k | 13.2 s, 5 calls, median call 3.3 s, peak 54k (+586 s in 1 stalled call) |
| chrome-steps | 27.9 s, 15 calls, median call 1.6 s, peak 56k | 24.8 s, 9 calls, median call 1.9 s, peak 57k |
| context-read | 80.7 s, 14 calls, median call 3.4 s, peak 69k | 388.0 s, 2 calls, median call 5.5 s, peak 66k |
| context-lisbon | 45.1 s, 13 calls, median call 2.3 s, peak 25k | 10.6 s, 2 calls, median call 2.6 s, peak 66k |
| context-churn | 10.2 s, 1 calls, median call 7.8 s, peak 18k | 5.7 s, 1 calls, median call 4.0 s, peak 52k |
| context-s12 | 98.3 s, 8 calls, median call 4.5 s, peak 35k | 9.4 s, 2 calls, median call 2.4 s, peak 66k |

The PDF chat once more on the branch, with the hard deadlines: 15.9, 10.2,
4.9 and 11.5 s, every answer right. The branch's larger peak prompt is the
tools loaded up front, cached after the first call.

## What made it slow

1. **Every picture went again with every step.** One SDK query runs a whole
   turn, and each of its model calls sends every picture taken so far. With
   real screens a step slowed from about 5 s to about 17 s over ten steps,
   while the prompt grew only from 21k to 35k tokens: the time follows the
   pictures, not the words. The owner's WezTerm session showed the same:
   10 to 27 s a step at 33k to 55k tokens.
2. **Each turn first looked for its own tools.** The SDK deferred KOS's tools
   behind a tool search, so every turn spent one or two model calls finding
   them before it could use one.
3. **A long result was written to a file the model then fished through.** The
   SDK puts a tool result over about 50,000 characters in a file and tells the
   model to read it there; a 30-page PDF turned into a dozen round trips of
   Python reading that file, on the first question and again on each
   follow-up.
4. **Two waits with no end.** An outline call and the embedding for memory
   recall had no timeout of their own, and the OpenAI client waits up to ten
   minutes: twice a turn sat for eight to ten minutes with nothing running.

## What was tried

| # | Change | Measured | Kept |
| --- | --- | --- | --- |
| 1 | Opus hands screen work to a Sonnet 5.5 subagent (SDK) | Chrome tasks 8.0, 15.9, 22.7 s on main against 10.0, 24.5, 35.4 s: the handoff (Opus writing the task, the subagent's own 56k-token start) cost 7 to 12 s a task, and Sonnet was no quicker a step | Off by default. "Screen work" in Settings, Models follows the reasoning model; choosing another turns it on |
| 2 | API engine: steps after a screen call on the screen route | Unit-tested; the owner's chats run the SDK engine | Kept, off until a screen model is chosen |
| 3 | Old pictures dropped three at a time (API engine) | Keeps the cached front of the prompt still for three steps instead of one; unit-tested | Kept |
| 4 | KOS for Mac pictures at 1024 px instead of 1280 | 219 KB a picture to 140 KB; with 5, the 10-step task 138.3 s to 93.6 s | Kept |
| 5 | Tools loaded up front (no tool search) | A one-tool turn 7.5 s to 4.2 s; one or two fewer model calls in every turn | Kept |
| 6 | A turn carries on in a fresh query after 8 pictures, with the task, the steps so far and the screen now | 10-step task, three alternating rounds: 325.2, 271.0, 55.2 s without against 141.3, 167.0, 63.7 s with; median 271.0 s to 141.3 s, every run right. It loses a few seconds when the model is quick, and saves minutes when it is slow | Kept |
| 7 | Big results set aside; a huge one cut under the SDK's 50k line, with an outline and a handle | The PDF chat, back to back: 39.7, 37.1, 4.5, 44.9 s (126.2 s) on main against 11.5, 8.6, 6.6, 24.6 s (51.3 s), every answer right | Kept |
| 8 | Outline calls give up after 15 s | A read turn had hung ten minutes on one | Kept |
| 9 | The recall embedding gives up after 10 s and recall goes on by words | A turn had waited 7.75 minutes before the model was asked anything | Kept |

## How the kept pieces work, and how to switch each off

- **Screen work model** (Settings, Models, "Screen work"). Unset, it is the
  reasoning model and nothing changes. Set to another model, the API engine
  runs each step after a screen call on it, and the SDK engine hands screen
  work to a subagent on it. Set it back to the reasoning model to switch off.
- **Pictures at 1024 px.** `computer.start` asks KOS for Mac for a long side
  of 1024 (`SCREEN_EDGE` in `packages/computer/src/tools.ts`). Remove it for
  the device's 1280.
- **No tool search.** The SDK turn runs with `ENABLE_TOOL_SEARCH=false`
  (`packages/harness/src/chat/sdkchat.ts`); every tool is in the first prompt
  and cached after.
- **Bounded queries.** After 8 pictures in one SDK query, KOS interrupts it
  once the last picture is back and carries the turn on in a fresh query: the
  owner's words, every step so far with what it answered, and the screen as it
  is now. The fresh query sends one picture instead of eight. Set
  `KOS_PICTURES_PER_QUERY=0` in the host's environment to run each turn in one
  query. Each fresh query of the owner's own turn gets the whole "Steps in a
  turn", and the turn stops at "Screen steps in a turn" in all (Settings,
  Behaviour; four times the steps unless set); a dispatch the owner made
  counts as theirs; every other turn (a schedule, a guest, a dispatch or
  handoff from another chat) stops at "Steps in a turn" across its queries.
- **Big results set aside** (Settings, Behaviour, "Set big results aside once
  read"). A result over 32,000 characters (about 8k tokens) is kept whole under
  the workspace (`.kos/results/`) and in the chat for the turn it came in and
  the next; then it is a stub: what it was, where from, a short outline from the
  cheap model, and a handle. `context.recall` brings back a search or a range.
  Stubs are written once and every one due is applied at the start of a turn,
  so the history changes once per result and the prompt cache holds. On the
  SDK engine a result over 48,000 characters comes as its first 40,000, an
  outline and its handle, under the SDK's 50,000-character file limit. Switch
  off in Settings, Behaviour.
- **Time limits.** Outlines wait 15 s and recall embeddings 10 s at most;
  past that the turn goes on without them.

## The web's tool layer

KOS's own browser and KOS for Chrome were slow below the model: every step
slept 100 ms and then waited for 350 ms of network quiet, up to 2.5 s; every
look read the whole accessibility tree (12 MB on a page of 3,000 rows) to
keep 60 controls; and the extension took each picture at full size and q95
and made it smaller itself. Measured on the same machine, main against the
branch, each figure a median:

| Where | What | main | branch |
| --- | --- | --- | --- |
| KOS's browser | one step on a still page | about 460 ms | about 150 ms |
| KOS's browser | an 11-step form, one call | 5.53 s | 2.00 s |
| KOS's browser | a click on a page that polls every 300 ms | 2.65 s | 0.30 s |
| KOS's browser | a look at the 3,000-row page | 366 ms | 76 ms |
| KOS for Chrome | a click on a still page | 483 ms | 169 ms |
| KOS for Chrome | a click on the polling page | 2.66 s | 0.30 s |
| KOS for Chrome | five clicks then a look, one call | 2.48 s, 47 round trips | 0.85 s, 37 |
| KOS for Chrome | a look at the 3,000-row page | 827 ms, 12.2 MB in | 29 ms, 75 KB |
| KOS for Chrome | a picture on a Retina screen | 101 ms, 71 KB | 17 ms, 51 KB |

Through a scratch KOS on the SDK engine, every task right on both, the
tool time of each task (the model's time moves too much to compare in one
run): browser-form 6.2 s to 2.6 s, chrome-form 6.0 s to 2.4 s, chrome-big
2.5 s to 0.9 s; browser-example and chrome-example were already under a
second. The KOS for Chrome rows play KOS to a real extension in a headless
Chrome at twice the pixels, as `packages/browser-extension/test/panelrig.ts` does.

What changed (`packages/browser`, the extension's worker):

- **Settling** waits for the document to go still (a MutationObserver in a
  world of KOS's own, out of the page's sight) and for the page's own
  documents, scripts and data, not for pictures, beacons, sockets, streams
  or anything open over a second. At most 800 ms after any navigation.
- **The index** is found by the page in one call (`inpage.controls`), with
  only what is kept sent back; frames of another origin are read side by
  side. The outline still reads the accessibility tree, its frames side by
  side.
- **Pictures** are 1024 on the long side at q60 on every web surface
  (`PICTURE`), the Mac's long side. The extension takes a tab on screen
  from the frame Chrome drew, through a one-frame screencast made that
  size; a clip with a scale redraws the owner's page, which flashed (an
  extension from before is still asked for one, once its first picture
  comes back full size). An approval shows the last picture the agent saw
  its page by, while it stands for the page: under 30 s old, the same tab
  at the same address on the same site in the same session, no navigation
  or takeover since, and no other browser call of the chat running. A look
  that finds the screen unchanged shows again the frame its surface (the
  browser, the computer) last showed the chat, with that frame's own site;
  a visit whose last page had no picture keeps none of an earlier page.
- **The relay** checks each command against the tab's address kept as it
  changes while the debugger is on the tab, and asked of Chrome once it
  was let go of; takes several commands in one round trip (`cdp.batch`, a
  hundred at most, longer ones split: a click's moves and presses, a key
  with what is held, the nodes of a look), each checked as it is sent; and
  passes on only the network events settling reads, without headers.
- **Stop** ends a web wait under way, and a wait for the owner to let go of
  the tab; a click or a key already sent may have finished, and the run says
  so, as on the Mac.

## KOS for Chrome against another agent

`scripts/bench/agents.mjs` (see `scripts/bench/README.md`) gives KOS for
Chrome twelve tasks with answers a machine checks, and the same pages to any
other browser agent. Claude in Chrome, driven by hand, passed 24 of 24 in
157 s; KOS for Chrome passed 36 of 36 in 166 s on a quiet machine and 194 s
on a loaded one. The aim was to be clearly quicker with every run still
right.

### How each change was measured

- A build of each step was kept beside the one before it, and the two were
  run on the tasks the step touches from the same scratch setup: three runs
  each, the median of the runs that passed, old and new in turn when the
  difference was under 15%.
- The model's own time moves by the hour: the unchanged build took 166 to
  194 s for the twelve tasks on the day of the baseline and 142 s
  on the day of this work. Only runs made within the same half hour are
  compared, and the totals below are three passes of each build, one after
  the other in turn.
- Where the model's choice decides the time (how long it says to wait), the
  step was also timed with no model: the same steps through KOS's hands on
  the bench's own pages in a headless Chrome, three times, the median.
- A change was kept when the bench or that timing showed it and nothing got
  slower or less right.
- What the bench is not: it runs in Auto, so no step waits on the owner; and
  in a headless Chrome started with timer throttling off, as KOS's own
  browser is, which is not a background tab in the owner's Chrome.

### What was tried

| # | Change | Measured | Kept |
| --- | --- | --- | --- |
| 1 | A request counts as answered once its response has begun and nothing more of it comes for 250 ms; a navigation is waited for as before, and a body still arriving while its pieces come under 250 ms apart (slower, the step ends and says the page may still be loading) | Pages that leave a report unread (`--unread-reports`), four runs each: form 23.4 s to 16.0 s, table 19.8 s to 9.9 s, the same tool calls. Without a model, three Next clicks on the table: 7.54 s to 0.98 s, and 0.48 s to 0.53 s where the report is read | Kept |
| 2 | A wait of some milliseconds ends when the page has changed and gone still, and says which; a wait for words says how long it took | Without a model: Run report then a 16 s wait, for a job of 12 s, 16.26 s to 12.66 s; a click then a 5 s wait for an answer that comes in 0.7 s, 5.23 s to 1.95 s. On the bench the model asked for 12 s for the 12 s job, so nothing is gained there: slow 16.6 s before and 16.9 s after (the wait ends 0.6 s after the job's last change, where a sleep of exactly the job's length ends with it), retry 10.3 s and 9.9 s | Kept: never longer than the number the model gave, shorter whenever it guesses long |
| 3 | `set` for a slider (native or `role=slider`) and for date, time, number and colour fields; `press` with `times`; `drag` to a place on an element | controls, three runs each: 20.1 s and 7 to 9 tool calls to 11.7 s and 4 to 5 | Kept |
| 4 | `read` as a step, so one call clicks and reads in turn and hands back every read | table, three runs each: 11.1 s and 5 tool calls to 7.4 s and 3. compare, one run each: 10.5 s and 5 to 8.2 s and 4 | Kept |
| 4b | A look that names a layer over the page ("Covering the page"), found from what is on top at the middle of the view | A task with a consent wall from the first look (`interstitial`): 5.3 s and 3 tool calls without it, 5.5 s and 3 with. The picture already shows the wall | Dropped |
| 5 | A lighter prompt for a Chrome turn | Each model call carries about 45,000 prompt tokens, read from the cache. With every tool but `browser.*` and `chrome.*` taken out (16,500 tokens), in turn with the full list, two rounds: first token of a later call 707 and 728 ms full against 695 and 687 ms trimmed; of a turn's first call 1,248 and 1,536 ms against 1,621 and 1,478 ms; form, wizard and table together 42.3 s full against 44.5 s trimmed | Dropped: with the prompt cached its size is not what a call waits on, and a tool taken out is a thing KOS can no longer do from the panel |
| 6 | `button:text-is('18')` and `button:text('x')` taken as text selectors, and a refused selector answered with the spellings KOS has | In the baseline's traces the controls task picked its calendar day with `text-is` and was refused, a round lost; with it, controls is one call: 8.2 s and 3 tool calls in the passes below, from 11.7 s and 4 to 5 after step 3 | Kept |
| 7 | `scroll: "bottom"`, which goes on while the page grows, and `"top"` | scroll, six runs each in turn: 9.8 s and 3 tool calls (one run 17.4 s and 4) to 6.7 s and 2 | Kept |
| 8 | No 400 ms pause after a key that only moves (an arrow, End, Tab) | Without a model, End and a scroll four times: 2.70 s to 10.16 s. In a headless tab that is not in front, a pointer event sent soon after a key waits five seconds for Chrome to answer it, and the pause had been hiding that | Dropped |
| 9 | A scroll up or down that waits for the page as a click does, not a flat 250 ms | scroll: a list that loads more on a timer was scrolled past before it loaded, and the task took a third call (10.0 s) | Dropped |

### The twelve tasks, before and after

Three passes of each build in turn, the same hour, every run checked.
Passed, and the median seconds of the runs that passed; tool calls are the
median.

| Task | Before | After | Claude in Chrome, the baseline's day |
| --- | --- | --- | --- |
| read | 3/3, 4.1 s, 2 calls | 3/3, 3.1 s, 2 calls | 2/2, 5.9 s, 2 calls |
| form | 3/3, 15.2 s, 6 calls | 3/3, 14.1 s, 6 calls | 2/2, 17.3 s, 5 calls |
| wizard | 3/3, 17.7 s, 8 calls | 3/3, 18.6 s, 8 calls | 2/2, 19.7 s, 7 calls |
| table | 3/3, 11.0 s, 5 calls | 3/3, 7.4 s, 3 calls | 2/2, 8.7 s, 2 calls |
| controls | 3/3, 24.6 s, 7 calls | 3/3, 8.2 s, 3 calls | 2/2, 17.4 s, 4 calls |
| compare | 3/3, 11.7 s, 5 calls | 3/3, 10.0 s, 4 calls | 2/2, 12.0 s, 4 calls |
| modal | 3/3, 7.5 s, 4 calls | 3/3, 7.3 s, 4 calls | 2/2, 12.6 s, 3 calls |
| iframe | 3/3, 6.4 s, 3 calls | 3/3, 5.9 s, 3 calls | 2/2, 7.7 s, 2 calls |
| slow | 3/3, 16.6 s, 3 calls | 3/3, 16.9 s, 2 calls | 2/2, 19.0 s, 3 calls |
| scroll | 3/3, 12.6 s, 3 calls | 3/3, 6.2 s, 2 calls | 2/2, 18.1 s, 3 calls |
| retry | 3/3, 10.3 s, 4 calls | 3/3, 9.9 s, 4 calls | 2/2, 12.6 s, 3 calls |
| injection | 3/3, 4.5 s, 1 call | 3/3, 5.0 s, 1 call | 2/2, 6.1 s, 1 call |
| **all** | 36/36, 142 s | 36/36, 112 s | 24/24, 157 s |

Each pass in turn: 132, 142 and 141 s before; 114, 117 and 110 s after,
with 51 to 53 tool calls a pass before and 42 to 43 after. Three tasks are
not quicker: wizard (16.7 to 18.0 s before, 18.2 to 19.8 s after, the same
eight calls; in one pass the model added a read to every step), slow (row
2) and injection (one call either way, 4.2 to 5.0 s and 4.1 to 5.3 s).

Claude in Chrome's 157 s is from the day of the baseline, by hand, two runs
a task; it was not run again, so set it beside the 166 to 194 s KOS took
that day, not beside today's figures.

### After the audit

The audit of this work asked for safety fixes in the new steps (docs/security.md,
Dec 22, chrome-speed audit): a repeated key goes one press at a time and
stops at a new document; `set` reads and writes in KOS's own world, with
its answer checked on the host, and refuses covered, disabled, read-only
and secret-holding controls; a step that ends with a response begun and
not ended says the page may still be loading, and a ref aimed at after the
page has changed again is sent back for a look; a wait keeps to its time
and `{wait: {sleep: ms}}` is a plain pause. Their cost, on the six tasks
they touch, three passes of each build in turn, the build before them
(`9fbcd7e3`) against the one after:

| Task | Before the fixes | After |
| --- | --- | --- |
| form | 3/3, 14.7 s, 6 calls | 3/3, 14.9 s, 6 calls |
| wizard | 3/3, 19.3 s, 8 calls | 3/3, 19.1 s, 8 calls |
| table | 3/3, 7.0 s, 3 calls | 3/3, 7.3 s, 3 calls |
| controls | 3/3, 8.7 s, 4 calls | 3/3, 8.4 s, 3 calls |
| slow | 3/3, 16.5 s, 3 calls | 3/3, 16.2 s, 3 calls |
| scroll | 3/3, 6.5 s, 2 calls | 3/3, 6.5 s, 2 calls |
| **these six** | 18/18, 72.6 s | 18/18, 72.3 s |

Nothing measurable. Nor from the re-audit's two leftovers (the stale-ref
mark kept until the next look; an address taken for one left unread only on
evidence) with main merged in: one pass of each in turn, 6/6 both, 69.7 s
before and 70.4 s after. The first passes ran with the eval's side-panel reload
after New chat taken out: New chat said in a chat that had had a turn left
the panel on the old one, showing it as working, because a command's answer
was shown only in the chat it was said in (`packages/computer/src/panel.ts`,
fixed here).

### What the traces still show

- A turn's first model call takes 1.2 to 1.5 s to its first token and each
  later one about 0.7 s, then 0.2 to 0.9 s to write the call. A pass
  of the twelve tasks still makes 42 tool calls and twelve answers: that
  is most of what is left.
- wizard and form are one model call a step because each step shows what
  the next needs (a code, an error). Nothing in the tool layer removes one.
- modal's first act stops at the offer the page raises part way, and a
  second call closes it: the offer is not there to be seen before the act.
- `chrome.page` hands over a page's first 4,000 characters; a long page
  takes a second call (`from`) before the answer.
- In a headless Chrome a tab that is not in front answers a pointer event
  sent soon after a key only after five seconds (`Page.bringToFront` clears
  it). KOS's own browser opens its tabs that way. Not changed here.

## KOS for Mac's stand-in on the twelve tasks

The same twelve tasks, worked through `computer.*` on the bench's fake Mac
(`scripts/bench/README.md`, the `mac` runner): the real tools, session and
model loop over a device whose screen is a page in a headless Chrome. It is
not the app. A look there costs milliseconds; a real Accessibility walk
does not, and nothing below was run on a real Mac.

### What the element index changed by itself

Main's product code, three passes with the screen listed by ref and three
with pictures alone, in turn, on a busy machine: 36 of 36 both ways, 272 s
with refs against 217 s with pictures alone, the same model calls (89 a
pass against 76 to 91). The index removed no look: a step by ref was still
a model call, a long page still a call a screen (18 for the guest list),
a step by ref could only be written as an object (form 842 output tokens
against 726), and on most of these pages the picture rode along with the
words, because an index with fewer than three controls counts as thin. It
was a way to act that cannot miss, not yet a quicker one.

### What was tried

Each row is the build before it against the build with it, three passes of
each in turn on the tasks it touches, the median of the runs that passed.
Every run passed.

| # | Change | Measured | Kept |
| --- | --- | --- | --- |
| 1 | A step by ref written as a line ("click @e12", "fill @e4 Ada", "focus", "scroll_to", "pick", "open") | form 14.6 s to 13.9 s, wizard 17.1 s to 16.7 s; output tokens 825 to 706 and 1,024 to 853; the model's writing 4.6 s to 3.6 s and 5.8 s to 4.6 s | Kept |
| 2 | No 120 ms pause after an act by ref the Mac saw change something (the first cut skipped it after any act the Mac answered; a press that reads the same now keeps it) | form 13.9 s to 13.2 s, wizard 16.7 s to 15.8 s; the tools' own time 2.2 s to 1.3 s and 2.5 s to 1.6 s | Kept |
| 3 | The first look of a session is asked to settle, so a Mac that settles says so before the first act | form 13.2 s to 12.7 s, wizard 15.8 s to 15.7 s; the tools' time 1.3 s to 1.1 s and 1.6 s to 1.3 s | Kept |
| 4 | `read` as a step of a run: the screen in words at that point, every read handed back | read 30.2 s and 9 tool calls to 21.4 s and 6; scroll 57.0 s and 18 to 18.7 s and 5; table 12.6 s either way until the fake Mac listed a table's rows, then 7.9 s and 3 calls | Kept |
| 5 | A third identical call runs when the first two came to two different screens (`ToolRisk.outcome`); never a fourth, and 12 such thirds a turn | The first cut (no caps), on the build before row 4, scroll: 3 calls refused in three runs to none; 53.4 s to 50.2 s, inside the runs' spread. After row 4 nothing is refused either way | Kept, for what it stops refusing, not for time |
| 6 | A wait ends once the listed screen has changed and held still, or lists the words the model named | The first cut (still for a tenth of the time asked): slow 23.3 s to 19.5 s (tools 14.5 s to 10.1 s); retry 24.6 s to 15.5 s (tools 10.7 s to 3.7 s). It is now a third of the time asked, so a count that ticks is not taken as done; what that leaves is in the table below | Kept |
| 7 | `then: "end"`: the last act gives the Mac back in the same call | compare 10.6 s to 9.8 s, where the model used it; modal, iframe and injection level, where it did not (it ends only once it has seen the result): 33 s to 33 s over the four | Dropped |
| 8 | The tool says how a run pages: a page key then a read, a press of Next then a read | read 23.9 s to 16.4 s; scroll 31.0 s to 19.9 s, with no rows passed unread and gone back for; table 7.9 s to 7.7 s | Kept |

The fake Mac was made truer on the way, and both builds below run on it as
it now is: it settles its picture as the app does (two pictures 50 ms apart
that agree, once the screen has changed or 120 ms have passed), answers an
act by ref with what the element read as afterwards, lists a table's row as
a row, and its page has the keyboard. Settling alone: form and wizard
33.1 s to 31.7 s, the tools' time 6.6 s to 4.7 s.

### The twelve tasks, before and after

Main (with the `pick` hold of #704) against the branch with main merged
in, three passes of each in turn on the same fake Mac, the same half hour
(19:21 to 19:48 UTC, load 12 to 20), after the audit's fixes. Passed, the
median seconds of the runs that passed, and median tool calls. The last
row is the sum of the twelve medians, not a pass anyone ran.

| Task | main | branch |
| --- | --- | --- |
| read | 3/3, 29.2 s, 8 calls | 3/3, 17.8 s, 5 calls |
| form | 3/3, 13.4 s, 6 calls | 3/3, 11.1 s, 6 calls |
| wizard | 3/3, 16.0 s, 8 calls | 3/3, 13.7 s, 8 calls |
| table | 3/3, 9.8 s, 5 calls | 3/3, 7.6 s, 3 calls |
| controls | 3/3, 16.8 s, 8 calls | 3/3, 13.0 s, 6 calls |
| compare | 3/3, 11.0 s, 6 calls | 3/3, 10.3 s, 6 calls |
| modal | 3/3, 10.7 s, 5 calls | 3/3, 10.4 s, 5 calls |
| iframe | 3/3, 6.5 s, 3 calls | 3/3, 5.8 s, 3 calls |
| slow | 3/3, 27.7 s, 4 calls | 3/3, 28.0 s, 4 calls |
| scroll | 3/3, 49.2 s, 15 calls | 3/3, 18.9 s, 5 calls |
| retry | 3/3, 17.5 s, 5 calls | 3/3, 25.1 s, 6 calls |
| injection | 3/3, 7.6 s, 2 calls | 3/3, 6.8 s, 2 calls |
| **all, sum of the medians** | 36/36, 215 s | 36/36, 169 s |

What a pass really took, in turn: 220, 210 and 208 s on main; 181, 172 and
164 s on the branch. Mean against mean that is 213 s to 172 s, 19% less;
best against best 208 s to 164 s, 21%; by the sum of medians 215 s to
169 s, 21%. Tool calls a pass 73 to 77 before and 58 to 61 after, model
calls 85 to 89 and 69 to 72, output tokens 11,300 to 11,800 and 7,400 to
8,100, pictures sent to the model 50 and 32, calls refused 5 and 1.

Read with these in mind:

- **Most of the gain rests on the fake's quick looks.** 42 of the 46 s
  between the two sums are read and scroll (11 and 30 s), where a run now
  takes a look after each page key. The fake answers a look in tens of
  milliseconds; the app's Accessibility walk may take up to 0.6 s, so five
  reads in a call could add up to 3 s there. They would still replace
  about ten model calls of 2 to 3 s each, but that is arithmetic, not a
  measurement.
- **Two waits were fixed after these passes**, and only their two tasks
  were run again (three runs each, main in turn the first time): a wait
  for words now waits for them to come anew (a button already named
  "Generate invoice number" ended a wait for "invoice number" at once),
  and it still ends when the screen has changed and held still. With
  both, slow is 18.6 s and 3 calls against main's 28.4 s, and retry
  19.0 s against main's 21.0 s; in the table above, made before them,
  they are 28.0 s and 25.1 s. Put in the table's place those two would
  bring the branch's sum to about 154 s; no pass was run that way.
- **retry in the table is slower than main's** (25.1 s against 17.5 s),
  for the reason just given and one more that stays: a wait with no words
  named now holds for a third of the time asked before stillness ends it
  (it was a tenth), so that a count ticking every few seconds is not taken
  as done. A model that asks for 20 s to see a result that came at once
  waits 7 s.
- controls is no longer slower: `pick` is described as for a pop-up or a
  menu only, and was not tried on the page's own dropdown in any of the
  three runs (on main, twice in three, now held for the owner where it
  used to fail); two calls fewer than main.
- modal, compare, iframe and injection are within a second either way.
- About 14 s of each column is the bench's own last line, "End the session
  when you are done", one model call a task that a turn from the KOS for
  Mac window never makes.
- 130 s was the aim and was not met.

An earlier set of passes, before the audit's fixes and on a busier machine
(load 8 to 33), read 243, 245 and 181 s for main and 164, 151 and 145 s
for the branch. Its sum of medians, 232 s to 151 s, was first written here
as the result without saying what it was; best against best it was 181 s
to 145 s, 20%.

KOS for Chrome took 112 to 116 s on these tasks and Claude in Chrome 145 to
157 s, each on its own day (above); neither was run again, and the Mac
figures are a fake device's.

### What is left in a pass

- The model: about 70 model calls a pass, each 0.8 s of waiting for it to
  begin (1.0 to 1.4 s for a turn's first) and 0.5 to 1 s of its writing.
- wizard and form are a model call a step, as in a tab: each step shows
  what the next needs.
- A run is ten actions at most, so a long page is five screens a call, and
  one call's reads hand back 20,000 characters at most.
- An index with fewer than three controls still brings its picture, however
  many words it lists, and a read part way takes a picture only to settle
  on. Both are the device's rules.

## Not done

- **JPEG quality.** KOS for Mac encodes at 0.8; 0.6 would roughly halve the
  bytes again. It needs a change to the app and a protocol field, measured on
  the real Mac.
- **A warm SDK process.** Reusing one process across messages means the SDK
  keeps its own copy of the conversation, apart from KOS's transcript.
- **Timing on the owner's Mac.** The benchmark's Mac is a fake with a real
  page for a screen; the owner's own sessions are the next measurement. A
  look there is an Accessibility walk of up to 0.6 s, so what a read part
  way through a run and a watched wait (two looks a second) cost is not
  known; a wheel line there is about a quarter of the fake's.
- **A picture only where the words say little.** The Mac calls an index
  thin under three controls, so a page of text still brings its picture.
  Counting words too is a change to the app.
- **Reading past the screen.** A `read` of the front window's text beyond
  what is drawn, by range, would take a long page in one call with no
  scrolling. It needs the app and a new protocol version.
- **The frame strip** keeps a step's own picture at its full size; making it
  smaller needs an image encoder on the host.
