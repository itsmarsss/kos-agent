# Computer use

KOS can see and work a computer the owner has paired: the screen, the
pointer, the keyboard. The KOS core never leaves its jail to do it. A computer
is reached only through **KOS for Mac**, an app the owner installs on it, which
dials out to KOS, enforces its own rules, and shows the owner every moment it
is being driven.

Two packages, one protocol:

- `packages/computer` (`@kos/computer`): the KOS side. Pairing, the socket
  devices connect to, sessions, and the `computer.*` tools.
- `packages/device-macos`: KOS for Mac, a menu bar app.
- `packages/device-shared`: the Swift both apps share: the wire, the kit
  they are drawn from, and the line to KOS.
- `packages/browser-extension`: KOS for Chrome, a device that offers a
  Chrome's tabs instead of a screen (see [browser-extension.md](browser-extension.md)).
- `packages/device-ios`: KOS for iPhone, a device that only chats. It pairs
  and proves itself as the others do, but offers KOS no screen, no input and
  no browser (see [A phone](#a-phone)).

KOS's **cloud browser** is KOS for Chrome too, in a Chromium that runs
beside KOS on a server (`docker/browser`, the Compose profile `browser`;
[setup.md](setup.md) 5d, Cloud browser). It proves itself like any Chrome,
but pairs with a code of its own: `POST /api/devices/pairings` with
`{ "cloud": true }` (Settings, Devices, Add the cloud browser), which KOS
keeps on the device's row and which only a Chrome may redeem. Such a
device is a session target alone: KOS takes no side-panel event from it
and never takes its decision on an approval. `chrome.start` with no Chrome
named uses it while it is online, or the owner's Chrome, as Settings,
Devices, KOS works in chooses (`browser`: `cloud`, the default, `owner` or
`ask`), pinned by id before the call is judged. Its security:
[security.md](security.md), The cloud browser.

The computer KOS runs on and a laptop across the internet are the same case:
KOS for Mac on the host Mac dials `127.0.0.1`, on the laptop it dials the
server. The device always connects out, so nothing listens on it.

## Using it

1. Settings, Devices, Add a device. KOS shows a code and a link.
2. On the computer, open KOS for Mac and paste the link (or the address and
   code). The link opens it directly when the dashboard is on that computer.
3. Grant Screen Recording and Accessibility when it asks.

Then any chat can ask: "on my laptop, open the Figma file from yesterday".
The owner's words pick the place: my Mac, my screen or KOS in Mac is the
computer; my Chrome, my browser or KOS in Chrome is their Chrome; KOS's
browser, or no place named, is KOS's own. Every chat is told so (the "Where
to act" part of its prompt, `kernel/where.ts`, on both engines), and each of
the owner's turns is told what is paired and online, as `computer.devices`
says it. Asked for on a device, the work is done there, never sent as a link
or moved to another place unasked.
`computer.devices` says what is paired and online, asking nobody.
`computer.start` picks the computer when one fits (or the one named; when
several could be meant, or the one there is is offline, it says what is
paired), the device asks you to allow the session, for how long, and the
session starts with its first picture. When you speak in the KOS for Mac
window no start is needed: the turn's first `computer.act` asks for the
session on that Mac, offering the app in front first and showing your words
(or the call's `intent`) as the task, and answers with the screen. Any other
turn in that chat (typed on the dashboard, a dispatch, a schedule, a resumed
approval) calls `computer.start`. After a no, an ask left unanswered (told to
the model as not answered, not as a no), or the owner's Stop, the turn does
not ask again. Stop while the device is asking withdraws the ask: KOS sends
`session.end` for it, the device takes the prompt down, and a yes given after
it, or after the turn ended, is given back at once.

**Stop.** The Stop in either device's chat (there while a turn, a session or
an ask is on the go: beside Send in KOS for Mac, in its place in KOS for
Chrome; or Cmd+Enter), and the Stop on the bar, stop the chat's turn as the
dashboard's does, end its session on any device and withdraw any ask for
one; the rest of that turn asks for no session again.
The owner ending a session on the device while a turn runs is the same Stop.
Stop on the chat anywhere else (the dashboard, a channel's `/stop`) is that
Stop too: the chat's session ends on its device in the press, whoever
started it and paused or not, its ask is withdrawn, and `session.end`
carries `stopped: true`, which the device remembers as a Stop pressed on it
(Stop lasts, below). A device from before `stopped` ends the session and
remembers nothing.

A device's Stop is drawn where it is pressed, before KOS answers: the foot
says Stopping, with no dots and no clock, and the button is down until the
turn's end comes, or says KOS has not answered after two seconds and can be
pressed again. `chat.stop` that finds nothing running is answered with
`chat.status` (`story: null`), so no device is left saying Stopping.

Words still waiting behind the turn when Stop lands are not run. Typed, each
goes back to the device that sent it: `chat.status` with `error`, the words
as sent in `said`, and `unread`, the words as they stood (edited on the
dashboard while they waited, or not). The device puts `unread` back in the
box ahead of anything typed since, with the files that went with it, and
leaves the stopped turn as it is: that turn ends by its own status, and its
own words are never given back. The chat also keeps a line for the owner,
which no model reads, with the words that were not run, so they are not
lost where the sender is gone (a page reloaded, a phone locked, a restart).
Words that wait on a New chat still being made are given back so too, by a
Stop from the device that said them.
Words to give back are kept (`device_owed`, with secrets taken out, the
latest fifty for a day) until the device answers that it has them, so a line
that is down, or a KOS started anew, loses none: they are said again as the
device next sends `chat.open`. Each carries an id, `back`, the same each
time, so a device whose answer was lost puts them in the box once. Whether
their chat is `gone` is read as they are said, not as they were refused. A
typed command (`/plan`) from before a panel opened is told of, not put back. A
device that shows no chat of that KOS (no side panel open on it, the Mac's
window on another) refuses them with `no_panel`, and they are kept.
Unpairing the device forgets them.
A message the owner dropped from the queue is not given back. Work that is
not the owner's words (a schedule, a guest, a handoff) is left to run. The
kill switch does the same, and says KOS was shut off.

A chat that is deleted runs nothing more. Its running turn stops, and what
waits behind it, whoever sent it and heard words too, goes back to its
sender: a device is shown another chat, then told each with `error`, `gone`
and, where the dashboard changed it as it waited, `unread`; a schedule,
another chat, Discord or the dashboard is told "That chat is not here any
more. Your words were not sent." as it is told of any failure.
An ask approved but not yet run lapses with the chat, one that runs is
stopped, and nothing starts a turn there again: a turn needs its chat's row,
which holds its project and tool scope.

**Ask and Auto.** The chat's mode ([browser-extension.md](browser-extension.md),
The chat's mode) is honoured on the Mac too: in Ask (the default) each
`computer.act` call of a turn begun in the KOS for Mac window that does more
than look (a screenshot, a zoom, a wait) goes to KOS's approvals once a
session is live; in Auto it does not. The first call of a turn only starts
the session, which the Mac asks for itself, so it is never asked twice. Auto
starts a session unasked only on a Mac set to leave its sessions to KOS's
approvals, and only with the chip's "start sessions too"; a Mac that asks on
itself still asks.

In Auto on a Mac that indexes its screen, what is held for you is judged
from what a step acts on, not from what the model says it is for: a press
of a control named for sending, posting, deleting or paying; a submit on a
form with payment fields; a Return that would press such a default button;
Command-Return; Command-Delete outside a text field; a menu item named so.
See [Held in Auto](#held-in-auto).

A session your own turn started belongs to its chat and lasts until its
time, the device's idle limit, `computer.end`, you switching the chat window
to another chat (once a turn still running in the one you left has ended),
Stop, or the kill switch, so an approval decided later still finds it. A turn
keeps its own chat however the window is switched meanwhile: its steps and
pictures are told as that chat's, and its browser and screen calls stay on
that device. One that
other work started (a schedule, a dispatch, a guest) ends with its turn,
unless `keep` on `computer.start` holds it. A start KOS made unasked is in
the audit log as `computer.start` or `chrome.start`.

While KOS is in control:

- a glowing border runs round the screen it is using;
- its cursor glides to each point, marked as KOS's;
- `computer.act` takes one action or, as `actions`, a short run of them
  (click a field, type, press Return) with one picture at the end, so a
  sequence it can see through costs one round trip. The run is the same
  runner `browser.act` uses: Stop between actions and inside the one in
  flight, one wait budget of a minute a call for every wait in it (a pause,
  a wait for words on a page, the settle before the picture), none past the
  run's deadline, and "Done: ... Step 3 (click) failed: why." when it stops
  part way. An action may be written as a line ("click @e12", "fill @e4
  Ada", "focus @e4", "scroll_to @e30", "pick File > Save As…", "open
  TextEdit", "click 261,230", "type hello", "key cmd+a", "scroll down 5
  400,300", "drag 1,2 30,40", "wait 2", "read"): the same action in a
  fifth of the tokens, made into its object at the guard's door, before
  the call is judged, shown or run (`ToolRisk.shape`). `type` types
  everything after the verb as written, a ref's spelling too: typing into
  a ref is written as an object. The run is read under `actions` alone, by the rules
  and the runner alike: `steps`, a run beside a single `action`, or a line
  that spells no action is refused before anyone is asked. A zoom as the run's last action is its picture, closer (to read
  what the run brought up); anywhere else in a run it is refused before
  anything is done. Stop in a step a device cannot take back says no more than
  "step 3 may have finished on the device";
- `read` as a step of a run lists the screen in words as it is at that
  point, with no picture, and the result hands back every read in order
  ("Read 1: ...", each in its own fence): Page Down, read, Page Down, read
  goes through a long page or list in one call where it took a call a
  screen (a page key moves one screenful, so nothing is passed unread as
  a long scroll can), and press Next, read, press Next, read goes through
  the pages a button turns, its ref holding while the button is there.
  A read is a look: it acts on nothing and asks nobody, the steps after it
  are held to what it listed (a ref it no longer lists fails as stale), a
  run that ends on one has had its look, and one that stops part way keeps
  what it read. It is a look in passing: it never answers the owner's
  scroll (a read that finds they scrolled stops the run, and the step
  after one they scrolled during is refused), and it is words alone. One
  call's reads hand back 20,000 characters at most, 10,000 a read: the
  read that would pass that is not kept and the run stops there and says
  so. Only on a Mac that indexes its screen;
- a `wait` on a Mac that indexes its screen watches it, in words alone,
  twice a second. It may name words to wait for (`text`, or as a line
  "wait 30 Report ready") and is then over as soon as the screen lists
  them, in a name or a value, whatever their case, or lists them once
  more where it said them already (a button's own name is not the result
  waited for); it says whether they came. Words or none, it is also over early when the screen changed
  and then held still, so a wrong guess at the words costs no more than
  naming none: for a third of the time asked for (never under
  0.6 s), and for twice the longest gap seen between two of its changes.
  So a screen that keeps a beat (a count, a log, a clock) quicker than a
  third of the wait is waited on while it beats, since it is still between
  two beats as well; one with a slower beat can still end a wait early,
  which is what naming the words is for. It says which it was ("Waited 3s
  of 6s: the screen changed and then held still"), gives
  the time it did not use back to the call's one budget, and never runs
  past the time asked. A screen that had already moved on from the chat's
  last look when the wait began has changed already. One that never
  changes is waited on in full, as on a Mac that sends pictures alone,
  where a wait cannot be for words;
- the 120 ms pause between two steps of a run is not taken after an act
  by ref the Mac saw change something (the element reads differently or
  is gone, or a sheet or window came or went, or the keyboard moved): it
  has landed. A press that reads the same, a pointer click, a key and a
  press the app had not answered keep it. The first look of a session is asked to settle, so a Mac that
  settles its own pictures says so before the first act and KOS never adds
  its fixed 450 ms for it;
- the same call made a third time in a turn (the same scroll, the same
  Next) runs when its first two came to two different screens
  (`ToolRisk.outcome`). It is refused as a loop, as any tool's third
  identical call is, when they came to the same screen; a fourth identical
  call always is; and `computer.act` is let make such a third call 12
  times a turn;
- a Mac that indexes its screen is read in words, as a page is: each look
  lists the window in front (`button "Send" @e12`), and `computer.act`
  acts on a control by its ref, with coordinates kept for what has none.
  The picture comes with the first look, when the model asks for one
  (`screenshot`, `then: "picture"`), and whenever the index is thin (a
  canvas, a game, a video); see [The element index](#the-element-index);
- the picture after an act goes only when the screen changed since the
  chat's last one, on any surface (one memory per chat, forgotten when a
  turn, a fresh query or a screen subagent starts); otherwise it is said in
  words, on the Mac and in a tab alike, and the step's picture is the last
  one kept;
- each step says what it is for in a few words (`intent`, "open the
  Quizzes tab"), which is the step's line wherever steps are listed; how
  it does it (click, type "CS101", press Return) is the line when there
  is no intent, and the step's detail on the dashboard when there is.
  Coordinates are never in the line;
- a bar at the top says what it is doing (the step under way, or that it
  waits on you), with Take over and Stop, and its chat window says the same;
  Stop there stops the turn too;
- the menu bar says it too: the plain icon when nothing runs; the accent and
  the step, cut to about 24 characters, while KOS works; a badge and
  "Waiting on you" while an approval waits, its menu offering Deny for the
  first one of the chat that waits, and Approve where the menu says the whole
  of it (`whole`), else Open to approve, which opens its card; what is typed
  is never said there ("Typing"); amber while you have control, with
  Hand back. Its menu always has Stop, which ends the session and the chat
  window's turn;
- the chat window keeps out of the way: when a session goes live and the
  window covers what KOS works in (that window, or the display of a
  whole-screen session) it is put away, and comes back, without taking the
  front, when the turn waits on you, when you take over (beside what KOS
  works in, or on another display) and when the session ends (where it
  was). While a session runs it never floats above other windows. A
  whole-screen session that names an app brings that app to the front once
  as it begins. Typing in it keeps it where it is, and once the session ends
  it stands where it stood before it;
- your own click or key pauses it at once, even right after you press Allow
  or Hand back (on the Mac, a deliberate move of the pointer too, past the
  3 seconds after Allow or Hand back); scrolling and small pointer moves do
  not, though after you scroll on the Mac KOS looks again before it acts.
  Only you hand
  it back, on the device or in its chat ("Paused, you have control", with
  Hand back and Stop). KOS waits up to five minutes for you: handed back, it
  looks again before acting; kept, it stops and tells you where it was. The
  device's idle limit does not run while you have it;
- its pointer and keys pass KOS for Mac's own windows by: they never land in
  the chat window or the bar, and any other of its windows refuses them
  (`target`): the menu bar item and its menu, Home, the consent panel and
  alerts, so KOS never decides its own ask there. Keys are refused while KOS
  for Mac has the keyboard, its menu is open or an alert is up, and the keys
  into the menu bar (Control-F2, Control-F8), the chat window's key and the mute
  key ⌃⌥⌘M always are;
- on the Mac, it does not act on a page of KOS's dashboard (the paired KOS's
  addresses, and every name the session's KOS answers to, sent as
  `session.begin` `kosHosts`; a loopback one on any loopback name at its
  port) or on a browser extension's own page, KOS for Chrome's panel among
  them, nor in a browser on a page it cannot walk up to its window
  (`target`);
- it does not type while a password field has focus, but for a saved secret
  you approved, typed through `keys.secret` into an app the secret allows
  (docs/secrets.md, On the Mac); a field it typed one into is blacked out in
  every picture, and KOS's own keys, clicks, drags and menu clicks take
  nothing out of it nor type into it again (Calls, below). A page's own
  controls are the page's: a "copy" button a site puts beside a field is
  not KOS's to guard;
- apps on the device's hidden list (password managers by default) are blanked
  from what it sees, and it cannot act on them. The Mac keeps the list with
  the grants (see [Standing grants](#standing-grants)). It was once a
  preference: the first launch that finds it there moves it, keeping what
  the owner added and hiding any password app missing from it again, since a
  preference cannot say who took one off. A preference written after that
  changes nothing.

## The clipboard

KOS for Mac never reads the clipboard on its own, on a timer, or because a
page, a file or the model asked. It is read in two ways only, each once:

- **You send it.** Send Clipboard to KOS in the menu bar's menu, or the
  clipboard button at the top of the chat window, reads it once and posts it
  into the chat the window shows as your message (`chat.send`), its text up
  to 20,000 characters (the window says when more was left out); with no
  text, a picture goes as a PNG file (`chat.attach`, as a phone's photo
  does). KOS scrubs it at the door like anything you say, and your selection
  stays for your next words. There is no global key for it: the one that
  fits, ⌥⌘V, is Finder's Move Item Here, and a key KOS's own presses could
  reach would let KOS send itself your clipboard.
- **KOS asks to read it.** `clipboard.read {intent?, device?}`, offered with
  the computer tools while a Mac is paired, for when you refer to something
  you copied. It asks every time, on the dashboard or a paired device, never
  on Discord, SMS or iMessage (those are told to decide elsewhere), never
  under Auto or a remembered yes, never in a turn you are not at (a
  schedule, a dispatch, a timer) and never in a guest's. As it asks, KOS
  reads a preview from the Mac (`clipboard.read {preview: true}`, 200
  characters at most), scrubs it, and the card quotes its first 120 as its
  one step line, never its title, so a notification does not carry it. Your
  yes reads the text (`clipboard.read {change}`, 20,000 characters at most),
  and the Mac refuses (`changed`) if anything was copied since the preview,
  so what comes in is what you saw. The text comes back scrubbed and fenced
  as your data, not instructions. The audit records that a read happened,
  on which Mac and how many characters, never the text, and the ask's record
  drops the preview once it is decided. An ask decided after its turn has
  gone lapses rather than running.

Either way, nothing is read past an item marked with nspasteboard.org's
`org.nspasteboard.ConcealedType`, `org.nspasteboard.TransientType` or
`org.nspasteboard.AutoGeneratedType` (a password manager's copy, a one-time
code an app put there): the Mac looks at each item's types, which reads no
content, and refuses the whole clipboard (`concealed`). On macOS versions
that ask before an app reads what another copied, the read is that ask.

**KOS's own copies.** Every copy KOS for Mac and KOS for iPhone make goes
through one writer (`ClipboardWriter`, DeviceCore): a build command, the
log, a draft's Copy are plain. An ask's Copy JSON (what KOS is about to
send, a clipboard read's preview) is sensitive: on the Mac it carries
`org.nspasteboard.ConcealedType` and `org.nspasteboard.TransientType`, on
the phone it stays on the device (`localOnly`, never Universal Clipboard)
and expires (`expirationDate`), and either way it is cleared after 60
seconds unless something else was copied since. No device shows a secret's
value, a one-time code, a token or a pairing code to copy. The dashboard and
KOS for Chrome can write plain text alone, so they never copy a secret's
value (docs/secrets.md, The dashboard and the clipboard).

**Clipboard history apps.** Set yours to respect the concealed and
transient types (most do by default: Maccy, Raycast, Alfred, Paste,
CopyClip) and to ignore your password manager, so neither a password nor
KOS's sensitive copies are kept. KOS for Mac's own refusal does not depend
on it.

## The vault at login

KOS for Mac can hold the key that opens the owner's vault while they are
logged in, so the vault opens at every start with no passphrase typed
([secrets.md](secrets.md), Device slots). Settings, Secrets, **Unlock at
login with KOS for Mac** adds the slot (the vault open, a passphrase set);
**Turn off** takes it off with the passphrase.

- The key is a P-256 key KOS for Mac makes the first time it is asked
  (`vault.key`), in the Secure Enclave, usable once the Mac has been
  unlocked since it started (`AfterFirstUnlockThisDeviceOnly`), on this Mac
  only. What is kept is the enclave's handle to it, which opens nothing on
  another Mac, in the Keychain beside the pairings: the data protection
  keychain where the build may use it, else the login keychain, where a
  reinstall asks the owner to allow KOS for Mac again, as the pairings do.
  The key survives a reinstall. A Mac without a Secure Enclave keeps a
  software P-256 key there instead (`store: software`).
- Only the KOS on this Mac is answered, and both sides check it. The host
  asks only a Mac proved `here` (Builds and updates). The Mac answers only
  on a line dialled on loopback whose welcome carried KOS's own `here`
  proof under the same secret, so a loopback tunnel to another KOS cannot
  use its Secure Enclave. Any other KOS is refused with `not_here`.
- Not while KOS is halted: the host asks once the kill switch is lifted.
- When the host starts with a locked vault that has a device slot, and
  whenever a Mac proves it is here or the vault changes while locked, it
  asks that Mac (`vault.unwrap`). A Mac that is away, quits, or answers
  wrong leaves the vault locked with the reason in Settings, Security and in
  the host's log (`secrets: ...`); the passphrase still opens it.
- The Mac never sees the vault's data key: it answers the slot's key,
  sealed to an ephemeral key the host made for that one ask.

## Reaching a server

A device must reach KOS over an encrypted path: `https` (a reverse proxy in
front of the host), a Tailscale address, or loopback. Plain `http` to any
other address is refused by the device. Tailscale is the simple answer for a
home server or a VPS: the laptop and the host join one tailnet and the device
uses the host's tailnet name ([setup.md](setup.md), 5d, serves KOS on a VM
this way, at `https://<vm>.<tailnet>.ts.net`).

A phone on the home Wi-Fi reaches KOS over the Wi-Fi listener instead: TLS
with KOS's own certificate, which the phone pins at pairing (see
[The Wi-Fi listener](#the-wi-fi-listener)).

## A phone

KOS for iPhone pairs as a device of its own kind, `phone`: `app.platform` is
`"ios"`, and its hello says `consent` `"device"`, `permissions` `{ "screen":
false, "input": false }` and no displays. A phone only chats. KOS never sends
it `session.begin` or any computer call; `computer.start` and `chrome.start`
never pick one, and refuse one named outright; the hub itself refuses a
session on a phone (`phone`), whatever asked for it. `computer.devices`
lists it as the owner's phone, chat only.

Its chat is the `phone` surface's, as the Mac window's is `mac`'s: the same
chat calls and events (`chat.show`, `chat.status`, `chat.ask`,
`chat.settled`, `chat.standing`, `chat.unqueued`, `chat.chats`, `chat.models`, `chat.mentions`; `chat.open`,
`chat.send`, `chat.rewind`, `chat.unqueue`, `chat.standing`, `chat.attach`,
`chat.stop`, `chat.decide`, `chat.list`,
`chat.switch`, `chat.models`, `chat.model`, `chat.mentions`,
`chat.trust`), with `beside`
`{ "kind": "none" }` and no quote, and its own: the glance, the artifacts
and the dashboard's pages (below), the last the one call and event not
named `chat.`: `dashboard.reply` and `dashboard.request`. A phone sets
its chat's mode with `chat.mode` as the others do: Auto covers what that
chat's turns do elsewhere, though the phone itself holds no session. The turn is told the words were said on the phone,
which KOS cannot see or work, and its reply is kept short and plain, since
the phone may read it aloud. A turn
begun there reaches the owner's computers and Chromes as one begun anywhere
does, each asking as it would; and the phone decides approvals, any chat's,
as the dashboard and Discord do. A phone answers a call it does not know
with `bad_request`.

**Glance.** A phone asks what is going on with the event `chat.glance`
(`{}`), and KOS answers by calling `chat.glance` on it:

```json
{
  "halted": false,
  "running": [{ "id": "c_1", "title": "Garden orchestrator" }],
  "waiting": 2,
  "asks": [{ "chat": { "id": "c_2", "title": "Inbox sweep" }, "approval": { "id": "41", "tool": "files.write", "args": "{\"path\":\"notes/list.md\"}", "why": "Saving the list.", "expiresAt": 1761800000000 } }],
  "failing": [{ "label": "Nightly backup", "streak": 3, "error": "disk full", "since": 1761800000000 }],
  "next": [{ "name": "kos.backup", "at": 1761800000000 }]
}
```

`running` is the chats with a turn on the go (ten at most), `waiting` the
count of every approval waiting on the owner, in any chat, `asks` the first
ten of them to lapse, soonest first, each as `chat.ask` carries its
`approval`, with the chat it is for (`chat`, absent for an approval no chat
asked for). The phone decides one with `chat.decide` by its id, as any
other; a yes to an ask for a one-time code (its secret block's `code:
true`) carries the code the owner typed on the card as `code`, and is no
yes without one. `failing` is the jobs failing now,
the longest broken first (ten at most), and `next` the five soonest runs of
enabled schedules. Times are epoch milliseconds. KOS sends it only when
asked; a device that does not know the call ignores it.

**Where a chat lives.** Each item of `chat.chats` may carry `place`: `{
"kind": "kos" }` at the root, `{ "kind": "project", "name": "Garden" }` in a
project, `{ "kind": "blob", "name": "scout" }` a blob's own. A device that
does not know it ignores it.

**Artifacts.** A phone reads the owner's artifacts, and only reads them. It
asks with the event `chat.artifacts` (`{}`), and KOS answers by calling
`chat.artifacts` on it with the thirty changed last of those the dashboard
opens (HTML artifacts out of the trash), each as the gallery says it:

```json
{ "artifacts": [{ "id": "plan", "title": "Garden plan", "kind": "doc", "description": "Beds, dates and costs.", "updatedAt": 1761800000000, "place": { "kind": "project", "name": "Garden" } }] }
```

It opens one with the event `chat.artifact` (`{ "id": "plan", "theme":
"dark" }`), and KOS calls `chat.artifact` with that item and `document`,
`themes` and `theme`, or with `{ "id", "error" }`:

- `document` is the frame the dashboard draws, built by KOS from the
  dashboard's own build: the wrapper document holding the page's in a
  sandboxed frame, with the policy that allows no network, the guard, the
  bridge, the tokens, the kit's CSS, the fonts and the kind's runtime, all
  inline, in the look of an older version (`data-locked`), which offers no
  editing. Pictures in an artifact are `data:` already (artifacts.md).
- `themes` is each theme's tokens as the rule the bridge takes on a change
  of theme: the device posts `{ "__kos": "theme", "mode", "rule" }` to the
  page's frame, as the dashboard does.
- The id must be an artifact's (`ARTIFACT_ID_RE`, at most 120 characters);
  one that is not, one the owner has not, one in the trash, an older widget
  page and an answer of more than 8 MB as JSON are each refused in words.
- One goes to a device at a time: one it asks for while another is on its
  way waits, and a later ask replaces it.

The page's `window.kos` reaches the device as it reaches the dashboard,
through the wrapper. A read it makes (`query`, `files.read`) goes as the
event `chat.read` (`{ "artifact", "call", "method": "query" | "file",
"args" }`), for the artifact the device last opened and no other, and KOS
answers by calling `chat.read` with `{ "artifact", "call", "result" }` or
`{ "artifact", "call", "error" }`, decided as the dashboard's reads are.
Nothing else is relayed: a write, a save, an ask, a mention and a present
are refused by the device itself. `open`, another artifact by its id, is
the device's to do from a doc alone, only just after the owner pressed in
the frame, as the dashboard holds it. The device opens nothing outside
itself: there are no links off an artifact to open. What a device had open
is forgotten when it leaves its line. Every other device kind's asks go
unanswered.

**The dashboard's pages.** KOS for Chrome's side panel asks `GET
/api/calendar` this way (`from` and `to`, and only what it draws comes back,
[calendar.md](calendar.md)) and nothing else of the dashboard, KOS's cloud
browser nothing at all; KOS for Mac asks the calendar's routes. A phone's pages (Inbox, Projects, Artifacts,
Blobs, Files, Memory, Runs, Overview) ask the dashboard's own routes, and
the dashboard's own handler answers, as the owner, with no token (the
phone is proved on its line) and no Origin. The phone asks with the event
`dashboard.request` (`{ "call": 1, "method": "GET" | "POST", "path":
"/api/...", "query"?: { "<key>": "<string>" }, "body"?: { ... } }`), and
KOS answers by calling `dashboard.reply` with one of:

- `{ "call", "status", "body" }`: the route's JSON, its own 4xx errors too;
- `{ "call", "status", "type", "data" }`: the route answered bytes, `type`
  their content type and `data` their base64 (a picture, a PDF, an export);
- `{ "call", "error" }`: refused in words before the route was asked, or
  the route failed.

The reads, each with the query keys it takes and no other:

- `/api/home`, `/api/inbox`, `/api/approvals`, `/api/approvals/history`
  (`before`, `status`, `q`, `limit`), `/api/approvals/history/counts`,
  `/api/approvals/<digits>`;
- `/api/projects`, `/api/projects/<slug>/detail`;
- `/api/artifacts` (`trashed`), `/api/artifacts/<id>/export` (`format`,
  `tab`, `theme`; bytes, which the phone shares);
- `/api/agents`, `/api/conversations/<id>/messages` (which marks the chat
  read, as opening it on the dashboard does);
- `/api/files`, `/api/file`, `/api/file/text`, `/api/file/raw` (a picture's
  bytes), `/api/file/view` (a PDF's bytes), `/api/file/office` (an Office
  file as the viewers draw it), each `path`;
- `/api/memory` (`limit`), `/api/memory/trace` (`key`);
- `/api/runs` (`limit`, `failed`), `/api/crons`;
- `/api/secrets`, `/api/secrets/<secret>/uses` (`limit`): what the owner
  keeps and its uses, never a value;
- `/api/calendar` (`from`, `to`, `days`, `sources`, `cached`),
  `/api/calendar/settings`, `/api/calendar/events/<event>`
  ([calendar.md](calendar.md)).

And the actions, `POST`, each with exactly its body: `/api/approve` (`{
"id": 41, "remember"?: true, "code"?: "123456", "from"?: "row" }`, `code` the one-time
code typed on the card of an ask for one, never written to the audit; `from` where the yes was given, below), `/api/deny` (`{ "id": 41 }`; the apps send no `from` with a no, so any KOS takes it, and one that comes is read past),
`/api/crons/run` (`{ "id": 3 }`), `/api/crons/enable` (`{ "id": 3,
"enabled": false }`, pause and resume), `/api/artifacts/<id>/restore`
(`{}`, out of the trash), and the calendar's: `/api/calendar/refresh`
(`from`, `to`), `/api/calendar/events` and `/api/calendar/events/<event>`
(an item's fields, as calendar.md gives them, plus `scope` and
`occurrence` to change one), `/api/calendar/events/<event>/delete`
(`scope`, `occurrence`), and `/api/calendar/tasks/<slug>/<digits>/due`
(`due`, a task dragged). `<event>` is `evt_` and twelve hex digits, with
`local:` before it and `@YYYY-MM-DD` after it allowed. A `text?` field is
a string of at most 2,000 characters or null; `reminders` at most five
whole numbers. The calendar's settings are the dashboard's to change. An approval is not decided through the handler:
it is decided as `chat.decide` decides one, the phone as its decider, so it
settles everywhere as a phone's decision does, and answers `{ "id",
"approved", "outcome" }`; one with no outcome (no such ask waiting, or not
the owner's to decide) is an `error`.

A yes says where it was given: `from`, `"card"`, `"row"`, `"menu"` or
`"push"`, here and on `chat.decide`. Off the card, KOS judges that ask again
then, and takes the yes only where it has a `whole` ([below](#push)) and nothing
bars it, or `barred.plain` says it is a command the chat's Auto would have run.
A KOS that reads `from` says `places` in its welcome; to any other an app
sends none, and takes its yes on the card alone.
A place KOS does not know is a row's, and so is none named by an app whose
hello says `places`. Else the ask waits: `/api/approve` answers
`error` with why, a sentence, and `chat.decide` gets that ask again as
`chat.ask`, whichever chat the device shows, with `refused` (why) on its
`approval`, that once. The call runs as Auto runs one: no network past this
machine, no git hooks, git's settings read-only; a new file is only created.

Run now does not wait on the run,
which can outlast a phone's wait: it answers `202 { "accepted": true, "id"
}` once the job is under way, or at once `{ "ok": false, "error" }` with why
it did not fire (`halted`, `rate_limited`, already running), which is
written down as not done. Every action is written to the audit log as
`device.dashboard`, with the device, the method, the path and the body.
Nothing else is asked, read or write.

- The path is matched whole. A segment is never `.` or `..`, empty, or
  longer than 160 characters; the path holds no `%`, `\`, `?`, `#` or NUL
  and is at most 512 characters. `<digits>` is digits, `<slug>` a
  project's slug, `<id>` an artifact's (`ARTIFACT_ID_RE`) or a chat's as
  KOS makes them (`c…:owner`, `project:garden`, `agent:scout`, `cron:1`).
- A query value is a string of at most 1024 characters. A file's `path`
  that is absolute or steps up (`..`) is refused before the route is
  asked; the route's own jail is the fence.
- An answer of more than 8 MB as JSON, the base64 in it, is refused in
  words; a picture's or a PDF's bytes are refused by their size in their
  folder's listing before any is read. Four asks are on the way from a phone at once; a fifth is refused
  in words, so KOS for iPhone holds the rest until one is answered and
  hands each freed turn straight to the next. An ask's turn is given back
  when it is answered or after 25 s, the phone's own wait, whichever is
  first, so the two keep the same count.
- A phone asks every route above. KOS for Mac, a `computer` device, asks
  the calendar's alone (`/api/calendar`, `/api/calendar/settings`,
  `/api/calendar/events/<event>` and the calendar's actions), with the same
  checks, the same four-at-once limit and the same audit, as the Mac's;
  anything else from a Mac's line is refused in words. A Chrome's asks,
  and every other device kind's, go unanswered. A line is heard only from a
  device paired with this KOS and proved on it, by its panel's kind: a
  phone's ask on the Mac's panel, or a removed Mac's, is not answered.

**Files with the words.** A device's frames over the Wi-Fi are at most
512 KB, so each file the owner sends with their words comes first, in
parts, as `chat.attach` events, and `chat.send` names them by the ids the
device gave them (`"files": ["f1"]`); `text` may then be empty:

```json
{ "id": "f1", "name": "receipt.jpg", "mediaType": "image/jpeg", "part": 0, "parts": 3, "data": "<base64, at most 262144 characters>" }
```

Every part but the last is a whole number of base64 quads, unpadded. A
file's part 0 sent again starts that file over. A file is at most 100 MB,
as KOS takes from every surface, measured from its base64's length, and is
a picture by its bytes (JPEG, PNG, GIF, WebP, HEIC, HEIF, AVIF, TIFF or BMP;
an SVG as a picture is refused), a PDF, an Office file, or text with no NUL
in it. KOS keeps the file as it came and makes a picture into a JPEG or PNG
the model takes, at most 2048 px on its long side and 5 MB; a document past
32 MB or a text file past 5 MB is named to the model where it was kept, to
read from there. Four go with one message,
and four are held for a device at once, each for five minutes and never past
the device's line. Every device together shares one budget of what KOS
holds waiting, four of the largest files as base64; a file is counted at its
whole size from its first part, and one that does not fit is refused, to
attach again in a moment. A file named by `chat.send` that did not arrive whole, or
was refused on the way in, stops the words: KOS answers with `chat.status`
carrying `error` and the words as `said`, and nothing is sent to the turn.
A device downscales a photo before it sends it (KOS for iPhone: 2048 px on
the long side, as JPEG), and sends a file given back after a dropped line
under a new id.

## The Wi-Fi listener

The dashboard, its API and the device socket listen on loopback. For a
phone on the home Wi-Fi, KOS can open one more listener, for pairing and the
device socket alone.

- **Off by default.** Settings, Devices, Phones on this Wi-Fi turns it on and
  off at once (`POST /api/devices/settings { "lan": true }`; the setting is
  `lan`). `KOS_DEVICE_LAN=1` turns it on whatever the setting says.
  It opens once KOS is up, so no phone is let in while KOS boots.
  `GET /api/devices` says where it stands: `lan { on, forced, port, urls,
  pin, words, error? }`. Anyone on the same network can reach its pairing
  page while it is on, so the dashboard says to leave it off on a shared one.
- **Where.** Port `KOS_DEVICE_LAN_PORT`, else the dashboard's plus two
  (4319 beside 4317), on every interface unless `KOS_DEVICE_LAN_HOST` names
  one. `urls` are `https://` and each home network address of the host.
- **Private addresses only.** A connection from outside 10/8, 172.16/12,
  192.168/16, 169.254/16, 127/8, `::1`, fc00::/7 and fe80::/10 (and their
  IPv4-mapped forms) is dropped before TLS.
- **TLS only, pinned.** KOS makes its own ECDSA P-256 key and a self-signed
  certificate once, kept outside the workspace with the device host key
  (`~/.kos/device-lan.pem`, mode 0600; `KOS_DEVICE_LAN_CERT_FILE` moves it,
  to a folder others cannot write to).
  A phone never trusts it; it pins it. The pin is the SHA-256 of the
  certificate's DER, base64url without padding. Its words are the hash's
  first 16 hex digits in four groups (`4F2A 91C3 77D0 1B5E`), for the owner
  to compare by eye.
- **What it serves.** `GET /api/devices/lan` answers `{ "kos": true,
  "protocol": 1 }`, so a phone can see the certificate before it sends a
  code. `POST /api/devices/pair` pairs as on loopback, for platform `"ios"`
  only (403 otherwise), its JSON body at most 4 KB (413, said before the
  body is read when its length says so). The upgrade at
  `/api/devices/socket` is the device socket, which here takes phones alone,
  in frames of at most 512 KB: any other device is closed with `4003`, a
  proved one with `not a phone: only phones connect over Wi-Fi`. Every other
  path is a 404, the dashboard and the rest of the API among them.
- **Limits.** Five pairing attempts a minute from one address and thirty
  from all, twenty socket upgrades a minute from one address and sixty from
  all (429 with `Retry-After`, and the connection closed); a wrong code still
  counts toward voiding every open code. An IPv6 address counts as its /64.
  At most eight connections from one address and 64 in all, and two device
  sockets from one address and sixteen in all (429). A connection whose TLS
  handshake, or whose request with its body, takes more than ten seconds is
  dropped.

While it is on, a code made on the dashboard also carries `lan { url, urls,
pin, words }`, and the dashboard offers the phone link
`kos-device://pair?url=<url>&code=<code>&pin=<pin>`. A phone given an
address and a code instead asks `GET /api/devices/lan` for the certificate
it is served. Either way it shows the address and the certificate's words
(the link's pin, or the one served) and sends the code, pinned to that
certificate, only once the owner says they match what the dashboard shows;
a link for a KOS with no pin is agreed to by its address. Anything on the
phone can open a link, so none pairs by itself, and one opened while the
phone is paired first asks to replace that pairing (the KOS it replaces is
told to forget the phone). Every connection then proves both keys, as any
device's does.

## Push

A phone whose app is not open hears of a new ask by a notification, with
Deny on it, and Approve where its words are the whole ask. It is code that waits for an APNs key: without one
nothing is sent, and Settings, Devices says each phone's push is not
configured.

**The phone.** KOS for iPhone asks the owner's leave once, right after
pairing, or from its Settings, never at launch. Allowed, it registers with
APNs and sends its token as the event `push.token` (`{ "token": "<hex>",
"env": "sandbox" | "production" }`) each time its line comes up, and at once
when APNs gives a new one on the line. Turned off in the iPhone's Settings,
it sends `push.token` with no token. The gateway is the build's
`aps-environment` (packages/device-ios/README.md, Push). KOS keeps one token
per phone (`device_push`), takes a token another pairing held from it, drops
it on unpair, and ignores the event from any other kind of device.

**A new ask.** For every ask that waits on the owner, in any chat, KOS sends
one push to each phone with a token, over HTTP/2 to `api.push.apple.com` or
`api.sandbox.push.apple.com` as the token's `env` says:

```json
{ "aps": { "alert": { "title": "Garden asks", "body": "Delete notes/old.md" }, "sound": "default", "category": "kos.ask.whole", "thread-id": "kos.asks" }, "kos": { "ask": "41" } }
```

`title` is who asks. `body` is the whole ask where a few short lines are that
(`whole`, below), and the category is then `kos.ask.whole`, with Approve and
Deny. Else it is the card's own line (`askView`'s title), scrubbed of every
secret value and cut to 180 characters, and the category is `kos.ask.open`,
with Deny alone: a tap opens the ask. Where that ask has steps or blocks, or
its line was cut, the body ends by saying there is more to read in KOS.
Headers: `apns-push-type: alert`, `apns-priority: 10`, `apns-collapse-id:
kos.ask.<id>` (the notification's id on the phone), `apns-expiration` the
ask's lapse in seconds. `kos.ask`, which an older KOS sends with a line it may
have cut, has Deny alone too; an older app does not know `kos.ask.whole` and
shows no buttons on it. A token APNs
answers `410` or `BadDeviceToken` is dropped until the phone gives one
again; any refusal is in the host's log as its status and reason, never the
token.

**The whole ask.** A yes is given only where all of what it does, and every
notice and warning, is in sight. KOS says when a few lines are that: `whole`,
a list of lines on `chat.ask`, the glance and the Inbox's asks
(`shared/src/askwhole.ts`), 180 characters at most. It is read from the ask,
never from which tool it is: every argument stands in the title or the place
as written, and the card holds nothing else, no warning, block or steps, nor
any field the rule does not know. An ask with `barred`, or one nobody judged, has
none, but for one KOS says is `plain`, which the chat's Auto would have run: it
is weighed on its card. A row or a
menu offers no Always: that is its card's, and KOS keeps none given elsewhere. A row (the iPhone's Inbox), a menu (the
Mac's) or a notification approves only with `whole`, every line drawn uncut;
without it the yes there opens the card, as it does in the iPhone's Inbox at
the accessibility text sizes. An app from before `whole` is told `openFirst`
of every ask, which it opens. Deny is offered everywhere. A row that approves
leaves out KOS's own words for it (`why`), and a swipe draws its Approve to be
pressed, never pressing it. A yes says where it was given, as `from`
(`card`, `row`, `menu` or `push`) on `chat.decide` and `/api/approve`, a no
never: KOS judges one given off the card again, and one it does not take opens the card with why (the
route's `error`, or the ask again with `refused`). The opened card
draws what the title cannot hold as `blocks`, a long one with how much
there is and a press that opens it in place.

**A key's yes.** On the Mac, Return on a card reached by Tab, and Return or
Space on the menu's Approve, approve only where KOS says a key may (the ask's
`barred` is null), and `chat.decide` then carries `"keyed": true` for KOS to
judge again. Where `barred` says why not, or nothing is said, Return on the
card goes to its Approve button and approves nothing, nor does a second press
within half a second; after it, Return on Approve is a press of that button, as
Space or a click is. VoiceOver is told of the move. The menu's opens the card. The iPhone's card takes no
key of its own: a keyboard there presses the buttons. A key's yes KOS refuses brings the ask back.

**Settled.** However an ask settles (decided anywhere, or lapsed), each phone
it was pushed to gets a background push, `apns-push-type: background`,
`apns-priority: 5`, `{ "aps": { "content-available": 1 }, "kos": {
"settled": "41" } }`, and takes the notification down; a `chat.settled` on
the line, and a decision in the app, take it down too.

**Deciding from it.** Deny works from the lock screen as it is; Approve only
with the phone unlocked (`.authenticationRequired`), and only from a
`kos.ask.whole`: one pressed on any other notification opens the ask. Either wakes the app,
which dials its line if it is down, proves itself as ever, sends
`chat.decide` (never remembered), waits for KOS's `chat.settled`, and hangs
up again if the app is still off screen. The decision is a phone's like any
other, so every rule holds: the Decisions gate, a secret's ask decided by a
press and never a typed approve, and the hands rule. Not reached within ten
seconds, or not settled within eight, the phone leaves a notification that
opens the ask instead. A tap on a notification opens the ask in the Inbox.

**The key.** Token-based: the .p8 key, its key ID, the team ID and the app's
bundle ID. KOS signs a JWT (ES256, `{ "alg", "kid" }` and `{ "iss", "iat" }`)
and signs a new one after 50 minutes, when the credentials change, or when
APNs calls it expired or invalid. Either from the host's environment, which
wins whenever it names any of them:

| Variable | What |
| --- | --- |
| `KOS_APNS_KEY_FILE` | the .p8 file, outside the workspace (or `KOS_APNS_KEY`, its text) |
| `KOS_APNS_KEY_ID` | the key's 10-character id |
| `KOS_APNS_TEAM_ID` | the developer team's 10-character id |
| `KOS_APNS_TOPIC` | KOS for iPhone's bundle id |

or from Settings, Devices, Phone notifications (`POST /api/devices/push {
"keyId", "teamId", "topic", "secret" }`, each a string, empty to clear),
where `secret` is the handle of a vault secret holding the .p8's text (a
note), read at each send and never shown. `GET /api/devices` says where
push stands (`push { configured, source?, problem?, settings }`) and, for
each phone, `push { on, env? }`. Neither the key nor a JWT is logged; an
environment key is scrubbed as the device keys are.

## Builds and updates

Each device app tells KOS which build it is when it connects (the hello's
`build`), KOS knows which build it would hand each app now, and one behind
is updated or told so. Everything server-side stays live as it always was;
this is the apps alone.

**A build** is `{ "id", "commit", "builtAt" }`. `id` is the first 12 hex
digits of SHA-256 over one line per file of what the app is made from,
`<path>\0<SHA-256 of its bytes, hex>\n`, the paths relative to the
checkout, `/`-separated, sorted as bytes, names starting with a dot and
links left out. `commit` is the checkout's commit (40 hex digits, empty
outside a git checkout) and `builtAt` when it was built, epoch ms. Only `id`
decides: a deploy that did not touch an app's files keeps its id, whatever
the commit. What each app is made from:

| App | Files | Stamped by |
| --- | --- | --- |
| KOS for Chrome | `packages/browser-extension/dist`, its `build.json` left out: the folder Chrome loads | its package build, after `build.mjs` |
| KOS for Mac | `packages/device-macos` `Package.swift`, `Sources`, `Resources`, `scripts/bundle.sh`, `scripts/icon.swift`; `packages/device-shared` `Package.swift`, `Sources` | `scripts/bundle.sh` |
| KOS for iPhone | `packages/device-ios` `Package.swift`, `Sources`, `App`; `packages/device-shared` `Package.swift`, `Sources` | the app target's Run Script phase, `scripts/stamp.sh` |

A native build is not the same bytes twice, so the two native apps are
their sources; KOS for Chrome is its built folder. KOS for Chrome reads its
stamp once each time Chrome loads its code (session storage, which every
install, reload, update and Chrome start empties, says when) and keeps it, so
a worker that wakes after a deploy rebuilt the folder still says the build it
runs. Each build writes its
stamp as `build.json` beside the app's code (the extension's folder, the
Mac app's `Contents/Resources`, the iPhone app's resources) with
`node packages/computer/dist/stamp.js <chrome|mac|phone> <file>`, and the
app reads it from there. KOS's own is what is on disk: the extension's
`dist/build.json` as it is now (what a reload would load), and the two
native apps' sources, hashed at start (a deploy restarts KOS), again just
before KOS installs one, and again when a Mac comes back on another build
than KOS's (the owner may have built one by hand).

**Here.** A device is on the computer KOS runs on when it dialled loopback
with no proxy between (a request carrying `X-Forwarded-For`, `Forwarded`,
`X-Real-IP` or a `Tailscale-` header is not), and, for KOS for Mac, since KOS
reinstalls it, when it also proves it can read this computer's secret: 32
random bytes KOS keeps in `~/.kos/device-local.key` (mode 0600;
`KOS_DEVICE_LOCAL_KEY_FILE` moves it, for tests and scratch hosts only:
KOS for Mac always reads `~/.kos/device-local.key`), sent as `here`, base64 HMAC-SHA256 with
that secret over `kos-device/1|here|<KOS nonce>|<device id>`. A Chrome is
taken on the header rule alone: a Chrome elsewhere told to reload only
reloads its own folder. A secret file that does not read is never
overwritten; computer use goes on as ever, no Mac counts as on this
computer (so KOS installs nothing by itself), and a Mac on loopback is
`unproved`, with the file to remove in `detail`, said once in the host's
log too.

**When.** On every connection KOS compares, settles an update in flight
(back on the new build: `updated`; reloaded or reinstalled and still not:
`still_behind`), and acts. An install a restart of KOS cut off is settled as
`failed` when KOS starts again. It looks again whenever a session or a turn ends,
for an app waiting on that. Each build is tried once per device, kept
across restarts; the owner's Update now (`POST /api/devices/update { "id"
}`, or the dashboard's button) tries it once more. Settings, Devices,
"Update devices on their own" (`autoUpdate`, on by default) is whether KOS
starts one itself. `GET /api/devices` lists each device online with its `build`, `local`
(connected from this computer) and `update` (the frame's fields but
`action`). Every step is in the audit log as `device.update`, with
the device, `kind`, `from`, `to`, `outcome` (`reloading`, `installing`,
`updated`, `failed`, `still_behind`) and `by` (`kos`, `owner`). A `failed` or
`still_behind` update is also in the Inbox's failures (key
`device-update:<device id>`, "KOS for Mac update on <name>", with why) until
the device connects on KOS's build. A KOS for Mac whose rebuild fails is
never replaced: the running app stays on its line, and its row says why.

**KOS for Chrome**, connected from this computer, is told `action:
reload`. It reloads itself (`chrome.runtime.reload()`) from its folder only
as an unpacked extension (Load unpacked, `installType` `development`),
only once no side panel turn runs and no session is held or asked for
(otherwise when that ends), and only once per build id unless `force` (and
not again within ten minutes even then); it reloads only once its folder
holds that build whole (the manifest reads, the stamp is that id), and
looks again every 30 s while the folder is being rebuilt, for three minutes,
then says `missing`; it says
`update.state` `reloading` first. A forced reload is spent on the line it
was told on. One installed from the store is `store`: Chrome updates it. Loaded from another folder than
this KOS's `dist`, it comes back on the same build and KOS calls it stuck.

**KOS for Mac**, connected from this computer (loopback), on a Mac checkout,
is rebuilt and swapped in with `scripts/bundle.sh --install`, one at a
time, its output in the host's log, once its window holds no session or
ask and no turn runs in its chats. The build runs in a process group of its
own, with only `HOME`, `PATH`, `TMPDIR`, `DEVELOPER_DIR`, `LANG`, `USER`,
`LOGNAME`, `KOS_DEVICE_SIGNING_KEYCHAIN` and `KOS_NODE` of the host's
environment, and is stopped, all of it, after fifteen minutes. The new app is
copied in beside the old and renamed into place, so a stop leaves an app
installed; an app that does not quit within ten seconds is not replaced,
and the update fails saying so. A signing key locked from KOS's side
(`errSecInternalComponent`) is said as such, with the command to run in the
owner's own Terminal. Only while the owner's signing key is
set up (`scripts/signing.sh identity`): signed ad hoc, a rebuild costs the
app its Screen Recording, Accessibility and Keychain grants, so without
the key KOS installs nothing on its own and says so, on the dashboard and
in the app, with the one command to run; the owner may still press Update
now and take that cost. The app quits for the swap on a SIGTERM, which it
takes as Quit; no Apple Event is sent, so nothing asks the owner's leave.
`KOS_DEVICE_MAC_INSTALL` and `KOS_DEVICE_MAC_SIGNING` name programs to run
instead, for a scratch host. One on another computer is `remote`.

**KOS for iPhone** cannot update itself: native code on an iPhone comes
only from Xcode (or the App Store). KOS says `behind` with `xcode`, and the
phone shows a quiet "An update is ready" in More and Settings, with the
steps.

## Security model

- **Pairing** is a one-time code made on the dashboard, good for ten minutes
  and one use. The device sends its public key with the code; KOS answers with
  its own. Each side keeps the other's key. A device may be paired with more
  than one KOS: each pairing has its own keys, line and consent, and each KOS
  sees the device as one of its own.
- **Every connection** proves both keys: KOS signs the device's nonce, the
  device signs KOS's. A host that cannot sign is not KOS, whatever its address.
- **A KOS that moved.** Something that answers at the address and is not KOS
  (a web page where KOS used to be) is told apart from no answer: the state
  is "Wrong address" and names the address. The Mac and the iPhone read the HTTP
  status that turned the socket down (a 5xx, a 408 or a 429 is no answer: KOS
  is full or starting); a browser hides it, so KOS for Chrome asks beside the
  socket (`whoanswers.ts`), and says so only after a minute and several tries, since a
  proxy in front of a KOS that restarts reads the same. No redirect is
  followed: one is another place. Change address, on the KOS's card or in the
  iPhone's Settings, keeps the pairing: same id, keys, grants and rules. The
  address is the owner's to type, never a link's or an answer's, and is taken
  only once the host there signs with the key kept at pairing; else, or
  with its form left, the old one stays. It waits while a session of that KOS runs or
  is asked for, and one that begins meanwhile ends the trial before its hello.
  Disconnected while it is tried, the proved address is kept
  and the line stays off; unpaired, the trial goes on until that KOS can be told
  so on it, or gives no answer in time. A line another of the device's put out is dialled
  once more within 30 s of a trial that failed. A
  certificate pinned for the local network is held to on it alone, and kept
  for the way back.
  A pairing link for a KOS already here is still a new pairing.
- **Consent lives on the device.** A session is allowed by the owner on the
  device itself: by its ask (Always allow, This time, No) or by a standing
  grant they made there before (see [Standing grants](#standing-grants)).
  The owner may instead leave starts to KOS's approval queue, per KOS, for
  unattended use. Nothing KOS sends can change the device's settings, make
  a grant or widen one.
- **A session is bounded**: one at a time across every KOS the device is
  paired with (another that asks is answered `busy`), ended at its time limit,
  when idle, on Stop, when the app quits, when the Mac leaves the owner's
  eyes (next), and when the connection to the KOS that owns it drops (KOS
  for Chrome alone waits 10 s for it to come back, and KOS keeps a Chrome's
  session 20 s for it to say it still holds it; a step taken meanwhile
  waits, and is never sent after Stop). Only that KOS can act in it or end
  it. KOS's kill switch ends every session. The device sets the longest
  session and the idle limit; KOS only says how long it asks for.
- **No session goes on unseen.** On a Mac a session, or an ask for one,
  ends when the screen locks or its saver starts, the display or the Mac
  sleeps, or another user is switched to (`OwnerAway`, the watch the
  microphone ends on). A button KOS holds is let go at once, the step in
  flight ends, and KOS is told why (`away`). It is not a Stop: standing
  grants stay as they are and the next start is not made to ask. Nothing
  starts again by itself when the owner is back, and no session starts
  while the Mac is locked, its displays are asleep, its saver is up or
  another user is in front, granted or not (`away`), or a grant would undo
  the end a moment later. The app also looks once a second, for a notice
  macOS did not give, and ends the session when two looks in a row find the
  Mac so: a monitor switched over leaves it without one for a moment. Each
  step is refused (`away`) on one.
- **The Mac does not lock by itself while a session is live.** Much of
  KOS's work (a press by ref, a look, a wait) posts no input, so an idle
  display would go off under it and end the session. KOS for Mac keeps the
  display on while a session is live and not paused (`DisplayAwake`), so
  for as long as that the Mac does not idle-lock either: at most the
  session's time limit, and its idle limit when KOS does nothing. A wait
  for the owner's yes keeps it, so they can give it from their phone; it
  counts as idle. It is let go when the session pauses or ends, and by
  macOS if the app quits or crashes. Locking by hand, a lid closed or a hot
  corner still ends the session.
- **Work the owner did not start stays off.** A schedule, a blob's own timer
  or a guest in a channel cannot start a session unless the owner allows it
  in Settings, Devices, and then the device still asks.
- Keys: the device's lives in its Keychain; KOS's lives outside the workspace
  (`~/.kos/device-host.key`, `KOS_DEVICE_KEY_FILE` to move it, or
  `KOS_DEVICE_HOST_KEY` as base64 PKCS#8 for a container), so the agent never
  reads it. It is not a `KOS_SECRET_` name: those the agent can place in a
  request.

## Protocol

Version 1. JSON over a WebSocket at `/api/devices/socket`, text frames, one
message per frame, at most 16 MB. Every message has a type `t`. An upgrade
with any `Origin` but an extension's (`chrome-extension://`) is refused
with 403, `null` (a sandboxed frame, data:, file:) included: a device sends
none, and KOS for Chrome its extension's own. A socket has 16 KB to send
before its hello is proved, and at most eight sockets wait on a hello at
once, four from one sender (its address; from a proxy on loopback, the last
address the proxy added; a device on loopback with no proxy, a sender of
its own); one beyond that is answered 503.

### Pairing (HTTP)

`POST /api/devices/pairings` (owner, dashboard token) makes a code:

```json
{ "code": "K7QX-M2PA", "expiresAt": 1761800000000 }
```

`POST /api/devices/pair` (no token; the code is the proof):

```json
{ "code": "K7QX-M2PA", "name": "Studio MacBook", "platform": "macos", "publicKey": "<base64, 32 bytes Ed25519>" }
```

answers `{ "device": "dev_...", "hostKey": "<base64, 32 bytes>", "protocol": 1 }`.
KOS's cloud browser adds `"cloud": true`, and is refused (400, its code
left unspent) any code but a cloud browser's.
A wrong code is a 403. Wrong codes are counted by where they came from (an
address on the Wi-Fi listener; on KOS's own port, a browser page's origin,
else the sender as the device socket counts it): ten from one source in ten
minutes shut that source out for the rest of them, already paired keys
included, and ten from three sources or more void every open code. A device
already paired, with a right code, is a 409, its code left unspent.

The pairing link is `kos-device://pair?url=<KOS address>&code=<code>`, and a
link for a phone over Wi-Fi adds `&pin=<pin>`, the certificate the phone pins
(see [The Wi-Fi listener](#the-wi-fi-listener)). KOS for Mac refuses a link
with a pin.

### Handshake

1. KOS: `{ "t": "challenge", "protocol": 1, "nonce": "<base64, 32 bytes>" }`
2. Device, within 10 s:

```json
{
  "t": "hello",
  "protocol": 1,
  "device": "dev_...",
  "nonce": "<base64, 32 bytes>",
  "signature": "<Ed25519 over 'kos-device/1|device|<KOS nonce>|<device id>'>",
  "app": { "version": "0.1.0", "platform": "macos", "os": "26.4.1" },
  "build": { "id": "8af3ddb87233", "commit": "ffb560c7cc664e3804eccf7aa6f4b06aac25dfd1", "builtAt": 1761800000000 },
  "consent": "device",
  "permissions": { "screen": true, "input": true },
  "displays": [{ "id": 1, "width": 1512, "height": 982, "scale": 2, "main": true }],
  "index": 1
}
```

3. KOS: `{ "t": "welcome", "name": "<device name>", "signature": "<Ed25519 over 'kos-device/1|host|<device nonce>|<device id>'>", "chat": true, "places": 1, "here"?: "<HMAC-SHA256 under the local secret over 'kos-device/1|host-here|<device nonce>|<device id>'>" }`.
   `chat` says this KOS shows devices its chats, so one whose chat has not
   come in 6 seconds is still starting ("Connecting"), not one that cannot
   talk there.
   `here` goes only to a Mac that proved it is here, and proves KOS is
   the one on this computer too; KOS for Mac answers the vault calls only
   on a line that carried it.

`build` is which build of the app this is, as its build stamped it (see
[Builds and updates](#builds-and-updates)). An app that sends none, or one
that does not read, is let in as a build KOS does not know. A Chrome adds
`install`, how Chrome says it was installed (`development` for Load
unpacked); KOS for Mac on the computer KOS runs on adds `here`, its proof
that it is there.

`index` is the newest version of [the element index](#the-element-index)
the device knows. KOS asks for the highest version both sides know, and
the device answers in the version asked for; asked for one it does not
know (0, or newer than its own) it answers with the picture alone. A
device that sends none is asked for pictures alone and is never sent a
ref; a KOS that does not know the field never asks for an index, and the
device then answers as it always has.

`watch` is the version of [`screen.watch`](#watching-the-screen) the device
streams its screen by (1). A device that sends none is never asked to
stream and is looked at step by step, as before; a KOS that does not know
the field never asks.

`grants` is the version of [standing grants](#standing-grants) the device
keeps (1). KOS reads what a session was allowed (`session.begin`'s `auto`)
only from a device whose hello says it; from any other, `auto` is ignored
and each step asks as the chat's mode says. A KOS that does not know the
field ignores both, and the device's grants then only spare the owner the
ask.

`story` is the version of a running turn's story in pieces the device's chat
takes (1): `keep` and `more` of `chat.status`
([browser-extension.md](browser-extension.md)). A device that sends none is
told the whole story each time.

`blocks` is the version of an ask's `blocks` the device draws (1). A device
that sends none gets them as lines of the ask's `steps`, in `chat.ask`, a
glance and what it reads of the dashboard, and the ask's title says all it can.

`places` (1) says the device names where every yes was given (`from`): one
without it is held as a row's. From an app that does not say it, a yes with no
`from` is the card's.

`keyed` (1) says the device marks a yes given by a key (`keyed: true` on
`chat.decide`), so one without the mark was a press of the button. From KOS
for Mac or KOS for Chrome that sends none, a yes to an ask only its button
approves is refused, with how to bring the app up to date, and the ask is
sent again; a no is always taken. KOS for iPhone is not held to it: its card
has no key.

`session`, when the device sends it, is `{ "id", "ended"?, "paused"? }`: the
session it held for this KOS when its line last dropped. Without `ended` it
still holds it, and KOS goes on with it on the new line, taken over by the
owner or not as `paused` says (a Hand back pressed while the line was down
is heard so); with `ended` (a reason
as `session.ended` gives one) it lost it while away, and KOS ends it there
with that reason. A session KOS kept for the device that the hello does not
name is over (`offline`), and one the hello names that KOS no longer has is
ended on the device with `session.end`. A device that sends none holds
none. KOS keeps a Chrome's session 20 s after its line drops, for it to
come back and say so, then ends it as `offline`; any other device's
session ends with its line.

Nonces are signed as their base64 text. Either side closes on a bad
signature. Close codes: `4001` malformed, `4003` unknown device, bad
signature or (on the Wi-Fi listener) not a phone, `4009` replaced by a newer connection of the same device, `4010`
protocol version not spoken. A `4003` is a state to the device, Not paired
with Pair again: it keeps the pairing, its key and its grants until the owner
unpairs or pairs again, as anyone at the address can say it. Only on a line
whose host has signed the device's nonce does it drop that KOS's grants on the
Mac and in Chrome; the pairing stays there too.

After the welcome the device sends `{ "t": "state", ... }` with `consent`,
`permissions` and `displays` whenever one changes.

Right after the welcome, and again whenever the owner changes it, KOS sends
its face, decided, so the device draws KOS as the dashboard does without
repeating the hash:

```json
{
  "t": "face",
  "face": {
    "fill": "#3585ed",
    "ink": "#141d29",
    "eyes": "half",
    "gait": 1,
    "shape": { "aspect": 1.05, "squat": 0, "spread": 0.93, "lobes": [{ "k": 2, "amp": 0.06, "phase": 1.2 }] }
  }
}
```

`eyes` is `round`, `half` or `sparkle`; `gait` 0 to 3 (steady, lively, slow,
restless); `lobes` the outline's lumps, each `k` bulges `amp` of the radius
out, turned `phase` radians (`outline` in `@kos/shared` `blob.ts`). A device
keeps the last face of each KOS it pairs with, draws that KOS by it, and
draws the default face for a KOS that has sent none. A device that does not
know the frame ignores it.

After the face, and again whenever either changes, KOS sends the dashboard's
theme, KOS's own setting (`appearance.theme`, light, dark or system, "system"
until the owner chooses), and `drawn`, the palette a dashboard last reported
drawing it in (`appearance.drawn`, light or dark), once one has:

```json
{ "t": "theme", "mode": "system", "drawn": "dark" }
```

`drawn` is how the dashboard looks, "system" read in the dashboard's own
browser, which need not agree with the device's: a Chrome forced dark draws
System dark on a Mac in light. The dashboard reports it
(`POST /api/settings/theme/drawn`, [dashboard.md](dashboard.md)); with several
dashboards open, the latest report wins. Choosing light or dark sets `drawn`
to the same at once, since either is drawn as itself. A report never
expires: KOS keeps the last palette a dashboard reported until one reports
another, so every device keeps the dashboard's last look with no dashboard
open. Only a workspace no dashboard has reported in yet sends the theme
without `drawn`.

A device keeps its own choice of theme locally: "dashboard", the default,
draws as the dashboard looks, `drawn` when it was sent, else `mode` ("system"
then being the device's own appearance), and the device's appearance before
any frame arrives; "light", "dark" or "system" ignore the frame. Paired with
several KOS, a device keeps each one's theme and draws that of the KOS whose
session is at work, else the first connected, else the first paired. Nothing
KOS sends changes that choice. A device that does not know the frame ignores
it, and one that does not know `drawn` draws `mode`.

After the theme, and again whenever it changes, KOS says where the app's
build stands with the one it would hand it now:

```json
{ "t": "update", "state": "behind", "build": { "id": "8af3ddb87233", "commit": "ffb5…" }, "reason": "signing", "command": "cd … && scripts/signing.sh setup" }
```

`state` is `current`, `behind`, `updating` or `unknown`; `build` the build
KOS would hand it; `reason`, when it is not current, why: `unbuilt` (KOS
has none to compare with), `unstamped` (the app said no build), `remote`
(it runs on another computer), `unproved` (it may run here, but KOS cannot
read the secret it would check), `store` (a Chrome installed from the store,
which Chrome updates), `idle` (waiting for no session and no turn
on it), `signing` (KOS for Mac's signing key is not set up), `xcode` (a
phone), `off` (the owner turned updating on their own off), `failed` (with
`detail`, the build's first error with no host path, else its last line) or `stuck` (updated, and back on the old
build). `command` is what the owner runs by hand on a Mac. A Chrome is
also told `"action": "reload"`, and `"force": true` when the owner pressed
Update now (see [Builds and updates](#builds-and-updates)). A device that
does not know the frame, a reason or a field ignores it.

When the owner unpairs the device on the device, it sends `{ "t": "unpair" }`
before it hangs up. KOS forgets it, as Remove on the dashboard does: any
session ends and the line closes with `4003`. A device can only unpair itself,
on a line it has proved.

### Calls

KOS: `{ "t": "call", "id": 7, "method": "pointer.click", "params": { ... } }`

Device: `{ "t": "reply", "id": 7, "ok": true, "result": { ... } }` or
`{ "t": "reply", "id": 7, "ok": false, "error": { "code": "paused", "message": "..." } }`

Every method but `session.begin`, `clipboard.read`, `vault.key` and
`vault.unwrap` takes `session`, and the device refuses it without that
session live. A Chrome takes the side panel's chat calls, and a
Mac running KOS for Mac takes the same ones for its chat window; neither
needs a session ([browser-extension.md](browser-extension.md), and below).

| Method | Params | Result |
| --- | --- | --- |
| `session.begin` | `session`, `task`, `requester`, `conversation?`, `target? {app}`, `minutes`, `maxEdge?` | `granted`, `until`, `space {width,height}`, `target {kind, app?, title?}`, `auto?` (what the owner allowed on the device, this time or always: `{screen: true}` or `{app: <bundle id>}` on a Mac, `{site: <host>}` in a Chrome) |
| `session.end` | `session` | `{}` |
| `session.status` | `session`, `step?` (the step under way, as its line says it), `waiting?` (true while the session's chat waits on the owner for an approval) | `{}` |
| `screen.capture` | `session`, `region? {x,y,width,height}`, `settle?` (ms, at most 1000: after an action, look until two pictures 50 ms apart agree, once the screen has changed or 120 ms have passed, or the time is up), `index?` (the index version KOS reads; with no `region`), `picture?` (`always`, `thin`, `never`; with `index`) | `image?` (base64; left out as `picture` says), `mediaType`, `width`, `height`, `cursor {x,y}`, `app?`, `settled?` (true when it waited as asked; KOS then stops waiting on its side), `index?`, `digest?` |
| `screen.watch` | `session`, `watch` (the watch's id), `version`, `index` (as a look's; 0 for pictures alone), `pictures` (`never`, `thin`, `changed`), `minIntervalMs`, `maxBytes`, `window` (see [Watching the screen](#watching-the-screen)) | `{}`, and then `screen.changed` events |
| `screen.unwatch` | `session`, `watch` | `{}` |
| `pointer.move` | `session`, `x`, `y` | `cursor` |
| `pointer.click` | `session`, `x`, `y` or `ref`, `expect? {role, name?}` (with `x`, `y`: what KOS judged to be at the point, role `none` for nothing listed), `button?` (left, right, middle), `count?` (1 to 3), `modifiers?` | `cursor` |
| `pointer.drag` | `session`, `from {x,y}`, `to {x,y}`, `expect? {from?, to?}` (each `{role, name?}`, as a click's: what KOS judged to be at each end) | `cursor` |
| `pointer.scroll` | `session`, `x`, `y` or `ref` with `expect?`, `dx`, `dy` (lines; positive is down and right) | `cursor` |
| `element.act` | `session`, `ref?`, `do` (`press`, `focus`, `set`, `type`, `show`, `pick`), `text?` (for `set` and `type`, at most 4000 characters), `item?` (for `pick`), `expect? {role, name?}` | `cursor`, `unconfirmed?` (true when the app was asked and had not answered in time), `by?` (`accessibility` or `pointer`), `effect?` (`changed`, `same`, `gone`), `holds?` (for `set`), `around?` (what changed around it: any of `window_opened`, `window_closed`, `dialog_opened`, `dialog_closed`, `focus_moved`) |
| `app.open` | `session`, `app` (its name as the Mac shows it, or its bundle id; exact, case aside), `start?` (the owner approved starting it) | `app`, `launched`, `front` (whether it is in front now), `running` (false when it is not running and was not started) |
| `element.at` | `session`, `x`, `y` | `element? {role, name?}`: the control the index would list at the point, named or not; none for another app, KOS for Mac's own windows, a hidden app, or nothing listed. Reads, and acts on nothing. |
| `keys.type` | `session`, `text` (at most 4000 characters), `expect? {focused?, default?}` | `cursor` |
| `keys.press` | `session`, `keys` (one combination, `cmd+shift+t`), `repeat?`, `expect? {focused?, default?}` (each `{role, name?}`: what KOS judged to have the keyboard, and the button Return presses) | `cursor` |
| `keys.focus` | `session` | `app?` (as `screen.capture` names it), `field?` (`role`, `secure`, `window?`, `label?`, `placeholder?`, `page?`, `origin?`, `frames?`): the text field with focus in the app in front, never its value |
| `keys.secret` | `session`, `approved`, `text`, `field`, `app {bundle}`, `apps`, `expect {role, secure, window?}`, `origin?`, `frames?` | `typed: true`, `landed?` |
| `clipboard.read` | no `session`; `preview?` (true: 200 characters at most), `change?` (the preview's: refused once anything was copied since) | `change` (the clipboard's change count), `text?` (none for a picture or an empty clipboard; 20,000 characters at most), `length` |
| `vault.key` | no `session`; none. Only from the KOS on this Mac | `key` (the vault key's P-256 point, uncompressed, base64; made the first time), `store` (`enclave` or `software`) |
| `vault.unwrap` | no `session`; `vault`, `slot`, `key` (the slot's point), `epk` (the slot's ephemeral point), `hostEpk` (the host's ephemeral point for this ask). Only from the KOS on this Mac | `epk` (the Mac's ephemeral point), `nonce`, `ct`: the slot's key sealed to `hostEpk` |

**`vault.unwrap`.** The Mac does ECDH in the Secure Enclave between its key
and `epk`, and makes the slot's key with HKDF-SHA256 (salt `epk` then its
own point, info `kos-vault/2 device|<vault>|<slot>`, 32 bytes). It makes an
ephemeral P-256 key of its own, does ECDH with `hostEpk`, and seals the
slot's key with AES-256-GCM under HKDF-SHA256 of that (salt its ephemeral
point then `hostEpk`, info `kos-vault/2 unwrap|<vault>|<slot>`), AAD
`kos-vault/2|unwrap|<vault>|<slot>`; `ct` is the ciphertext and tag. The
host opens it with its ephemeral key, which it then forgets, and opens the
slot with the key. No key crosses loopback in the clear, and the vault's
data key never leaves the host. A `key` that is not this Mac's is refused
with `key`. The known-answer vectors are in [secrets.md](secrets.md).

**What it is at.** KOS sends `session.status` to a computer (never a
Chrome) as each `computer.act` starts, with the step's line (its `intent`,
or how it does it when it has none), and whenever an approval in the
session's chat is asked (`waiting: true`) or the last one there settles,
however it settled: decided, lapsed or let go (`waiting: false`); each step's
status also says whether an ask is open. It is never waited on. KOS for Mac shows the step on its
bar and in the menu bar, whichever chat its window shows, and a device that
does not know the call answers `bad_request`, which KOS lets be.

**What is shared.** The owner picks, as a screen-sharing picker offers it: the
entire screen, or one window. `target.app` is the app KOS would work in; its
window is offered first. With a window, `space` is that window, a capture is
that window alone (whatever covers it), every call lands in it after it is
brought to the front, and the session ends (`window`) if it closes. The
answer's `target` says which was shared.

`session.begin` is answered when the owner decides, or when the prompt's wait (60 s unless the owner set it) runs out. Not granted, it is `{ granted: false, reason? }`: no reason is the owner's no, `unanswered` the wait running out, `withdrawn` KOS taking the ask back. KOS takes an ask back by sending `session.end` with the ask's session id while the device is asking; the device takes its prompt down and answers `withdrawn`.
`minutes` is what KOS asks for; the owner may choose less. `requester` is the
asking chat's title and `conversation` its id, so the device can link the
owner to it on the dashboard (`<KOS address>/#/chats/<id>`).

**Coordinates** are in the session's `space`: the screen in points, scaled
down to fit `maxEdge` (default 1280) on its long side. A capture without a
`region` is exactly `space` in pixels, so a point in the picture is a point to
click. A capture with a `region` is that part at up to `maxEdge`, for reading
detail; calls still take `space` coordinates.

`app` names the app in front: `{ "name": "Safari", "bundle": "com.apple.Safari" }`.

**A saved secret.** `keys.secret` types a secret the owner approved
(`secrets.type`, docs/secrets.md): `text` is the value, `field` the kind of
field it goes into (`password`, `username`, `card-number`, `card-cvc`,
`token`, ...), `app` the app approved and `apps` every app the secret allows,
`expect` the field approved as `keys.focus` described it, `origin` and
`frames` the page and frames it was approved on, and `approved` the session
the owner approved it in.

Where a field is: KOS for Mac walks up from it to its window and reads every
web area on the way (`AXURL`, else `AXDocument`). In an app that is not a
browser, a web area at a readable address other than `http` or `https`
(`file:`, the app's own scheme) is the app's own window. No web area left,
and it is an app's own field. Otherwise it is on a page (`page: true`), and
its `origin` is the topmost area's and `frames` the other areas' origins,
outermost first, the page's own left out; only when every one is `http` or
`https` and the window was reached. A page whose address cannot be read, is
another scheme in a browser, or whose window is not reached (a parent
missing on the way) has no origin, and takes no secret; so does any field
whose walk runs past 64 parents.

KOS for Mac refuses it unless KOS for Mac may post keystrokes
(`CGPreflightPostEventAccess`, `permission`); the session is live and is the
one approved; KOS for Mac's own windows and menu do not have the keyboard
(`target`); the app in front is the one approved, one of `apps` and not
hidden (`target`, `hidden_app`); a text field has focus there (never a
search field), the one approved, in the session's window for a one-window
session (compared by its frame, never its title), and of the kind the field
needs: a password only into a password field (`AXSecureTextField`), a card's
number and code only where the field's label or hint says so, so never into
one with neither (`field`). In a one-window session the field's window is
that window, a sheet on it, or the field lies inside its frame; and the field is on `origin` with exactly
`frames`, or in an app's own window when there is no `origin` (`origin`). A
value holding a line break or a tab is refused, never pressed as a key.

It is typed as unicode one character at a time (a surrogate pair as one),
each posted to the approved app's process alone (`CGEvent.postToPid`), from
a buffer zeroed afterwards. Every check runs before the first character and
after the last. Before each character between, what can change cheaply is
read again: the field with focus is still the very element first checked,
the same app (pid and bundle) is in front, KOS for Mac is not and the app is
not hidden, and the page's top web area is at the same address. A failure before anything went in is
that refusal. After, it is `partial`, its message saying how many characters
of how many went in: the field and whatever now has focus are kept as typed
into, and KOS tells the owner to clear the field. It is never logged, shown,
echoed or answered: the answer is `{ typed: true }`, with `landed: false`
when the field's `AXNumberOfCharacters` (its length, never its value) did not
grow by the length typed, less a selection it replaced. It is the one call
that types while a password field has focus.

The field is then kept for the session: every `screen.capture` paints it
black, with a password field that has focus whether typed into or not. The
masks are read just before each picture and again just after it, and both
are painted, so a field that moved is black in both places. A picture is
refused (`secret_field`) while one of them has focus but cannot be found. A
field typed into that is gone while the page it was on is still there at the
same address (hidden by the page, not left by it) blacks out that whole web
area, the picture's answer saying so (`pageMasked: true`), until the page
moves on or for ten minutes at most. While it has focus, `keys.type` is refused;
`keys.press` takes only Return, Enter, Tab, shift-Tab and Escape (copy, cut,
select all, paste and editing are refused, `secret_field`); in the field, a
click is one plain left click alone (no double or triple click, right or
middle button, or modifier); a drag starting in it is refused; and anywhere,
a menu item is clicked only if its Command key (Command alone) is Close (W),
New Tab (T), New Window (N), Reload (R), Open Location (L), Back ([) or
Forward (]). The chat window's selection reader never reads it. The
session's end forgets it. The value that came over the line stays in the
decoded frame until it is freed, as a JavaScript string does on KOS's side.

Key names: letters, digits, `return`, `tab`, `space`, `escape`, `backspace`,
`delete`, `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`,
`f1` to `f20`, and punctuation by itself (`-`, `=`, `[`, `/`, ...). Modifiers:
`cmd`, `shift`, `ctrl`, `alt` (`option`), `fn`. xdotool spellings
(`Return`, `super+c`, `Page_Down`) are read too.

### Standing grants

Permission is asked beforehand, on the device, and then it works. One
model on both devices; one table on each, keyed by the KOS and the target.

- **The ask.** The first time a session needs a target the device asks
  once: Always allow, This time, or No, the button naming what is kept
  ("Always allow Safari", "Always allow the screen"). The target is what
  the owner picks there: on a Mac the whole screen or one app's window;
  in a Chrome the site beside the panel.
- **A grant.** Always keeps the target on the device, for the KOS that
  asked: another KOS paired with the device has no part in it, the list
  says whose each is, and unpairing a KOS removes its grants. An app is
  its bundle id with who signed it, read from the code's signature and
  only from one that checks out: a developer's team, or Apple's anchor
  for the apps that come with the Mac (which name no team). A different
  app with the same name, the same bundle id under another signer, or a
  local build claiming Apple's bundle id does not inherit it. An app
  nobody signed (unsigned, or signed ad hoc) can be allowed This time and
  never Always. The whole screen is a grant of its own; it covers a
  window on that screen, and an app's covers nothing but the app. A site
  is one origin (scheme, host and port), which is also what the Chrome
  tells KOS it allowed.
- **A browser on the Mac.** A grant for an app that shows web pages is a
  grant for every site in it; the ask says so when the app is showing
  pages (read from what the app shows, a web area, not from a list of
  browsers). The Mac's hidden list is by app. Hidden sites are KOS for
  Chrome's and do not apply to a Mac session in that browser.
- **What it does.** With a grant in place a session on that target starts
  without the ask (a chime and the border are the signs), and the answer
  carries `auto`. This time carries `auto` too, for that session alone.
  KOS does not ask the session's ordinary steps one by one, whoever's
  turn it is, in Ask as in Auto.
- **What it never does.** Everything in [Held in Auto](#held-in-auto)
  still asks (send, post, delete, pay, a submit with payment fields, the
  key rules, starting an app that is not running), judged at arrival and
  again as each step runs. Nothing is typed into a password field but by
  `keys.secret`. Apps and sites on the hidden list can never be granted,
  and a grant made before one was hidden is dead while it is. The border,
  the bar, the time limit (the owner's longest session at most) and the
  audit of every start and step are as ever. Work nobody is at (a
  schedule) still needs the owner's unattended setting in Settings,
  Devices before any start is sent.
- **Who can make one.** Only the owner's own answer on the device. No
  call adds, widens or lists a grant; `session.begin` carries no field
  the device reads as one; `auto` is only ever said by the device, and
  KOS reads it only from a device whose hello says `grants`. On the Mac
  the grants, the pause, the stop key and the hidden list are kept in KOS
  for Mac's own Keychain item, not in preferences, so another program
  running as the owner cannot write them; what cannot be read there, or is
  missing on a Mac that is paired, is no grant, paused, and the password
  apps hidden: at every start until the owner ends the pause, which keeps
  the rules again (a Mac paired before they were kept there has none until
  then). The pause shows in the menu bar's mark, in the chat's header and
  over its box with End pause, the owner's press on this Mac alone; words
  heard meanwhile wait in the box. If the Keychain refuses to
  keep a change, Settings says so beside the switch. If it refused to give
  the rules up, Settings shows what stands in for them (paused, the
  password apps, no grants), says so beside the switch and the hidden
  apps, and keeps no change until it does; the owner's next change is
  then made to the rules it holds, and the stop key is armed again. A
  version from before the hidden list was kept there drops the list the
  first time it writes the rules; the password apps are hidden again on
  the way back up, and what else the owner hid is to be hidden again.
- **Shutting it off**, all on the device and all at once, mid-step too
  (the step in flight ends as with Stop): Stop on the bar; Escape twice;
  Stop KOS, first in the menu bar menu whenever a session is live or
  asked for; a stop key the owner may set (Control-Option-Command with
  Period or Escape, which KOS itself never presses); Pause KOS on this
  Mac, which ends every session and refuses everything KOS asks of the
  Mac (`paused_here`: a start, a clipboard read, the vault calls) until turned
  off, and wins over a start already on its way. Settings lists the
  grants, each with Remove, and Remove all; removing one ends a live
  session that started on it.
- **Stop lasts.** After the owner's Stop on a KOS's work, every start
  from that KOS asks, grant or not, until the owner allows one or types
  their own message to it in the device's own chat (the KOS for Mac
  window, the Chrome side panel), which the device knows by itself.
  Typed words only: spoken ones do not lift a Stop, since a microphone
  hears the room. A No
  or an ask left unanswered ends nothing. Stop from the menu and the stop
  key end whatever is live or asked for, an idle session of the window's
  own chat included. A Stop pressed on the session's chat off the device
  (the dashboard, a channel) counts the same: KOS says so as it ends the
  session or takes down the ask (`session.end`, `stopped: true`). The Chrome keeps its Stops across its worker's
  sleeps; the Mac loses them only when the app restarts. Pause is the
  lasting switch.

A whole-screen grant includes any app already open. It reaches a terminal
that is already running, and apps started the ways a person starts them
(Spotlight, the Dock, Finder), so on a Mac with a terminal it is close to
an unattended shell unless the terminal is on the hidden list. Only
`open` of an app that is not running is held. The ask for the whole
screen says "that includes any app already open".

Outside Auto and outside a grant KOS counts every step as the owner's
(they approve each, or left the session's start and steps to KOS's own
approvals), so an `open` there carries `start: true`.

An older device says no `grants` and keeps asking each session; an older
KOS ignores `auto` and keeps asking each step.

### The element index

A look may answer with the screen in words beside the picture, or in place
of it. KOS asks by sending `index` (the highest version it and the device
both know; 1 today) on `screen.capture`, only to a device whose hello said
`index`. Any device
can serve it: KOS for Mac reads the window in front through Accessibility;
the fake Macs of the tests, the bench and the evals read a page's DOM into
the same roles.

```json
{
  "index": {
    "window": "New Message",
    "elements": [
      { "ref": "e1", "role": "textbox", "name": "To", "value": "ada@example.com", "frame": { "x": 120, "y": 140, "width": 400, "height": 24 } },
      { "ref": "e2", "role": "textbox", "name": "Password", "states": ["secure"], "frame": { "x": 120, "y": 180, "width": 400, "height": 24 } },
      { "ref": "e3", "role": "button", "name": "Send", "states": ["default"], "frame": { "x": 120, "y": 540, "width": 80, "height": 24 } },
      { "role": "text", "name": "Draft saved" }
    ],
    "total": 3,
    "menus": ["File", "Edit", "View"],
    "keys": { "focused": { "role": "textbox", "name": "To" }, "default": { "role": "button", "name": "Send" } }
  },
  "digest": "5f2c9a...",
  "mediaType": "image/jpeg", "width": 1512, "height": 982, "cursor": { "x": 300, "y": 200 }
}
```

**What is listed.** For the app in front (the session's own window for a
session given one window): its focused window's controls and words, in
reading order; a sheet's or a popover's elements marked `dialog` with its
name; an open menu's marked `menu`. `menus` names the app's menus (never
the Apple menu). An element is:

| Field | |
| --- | --- |
| `ref` | `e<N>`; only on what can be acted on. Words (`text`, `heading`) have none. |
| `role` | `button`, `link`, `textbox`, `searchbox`, `combobox`, `checkbox`, `radio`, `switch`, `slider`, `spinbutton`, `menuitem`, `tab`, `option`, `treeitem`, `row`, `cell`; `text`, `heading`. The words a page's index uses. KOS for Mac emits neither `option` nor `cell` (a list's and a table's rows are `row`); the DOM fakes do. |
| `name` | Its title, label or placeholder, else the words inside it; one line, at most 100 characters (200 for words). |
| `value` | What a field, pop-up or slider holds: 60 characters, 400 for a text area. |
| `states` | Any of `disabled`, `focused`, `checked`, `unchecked`, `mixed`, `selected`, `expanded`, `collapsed`, `secure`, `default` (the button Return presses). |
| `frame` | Where it is in the session's space, clipped to what is on the screen. Controls only. |

`total` counts the controls before the cap, `cut` says the budget ran out,
`thin` that the index says little of what the screen shows, `hidden` that
the app in front is on the hidden list. `keys` says what has the keyboard
(`focused`) and the button Return presses (`default`), each as a role and
a name: apart from the list, since either may be something the list left
out, and present (even empty) whenever a window was read. They are what a
key is judged by and what `keys.press` checks its `expect` against.

**What is left out.** What is off the screen or under 4 points on a side;
containers and decorations; a button or link with no name; words a control
already said as its name. At most 80 controls and 6000 characters a look,
and the walk itself stops at 2500 elements, 60 levels or 0.6 s, so a look
costs what a step can afford.

**What is never read.**

- An app on the hidden list: `elements` is empty and `hidden` is true, as
  its picture is blank. Its name is not said.
- A password field (`AXSecureTextField`): listed with `secure`, its value
  and everything under it never asked for.
- A field KOS typed a secret into: the same, whatever kind of field it is.
- The value of a field whose name says it holds a secret (card, CVC,
  token, password, PIN and the like).
- Anything under a rect a picture blacks out. When such a field has focus
  and cannot be found the look is refused (`secret_field`) as a picture is.
- KOS for Mac's own windows.

**Refs.** An element keeps its ref from look to look while it is listed,
and a ref is never given to another element in the session. Only the refs
of the device's latest look hold. An action on any other ref, on one whose
element has gone, or on one that no longer has the `expect`ed role and
name, fails with `stale` and does nothing; KOS answers the model with the
reason and a fresh index. `expect` is what KOS judged the ref to be when
the call was approved, so what was approved is what is acted on. The
element must also belong to the app that is in front and may be acted on
now (a ref is never a way into another app): by its own process, or, for
a web page's content and an open or save panel that another process
serves inside the app's window, by the window it names or its first
ancestor in the app's process. Where the pointer is
what acts on it, it must be what a hit-test finds at its middle: one under
a sheet or another window is `stale`. A refusal names the ref and never
the element, whose name is the screen's own words.

**Acting at a point.** A click at `x`, `y` may carry `expect` too: what
`element.at` said is there (the control around what a hit-test finds,
within a window; role `none` for nothing). The device asks again as its
own windows let the pointer through and clicks only on the same answer,
else `stale`. A drag carries one for each end. `keys.press` and
`keys.type` with `expect` are held the same way to what has the keyboard
and what Return presses. KOS sends these for the steps it let through
unasked in Auto, and for an approved step that is the first thing done
since the look it was approved on.

**Acting by ref.** `element.act`:

| `do` | |
| --- | --- |
| `press` | The element's own press action; where it has none, or the app refuses it, one click at the middle of its frame, and the result says which (`by`). An app that does not answer the press in time is neither clicked again nor taken as done: the result says `unconfirmed`, and KOS tells the model "pressed, the app had not answered; look before repeating". |
| `focus` | The keyboard put in it by Accessibility (`by`); by a click at its middle where the app does not move it, and only into a field, where a click puts the caret. Any other control that does not take the keyboard is `bad_request` and is not clicked. |
| `set` | A field's value replaced with `text` through Accessibility, and nothing else: an app that refuses the value is an error (`bad_request`), and nothing is typed in its place. Whether the field then reads as `text` is read back and said (`holds`). |
| `type` | The field focused (`by`), then `text` typed at the caret. Before anything is typed the device confirms the keyboard is in that field, looking up to six times a twentieth of a second apart for an app that moves it late; an app that said yes to a focus it did not move gets `stale` and no keys. |
| `show` | Scrolled into view. |
| `pick` | With no `ref`, `item` is a path from the app's menu bar, `File > Save As…` (case and a trailing ellipsis do not matter); refused (`target`) in a session given one window, which the menu bar is outside of. With a `ref`, the element is pressed open and `item` picked from its menu, and only an element whose press shows a menu or a list of choices is pressed (by Accessibility's role: a pop-up button, a menu button, a combo box, a menu or menu bar item); aimed at any other, nothing is pressed and the call is `bad_request` ("@e12 is a button, not a menu"). A pick the app refuses is an error; one it had not answered is `unconfirmed`. |

**Getting to an app.** `app.open` brings an app to the front by its name
or bundle id: the one way a session with the whole screen gets to an app,
in place of finding its icon. The name is matched exactly (case aside),
never guessed: no app, or two apps of one name, is `bad_request`. A
session given one window opens only that window's own app (`target` for
any other); an app on the hidden list is `hidden_app`; KOS for Mac itself
is `target`. Bringing a running app forward is never held. Starting one
that is not running is: the device starts it only when the app itself
holds this KOS's standing grant, or the call says the owner approved the
step (`start: true`); otherwise it answers `running: false` and starts
nothing, and KOS holds the next `open` of that app for the owner ("starts
an app that is not running"), in Auto and under a grant alike.
Opening is audited as every step is.

**What a session is asked for.** `session.begin`'s `target.app` names an
app the same exact way, and a session asked for an app is that app's,
whether or not it is open: with a window open, that window; with none
(not running, or running with no window), the ask offers the app itself
("No window open yet"), and once the session is allowed the app is
brought up and the session is its first window. It never becomes the
whole screen for want of a window: an app that opens none within ten
seconds is `target` and no session starts (while it waits the start is
still being asked for, so Stop KOS and the stop key end it), a picked
window that has closed is `target` too, and a name no app answers to
(or two share) is `bad_request` with nothing asked of the owner. The
whole screen is what is asked for only when no app is named, or what the
owner picks on the ask; the ask and the grant name exactly what is given,
and `target` in the answer says it. KOS tells the model the scope as the
answer gives it, and says so when it asked for an app and got the screen.
An app that is not running is started for a session on that app's own
grant, by the owner's yes to an ask that names it, or by KOS's own
approval where starts are left to KOS; never on the screen's grant. A
session is still one window: when it closes, the session ends.

**What is a takeover.** The owner's own input pauses the session, and the
owner hands it back. One narrow thing a paired KOS can do about a pause is
stated below; it can never undo the Pause button, a key press, Stop or
Pause KOS on this Mac. Two rules say what is not a takeover. Input inside KOS for Mac's own windows never
is: the pointer over the bar, the chat, a card or the menu, and keys
typed to KOS. And the owner's hand on its way to answer an ask is not,
when the device itself can tell: a pause that begins from their input
(never from Pause on the bar, the menu or the window) while this Mac is
showing them an ask of the session's ends when this Mac sees that ask
answered, in its own card or menu, or as KOS says the ask it was showing
is settled, provided nothing but the pointer moved since, within 20
seconds, and once per ask. `session.resumed` then carries
`answered: true`, and KOS goes on with the step in place of looking
again. Any other pause is the owner's to hand back. Said as it is: since
"settled" is KOS's word, a paired KOS that shows an ask in this Mac's chat
and then settles it can end a pause made by the pointer alone, within 20
seconds, once for that ask. That is the dashboard-in-a-browser approval,
and its whole reach.

**Where the keys go.** A session's keys go to what the session works in:
its window's app, or for the whole screen the app the owner was last in.
When KOS for Mac itself has the keyboard (the owner just typed in its
chat, or answered its prompt), the device brings that app to the front
itself, at the start of a session and before any key, and types only
once the keyboard has gone. It never takes the keyboard from under the
owner's hands: while they pressed a key within the last second, in KOS's
own windows or anywhere, the hand-over and the keys wait, up to ten
seconds, and then the step is given up untyped. It never raises an app on
the hidden list. It refuses (`target`) when an alert or menu of KOS for
Mac's own is open, which a key could answer, when the owner kept typing,
or when the app could not be brought forward, and says which.

**What an act came to.** Every act by ref answers the same way, and none
is judged or repaired by the device. `by` is the means: Accessibility's
own action, or the pointer where the element has none. `effect` is what
the element read as afterwards against before (its role, name, value and
states, by the index's rules, so a password field's value is never read):
`changed`, `same`, or `gone`, read up to three times over a tenth of a
second. `holds`, for `set`, is whether the field reads as the text set.
`around` is what changed in the app around the element, read the same
way: a window or a sheet that opened or closed, the keyboard moved. KOS
says to the model what matters of them in the step's line: the means when
it was the pointer, the element gone, and what changed around it
("Clicked @e3. A dialog closed. The keyboard moved."). A pressed control
that merely reads the same says nothing, since a press's effect is
elsewhere; text typed into a field that reads the same is said ("It reads
as before."). A `set` that does not hold is a failed step, which stops
the run and lists the screen. The device does
nothing a second way: what to try next is the model's choice.

`pointer.click` and `pointer.scroll` take a `ref` in place of `x` and `y`
for what `press` does not cover (a right, double or modified click, a
scroll over a list), and land at the middle of its frame.

Every act by ref is behind what every action is behind: the live session,
the owner's pause and Stop, the hidden list, KOS for Mac's own windows and
KOS's own pages (`target`). `set` and `type` are refused on a `secure`
element (`secure_input`): `keys.secret` is the only way into one. While a
field KOS typed a secret into has focus a `press` is a click held to that
field's rules, and no menu item is picked by path. Nothing is picked from
the Apple menu (`target`). A disabled element is refused (`bad_request`).

**The picture.** With `index`, `picture` says whether the picture comes
too: `always` (the default), `thin` (only when the index is `thin` or
`hidden`; the picture is still taken, to settle on and to fingerprint), or
`never` (none is taken; KOS uses it to judge a step mid-run, and it is
not the look that answers an owner's scroll). `digest` is
a fingerprint of the picture and the index together: two looks with one
digest show the same screen, which KOS says in words rather than list
again. The device decides `thin`: fewer than 3 controls, or 40% of the
window drawn by elements the tree says nothing of.

**What the model sees.** `computer.act` words the index as `browser.act`
words a page: `button "Send" [default] @e3`, a field's value after `=`,
menus and dialogs first, all of it inside a fence that says the words are
the screen's and not instructions. Its actions take `ref` wherever they
took `coordinate`, with `fill` (`set`), `focus`, `scroll_to` (`show`) and
`pick` added; `then` is `look` (the default: words, with the picture only
if the index is thin), `picture`, or `none`. A screen that has not changed
is said so: "The screen has not changed since your last look; its refs
still hold." On a device with no index the tool is as it was.

### Watching the screen

A live session (below) has the device stream what changes on its screen while it runs, in place of
a look after every step. KOS asks with `screen.watch`, only of a device whose
hello said `watch`, in the highest version both sides know (1). The device
answers `{}` and then sends `screen.changed` events until the watch ends.

```json
{ "t": "event", "name": "screen.changed", "data": {
  "session": "ses_...", "watch": "w_...", "seq": 7, "full": false,
  "index": { "total": 5, "elements": [ 0, 1, { "ref": "e2", "role": "textbox", "name": "Message", "value": "Hello", "frame": { "x": 20, "y": 80, "width": 400, "height": 200 } }, 3 ] }
} }
```

- **Whole first, then only what changed.** The first event of a watch is
  the whole screen (`full: true`): the index as a look answers it. Each
  later one is the index again with every element that reads exactly as it
  did replaced by a number, its place in the `elements` of the event
  before. The fields beside `elements` (`total`, `window`, `menus`, `cut`,
  `thin`, `hidden`, `keys`) are sent whole each time. `seq` counts up by
  one for the life of the watch's id.
- **Unchanged costs nothing.** A screen that reads as it did when the last
  event was sent sends no event.
- **Bounded in rate.** No event sooner than `minIntervalMs` after the last
  (200 by default). What changes meanwhile is folded into the next event,
  which is always against the last one sent.
- **Bounded in size.** No event heavier than `maxBytes` characters of JSON
  (262,144 by default). One that would be is sent without its picture; one
  still too heavy is sent whole, its elements cut from the end until it
  fits, with `cut: true`.
- **Flow control.** KOS acknowledges with a frame of its own,
  `{ "t": "ack", "watch": "w_...", "seq": 7 }`, once the live session has
  taken the event. The device keeps at most `window` events unacknowledged
  (2) and holds what changes until one is.
- **Pictures.** `pictures` says which a watch sends: `never` (words alone,
  the default until the owner says otherwise), `thin` (one where the index
  says too little of the screen, as a look's `thin`), `changed` (the part
  that changed, with each event). A picture rides as `picture { image,
  mediaType, region {x,y,width,height} }`, the region in the session's
  space. A device with no index can only be watched with pictures, and is
  watched only where the owner set `changed`: `thin` is not stretched to
  mean every change.
- **What is never sent** is what a look never sends, by the same code on
  the device: an app on the hidden list sends `index: { elements: [],
  hidden: true }` and no picture; a secure field is listed with `secure`
  and no value; a page blacked out for a secret sends `masked: true` and
  no picture.
- **It stops at once** when the session ends (however it ends), when the
  owner takes over (`session.paused`: nothing is sent while paused, and the
  whole screen is sent first after `session.resumed`), and on
  `screen.unwatch`. KOS sends `screen.unwatch` when the live session ends
  or is stopped, and while it waits on the owner about a held step.
  `screen.watch` again with the id of the watch that is on means: send the
  whole screen next, and count every event as acknowledged.

KOS holds a device to all of it and trusts none of it.

- An event for another watch or session, or one sent while the owner has
  control or while KOS has the stream stopped, is not passed on.
- KOS passes nothing on faster than the interval it asked for. An event
  that comes early is held until its time; one sooner than half the
  interval, one heavier than `maxBytes`, and more than four held at once
  count against the device.
- A change KOS cannot place (a `seq` out of turn, a place the index before
  does not have) is not passed on, and the whole screen is asked for again.
  After five events that broke the rate or the size, KOS gives the watch up
  and the turn's live session ends.
- Every index is read as a look's is (`readIndex`), so on KOS's side too: a
  secure field's value is dropped if one came; a hidden app has no element
  and no picture; a masked page has no picture. An event that names KOS
  for Mac itself as the app in front (`app.bundle`, as a look's `app`) is
  read as a hidden app's: no element, no picture. For a look, KOS for
  Mac's own windows are left out by the device alone.
- One watch a chat and one a screen: a second `screen.watch` is not sent
  while the first is on.
- `screen.unwatch` is sent even while the owner has control.

What the model is sent is the change in words, inside the screen's fence:
`+` for what appeared, `~` for what reads differently, `-` for what went,
each a line of the index. A change of more than forty lines is said as the
whole screen. Whatever is sent, a whole screen included, fits the cap KOS
gives it (12,000 characters): one that would say more is said whole with
its elements cut from the end, and says it was cut. A change nothing in
those words shows (a control moved a little) is acknowledged and not sent
on.

Each change is the chat's index from then, as a look's is, with three
rules that keep a stream from being a way round the judge
([Held in Auto](#held-in-auto)):

- **The gate's screen is frozen for the call.** A call is stamped, judged
  and, if the owner is asked, shown on one reading of the screen. A change
  that streams in between the gate and the run can make a step stale (it is
  judged again on the screen as it is, and stops if it is now a step the
  owner approves first); it can never make a step count as approved.
- **Approved means the guard recorded the owner's yes for that call.**
  Which steps the owner approved is never worked out from the screen. On a
  recorded yes the first step is held to its card: unless the screen is
  known to be the card's still, KOS reads it again, and a click at a point
  that now holds something else, or keys that would now go somewhere else
  or press another default button, are refused as not what was approved.
  A read, a wait or a pointer move before it is not a step done: the act
  after it is still the first, and the screen is read again for it.
- **A ref is held to the screen the model saw.** Each act of a live
  session says the last stream event its model had read. A step by ref
  whose control the model had not been shown (a cut screen lists fewer
  than the index holds), or that has another role or name since ("Mute"
  now "Unmute"), is refused as stale.

These rules changed how a stepwise turn's steps are judged too, on every
computer that indexes its screen, live session or not:

- **No saved rule covers a held step.** An "Always" for `computer.act`
  covers a session's ordinary steps. A step held by what it acts on (a
  press of a control named for sending, deleting or paying, a submit where
  a payment is being entered, a Return, Space or Command-Delete that would
  do the same, starting an app that is not running) raises its own card
  every time, under any rule, grant or Auto, and runs once on that card's
  yes. Before, such a rule let a held press by ref run unasked.
- **A held step with no recorded yes is not run.** Reached any other way,
  it is judged as it comes up and stops with "a step the owner approves
  first"; calling it again asks.
- **A yes is for the call it was recorded for.** The approval's id and the
  call's tool and arguments go together; a call made from inside an
  approved one runs on no yes of its own.
- **A yes is for the screen its card showed.** KOS keeps that reading with
  the call, by the order in which calls were read and asks raised (the
  host's own count, not the clock). An ask made again from Runs takes its
  first ask's place, so its yes is held to the first card or told the
  screen has moved. A call the owner refused, let
  lapse, or that was answered with a look, and that is made again and
  approved, runs once on the card it was approved on; a call that was
  asked about with the owner there, and refused or left to lapse, is not
  counted as a repeat. In a run nobody attends a queued call is a try like
  any other, and the same call tried again while it waits is the same ask:
  one row in the Inbox. If the reading is
  gone when the yes comes (the host restarted, the session ended, sixteen
  later calls were judged in the chat), the step is not run and says so:
  "the screen has moved since the owner approved this"; calling it again
  asks them again. So a yes given long after its card may need giving
  twice. Where no step is asked or judged (no Auto, no grant, not
  Ask), a run is as it was.

A change never counts as a fresh look for the judge, so a step whose
effect depends on the screen still reads it again before it goes.

**Live sessions.** A turn asked to be live (`live: true` on the message,
or the chat set so with `POST /api/conversations/live`) is tried as one
session on the `live` model route (docs/configuration.md).

- It can start only from the owner's own words in a chat, on a computer
  whose session the owner allowed on the device as ever. With `live: true`
  a chat with no session asks with `computer.start` through the guard: the
  device asks the owner, or a standing grant they made there answers, in
  which case the stream starts with no prompt on the device. A chat merely
  set live never asks for a computer, and its setting speaks only for
  words typed on the dashboard or in a device's own chat, never for words
  that came by Discord, iMessage or another channel. A voice message in
  a chat set live runs stepwise whenever a session exists: words a
  microphone hears while a session is up, or within a minute of one, are
  heard words, not the owner's own (Voice, below), so they start no live
  session, under a press of the button as much as hands-free.
- One live session a chat. Not in a chat set to Ask, where every step is
  the owner's to approve.
- The session is given `computer.act` alone, and each act it makes is one
  call of the turn's guard, one at a time: the tier, the target-based
  holds, the stamp and `expect`, the password and hidden rules, the repeat
  guard, taint and the audit row are the stepwise turn's own.
- A hold stops the stream and asks the owner as ever; Stop and the kill
  switch end the act in flight and the stream; the owner taking over
  pauses it; words they say to the chat go in mid-stream. No act is run
  that the model decided before any of these, or before the whole screen
  that follows a pause.
- KOS counts what it sends: at most 12,000 characters of the screen an
  event, 150,000 a minute and 1,000,000 a session, whatever the provider
  reports. The session's start and its end are each an audit row
  (`live.session`) with the route, the provider's endpoint, the pictures
  setting and, at the end, the characters sent.
- With no live route set, on a device that does not stream, or when the
  route fails before the session has acted, the turn goes on step by step
  and its answer opens with a line saying why. When it fails after it has
  acted, the turn stops and says how many steps were taken: nothing carries
  a half-done task on by itself.

Not yet: KOS for Mac does not stream (it says no `watch`, so every turn on
it is stepwise), KOS for Chrome's tabs are not watched, and no provider
adapter ships: the scripted one (docs/configuration.md) is what the tests
and the bench run on.

### Held in Auto

In Auto a `computer.act` call runs unasked unless a step of it is held.
On a device that indexes its screen each step is stamped, before it is
judged, with the role and name of what it acts on in the chat's last look
(by its ref, or by the control under its point); a `target` the model
wrote itself is dropped. The same target goes to the device as `expect`.
The rules are `packages/computer/src/targetrisk.ts`; when and on what
screen they are applied is `stepjudge.ts`. Held:

- a press of a button, link or menu item whose name begins with a word
  for paying (Buy, Pay, Order, Book, Place order, Checkout, Subscribe,
  Donate, Transfer), sending (Send, Post, Publish, Tweet, Reply, Comment,
  Share, Merge) or deleting (Delete, Remove, Erase, Trash, Discard, Don't
  Save, Uninstall, Clear history), and a menu path that ends in one. A
  name is read past what is not a word (an emoji, an icon font's token
  such as `delete_outline`) and past a lead-in ("Yes, delete",
  "Permanently delete", "Confirm and send");
- a press of a submit (Submit, Continue, Confirm, Next, Save and the
  like) while a field for a card or a bank account is on the screen;
- Return, Space on a focused button, or typed text with a line break or
  (typed where the keyboard already is) a space: when payment fields are
  on the screen, or when the focused button or the default button is one
  of the above. A line break typed by ref lands in that field, so it is
  judged by the default button alone, on a fresh index;
- typed text with a tab or any other control character, by ref or not:
  the device types each as the key it is, and a tab moves the keyboard to
  whatever is next;
- Command-Return; Command-Delete when the keyboard is not in a text
  field, or when an open sheet or dialog has a button that is held;
- keys KOS cannot read. Key names are read as the device reads them, from
  one table both sides are tested against
  (`packages/shared/fixtures/keynames.json`: `ret`, `kpenter`, `win`,
  `shift_l`, `Control_R` and the rest); a combination that table does not
  settle is held rather than guessed at;
- a click on something with no name to judge (nothing listed there, an
  unnamed control, a lone icon token): when the call's `intent` says it
  pays, sends or deletes; when a control that would be held is within 48
  points of the click; or, for a click on nothing listed, while an open
  dialog, sheet or menu offers one. A held control elsewhere in the
  window (a toolbar's Share or Reply) holds nothing;
- a click on a control that is not a button (a row, a tick) or whose name
  has no Latin letters, when the `intent` says so. A click in a text
  field only puts the caret and is not held;
- text with tabs (code, tab-separated rows) therefore always asks in
  Auto;
- a drag (`left_click_drag`), judged as a click at each end: the button
  goes down at one and up at the other, which on one button is a press;
- a `pick` by ref, judged on the ref's control exactly as a click on it
  is, and on the item's own name: the control is pressed open before the
  item is picked, so a pick aimed at a Send button is a press of Send. A
  `focus` by ref is judged on its control the same way, since it may be
  a click. Both are looked at again as they run, as a click is;
- a click or a drag whose call says it pays, whatever it lands on.

**On what screen.** A call is judged when it arrives, on the chat's last
look. As it runs, each step that was not held then is judged again just
before it goes:

- A click at a point, and each end of a drag, is judged by what the
  device says is there now (`element.at`), not by the frames of an old
  look, and that answer goes with the step as `expect`.
- A step whose effect depends on the screen (Return, Space,
  Command-Delete, a submit, a click on something unnamed) is judged on
  the last look only while nothing has been done since it was read: after
  any step, and at the first step of a call whose predecessor ended
  without a look (`then: "none"`), KOS reads a fresh index
  (`picture: "never"`) and keeps it as the chat's. A click judged by what
  is beside it, and a step by ref that depends on the screen, is always
  read fresh.
- Keys let through carry what had the keyboard and what Return would
  press (`expect`), and the device presses nothing if either has changed.

A step held then stops the run. The model is told only that the step was
not done because the owner approves it first, with the screen as it is
now listed in its fence: nothing of the screen's words outside the fence,
and no way to get the step done unasked. A step that was held when the
call arrived was the owner's to approve, and is not judged again.

**What was approved.** Approving takes time. In Auto or not, an approved
step that is the first thing done since the look its card was written
from is held to the card: a click or drag at a point asks `element.at`
and goes only if that is still what was stamped (where the look listed
nothing there: only if what is there now is nothing the gate holds), and
keys go with what had the keyboard. Otherwise the step is not done ("what
is there now is not what the owner approved") and the screen is listed.
After an earlier step of the same run the stamp is known to be old and
the run goes as the owner approved it.

A `ref` on an action that takes none (`key`, `left_click_drag`,
`mouse_move`, `wait`) is refused, and the rules read a ref only on an
action that acts on it: a ref cannot make a Return look typed into a
field or hide a drag's ends.

On a device that sends pictures alone only `intent` is read.

**What is kept.** The audit and a decided approval keep what a
`computer.start` or `computer.act` call did and that the screen was
listed, never the list: the fenced block is replaced with "[the screen as
listed: not kept]", for a session started unasked from the KOS for Mac
window too. The chat's own history keeps the list, which the model needs. A held step's card names its target, clipped and with
quotes and control characters taken out. `computer.start` taints the turn
as `computer.act` does: its first look is the screen's words.

### The chat window

KOS for Mac floats a chat window over the owner's apps (⌥⌘K, or the key set
in Settings, Shortcuts, or Chat with KOS in its menu): the side panel's chat, on the Mac. It takes the side panel's
calls but `page.read` (`chat.show`, `chat.status`, `chat.ask`,
`chat.settled`, `chat.standing`, `chat.unqueued`, `chat.chats`, `chat.models`, `chat.mentions`) and sends its
events (`chat.open`, `chat.send`, `chat.rewind`, `chat.unqueue`,
`chat.standing`, `chat.stop`, `chat.decide`, `chat.list`,
`chat.switch`, `chat.models`, `chat.model`, `chat.mentions`, `chat.trust`
and `chat.mode`),
as [browser-extension.md](browser-extension.md) lists them: every status says
which chat it is about (`chat`), what that chat waits on (`waiting`) and
whether the owner holds its session (`held`), and a device draws none for a
chat it does not show, but for words of its own given back: those wait in the
box of the chat they were sent to, or, that chat gone, in the one in sight.
They stand there in the order they were sent, ahead of what was typed since,
whichever came back first. Given back as KOS did not answer in time or the
line dropped, and taken after all, they leave the box again with their files;
a box the owner has touched since keeps them, and says "KOS took that after
all." (`GivenBack`, as the kit's `givenback.ts`).
Words and the mode name their chat (`chat`). Each device keeps the chat it
shows, whatever another device of its surface opens: it is drawn that
chat's answers, asks, story and mode, and decides only that chat's asks. A
chat's session ends as the last device showing it moves to another, its turn
over, and as the chat is deleted, whoever shows it. What came of an ask is
shown where its chat is, or, with none showing it, on the device that
decided it, under that chat's name. Hiding the window leaves a
session its chat holds running, so KOS can work the screen. Its chats are the `mac`
surface's, as the panel's are `chrome`'s, and a Chrome's words never reach
it nor the other way round.

A reply is drawn as it is said, and the thread follows it down unless the
owner has scrolled up to read; their own words, an ask or another chat bring
its end back.

**Whether KOS has a message.** Where `chat.show` says `ids`, each message
goes with an id, and the dashboard, Chrome, KOS for Mac and KOS for iPhone
tell one from another by it: two that read the same, or two photos with no
words, are never mixed up. While the line is out nothing is said of a
message but the header's "Can't reach KOS". The dashboard, KOS for Mac and
KOS for iPhone dim Stop then, unless a session of KOS's runs on that device,
which the press ends there; Chrome keeps the press until its line is back.
A proxy's 502 to 504, Cloudflare's 520 to 530, a tunnel's own 404 or a KOS
still starting is a line that is out. KOS's own answers carry
`x-kos`. Then KOS is asked by id, those its chat shows since too: a turn may
have failed meanwhile. Only KOS's own list is a verdict: an error, a sign-in that ran
out or a KOS still starting is asked again. One it has goes on; one that
failed shows KOS's reason, with its chat's name where that is not in sight
("Garden: The model failed."); one it never had, or did not run (the kill
switch), is the owner's again: "Not sent" with Edit and Retry in the
dashboard's thread, back in the box on the others. Shown a chat with no turn
running, a surface ends its foot. A message sent before any chat was shown
has an id too, dropped should that KOS know none. Every second send is the
owner's press: none of the four sends old words by itself, and Chrome gives
back what waited 12 s for its worker.

Words KOS may not have are kept on the device until they are sent or
cleared: a message from Send until KOS answers for it, and a box with words
given back in it. The dashboard and Chrome keep them in the browser's
storage, the apps in a file of their own that no backup takes, readable on
an iPhone only while it is unlocked (`KeptWords`, `WordStore`). Closed and
opened again, a surface asks KOS about the messages and has the boxes as
they were. Files are not kept: "Not sent. Attach the files again".

What may hold a secret is not written (`mayKeep`, one table:
`packages/shared/fixtures/secretwords.json`), nor is a box that
ends in what may be the start of one (`mayBegin`), nor as it was before; a box is written as typing pauses, or the
page closes. A link is kept where it only says where something is: http or
https, with no name, `%`, key or long run of letters and digits in it, to no
place that lets in whoever has it (a reset, an invite, a webhook, a share).
Words are kept 7 days, 50 messages and 20 boxes at most, none over 20,000
characters, and a store that is full keeps none rather than old ones. Each is one KOS's, by its id: unpairing,
signing out, or starting with no pairing clears them, and a KOS paired again
has them only with the same host key.

**When each line was said.** Each `you`, `kos` and `note` line of
`chat.show` carries `at`, when it was written to the chat, in epoch
milliseconds; a line kept before lines kept their time has none, and a
device shows nothing for it rather than a guessed time. A device draws
times as the dashboard does, on its own clock and in the owner's locale and
12- or 24-hour preference: a quiet line naming the day where the day changes
("Today", "Yesterday", the weekday and date within the week, the full date
before that), the time over a line said more than 15 minutes after the one
before it, and each line's own time on hover (KOS for Mac) or at the head
of the menu a hold on it opens, with every line's while the thread is
swiped to the left (KOS for iPhone). A running turn's start is `chat.status`'s `since`.

`chat.send`'s `beside` is where the owner was: `{ "kind": "app", "name",
"bundle"?, "title"? }`, the app in front of the window and its front
window's title; `{ "kind": "hidden" }`, an app the owner hid from KOS,
named no further; or `{ "kind": "none" }`. The turn is told that app is
what "this" means, and that its first `computer.act` asks to see it or work
in it, on that Mac, offering that app's window first. The window never takes the front from that
app, so it stays what the owner was looking at. Said while a turn runs, the
words and where they were said are taken into that turn at its next step, as
on the dashboard. `quote? { text, from }` is what the owner quoted with
their words; it is kept with the message and shown with it, and never read
as their words.

The quote is what the owner selected in that app, read through Accessibility
once each time the window opens (again only if the app or its focused element
changed), off the main thread and within about 150 ms. Never from a password
field, while secure input is on, or from a hidden app. Electron and Chromium
apps keep their Accessibility tree off until asked, so when the first look
finds nothing in one, KOS for Mac briefly turns its tree on
(`AXManualAccessibility`, or `AXEnhancedUserInterface` in a Chromium browser
that does not take it), gives it 200 ms to build, reads again and turns it
off. While it is on the app sees an assistive technology. Code editors on
Electron watch for that and may switch to a screen reader mode, or say one
was detected, each time it is turned on, so in VS Code, VS Code Insiders,
VSCodium, Cursor and Windsurf it is never turned on: their selection comes
in only when their tree is already on (a screen reader, or the owner's own
setting), and otherwise nothing comes in, with no hint.

### Voice

The chat window's microphone turns what the owner says into their next
message. It is one machine on every device (`VoiceModel` in device-shared;
`voice.ts` in the kit, for the dashboard and KOS for Chrome, held to it by a test): idle, asking leave to
listen, listening with the words so far in the field, finishing, or
unavailable, with why. The row under the field says which it is: the
microphone at its end, and while it is open the cross and sound bars at
its start ([components.md](components.md), `MessageBox`). The bars are how
loud the microphone is: a few numbers from the audio it already takes, or, on
the dashboard and with Chrome's own recognizer in KOS for Chrome, from a second
stream of the same microphone in a desktop Chromium; drawn and forgotten, never
kept or sent. Three ways in:

- **a press** of the button listens until the owner stops talking: a
  pause after their words, or Send, sends. It waits twenty
  seconds for a first word, through the recognizer's own shorter waits
  (it is started again under the press), and only then stops by itself,
  with "Heard nothing";
- **the talk shortcut, held**, listens for as long as it is held and sends
  on release, whatever the pauses. It works in any app and brings the chat
  window up without taking the keyboard. ⌃ Space until the owner chooses
  another in Settings, Shortcuts, and only if nothing else has it (macOS's own
  input-source shortcut, when that is on, keeps it); a chosen key that
  macOS or another app holds is said so in Settings, and is then not KOS's:
  pressed, it is the owner's hand like any key. A shortcut every app uses
  (⌘C, ⌘V, ⌘Q, ⌘Tab, the screenshot keys) cannot be chosen. KOS never
  presses the talk key itself: `keys.press` refuses it, as it does the chat window's;
- **hands-free** (the repeat button, there while a press is heard) listens
  again after each thing said, a pause sending each. There is no wake word.

**Dictating on to words in the box.** With words there the button is Send,
and Send held listens for more ("Dictate more": also in its menu, ⌘D, a
VoiceOver action, and a press of the wave at the end of the first line).
What is heard joins the words in the box, marked as heard, and waits
there, on a pause too: only Send sends, all of it together. The cross
drops only what was being heard (`VoiceModel.add`, `ChatModel.join`).

**Typing always wins.** The box keeps the keys while words are heard over
it. A key puts what was heard in it, marked, with what is typed after:
nothing is sent, a press or a held key is over, and hands-free listens on
(`VoiceModel.takeWords`; on the iPhone a touch on the box does it too).
Return is Send's while a press is heard, and never opens the microphone.

While hands-free's words stand over what is typed, Return sends neither.

Escape closes the microphone, hands-free too, and keeps the words. With the
microphone closed, it puts away what the microphone had to say, as typing
and a second press do.

**A listening is its chat's.** Another chat or KOS opened, or New chat,
ends it, hands-free and a mute with it. What was being heard waits, unsent,
in that chat's box ("Not sent: kept in Herbs.", or "in its chat" where it has
no title; words KOS gives back say why first, "Not run. Kept in Herbs."; `ChatModel.hears`). From the press on New chat the box is the new
chat's: what is typed, heard or attached before KOS shows it goes there, and
the chat left keeps its own draft. Not made, it joins that draft.
Words typed while no chat is shown are kept for the KOS they were typed to.
On the iPhone another tab, or an artifact opened, is another place: it ends the listening too, and
what was heard waits in the chat's box; what the owner had finished saying,
its last words still on their way, goes at once (`Phone.leaveChat`). So it
does, to the chat it was said in, before the owner's ask for another chat
is sent (`ChatModel.leaveForAnother`); where KOS shows another by itself it
waits in the box of the one left, or, with a New chat still on its way, in
the box in sight.
A Send still waiting for the last words is called off by a Stop, the cross,
a mute, a key or another KOS, and by the line to KOS dropping.

**Words heard are never lost.** A recognizer revises what it heard and
also loses it: a last result that is empty or holds only the tail, a
partial that starts over after a breath. What is shown and sent is never
less than was heard (`Utterance`): an empty result changes nothing, a much
shorter last one is ignored, a partial that starts over follows what came
before it. Words go only at the owner's own pause or press: after one, what
was heard is sent by the last result, by an error, or by the wait for a
last result running out. A recognizer that ends by itself before that (its
time limit, in a long sentence) is started again and the sentence goes on.
A listening cut off by anything else, a call, Siri, an alarm, another
microphone or a recognizer's error, sends nothing: what was heard waits in
the box with "Interrupted", hands-free does not go on from it, and a press
is over (`VoiceModel.cutShort`). On the Mac a bare "stop" cut off so is
obeyed while anything goes (`Unsent.stops`). "Heard
nothing" is said only when no word ever was. Words not sent on purpose are
never dropped silently: the chat says why ("Not sent: KOS is working. Hold
to talk.", "Not sent: stopped.", "Not sent: muted.", "KOS is paused on
this Mac, so that was not sent.", "KOS is not connected, so that was not
sent.") and the words wait in the box, unsent, for the owner to send by
hand. What a mute or a Stop cut off under a press or a held key, or
hands-free with no session on, follows what is in the box. What hands-free
heard while KOS worked may be the room's, so it
follows only what a mute held, and under "hear only Stop" goes into an empty
box alone: with text in it, "Not kept: the box has text." What hands-free heard, with no
session on, before an error or an interruption nobody asked for, or with
KOS's line down, follows heard words nobody typed on.
Where the box has other text the rest stand on a line of their own, ahead
of what the owner typed, as words given back do. Hands-free goes on from
what a mute cut off in this chat, with nothing added since: what is heard
next is shown after it, and all of it goes as one message (`Said.carried`).
Words kept for any other reason (KOS was working, a Stop, a send that
failed, a file beside them) wait for a press of Send, and what is heard next
is a message of its own (`ChatModel.carries`). So do a mute's once hands-free
ends, another chat is shown, a Stop is pressed or said here (the box's, the bar's, the menu's or its key), or a file or a selection was put
beside them, taken away again or not. The talk key held, or the microphone pressed, over words already being
heard makes them the owner's by hand, so a Stop then does add them. Stop
said as Stop is pressed is not kept. Only a press or the key taking a
listening over drops what came before it, and says "Earlier words dropped."

**A box with heard words in it is marked.** From
the moment heard words enter the box, kept there or given back by KOS, until
it is empty, whatever is sent from it goes as heard: `"voice": true`,
`"duringSession": true` where any of it was, and `heardAgo` (below). What the
owner adds, corrects or types over does not lift the mark, and a small wave
at the end of the first line shows it ("Heard, not typed"; pressed, it
dictates more and lifts nothing). Emptying the box lifts it: deleted, cleared or sent. After that, two or more heard words
coming back whole in one step, as by an undo or a paste, mark it again. Not
caught, and so typed: the same words typed again, a phrase corrected before
it was cut or cleared, part of one, and one word alone (a phrase in a
language written without spaces counts as one). Each chat has its own box,
mark, files and all, and it is there when the chat is shown again. Over a relaunch only a box with words given back is kept, with its mark.
A message from a marked box hands a held session back, being sent by hand,
lifts no Stop and is no command, so the / menu stays shut. What is not sent
from the box (the clipboard, a suggestion, New chat) is not judged by it
(`ChatModel.sendDraft`, `HeardInBox`; `heardbox.ts` for the dashboard and KOS for Chrome).

Each device gives back only words sent from it; another device's, shown there
on their way, are that device's to give back. Words KOS returns by name that
the app no longer has on their way go in marked as heard over a session, typed
or not: after a relaunch, after a switch to another chat and back, or when the
chat already shows the same words from before. KOS for Chrome does the same
([browser-extension.md](browser-extension.md)).

**Hands-free is the owner's switch.** Once on, it stays on until the owner
turns it off (the cross, **Stop listening** in the menu
bar's panel), or one of exactly these happens: another chat is opened; the display or the Mac
sleeps, the screen locks or its saver starts, another user is switched to
(`ListeningGuard`, on the watch computer sessions end on, `OwnerAway`); **Pause KOS on this Mac** is turned on; or macOS
refuses the microphone or speech recognition, at first or because the
owner took it back. Nothing else turns it off:

- silence never does, however long. Apple's recognizer ends by itself on
  silence and at its own time limit; that is its ordinary end, and it is
  started again a moment later with nothing said and nothing counted;
- a recognizer that fails is tried again after 1 s, 2 s, 5 s, then every
  10 s, and meanwhile the indicators say **reconnecting** (a
  microphone with a small cross in the menu bar and on the session's bar,
  "Reconnecting…" in the box);
- a session beginning or ending changes nothing (where the owner chose
  "During a session, hear only Stop", its end returns it to hearing
  anything);
- Stop, said, pressed on the bar or in the panel, or by the stop key, ends
  what it ends and drops whatever was being heard; hands-free listens on,
  or stays muted;
- the chat window closing, stepping aside for a session, or KOS for Mac
  being hidden changes nothing.

**Mute.** While the microphone is on, one button mutes it and unmutes it:
on the session's bar, in the chat window and on the iPhone (where
hands-free is on, the lit microphone is that button) and as a row of the menu bar's panel; ⌃⌥⌘M does
the same in any app. The key is KOS for Mac's only while it really has it
(`OwnKeys.bindMute`, asked at launch and each time KOS for Mac comes to
the front): with a macOS shortcut or another app on it, it is not shown
beside Mute, and pressed it is the owner's hand like any key. It is a
place on the keyboard, the M of a US one: on AZERTY that is the key marked
with a comma.

- Muted, nothing is captured: the audio engine is stopped, its tap taken
  off and the engine let go, the recognizer's task cancelled, and a buffer
  the audio thread still held goes nowhere (`AudioIntake`). With no other
  app on the microphone, macOS's orange dot goes out.
- What was half heard: whatever had not been sent when the owner muted is
  not sent. It waits in the box with "Not sent: muted.", as after a Stop
  (Words heard are never lost, above).
- Everything else goes on: hands-free stays the owner's choice, a session,
  its picture of the screen and a running turn carry on, and the box takes
  what they type. A pause made for their voice is handed back. Nothing is
  timed while muted, so nothing is given up or "heard".
- Unmuted, hands-free goes on from what the mute cut off, as above, and it
  listens again as it did, on the microphone as it is then,
  asking for nothing. Only the mute button or its key does that: the talk
  key does not open a muted microphone, and KOS never presses ⌃⌥⌘M.
- A session on the Mac that ends by itself (KOS done, its time up, its
  line gone) changes nothing: hands-free stays on and muted, the chat
  window and the menu bar say so, and the button, the row and ⌃⌥⌘M unmute
  it.
- The owner's Stop, from anywhere, stops KOS and leaves hands-free as it
  was, muted too: only an unmute opens the microphone. All that turns
  hands-free off, above, ends the mute with it: a sleep or a lock ends a
  muted listening as it does a live one, and the next is not muted.

While hands-free waits for a word the box is still the owner's to type in
("Listening, or type"); what is heard takes its place only while there
are words.

**Never unseen.** The microphone is open only while the Mac says so, in
places no window of KOS for Mac's can take away: KOS for Mac's own mark in
the menu bar is a microphone for as long as the chat's is on, struck
through while it is muted (`StatusIcon`), its panel has **Mute** and **Stop
listening** rows at the top, the session's bar carries a microphone while a
session runs, and macOS shows its own orange dot. The Mac leaving the
owner's eyes ends it, as above: words half said then wait in the box with
"Not sent: locked or asleep.", as after a Stop. While the Mac is locked,
asleep or under its screen saver nothing opens it, a key, a retry or a
session's end included; hands-free that finds it so twice in a row is off.
On the iPhone another app over KOS, or the lock, ends it the same way, and
nothing opens it until KOS is on screen (`Phone.background`). A call, Siri
or an alarm that takes the sound cuts it off, as above: a press ends with
"Interrupted", and hands-free shows "Reconnecting…" until iOS says the sound
is given back. iOS does not always say, so after ten seconds it tries, and
every ten after that, but not while another app is playing. A press of the
owner's tries at once.
Replies are not read aloud into an open microphone: with **Speak replies**
on, the chat's head shows the speaker struck through meanwhile.

**The shut-offs.** Turning on **Pause KOS on this Mac** closes the
microphone, hands-free with it, and while it is on nothing heard is sent
("KOS is paused on this Mac, so that was not sent."): a microphone is no
way round the pause. Stop, said whole, still stops. The kill switch is
KOS's own: it is not told to a device, so hands-free stays on, and what
is heard reaches a KOS that runs no turn while halted. Heard words never lift a Stop the owner pressed, on the Mac
(`spoken`) or in Chrome (a send without `typed`): only what they type
does. The talk key cannot be one of the stop keys, set or not, and KOS
presses neither.

The words are the owner's message and nothing else: nothing is sent, and
nothing acted on, until they have finished. The cross drops what was heard.
A message is all they can be. `chat.send` says the words were heard
(`"voice": true`), KOS reads no chat command in such a message and keeps
the mark with it, and the device drops a leading slash besides: no
`/approve`, `/mode` or `/halt` can be spoken, and an approval, a session's
ask and Auto are answered by a press, never by voice. A microphone hears
the room, and what the computer plays; hands-free is off until turned on
for that reason, and what is heard while KOS works the device taints the
turn that takes it ([security.md](security.md), Findings log, device voice).

**Where the words are made.** On the Mac and the iPhone, by Apple's Speech
framework, on the device (`requiresOnDeviceRecognition`). Where the device
cannot recognise its language itself, it does not listen and says so,
until the owner turns on "Online speech recognition" in KOS for Mac's
settings ("Apple's servers for speech" on the iPhone); off is the default. KOS is never sent audio from either. The first use asks for Microphone and
Speech Recognition; refused, the composer says "Microphone access is off"
with a button to the right pane of System Settings. KOS for Chrome differs,
since Chrome has no recognizer that keeps audio on the computer
([browser-extension.md](browser-extension.md), Talking to KOS).

**While KOS works the device.** Speaking is the owner's hand: from the
press or the key (hands-free, from their first word) the session of the
chat they speak in pauses, `session.paused` as for a click, and the step in
flight is not followed by another. Their words go as `chat.send`, which a
running turn takes in at its next step, and then the session is handed back
(`session.resumed`); a hand-back by what hands-free heard starts no wait on
the pointer, one under the button or the key the ordinary wait. A
click or a key of theirs meanwhile makes the pause theirs, handed back by
their hand (below). Another chat's session is left alone.

Words heard while any session is live on the device, this chat's or
another's, by hands-free, the key or a press, steer the work: they are
sent to the chat as the owner's, and say so twice, `"voice": true` and
`"duringSession": true`. A microphone cannot tell the owner from the room
or from what the computer plays, so KOS takes such words as it takes text
off the screen: the turn that takes them is tainted (`speech`), and no
risky call of it that reaches outside the workspace rides Auto or a saved
yes; each asks. A turn such words open is not the owner's own words
either: no Auto, no browsing grant, no site named as theirs, no session
started unasked. The model is told the words were heard by the microphone
while KOS worked that device, and that stays with the message: wherever
the chat's history is read again (a later turn, after a restart, in a
summary) those words are marked heard, not typed. The session's ordinary steps on the Mac,
under the grant the owner gave it, still run. The mark stays on the chat
until the owner trusts it again (/trust), as with a page's text; typing
does not lift it. They are never a command, never an approval, and never lift a
Stop. That is judged as the words are heard, not as they are sent: a thing
said that began or ended while the session was live is marked. The host
marks them too, whichever device heard them, while any session on one of
the owner's own devices is live and for a minute after one ends (the cloud
browser's do not count). Words sent since from a box say how long ago each
thing in it was heard (`heardAgo`, a list of milliseconds beside `voice`), and
the host judges each by that moment (`DeviceHub.workedLately`). It keeps a
day of sessions and none across a restart: of a moment it cannot answer for
(the first minute after a restart too), it takes the words as heard over the
work. A device that sends no `heardAgo` is judged as its words arrive, and a
host from before it reads none and does the same. After a Stop, heard words
that were still waiting for the turn are not run: the chat lists them as
heard and not run, for the owner to read; the line is no part of what the
model reads.

The owner may have hands-free hear only Stop meanwhile instead: Settings,
Voice, **During a session, hear only Stop**, off by default. On, hands-free
pauses nothing for what it hears during a session and says "Say Stop, or
hold to talk"; anything else heard then is not sent, the session over
since or not, and the chat says so with the words in the box. The talk key
held, or the button pressed, sends words as before, from a listening begun
afresh: nothing hands-free had heard goes with them. In KOS for Mac's
chat window the microphone is the mute then, so it is the talk key. When the session ends
hands-free listens afresh, for anything again.

**A message never waits for the turn.** Words sent while a turn runs,
typed or heard, on the Mac or in Chrome, are the owner's next instruction
to it: the turn takes them at its next step, in the same chat, and the
chat shows them where it heard them. What came with them that the owner
did not write (the title of the window or the page beside the chat, the
`speech` mark) holds nothing back: the running turn is tainted with it
from that step on, as a turn of their own would have been.

**Handing back.** A session the owner holds ("Paused, you have control")
is handed back by their hand: Hand back, pressed; words they type to its
chat, which go with it, so nobody presses Hand back first; or words heard
under their press of the microphone button (hands-free off: on, that
button is the mute) or their held talk key. Not
from under their hands: with a button of the pointer down, or, for words
they spoke, a key typed within the last second (`OwnerTyping`), the
session stays theirs. The voice by itself ends only a pause the voice
made. What hands-free hears over a pause their hand made is sent and
shown, steers once the session goes on, and hands nothing back: the chat
says "Heard. Hand back to continue." A command of the chat's hands
nothing back. Their hand on the Mac takes it over again as ever. Stop
stops everything, as before.

A key held sends on release and not before: a recognizer that ends by
itself under the key (a long pause, its own time limit) is started again,
and what it had heard is kept and sent with the rest. One that will not
start again cuts the listening off, and the words wait in the box.

**The bar.** The bar at the top of the screen is as wide as what it says
and never wider than the screen's free part, under the menu bar and the
notch (`SessionBar.frame`); its window is fitted again whenever what it
says changes. Short of room the words give way, the line under the
headline first, then the headline; the microphone has its own place,
listening or not, and the buttons keep their size on one line, Stop whole.
Stop does not move: the bar is centred as it appears and fitted at its
leading end from then on, its trailing edge kept, so a step being named
never slides Stop from under the pointer going to it.

**The voice log.** KOS for Mac writes one line at each change of the
microphone's state to the unified log, subsystem
`com.itsmarsss.kos-device`, category `voice`: reasons and counts, never a
word that was heard ([device-macos README](../packages/device-macos/README.md), Reading the voice log).

"Stop", said whole ("stop", "KOS, stop", "cancel that", "halt",
"abort"), is the Stop button while something is going, and is not sent;
"stop scrolling and open the other one" is steering, and is.

**Escape twice.** While KOS has the Mac, Escape pressed twice within a
second stops the session, from any app. The first press pauses it, as any
key does.

There is no voice out on the Mac or in Chrome: KOS answers in text.

### Events

Device: `{ "t": "event", "name": "session.paused", "data": { "session": "...", "reason": "owner" } }`

| Event | Data |
| --- | --- |
| `session.paused` | `session`, `reason` (`owner`: they clicked or typed) |
| `session.resumed` | `session` |
| `session.scrolled` | `session` (the owner scrolled without taking over; sent once until KOS takes a whole-screen picture, and until then KOS acts on nothing but a look) |
| `session.extended` | `session`, `until` (the owner gave it more time on the device) |
| `session.ended` | `session`, `reason` (`owner`, `expired`, `idle`, `quit`, `host`, `window`, `away`: the Mac was locked, slept, started its screen saver or changed user, `detached`: Chrome's debugging bar was closed, `restarted`: a Chrome's worker started again and lost it) |
| `screen.changed` | `session`, `watch`, `seq`, `full`, `index?`, `picture?`, `masked?`, `app? {name?, bundle?}` (the app in front, as a look says it) (see [Watching the screen](#watching-the-screen)) |
| `update.state` | `build` (the id KOS told of), `state` (`reloading`: a Chrome reloads into it now; `missing`: its folder never came to hold it, so it is loaded from another, and KOS settles it as still behind) |
| `push.token` | A phone's only: `token` (APNs' device token, hex) and `env` (`sandbox`, `production`); with no `token`, notifications are off and KOS forgets the one it had (see [Push](#push)) |

### The host's log

KOS writes one line to its log for each device line that comes up (its
app and build) or goes down (which side closed it, the code and reason),
each session that begins (its device, its chat, its minutes) or ends (why,
and who ended it: the owner on the device or the dashboard, the device, its
line, its time, KOS), and each `chat.send` and `chat.stop` from a device's
chat (the chat, the size of the words, where they were said, and which
device). Never the words, a task or a page's address.

### Errors

`no_session`, `paused`, `busy` (another session is live, or this chat is already asking), `denied` (the owner's no),
`paused_here` (the owner has KOS paused on the device: no answer to the task, so KOS may ask again, where after `denied` it does not until they speak),
`permission` (Screen Recording or Accessibility not granted), `secure_input`
(a password field has focus), `hidden_app` (the target is on the hidden list),
`bad_request`, `internal`; `stale` (a ref the latest look did not list,
whose element has gone, is another app's, is covered, or is no longer what
KOS judged it to be; a point or the keyboard that no longer holds what KOS
judged; a field that did not take the keyboard before typing);
`target` (KOS for Mac's own window, menu or
alert, or a page of KOS's dashboard or a browser extension, is where the
action would land; for `keys.secret`, another app has the keyboard);
for `keys.secret`, `origin` (the page is not on the site and frames
approved, or has no origin KOS can vouch for), `field` (no field, another
field, or one of the wrong kind has focus), `secret_field` (a field KOS
typed a secret into is in the way of a picture, a key, a click, a drag or a
menu) and `partial` (stopped after part of the secret went in); for
`clipboard.read`, `concealed` (an item is marked concealed, transient or
auto-generated) and `changed` (copied over since the preview); for
`vault.key` and `vault.unwrap`, `not_here` (asked by a KOS not on this Mac)
and, for `vault.unwrap`, `key` (the slot was sealed to another Mac's key);
for `chat.status`, `no_panel` (words given back, and no chat of that KOS is
shown to put them in);
for `session.begin`, `away` (the Mac is locked, its displays
are asleep, its screen saver is up or another user is in front, now or
before the session began).
