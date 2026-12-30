# Design language

KOS shows itself in three places: the dashboard (packages/ui), the Chrome
extension (packages/browser-extension: popup, consent window, side panel)
and KOS for Mac, the Mac app (packages/device-macos). They are one product,
so they share one look. This is that look, written down. Where the three
used to disagree, the best of them was kept, and this says which.

The values live once, in `packages/shared/src/design.ts`. The dashboard's
`styles.css`, the extension's `kos.css` and KOS for Mac's `Theme.swift` each
declare them, as do the overlays KOS draws over a page (`overlay.ts`) and
over the screen (`Palette.swift`), and a test (`design.test.ts`) fails when
one of them drifts.

The web pieces live once too. `@kos/kit` (packages/kit) holds the React
components the dashboard and the extension both draw: KOS's face, the
markdown KOS speaks in, one set of icons, Pill, Tag, Switch, Chips,
IconButton, Card, Empty, the label, the working dots, Section, Collapse and
DrawerRow, with their motion, and `kit.css`, which each app loads before
its own sheet. [components.md](components.md) lists every piece and where
each of the three apps keeps it; use one from there before drawing one. A surface says only
what is its own: the dashboard where a reference leads (`refs.tsx`), the
extension nothing, so its references are chips that go nowhere.

## Principles

- **Quiet surfaces, one loud thing.** Dark panels, thin lines, muted text.
  The accent is kept for the one thing on screen to act on, or the one that
  is chosen.
- **Borders separate, shadows float.** A card is a fill and a 1 px line.
  Only what floats over the page (a menu, a popover, a toast) casts a shadow.
- **Everything answers the pointer.** Lighter under it, a touch smaller
  pressed, in the same time everywhere.
- **Shapes nest.** A corner inside a corner follows it (see Shape).

## Colour

Two palettes, dark and light, the same hexes on all three. Dark is below;
light is `LIGHT_COLOURS`, after the tints.

| Token | Value | For |
| --- | --- | --- |
| `bg` | #0c0e12 | the window, a field's well |
| `panel` | #12151c | cards, the composer, menus |
| `panel-2` | #181c26 | a control at rest, a row under the pointer |
| `line` | #262b36 | borders |
| `line-strong` | #3a4150 | a border under the pointer, a switch that is off |
| `text` | #e7ebf3 | words |
| `muted` | #8b93a7 | secondary words, a quiet control |
| `faint` | #758095 | labels, placeholders, times; 4.5:1 on `bg` and `panel` in both palettes, held by `design.test.ts` |
| `accent` | #7c9cff | the thing to act on, the chosen thing, links |
| `accent-lit` | #9bb4ff | the accent under the pointer |
| `on-accent` | #0b0e14 | words on the accent |
| `violet` | #a57cff | references to KOS's own things (@mentions), who said it |
| `ok` / `warn` / `danger` | #3ecf8e / #e6b84d / #f07178 | how something went |

Tints are a token mixed into transparent, at five strengths only:

| Strength | Mix | For |
| --- | --- | --- |
| quiet | 8% | the fill of a box that holds a question or a task |
| dim | 14% | a pill, a tile, a chosen chip or row, a mention |
| strong | 18% | the owner's message |
| soft | 25% | a border at rest: the task box, a danger button |
| edge | 45% | the border of something chosen, live or under the pointer |

A danger button under the pointer fills to 17%, between dim and strong, and
that is the one exception.

The KOS face is its own colour, not the accent: hue 214, #3585ed, ink
#141d29, from `@kos/shared` (`face.ts`); KOS for Mac's `KOSFace.swift` ports it.
KOS's cursor and the border it draws while working are the accent.

