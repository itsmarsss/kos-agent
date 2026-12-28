# KOS for Mac

The menu bar app that lets KOS see and use this Mac, only in sessions you
allow, with a glowing border, KOS's own cursor and a Stop button on screen the
whole time. It dials out to KOS; nothing listens on this Mac. The protocol and
the security model are in [docs/computer.md](../../docs/computer.md).

## Build and install

Needs macOS 14 or later and the Xcode Command Line Tools. With KOS's
packages built (`pnpm build` at the root) each build is stamped with its
build id (docs/computer.md, Builds and updates); without them it is built
unstamped, which KOS reads as a build it does not know.

```sh
./scripts/bundle.sh            # builds build/KOS for Mac.app
./scripts/bundle.sh --install  # and swaps it into ~/Applications, quitting and reopening the running one
./scripts/test.sh              # the protocol, session and input rules, and every window drawn
```

`--install` (`scripts/install.sh`) copies the new app in beside the old,
quits the running copy with a SIGTERM, which the app takes as Quit, and
renames the new one into place, so a stop at any point leaves an app
installed; one that does not quit within ten seconds is left as it is, and
the script fails saying so. It asks macOS for nothing when KOS runs it. KOS does, on
this Mac, when it has a newer build than the one running here and the app is
idle, as long as your signing key (below) is set up; until it is, the window
says an update is ready and how to set the key up, and Settings, Devices in
KOS offers Update anyway.

A second copy, to try a branch beside the app you use:

```sh
KOS_DEVICE_VARIANT=Test ./scripts/bundle.sh   # builds build/KOS for Mac Test.app
```

It has its own bundle identifier (`com.itsmarsss.kos-device.test`), so its
own settings and its own rows under Privacy & Security; its own Keychain
service ("KOS Device Test"), so its own pairings, vault key and grants; and
its own link scheme, so a pairing link never opens it: paste the link into
its window. It is always signed ad hoc and `--install` refuses it. With
`KOS_DEVICE_OUT=build-2` it is built into that folder instead, so a copy
running from `build/` is left whole. ⌥⌘K is one per Mac, so whichever copy
opened first has it.

`scripts/test.sh` is `swift test`, pointed at the Testing framework when only
the Command Line Tools are installed. With `KOS_SNAPSHOT_DIR` set, each window
state is also written there as a PNG.

Open `~/Applications/KOS for Mac.app`. It lives in the menu bar; its one
window (Open KOS for Mac in the menu) holds the pairing, the permissions and
your rules for this Mac.

## Pair

1. In KOS: Settings, Devices, Add a device.
2. Open the link it shows on this Mac, or paste it (or the address and code)
   into the window. Check the address is your KOS and press Pair.

KOS must be reachable over https, a Tailscale address, or on this Mac itself
(`http://127.0.0.1:4317`). Plain http anywhere else is refused.

A Mac can be paired with more than one KOS, say one at home and one at work:
Add a KOS in the window pairs another the same way. Each KOS has its own card,
its own line, its own keys and its own Ask before each session, in the card's
menu (⋯) with Dashboard, Change address, Disconnect and Unpair. The Mac has one
screen, so one session runs at a time: while one KOS has it, another that asks
hears the Mac is busy, and only the KOS that owns a session can act in it or
end it. Pairing again with a KOS already here replaces that pairing, and
keeps its Ask before each session only where that KOS's key is the same. A KOS that
is served somewhere else now needs no new pairing: Change address in its menu,
taken once the KOS there proves it is the one paired with.

## Chat with KOS

⌥⌘K (or another key you set in Settings, Shortcuts), or Chat with KOS in the
menu, opens a small window over whatever app
you are in: the chat the Chrome side panel has, on the Mac. Drag it anywhere
by its background; it opens where you left it, stays over your apps and
never takes the front from them, so the app you were in is what KOS takes
"this" to mean. Its chip under the box says which app that is (an app you
hid from KOS is named only as hidden). To look at that app or work in it,
KOS asks for a session on this Mac as it always does. Your words, KOS's
answer, the steps a turn took, approvals to decide, your other chats from
the name at the top, the model and Ask or Auto are all there. With several
KOS paired, the name at the very top chooses which one you talk to.

