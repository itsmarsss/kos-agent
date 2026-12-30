# Phone checks

Machine checks that keep the dashboard's phone bugs from coming back: text
a phone hides, a second scroller on a screen, rows off the gutter, a
control too small to press, a screen that changes with no transition. They
live in `packages/ui/src/phonechecks/` and know no page by name: every rule
is about text, boxes, scrollers and controls as the browser reports them,
and the pages come from the sidebar's list (`NAV`), the tabs of Settings
(`TABS`) and a short list of addresses the made-up host can open
(`pages.ts`).

## The ratchet

Each check starts from a baseline: the violations there were on the day it
was written, in a JSON file beside the tests. The test passes on exactly
those.

- A violation the baseline does not record fails. Fix it; the baseline is
  not where a new one goes.
- A violation the baseline records that is no longer found fails too, and
  names the lines to take out. So the list never says more than is true.
- Taking lines out is all an ordinary change does to a baseline: by hand,
  from what the failed check printed, or with `phone:baseline`, which writes
  what is found less anything new and still fails on what is new.

```
pnpm --filter @kos/ui phone:check       # every phone check; the scan is judged on Linux only
pnpm --filter @kos/ui phone:look        # the scan on this machine, written beside it, judged by nothing
pnpm --filter @kos/ui phone:baseline    # write the shorter baselines (the scan's: on Linux)
PHONE_BASELINE=reset:widthChecks pnpm --filter @kos/ui phone:baseline   # a static check; the scan's, on Linux
pnpm --filter @kos/ui phone:webkit      # Safari's engine against Chrome
```

`reset:` and the checks by name (a few, by commas) writes whatever is found
for those and for no other. It is for the day the ground moves under one
list: a page added, the made-up host's data changed, a redesign merged.
There is no word for all of them. Every added line in its diff is a
violation someone is accepting, and is read as one.

A violation is a line of words with no line number and no measure that
follows the type, so an unrelated edit does not change it.

A run in CI says what each check still accepts, against `main`'s, in the
`static` job's summary (`scripts/ci/phonecounts.mjs`): the lines added apart
from the lines gone, since a page that lost its rows takes its lines out as a
mended one does, and each page that `shown.json` now asks less of. It prints;
it fails nothing.

### Making the scan's baseline again

It is made where it is judged, on GitHub's Linux runner. On any other computer
a reset of a scan's check fails. Push the branch, then:

```
gh workflow run some.yml --ref my-branch -f phone=alignment,lostText
gh run download <run> -n phone-baseline -D packages/ui/src/phonechecks
```

`phone=shrink` takes out what has gone and nothing else. The run only reads and
commits nothing: what it wrote is its `phone-baseline` file, there also when
the run is red, which it is while a check you did not name no longer holds.

`baseline/chrome.json` is the Chrome the last reset ran in. A failure names it
and the one that ran: where they differ (a new runner image) and the change did
not touch what is told, make the baseline again.

### What no baseline accepts

- **Broken**: a page that crashed, a widget that failed, a page that says
  something went wrong (`.ops-alert--err`), or a read the made-up host has no
  answer for (`{}` is not a page). Add the answer to
  `answers.json`, made up in the shape the host sends.
- **Empty**: a page with no words, at a desk or on a phone, or with no row on
  a phone.
- **Emptied**: a page showing less than half the rows or words that
  `baseline/shown.json` has for it. A page that lost its content loses its
  violations with it, and would pass. More than was recorded is no failure.
  Only `PHONE_BASELINE=reset:shown` writes that file.

While a page is any of these, no list is judged and none is written.

## The scan (`phonescan1` to `phonescan3.chrome.test.ts`)

A real Chrome opens every page at 1280 x 800 and at 390 x 844 with a coarse
pointer, dark theme, against the made-up host `phonetaps.chrome.test.ts`
uses (`phonetaps.fixture.json`, the clock pinned to its day; `answers.json`
goes over it with the reads that host has no answer for, or an empty one). `probe.ts` is bundled beside
the dashboard and measures from inside the page. The pages are split over
`phonescan1` to `phonescan3.chrome.test.ts` (`PARTS` in `pages.ts`), so CI's
Chrome shards share them; they run when those shards do.

