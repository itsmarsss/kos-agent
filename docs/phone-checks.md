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
- A violation the baseline records that is no longer found fails too, with
  a message to regenerate. So the list never says more than is true.
- Regenerating may only shorten the list. `phone:baseline` writes what is
  found less anything new, and still fails on what is new.

```
pnpm --filter @kos/ui phone:check            # run every phone check
pnpm --filter @kos/ui phone:baseline         # write the shorter baselines
pnpm --filter @kos/ui phone:baseline:reset   # write whatever is found
pnpm --filter @kos/ui phone:webkit           # Safari's engine against Chrome
```

The whole run takes about four minutes, nearly all of it the scan.

`phone:baseline:reset` is for the day the ground moves under the list: a
page added, the made-up host's data changed, a redesign merged. It records
new violations as readily as old ones, so its diff is read line by line in
review: every added line is a violation someone is accepting.

A violation is a line of words with no line number and no pixel that is not
its point, so an unrelated edit does not change it.

## The scan (`phonescan.chrome.test.ts`)

A real Chrome opens every page at 1280 x 800 and at 390 x 844 with a coarse
pointer, dark theme, against the made-up host `phonetaps.chrome.test.ts`
uses (`phonetaps.fixture.json`, the clock pinned to its day; `answers.json`
holds the few reads that host has no answer for). `probe.ts` is
bundled beside the dashboard and measures from inside the page. One entry
per page goes into `phonescan.baseline.<platform>.json`: `violations` (what
the ratchet holds) and `seen` (what was measured and is not judged).

| Check | What it guards | A violation |
|---|---|---|
| `lostText` | Words a desk shows that a phone still holds and hides: `display: none`, `visibility: hidden`, no size, clipped to nothing, transparent, off the page, or `aria-hidden` with no seen copy. Marks with no letter or digit are passed over. | `"Halted" (display-none)` |
| `scrollers` | One scroller to a phone screen. Each row's parent is made long for an instant and whatever then scrolls on the way to the root is counted, with the document; so a scroller that only shows with a long list is still found. | `scrolls: div.cal-grid-scroll` for each, when there is more than one |
| `hiddenFocusable` | A control a key still lands on that is not seen. | `button.list-row-more "More" (clipped)` |
| `alignment` | Every row starts and ends on the page's gutter (`--page-gutter`). A row is the widest thing round a text that is most of the page across and no taller than 100 px. Its left x is its first text's; its right x is the end of whatever starts in its far half. | `left x=54`, one line for each distinct x more than 1 px off |
| `smallTaps` | Nothing to press is under 44 px, counting the `::after` box round it. Fields and links in a line of words are passed over, as in `phonetaps.chrome.test.ts`. | `button.chip "Auto" 38x44` |
| `overflow`, `desktopOverflow` | Nothing is wider than the window, and no words run past the nearest thing that cuts them unless it says so with an ellipsis, a line clamp or a fade. | `section.settings-card cuts "OAuth client JSON" with no ellipsis` |
| `transitions` | A change of screen arrives with a transition, and `prefers-reduced-motion: reduce` stops it moving. Driven on every page with no knowledge of it: the route changing, then the first tab not chosen, the first menu button, the first row, the first control that opens a dialog. | `row: sheet arrives with no transition`, `menu: menu still moves under reduced motion` |

The shell's own lost text and unseen controls (everything outside `<main>`)
are told once, under `(shell)`, not on every page.

How a transition is seen: what entered the screen is watched for 700 ms.
`transitionrun` and `animationstart` on it, `document.getAnimations()`
(which is where motion's own show), view transitions, and its box and
opacity sampled every 16 ms; three or more boxes on the way in is a move,
three or more opacities a fade. Only place, size and opacity count: a
colour answering a press is not an arrival. Under reduced motion a fade
that stays is not a violation (nothing moves); it is noted in `seen`.

The baseline is one file per platform because type is: a control's width
and where a line of words ends follow the fonts the machine has. The scan
is enforced where a baseline for the platform exists and skipped elsewhere.
Today that is macOS; CI runs on Linux, so there the scan is skipped until
a Linux baseline is written on the runner (`phone:baseline:reset` there,
and the file committed).

## The static ratchets (`phonestatic.test.ts`)

No browser; they run in CI with every other test. Baseline:
`phonestatic.baseline.json`. A new one fails with its file and line.

| Check | What it guards | Counted by |
|---|---|---|
| `widthChecks` | One module asks how wide the window is (`WIDTH_MODULES` in `static.ts`, empty until it exists). Everywhere else: `@media` with a width, every `@container`, `matchMedia(`, a width query in a string, `innerWidth`, in `packages/ui/src` and `packages/kit/src`. | file and query |
| `phoneHides` | `display: none`, `visibility: hidden`, a height, width or font size of 0, or opacity 0, under a phone selector (`[data-phone]`, `[data-narrow]`, `.is-narrow`, `--phone`), a `max-width` query or a coarse pointer. | file, query, selector, declaration |
| `pageScrollers` | `overflow-y: auto` or `scroll` (and the `overflow` shorthand that means it) in the dashboard's own sheets, or in an inline style. The kit owns scrolling; a page that writes its own makes the second scroller. | file, selector, declaration |

## Safari's engine (`phone:webkit`)

`phonewebkit.test.ts` measures every page on the phone in Chrome, then in
Playwright's WebKit with an iPhone's user agent, touch and pixel ratio in
the same 390 x 844 window, one browser at a time, and writes where they
disagree to `phonewebkit.report.json`: a text one engine shows and the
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

- A page the made-up host cannot draw fails the scan by name, with the
  reads that had no answer: add them to `answers.json`.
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
- Chrome on a desk drawing 390 px is not a phone's Chrome, and the static
  checks read what is written, not what a script builds (a width read from
  a `ResizeObserver`, a class set by code).