Light: all three also have a light palette (`LIGHT_COLOURS`, and
`Theme.swift`'s `Light` on the Mac), chosen in Settings on each: Appearance
on the dashboard, Theme in the extension and in KOS for Mac, both of which
follow the dashboard's by default. Light's ok and warn are darker (#0f6e45,
#7d5400) so a pill's text on its own tint still reads at 4.5:1.

Charts and state fills (`CHART_COLOURS`, `FILL_COLOURS`), in a block of
their own in `styles.css` after the palette:

| Token | Dark | Light | For |
| --- | --- | --- | --- |
| `chart-1` to `chart-8` | #5b84f0 #e76624 #00a888 #d28e05 #e24d8b #0aac23 #9887ef #eb6263 | #3558d6 #f47230 #00b894 #f2a600 #ee7fac #008a17 #6a4ce2 #ec4647 | categorical series, given in that order and never cycled; a ninth folds into Other |
| `ok-fill` / `warn-fill` / `danger-fill` | as `ok` / `warn` / `danger` | #1f9d63 / #e2a40b / #e5484d | a state's dot, edge or tint, where the text steps would read khaki or grey |

Slot 1 is KOS's blue. `palette.test.ts` validates both sets against their
panel as the data-viz validator does (OKLCH lightness band and chroma
floor, adjacent slots apart under protan and deutan simulation and under
normal vision, 3:1 for every dark slot) and holds text, muted words and
each state's ink at AA on the frame's tints (`--tint-*`, a fill mixed into
the panel in OKLab at 9 to 13%). Danger's words on its tint take
`--danger-ink`, its ink a fifth toward the text. State colours are never a
series.

## Type

The system font on all three: SF on the Mac (`-apple-system` on the web),
`system-ui` elsewhere. Code and ids in the system monospace (`ui-monospace`,
SF Mono). The dashboard no longer loads IBM Plex.

One ladder of sizes, in points: 10.5, 11, 12, 12.5, 13, 15, 17, 22.

| Role | Size and weight |
| --- | --- |
| section label | 10.5, 600, uppercase, 0.08em, `faint` |
| pill, time, small print | 11, 500 |
| chip, hint, meta | 12, 500 |
| button | 12.5, 600 |
| body | 13, 400, line height 1.45 |
| title (a window's, a card's head) | 15, 600 |
| heading (a sheet's, a workspace's head) | 17, 700 |
| page heading | 22, 700, -0.02em |

Weights are 400, 500, 600 and 700, nothing between. The two headings take
their weight from `--title-weight` (700) on the web, so a sheet, a chat's head
and a page's title agree; a card's or a panel's title stays at 600.
`design.test.ts` fails on any other weight in the web sheets.

The dashboard is a full window read at arm's length, so its body sits one
step up the ladder (`--text-md`, 14 at the default density) and its density
setting scales the whole ladder. The roles and their order are the same.
Both web surfaces declare the dashboard's steps as `--text-xs` to
`--text-2xl` (`TYPE` in design.ts), which the kit's pieces are set in, and
`--text-inline` (`INLINE_EM`, 0.92em) for code, a path, an id or a chip set
inside a line of words, against that line's size. The root stays 16px, for
the rem steps and the density; the body starts at `--text-md`, so words no
rule sizes read as the page and never as 16px. `design.test.ts` fails on
any size in the web sheets that is not a step, `--text-inline`, its
parent's or a finger's floor, the font shorthand's included; only the root,
a glyph sized to its box (a project's letter, a caret, a +), KaTeX's math
and a page drawn to scale (cqw) keep their own.

Monospace is for code, paths, ids the owner copies and keycaps. A number,
a time, a count or a name is in the system font with tabular figures.
Times in a list are at `--text-sm`, in `faint` or `muted`, the same in the
rails, the Inbox, Runs and every card; a chat's own times stay at the
chat's small print.

## Shape

Radii: 4 (code, a keycap), 7 (a control: button, field, chip, menu row),
10 (a card, a menu, a popover), 14 (a sheet, the composer, a message
bubble), and the capsule (pill, switch, a button inside something round).
Corners are continuous on the Mac. On the web they are only the tokens
(`--r-xs`, `--r-sm`, `--r-md`, `--r-lg`), a capsule (999px) or a share of
the box (50%); `design.test.ts` fails on a literal corner, and there is no
second set beside them.

Two rules for a shape inside a shape:

1. **Concentric.** Inner radius = outer radius - the gap between them. A
   menu is 10 with 3 px of padding, so its rows are 7. A tile inside a card's
   padding of 12 or more is far enough in to be its own shape.
2. **Round holds round.** Inside a capsule, or a container rounder than 10
   with a small gap (the composer, the session bar), a control is a capsule
   and a lone symbol is a circle. A 7 px corner fights a round edge.

## Space

Steps of 2: 2, 4, 6, 8, 10, 12, 14, 16, 20, 24.

- Window gutter 20; a narrow window (popup, side panel) 16.
- **A foot.** What is docked at a window's foot (a rail's foot row, the
  sidebar's status, a composer, Files' Trash, a project's strip) ends 8
  over the window's edge (`--foot-inset`), the same room as over it in its
  row; the column it is in adds nothing under it. Nothing is kept clear of
  the home indicator (`--safe-bottom` is 0, the one number for it; no sheet
  reads the system's inset), and a phone's page ends 12 under its last line.
  A message box that ends a column has 16 under it but on a phone
  (`--box-foot`): its focus ring takes 3 of them. `shellgeometry.chrome.test.ts`
  holds every foot to its own.
- **The window's height** is `--window-h` for what fills it (the shell, a
  full page, a drawer, a dim): the dynamic viewport in a tab, the large
  one in an installed app, which has no bars (declared after the tokens'
  block, so it wins), plain `100vh` where neither is known. What covers
  the window is sized from its top by it, not stretched to `bottom: 0`:
  iOS puts that foot a status bar short of the screen in an installed app.
  What holds a sheet, a dialog or the palette takes the keyboard off it
  (`--kb-inset`), so a sheet's foot stays over the keyboard. A share of
  the window (a menu at 50dvh, a strip at 40dvh) stays in `dvh`.
- Card padding 12 by 14, its rows 10 apart; sections 14 apart, a label 8
  above its card.
- Button 6.5 by 12, chip 5.5 by 10, field 8 by 10, pill 3 by 8.
- A phone (under 640 px) has one tighter scale, declared once in the
  dashboard's `:root` and read by the kit: gutter 10 (`--page-gutter`), 4
  over the page, a card's, a settings card's and a panel's insets 8 by 10
  (`--card-pad-y`, `--card-pad-x`), sections 8 apart (`--stack-gap`), an
  empty list's box 12 by 10 (`--empty-pad`), a sheet's sides 10
  (`--sheet-x`), the page bar 48 (`--page-bar-h`), a group's head 4 over
  its rows (`--group-head-gap`); a list keeps its rows 60 and takes the
  same insets in its pane and the same gaps between its groups and under
  its filter and bulk bars. A desk declares none of
  them, so each piece keeps its own there. A chat's thread and composer sit
  2 inside the gutter, its messages 5 apart. Only the room shrinks: targets
  stay 44 and words their size.
- **Phone: rows.** Under 640 px a page is built from one surface, the
  row, whatever it lists: a chat, a project, a build, an artifact, a file,
  a secret, a tab of Settings. It has no fill and one hairline from its
  words to the gutter; it is 64 high (52 with one line). Its lead is one
  32 px plate, the kind's icon on its tone's tint, or a face or a
  project's mark in its place, so words start on one line down every page.
  Its first line is the name and when, its second what it is and its
  state. How long ago is an age alone ("5h"), as in the chats. The time is
  never cut: the words give way. Never a ⋯ or a column of icons. An item in Settings (an account, a
  device) is the same row: mark, name on one line, one meta line, state at
  the end, at most one note line; a tap or a long press opens its verbs. The
  one box is an ask, which the owner answers: `--panel`, `--r-lg`, 14
  inside. A page's sub-pages are one segmented row under the bar
  (`FilterBar`), its filters one row of chips, and there is no third row
  of controls: a sort, a layer and a way elsewhere are in the bar's ⋯.
  Tabs and chips stand 8 under the bar on every page
  (`phonerows.chrome.test.ts`). The Overview is one column of these rows,
  a section with nothing in it not drawn (`panelQuiet`), all of them in
  Arrange; Failed is there while anything failed or could not be read. A
  state's fill (open, held, chosen)
  is inset 8 from the window's edges and rounded (`--r-md`): never a
  square slab cut off by the screen. One gutter, 16, for the bar, the
  content, a sheet and the composer. Groups read as groups: 24 over a
  group's caps head, 8 under it. Four sizes of type (12 a caps head, 13 a
  meta line, 15 body, 16 a row's title; 13 is the floor in a
  row). A count is state and shows (a group's, a tab's, a chip's); only one a page marks as the very figure it already says, beside its title or on the chosen chip, is left out (a group that is the whole list, All with nothing narrowing it), by the page's own numbers and never by position; a filter chip with nothing
  in it is not drawn; an empty list is one short line and one action at
  most. Settings are labels and controls (see Copy): no rule hides a
  description, a card's sub, a sheet's subtitle or a hint at any width,
  because what is drawn there is state, consent, what a number means or
  what to type. A setting
  row places its parts by rule: the name has the first line and the
  control is as wide as itself; every control ends on the gutter (a
  number field is one box with its unit inside it, so fields with a unit
  and without share that edge; a borderless button ends its word there);
  how a setting works is behind the info mark beside its name. A
  card's state (a pill) ends its heading's line; its buttons take a row
  under the title. Of a tab's strip of facts a phone keeps the ones that
  wait on the owner (warn, danger) as a line at the top, value and
  consequence, unless a card under it lists the same. That line never
  moves the cards at once: drawn from what the page kept of its last
  read it is there with the first frame, and when a read brings it or
  settles it, it opens to its height or closes from it on the kit's
  spring (at once under reduced motion). A button on a
  field's line is the field's height. A
  dialog is a bottom sheet. A chat's state is one dot in one slot (the
  row's end, before its time) and an unread chat's name is heavier; read
  is no dot.
- **Long press.** A tap opens; a finger held 500 ms opens the row's menu,
  a sheet from the foot on a phone (Menu, below) and at the finger on
  anything wider: Open, the row's verbs, Select where rows can be chosen,
  what destroys last in red after a rule. The row stays lit behind it. Every list row with a
  verb has one, by the same handlers its desk buttons call, one without has neither the menu nor the lit row, and so has a
  chat's message ([A message's menu](#a-messages-menu)); the calendar's
  grid and the page bar's back do not. A keyboard and a
  screen reader reach it by the row's "More" button, in the Tab order and
  ringed on its row; the menu shut, the focus is back where it was. A desk
  keeps its hover buttons, ⋯ and right click.
- **One scroller to a phone's screen, one indicator.** A list page scrolls
  with the window; a page the window's height (a chat, the chats' list,
  the calendar's hours and month, which run to the window's foot, the
  lines on past midnight so the last hour scrolls clear of the home bar)
  scrolls inside itself and holds the document still (`touch.css`), as do
  the menu and a build's log over a page; a sheet scrolls as one, never a
  box inside it. The document's indicator is the platform's (nothing takes
  it off an iPhone), so the kit's own thumb is not drawn for it under a
  finger; a box's indicator is the kit's thumb, the platform's hidden.
  `phonetaps.chrome.test.ts` walks every page for it and reads the
  root's computed overflow under a full page; `phonelayout.test.ts`
  refuses a `:has()` inside a `:has()`, which a browser drops whole.
  Nothing of a chat may hang under a held root: under 860 wide and 500
  tall a draft grows to a quarter of the window and the thread gives up
  half its padding, and `phonetaps.chrome.test.ts` holds the bar, a
  finger's height of thread, an ask's buttons and a six-line composer
  inside the window at 390x420, 390x300, 600x280, 700x340, 860x260 and
  844x390. A zoomed page pans its visual viewport over the held root in
  Chrome; that a phone's keyboard does the same is expected and has not
  been tried on a device.
- A phone is 640 px and under, the one line the CSS, `useSheetMode` and
  `paneModeOf` share. It draws no scrollbar track where the pointer is a
  finger; a narrow window under a mouse keeps its bars.
- The dashboard marks its root `data-phone` and `kit.css` draws all of
  this from a plain `@media (max-width: 640px)` on that mark, so a desk
  and KOS for Chrome keep their cards; `phonelayout.test.ts` fails if a
  `@container style()` query returns, and `phonegeo.chrome.test.ts` and
  `phonetaps.chrome.test.ts` hold the pages to it.

## Elevation

Borders, not shadows, for everything that sits on the page. What floats has
one shadow, `0 12px 32px rgba(0,0,0,0.45)` (`--float` on the web, the only
drop shadow the sheets may cast; a ring or an inset line is a border drawn
another way), and a `line-strong` border. Focus
is a 2 px accent outline 1 px out, or on a field its border turns accent with a
3 px ring at 20%; a row inside something that scrolls draws it inside its edge
(-2 px) so the scroll does not clip it. Nothing that takes the focus is left
without a ring.

## Controls

The reference is KOS for Mac's `Controls.swift`; the extension's `kos.css`
and the dashboard's `styles.css` draw the same things.

- **Button.** Two heights: `--control-h` (36) and, for a small one in a
  row or a bar, `--control-h-sm` (30); nothing else. The same action is the
  same kind everywhere: Run now and Rates are secondary, Delete forever
  and Empty trash danger, Cancel secondary, the one action a sheet is for
  primary and last. Four kinds. Primary: `accent`, `accent-lit` under the pointer,
  `on-accent` words. Secondary: `panel-2` with a `line` border; under the
  pointer the border goes `line-strong`. Ghost: no fill, `muted` words,
  `panel-2` under the pointer. Danger: `danger` words on a 10% fill with a 25%
  border, 17% and 45% under the pointer. Pressed, any button scales to 0.97;
  disabled, it is at 45% opacity. Approve is a primary button, not a green
  one: green says how something went, not what to press.
- **A row that takes you somewhere** (the side menu, Settings' rail,
  Files' places; one rule in `styles.css`, every width). Current: the
  accent's tint (`--accent-dim`), its icon in `accent`, its words in
  `text` at 500, and the same under the pointer. Hover, where there is a
  pointer: no fill, the words and icon go `text`. Pressed: `panel-2`.
  Focus: the 2 px ring inside the row's edge, since these lists scroll.
  The page you are on and the row under the pointer are never two fills.
  On the tint, `text` is 12:1 and the accent icon 5.7:1 dark, 14:1 and
  4.9:1 light.
- **Icon button.** A 26 px circle holding one symbol, `muted`, `panel-2` and
  a `line` border under the pointer.
- **Switch.** A 34 by 20 capsule with a 14 px knob. Off is `line-strong`
  (`faint` under the pointer), on is `accent` (`accent-lit`) with an
  `on-accent` knob. Not a checkbox with an On/Off label beside it.
- **Chips.** One choice of a few. Radius 7, `panel-2`, `muted` words; the
  chosen one is `accent` words at 600 on a dim accent tint with an edge
  border. One chip style for every such choice: tabs over a list, a mode, a
  kind filter, a source to browse; the kit's `Chips`, `round` inside
  something round (the landing's box), as Shape says.
- **Pill.** A state in a word: 11 / 500 in its tone on a dim tint, a 6 px dot
  before the word, no border. The word and the tone are `STATE_WORDS`'s
  (`@kos/shared`), drawn by the kit's `StatusPill`: Done, Failed, Running,
  Needs you, On, Off, Quiet and the rest, in sentence case. A quiet or off
  thing is never green; a switch that sets a state stands alone, with no
  pill beside it saying the same.
- **Field.** A `bg` well, `line` border, radius 7; its label above it at 12
  / 600 `muted` (the kit's `Field`), the same in Settings as in a sheet. A
  sample of what goes in ("sk-...") is the box's placeholder, not its hint.
  A setting that is on or off is a row: its words at the left, the switch at
  the right (`FieldRow`), never a switch under its label or a tick.
- **Sheet.** A drawer and a dialog share one head and one foot (the kit's
  `SheetHead`, `SheetFoot`): the title with a line under it and an × to
  close; the foot right-aligned, Cancel a secondary button, the one thing the
  sheet is for last in the accent ("Create" for something new, "Save" for a
  change, or the action's own word: Move, Ask KOS). Something that destroys
  sits apart at the far left. A confirm is Cancel, then what it confirms,
  last, in danger.
- **Rows first.** A sheet on a thing that is there opens as rows, each its
  name and its value (`ValueRows`), with nothing to fill in. A press opens
  that row and no other, in place; a plain choice opens its list from the row
  and a switch sits on it. What is unset and seldom set waits behind one More
  row that names it; once saved with a value it has its own row, in its own
  place. A new thing asks only for what it cannot be made without, open;
  what stands as it is until pressed is rows under it. The foot is the
  thing's own verbs, or none, until something differs, then Cancel and Save
  at the same height. The ⋯ in the head has what is about the thing rather
  than in it (Open its chat, Delete, which asks). A row that differs has the
  accent's dot; every way out asks before a change is lost, naming the rows,
  a link, ⌘K and the address too; a refusal is said on its row, open, or over
  the buttons where that row is not drawn, and nothing typed goes. A secret is
  "Set" or "New token typed", never its value.
- **Empty.** A list with nothing in it says so (the kit's `EmptyState`): a
  dashed box with a title and at most its one action on a page, no sentence
  under the title; one quiet line in a card or a rail, a row across a table. A search or filter that finds nothing says "No <things>
  match these words and filters." and offers one Clear filters, on every
  page. Something asked for that is not there says "No <kind> called
  “<name>”" with the way back (`NotFound`), never the server's words.
- **Search.** One box (`SearchField`): the glass at its start, an × once it
  has words, "Search <what>" as its placeholder, in the page head's search
  slot on a list page, in the bar on Files.
- **Group heads.** A group of rows is headed at the title's size, 600, with
  its count (`GroupHead`); the Files list's column names are small, 600, in
  capitals, `faint`.
- **Link.** Words in the accent, underlined under the pointer (`.link`); a
  name in a row of facts may be `.link--quiet`, `muted` until the pointer is
  on it. A time is words, never a link. KOS's prose keeps its underline (Chat).
- **Card.** `panel`, `line` border, radius 10. A card that opens something
  shows it under the pointer; a card that does not, does not.
- **Row with a tile.** A 32 px tile (radius 7) tinted in the row's tone, the
  name, a muted line under it, and a chevron that turns when it opens.
- **Menu.** `panel`, `line-strong` border, radius 10, 3 px padding, the
  floating shadow; rows radius 7, `panel-2` under the pointer, the current
  one on a dim accent tint. On a phone it is a sheet from the foot instead,
  since a card under a finger hides what it is for: the grabber, a head with
  the thing's name (two lines at most) and its row's mark, then rows of 44
  flush across the window at 15 px, a rule from edge to edge between groups
  and always one over what destroys. The head is never "Actions": it is the
  chat, the file, the page, or a message's first line over its time. No row
  is lit as a finger opens it. A press on the dimmed page, a pull down, Back
  and Escape shut it, so there is no Cancel; one longer than the window
  scrolls under its head. A delete asks in the rows' place in the same sheet,
  and the message box's mode and model take the place of its Add: one Back
  returns to the rows. Send's menu stays a card, a pointer's alone, and so do
  the menus of KOS for Chrome, a desk's surface however narrow
  (`DeskMenus`). KOS for iPhone has the system's.
- **File list.** Finder's: rows 28 (44 under a finger), a tap opening and
  a long press asking for the menu under a finger, zebra at 2.5%, 5%
  under the pointer, the chosen row the accent at 26% while the list has the
  keys and grey when it does not; a row being dragged at 45%. A name is one
  line, cut in the middle with its extension kept, the whole name its
  tooltip; never clipped. Columns after Name hide by rank as the list
  narrows (Kind, then Date, then Size) rather than crowd it. A path is cut
  from the left, the outer folders giving way first. The bar is one row at
  any width; narrow, by the Finder's own width and not the window's, its
  tools fold into one ⋯ menu.
- **Approval.** What waits on the owner says so in `warn` (a 45% edge); an
  ask to work in a tab or to read it is the accent. The face, the task in a
  quiet box, the choices as chips, Deny then Allow (on a phone too, one to a
  row, Deny on top), and a countdown bar the width of the card in `faint`.
  One size on every surface: the Inbox, Home's Inbox panel and a chat draw
  the same card, each with its own warn edge and its countdown. A URL on it
  wraps after a slash, never inside a name.

## Touch

A coarse pointer (a phone, a tablet) gets one set of rules, in the
dashboard's `touch.css`, loaded after its sheet; the sizes are `TOUCH` in
`design.ts`, declared as `--tap` (44) and `--tap-text` (16), in px since a
fingertip does not scale with the density setting.

- **Targets.** Nothing to press is under 44 square. Both button heights
  (`--control-h`, `--control-h-sm`) become `--tap` (on a phone, a 44 box
  round a smaller drawing: below); an icon button is a 44 circle; a row, a tab, a chip, a menu row and an option are at least 44
  high. A mark that would break its line grown keeps its look: a switch, a
  disclosure chevron and a link in a line are a 44 box themselves, drawn as
  before inside it (a clear border or padding, taken back by as much
  margin, so the line does not move); a bare ×, a head's All and a colour
  take a 44 area round them. An attachment's × is a small circle on its
  tile's corner, its 44 box over a corner of the picture, not half of it.
  A tap flashes nothing of the engine's own (`--tap-highlight`); the press
  is the answer.
- **Answered at once.** A press shows on the thing pressed in the frame it
  lands: a control shrinks, and what opens something (every link inside the
  app, a row's main button) takes a wash, in the sheet and so before any
  script runs. What it opens draws its frame at once (the head, the choice
  in the list) and a placeholder in the content's shape where the content
  is still being read (docs/components.md, `Waiting`); a page read before
  draws what it last read. `loadfeel.chrome.test.ts` holds these on a slow
  link.
- **A finger's box, not a finger's pill.** One rule in `touch.css`, not a
  list of classes: every button, link, `[role=button]`, summary and
  checkbox's label under a coarse pointer has a 44 box centred on it that
  nothing draws (`::after`, in `:where()` so a control placed absolutely
  keeps its place); drawn 44 or more, the box is itself. Left out are
  what draws with its own `::after`, a row's or a card's whole-area press,
  and a link or chip in words (a message, a paragraph, a list, a table),
  whose box would lie over the lines and links round it. A card that clips its corners (a settings card) clips with a
  margin (`overflow: clip`, `overflow-clip-margin`) so the boxes at its
  edge are whole. A state that redraws a control sets `background-color`,
  never the `background` shorthand, which reset the clip a switch's or an
  ×'s clear ring is drawn with and drew it as a 58 by 44 blob. On a phone
  (under 640 px) a 44 target is not drawn 44: a button is drawn 36 and a
  chip 32, the message box's circles 36 and its chip 28, each in its
  44 box; an icon button
  draws no pill, so it stays its own 44 box and neighbours' boxes meet
  rather than overlap (the composer's are 8 apart), and two rows of
  compact controls are 12 apart for the same reason. No box reaches past
  the window (the shell clips, and a pane's own tools reach in from its
  edge); a control drawn over a larger one (a card's menu, a row's lead,
  the composer's row over its field) is on top where they share a strip.
  `phonetaps.chrome.test.ts` walks the pages, two drawers among them,
  at 390 for all of it, and that every box hangs from its own control. Something that clips its words (a model's name) lets the box
  out and cuts the words inside; a strip that scrolls sideways makes room
  for the boxes and takes it back by as much margin. Fields and rows keep
  their 44. A choice of a few in a menu (how long Auto lasts) is one
  segmented control on one line.
- **Fields.** Every field's words are at least 16, or iOS zooms the page in
  on focus and leaves it there. The one `!important` in the sheets.
- **A long press.** On something to tap (a button, a tab, a list's row,
  the menu's links) it opens no callout and selects nothing; words keep
  both: a field, even one inside a row, and a claim's text in Memory's
  rows. A chat's words open their menu, whose Select text selects them.
- **The top strip.** What covers the window to its top owns the strip under
  a phone's status bar, and the colour of the browser's bar with it. Each such
  element (a dim, a drawer from the side, the menu, the presenter's head) hands
  itself in, `ref={topGround}` or `useTopGround(ref)` beside a ref of its own
  (kit `topstrip.ts`), and the strip is what they come to there: their own
  backgrounds over the page's, by layer, as faded and as far in as they are
  that frame. No colour is said a second time. It is told by
  `theme-color`. An app on the Home
  Screen shows the page itself there, so such a surface is drawn at the body
  (`createPortal`), `data-phone` on its root: inside a page, a scroller's or a
  pushed page's layer holds it under the page's own strip, whatever its
  `z-index`. A picture opened in a chat was, and left the bar in the page's
  colour. A pushed page
  is on the page's own ground and hands nothing in. `topstripowners.test.ts`
  asks every box fixed to the whole window for its ground, and
  `phonechecks/topstrip.chrome.test.ts` compares what is drawn there with what
  is said. The colour of the clock and signs is the system's choice.
- **The page holds still.** No pull to refresh and no rubber band on the
  page (`overscroll-behavior-y: none`): KOS updates live. A phone's page
  never pans or rubber-bands sideways (`overflow-x: clip` and
  `overscroll-behavior-x: none` on the root at 860 px and under, nothing
  wider than the window; a desk keeps the trackpad's Back and Forward); the menu drawer under a finger stops dead at
  open and at shut (`acrossAt`), and a swipe the browser takes for its own
  Back (`touchcancel`) opens nothing. An iPhone's Home Screen app gives iOS
  no page to slide to, from either edge (docs/pwa.md). A finger pans the page and its
  scrollers up and down alone (`touch-action: pan-y pinch-zoom`, let go
  while the page is pinched in), and a scroller contains its overscroll up
  and down alone: one that contained it across kept the swipe from the
  root's rule, and Chrome on a touch screen went Back with it. A new
  scroller that contains is named in that list (`touch.css`; a test holds
  it). While any sheet
  is open, a drawer, a dialog, a list's sheet, Quick Look, recall, the menu
  drawer, the document does not scroll at all: every sheet opens a layer
  (`layers.ts`), and the layers hold one counted lock (`scrollLock.ts`),
  which puts the page back exactly where it was as the last one shuts. A
  sheet's scrollers and the thread end where they end rather than carry a
  swipe on into what is behind (`overscroll-behavior: contain`), and a
  backdrop takes no swipe (`touch-action: none`). `overlays.chrome.test.ts`
  swipes a drawer and a sheet and holds the page to it.
- **Sheets from the foot.** On a phone a drawer, recall, a chat's comments
  and Quick Look are one kind of sheet (`.kos-sheet`, `sheetDrag.ts`):
  rounded at its top, a grabber over its head, its foot clear of the home
  indicator. It rises from the window's edge, and a finger pulling it down
  from anywhere on it (while what is under the finger is scrolled to its
  top, never from a field) moves it with the finger, the dim over the page
  lightening as it goes; let go a third of its height down (80 px at the
  least), or with a flick, it shuts, else it settles back. Once it is
  changed (an edit to its draft: any input or change inside a form of it
  but a search's, the kit's controls saying so by `markChanged`, or a part
  marked `data-changed`), a pull never shuts it: only its × does. A way to
  look (Quick Look's File or Raw, a period, a status saved as it is
  picked) is no draft.
  The menu drawer comes out from the left edge with the finger
  (`watchEdgeSwipe`), and goes back to it the same way. Back shuts each of them and
  leaves the page where it was (`useBackCloses`): a drawer opened by its
  address (a schedule's, a new blob's) makes no entry of its own
  (`backCloses={false}`), its address's entry being what Back leaves, and
  shuts as the address stops naming it. A drawer
  under a finger does not put the focus in its first field, which would
  raise the keyboard over half of it unasked; a tap does.
- **No hover.** What the pointer reveals is shown: a chat row's ⋯, a
  claim's Pin, Edit and Forget (Forget set apart). A
  setting's words are whole, not cut at two lines. Keyboard shortcuts (⌘K,
  a menu row's keys, the search's key help) are not offered; the search has
  a Cancel instead of Escape.
- **The keyboard on screen.** A sheet ends above it (`--kb-inset`, kept by
  `watchKeyboard` in `touch.ts`), and the field typed into is scrolled into
  sight as it comes up. A dialog whose point is a list (Move) does not open
  the keyboard over it. Typing into a chat, the bar at the top goes, its
  head keeps only its title. Return in
  the composer starts a new line, as in a phone's messages; the Send button
  sends. A field whose name is suggested opens with it selected, and Return
  in a one-field dialog does what its primary button does.
- **A short window.** Under 500 tall (a phone on its side, or upright with
  Android's keyboard up), one rule set in `touch.css`: on its side the chat's head is one line
  (the header every surface has) and goes while
  typing; a settings card's Save is at the card's foot rather than pinned
  across a form with 300 px to show itself in. The messages kept 32 to
  163 px of such a window; they keep most of it.
- **A phone's frame.** The bar at the top is under every sheet, drawer and
  panel, which bring their own ×; the menu drawer opens by its button, on a page
  with no Back, and by a swipe in from the left edge (`watchEdgeSwipe`) where nothing
  sent you to the page (chosen from the menu, or opened by its address: the
  entry's `kosRoot`); it shuts by a swipe back to it, and
  holds Refresh as a row of its own (the pages update live, so there is no
  pull to refresh); notes come in under the bar, off what is pinned to the
  bottom, under whichever bar is at the top (`--top-bar-h`: the page's bar
  where it takes the phone bar's place, `--page-bar-h` tall); a list's
  BulkBar sticks under the page bar (`--page-bar-h`), opaque, so its verbs
  stay in reach as the rows scroll; what hangs from the window's height
  (the drawers, a list's sheet, the chat list) keeps its head off the
  status bar and its foot off the home indicator; a tapped row keeps its
  time (a row's actions take the time's place only under a pointer that
  hovers); a page's tabs wrap to a second line; Settings picks its section
  from a list rather than a strip of fifteen; Back lands where you were on
  a page that reads its data again (`keepScroll`), and a reload with
  settings not yet saved asks first;
  the chats are a stack of two (`phonestack.ts`): the list is the page,
  a chat opened is a layer pushed in from the right over it, which never
  moves, and Back slides the layer off again (at once under reduced
  motion); over an open chat the list is a drawer of its own, clear of the
  status bar and the home indicator; a project's or a blob's panel is a
  sheet from the foot, the chat's bar in sight over it, and a project's
  chat has no list over it: its back goes to the project's page, which
  lists its chats and scrolls as one;
  a list table is a card of two lines (`stackOnPhone`), its title and
  actions over its facts, a time said with its column's name.

## Motion

- **One spring** for anything that moves into place: stiffness 420, damping
  38, mass 0.9 (`spring` in `@kos/shared`'s design tokens; SwiftUI
  `.interpolatingSpring(mass: 0.9, stiffness: 420, damping: 38)`).
- **One ease** for fades and small slides: 180 ms, cubic-bezier(0.32, 0.72,
  0, 1).
- Hover 140 ms ease-out; press 80 ms to 0.97 (`HOVER`, `PRESS` in design.ts,
  `--hover`, `--press`, `--press-scale` on the web). `kit.css` gives every
  control these and the one focus ring at no weight (`:where`), so a control
  with nothing of its own still answers; a row that spans its list answers
  with its fill and does not shrink.
- A page arrives there from its first frame: the one it replaces goes at
  once, the new one settles from a fade most of the way in and an 8 px rise
  (`usePageArrive`; with reduced motion it only fades), so a switch never shows an empty frame. An approval arrives
  and leaves with a fade and an 8 px rise (`rise`), the ones under it moving
  up at once.
- A row's page on a phone is pushed in from the right over its list on the
  spring, from the frame after the tap, and taken back off to the right by
  Back; a finger pulling it from the window's left edge moves it, and lets
  go to shut it or to put it back. A whole page opened from another goes back
  to that page the same two ways, by its bar's Back and by the pull
  (`sender`, `pagepull.ts`): under the finger is a still copy of the page as
  it was left (`stillCopy`: what was in the window, inert, its frames and
  videos only their room, its fields empty: nothing typed is ever in it),
  which stays until the real one is drawn. The last three are kept, none of
  Secrets or of a page that holds a secret, typed or shown once
  (`HOLDS_SECRET`), and all go on signing out, a new theme or a new width; with
  none, the page's name is there. A page whose thing is gone is gone past
  (`gonepages.ts`). A page that is saving, or asks before it goes, waits
  where it lay; a Back that is refused puts the page back;
  asked to move less, it is a cut. A page's bar and tabs stay still as the tab changes. What
  is under them moves past them on a phone, the way the tab lies, on the same
  spring; a finger pulls it there or half way and back (`SubPager`, the
  Inbox's so far), but not from a strip of chips, a field or the window's
  edge, and not while rows are chosen. A desk fades it. A fold opens from
  nothing to its height, holding the room of what is still being read.
- A list says what changed in it: a row that goes fades where it stood as the
  ones under it close up, one that comes rises in, and a list that became
  another (a filter, many rows at once) fades in whole. A pane that goes on
  to the next row brings it in on the rise, so one ask is never taken for the
  last. The kit's `ListLayout` does both; a page asks for nothing.
- Content arrives with a fade and an 8 px rise; something that floats (a
  menu, a popover, a dialog) with a fade and a scale from 0.98. A drawer on
  the window's side travels in from past the right edge on the spring and
  back out past it (`fromSide`), never fading; only the dim fades. A phone's
  sheet from the foot rises from the window's edge on the spring and goes
  back down it (`fromFoot`), never fading; a finger moves it by its
  `translate`, apart from the transform its animation writes.
- What opens over the page also leaves it: a drawer, a dialog, a menu or a
  popover is opened and shut by its `open`, or stands in an `AnimatePresence`,
  never drawn only while there is something to show, which takes it out at
  once. It leaves with the title and content it had, and shut part way in it
  turns round from where it is. Leaving, it takes nothing: no press, no key,
  no focus, which has gone back to what opened it (the kit's `Leaves`, the
  one child of its `AnimatePresence`), and the page under it is pressed at
  once (`leaving.test.ts`, `drawers.chrome.test.ts`).
- Nothing waits on an animation to finish; reduced motion turns them off:
  motion's own through `MotionConfig reducedMotion="user"` at each app's
  root, and every CSS animation and transition by one rule in `kit.css`.
  A sheet is there at once and, let go short, is back at once.

## Words

The same thing is called the same thing on every surface: the dashboard,
Discord, the side panel, KOS for Mac, and in what KOS says.

| Word | What it is | How it is named where it speaks or asks |
| --- | --- | --- |
| KOS | the root, where work is routed from | KOS |
| orchestrator | a project's own thread, one per project, which plans the work and hands it out | "Garden orchestrator"; inside the project's own rail or channel, Orchestrator |
| agent | a chat inside a project, doing a piece of its work | its title ("Fix login"); on the dashboard a project's are its Chats (its page, its rail, a card's count); "agent" is its kind in `/agents` and what KOS says |
| blob | a standing helper with a face and a thread of its own: "a helper that looks after one thing for you" | its name, never "agent"; its tools are offered in plain groups (Files and folders, The web, Memory, Schedules, Projects and tables, Messages and chats, Run code, Secrets, Your computer), Everything and None as the two named scopes, the families under Tool families |
| build | coding work KOS runs in a folder | its folder; never "coding agent" |
| chat | anything else: a chat at the root, a surface's own stream | its title |
| schedule | what KOS runs on its own, on a timer | "Schedule" everywhere in the dashboard: the page, its tab, New schedule, the editor; never "cron" or "job" in words the owner reads. The cron line and an id are for a tooltip; the words are `scheduleWords` ("Weekdays at 8:00 AM"). The editor picks when (Every day, Weekdays, Some days, Every few hours, Every few minutes, Monthly) and writes the line; the line itself is "Advanced: write the line", checked as typed (`cronProblem`) |
| Inbox | the one queue of what waits on the owner | Inbox: the nav, Home's panel, the palette; "Approvals" only as the group of asks inside it |
| step | one thing KOS did along the way (read a file, fetch a page) | by what it did, from `toolWords` (`@kos/shared`): "List files", "Save a secret", with what it was done to after it (`stepLine`); never the tool's name ("files.ls"), an id or its arguments, which are for a tooltip and Details |
| memory's sub-pages | what KOS remembers, by what the owner looks for | Claims (its open questions at their head, To decide a filter), Notes, Conversations; Upkeep and Other apps are cards in Settings, Memory; one remembered thing is a claim, said by its words, its key in mono in its pane; a claim not in the owner's own word says so (Inferred, From outside) |
| when KOS asks for a secret | how often an owner's yes on a secret lasts | Every time, Once per request, Once per site |
| sites KOS may reach | the hosts KOS fetches from without asking | "Sites KOS may reach" in Settings, Security and Permissions, and in an ask ("example.com is not one of the sites KOS may reach"); never "allowed hosts" or "allowlist" |
| the model for thinking, the cheap model, the screen model | the three routes a turn's models go by | those words in Settings, Models, the composer's model chip and a schedule's Model; never "reasoning route" or "cheap route" |

Maintenance, where KOS repairs itself, is a project and goes by Maintenance.

KOS's own schedules each go by one name on every page: Memory: Read,
Memory: Tidy, Memory: Condense, Backup, Faces, Improve (`SYSTEM_SCHEDULES`
in `@kos/shared`). In a log or a list of who said what, KOS's replies are
KOS's and the owner's are You; "agent" is a project chat's kind, never
KOS's.

A kind as a tag is in sentence case, from one table (`KIND_WORDS`,
`kindWord`): Project, System, Orchestrator, Blob, Turn, Schedule, Tool, Doc,
Deck, Login, API key. A thing is named by its name, never its slug ("Plant
watcher", not plant-watcher; "Reading log", not reading_log); an id or a
slug is for a tooltip. Every trash says Restore, Delete forever and Empty
trash; a restore says so in a toast ("Restored “Old memo”"). A list of
projects is by name, KOS's own last; KOS's own schedules are grouped as
KOS's upkeep. Files hides KOS's own files (its database and profile) until
Show KOS's files.

A name the owner gives (a project, a schedule, a secret, a blob, an
artifact) is checked one way (`checkName` in `@kos/shared`), by the server
and by the form as it is typed: empty, longer than 80 characters (an
artifact's title 120), a line break, no letter or digit, or another's name
in any case, each said in one sentence on the field ("There is already a
project called “Home lab”. Pick another name."), with Create held while it
stands. Enter submits every form. An error is said in words (`errorWords`):
"There is no file or folder called “notes.md”", never a store's ("UNIQUE
constraint failed"), a tool's ("ENOENT") or a host's path; the raw text is
under Details. A list shows where its rows will be while it is read
(EmptyState's `loading`) and says it is empty only once it has been.

When something happened is said one way (`timeWords`): "just now", "5m
ago", "3h ago", "2d ago", "in 25m"; a clock time is `momentWords`'s ("Tomorrow
8:00 AM"). A schedule's next run is its clock time, its last run how long
ago or "Never run".
An approval says who asks by that name, on the dashboard, in #needs-you, in
the channel it was asked in and in a DM.

## Copy

The interface is labels and values. A control explains itself through its
label, its grouping, its value, its placeholder, its unit and its state;
a sentence under it is a failure of the control, so fix the control first
(a better label, the default as the placeholder, the unit in the field, a
state pill).

- **No explainer prose, at any width.** No sentence that says what a
  setting is, how a thing works, where else it is set or what the page is
  for: not under a setting, a card's or a section's title, a page's or a
  sheet's title, a field, or an empty list. No footnotes, no "saves as you
  go" notes, no narrated headlines.
- **What may stay, as one short line.** A state (Last update, what opens
  the vault, "On, MacBook"); a warning; what a press does that the label
  cannot say ("Sign-ins stay", "A new one signs out every remembered
  browser"); consent, whole and at every width (what KOS reads, posts or
  runs without asking, and what always asks); a limit that bites ("0 is
  off", "Never fewer than the steps in a turn"); what to type when the
  placeholder cannot show it.
- **Steps done elsewhere go behind one How to.** Installing an app, making
  a provider's app in its console, Add to Home Screen, pairing: one `HowTo`
  disclosure per thing, shut until asked for, never paragraphs in the row.
  What is typed or pasted here (a code, a command, a field) stays outside
  it, and so does any warning or consent, except a warning about a step,
  said in that step.
- **How it works goes behind the info mark, or goes.** The few things worth
  knowing that are none of the above sit behind the info mark beside the
  name: `about` on the kit's `SettingRow` and `SettingsCard`, a button in a
  44 px box, `aria-expanded` over the words it opens, in the Tab order. Most
  rows have none. It is never the only place a warning or consent is said.
- **A confirm** is a title that names the thing and the action ("Delete
  Recap?"), one line of consequence only when it is for good or reaches
  outside KOS, and a button that says the verb. **A toast** is a few words;
  its second line only when it says what to do. **An error** says what
  happened and the one thing to do.
- **An empty list** is a title and at most its one action, at every width. A tab's strip of
  facts is label and value; a line under a value only when it is a state or
  a consequence.
- **The ratchet.** `copy.test.ts` counts each source file's description
  words (`copyscan.ts`: `description`, `sub`, `subtitle`, `hint`, `note`,
  `detail`, an `EmptyState`'s body, `.hint` and its kin, a toast's and a
  confirm's line, a long placeholder, an option's line, and any sentence
  held loose in a constant or a function's answer) and its words behind
  info marks and How tos against `copy.ceiling.json`. It reads source, so
  a string the host sends is not seen: read the screen too. Writing
  the file only lowers a ceiling and never lists a new or renamed file.
  New copy that needs a line says which of the kinds above it is, in the
  PR, and raises its file's ceiling by hand.

## The face

KOS is its face: the blob, alive (it breathes, looks, blinks) in every
window of its own. The bar the extension draws into a web page carries a
still of it, drawn in the page's own shadow root, the page being someone
else's. It leads a window's head (36 in the extension, 42 in
KOS for Mac, 22 beside the dashboard's wordmark), sits in the session bar
while KOS works, and in a consent sheet at 54 in a halo. On the dashboard
the brand is the face and the K-OS wordmark; everywhere else the name is
KOS.

A blob's outline grows from its name, or from a word it is given: a few
broad lumps, eased back until it bulges out all round (`shapeOf` in
`@kos/shared`). KOS keeps the plain gumdrop unless the owner gives it a
word under Settings, General, Appearance. KOS sends its face, as set there, to the
extension and KOS for Mac (the `face` frame, [computer.md](computer.md)), so
all three draw the same KOS; each draws a KOS by the face it sent, and the
default one for a KOS that has sent none.

## Chat

The dashboard's chats, the side panel and the KOS for Mac chat window are the
same conversation, drawn the same way, the dashboard's numbers on all three;
the window draws it natively, and shows LaTeX as written.

- **Header:** one bar of 56 on a phone, in Chrome, on the Mac and the
  iPhone (`ChatHead`, held to `chatpieces.json`): the face at 32, who is
  there at 15/600 with the amber marks beside it, the chat's name at 13
  under it. A state never takes the name's place.
- **Empty:** the face at 72 and the things to ask, no sentence; out of
  reach, the face asleep, and why only where no header says it (`EmptyChat`).
- **Type:** the words, the owner's and KOS's and the box's, at 15, line
  1.45; table cells 14; code blocks and table heads 13; chips, notes and
  a mark's count 12. KOS for Mac keeps them in `ChatType`.
- **Spacing:** 12 under the owner's words whatever follows, 24 over them
  and under KOS's, 16 at the column's sides, 8 between blocks of a reply; a
  list indents 19. No room is kept for what a message can do.
- **A long chat:** KOS rereads its newest messages (chat memory); what it
  lets go stays in the thread for the owner, above a line, and a full chat
  memory is a quiet meter, not a warning. The thread opens on its newest
  stretch, Show earlier at its top and Jump to latest at its foot; it is
  first drawn there, never at its top for a frame. An empty one is drawn
  as New chat's landing is, a face and a title. On a phone KOS's words take
  the column's whole width.

- **The owner's message:** a bubble on the right, at most 88% of the
  column, padded 9 by 12, the accent at the strong tint over `panel-2`,
  radius 14 with its bottom right corner 4. Words in
  `text`, not on solid blue, read as the same markdown KOS's are, so a link
  pasted is a link and a formula is typeset. A long one folds to its first
  lines under a fade with Show more (`Fold`): at a desk past 12 lines or 800
  characters, showing 8; on a phone past 9 lines or 600, showing 6. Its
  files stay under it, and opening it is kept while the page is open.
- **KOS's reply:** prose on the page, no bubble.
- **Markdown:** headings at the words' size, set apart by weight, lists
  that nest (disc, circle, square; a, b under numbers), code spans at nine
  tenths of the words on `panel-2` at radius 4 (KOS for Mac gives them the
  tint alone), code blocks on `panel` with a line at radius 10, padded 10
  by 11, their language and Copy over them, a long one folded with Show
  all, links in the accent and underlined, quotes with a `line-strong`
  rule, LaTeX typeset, references as `violet` chips, tables with a `muted`
  head and a `line` under each row, words broken between words and never
  inside one, scrolling sideways when wider than the column. A grid without a head line stays as the text it is.
- **Steps:** a turn's tool calls are one capsule chip over its answer, 12
  under what came before: 24 high and 12 under a pointer, 28 and 13 under a
  finger. While the turn runs it is the accent on its tint and says the step
  it is on; over, "3 steps", with "1 failed" in `danger`. It opens to a row a
  step, 6 under it: a card on a desk's thread, flush with hairlines on a
  phone and in a side panel. The dashboard's rows open to their arguments
  and result. A step with no word beside it ran; one that did not says so.
- **Message box:** one box, `panel`, radius 14, padded 8 (12 at its
  start), the field borderless inside it over one row 32 high: at the left
  the plus and one 28 high chip, at the right one round button, 6 between
  each. Send is the accent, `line` with a `faint` arrow when there is
  nothing to send; the microphone is bare, `accent-dim` while it hears
  hands-free and its sign filled, `text` on `panel-2` while muted; Stop is danger's tint. The
  whole box takes the focus ring. On a phone with nothing to send it is one
  line, a capsule 48 high: the plus, the field, the microphone. What comes
  fades in where it stands, the box's height moves, and nothing else does
  ([components.md](components.md), `MessageBox`). Its hint, in `faint`, is
  "Message KOS"; its plus teaches `/` and `@`. The sizes it is drawn to on
  every surface are `look` in `packages/shared/fixtures/composer.json`.
- **Chips:** 12, `muted` on a `panel-2` capsule with no edge, padded 3 by
  10, 24 high; the accent's tint when on. A long one is cut at its end,
  never in its middle, and in KOS for Mac the app in front keeps its room
  longest.

### A message's menu

The same on the dashboard, in Chrome, on the Mac and the iPhone, its words,
order and sizes held to `menu` in `packages/shared/fixtures/chatpieces.json`.

- **At rest nothing stands under a message**, but the word of what became of
  it (Queued, Not sent).
- **A finger** holds the words 500 ms: they are lit, and on a phone's
  dashboard the menu is a sheet from the foot, headed by their first line and
  their time. In KOS for Chrome and on anything wider it opens under them,
  over them where there is no room, or at the finger where they are taller
  than half the window. Links, pictures, files and code keep their own
  presses. Its rows are 44, words only.
- **A pointer or a keyboard** finds one round ⋯ of 26 beside the message, on
  hover or by Tab: left of the owner's bubble, in the gap under KOS's words.
  Its menu hangs from the ⋯ itself, edge on edge, 6 off, as a hold's does from
  the bubble or the ground lit under KOS's words.
  Where Copy is all there is, the mark is Copy itself.
- **What it holds.** The owner's last: Copy, Edit, Retry. An earlier one:
  Copy, Edit in new chat. Any while KOS works: Copy. Queued: Copy, Edit, Drop; another's, on
  the dashboard: Copy, Drop. One of files alone has no Copy. Not
  sent: Copy, Edit, Retry. A reply: Copy and, on the dashboard where its turn
  changed something, Undo changes…. A finger's has Select text after Copy.
- **Edit is in the message box**, its first line there "Editing" or "Editing
  in a new chat", on the words' own edge, whose × (or Escape) puts everything
  back; a quote and files are under it, then the words. Why KOS did not take
  it stands over the box, as every line of KOS's there. The draft and files
  there come back once it is sent or let go. What sending replaces is at 0.4
  and has no menu.
  The message's own files go along, named in the box. A command is words.
- **Edit and Retry replace the last exchange at most.** Anything earlier goes
  to a copy of the chat, and this one stays whole; so does the last once
  another message has come after it.
- **A queued message** edited leaves the queue for the box. The × sends it
  back to wait as it was, whatever the box had come to; from the press on it
  is kept on the device until it is sent, sent back or dropped. After a
  reload, or while KOS is away, it is Not sent; on the Mac and iPhone its
  words stand in the box. Drop, in red and last, lets it go
  at one press. On a device one with files has neither.
- **The time** heads the menu where it has no room beside the words: under a
  finger, and for the owner's at 640 or narrower. Else it is beside the ⋯.
- **Refused,** nothing is cut: why is over the box, and the words are an edit
  in it again.

## Changing it

Change `design.ts` first, then the three declarations, then this page. The
test names the surface and the token that disagree.