## Permissions

The app asks for two, in System Settings, Privacy & Security:

- **Screen Recording**, to show KOS the screen.
- **Accessibility**, to move the pointer and type, to notice when you take over,
  and to read the window in front in words (its buttons, fields and labels)
  so KOS can press a control by name instead of guessing a point.

The window shows both, and Grant opens the right switch.

The first time you talk to KOS, macOS also asks for **Microphone** and
**Speech Recognition**. Your words are turned to text on the Mac; KOS is
sent the text, never the audio. If this Mac cannot recognise your language
itself, the microphone says so and stays off until you turn on Online
speech recognition in Settings, Voice.

Signed ad hoc (the default), macOS ties these grants, and the app's keychain
access, to this exact build: after a rebuild the old build's row still shows
in System Settings, switched on, and does nothing for the new one. Press
Grant in the window: it clears this app's old row and macOS asks again.
Screen Recording applies once the app starts again; the window offers
Restart.

This is a cost of building from source, not of the app. A release signed with
an Apple Developer ID would carry the same identity from one update to the
next, so its grants would carry over with nothing to set up; there is no such
release yet. Until there is, if you rebuild often, give your builds a signing
key of your own, once:

```sh
./scripts/signing.sh setup   # asks for a PIN of your choosing, twice
```

Every build is then the same app to macOS. A build asks for the PIN, not your
login password, and then macOS asks for the permissions one last time. The
key lives in a keychain of its own, locked by that PIN, so nothing running as
you can sign code with it and inherit the grants; it locks again after five
minutes and when the Mac sleeps. `./scripts/signing.sh remove` goes back to ad
hoc.

## While KOS has the Mac

- Every session is allowed here first, unless you turn off Ask before each
  session in that KOS's menu; then that KOS's approval queue decides instead.
- Click or type and KOS pauses. Resume or Stop from the bar at the top of the
  screen, or from the menu. Settings, What pauses KOS sets how much it takes:
  any move, a real move, or only clicks and keys (the default).
- Talk to it instead of typing: the microphone in the chat window, or hold
  the talk shortcut (⌃ Space unless something else has it; Settings, Shortcuts)
  in any app and let go to send. Speaking pauses KOS and your words hand
  the Mac back; "stop" stops it, and so does Escape twice. Hands-free
  stays on until you turn it off, the Mac locks or sleeps, or you pause
  KOS on this Mac. What it hears while KOS works the Mac steers the work,
  and KOS asks before anything those words lead to that it would hold;
  Settings, Voice, During a session, hear only Stop narrows it to "stop".
  The menu bar icon is a microphone for as long as it is on.
- Mute with the microphone button on the bar or in the chat window, Mute in
  the menu, or ⌃⌥⌘M in any app; the same unmutes. Muted, the microphone is
  off and KOS works on. What was half said is not sent: it waits in the box.
  It stays muted when a session ends by itself; your Stop, or the Mac
  locking or sleeping, ends the listening and the mute.
- A message sent while KOS works, typed or spoken, steers it at its next
  step. Typed while you have control, or said under the button or the talk
  key, it also hands the Mac back; what hands-free hears then is sent, and
  the Mac stays yours until you hand it back.
- Password fields are never typed into and never read. Apps under Hidden from
  KOS are left out of what KOS sees, in pictures and in words, and cannot be
  clicked or typed in; password managers are there from the start.
- A session ends at its time limit, after the idle limit, on Stop, on Quit,
  or the moment the line to the KOS that owns it drops.

## The clipboard

- Send Clipboard to KOS, in the menu or at the top of the chat window, sends
  what you copied as your message: its text, or a picture.
- KOS asks before it reads your clipboard itself, every time, with the start
  of it on the card.
- Neither reads past a password manager's copy, or anything else marked
  concealed, transient or auto-generated (docs/computer.md, The clipboard).

