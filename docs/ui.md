# The UI language

One dashboard, built from a few parts used the same way everywhere. This is
the list of parts, the rules for using them, and the audit that produced it.

## Parts

Where each one lives, in the dashboard, KOS for Chrome and KOS for Mac, is
[components.md](components.md); most are in `@kos/kit` (`packages/kit`).

- **Page frame** (`frameOf` in `routes.ts`): a workspace (a chat, a
  project, a blob's page, the files) is full, edge to edge with its own
  panes, keeping the gutter on a phone (Files alone goes to the edge); a
  list or a manager (the Overview, the Inbox, the indexes, Memory, Runs)
  and an artifact or page open full size take the whole width inside the
  page gutter; Settings is a centred column. No page sets its own margins.
- **Page bar** (the kit's `PageBar`): one 48 px row on every page (52 on a
  phone), sticky: back only when the page was opened from another, a
  breadcrumb ending in the page's title, one status chip only while
  something asks for attention, a search where there is something to
  search, the actions, a ⋯ for the rest and the primary last. What a page
  is for, and its facts, are in a details card its title opens. On a phone
  it is the only bar, the sidebar's menu button in its leading place.
- **Tabs**: a page's tabs (Memory, Runs) are `PageTabs`, a line under the
  head with the open one underlined. Choices over a list (filters, kinds,
  the ways to add a skill or a server) are the kit's `Chips`, the current
  one pressed.
- **Card**: a boxed section with a small uppercase title, an optional count,
  a Pill or an action at its right, then its body. Columns are stacks of
  cards: the blob page, the project page. A page-level panel on the
  Overview is the same box with a bold title, since there it is the page's
  own content rather than a section of something. A count beside a title
  is the kit's `Count`, wherever the title is.
- **Field**: a label, the control, then one line under it: a hint on what to
  put there, or an error in the danger colour when it cannot be sent as it
  is. Labels are sentence case, small and semibold. `required` puts a red
  mark on the label, and the form's submit stays off until every required
  field is filled. Several controls under one label (swatches, a tool
  list) use `group`, so the label is a heading and not a `<label>`.
- **Pill**: a state in a word, coloured by what it means: `ok` on, `warn`
  paused, `danger` failed, `accent` working, `muted` anything else.
- **Tag**: a fact in a word or two: a tool family (mono), a memory scope, a
  model class, a type. Never a button. A filter chip that can be pressed
  is the kit's `Chips`, which is a different thing and looks like one.
- **SchedulePicker** (`SchedulePicker.tsx`): when something runs, as
  choices (daily, weekdays, the days you pick, hourly, minutes, monthly)
  with the line it writes read back in words, and the line itself to edit
  for anything the choices do not cover. Every place a schedule is set uses
  it; nowhere asks for five fields cold.
- **ConfirmButton**: anything that cannot be undone asks once, in a small
  window beside the button, with one line on what goes and the choice. Not
  a dialog in the middle of the page, and not a button that changes its
  words on the first press. Every delete on the site uses it: a chat, a
  project, a blob, a schedule, a file.
- **Empty**: what a list or panel says when there is nothing in it: a title
  and a line in a dashed box, or inside a card, which is already the box,
  one quiet line (`inline`). A blank reads as broken; an answer does not.
  A hint that is not about emptiness (Loading, a note on a field) stays a
  `.hint`.
- **Hints** are in the secondary grey (`--muted`) at the base size: the
  faint one did not read at 13 px.
- **Links to things** (a project, a page, a site, a chat) are the kit's
  `RefChip`, drawn as a reference in a message is.
- **States as a dot alone** are the kit's `StatusDot`: a thread, a build, a
  module, a session.
- **Drawer** (`Drawer.tsx`): anything with more than a field or two opens
  in the panel that slides in from the right, with the page still beside
  it: a schedule, a project's details, a new project, a new blob, a blob's
  edit. A modal is kept for the small blocking questions only: rename
  this, hand this off.
- **Buttons**: `.btn`; `.btn--primary` once per form, last; `.btn--sm`
  inside cards and rows; `.btn--ghost` for the quiet choice; a delete is
  `.btn--danger` and asks through `ConfirmButton`.
- **Form actions** (`.drawer-foot` in a drawer, `.rename-actions` in a
  dialog): right-aligned, Cancel then the primary; a destructive one
  (Delete, Forget) alone at the far left in `.foot-start`. The order on
  screen is the order in the markup, so Tab follows what is seen.
- **Times**: a clock time is `clockWords` (the reader's 12- or 24-hour
  clock, "9:41 AM"), a moment in a list or a schedule `momentWords` ("9:41
  AM" today, "Tomorrow 9:41 AM", "Mon 9:41 AM", "Nov 19, 9:41 AM"), both in
  `@kos/shared`; how long ago is `agoWords`. A time token in KOS's words is
  `readerTime`, the same shapes. Nothing writes `toLocaleString` itself.
- **Uppercase** is for section and card titles and table column heads, and
  nothing else. Form labels are not uppercase.
- **Faces** (`Face`, from `@kos/kit`): a blob's or KOS's face, at 16 to 18 in rows, 26
  in list rows, 44 to 72 in a head. Its hue is the column's accent on the
  blob page (`--blob-h`).

## Words

One word per thing, wherever the owner reads it.

| Thing | The word | Not |
| --- | --- | --- |
| Entries of what was said, kept in memory | Log, log entries | moments |
| Where a claim came from | from you, from KOS, from a chat | a bare "KOS" or "you" |
| Memory's three jobs | Read, Tidy, Condense ("Memory: Read" outside Memory) | kos.memory, kos.dream, kos.observe, the dream job |
| KOS's other jobs | Backup, Faces, Improve | kos.backup, kos.face |
| When things run on their own | Schedule | Jobs, crons |
| What KOS did | Runs (the page; History, Schedule and Builds its tabs); a run is a turn, a job, a check or memory | chat #id |
| Something that did not work | failed | error, Failures, What broke |
| What waits on the owner | Inbox; inside it, Approvals | Tool approvals; "Needs you" is only the Overview card's title |
| KOS's own project | Maintenance, under "KOS's own" | a fourth project |

## Audit, 2026-10-18

What a walk through every page found, and where each item stands.

| Where | What was off | Now |
| --- | --- | --- |
| Blob page, right column | Plain lines, no hierarchy | Hero, cards, pills, tags (#355); the model for the rest |
| New blob, New project, New schedule, Configure, Hand off | Labels in two styles, no sign of what is required | One `Field`, required marks, errors in place of hints |
| Project page, right column | Bare uppercase heads with no box; a plain head | Cards, and a hero like the blob page's, in the project's own colour |
| Inbox, nothing waiting | Its own empty state | `Empty` |
| Files, a file's header | Icon, name, meta and buttons spread across the width | Grouped left, actions right (#357) |
| Face colour | A hue slider | Swatches and an in-page picker (#352, #354, #358) |
| Blobs index, Overview Blobs panel | Markdown marks in the last-said line | Stripped |
| Settings | Its own `Field` with larger labels, and uppercase labels inside Models | On the kit's label and hint |
| Overview panels | Bold heads with "All →" | Kept: the page-level card style |
| Memory, Runs, Projects | List pages: filter chips, tables, a card each | Consistent among themselves; chip stays the pressable one |
| Chats | Its own rail and landing | By design; not a list page |

## Next

The Overview panel head as the card's bold variant; any remaining chip that
cannot be pressed becomes a `Tag`; the Memory and Runs tab bar as one
component.