A page is measured once it has settled: no read on its way, no place kept
for one in sight (`.skeleton`; a panel shut on a phone reads nothing until it
is opened), and the same twice running. One that never does fails
the scan and names what it still reads.

Each check has a file, `baseline/<check>.json`: page, to its violations.
There is one baseline, made by the Chrome and the fonts of CI's Linux runner,
and it is judged there alone. A scan on a Mac is for looking.

| Check | What it guards | A violation |
|---|---|---|
| `lostText` | Words a desk shows that a phone still holds and hides: `display: none`, `visibility: hidden`, no size, clipped to nothing, transparent, off the page, or `aria-hidden` with no seen copy. Marks with no letter or digit are passed over, and so are words kept for a screen reader in a button or a link that is seen and shows an icon for them (a bar's +). | `"Halted" (display-none)` |
| `scrollers` | One scroller to a phone screen. Each row's parent is made long for an instant and whatever then scrolls on the way to the root is counted, with the document (a page's head is not a row); so a scroller that only shows with a long list is still found. | `scrolls: div.cal-grid-scroll` for each, when there is more than one |
| `hiddenFocusable` | A control a key still lands on that is not seen. One that shows itself when the key lands is none: it comes into view, or what it belongs to is ringed (a row whose More button is a screen reader's). | `a.side-link "Chats" (off-screen)` |
| `alignment` | Every row starts and ends on the page's gutter (`--page-gutter`). A row is the widest thing round a text that is most of the page across and no taller than 100 px. Its left x is its first text's, unless that is set from the centre or the right; its right x is the end of the control or picture it ends in. Where words end follows the type and is not judged. | `left x=54`, one line for each distinct x more than 1 px off |
| `smallTaps` | Nothing to press is under 44 px, counting the `::after` box round it. Fields and links in a line of words are passed over, as in `phonetaps.chrome.test.ts`. | `button.chip "Auto" under 44 wide`, one line for each such button |
| `overflow`, `desktopOverflow` | Nothing is wider than the window, and no words run past the nearest thing that cuts them unless it says so with an ellipsis, a line clamp or a fade. | `section.settings-card cuts "OAuth client JSON" with no ellipsis` |
| `transitions` | A change of screen arrives with a transition, and `prefers-reduced-motion: reduce` stops it moving. Driven on every page with no knowledge of it: the route changing (each page come to from Home, newly opened), then the first tab not chosen, the first menu button, the first row, the first control that opens a dialog, each the first a finger could reach; a press that changes nothing is told. A dialog that came is then shut, by its own close or Escape, and watched going. | `row: sheet arrives with no transition`, `menu: menu still moves under reduced motion`, `dialog: aside.drawer is gone at once when shut` |

The shell (everything outside `<main>`) is told once, under `(shell)`, as
Home and a page of the sidebar's More draw it (`SHELL_PAGES`). What another
page hides of it that those do not is told under that page, as
`shell: ...`.

How a transition is seen: what entered the screen is watched for 700 ms.
`transitionrun` and `animationstart` on it, `document.getAnimations()`
(which is where motion's own show), view transitions, and its box and
opacity sampled every 16 ms; three or more boxes on the way in is a move,
three or more opacities a fade. Only place, size and opacity count: a
colour answering a press is not an arrival. Under reduced motion only what ran a
transition or animation of its place or size, or went in small steps, moves:
reads landing one after another lay a page out again and do not. That misses a slide a script draws itself in
steps of over 16 px a sample, with no slow end. A fade
that stays is not a violation (nothing moves); it is noted in what `phone:look` writes.

## The settings search (`settingsfound.chrome.test.ts`)

Every entry of the settings search that a desk shows is searched for and
pressed at 375 px, and must land on something seen, or open where it lives.

## The static ratchets (`phonestatic.test.ts`)

No browser; they run in CI with every other test. Baseline:
`phonestatic.baseline.json`. A new one fails with its file and line.

| Check | What it guards | Counted by |
|---|---|---|
| `widthChecks` | One module asks how wide the window is (`WIDTH_MODULES` in `static.ts`, empty until it exists). Everywhere else: `@media` with a width, every `@container`, `matchMedia(`, a width query in a string, `innerWidth`, in `packages/ui/src` and `packages/kit/src`. | file and query |
| `phoneHides` | `display: none`, `visibility: hidden`, a height, width or font size of 0, or opacity 0, under a phone selector (`[data-phone]`, `[data-narrow]`, `.is-narrow`, `--phone`), a query that holds only when narrow (`max-width`, `width <= n`, `n >= width`, `not all and (min-width: n)`) or a coarse pointer. | file, query, selector, declaration |
| `pageScrollers` | `overflow-y: auto` or `scroll` (and the `overflow` shorthand that means it) in the dashboard's own sheets, or in an inline style. The kit owns scrolling; a page that writes its own makes the second scroller. | file, selector, declaration |

## Safari's engine (`phone:webkit`)

`phonewebkit.chrome.test.ts` measures every page on the phone in Chrome, then in
Playwright's WebKit with an iPhone's user agent, touch and pixel ratio in
the same 390 x 844 window, one browser at a time, and writes where they
disagree to `phonewebkit.report.json` (not committed): a text one engine shows and the
other does not, a different set of scrollers, and a row or control whose
left, width or height differs by more than 2 px (a box's top is not
compared: a line of type a fraction taller moves everything under it). It
reports; it does not fail.

What it is not. It is WebKit on this computer, not Safari on an iPhone and
not a Home Screen app. There is no home bar and no safe area (the insets
are 0), no edge swipe back, no rubber band, no on-screen keyboard, no
standalone display mode, and the fonts are the computer's. It finds what
WebKit lays out or hides differently from Chrome. Everything that belongs
to the phone itself still needs the phone.

It is not in CI. It needs the `playwright` package's WebKit, which is a
download of about 80 MB:

```
pnpm --filter @kos/ui exec playwright install webkit
```

For CI to run it: that install step with its system libraries
(`playwright install --with-deps webkit` on the Ubuntu runner), a cache for
`~/.cache/ms-playwright` keyed on the Playwright version, `PHONE_WEBKIT=1`
on the step, and a decision on what a disagreement fails.

## What the scan cannot see

- Only what the made-up host has data for. A page with one row says
  nothing of its twentieth; a state the fixture does not hold (the vault
  locked, KOS halted, an error) is not opened.
- Only each page as it opens, and the first of each kind of control. A
  sheet behind a second press, a menu's own rows and a pane's tabs are not
  measured as pages.
- Lost text is matched by its words. A word shown five times at a desk and
  once on a phone is not lost; a word a phone shows under another name is.
  Text a page's own code leaves out on a phone is counted (`absentOnPhone`)
  and not judged: whether it can be reached another way is not something a
  scan can tell.
- Presses are scripted events. A long press, a drag, a swipe and the
  keyboard are not driven.
- Motion drawn by a script on something already on the screen, and whether
  a transition looks right, are not seen: only that one ran.
- Nothing of the phone itself: safe areas, the home bar, the edge swipe,
  the keyboard, the standalone display mode.
- How iOS colours its status bar. `topstrip.chrome.test.ts` holds that what
  is drawn in the strip and `theme-color` are one colour over every surface; that the bar follows is looked at on a phone.
- iOS's own page swipe, which needs a history entry to slide to
  (docs/pwa.md). `onehistory.chrome.test.ts` holds that the browser has one
  entry and that Back is heard as in a tab; `packages/ui/src/oneentry/` runs
  the history, overlay, phone stack, pushed page and scroll suites again in
  that mode. The swipe itself is tried on a phone, in the Home Screen app:
  in from each edge on a chat, after a Back, while a list still glides, with
  a second finger down, over an open artifact and a PDF, and with the phone
  on its side.
- Chrome on a desk drawing 390 px is not a phone's Chrome, and the static
  checks read what is written, not what a script builds (a width read from
  a `ResizeObserver`, a class set by code).