## Settings

Behind the gear, kept on this Mac, and nothing KOS sends can change them:

- Sessions: the longest one, how long the prompt waits for an answer, and the
  idle limit.
- Always allowed: what you said KOS may use without asking, each to take back;
  there once there is any.
- While KOS works: what pauses it, and whether its pointer shows each move or
  gets there quickly.
- Shortcuts: the key held to talk, the chat window's, and one that stops KOS
  (none until you set it).
- Voice: whether Apple may turn your voice to words online where this Mac
  cannot itself, and whether hands-free hears only Stop during a session
  (off: what you say steers the work).
- Appearance: the theme, as the dashboard is (the default), light, dark or
  macOS's own.
- App: connect when it opens, sounds when KOS asks and when a session starts
  or ends, and the time left beside the menu bar icon.
- Diagnostics: Copy log puts this run's log on the clipboard to send.
- Only on this Mac: open at login.

Pause KOS on this Mac is on the window itself, with what is hidden from KOS.

## Log

KOS for Mac writes each line's dialling, proofs, drops and redials, each
pairing read, kept or failed (with why, never its code nor what the other end said), and each session asked, allowed, paused and ended, to
the system log. Tasks are kept private. Spelled out as `/usr/bin/log`, since in
zsh a bare `log` is a builtin of the shell's own:

```sh
/usr/bin/log show --predicate 'subsystem == "com.itsmarsss.kos-device"' --last 1h
```

### Reading the voice log

The microphone writes its own lines under the category `voice`: one at each
change of state, with reasons and counts and never a word that was heard.
When the microphone "hears nothing", turns off, or does not send, this says
which of them happened and why:

```sh
/usr/bin/log show --predicate 'subsystem == "com.itsmarsss.kos-device" AND category == "voice"' --last 10m
/usr/bin/log stream --predicate 'subsystem == "com.itsmarsss.kos-device" AND category == "voice"'
```

| Line | It means |
| --- | --- |
| `handsFree on reason=owner`, `handsFree off reason=…` | Hands-free turned on, or off and why: `owner`, `locked or asleep: …`, `paused on this Mac`, `owner, the menu bar panel`, `stop` (while muted), `denied`, `unavailable`, `noStart`. |
| `began way=pressed|held|open` | A listening began: a press, the key held, or hands-free. |
| `recognizer locale=… onDevice=… available=…` | The recognizer made at the first listen, and whether it can work on this Mac. |
| `audio rate=… channels=… onDevice=…` | The microphone as it was tapped. A rate or channel count of 0 is no input (another app has it). |
| `listening` | The recognizer started. Without it after `began`, access was refused or it could not start (`ended route=denied|unavailable|noStart`). |
| `heard chars=N kept=N final=…` | The first words of a thing said, and its last result: what that result held, and what is kept. `chars=0 kept=12 final=true` is an empty last result that lost nothing. |
| `recognizer error domain=… code=… quiet=… hadResult=…` | Apple's error as it came. `quiet=true` is its own ordinary end (silence, its time limit). |
| `ended route=…  chars=N [segments=N]` | How the thing said ended: `final`, `error`, `timeout` (no last result came), `noStart` (a held key's recognizer would not start again), `cancel reason=…`, `silence` (a press nobody spoke into for twenty seconds). `segments` above 1 is the recognizer starting over mid-sentence, or being started again under a held key: joined, not lost. |
| `sent chars=N duringSession=… byHand=…` | The words went to KOS. `byHand=false` is hands-free, which hands no paused session back. |
| `dropped reason=working|stopped|muted|tookOver chars=N`, `kept chars=N inBox=…` | Not sent on purpose, and whether the words were put in the box. |
| `restart afterMs=N [failures=N] [way=…]` | It listens again after that wait: the recognizer ended by itself, or failed and is being tried again. |
| `muted chars=N`, `unmuted` | The owner muted the microphone, with how much was half heard, or unmuted it. |
| `session live`, `session over` | KOS began or stopped working this Mac. |

