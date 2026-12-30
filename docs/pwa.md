# KOS on a phone's Home Screen

The dashboard installs as an app on an iPhone or an Android phone: its own
icon, full screen, edge to edge in KOS's colours, and KOS's notifications
on the lock screen. It is the same dashboard, served by KOS; nothing is
built or signed for the phone, and no Apple developer account is needed.

It needs KOS over https, as `tailscale serve` gives it on a VM (setup.md,
5d): a service worker and web push run only in a secure context. On this
machine `http://localhost:4317` counts as secure too, for trying it out.

## Installing

Settings, Devices, **KOS on this phone** says what to do on the phone in
hand:

- **iPhone or iPad (Safari):** Share, then Add to Home Screen, then Add.
  Open KOS from its icon from then on: notifications work only there.
- **Android (Chrome):** Settings offers **Install** where Chrome does;
  otherwise the menu (⋮), Add to Home screen, Install.

Sign in once in the installed app, with **Remember this browser** ticked.
A Home Screen app keeps its own storage, apart from Safari's, and iOS may
drop a tab's session storage when it closes the app: the remembered
browser's cookie is what keeps it signed in (security.md, Remembered
browsers). Without it the app asks for the dashboard token each time it is
opened afresh.

## What the app is made of

All built by `pnpm build` (`packages/ui/scripts/pwa.mjs`, after Vite):

| File | What |
| --- | --- |
| `manifest.webmanifest` | name KOS, `start_url` `/#/chats`, scope `/`, `display: standalone`, KOS's dark background as its colours, the icons. Served as `application/manifest+json`. |
| `icons/` | KOS's face on the dark tile, drawn from the face the dashboard animates: 192 and 512 (`any`), 512 `maskable` (the face inside the safe circle), and Apple's 180 px `apple-touch-icon.png`. |
| `sw.js` | the service worker, at the root so its scope is the dashboard, `no-cache` so a new KOS's is found at once. |
| `offline.html` | "KOS can't be reached": shown in place of the browser's error when the phone can't get to KOS (Tailscale off, no signal), with Try again; it reloads on its own once the phone is back online. |

`index.html` carries `viewport-fit=cover`, `apple-mobile-web-app-capable`,
the translucent status bar, and a `theme-color` the page keeps to
what covers its top (`topstrip.ts`; docs/design.md, The top strip); a Safari
tab's bar is Safari's own to colour. The page is drawn under the status bar, the
Dynamic Island and the home indicator; `touch.css` keeps the phone bar, the
drawer, the composer and every page clear of the top and sides by the
safe-area insets (the foot keeps none: `--safe-bottom` is 0, the home
indicator drawn over what ends there), and fills the status bar's strip
with the page's background.

An app on an iPhone's Home Screen keeps **one entry in the browser's
history** (`keepOneEntry`, kit's `onehistory.ts`, started by `main.tsx`
before `startHistory`). iOS slides the whole page away for a finger that
comes in from either edge, but only where the browser has an entry before
or after the one shown, so KOS leaves it none: every address and overlay is
put in the one entry's place, and the entries round it are KOS's own, kept
in `sessionStorage` so a reload keeps them, a hundred at most. It stands
under `window.history`: Back, Forward, their events and their order are a
browser's, and nothing above it knows. In a tab and on a desk it never starts.

- An address is gone to by `goTo`, never by writing `location.hash`, which
  is an entry the browser makes itself (`addresses.test.ts`). A pressed link
  to `#/…` is taken; one that asks for another window or a download is not.
- A page opened at another address in the same window (a notification) comes
  after the entries kept; where what was kept is broken they begin anew.
- An entry the browser makes all the same (a frame that follows a link, a
  page KOS was left for and come back from) is somewhere to slide to. While
  there is one the left edge is taken from the system instead (`takeEdges`,
  `touch.ts`): a touch that starts in a strip 24 px wide is prevented, a tap
  there is clicked by the page, and a drag down scrolls with no glide after
  it lifts. A touch that starts inside a frame is not covered, nor the right
  edge. An artifact's pushes stay in its frame (`HISTORY_GUARD`), but one
  that sets its own `location.hash`, or a link followed inside a PDF, still
  makes an entry. A frame given another document is a frame of its own.
- The browser puts no scroll back with one entry, so each entry's is kept
  with it and put back as a browser would, before `keepScroll`.

**The service worker** (`packages/ui/sw/worker.ts`, its routing in
`src/swroute.ts`) keeps one thing: the dashboard's own built files of one
version, Vite's fingerprinted `/assets/` and the icons and offline page,
precaching what the page needs to start. Never `/api` (reads, changes, the
live socket, files, artifacts), never the page itself (`index.html`, which
carries the boot's write key and is `no-store`), never another origin (a
site KOS serves is on its own port). The page is always fetched from KOS;
only when that fails is the offline page shown. A built file or icon that
is not there is a 404, never the app in its place, and the worker keeps
nothing served as HTML or `no-store`. Each build is a version: a new
worker takes over at once (it serves only files named by their content, so
an open page loses nothing), deletes the old version's files, and the
dashboard says **KOS was updated** with **Reload**. The worker registers only from the built dashboard, over a
secure origin, and never inside a frame.

