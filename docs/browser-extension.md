# KOS in your Chrome

KOS has a Chrome of its own (see [browser.md](browser.md)). **KOS for
Chrome**, an extension, lets it work in yours: the one you are signed in to everything
with, on your laptop, while you watch. It is a device, paired and proved the
way KOS for Mac is (see [computer.md](computer.md)), that offers tabs instead
of a screen.

`packages/browser-extension` is the extension. The KOS side is the device
hub of `@kos/computer`, which drives the extension's tabs with the same
hands `@kos/browser` drives its own Chrome with.

## Using it

1. Build it: `pnpm -C packages/browser-extension build` from the repo
   (`pnpm build` does too).
2. Load it: chrome://extensions, turn on Developer mode, Load unpacked, and
   pick `packages/browser-extension/dist`. Pin the KOS icon from the puzzle
   piece menu.
3. In KOS: Settings, Devices, Add a device, Copy link. Click the KOS icon,
   paste the link, press Pair. It shows Connected.
4. Ask from any chat: "in my Chrome, ...". KOS calls `chrome.start`, the
   extension asks you in a window of its own, and while the session lasts
   that chat's browser tools work in your Chrome. A session your own turn
   started belongs to the chat and lasts until its time, the idle limit,
   `chrome.end`, you switching the panel to another chat (once a turn still
   running in the one you left has ended), Stop, disconnect, or the kill
   switch; one other work started (a schedule, a dispatch) ends with its turn
   unless `keep`.

The same extension runs in KOS's cloud browser, a Chromium beside KOS on
its server ([setup.md](setup.md) 5d, Cloud browser): its image writes a
`cloud.json` beside the code (`src/cloud.ts`), so it reaches KOS on its own
loopback and leaves sessions to KOS's approvals. Every other build carries
an empty one. KOS knows it for the cloud browser by the code it paired
with (Add the cloud browser), and takes nothing from its side panel.

**Pause KOS in this Chrome**, in the popup under On this Chrome, for every
KOS paired: a session at work ends as with Stop, an open ask comes down, and
each start, page read and tab given is refused until you end it, with ask
first off or a site always allowed too; KOS is told it is paused, not that
you said no. The microphone does not open. Chat you type and Stop still
work, but the words go alone: not the page in front, nor what is selected on
it. The badge says **II**. End pause is
in the popup and over the side panel's box, and nothing starts by it.