## Notifications

Settings, Devices, **Notifications on this phone** turns them on for the
browser in hand: a press asks the phone's leave (iOS asks only from a
press), subscribes with KOS's key, and gives KOS the subscription. Under
it, each browser that has them, by the name it is remembered by ("Safari
18 on iOS, Home Screen app") and since when, with **Revoke**; **Send a test** sends one. A
browser revoked here, or one whose push service says it is gone, is off on
its next look at Settings.

What is sent, to every browser with notifications on:

| Event | Title | Opens |
| --- | --- | --- |
| A new ask, in any chat | "Garden asks", the card's one line | the ask in the Inbox |
| What KOS tells the owner: a schedule failing, the model out of reach, a blob's report, another chat's answer, a message the agent sends the owner | who says it (KOS, a blob, a schedule, the chat that answered); from a turn that read outside text, "<blob or chat> says", never KOS | what its button opens ([channels.md](channels.md#what-kos-tells-you)); a blob's, a chat's or the agent's words, the chat it is about |
| A calendar reminder | "Reminder" | the calendar |

These are the same events Discord, SMS and KOS for iPhone carry, raised at
the same places (`Caretaker.tell`, the notify tool's owner messages, the
calendar's reminders, the host's new-ask hook), so whatever decides that
the owner is told decides this too: a silent notice, or a message sent to
one named surface, pushes nothing. Each message is a title of at most 60
characters, one plain line of at most 180, and a dashboard route: scrubbed
of every secret value, its chat markup taken out, nothing to fetch, never
an ask's arguments, steps or a page's content. The same words again
replace the last notification rather than stack.

**The protocol.** Web Push (RFC 8030), each message encrypted for its
browser (RFC 8291, aes128gcm) and signed with KOS's VAPID key (RFC 8292,
ES256), in `packages/harness/src/webpush/`, on Node's own crypto: no
dependency. The `web-push` package would bring its own JWT, ASN.1 and
proxy libraries for what is 60 lines of ECDH, HKDF and AES-GCM here; the
encryption is held to RFC 8291's worked example byte for byte. Only Apple's
(`web.push.apple.com`), Google's, Mozilla's and Microsoft's push services
are posted to, over https; a browser whose service answers 404 or 410 is
forgotten.

**The contact.** Every push carries VAPID's `sub`, a contact for the push
service. Unset, it is the dashboard's own address as the phone reached it,
so Apple and Google learn the tailnet's name (`<vm>.<tailnet>.ts.net`,
public already in certificate logs). `KOS_WEBPUSH_SUBJECT` sets another, a
`mailto:` or `https:` address.

**The key and the subscriptions.** The VAPID key is made on first use and
kept as the device keys are (secrets.md): `~/.kos/webpush-vapid.key`, 0600,
or `KOS_WEBPUSH_KEY_FILE`; or the PKCS#8 key itself, base64, in
`KOS_WEBPUSH_KEY`. Not in the vault, so an ask still reaches the phone
while the vault is locked. Subscriptions are in `~/.kos/webpush.json`
(`webpush-<port>.json` on another port), 0600; one KOS cannot read is set
aside as `webpush.json.bad-<time>` and KOS starts with none. A browser
turned on from a remembered session is tied to it, and every subscription
to the dashboard token it was made under (an HMAC of it): before each list
and each push, and at start, one whose session lapsed or was revoked
(Settings, or `kos sessions revoke`), or that was made under another token,
is dropped. One not tied to a remembered browser shows as such in
Settings. A new VAPID key means each browser turns its notifications on
again.

**Routes.** `GET /api/push` (KOS's public key, the browsers without their
endpoints), `POST /api/push/subscribe`, `/lookup`, `/unsubscribe`, `/test`:
behind the dashboard token like every route, and the changes behind the
write key or the token.

## Limits, against KOS for iPhone

- **No deciding from the lock screen.** A notification opens the ask; Approve
  and Deny are in the app. KOS for iPhone's notification actions need the
  native app.
- **No withdrawal.** An ask settled elsewhere leaves its notification
  until it is opened or cleared: iOS takes a subscription back from a
  worker that receives a push and shows nothing, so KOS sends none.
- **No Siri, Shortcuts or widgets, no background location, no device
  pairing**: the app cannot be a paired device, and cannot be driven by
  KOS as a Mac can.
- **iOS caveats.** Push only from the Home Screen app, iOS 16.4 or later;
  Focus and notification summaries apply; iOS may drop a subscription
  after a long time unused, and Settings then shows notifications off;
  storage is the app's own, apart from Safari's.
- **Every notification shows**, even with the app open: the worker cannot
  tell that the owner is already looking.