**Calendar**, in the side panel's head: a week and what is on from the day
picked, as [KOS's calendar](calendar.md) has it. It is read only; the arrow
opens it in the dashboard, where it is changed. It is kept in the open panel
and nowhere else in Chrome.

To give KOS a tab you are on, click the KOS icon there and press Give this
tab to KOS. The extension needs no access to your sites to work in a tab: it
asks Chrome for the debugger, tabs, tab groups, the side panel and its own
storage. Reading a page for the side panel's chat is the one thing that
needs more, and it is asked for there, once, when you allow it.

**Updates.** Loaded unpacked from this KOS's `packages/browser-extension/dist`,
the extension keeps to KOS's build by itself: after a deploy rebuilds the
folder, KOS tells it, and it reloads into the new build once no side panel
is open, no side panel turn runs and no session is held or asked for, once
per build: a reload takes an open panel down under the owner. Settings,
Devices shows its build and where it stands, with Update now. The rules are
in [computer.md](computer.md#builds-and-updates).

**Rolled back**, an older build reads what it knows of the same storage. One
from before the pause does not know it, so KOS may start in that Chrome
again: Disconnect it first. Settings it does not know go by its own ways, and
are forgotten once you change one there.

Between a rebuild and that reload the pages Chrome opens are the new build's
and the worker is the old one's. Each page (popup, side panel, consent window)
asks the worker for its code's id before it draws, and beside another build's
it shows only Reload KOS, which reloads the extension (`samecode.tsx`; the id
is made by `build.mjs` from the bundles). While KOS works in that Chrome the
pages are drawn all the same, for Stop and Hand back, and an ask's window
always is, for Allow and Deny: a reload would end either.

Loaded again from the same folder, or updated in it, the extension keeps its
id, its keys and its pairings. Chrome names an unpacked extension by its
folder's path, so from a folder that was moved it is another one, paired with
nothing: put the folder back, or pair again.

### The side panel

The panel button in the popup opens a chat with KOS beside your tabs, as
Claude in Chrome does. It is one more surface, `chrome`, carried on the
pairing's own line: one stream like iMessage's, shown on the dashboard as
Chrome, with `/new` behind the pen. The chat is the one KOS keeps, so a turn
taken on the dashboard (or in another of your Chromes) shows in the panel as
it goes, as it does in its Discord thread: your words when it starts, its
steps as they happen, the answer when it lands. Each turn's steps are one
chip you can open, and an approval the chat asks for is decided on its card.

- **Reading the page.** Each message says which tab it was said beside,
  so "this page" is that tab and not one of KOS's own pages, and KOS reads
  it with `chrome.page` when your words are about it: its address, title,
  what you selected, its headings and the first 4,000 characters of its
  text, then 12,000 a read on asking (`from`). Only the panel's chat can, only while the panel is
  open on that chat, and never on a hidden site. The first time, the panel
  asks you to let KOS read pages (Chrome's grant, one press); Not now, or no
  answer in your wait, is a no that KOS hears and says.
- **Talking to KOS.** A microphone beside Send, when there is something to
  listen with ([Talking to KOS](#talking-to-kos)).
- **Working in the tab.** When you speak in the panel, the turn's first
  browser call asks in the panel, not in a window, showing your words as
  the task, and the session works in the tab beside it, where you are
  looking; no `chrome.start` call is needed. Any other turn in that chat
  (one typed on the dashboard, a dispatch, a schedule, a resumed approval)
  calls `chrome.start`. The ask shows how long it waits and has three
  answers: This time, Always allow, No. Either yes lets the session act on
  the tab's site without asking each ordinary step (running script in a
  page and the other strict tools still ask); Always keeps the site, one
  origin, as a standing grant in this Chrome, so the next session on it
  starts without the ask. Settings list them under Always allowed, each
  with its cross, and Remove all; removing one ends a session that started on
  it. A grant belongs to the KOS it was given to (the list says whose when
  there are several) and goes when that KOS is unpaired. After your Stop,
  that KOS's next start asks once even on a granted site, unless you have
  typed to it in the panel since. A hidden site can never be granted. See
  computer.md, Standing grants. After a no, an ask left unanswered (told to KOS as not
  answered), or Stop, the turn does not ask again. It never falls back to
  KOS's own browser: a session that cannot start refuses the call, and the
  chat says why. A Chrome set to leave sessions to KOS's approvals is the
  one exception, started by `chrome.start` so those approvals gate it.
  Speak from another tab while it lasts and KOS works there instead. The
  session lasts for the chat, as above. The border, the bar, Take
  over and Stop are the same as any session's, and Take over, Hand back and
  Stop are in the panel too, whichever tab is beside it.
- **Stop.** While the chat has a turn running, a session at work or an ask
  up, the send button is Stop (Cmd+Enter too): it stops the turn as the
  dashboard's does, ends the chat's session and takes down any ask. The
  bar's and the popup's Stop do the same for the session's chat. Words
  typed while a turn runs are taken into it at its next step, with the tab
  they were said beside, as on the dashboard.
- **The foot.** Under the chat, the turn's dots, what it is at and its
  clock; none while a card in the chat asks you to allow a session or
  decide an approval, which the card says; "Paused, you have control", with Hand
  back and Stop, while you hold the chat's session. KOS says each as it
  changes. An approval reads as the dashboard's (Approve, Always, Deny),
  with why KOS asks and how long until it expires.
- **The header.** KOS, or "Can't reach KOS" in its place, over the chat's
  name. An amber hand counts what waits on you and goes to it; an amber
  globe says the chat read outside text and opens Trust this chat again.
  Paired with several KOS, the first line says which and changes it.
- **Switching chats.** The chat's name under KOS opens the panel's own
  chats, newest first, with New chat on top. The panel is a place of its
  own: its chats are the ones made in it, and /chats and /switch there move
  among those alone. A turn still running in the chat you left goes on as
  that chat's: its steps and pictures are not drawn in the one you moved
  to, and it keeps working in your Chrome until it ends.
- **What you select.** Text you highlight on the page beside the panel
  shows above the box and goes with your next message as a quote from that
  page; × leaves it out. The quote is kept with your message and shown with
  it here and on the dashboard, but it is not your words. It is read only on
  pages KOS may read, never on a hidden site, only by a panel open in that
  window, fresh each time a panel opens, and forgotten when the window's
  last panel closes. What a message was about stays with it, though: words
  given back to the box, or taken out of the queue, keep their quote on this
  device and go with it again, whatever is selected by then. × there takes it
  off. A quote the page no longer held as you sent goes nowhere.
- **/ and @.** Typing / lists the commands, @ the things KOS can name
  (projects, pages, files, chats, schedules), from the index the dashboard's
  @ menu asks; what you name shows as a chip in your message.
- **The model.** The chip under the box is the dashboard's picker: the
  model KOS answers with, everywhere. On the Claude Agent SDK it names the
  engine instead, which chooses its own.
- **Math.** A formula KOS writes in LaTeX (`$...$` in a line, `$$...$$` on
  its own) is typeset, as on the dashboard.
- **Found again.** Chrome stops the extension's worker when it likes; the
  panel finds the new one in a moment and keeps what you pressed meanwhile
  (Stop, an approval, your words), sent in order once it is back; words
  given back to the box are not sent. The worker keeps a Stop or a decision
  until its line to KOS is back, across its own restarts. A Stop lapses
  after a minute, one that names no chat is not kept, and each says how
  long ago it was pressed, so KOS lets go of one pressed before the turn
  running by then began. A turn
  that ran while the panel was away shows as running, with its steps so far
  and its clock from when it began. When the chat's session in this Chrome
  ends, the panel says why.
- **Nothing waits forever.** KOS says it took your words at once; if it does
  not within a few seconds, they go back in the box, with "Not sent" over it.
  A KOS that is connected but never shows the chat is one from before the
  side panel, and the panel says to update it.

The popup is laid out as the KOS for Mac window is, with KOS's face moving as
it does on the dashboard (the same code, `@kos/shared/blobmotion`):

- **Several KOS.** Add a KOS pairs another, say one at work beside one at
  home. Each is a line: its address, who decides its sessions ("Asks first",
  "Its approvals decide"), where it stands, and a menu: Ask before each
  session, Dashboard, Change address, Connect or Disconnect, Unpair.
  Disconnect and Unpair end that KOS's session first and take its ask down,
  and it is told so. Turning
  the ask off and unpairing are asked once more in the card. One that is not
  connected says why under the line, with the one button that puts it right:
  Try now (no answer; or "Elsewhere", another copy of this extension took the
  line), Change address ("Wrong address"), Pair again ("Not paired"; or "Not
  KOS", a host that could not prove it is the one paired with), Connect, and
  none for "Update", which takes a newer extension. While none is connected
  no tab can be given. Pairing one already here again replaces it, and
  keeps its Ask before each session only where that KOS's key is the same. Chrome
  has one owner at the keyboard, so one session
  runs at a time: another KOS that asks meanwhile hears `busy`, and only the
  KOS whose session it is can act in it, hears its events, or ends it by
  going away.
- **Hidden from KOS.** Sites KOS never opens, never acts on and never hears
  of, each with its subdomains; password managers' web vaults are there from
  the start. A tab on one is listed only as hidden, and its events are not
  passed on.
- **Settings**, behind the gear, in KOS for Mac's order: the longest session,
  how long the ask waits, the idle limit; the sites always allowed; what
  pauses KOS and the pace of its pointer; the shortcuts; voice; the theme;
  whether each KOS connects when Chrome opens, sounds, the time left on the
  KOS icon; Copy log; and, only here, KOS's full bar on the page. The log
  is kept for the browser session, and its newest lines (about 40,000
  characters) in local storage too, so a reload of the extension or of
  Chrome keeps them.
- **Sounds**, off until you turn them on: a bell as KOS asks, a tick as a
  session starts without asking, a lower note as one ends. Chrome gives a
  worker no sound, so they are played in a page kept out of sight for it
  (`sound.html`, Chrome's `offscreen` permission, which shows you no warning
  and turns nothing off as an older build is updated).
- **The theme.** Same as dashboard (the default), Light, Dark or System,
  kept in this Chrome (`chrome.storage.local`). Same as dashboard draws as
  the dashboard looks: the palette a KOS sent (`drawn` in `{ "t": "theme" }`,
  [computer.md](computer.md)), else its mode, kept with each pairing: that of the KOS whose session is at work, else the
  first connected, else the first paired, as the toolbar icon picks its
  face; and this computer's appearance before that KOS has sent one; System is this computer's appearance (`prefers-color-scheme`),
  whatever the dashboard says. The popup, the side panel and the consent
  window wear it before their first paint (`theme.js`, a classic script in
  each page's head, from the pages' own copy of the last answer) and change
  at once, all of them, when the setting or the dashboard does. The bar on
  a page wears it too, System there being the page's own appearance; it is
  opaque, edged in its tone and shadowed in either palette, so it reads on
  a light site and a dark one alike.

While KOS works in your Chrome:

- it works in a window of its own, its tabs grouped as **KOS**, and in any
  tab you gave it; no other tab is reachable;
- each of those tabs has a glowing border and a small bar saying what KOS
  is doing, with **Take over** and **Stop**; drag the bar anywhere, or
  press KOS's face on it to fold it to the face, and it stays so for the
  session. Only the page's top frame draws it, and it leaves by itself when
  the extension stops checking in, so a session that ended leaves nothing.
  With the full bar off in Settings, a small bar takes its place: KOS's
  face and Stop, one press, beside the border and KOS's cursor; Take over
  is your own click, and the KOS icon and the side panel still say KOS is
  working;
- KOS's own cursor is KOS for Mac's, drawn and moved the same: the arrow
  in KOS's blue with its halo and KOS tag, gliding along the Mac's shallow
  arc, in the Mac's quick time (45 to 135 ms by distance), or its full one
  with KOS's pointer set to Show each move. It is on the page
  from the session's start, in the middle until KOS points somewhere. It
  gets to each point before KOS acts there (a click, the field it types in,
  a hover, a drag), and ripples as it presses; it rests on what KOS scrolls
  to.
  It stays put between steps and across a new page in the tab, as a pointer
  does while the page scrolls under it. It goes while you have the tab and
  comes back on Hand back, and never takes your clicks. Your hand on the tab
  while it is on its way stops KOS's act, and nothing that could change the
  page is sent while you have it. Only its arrow is in KOS's own pictures,
  as the Mac's pointer is in its. It glides only on a tab in front, so it
  does while you type beside Chrome. The bar is drawn in the top
  layer, over what a page puts there, though a page's modal dialog still
  holds it, as it holds the rest of the page (the popup and the side panel
  stop KOS then);
- the pictures KOS takes never redraw the page you are looking at: a tab
  on screen is pictured from the frame Chrome already drew, made small as
  it is taken, and one that is not is captured as it is and made smaller
  by the extension;
- Chrome's own bar says the extension is debugging the tab, as it does for
  any extension that drives one;
- clicking or typing in one of its tabs yourself takes it over, in any of
  its frames, one from another site (a payment or sign-in frame) included,
  but not a challenge's (Turnstile, reCAPTCHA, hCaptcha and the like, which
  look for a debugger), while KOS's own clicks in a frame stay KOS's
  (moving the pointer or scrolling does not, unless you say so in Settings:
  **A real move** is 40 px of the pointer within half a second, **Any move**
  (called "Clicks, keys, scrolling" before) 6 px or a scroll, as on the Mac, and the page's moves are listened to only
  then; nor does anything in the 3 seconds after you press Allow or Hand
  back): KOS waits up to five minutes
  for you to press **Hand back**, and the idle limit does not run meanwhile;
- acting on a page asks you, trusted per site apart from KOS's own Chrome
  (a site trusted there is asked about again here, where you are signed in);
  in the side panel an approval offers **Always on** the site, and the
  message box's menu (never a key) sets the
  chat to **Ask** or **Auto**: in Auto, KOS goes ahead without asking for
  the risky steps of turns you start in that chat, in your Chrome and
  everywhere else, within what Auto never covers ([The chat's
  mode](#the-chats-mode));
- the session ends at its time limit, when idle, on Stop, when you close
  Chrome's debugging bar, when the connection to its KOS drops and is not
  back within 10 s, and when Chrome stops the extension's worker: the
  worker keeps the session's id beside its memory, and the next one to
  start lets its tabs go and tells KOS (`restarted`) in its hello.

### Talking to KOS

The side panel's microphone is the one KOS for Mac has
([computer.md](computer.md), Voice): press it to listen and Send to send (a
pause sends too), or hold it and let go; the words so far take the
box's place, the cross drops them, and nothing is sent or acted on before
you finish. With words already in the box, hold Send (or press the wave,
or Command-D, Ctrl-D elsewhere) to dictate more: what is heard joins them
and waits there for Send. Speaking while KOS works this Chrome for the chat pauses its
session and your words hand it back, and "stop", said whole, is Stop.
What is heard while KOS works this Chrome, for any chat, steers the work:
it is sent as your words and says it was heard during a session
(`voice` and `duringSession`), and KOS taints the turn that takes it as it
does with a page's text, so nothing it leads to that reaches outside rides
Auto or a saved yes, until you trust the chat again (/trust).
Words you type while you hold the chat's session ("You have it") hand it
back with them, and so do words said under a press or a hold of the
button. What hands-free hears then is sent and shown, and hands nothing
back: the note under the box says "Heard. Hand back to continue." Stop, heard while the panel shows another chat
than the one KOS works for, still ends that session, and is never posted
to the chat shown.

The extension's settings have **During a session, hear only Stop**, off by
default. On, hands-free takes only Stop while KOS works this Chrome and
says so ("Say Stop, or hold to talk"): anything else it hears then is not
sent, even if the session ends before you pause, the note under the box
says why and the words wait in the box if that is empty (else "Not kept: the
box has text."); the button gives KOS anything
else, from a listening begun afresh. When the session ends hands-free
listens afresh, for anything again.

Words heard are never lost to a later, emptier result of the recognizer's,
and go at your own pause or press, and by nothing else. A recognizer that
ends by itself mid-sentence is started again for the same sentence; a
listening cut off by an error sends nothing, and the words wait in the box
("Interrupted"). Once you have paused or pressed, an error while the last
words settle sends what was heard. A press
waits twenty seconds for a first word before it stops with "Heard
nothing". The hands-free button is there while you dictate.

Hands-free is your switch: on, it stays on until you turn it off (the
cross, or Escape, which keeps the words), show another chat, Chrome
refuses the microphone, or you close the side panel, which is the page
that holds the microphone. Each chat keeps its own draft, and what was
being heard stays in the chat it was said in; finished with a press or a
pause, it goes to that chat, a recording once KOS has turned it to words. The lit microphone mutes it: the
microphone closes, what it was hearing waits in the box ("Not sent:
muted."), and a press opens it again. A Stop leaves it muted. Silence never turns it off, nor Chrome's recognizer
ending by itself, nor a session ending, nor Stop, which only drops what
was being heard, nor KOS's line going down ("KOS is not connected, so
that was not sent."). A recognizer that fails is tried again after 1 s,
2 s, 5 s, then every 10 s, and the box says "Reconnecting…". While it
waits for a word the box is yours to type in ("Listening, or type"). The
KOS icon in the toolbar is badged **MIC** for as long as a panel's
microphone is open.
What was heard goes to KOS marked as heard (`chat.send` with
`"voice": true`), and KOS reads no chat command in it.

**Words not sent wait in the box.** A Stop sends nothing of what was being
heard, under a press too: the words go in the box with "Not sent: stopped."
What hands-free heard while KOS worked this Chrome may be the room's, so it
runs on only from the words of a mute, and where there is other text it
stands on a line of its own, ahead of what you typed. KOS's line going does
the same: "Not sent: KOS is not connected." A recording cut off has no words yet, and
the note says so ("Recording dropped."). From the moment heard words are in
the box until it is empty, what is sent from it goes as heard, whatever you
added or corrected, and a small wave in the box says so ("Heard, not
typed"): no command, no Stop lifted, and `heardAgo` says how long ago each
thing was heard. Emptied, the box is yours again, unless two or more of the
words come back whole in one step (an undo, a paste); one letter typed over all of
them empties it too. Unmuted, hands-free carries on from the words
the mute held: what is heard next follows them, and all of it goes at the
pause. Whatever else is in the box (a Stop's words, words given back, words
you typed on or selected something beside, a mute's after a Stop pressed here) waits for Send, and what is heard
next is a message of its own. Words KOS did not take
come back to one panel, the last they were sent from; that one closed or on
another chat, an open one showing theirs takes them, marked. A turn that
failed keeps its message in the chat and says why, with the chat's name
where another is shown ("Herbs: The model failed."). A KOS that knows messages by
their ids is asked, 12 s after one it said nothing of and 2 s after a line
that was out is back: nothing is said of a message until it answers, and one
it never had, or did not run, comes back ("Whether KOS has a message" in
[computer.md](computer.md)). One that has not shown its chat after 6 s may be
too busy to answer: words it was asked about and said nothing of for 12 s come
back, and sent again untouched each goes under the id it had, so KOS runs it
once, a panel closed in between too; should KOS say meanwhile that one failed,
the panel says why and the words stay, a new message from then on. With a KOS from before ids, words it never says
it took come back after 12 s, the line up. They go to the box of the chat they were said in,
and the panel says "Not sent: kept in" and its title where another is shown (one KOS refused says
why first: "Not run. Kept in Herbs."); that chat gone, to
the box in sight, with what you had typed there since. Several stand in the
order you said them, ahead of what you typed since. Should KOS say after all that it had one, it leaves a box
you have not touched since; one you have keeps it, and the panel says "KOS
took that after all." The rules are KOS for Mac's
(`heardbox.ts` in the kit, Voice.swift).

Three shortcuts, yours to change at `chrome://extensions/shortcuts` (each
shown in Settings, Shortcuts): **Chat with KOS** (suggested Alt+Shift+K),
which opens the side panel; **Stop KOS** (none suggested), which ends the
session or takes the ask down as Stop in the popup does; and **Talk to KOS**
(suggested Alt+Shift+Space), which opens the panel if it is
closed and presses the microphone. Chrome tells an extension when a
shortcut goes down and never when it comes up, so the shortcut is press and
press, not hold; holding is the button's. Pressed on a tab KOS works in, the
shortcut's keys take the tab over as any key of yours does, a lone Shift
included. When the talk command then fires and those keys, within the two
seconds before it, were all you pressed there, that is given back (the
session goes on, or a pause your voice held stays the voice's), and
speaking pauses it as it does from the button. Any other key or a click
among them, and the pause stays yours (`talkchord.ts`).

**What listens.** One of two, and with neither no microphone at all:

- **Your KOS**, the default when it has a speech to text route (Settings,
  Models, Advanced, as `provider:model`, or `KOS_TRANSCRIBE_MODEL`; none is
  set to begin with). The panel records while you talk (Opus, up to two
  minutes), sends the recording down the paired line (`voice.transcribe`),
  and KOS gives it to that one provider and sends back the words, which
  the panel sends as your message. A recording that runs to the two
  minutes stops there and is dropped, sent to no one ("Stopped at the
  limit. Not sent."): a press you forgot gives nobody the room. KOS keeps
  no audio, and its log has only that a recording came, how many
  characters were heard, and why a provider failed (one line, clipped).
  KOS hears thirty recordings in ten minutes at most, counts what the
  provider says each used under Usage as `transcribe`, for the chat the
  panel shows (tokens, or seconds of audio where it bills by those, which
  stay unpriced), and stops asking
  the provider the moment the kill switch is thrown. A
  recording has no words until it is sent, so the box says "Listening…"
  then "Transcribing…", a pause cannot send, and hands-free is not
  offered.
- **Chrome's speech recognition**, where your KOS has no such route or you
  turned it on in Settings, Voice. Where Chrome can hear your language on
  the computer alone it is held to that and nothing is asked. Elsewhere it
  sends your voice to Google, so the first press hears nothing and says so
  over the box, with **Allow**: that turns the setting on, listens, and is
  not asked again until you turn it off. Allow also
  picks Chrome's recognition over your KOS's: a route set in KOS later is
  used once the setting is off again. It shows the words as you say them and offers hands-free (the
  repeat button: it listens again after each thing said, until you turn
  it off or close the panel).

The microphone needs Chrome's leave, and a side panel cannot show Chrome's
prompt: the first press says "Microphone access is off" with **Allow**,
which opens a page of the extension's that asks and closes itself.

## Security model

Everything in [computer.md](computer.md) holds: one-time pairing codes,
both keys proved on every connection, consent on the device, a bounded
session, unattended work off unless allowed. In addition:

- **Only its tabs.** A call names a tab, and the extension refuses any tab
  that is not in the session: ones it opened, and ones the owner handed it.
- **Only what the hands need.** Calls are DevTools protocol commands from a
  fixed list (reading the page, pointer and keys, navigation); everything
  else is refused, the browser-wide domains among them (other tabs, cookies
  of every site, downloads, the browser itself).
- **Not the overlay.** The bar's Take over, Hand back and Stop reach the
  extension from the overlay's own world, and only from the worlds Chrome
  made under its name; KOS may make one world of its own, `kos-hands`, with
  no more reach than the page. Its script runs, and its objects are made
  or reached, only in the page's own worlds and its hands', each one
  Chrome has told the extension it made; any other world, the overlay's
  among them, is refused, and so is one not heard of (a world just made
  is waited for, up to 200 ms).
- **Only the web.** A navigation goes to http, https or a blank page; a
  file, `chrome:` or an extension's page is refused.
- **Asking is the owner's, per KOS.** With Ask before each session off for a
  KOS, the extension tells it (consent `kos`, at hello and at once in a
  `state` frame), and KOS's `chrome.start` goes to the approval queue there
  instead, so a session is always allowed by someone.
- **The owner's pause wins.** It is looked at as a session is asked for,
  after the owner's answer and once more as the session is made, and round
  each read of a page. Only a press in the extension's own pages changes
  it: no call of KOS's, no page, no words heard and no settings change does.
  It is kept on its own in the extension's storage (`pausedHere`): never
  stored or `false` is off, anything else is on. Ending it that cannot be
  stored leaves it on.
- **Hidden sites stay hidden**: refused for opening and for every command
  while a tab is on one, and left out of the tab list and of the events. A
  host is matched as Chrome resolves it (lower case, punycode, one
  trailing dot dropped), and a `blob:` or `filesystem:` address by the
  address inside it. A side panel's read checks the tab again after the
  owner's answer and after the read, and gives nothing of a page that went
  elsewhere meanwhile.
- **What a field holds stays here.** A read of the DOM comes back without
  the browser's own shadow roots, whose text is each field's value, and a
  field a saved secret was filled into is said to hold `(hidden)` in the
  accessibility tree, with the editor inside it left out.
- **A saved secret is the extension's to put in** (Saved secrets, below).
- The keys: the extension's is made in the browser (WebCrypto Ed25519),
  kept in its own storage and never exported.

## Saved secrets

`secrets.fill` works in the owner's Chrome as in KOS's own browser
([secrets.md](secrets.md#the-tools)), with the same ask, grants, policy and
`secret_uses` row (`surface: chrome`, with the device). KOS's hands check
the page first, as they do at home (the ref from the last look, the
document, the page's origin and the field's frame, each frame around it
drawn, the field of the right kind), and mark the field. Then the value
goes in one call, `secret.fill`, the only one that carries one; the
scrubber that cleans every other frame KOS sends a device leaves it be.

The extension checks again, by what Chrome itself says of the tab (its
frame tree and DOM, through the debugger), never the page's word: the page
is on the origin approved and is https or this machine, its document is
the one approved, the field is in the frame approved and that frame is on
the frame origin approved, every frame around it is drawn and in view, no
service worker runs the field's frame or the page, and the field is one
the secret may go into (`fillable`: the right type, drawn, in view, on
top, enabled, writable, not in a form sent by GET). These checks and the
fill run in a world of the extension's own, `kos-secret`, which none of
KOS's commands can reach. The value is set through the native setter and
the events typing raises, on that node; only a page that refuses that is
typed into, and then only while the field has the keyboard before and
after. The field is checked to hold the value without reading it back,
and the answer is `{ filled: true }`. The value is dropped from the call
once read and never logged (the log says `secret.fill: filled`, or
refused and the code); no error holds it.

A payment provider's frame (Stripe, Adyen, Braintree, PayPal) is of
another site, so Chrome runs it in a process of its own, which the tab's
debugging session does not reach. The extension attaches each such frame
as a session of its own (`Target.setAutoAttach`, flattened), the page
first asked only where it is and the Runtime domain turned on only off a
challenge host (Turnstile, reCAPTCHA and the like), as it does to see the
owner's hand there. KOS's hands reach a frame's session by the frame's id
(`frame` on `cdp.send` and `cdp.batch`), with only their readings and
their scripts (DOM reads, their own world, their page-side calls, the
accessibility tree); going places, input, pictures and dialogs are the
tab's, which sends a key or a click on to the frame under it. A frame on a
challenge host is never reached, nor one whose page is on a site the owner
hid, as it is now: checked before and after each command, its origin left
out of `tab.origins`, and painted over whole in pictures. A secret goes into such a frame through
`secret.fill` as into any: by its frame's id and the field's backend node,
which is that frame process's own; the frame's origin is the one its own
session says it committed, and must be the frame origin approved; each
frame element between it and the page is checked drawn and in view in the
session its parent is in; and no service worker may run it.

From then until the tab's document changes, and again whenever a document
a secret was in is come back to (back, forward, a reload, or an address the
document moved to by itself with `pushState`), the extension holds the
tab, whoever's session it is in: KOS's script step (a `Runtime.evaluate`
in the page's console mode or by unique context), every copy, cut,
select-all and paste key (Ctrl or Meta with A, C or X, Ctrl or Meta with
Insert, Shift with Insert or Delete) and every editing command that takes
text out (`copy`, `cut`, `selectAll`, `yank`, and the kill-ring deletes
`deleteToEndOf*`, `deleteToBeginningOf*`, `deleteWord*`), drags, and
typing or any editing command while a filled field has the keyboard (on a
page come back to, where no field is known, any editing command at all)
are refused (`tainted`). The accessibility tree says each filled field
holds `(hidden)`, in a frame of another process's tree too; on a page come
back to, every text box. `tabs.list`
says what each tab is held to (`held`: the document and the addresses), so
a KOS that comes to the tab in a new session holds it in the host too,
and cleans and masks what was filled there.

Pictures change nothing in the page. Masking by restyling (a style
element, an attribute, a CSS highlight) is seen by the page's own script,
which could plant words it guesses at, watch which were masked, and learn
a filled value. So in a world of the extension's own in each frame it
reaches, the boxes that may show a secret are measured
(`packages/browser/src/boxes.ts`): on a held tab every text box, textarea,
editing host and select of every frame; and where KOS sends patterns
through `secret.picture`, in each frame on that pattern's origin, those
boxes and every stretch of text, SVG text and `::before`/`::after` (by the
element's attributes) that echoes one. A child frame's boxes are placed
where its element is drawn; one in another process is measured through
its own session and placed through each frame element between it and the
page, and one no session of the extension's reaches (a challenge's) is
painted over whole. KOS learns every frame's origin, those of other
processes among them, from `tab.origins`, so each frame is sent its own
origin's patterns; an extension from before it is asked the tab's own
frame tree, which leaves those frames out. The page is measured on both sides of a fresh
picture (never a frame Chrome drew before), pictured again if it moved, not
at all if it keeps moving, and the boxes are painted black on the picture
in the worker (`OffscreenCanvas`). KOS sends a value's pattern only to the
frames on the origins it was filled on (the page's and the field's
frame's), and a saved value's only to its own sites' frames. KOS sends a
picture through `secret.picture` whenever there is a value to mask; an
extension from before it shows no picture of such a page. The tab holds
are kept in session storage, so they outlive the worker's sleeps. KOS's
cursor hides its halo for every picture, masked or not (a `data-capture`
attribute on its own element), which tells a page nothing of a secret.

On every tab, held or not, a paste is refused (the `paste` and
`pasteAndMatchStyle` commands, Ctrl or Meta with V, Shift with Insert): it
would hand KOS whatever is on the owner's clipboard. No command reaches a
tab whose page is not a web address (one of Chrome's own, an extension's,
a file), however the tab got there, and a step back or forward to a
history entry that is not one is refused. A node found at a point is
never one inside the browser's own shadow roots, which hold each field's
text (`DOM.getNodeForLocation` with `includeUserAgentShadowDOM` forced
off). The approval of a fill names the device; one that runs while the
session is on another Chrome is refused (`refused:changed`).

Where it differs from KOS's own browser, it fails closed:

- **Service workers.** KOS clears a credential site's workers in its own
  profile; it never clears the owner's site data. So a page a service
  worker runs takes no fill in the owner's Chrome at all (`worker`), a
  site's own worker included; the owner fills that one themselves.
- **Scripts on credential sites.** KOS's script step does not run in the
  owner's Chrome (the extension does not pass on `Runtime.enable`, which
  it needs), so no document there is one a script of KOS's ran in; on a
  held tab the extension refuses it anyway.
- **Refs only.** Aiming by selector or text on a held page is refused by
  KOS's hands in the host, as at home; the extension cannot tell a ref
  from a selector in a command.
- **Copy keys** are refused on the whole held tab, not only on a filled
  field, and a filled field in a frame counts as having the keyboard while
  its frame's focus is on it.
- **What the page says.** A page that echoes a value into its own words
  (its title, a dialog, its text) sends it to KOS as any read of the page
  does; KOS's hands clean it out of everything they hand on, as at home.
- **Challenge frames.** A frame on a challenge host is never reached, so a
  field in one is refused (`unreachable`) and its picture painted over
  whole; the owner fills it.
- **Workers, checked once.** Whether a service worker runs the page is
  checked just before the value goes in. A page that registers one, or
  has one claim it, after that check is not caught, up to when the form is
  sent. The worker would have to be one the site meant to catch its own
  login: no script of KOS's runs in the owner's Chrome, so KOS can leave
  none waiting in a page there, as it could in its own.

What the owner's Chrome holds beyond KOS's reach: KOS's checks cover its
own hands, not everything else in the browser. Other extensions the owner
installed may read any page they have access to, the filled field among
them. The site the secret is for receives it, as it would if the owner
typed it. Chrome's own password and card managers may offer to save what
was filled, and that prompt is the owner's to answer. A crash dump of the
tab's renderer, if the owner sends Chrome's reports, may hold the page's
memory. KOS for Chrome holds the value for the call alone.

## Protocol

The device protocol, version 1, with `app.platform` `"chrome"`,
`permissions` `{ "tabs": true }` and no displays. Two frames are added for a
device whose host may put it to sleep (a service worker): the device sends
`{ "t": "ping" }` every 20 s and KOS answers `{ "t": "pong" }`. Pairing is
sent as `text/plain` (a request a page makes without a preflight), and KOS's
pair route may be read from any origin: the code is the proof. Its hello
carries `build`, from the `build.json` its package build writes beside its
code, and it takes the `update` frame and says `update.state` `reloading`
before it reloads ([computer.md](computer.md#builds-and-updates)).

| Method | Params | Result |
| --- | --- | --- |
| `session.begin` | `session`, `task`, `requester`, `conversation?`, `minutes` | `granted`, `until` |
| `session.end` | `session` | `{}` |
| `tabs.list` | `session` | `tabs [{ id, url, title, handed?, focus?, held? }]` (`focus`: the tab beside the side panel; `held { loader, urls }`: what a saved secret holds the tab to, Saved secrets above) |
| `tabs.open` | `session`, `url?` | `tab` |
| `tabs.close` | `session`, `tab` | `{}` |
| `cdp.send` | `session`, `tab`, `frame?` (a frame of another process, by its id: its own session, reading and hands' scripts only), `method`, `params?` | the command's result |
| `cdp.batch` | `session`, `tab`, `frame?`, `calls [{ method, params? }]` (1 to 100), `parallel?` | `results [{ result } or { error { code, message } }]`: in order, up to the first that fails, or all side by side when `parallel`; each checked as `cdp.send` checks one, as it is sent |
| `secret.fill` | `session`, `tab`, `node` (backend node id, of the frame's process), `frame`, `doc` (the main frame's loader), `origin`, `frameOrigin`, `slot` (`password`, `username`, `card-number`, `card-expiry`, `card-exp-month`, `card-exp-year`, `card-cvc`, `card-name`, `address-*`, `token`, `text`), `value` | `filled: true`; refused with `origin`, `changed`, `field`, `unreachable`, `worker`, `focus`, `paused`, `hidden_site`, `tab` or `no_session`, never with the value |
| `secret.picture` | `session`, `tab`, `masks { <origin>: [pattern] }` (at most 500), `format?`, `quality?`, `maxEdge?` | `data`: the picture, masked (Saved secrets, above) |
| `tab.origins` | `session`, `tab` | `origins`: the web origins of the tab's frames, those of other processes among them, for `secret.picture`'s masks |

A batch is refused as a whole, with nothing after sent, when at any
command in it the owner has taken the tab over (`paused`), the session has
ended (`no_session`) or the tab was taken back (`tab`); a command that goes
to a hidden site, or comes after a navigation to one, is refused on its own
(`hidden_site`). Input a page has not taken within 10 s, stuck or not drawn,
is answered with `cdp`: it was sent once and may still land, so KOS looks
before doing it again; a button or key it put down is let go of. `Page.navigate` answers once its page is in, so what comes
next is checked against where the tab went.

`Page.captureScreenshot` takes one parameter of the extension's own,
`maxEdge`: the picture's longer side, in pixels. A tab's events go to KOS
as `cdp.event` (`tab`, `method`, `params`) only for what the hands listen
for; of the network, only the requests a page's answer waits on (its
documents, scripts and data), with their id, kind, url and when they began
and no headers, and, of only those, by the id alone, that a response began,
each time more of it came, and its end: no status, header, size or byte.
A tab that streams a great deal by fetch sends one small message a piece
while KOS is working in it. Socket messages are not passed
on: a step in the owner's Chrome does not wait on them. Of a frame of
another process's session, only where its frames went
(`Page.frameNavigated`), with `frame` naming it, so KOS's worlds there go
with their documents.

The side panel's calls take no session: they carry the chat, and the page
beside it when the chat asks.

| Method | Params | Result |
| --- | --- | --- |
| `chat.show` | `chat` and `conversation` (the chat shown, or null), `title`, `messages [{ role, text?, line?, mid?, files?, quote? { text, from }, at?, steps? [{ summary, end?, failed?, ms?, frame? }] }]` (a step with no `end` ran; else `end` is `failed`, `denied`, `lapsed` or `not run`, and `failed` goes beside the first for an app from before `end`), `mode { mode, until?, sessions? }` (the chat's mode; `auto`, true in Auto, for a device from before modes), `notice? { text, from?, said?, mid?, waiting? }`, `pictures? { <frame id>: <base64 JPEG> }` (the newest four steps' pictures), `sites? { <frame id>: <host> }` (the page each shows), `takesChat` (true: `chat.send` and `chat.mode` may name their chat; missing from a host that would run the words in whichever is active), `ids` (true: it knows messages by the ids they are sent with; a device sends none to a host that does not say so), `rewind` (true: it takes `chat.rewind` and `chat.unqueue`; from a host that does not say so a device offers neither, and a message's menu is Copy alone), `gone?` (the chat this device showed until now, when it is shown another because that one is not there any more: what waits in its box, words and files, comes to the box in sight; never on a switch or a New chat), `outside?` (true: the chat read text the owner did not write, which its header marks), `running?` (true: a turn runs in the chat, told right after this, so nothing is offered to ask; left out otherwise) | `{}` |
| `chat.status` | `chat` and `conversation` (the chat the turn runs in, learned when it starts, never the one the panel moved to), `since?` (with `taken`: when the turn began, epoch ms, so a panel opened mid-turn keeps its clock), `waiting?` (`consent`: a device asks the owner for this chat's session; `approval`: an approval waits), `held` (the owner has control of its session), `outside?` (true: the chat read text the owner did not write; on every status while it is so, and one is sent as the owner trusts it again), `said?` (the owner's words the turn is for), `mid?` (their id, to the device that sent them), `taken?` (KOS has those words, said at once; ones said elsewhere are drawn on their way), `story?` (the turn told from its start: its steps so far, `› ` before each, ` (done)` after one that finished and ` (failed)` after one that failed, ` · denied (done)`, ` · lapsed (done)` or ` · not run (done)` after one that never ran, ` · waiting on you` after one its ask holds, and what KOS says between them, from its first words; empty before it has said or done anything; null when done, sent after the `chat.show` that holds its reply; the sentence `QUEUED_STORY` for words that wait behind a running turn, which this panel and the device apps say as "Queued" under them), `from?` (whose words the story is, when not KOS's own: a blob asked by name), `keep?` and `more?` (the same story in pieces, to a device whose hello says `story`: it keeps the first `keep` characters, Unicode code points, of the one it has and puts `more` after them), `error?`, `gone?` (with `error`: the chat the words named is not this surface's, or no longer there; they are given back and ran nowhere, though `taken` was said before, and with `unread` where they were edited as they waited; a `chat.show` of a chat that is there comes first, and the words, with what waits in the gone chat's box, go in the box in sight), `frame? { id, image, mediaType, site? }` (what a step just saw, with `said`, sent on its own to every device of the kind; a device never draws one whose `site` is on its hidden list) | `{}` |
| `chat.ask` | `chat`, `approval { id, tool, title?, summary?, args?, mechanics?, steps?, blocks?, place?, post?, said?, why?, reason?, notice?, warns?, detail?, after?, detached?, secret?, always?, alwaysTip?, alwaysNote?, asker?, tooLong?, expiresAt?, whole?, openFirst?, must?, barred?, buttonNote?, answer?, refused? }` (`refused`, why KOS did not take the last yes to it; the ask as `approvalOf` lays it out, all of it drawn by the panel's card: `title`, what a yes does; `blocks`, what the title cannot hold, each `{ label, text, size?, hidden?, code? }`, drawn in place of `post`, and sent only to a device whose hello says `"blocks": 1`: any other is sent them as lines of `steps`, under a title that says all it can; `notice`, why it asks, on a warning's tint with `warns`; `after`, what the turn had read; `detached`, that no turn waits on it; `summary`: the action in words with its ids named, as the Inbox titles it; `must`, the lines the card must show, in order; `barred`, why no key approves it, null where one may; `whole`: the ask whole in a few short lines, for a row or a menu that draws them all to approve from, [Push](computer.md#push); `openFirst`: true, for an app from before `whole`; `expiresAt`: when it lapses unanswered, epoch ms) | `{}` |
| `chat.settled` | `approval`, `outcome` (`approved`, `denied`, `expired`) | `{}` |
| `chat.standing` | `asked [mid]`, `standings { <mid>: { standing, chat?, why? } }`: how messages this device sent stand, after a `chat.standing` or a `chat.send` of one KOS has. One asked about and left out never reached KOS | `{}` |
| `chat.unqueued` | `chat`, `mid`, `taken`, and `text?` (its words as they stood) or `standing` (how it stands): sent for `chat.unqueue` | `{}` |
| `chat.chats` | `chats [{ id, title, updatedAt }]`, `current`; sent for `chat.list`, and unasked when one of the panel's chats gets a new title (with a `chat.show` too when it is the chat shown); `current` is the chat that device shows | `{}` |
| `chat.models` | `current`, `choices`, `fixed?` (an engine that chooses its own), `error?` | `{}` |
| `chat.mentions` | `q`, `mentions [{ kind, id, label, hint? }]` | `{}` |
| `chat.voice` | `transcribe` (whether KOS has a speech to text route, set and ready); sent for `voice.ask` | `{}` |
| `chat.heard` | `call`, and `text` (the words) or `error` (why there are none, in KOS's words, never the provider's); sent for `voice.transcribe` | `{}` |
| `page.read` | `conversation` | `url`, `title`, `selection`, `text` |

The KOS for Mac chat window takes the same calls and sends the same
events, but reads no page ([computer.md](computer.md), the chat window).

A message's `role` is `you`, `kos`, `note`, or `steps` with `steps [{
summary, end?, failed?, ms?, frame? }]`. `at` is when a `you`, `kos` or `note` line was
written to the chat, epoch milliseconds; a line kept before lines kept their
time has none, and a device shows no time for it rather than a guessed one.
A step that did not simply run has `end` (`failed`, `denied`, `lapsed` or
`not run`), and `failed` beside every one of them: an app from before `end`
reads that alone and says "Failed", never that it ran. Every status carries the chat's `waiting` and `held`
as they stand, and a status without them clears them; one with none of
`said`, `taken`, `story`, `error` or `frame` says the state alone, and is
sent whenever it changes. A device draws no status or ask whose `chat` is
not the chat it shows.

A reply is told as it is said, to the device that asked and every other of
its kind, from its first words: only an end that may be the start of a stored
secret waits for what follows it, a few characters of ordinary words
([secrets.md](secrets.md)). A device whose hello says `"story": 1` is sent
`keep` and `more`, at most five times a second and a step without waiting:
a long reply costs its own words once, and arrives whole. The first piece of
a turn is a `story`, and so is the next after a `chat.show`, a `chat.open` or
a call that failed, since KOS no longer knows what the device has; a `more`
for a story the device does not have, or with less of it than `keep`, is left
out. A device that says no `story` is sent the whole story each time, every
1.2 seconds at most, and after 16,000 characters only its end, after a "…".
A KOS from before sends `story` alone, which every device reads. A piece
that the line's own scrubbing would change alone is sent as the whole.

A blob asked by name ("@scout what is new") answers from its own thread: its
story carries `from`, its name, drawn over it, and goes when the `notice`
with the same `said` brings the finished answer. A device that says no
`story` is told none of it, since it would draw it as KOS's own words, and
waits for the notice.

On a chat engine that streams, the Anthropic API included, Discord's story
and the thread mirrors too show the words between a turn's steps, and the
answer as it comes, once the turn has taken a step; trimmed to its steps when
the answer lands. A reply with no step is one message there, as before.

A turn that carries on in a fresh query (its pictures full) tells
`› Looking again` as a step, done at its next one. A device's foot says
"Working" while a step runs or KOS is saying something after its steps, and
"Thinking" otherwise; the steps' chip says which step. While a turn runs, `chat.show` leaves out the
steps it has written to the chat so far, which its story tells; a story whose
words that chat shows answered is let go, whatever waits behind it, so the
finished reply takes the live one's place; a notice
that marks a wait on the owner or words the turn heard (`waiting`) does not
answer the turn, and a device keeps its story and pictures through it. A
panel opened mid-turn is told the story, then each of the newest four steps'
pictures as `frame` statuses.

`session.begin` answers as on a Mac. Granted in the panel with the site's
steps unasked, it says `auto { site }`, the host of the tab beside it:
KOS's approvals then let that session's steps on that site through without
asking, as Auto does for the chat, and the strict tools still ask. Not
granted, `reason` is `unanswered` (the owner's wait ran out, or the panel
closed) or `withdrawn` (KOS sent `session.end` for the ask, or Stop was
pressed in the panel); none is a no. `page.read` is refused with `no_panel` unless a panel
on that KOS shows that chat, `url` off the web and `hidden_site`; without
the grant to read pages it asks in the panel and waits up to the owner's
wait, then reads or answers `permission`. KOS refuses it itself under the
kill switch.

Events, besides `session.paused`, `session.resumed` and `session.ended`
(reason `owner`, `expired`, `idle`, `detached`, `host` or `restarted`):

| Event | Data |
| --- | --- |
| `cdp.event` | `session`, `tab`, `frame?` (a frame of another process, for its own session's events), `method`, `params` |
| `tab.closed` | `session`, `tab` |
| `tab.handed` | `tab`, `url`, `title`, `focus?` (sent outside a session too; `focus` when the owner spoke from the side panel beside it) |
| `chat.open` | `{}`: a panel opened on this KOS, and asks to be shown the chat |
| `chat.send` | `text`: the owner's words in the panel; `mid?`: a random id the device made for this message (never a counter; 8 to 80 letters, digits, `-` or `_`), kept under the device: KOS runs an id once, and answers a second send with `chat.standing`; other words, files or another chat by an id it has are given back, and a retry names the same `files`; `again? true`: the owner sent it again themselves, so one that stands `notrun` runs; `chat.status`, `chat.show`'s messages and words given back carry it as `mid`, to the device that sent it only; `chat`: the chat they are for, which must be one of this surface's own, or null for one the device has no id of yet: what its own newest `/new` makes, or the first. `/new` itself is taken whatever chat it names. Read as the message arrives; refused with a `chat.status` that says `gone`, never run in the chat shown instead. Missing, from an older app, the chat that device shows; `beside?`: the tab they were said beside, `{ kind: "page", url, title }`, `{ kind: "hidden" }`, `{ kind: "other" }` (not a web page) or `{ kind: "paused" }` (KOS is paused in this Chrome: nothing of the tab), told to that turn (and taken into a running one with the words) and not kept; `quote? { text, from }`: what they selected on that page and its address, kept with the message, and sent as it was with a message given back or taken out of the queue; `files? [id]`: files sent ahead with `chat.attach`, to go with the words ([computer.md](computer.md), A phone); `voice? true`: the words were heard by the microphone, so KOS reads no chat command in them and keeps the mark with the message; `duringSession? true`: heard while KOS worked this Chrome; `heardAgo? [ms]`: sent by hand from a box holding heard words, how long ago each was heard |
| `chat.rewind` | One of the owner's messages said again (Said again, below): `chat`; `line`, `at` and `seen?`, the message's `line`, `at` and `mid` as `chat.show` gave them; `text?`, the owner's words in its place, or, left out, its own again; `new? true`: in a copy of the chat; `mid`, a fresh id, as `chat.send` has one; `again?`, `beside?`, `voice?`, `duringSession?` and `heardAgo?` as `chat.send` has them |
| `chat.unqueue` | `chat`, `mid`: the owner takes back a message this device sent that waits or is still on its way (`chat.unqueued` answers) |
| `chat.standing` | `mids`: how do these messages of this device's stand (at most 50)? Answered with a `chat.standing` call |
| `chat.attach` | `id`, `name`, `mediaType`, `part`, `parts`, `data`: one part of a file's base64, ahead of the `chat.send` that names it |
| `chat.stop` | `chat?`: the owner pressed Stop for that chat, or the one shown; `waited?`: how many ms ago it was pressed, when it waited on the way (KOS ignores it when the chat's running turn began after the press): its turn stops, its sessions end on every device, an ask for one is withdrawn, and the rest of the turn asks for none |
| `chat.decide` | `approval`, `approved`, `keyed?` (a yes given by a key: judged again, and asked again if KOS does not take it), `from?` (where the yes was given: `card`, or `row`, `menu` or `push` off it, [computer.md](computer.md)): taken only for an ask this panel was shown (`chat.ask`) for the chat it shows now, and never from KOS's cloud browser, whose panel events KOS ignores |
| `chat.trust` | `chat`: the owner pressed Trust this chat again, for that chat, named as `chat.send` names it. No words of theirs: nothing is written to the chat, and a Stop pressed there still holds |
| `chat.list` | `{}`: asks for `chat.chats` |
| `chat.switch` | `conversation`: the panel continues that chat, and is shown it; a session the chat it left holds ends, once a turn running there ends |
| `chat.models` | `{}`: asks for `chat.models` |
| `chat.model` | `model`: KOS answers with it from now on, as the dashboard's picker sets it |
| `chat.mentions` | `q`, `kind?`: asks what an @ can name |
| `voice.ask` | `{}`: asks for `chat.voice`, which says no under the kill switch |
| `voice.transcribe` | `call` (a number the answer repeats), `audio` (base64, at most 4 MiB decoded), `type` (its media type): a recording of the owner talking, one at a time for a device, given to KOS's speech to text route and kept nowhere; refused while KOS is halted, before any provider is asked, and past thirty in ten minutes; one in flight when the kill switch is thrown is abandoned. The words come back as `chat.heard` and start no turn: the panel sends them as `chat.send`, as it does typed ones |
| `chat.mode` | `mode` (`ask` or `auto`), `until?` (epoch ms, or `task`: until the chat's running or next turn ends), `sessions?` (true: Auto also starts sessions a device leaves to KOS's approvals): sets the mode of `chat`, named as `chat.send` names it, or of the one shown, made now if there is none yet; a chat that is not this surface's is refused by showing the panel its own again; anything else is ignored |
| `chat.auto` | `on`: a device from before modes; ignored, since Auto now covers far more than that switch did |

### Said again

`chat.rewind` puts one of the owner's messages in the chat again, with other
words or its own, and what followed it goes; with `new` the chat stays whole
and a copy of it, up to that message, takes the words, other ones or, with no
`text`, its own, and runs them. A message heard over a device at work keeps
that mark however it is said again. What the message
carried (pictures, files, a quote) goes with it, from KOS's own copy. The
words are words: `/new` said so starts no chat. What may be offered where is
the table every app draws from (`menu` in `chatpieces.json`).

A `you` line of `chat.show` has a `line`, KOS's own count, when it may be
named: not a guest's, not one another chat passed on, not one from before
lines kept their time. A device draws the end of a long chat and could not
count. A number alone names nothing: `at`, or `seen`, says which message the
owner saw there, and KOS refuses one that is another by now. An event
without a `chat`, a `line`, one of those two and a `mid` is let go.

It is a message like any, by its `mid`: sent twice it runs once and is
answered with `chat.standing`, after a restart too, and its `chat.status`,
its `standing` and its line carry the new id. In order:

- **In place.** `chat.status` with `taken`; `chat.show` once the new words
  stand in the chat, with their `mid`, to every device that shows it; then
  the turn as any other. None is sent with the old words gone and the new
  ones nowhere.
- **In a copy.** `chat.status` with `taken`, still about the chat it was
  asked in; then, to that device, `chat.show` of the copy with the words in
  it, and the turn, all about the copy. If the owner has moved the device to
  a third chat by then it stays there, and only `chat.chats` tells of the
  copy.
- **Refused**, with nothing cut and no copy left: the chat works, waits on
  a decision, has a message waiting, has changed, is gone, or KOS is halted
  (that one refuses a copy too; the others do not); or the turn was stopped
  or failed before the new words stood in the chat, which until then is as it
  was for every reader. `chat.show` as the chat
  stands, or, that one gone, of the chat the device goes to, then `chat.status` with `error`, KOS's words for the owner, and
  `mid`. With `text`, they are words given back: `said` and `back` as for
  `chat.send`. Without, no `said`: the words never left the chat. It stands
  `notrun`.

`chat.unqueue` takes back a message that waits behind a turn. `taken` true:
it will not run, and its words are in `text`; without
`text` it was taken back already, or had not come that far, and the
device has the words itself: one that comes after it was taken back is
answered with `chat.standing`, `dropped`. False: KOS has begun on it, or
files came with it, and nothing moves. Its turn's story ends without a word.

### The chat's mode

Every chat is in one of two modes, set from any surface's message box (its one
menu, where the model is chosen too; no key changes it) and kept
per chat on KOS, which alone decides what it lets through:

- **Ask**, the default: a risky step asks the owner, as it always has.
- **Auto**: a risky step of a turn begun from the owner's own words in
  that chat runs without asking, in KOS's own browser, the owner's Chrome
  and Mac within a session, and everywhere else. Each is kept in the
  Inbox's decided list and the audit log as approved by `auto mode`, never
  by the owner, the model is told it went ahead under Auto, so it says so,
  and an answer on Discord, SMS or iMessage starts with `(Auto)`.

Auto never covers, whatever the chat is set to (`autoCovers` in
`kernel/guarded.ts`, and the rules in `risk/beyondauto.ts`):

- what KOS refuses, Stop and the kill switch, which also sets every chat
  back to Ask;
- a call that places a secret, and a tool marked `asksAlways`;
- purchases and payments: an MCP tool named for paying (pay, purchase,
  checkout, charge, buy, order, transfer, send_money, refund, donate,
  subscribe), and a browser step whose tab or target address is a checkout
  or payment path, or whose page has a card field (`autocomplete` `cc-*`)
  or reads as a checkout (checkout, place order, buy now, pay now, payment),
  KOS's own browser steps and an MCP server's alike (`mcpBrowserStep`);
- a shell line unless every program in it is on a short list of reading,
  building and testing programs, called plainly (by name, not by a path;
  with no assignment before it but CI, NODE_ENV, FORCE_COLOR, NO_COLOR, TZ,
  LANG, LC_* or DEBUG), writing no file that is there outside scratch,
  and pointing no build, output or program it runs outside the workspace
  (`~` and `$HOME` are the workspace root) (`risk/shellauto.ts`). The list is not the boundary, the jail is: a line
  Auto lets through writes only where an approved one would (its home's
  folders, scratch, its own temp and caches), reaches this machine's
  loopback and nothing past it (a test server it starts, never KOS's
  ports), is sealed as a read-only line is (no signal to another process,
  no app opened, no Apple Event, no preference written, only a few mach
  services), and runs git held as a run nobody approved (`gitHoldEnv`: no
  hooks, no transport, no lazy fetch, and every program-naming setting
  pinned), so `git fetch`, `pull`, `clone` and installs ask, saying they
  need the network. In the container no shell line is
  covered: the container is the jail there, and what narrows a command in
  it (docs/security.md) does not hold the network or KOS's ports. The same
  goes for `python.run` wherever the macOS jail does not hold it.
  An Auto line also writes no repository's config, hooks, info, modules or
  worktrees, no `.git` file and no git global config under the workspace
  (`GIT_CONTROL_WRITES`, `gitGlobalConfig`), nothing of `.kos` but its temp
  and caches, and no `.env`; and it reads none of KOS's settings or a
  `.env`. `git add` and `git commit` still work;
- deleting for good: `files.rm` of a whole folder, `files.mv` onto a file
  that is there; a shell line with
  `rm -r`, a forced push, `git reset --hard`, `git clean`, `dd`, `mkfs`,
  a recursive `chmod` or `chown`, or a `>` onto an existing file outside
  scratch; `systems.project_delete`, `chats.delete`, `blobs.remove`,
  `daemons.remove`, `discord.prune`; an http DELETE; an MCP tool named for
  deleting, cancelling or revoking;
- a write into another project's or a blob's folder, or a project's
  command asking to write the whole workspace (the reach rule's
  `beyondAuto`, `tools/home.ts`);
- an MCP tool named for sending or publishing (send, post, message, email,
  mail, reply, publish, tweet, comment, invite, share), and an `http.fetch`
  with a body or a method past GET and HEAD to a host off the owner's list;
- a message to anyone but the owner (`notify` to a channel or a user) and
  opening a place to others (`discord.audience` past the owner,
  `discord.access`);
- changing KOS itself or what runs without the owner: `skills.commit`,
  `skills.promote`, `modules.instantiate`, `modules.create`,
  `modules.promote`, `daemons.create`, `daemons.start`, `sites.create`,
  `cron.schedule`, `builds.run` (a coding agent that runs on its own);
- speaking in public on the server: `discord.react`, `discord.role`;
- `browser.eval` and `browser.handoff`;
- on a computer that indexes its screen, a step that acts on a control
  named for sending, posting, deleting or paying, a submit or a Return on
  a form with payment fields, Command-Return, and Command-Delete outside a
  text field, judged from the element and not the model's words
  ([computer.md](computer.md#held-in-auto));
- typing on a computer after it reported a password field, until a click
  or key there goes through;
- any turn but the owner's own words in that chat: a schedule's run, a
  guest's words, a dispatch, a handoff, an aside or a resumed approval.

An ask raised in a chat set to Auto for one of these says so on every
card: its reason reads "asked though the chat is in Auto: ...", after the
tool's own reason where it asks in every mode, and it
carries `beyondAuto`, so no surface offers Always for it and the card's
note says Auto never covers it.

Starting a session is covered only with `sessions`, and only on a device
that leaves its sessions to KOS's approvals (consent `kos`): a device that
asks on itself still asks there, since consent lives on the device and
nothing KOS sends changes that. A device's time limits and idle limit still
apply. A step on a Mac's screen under Auto is judged risky, so Auto's yes to
it is kept like any other.

Auto lasts until turned off, until its `until` passes, or, with `until`
`task`, until the chat's running or next turn ends. Every `chat.show`
carries the mode as it stands, and each device of a chat is shown it again
when it changes elsewhere.

Error codes beyond the device protocol's: `tab` (not a tab of the session),
`method` (not on the list), `url` (not the web), `hidden_site` (the owner
hid it), `tainted` (the tab holds a saved secret), and a fill's own
(`secret.fill`). A tab on a hidden site is listed as `{ id, url: "", title: "Hidden
from KOS", hidden: true }`. Unpairing sends `{ "t": "unpair" }` first, as
KOS for Mac does.
