# Artifacts

What KOS makes for the owner to read and use: a budget's dashboard, a brief
for the partners, a deck for a meeting, a sheet of expenses. KOS keeps each
one's content as files in its own folder (a deck's slides, a doc's sections,
a sheet's workbook, a page and its data), assembles them into one HTML
document, and the dashboard shows it live, in a frame that can reach nothing
but the artifact's own project.

Pages written before artifacts as JSON widget specs still render on the
widget renderer, unchanged, as pages.

## Four kinds, one store

Every artifact is drawn as one HTML document, assembled from its files (Kept
as files, below), and runs in the same frame. Its kind says
which runtime KOS inlines beside it and which design defaults it starts
from. The agent writes content in the kind's simple structure; the runtime
does the hard parts.

| Kind | What it is | The agent writes | The runtime (`packages/ui/pagelib`) does |
| --- | --- | --- | --- |
| `page` | an app, dashboard or tool | any HTML, with `window.kos` for data, `react` and `charts` if named | nothing: the kit's look, as pages always had |
| `doc` | a report, plan, memo, brief or guide | one `<article data-doc>`: a header (`.kicker`, h1, `.lede`, `.byline`), h2 sections, `<span class="fn">` footnotes, figures, `blockquote.pull`, `aside.callout` | `kos-doc`: the reading column (41.5rem, centred) and type (serif heads at a regular weight, the sans at 16 px), tables and long code running out of the column to the right, the byline as grey chips, numbered notes collected after the text, numbered figures, a table of contents at four or more sections (a rail of dashes at the left when wide, folded above the text when narrow), and editing in place |
| `deck` | slides | one `<main data-deck>`, a `<section>` per slide, `<aside class="notes">` for presenter notes; slide classes `.title`, `.statement`, `.split`, `.closing`, `.bleed` | `kos-deck`: 16:9 slides fitted to the frame and sized in container units, keys, clicks and swipes, a counter, a grid of slides, a notes panel, presenting, and a reading layout on a phone in portrait |
| `sheet` | a spreadsheet | one `<script type="application/json" data-sheet>` holding a workbook: tabs with typed columns and rows, a live `source` table, or a `pivot`; `totals`, `freeze`, `charts` | `kos-sheet`: the grid with frozen header and columns, formulas (references, ranges, other tabs, and 37 functions: figures, lookups, dates, text), sorting, filtering, number formats in tabular figures, totals, pivots, charts from ranges (each on the tab it names), and editing: cells, pastes, CSV imports, columns and rows, with undo |

The workbook's shape is `SheetBook` in `packages/shared/src/artifacts.ts`,
and `artifacts.write` refuses a kind without its structure (a doc with no
article, a deck with no slides, a sheet whose data is not a valid workbook)
with the reason. The runtimes are KOS's own build, inlined like the
libraries, and each is small: about 17 KB for the doc, 15 KB for the deck,
80 KB for the sheet (its formula engine and editing), minified.

## Kept as files

An artifact's content is data, kept by path in its own folder, not one blob
of HTML (`systems/artifactfiles.ts`). Each kind keeps a fixed set of files:

| Kind | Files |
| --- | --- |
| `deck` | `deck.json` (`{ slides: [ids in order], notes: { id: text } }`), one `slides/<id>.html` per slide (its one `<section>`), and `deck.css` |
| `doc` | `doc.json` (`{ sections: [ids in order] }`), one `sections/<id>.html` per section (the header first, then each `<h2>` and what follows it), and `doc.css` |
| `sheet` | `book.json`, the workbook (`SheetBook`) |
| `page` | `index.html`, with `datasets/<id>.json` or `.csv` and `sources.json` for a page that shows data kept with it |

A typed kind may add `shell.html`, the page around its content, which marks
where the content goes with `<!--kos:content-->`, once, inside its region
element (`<main data-deck>`, `<article data-doc>`, the sheet's
`<script type="application/json" data-sheet>`); and its stylesheet,
`deck.css`, `doc.css` or `sheet.css`, plain CSS with no marker and no
`</style>`, which KOS puts first in the head as a `<style>`. One file, `index.html`, is a
whole document of any kind: a plain page, and every artifact from before files.

Beside the files is `manifest.json`, KOS's own index: the kind, the title,
the version, and each file's path with a hash of its content. The `pages` row
names it as the artifact's path (`<owner folder>/<id>/manifest.json`); one
kept as one document is `<owner folder>/<id>.html` as before.

**Writing a folder.** The files go first into a hidden folder beside it
(`.<id>.<pid>.<time>.tmp`, `<time>` the write's own, which its row carries;
a name already there gets `-<n>` after the time), then the version is kept in `.history`, then the
folder is put in place: the old one renamed aside (`….tmp.old`), the new one
renamed in, the old one removed. So a crash leaves history at or ahead of
what shows, never behind it. A second rename that fails puts the old folder
back, and a row that fails to be written after the swap swaps back; the old
folder is removed only once the row names the new one. At start KOS puts
back a folder set aside (`recoverFolders`) only where the artifact's row
names that folder, it is gone, and what was set aside is a real folder (no
link) with a manifest KOS reads; lets go of one whose row names the folder
there now and was written at or after its time (the crash came after the
row); and lets go of a staged folder once its writer's process is gone or it
is an hour old. A staged folder is this process's own only if it was made
after the process started, since a container's pid repeats across restarts.
Anything else is left alone.
Between keeping the version and the swap, a crash leaves the version kept and
the old files showing, until the next write. A folder already there that is not the
artifact's own (one of the owner's, named as an artifact's id) is never
written over: the first split onto it is refused, naming it.

**Reading a folder.** Each file is opened through the workspace's jail
(`resolvePath`, which refuses a link anywhere on the path) without following
a link (`O_NOFOLLOW`), and read only when the open handle is a plain file;
staged files are created the same way (`O_CREAT | O_EXCL | O_NOFOLLOW`), so a link planted in an artifact's folder pulls nothing from outside
into the frame, KOS's reads, an export or the phone; an artifact with one is
not read, and `artifacts.files` says why, as it does for a missing file or a
manifest that is not one. A file whose content is not what the manifest's
hash says (changed on disk outside KOS) is still drawn, and
`artifacts.files` names it (`changedOnDisk`).

**What the frame draws** is the document the files assemble to
(`assemble`): a deck's slides in `deck.json`'s order inside its
`<main data-deck>`, each notes entry as an `<aside class="notes">` in its
slide, written as text; a doc's sections in order inside its article; a
sheet's workbook in its data script, every `<` written `\u003c` so it can never
end the script; a page with its datasets first in its head, each a
`<script type="application/json" data-kos-dataset="<id>">` (a CSV as
`{ columns, rows }`, every value text) and `sources.json` as
`data-kos-sources`. Everything downstream reads that document as it read the
stored one: the frame, `artifacts.check`, every export, the bridge's
declarations, the iPhone app.

**Stable ids.** Every slide and section carries its id in the drawn document
as `data-kos-part="<id>"`, on its first element, and every sheet tab has an
`id` in `book.json` (KOS gives one to a tab without, from its name, and keeps
it across renames). These are the anchors notes and the Ask bar will point
at. An id is lower-case letters, digits and dashes, at most 48.

**What a write is held to.** Before anything is kept (`writeFiles`):

- each path is one its kind keeps, by a fixed pattern per kind
  (`pathRefusal`): no `..`, no slash but the one folder, no upper case, no
  other name or extension, and never `manifest.json`;
- at most 200 files, each at most 400,000 characters;
- the files make a whole artifact of the kind (`filesErrors`): the order file
  lists exactly the parts there are; a slide is one `<section>` with its end
  tag and nothing beside it; a section leads with its `<h2>` if it has one;
  notes are text under 5,000 characters, and not also in the slide; no file
  carries `data-kos-part` (KOS sets it); a stylesheet holds no `</style>`; a
  shell marks its content once; `book.json` is a valid workbook; a dataset
  is JSON or a CSV; `sources.json` names only datasets;
- the assembled document is what the files say (`assemblyRefusal`): the
  content sits inside the one region element, which ends exactly where the
  shell ends it (so a part cannot close the region early or leave an element
  open over the next), and every part is a direct child of the region, in
  order;
- then the document goes through every check a written one does
  (`validateHtmlPage`, the parsed exits, the doc editor's allowlist, the
  owner's reach), in the same sandbox, under the same policy.

### Versions across files

Every write is a version, as before, now of all the files: a version in
`.history/<id>/<n>.json` holds the files (or, for one document, its body, as
before), the paths it changed from the version before (`changed`), those as
parts in words (`parts`: "Slide 3", "Background", "Tab Budget", "Notes"), and
who made it (`by`: the owner by hand or from the dashboard's menus, KOS in a
chat, or a restore of version n), which `artifacts.history` and the History
drawer show ("KOS in Garden plan: Slide 3"). Preview, Restore, Roll back and
turn undo put back every file as it was, so a version kept as one document is
one again.

**Version events.** Each version, from any road, is told as it is kept
(`PageStore.watch`) on the dashboard's socket, channel `artifacts`:
`{ type: "version", id, version, at, changed, parts, by }`. An open viewer
that is only being looked at draws the new version at once (the parts it did
not change look as they did) with a toast saying what changed ("KOS changed
Slide 3", with View to go to the slide); one being edited says so over the
page before the owner types further, and draws it once they are done. A
version heard while the viewer's own save is on its way is matched to it by
its time, and not told.

### One document, or files

An artifact from before files is kept as it was, one document, and opened,
drawn, edited by the owner, patched whole and written whole as before. It is
split into files only on KOS's first change to one of its parts by path
(`slides/plan.html`, `book.json`), and only when it splits unchanged
(`decompose`): its region into parts and everything around them into
`shell.html`, byte for byte, checked by assembling the files back and
comparing. A slide is named by its id, else by its title (deduplicated), else
`slide-n`; a slide's `<aside class="notes">` moves to `deck.json`'s notes
only when drawing them back gives the same words: words alone, or
paragraphs alone, each of words and inline marks. Notes with a line break,
a list, or words beside paragraphs stay in the slide. One that does not (anything between a deck's slides, a sheet's
data holding a raw `<`, no one region) stays one document, and a change to
a part is refused, saying to change `index.html`. The document it was stays
its version before, so Undo puts it back exactly.

This is the safer of the two ways. Splitting on open would write on a read,
racing the gallery's redraws and the viewer; splitting every artifact at once
would change thousands of documents nobody asked to change. Splitting at the
first change by path touches only an artifact KOS is already changing, keeps
a byte-for-byte check before anything is kept, leaves the old document one
Undo away, and leaves alone what does not split cleanly. `artifacts.files`
shows such a deck, doc or sheet as the files it would become, so the model
sees one shape either way.

## Where artifacts live

An artifact has one owner, as a file has one folder:

| Owner | Where it lives | Made by | Reaches |
| --- | --- | --- | --- |
| A project | `projects/<slug>/pages/` | the project's chats | the project's tables and files, as declared |
| A blob | `blobs/<name>/artifacts/`, beside the blob's file and whatever else it makes | the blob's own thread, `agent:<name>` | nothing: a blob's turn reaches no tables, so neither does its artifact |
| The workspace | `artifacts/` | anywhere else (a memo, a deck from notes) | nothing |

All three are rows of the one `pages` table (`PageStore`, `systems/pages.ts`):
`project_slug` names a project's, the `blob` and `blob_id` columns a blob's,
and a row with neither is the workspace's. The columns were added to the
table as it was, so every older row kept its project or the workspace.

A blob is told apart by its id, not its name. Each blob is given an id when
it is made (`blob_ids`, `systems/blobids.ts`, kept by `RoleStore`), and its
artifacts' rows carry it. When the blob is removed its id is retired and
never given out again, so a blob made later under the same name, from the
root or from a project's chat with `blobs.create`, is a new owner and owns
none of what the old one made. An id is retired only by `remove()`, by a
write that makes the blob again where its file was not, or at boot
(`RoleStore.reconcile`, once, with a log line) for a blob whose folder went
while KOS was away; a file missing for a moment (an editor's rename-save)
retires nothing. A blob row from before ids went to the living
blob of its name, or to a retired id when that blob was gone. `blob_id` is
indexed.

An id is one artifact's wherever it lives, and the store holds that line
itself: a write replaces only a row of the same owner, or moves one from the
owner its caller checked (`SaveOptions.from`), so a write naming another
owner's id is refused and that artifact is left as it was. An artifact that
moves owner takes its versions and captures with it. The kind, description and
fonts are kept with the declarations. A blob's or a workspace artifact may
not declare writes, file reads or a headline.

Who may reach whose, for every artifacts tool (write, list, get, check,
history, rollback; `whyNot` in `tools/systems.ts`), for `files.*` on an
artifact's file, versions and captures (`artifactFileRefusal`), and for an
`@page` or `@file` mention:

- a project's: its own chats, the turn that made the project, and
  Maintenance; never a blob's thread;
- a blob's: its own thread, the owner's own chats at the root and
  Maintenance, as they reach a blob's files; never a project's chat or
  another blob's. "The owner's own" is a turn the owner started at the root:
  not a schedule's run, a guest's words in a channel, or work passed on;
- the workspace's: any chat.

A path is matched folded (`foldedPath`, `store/workspace.ts`): normalized,
in its on-disk case as far as it exists, and lower-cased throughout, with the
id looked up in any case. The workspace can sit on a case-insensitive disk,
where `Blobs/x/Artifacts/<ID>.html` opens `blobs/x/artifacts/<id>.html`; the
fence refuses it on any disk. `.kos/` is refused the same way, as `.KOS/`.

A turn is the owner's own (`ownership`, `kernel/caller.ts`) only when the
door that took the owner's message says so: the dashboard's API (which the
extension and KOS for Mac use too), a surface's message from the owner
(Discord, iMessage), the CLI, a dashboard fix, rewind or fork. A schedule, a
guest, a resumed approval and a fix KOS starts itself are not. A dispatch or
a handoff passes on no more than the sending turn had, attended and owner
alike, read from the call that sends it.

`@schedule`, `@approval`, `@chat` and `@blob` are fenced the same way: the
root and Maintenance see all of them; a project's chat its project's, a
blob's thread its own, and of anyone else's a schedule's line as `cron.list`
gives it and a blob's description without its brief. Lines a mention-gated
Discord room said in between ride beside the owner's words as context and
are never read for mentions.

A blob's own thread is known by its id, `agent:<name>`, and a living blob of
that name, not by its having no project: a blob's chat in a project works
for the project, and stays so after the project is deleted.

`artifacts.list` leaves out what the chat may not read. A write whose `id`
and `spec.id` differ is refused. A guest's turn has no artifact or file tool,
and a guest's mentions show nothing but the channels they name.

When a blob is removed its file goes and its folder stays with the work in
it, as its files do, and its artifacts are kept: listed as "Removed blob:
<name>", read but never changed by KOS, and the owner's to look at, restore
or put in the trash like any other (below), by its row, so one whose file is
already gone is let go too. Their viewer offers no way to the blob's page,
which is gone, nor Edit with KOS.

## Managing artifacts

The owner renames, copies, moves and deletes artifacts from the dashboard:
the viewer head's menu, each gallery card's menu and the trash's rows
(`ArtifactManage.tsx`).

- **Rename**: a new title (120 characters at most), description (280), or
  both, trimmed, in a small dialog; an older widget page has a title only.
  The id stays, so `@page:` mentions, the chat's artifact cards and links
  still find it, and the rename is kept as a version. A rename checks
  nothing of the document, which it leaves as it was, so an artifact written
  before a rule it would now fail can still be renamed.
- **Duplicate**: a copy beside it, the same owner's, titled "<title> copy"
  under the first free id `<id>-copy`, `-copy-2` and on (free in any case).
  The copy's history starts with it; the original's stays its own. It is
  written as any new artifact is, every check held, and without the
  original's headline, so the project's card shows one figure.
- **Move**: to any project, the workspace, or a living blob, which becomes
  its owner. Ids are global (one artifact's wherever it lives), so the id and
  every reference to it are kept, and its versions and captures go with it.
  Its document is not checked again, but what it reaches is, against the new
  owner: one that writes, reads or sheets its project's tables, holds a
  headline or reads its files, or an older widget page, stays where those
  are, so a move hands it no data. Nothing goes to a removed blob, and the
  dashboard files nothing in Maintenance, which is KOS's repair shop (a
  Maintenance chat may still move within its own reach). Its versions and
  captures move first, then its file and row, and a failure part way puts
  back what moved. An id is told apart from another in any case, as a disk
  that ignores case tells their files apart: an id that is another's in
  another case is refused for a new artifact or a move.
- **Delete** moves it to the trash (`pages.trashed_at`), never deletes it.
  A trashed artifact drops out of the gallery, the rails, the project's
  page list and its headline, the `@` menu and `artifacts.list`; it keeps its
  file and versions as they were, and nothing changes it (a write, an edit,
  a rollback, a rename, a copy or a move is refused until it is restored),
  nor may a new artifact take its id. Opened by its id (a mention, a chat's
  card, a link) it says it is in the trash, with Restore and Delete forever;
  a chat's card for it says so too. KOS, told of one by a mention, hears
  that it is in the trash and not its body.
- **Trash** is a view of the gallery (Trash at the end of its filter bar): a
  list, each row its capture, title, kind, owner and when it went there,
  opening it, with Restore and Delete forever beside it, and Empty trash in
  the head, which empties all of it and says so when the filters hide some.
  Delete forever and Empty trash ask once (`ConfirmButton`) and
  remove the row, file, versions and captures; Empty trash deletes each in
  turn and stops at the first that fails, keeping it and the rest. Nothing in the trash is
  deleted on its own, however long it waits; no purge is decided. Deleting a
  project keeps what of it is in the trash: it goes to the workspace's
  trash, still trashed, with its versions and captures, and without what
  reached the project's tables and files.
- In the trash nothing changes it by any road: `files.*` refuses to write,
  edit, move or delete its file, versions or captures (it can still be read),
  its frame's `kos.write` is refused while its reads are answered, and
  `artifacts.check` and the gallery's redraw leave it as it was drawn.

The routes are `POST /api/artifacts/<id>/{rename,duplicate,move,trash,restore,delete}`
(`move` takes `{ project }`, `"@workspace"` for the workspace, or `{ blob }`;
`delete` only from the trash) and `GET /api/artifacts?trashed=1`. They are
the owner's, behind the dashboard's token like every route, and each is kept
in the audit log as `artifact.<verb>`, refusals too. Like every change the
API takes, they are refused when another site's page asks (`crossSiteWrite`,
`kernel/server.ts`): an Origin that is not the dashboard's own host (or the
one a proxy passes on), KOS for Chrome's or on the allowlist, or a
`Sec-Fetch-Site: cross-site` with none. KOS for Mac and the CLI send no
origin and are let by.

KOS has `artifacts.rename`, `artifacts.duplicate` and `artifacts.move`, and
no tool that trashes or deletes. Each is held to the fence above for
changing, at both ends of a move: a project's chat moves its own artifacts
and the workspace's, never into or out of another project, nor into a blob;
the owner's own turn at the root reaches the workspace and blobs but no
project's; Maintenance reaches all. A guest's turn has none of them, and a
call that a guest's words started is refused. `artifacts.list` leaves the
trash out unless asked (`trashed: true`).

## Exporting artifacts

The owner takes an artifact away as a file from the same two menus, the
viewer's and each gallery card's, which list only what its kind has
(`KIND_EXPORTS`, `@kos/shared` `artifactexport.ts`):

| Kind | Formats |
| --- | --- |
| `doc` | PDF, Markdown, HTML |
| `deck` | PDF (a slide a page), HTML |
| `sheet` | CSV (all tabs, or one; the viewer lists each tab), HTML |
| `page` | PDF, HTML |

The file downloads straight from the menu; while it is made the dashboard
says so, and a failure says why. The route is
`GET /api/artifacts/<id>/export?format=pdf|md|html|csv`, with `&tab=` for one
of a sheet's tabs and `&theme=light|dark` (light unless dark is asked; the
dashboard asks for its own palette for HTML and light for a PDF). It is the
owner's: behind the token like every route, and refused when another site's
page asks for it (`fromAnotherSite`, the reading `crossSiteWrite` makes, for
any method), since a request it started would carry the owner's data off as
a download and print in KOS's Chrome. It refuses what is in the trash, an
older widget page, and a format the kind does not have. The name is the
title's (`exportName`), sent as `Content-Disposition` in ASCII and in full
UTF-8. Each export, and each refusal, is kept in the audit log as
`artifact.export`. The work is `ArtifactExporter` (`systems/artifactexport.ts`).
Markdown and CSV need nothing but the server. HTML and PDF need the
dashboard's build (the runtimes they inline); a PDF, and the HTML of an
artifact that reads (a page, a sheet with a source tab), need KOS's Chrome
too. Where this machine has either missing, the export is refused in words
with a 503 ("KOS's Chrome is not available on this machine, so …"), not
failed; a doc's HTML needs no Chrome. `KOS_CHROME=none` makes KOS find no
Chrome, as on a machine without one.

- **Held as on the dashboard.** What the agent wrote may try to send what
  it reads somewhere, by names no write-time check sees
  (`document["loc"+"ation"]`). So an artifact never runs as a page of its
  own, in a render or in the saved file: it runs in the sandboxed srcdoc
  frame (scripts only: no popups, no top navigation, no forms) inside the
  wrapper whose policy lets that frame hold `about:` documents alone, where
  a navigation, a popup or a request goes nowhere. KOS's renders add a
  sealed tab (`systems/exportrender.ts`), offline from the start
  (DevTools' own network emulation), on the tab and on every frame Chrome
  attaches beside it. Its one document is answered by KOS through the
  request's interception, under a name no resolver knows, so no socket is
  opened for it. Every other request is paused and failed (Fetch), a window
  it opens is closed, and the relay binding is heard only from that
  document's own context, not from the artifact's frame nor anything the
  tab becomes after. What each of the ways out that Fetch never sees meets:
  - a WebSocket: the frame's policy (`connect-src 'none'`), and the tab
    being offline; a print runs no script at all;
  - a preconnect, a DNS prefetch or a prerender hint: the exporter takes
    every `link`, `meta` and `base`, and every frame, object and embed, out
    of the artifact before drawing or saving it (`withoutExits`, `systems/printsafe.ts`), whatever the stored
    lint passed, and the guard refuses making one from script;
  - a navigation's own lookup and connection (Chrome resolves the host a
    frame is sent to, and connects, before the wrapper's policy refuses it):
    the Chrome that checks and exports is launched sealed (`sealed` in
    `ChromeLaunch`, `@kos/browser`): its resolver finds no name
    (`--host-resolver-rules=MAP * ~NOTFOUND`), and every connection, to
    loopback too, goes to a proxy that is not there (`127.0.0.1:9`), but
    the one port KOS serves the check's documents on. These flags do not
    hold WebRTC's UDP; the frame's guard (`RTC_GUARD`) does, and an export's
    offline tab besides. KOS's browser for the web is never launched so. On the dashboard, in the owner's own browser,
    this leak stands as below (What still leaves), held at write time.
  An artifact that tries to leave anyway is left with nothing in its frame,
  and its PDF is refused in words. `artifactexport.chrome.test.ts` plants
  ones that try every way (a computed location, top's, a popup, an image,
  the binding called straight, stored hints, a snapshot that hands back its
  own frames, SVG script, `foreignObject` and a refresh) and counts no
  request, connection or WebSocket on a listener, in a render for HTML, in
  a print, and in the saved file opened from disk.
- **PDF** is printed by the Chrome `artifacts.check` keeps, never the
  machine's print dialog, so nothing asks the owner for a permission. The
  checker's queue (`ArtifactChecker.withBrowser`) runs one job at a time,
  a check or an export, the owner's ahead of the gallery's redraws, each
  held to a ceiling (`JOB_MS`, two minutes) past which the job is given up
  and the Chrome stopped; three exports waiting at most, and each given up
  after 60 s, its tabs closed and its Chrome stopped, since a page that
  spins holds its renderer whatever closes, counted against the three until
  its work has truly ended. The artifact is drawn in its wrapper, its reads
  answered live by the same server-side checks the frame's are and never
  written; then the frame as it was drawn (its markup without scripts, its
  stylesheets, a canvas as its picture) is printed with `Page.printToPDF`.
  That snapshot is read in the artifact's frame after its code ran, which
  can replace every method the reading calls, so it is untrusted text: the
  server rebuilds it with parse5 against an allowlist of what a printed page
  is made of (`systems/printsafe.ts`: no script, frame, object, form, link,
  meta or base, no handler, `srcdoc` or `javascript:`, no `foreignObject` or
  SVG animation, a `use` or link only to `#id`, images only as `data:`, a
  style holding its text and no element, in SVG too, and every `url()` and
  `@import` to anything but `data:` or `#id` dropped, in a style and in an
  SVG paint attribute alike, with its CSS escapes read first, so `u\rl(` is
  `url(`), under its own policy, built as the head's first node, that loads
  and runs nothing, and puts it in a second sealed tab with no request at
  all (`Page.setDocumentContent`), with scripts off and the network offline
  on the tab and every frame Chrome attaches. Each of those locks is proven
  alone (`exportrender.chrome.test.ts`: a control with both off connects,
  each on its own lets nothing through). A Chrome that dies under a render
  or a print refuses the export in words, and the next starts a fresh one. A deck prints by its
  runtime's print rules on 16:9 pages, every slide whole and nothing after
  the last; a doc on US Letter with margins, on white, its runtime's print
  rules keeping a heading with what follows it and a figure, table, quote
  or code block whole where it fits; a page on Letter, KOS's ground to the
  paper's edges.
- **HTML** is one file that opens anywhere, offline: an outer page under
  the wrapper's policy (no network, no connection, `frame-src about:`)
  that runs nothing of its own, holding the artifact's document in the
  sandboxed frame: its markup with its kind's runtime, its libraries, KOS's
  tokens for the chosen theme, the kit's stylesheet and the fonts it names,
  inlined (dropped for their system stacks past 600 KB, which four families
  do not reach), under the frame's own policy and guard. Its `window.kos`
  reaches nothing: a page, a sheet with a source tab, or a doc or deck that
  names `kos` is drawn once in KOS's Chrome first, and what its reads
  answered is frozen into the file, answered from it by the same call. The
  drawing waits, however slow the machine, until the frame has loaded, its
  bridge holds nothing, out or queued, but repeats of reads the frame has
  had an answer to (`kos.pending`, read-only, so a read the frame made but
  KOS has not heard yet is waited for), KOS has none unanswered, and no read new to it has been asked for a second of the
  frame's own time, up to 30 s: a timer in the frame counts it, so one the
  page set for sooner has run first, however late both are. A page that polls is not held up: a repeat of a read already
  answered is not a new one. A read still unanswered at 30 s, one the
  bridge gave up before it reached KOS (`kos.dropped`), or a frame that
  never loads or is too busy to say it has settled, refuses the export in words rather than export it half
  read. Plainly: a read a page first makes more than about a second after
  it has loaded and gone quiet (a timer, a click) is not waited for, and
  is frozen as missing; the export captures what the page reads as it
  opens. A
  write, an ask or a save is refused in words, and with no save no runtime
  offers editing. Nothing of the dashboard goes in: no token, no address,
  only the artifact and what its own reads answered. Served with
  `Content-Security-Policy: sandbox`, so a browser that drew it on the
  dashboard's origin would run nothing there.
- **Markdown** (`systems/docmarkdown.ts`) is the doc's article read with
  parse5 and written as CommonMark with GitHub's tables, task lists and
  footnotes: the header's kicker, title, lede and byline (its chips set
  apart with " · "), headings, lists
  and checklists, tables (with a caption, a spanned cell padded), figures
  numbered as the doc numbers them, pull quotes and callouts as quotes,
  code fenced with its language, links, and `.fn` notes as `[^n]`. A drawing
  (an SVG or canvas chart) has no Markdown; its figure keeps its caption.
- **CSV** (`systems/sheetcsv.ts`) is a tab's values as the sheet works them
  out, with the runtime's own engine (`sheetformula.ts`, in `@kos/shared` so
  the server and the runtime share it): a formula as its result, a pivot as
  its groups, a source tab as every row its table holds now (not the
  frame's first 500), read through the artifact's own bridge 500 at a time
  and one tab after another, yielding between pages, up to 100,000 rows and
  60 s for them all, past either of which the export is refused and the
  table is the place to export from (as it is when a page comes back cut
  short with no row in it); a tab whose read is
  refused refuses the export, naming the tab. TODAY and NOW are the export's
  own time, as the runtime's are when it opens; a date column's date
  arithmetic (a serial) is written as the ISO day it is. Numbers plain, to fifteen digits; no totals row;
  RFC 4180 quoting and CRLF; a UTF-8 byte-order mark so Excel reads accents;
  a text cell a spreadsheet would run as a formula led by an apostrophe.
  Every tab of a sheet with more than one is a zip of a CSV each.

## How an artifact is written

The tools are `artifacts.guide`, `artifacts.write`, `artifacts.patch`,
`artifacts.files`, `artifacts.check`, `artifacts.list`, `artifacts.get`,
`artifacts.history` and `artifacts.rollback`, with `artifacts.rename`, `artifacts.duplicate` and
`artifacts.move` (Managing artifacts, above). The agent's instructions say an artifact is one of the
four kinds, that "make me a doc, slides or a spreadsheet" names the kind, and
that it reads the guide, writes, checks once, fixes what the check reports
in one pass and finishes.

`artifacts.guide({ kind })` returns KOS's design guide
(`systems/artifactguide.ts`): the general part, then the kind's. It is read
on demand, not sent with every prompt. It covers deciding the treatment,
grounding the artifact in its subject and real data, building on KOS's own
tokens and face (the default, so an artifact sits on the dashboard as part
of KOS; only a piece meant to stand apart, a poster or an invitation, writes
a token plan of its own), both themes, type, layout (sections set apart by
rules and space, cards only for discrete objects), charts, being complete at
rest, avoiding the generated look, copy, naming and building cleanly, then
the kind's structure and conventions.

`artifacts.write` makes an artifact from the project (omitted for a new
workspace artifact; omitted on a rewrite, the artifact stays where it is, and
`"@workspace"` moves it out of its project), an id, the kind, a title (a
short name), a description (one sentence), its `files` (`{ path: text }`),
or `html` for one whole document, and what it declares. For one that exists
it writes by path, on the version the model read:

- `{ id, path, content, base_version }`: one file;
- `{ id, files: { path: text | null }, base_version }`: several at once, the
  rest kept, null deleting one (a slide and its place in `deck.json`, in one
  write); a title or declarations given beside them change too, the kind
  does not;
- `{ id, html, base_version, ... }`: the whole of it again, for a redesign.

`artifacts.files({ id, paths?, all? })` lists an artifact's files with the
version they are at, each with its size, and reads those named. It is the
read the model makes before a change. Like `artifacts.get`, it taints the
turn (an artifact may hold outside text it was written from) and counts as a
read of the owner's own data.

**Base versions.** Every change KOS makes to an artifact that exists names
the version it was made on (`base_version`; `artifacts.files` and
`artifacts.get` give it). Made on an older one, it goes ahead on the newest
when nothing it touches changed since: not the files it writes, nor what they
hang on (a slide or section on `deck.json` or `doc.json`, the order), read
from each later version's `changed`. So KOS's patch to one slide never waits
on the owner's edit of another. Where they overlap, or a version between is
no longer kept, or the artifact is one document (one file), it is refused
(`VersionConflict`) naming the version that is live and the files that
overlap, and told to read them again and redo the change on what is there,
never to send back what it read before. A whole rewrite overlaps everything,
by any road: `html`, `index.html` written by path over files, a rollback
(`artifacts.rollback` takes `base_version` too), or an older widget spec,
which the store never writes over an artifact of HTML (a tool, a blueprint, a
task list alike) but for a restore of a version that was one. A blueprint's
import refuses a page id already taken rather than write over it.
So the owner's hand edit made while KOS worked is never written over.

A `deck.json` written without `notes` keeps the notes of the slides still in
it and drops those of slides taken out, and the write's result says which;
`"notes": {}` clears them.

What an artifact declares:

- `capabilities.query`: read-only queries of the project's own tables, on
  unless set false.
- `capabilities.writes`: the tables it may change, each with its editable
  columns and operations (insert, update, delete), named by their physical
  table. A sheet over a table edits through these.
- `capabilities.files`: read text files inside the project's folder.
- `capabilities.ask`: offer a message to the project's chat; the owner
  confirms each one.
- `libraries`: `react` and `charts`, the only two, which KOS serves itself.
- `fonts`: bundled fonts by id, at most four; the kind's own when absent.
- `headline`: `{ label, query }`, the figure on the project's card.

Every write is kept as a version under the artifact's folder, in
`.history/<id>/`, the last 30. `artifacts.history` lists them and
`artifacts.rollback` puts one back, as does Roll back on the artifact itself;
a rollback is a version too, so it can be undone.

### Changing part of one

`artifacts.patch({ id, path, base_version, edits })` changes part of one of
an artifact's files and leaves the rest as it is, so a new title or one more
row costs its own words rather than the whole document again
(`systems/artifactpatch.ts`); `path` is `index.html`, the whole document,
when omitted. Each edit is `{ find, replace }`, where `find` is an exact
piece of the file (as `artifacts.files` returns it) that occurs exactly once, or every occurrence
with `all: true`; or `{ id, html }`, which replaces the one element with that
id whole, found by parsing the HTML with parse5 (an id in a script's text is
not an element, and an element whose end tag is implied is refused). Edits
apply in order to a copy, all or none, at most 50, and a refusal names the
edit and why (missing, or how many times it occurs). The result is the
artifact's files again, that one changed, written through `writeFiles` as
any write is: every
write check, the doc's editor allowlist, the fence on who may change it, the
trash and a guest's words refused as for `artifacts.rename`, and a version
kept. Then, where KOS has Chrome, it is checked as `artifacts.check` checks
it. What comes back is one line (the new version, the file, how many places
changed, lines out and in, bytes before and after) and the check's findings, never
the document. A doc is patched in its stored form: what its runtime draws
(contents, note numbers, anything marked `data-kos-gen`) is not stored, and
an edit that adds `data-kos-gen` is refused. The guide and the agent's
instructions say to patch a targeted change and rewrite with
`artifacts.write` only for a redesign; "Edit with KOS" asks the same.
`files.*` only reads an artifact's document, its folder's files, versions and
captures: a
`files.write`, `files.edit`, or a `files.cp` or `files.mv` onto any of them
is refused and points to `artifacts.patch`, since it would skip every check
and keep no version; and a `files.rm` or a `files.mv` from one, or from a
folder holding one, is refused and points to the owner's trash.

## The owner's edits

A doc's text and a sheet's cells are edited in place. The runtime sends the
edit with `kos.save`, and the server keeps it as the next version
(`PageStore.applyEdit`). Only the kind's own region changes: the inside of a
doc's article, or a sheet's data script. Kept as files, the same edit writes
the same files KOS does: a doc's article split into its sections again by
their `data-kos-part` (a section whose markup did not change kept as it was
written, so the version names only what the owner touched; a new heading's
section named from its words), a sheet's workbook into `book.json`, written
in one form (`bookText`: two spaces a level, a row or a column's format on
one line) so a cell's change is one line's. KOS sees the edit on its next
read.

An owner's doc edit made on an older version, kept as files, is read against
the files of the version it was made on: where KOS changed other sections
since, it goes ahead, the owner's sections and KOS's side by side, and the
answer names KOS's (`merged`), which the viewer draws once the owner is done.
Where they overlap (the same section, or the order), it is refused with a 409
naming the parts. The viewer keeps the owner's draft and says so once, over
the page (the doc's own line says only "Not saved"), with **Keep mine**,
which saves the draft over KOS's change where they overlap and keeps the rest
(`keep: "mine"`), and **Use the new one**, which draws the newest and lets the
draft go. Keeping theirs when both changed the order puts the owner's
sections first, then each section KOS added since; a section the owner
edited stays even if KOS took it out, one they did not edit and KOS took out
stays out, and what still cannot be put together
is said to the owner in their terms. Leaving with that draft held asks first,
in the dashboard's own dialog, from the handler that would leave (a route,
Back, another artifact beside a chat), and staying keeps it; closing the tab
asks the browser's way. A move made by an effect (the frame already going)
asks nothing. A sheet's edit, a doc kept as one document, or one made on a
version no longer kept is refused as before, with the same choice, and there
Keep mine says it replaces KOS's changes whole (`whole` in the 409).

The owner's saves from the page are kept as `{ kind: "owner", via: "page" }`
and shown as "You, in the page": the page relays them under the owner's
gesture, which a script in the page could ride. A version the owner made in
another window is told as "Changed in another window", and a merge says so
too (`mergedBy`). A doc's edit is parsed as the
browser parses it (parse5, `systems/markup.ts`): entities decoded, names
lower-cased, a `>` inside a quoted attribute read as text. It is held to the
elements and attributes a doc is made of; a link may go only to `#id` and an
image only be `data:image/`; a script, stylesheet, handler, `javascript:` URL
(however encoded) or article tag is refused; a style or an SVG paint, mask,
clip, filter or marker holding a backslash (a CSS escape), `image-set(` or a
`url(` to anything but `#id` is refused, as is `<use>` or `<feImage>` naming
anything off the page; and what is saved is the parse
written back out, so a stray end tag cannot end the article early. A
sheet's data is re-serialised with `<` escaped, so it cannot end its script,
and may not change which tables the sheet reads. Then the whole document
goes through every check a write does. A page or a deck is not edited in
place; "Edit with KOS" asks for the change instead.

A save is the owner's: the dashboard relays `kos.save` only while the
owner's hand is in that frame (`ownerIn`: the dashboard's focus is on it and
the browser counts a gesture as active), or within 2.5 s (`DONE_MS`) of the
dashboard's own Done, which covers the doc waiting out the gap between
saves. A Done opens that window only when the owner pressed or typed in the
document since it loaded or last saved, and the window lets one save
through, so a doc only looked at saves nothing on the way out. A press elsewhere on the dashboard, and Discard, Undo or Edit sent
from it, end that leave, so a page cannot turn a click on the dashboard into
a save (`saveAllowed`, `widgets/frameheight.ts`). The dashboard sends the version the edit was
made on (the record's `updatedAt`); if KOS or another window saved since,
the server answers 409 and the dashboard says so and offers a reload rather
than overwrite the newer version. An edit that changes nothing is refused,
and an artifact takes one edit every 2 s (`EDIT_GAP_MS`); the sheet runtime
spaces its saves to match.

### Editing a doc

Edit makes the doc editable where it is drawn, block by block, as Notion or
a document editor does (`ui/pagelib/docedit.ts`, its operations in
`docblocks.ts`). A block is a paragraph, a heading, a list item, a to-do, a
quote, a callout, a code block, a toggle, a table, a figure or a divider.
Beside the block under the pointer, "+" adds a line below with the "/"
menu open, and a handle drags the block (or the blocks picked) to another
place, a line showing where it lands; pressed, the handle opens the block's
menu: turn into another kind, a callout's colour, a code block's language,
duplicate, move up or down, copy a link to it (`#id`, which pasted over
words links them there) and delete.

The "/" menu, at a word's start, inserts any block: text, three headings,
bulleted, numbered and to-do lists, a toggle, a quote, a callout, code, a
divider, a table, an image from a file, or a mention. Markdown at a line's
start does the same (`#`, `##`, `###`, `-`, `1.`, `[]`, `>`, `>>`, `!`,
three backticks, `---`), and around words (`**bold**`, `*italic*`,
`~~strike~~`, `` `code` ``). A bar over a selection turns the blocks it
touches into another kind and sets bold, italic, underline, strike, code, a
link to one of the doc's headings, and a colour or a highlight from KOS's
tokens; Cmd+B, I, U, E, K and Cmd+Shift+X do the same. Enter splits a
block (a heading's end goes on as text, an empty list item leaves its list,
an empty last line leaves a callout or toggle), Backspace at a block's start
makes it text and then joins it to the one before, Tab and Shift+Tab nest
and un-nest list items and move between a table's cells, Cmd+Shift+Up and
Down move a block, and Cmd+D duplicates it. Escape picks the caret's block,
or every block a selection touches; a press in the margin and a drag down
it, or Shift and a press, picks a run. Picked blocks are deleted, moved,
duplicated, turned into another kind or opened in a menu (Enter goes back
into the text); a second Escape is Done. A table shows its rows and
columns' controls while the caret is in it, and a code block its language.

Undo and Redo are the editor's own (`dochistory.ts`): each block
operation, format and paste is a step, and a run of typing is one, so undo
puts back a move as surely as a word. A paste keeps the structure of what
was copied (`docpaste.ts`): headings, paragraphs, lists and to-dos, quotes,
code with its language, tables, dividers, bold, italic, underline, strike,
code and highlight, and a picture only when it is held as data; styles,
classes, ids, links off the page and everything that loads or runs are
dropped. A pasted or dropped picture file, like one picked, is kept in the
doc as data, up to 112 KB (`IMAGE_MAX`: half an edit once base64 has
grown it), and a picture pasted as data is held to the same length; KOS
gives a frame nowhere to store files, so there is no upload and no URL. A
drop of anything else is plain text.

An `@` at a word's start calls `kos.mention()`, and the dashboard opens
its own artifact picker (`MentionPicker.tsx`) at the caret, kept inside the
part of the frame in view. The picker is the dashboard's, not the frame's,
so the doc never sees the list of artifacts, only the one the owner picks
(`{id, title}`, or null when the picker closes), which goes in as a chip:
`<span class="mention" data-artifact="id">Title</span>`. Pressed while
reading, the chip calls `kos.open(id)`. The dashboard takes both only from a
doc, not presenting and not an older version, within half a second of the
owner's press or key in its frame (the gesture channel), a mention only
while the doc is being edited and one at a time, and an open only for an
artifact's id (`ARTIFACT_ID_RE`), which a save also requires of a mention
(`docbridge.ts`, `markup.ts`). The picker closes on Escape, a press
elsewhere, the window losing focus (a press back in the doc) and the end of
editing, and Tab stays inside it while it is open.

What is stored stays the doc's own markup: a to-do is
`<ul class="checklist"><li data-checked="true">`, a toggle
`<details><summary>`, a callout `<aside class="callout">` (with `.warn`,
`.ok`, `.danger` or `.note`), code `<pre><code class="language-*">`, a
colour `<span class="tc-*">` and a highlight `<mark class="hl-*">`. What
the runtime adds (a to-do's box, a button the reader ticks with a pointer or
a key, kept at once while reading; an empty line's placeholder; a chip's
role) is marked and taken out before a save, so an edit stores only what was
written. Editing leaves the doc laid out as it reads: its contents, its
column and its numbered notes stay where they were, the numbers never
typed into; pressing one opens its note in the line to edit. Leaving
editing numbers the notes and builds the contents again only when
something changed. Its controls are the dashboard's, in the viewer's head
that stays in view as the doc scrolls by (Edit, then Undo, Redo, Discard,
Done and how the save stands): the doc says how its editing stands
(`{__kos: "edit", editing, pending, status}`) and the dashboard sends what
the owner pressed (`{__kos: "edit-do", action}`). The editor's own bars and
menus stay in the frame, outside the article.

It saves on its own 1.2 s after the owner stops typing, through the same
`kos.save`, so the gesture, conflict and rate rules above all hold. Saves run
one after another, editing's and a reader's ticks in one line
(`saveQueue`), and each waits out the 2.1 s since the last, so Done (or
Cmd+S, or a second Escape) just after one is never refused as too soon. A
tick is put on the doc as last saved, never on the article as it stands
(a toggle opened, a script's drawing), and says it is waiting, so the frame
going finishes it as it does an edit; Done saves
what is waiting and draws the doc again, and stays in editing if the save
was refused. Discard puts back what was not yet saved and leaves editing.
An edit longer than the server takes (`DOC_EDIT_MAX`, 300,000 characters) is
not sent, and an image is kept to well under it, counting base64's growth.
Before the frame goes (another version, another artifact, back, another
thread beside it, another route by any means), the viewer asks the doc to
finish, so nothing typed is lost; that save is allowed by the Done window. A
page that says it is editing holds the dashboard 2.5 s at most
(`SETTLE_MS`). A restore made while an edit waits names the version that
edit saved, not the one first opened. An artifact opened beside a thread
while that wait runs stays open.

It runs inside the doc's frame, on the article's own markup and the
browser's editing (contenteditable), not on an editor library's model: a
schema would drop what the agent wrote and it did not know (a pull quote, a
footnote, a class). Nothing leaves the frame but window.kos (`kos.save`,
`kos.mention`, `kos.open`), so the frame's policy, Trusted Types and the
guard are as they were; the
markup it makes is the doc's own (no forms, frames or links off the page; a
link goes to a part of the doc, since a frame has nowhere else to go), and
the server's allowlist (`markup.ts`) takes every block it makes and still
refuses a control, a handler, a script or a style, and anything from
outside.

### Editing a sheet

A sheet is edited in its grid (`ui/pagelib/sheet.ts`). A tab kept with the
artifact saves its whole workbook through `kos.save`, spaced as above; a tab
over a table writes each change through the declared `kos.write` (an
update, an insert, a delete) and reads the table again.

- **Cells**: typed, or a formula. A typed value is read by its column's
  type as a pasted one is (a date into ISO); what does not fit stays as
  typed.
- **Paste**: a range copied from Excel, Google Sheets or Numbers (their
  tab-separated text, else their HTML table, read as text by patterns and
  never parsed into a document) is laid from the focused cell down the rows
  as shown, past the last as new rows. A block led by the tab's own header
  is mapped by its names and adds its rows. Empty cells take it at once; a
  paste that would replace filled cells asks in a bar in the sheet (the
  frame refuses `window.confirm`): Replace, Add as new rows, or Cancel.
- **Import CSV**: the frame's own file picker (a file input works in the
  `allow-scripts` sandbox), up to 5 MB; quoting, a BOM, CRLF, comma,
  semicolon or tab, with or without a header, each guessed and changeable;
  a mapping from the file's columns to the tab's, a preview of the first
  rows, then Add, which only appends.
- **Values from outside** are data (`ui/pagelib/sheetimport.ts`): read by
  the column's type (figures with separators, signs, codes and
  parentheses; dates as people write them; yes and no), each that does not
  fit named and left empty, and never a formula: a value starting with `=`
  is kept as text in a text column, led by an apostrophe (`'=x` reads as
  `=x`), and refused in any other.
- **Columns**: a column's menu sorts, renames, retypes (its text read as the
  new type where it can be), and, in a tab kept with the artifact, puts a
  column in either side or deletes one, asking when it holds values.
- **Rows**: picked by their numbers (Shift for a run, Cmd or Ctrl for one
  more), put in above or below, deleted at once alone or after asking for
  more.
- **References follow** (`ui/pagelib/sheetshape.ts`, `rewriteRefs` in
  `sheetformula.ts`): putting in or taking out rows and columns moves every
  formula, chart range, total and pivot that names them, as a spreadsheet
  does, and one that named what went reads `#REF!`.
- **Undo** (the bar's Undo, or Cmd or Ctrl+Z in the grid) puts the workbook
  back a change at a time, 50 deep, and saves that as the next version. A
  table's rows are the table's, so a delete there always asks, and says
  Undo cannot bring them back.

A tab over a table changes no column, and `applyEdit` holds it so: an edit
may rename or retype the columns that show a table, never change which of
its columns the sheet reads. Adding or removing one is the table's schema,
a migration (`systems.migrate`) made by the project's chat when the owner
asks; the frame has no path to one, and the column menu says to ask KOS.
A paste or import into a table writes at most 1,000 rows, one write each.

### Editing from anywhere, written in one place

The owner can edit an artifact wherever it shows: on the Artifacts page, in
its project, opened from a blob's list. Every such edit goes through the
same `kos.save` to `PageStore.applyEdit` for that artifact, which changes it
where it lives: an edit never moves an artifact, gives it a capability, or
reaches another project's tables. KOS's own writes keep their fence as
before (`artifacts.write` writes the calling project's, or the workspace's);
there is no new path for one project to write another's artifact.


## The look

What an artifact is given by default, so plain markup and the kit's classes
read well with no styling of their own (`@kos/kit/page.css`, the kinds'
runtimes in `ui/pagelib`):

- A reading scale (`--a-body` 15 px up to `--a-h1` 26 px and `--a-figure`),
  apart from the dashboard's dense `--text-*` steps; the title and a key
  figure in the system serif at a regular weight, the rest in the sans.
- A row of `.stat` in a `.grid` is a row of quiet boxes (panel, hairline,
  a small corner): a grey label, the figure, a grey caption. A `.card` has
  a sans title and a grey note under it.
- Controls at one height (36 px): white fields with a visible edge, a drawn
  chevron, the accent on checks; a search is a grey well; filters (`.chips`)
  are capsules, the chosen one solid in the text's ink; a pill (a state: a
  dot on its tint) and a tag (a category: a hairline capsule) at one height.
- A page's table: a plain head in the text's ink, a hairline under each row,
  figures right (`.num`). A doc's table: a hairline round every cell, the
  head on `--panel-2` in grey, running out of the column to the right.
- Charts (`KosCharts`): the eight `--chart-*` slots in order, gridlines at
  round ticks from zero, figures on the bars, the last point of a line
  said, a ring with gaps and a legend of shares, several series stacked or
  a line each with a legend of squares, bars across with round ends, every
  value on hover; drawn again when the box changes width, so text stays
  12 px on a phone.
- A doc: a centred 41.5rem column, serif heads, the sans at 16 px on 24,
  the byline as grey chips, code on a soft well with its language over it,
  callouts on their state's tint with an edge in its fill, the contents a
  rail of dashes at the left that opens to a panel of wrapping titles, up
  to 260 px and clear of the text, or over it with a shadow where there is
  no room; a wide table or code block stops as far from the right edge as
  the rail sits from the left (`doclayout.chrome.test.ts`).
- A deck: plain slides, the titles a bold grotesque set left, quiet
  bullets, a statement slide's kicker kept a kicker.

Everything is runtime: tokens injected per theme, the sheets and runtimes
inlined at render. An artifact stores only its HTML, so every one built on
the tokens, the kit's classes or `KosCharts` takes the look on its next
open, with no rewrite. The runtimes' rules sit in `:where()` before the
artifact's own style, so one with its own look keeps it.

## Fonts

The frame has no network, so KOS bundles a small set of open-licensed (SIL
OFL) families, latin only, variable where the family is, in
`packages/ui/pagelib/fonts/` (636 KB in all, with their licences):

| Role | Families |
| --- | --- |
| Serif | Newsreader (reading), Literata (book), Bodoni Moda (display) |
| Sans | Public Sans (neutral), Hanken Grotesk, Schibsted Grotesk, Bricolage Grotesque (display) |
| Mono | IBM Plex Mono, JetBrains Mono |

An artifact names the ones it uses in `fonts`; the frame inlines only those,
as `data:` URLs (which its policy allows), and sets `--font-<id>` to each
family's stack with real fallbacks. Every kind starts from the system face
KOS itself is set in, its titles and figures in the system's serif
(`--font-serif`: New York on Apple devices), so nothing is inlined by
default. The bundled families are for a piece that names them.
`artifactfonts.ts` in `@kos/shared` is the list.

## Checking before the owner sees it

`artifacts.check({ id })` (`systems/artifactcheck.ts`) draws the artifact
exactly as the dashboard does (the same wrapper, document, policy, guard,
bridge, tokens, kit CSS, fonts and runtime, from the dashboard's build in
`dist/page-lib`, held in a column with the dashboard's gutter on KOS's
ground) in a headless Chrome KOS starts for it, sealed from the network but for the loopback port it serves the render on, and closes when idle,
at 1280 and 390 px wide, in light and in dark, with the machine's own
preference set to the other theme so an artifact that follows the OS rather
than KOS's toggle is caught. Its `window.kos` reads are answered by the same
server-side checks; it never writes. A frame slow to start is waited for, up
to 30 s, and called malformed only once it has loaded without KOS's bridge
(`systems/artifactframe.ts`, the exports' wait too). It then measures the frame
(`artifactprobe.ts` in `@kos/browser`) and reports, as sentences:

- sideways overflow, and the element that causes it;
- text cut off by a box that hides what overflows it (a tile too narrow for its words);
- text drawn over other text;
- colours that stay the same in both themes (the body's background, or most
  text), the sign of a literal colour or a token with one value;
- text below AA contrast against what is behind it;
- console errors and uncaught exceptions;
- `window.kos` calls that failed, with the refusal;
- boxes drawn as regions that hold nothing at rest;
- a formula error showing in a sheet;
- no visible title;
- an attempt to leave the frame;
- and, as small findings after the rest, the generated look the guide warns
  of: a large area in the other theme's brightness (an inverted slide or
  band), three or more wide bordered boxes each wrapping a section (a head
  and a list or another box; not a dashboard's data cards, which hold
  figures, a chart, a table or a form and no box of their own, nor cards for
  objects, nor lanes side by side), big figures reading a placeholder or a whole row of zeros,
  bar tracks that all draw no fill, and, from an artifact that declares no
  token plan of its own, an inverted area or a ground other than KOS's.

With the words come two small screenshots, the desktop in light and the
phone in dark, which the model sees. Each render's screenshot is kept in
the artifact's `.captures/<id>/`.

## The Artifacts page

Artifacts on the dashboard's nav is a gallery of every artifact across
projects, blobs and the workspace, newest first. Its head holds the count, a
search over titles, descriptions and owners, and New artifact, the page's one
primary action. Under it, one bar of filters: the kinds as chips with how
many each holds (one row that scrolls sideways on a phone), then the owner
(All owners, the workspace, each project, each blob), the grouping (Recent,
or By owner: a section per owner with the workspace's own last) and Trash
with its count. A kind with nothing to show is left out unless chosen. A card is a 16:10 capture cropped from the top left, on a matte with a hairline round it so a white page reads as a page (the check renders it again at 900 px for this, `thumb-<theme>.jpg`, so its words still read; an older capture without one shows its half-size desktop render until it is checked again), the title, one
line of description when it has one, then one quiet line of its kind, the
owner's mark and name (a project's mark, or a blob's face) and when it
changed. On a phone the cards are rows, the capture small at the start.
While the list loads the grid is drawn as skeleton cards; with nothing made
it says so, beside New artifact.

New artifact is a dialog (`NewArtifact.tsx`): the kind as four tiles (doc,
deck, sheet, page, a radio group the arrows walk), the owner (the
workspace, any project but Maintenance, any living blob) and a sentence for
KOS. Ask KOS sends it to the owner's own chat, as Edit with KOS does; a request
refused at once keeps the dialog open with the reason and the words, (the
project's, the blob's thread, KOS at the root for the workspace), with the
kind and where to write it, and goes there.

The thumbnail is the capture `artifacts.check` keeps, in the dashboard's
theme, not a live render: a gallery of live frames would start every
artifact's runtime and queries at once just to draw stamps, while a capture
costs nothing to show. A missing capture, or one older than the artifact,
is redrawn when the gallery opens, one at a time in the background
(`POST /api/artifacts/<id>/check`), at most eight in a visit; until then the
card shows its kind. An agent's `artifacts.check` goes ahead of any redraws
still waiting. An older widget-spec page is listed too, tagged Widgets; it
has no capture, so its card draws the outline its spec gives (each widget's
type in its width, sent with the list), and its viewer offers Convert with KOS, which asks its
project's chat to rewrite it as an HTML artifact under the same id.

Opening one shows it full size under the page bar, which sticks as it
scrolls (`ArtifactHead.tsx`, the kit's `PageBar`): back when it was opened
from another page, then the owner, Artifacts and the title as a
breadcrumb (Bakery / Artifacts / Ingredient costs), and its actions, Edit
last; the kind, owner, when it was saved and its description are in the
details card its title opens, and a double click on the title renames it
in place. The frame's own controls are in that
row too, so there is one toolbar: a doc's editing (below), and a deck's
slide, notes and grid, which the deck reports (`{__kos: "deck", index,
count, grid, notes, reading, hosted, said}`) and the dashboard presses
(`{__kos: "deck-do", action}`), its own bar handed over on the first
report and kept when it stands alone. Held (`deck-hosted`), the slide is
the whole frame, which the dashboard sizes to its 16:9 on the page's
ground, and the notes are the dashboard's, as text under it: the slide shrinks to
leave them up to `min(30dvh, 220px)` of the view, and they scroll past
that; they are not drawn while the frame has the screen. On a phone the row is the title and
the menu, with Done in reach while editing. The actions: History (a drawer of every version,
newest first, each older one with Preview, which shows that version in place
with nothing in it saved, written or asked, and Restore, which like an edit
names the version it was made on and is refused with a 409 when one was
saved since), Open and the owner's name (its project's page, or its blob's),
Present
for a deck (the frame goes full screen and tells the deck to present), and Edit
with KOS (the owner says what should change, and it goes to the chat that
owns the artifact: the project's, the blob's thread, or KOS at the root).

A deck can also be presented with its notes (Present with notes in the
row's menu, in a window wider than 900 px with a pointer, never on a phone;
a touch screen with no pointer, a tablet too, is not offered it, its Present
being the one there).
The presenter view (`DeckPresenter.tsx`) covers the dashboard: the current
slide large, the next one smaller, the current slide's notes, an elapsed
timer with pause and reset, the place and its controls; arrows, Space,
Page Up and Down, Home and End move, Escape ends. The same press opens an
audience window to drag onto the projector: the dashboard's own page at
`#/audience/<id>/<session>` (`AudienceWindow.tsx`), drawn without the
dashboard around it, which frames the deck as the viewer does, loads the
version the presenter presents (or the presenter says it shows another), and
offers Full screen (its button, or F); a press on the slide moves it at once,
the left third back; its bar and the pointer
go when the mouse rests. The dashboard under the presenter is inert, and a
deck's error, on either screen, is said in the presenter's head (the room's
as "On the room's screen: ..."), never over a slide, and can be put away.
Present with notes reads the deck again first, and each move is numbered
(`seq`, echoed by the deck as `went`), so moves pressed faster than the
frames report never bounce. The artifact never opens a window; its sandbox refuses that.
Each window drives only its own deck frames: the presenter's two and the
audience's are kept presenting in place (`ArtifactPage`'s `presenting`) and
told the place with `{__kos: "deck-do", action: "go", index}`, and the two
windows keep one place over a BroadcastChannel named for the presentation
(`presentlink.ts`): the presenter's moves go to the audience, and a key
pressed in the audience window moves the presenter too. The notes come from
the deck's own report (`said`, a block a line of plain text, set by the
dashboard only as text). With the pop-up blocked or closed, the presenter
says so and opens it again from a press; ending closes it.

When a turn writes one, the chat shows it as a card in place of the
`artifacts.write` step (`ArtifactStep.tsx`): its capture (or its kind's
mark until there is one), title, kind and owner, with Open, which goes to
it on its own page, and Open here, which opens it in place of the thread as the
list beside a project's chat does.

The same viewer shows an artifact opened from its project (`#/page/<id>`),
and in place of the chat when one is picked from the Artifacts list beside a
project's or a blob's chat (`ArtifactRail.tsx`): what that project or blob
owns and nothing else (a blob's list is its own, not those of the projects it
works in), each one's kind, title and when it changed. On a narrow window the
list folds into one row under the chat. The list is read when the page opens,
when the artifact open in place closes, and when a turn ends, since a turn is
what makes one. Another thread, project or blob shows its thread again, not
the artifact open before. Edit with KOS there goes to the owning thread and
shows it; History, Restore and the owner's edits work as on the Artifacts
page, and an older widget page opens on its own page.

### Drawn as part of the page

An artifact is drawn on the dashboard's own ground, with no border and no
scroll of its own: a frame with a fixed height and its own scrollbar is what
made a page feel like an iframe rather than part of KOS. Wherever one is
shown (its project, the viewer, full screen):

- A page or a doc is as tall as its content. The bridge watches the page
  (a ResizeObserver on its `<html>` and `<body>`, debounced 60 ms) and posts
  `{__kos: "height", height}`; the dashboard sets the frame to it, so the
  dashboard scrolls as one page. The page keeps its own scrollbar only while
  its frame is shorter than it (the check's fixed view, or past the cap),
  and its sideways overflow is hidden.
- A frame opens at the height it last took at about that width
  (`rememberedHeight`, kept per artifact and 160 px width bucket, in memory
  and for the tab's session; never from an older version shown to look
  at), a skeleton in its place, and cross-fades in once its page's first
  heights have been quiet for 160 ms, at the last, or once a deck says it
  has handed over its bar; a frame that has said nothing is shown 1.5 s
  after it loads, a sheet as soon as it has drawn, and one that hit an
  error at once. So opening one again never jumps, and the first time
  settles once. Reduced motion drops the fade.
- The height is the page's to say, so the dashboard holds it
  (`widgets/frameheight.ts`): within 80 px and 50,000 px, a change under
  2 px ignored, a return to the height before last within 400 ms ignored,
  and more than twelve changes in 1.5 s freezes the frame where it is until
  the page has been quiet for 2 s, so a page sized to its own frame cannot
  make the dashboard jump or loop. Changes while the owner's hand is in the
  frame (typing a run of new lines) never count towards a freeze. While the
  frame is not the height it reported, the bridge sends it again, backing
  off, so a height set aside is taken once the page settles. The message is
  heard only from the page's own frame, like every other.
- With no scroll of its own, a jump to a place on the page (a `#id` link,
  `scrollIntoView`, a doc's contents and notes) is posted as the same
  message with `reveal: {top, bottom, block}`, and the dashboard scrolls
  whatever holds the frame to it, held within the frame, and only while the
  owner's hand is in that frame and within 500 ms (`REVEAL_MS`) of their
  press or key in it. The bridge, before any of the page's code runs, hands
  the dashboard a channel of its own and tells it over that channel of each
  trusted press and key in the frame; the page never holds the channel, and
  a second one is ignored, so a page cannot move the dashboard by itself and
  a press elsewhere does not count. While the frame has a scroll
  of its own (past the cap, frozen, or the check's fixed view), a jump scrolls
  inside it too.
- A doc's contents beside the text stay in view: the dashboard tells the doc
  where its view is over the frame (`{__kos: "view", top, height}`, numbers
  only, once a frame), and the doc moves its contents to match.
- A deck is a 16:9 stage as wide as the room, under the viewer's head, never taller
  than the view; a sheet fills the view below where its frame starts, and
  its runtime gives the grid what is left under its head and tools, so only
  the grid scrolls. On a phone, sideways too: the grid's box is contained
  inline there, so a wide grid never widens what holds it, and the page
  never scrolls sideways. Wider, the box sizes to its grid, so a sheet in
  something sized to its content is never clipped, up to the view less its
  gutters, past which the grid scrolls in its box. On a phone the row
  numbers and the first column, the row's name, stay put sideways whatever
  the tab freezes; other frozen columns scroll away but keep their header and
  total in view. A cell keeps to one line, cut past its width (a column's
  `width` is a desktop's), and the key figure (the first column the tab
  totals, else its first currency) holds at the box's right edge. The tools
  are one row: the filter, in any column, and the count. A press on a row
  reads it whole, each field labelled, in a sheet up from the frame's foot
  that Close, Escape or a press outside closes; on a row the owner can edit
  there, only a press on its first column does, so the other cells still
  take typing.
- Under a finger (`pointer: coarse`) a sheet's fields are at 16 px, so iOS
  does not zoom in on one, and its tools, tabs, menu rows and buttons are
  44 px high; a desk's pointer keeps the sizes above. On a phone the sheet
  leaves room for the Ask bar under it, so only the grid scrolls.
- KOS for iPhone frames an artifact with `data-surface="phone"` and
  `data-title` (the title its bar shows) on the page's root
  (`artifactFrame(..., { surface: "phone" })`, from `artifactView`). There
  the runtimes draw no box: the page's ground is KOS's `--bg`, edge to edge,
  the text in a 16 px gutter; a sheet's grid runs full width with hairlines
  between rows, a doc reads at 17 px, an upright deck's slides sit between
  hairlines with their numbers, and a slide on its side fills the screen.
  A doc's or a sheet's first heading, when it is an h1 saying the title, is
  hidden, since the bar says it. A press on a sheet's row is not drawn in
  the frame: the sheet posts `{__kos: "row", sheet, title, fields: [{label,
  value, numeric}]}` to the app (at most 200 fields, each value as the grid
  shows it, cut to 2000 characters; the title is the first column, or "Row
  n" when that is empty), which draws it as a sheet of its own, taking it
  only from a sheet and only just after the owner's press. Where the
  columns do not all fit, the grid comes to rest on whole columns after the
  first, and one the held total would cover in part is drawn blank under a
  quiet mark that more lie that way. On the dashboard at narrow width a
  press opens a row only on a sheet that cannot be edited there.

## What an artifact runs in

The dashboard frames a small wrapper document, and the wrapper frames the
page. Both are `srcdoc` iframes with `sandbox="allow-scripts"` and no
`allow-same-origin`, so both are opaque origins: the page cannot read the
dashboard's DOM, cookies, storage or token.

Each layer stops something the others do not. All of it was tried in a real
Chrome by a page attempting every way out (`artifact.chrome.test.ts`, which
also runs the old flat frame as a control and sees it leak):

| Layer | What it stops |
| --- | --- |
| The sandbox: scripts only | `window.open` and `target=_blank` (no popups), forms (no `allow-forms`), navigating the dashboard or any frame but the page's own (`top.location`, `parent.location`, `target=_top`) |
| The page's policy, first in its head: no network | fetch, beacons, sockets, event streams, workers' fetches, external images, fonts, styles, scripts, objects and frames |
| The wrapper's policy: its frame may hold `about:` documents and nothing else | the page sending itself anywhere: `location.href`, `assign`, `replace`, a meta refresh, a link it clicks, a download link, `data:` and `blob:` documents. A frame's navigation is checked against its parent's policy, and a `srcdoc` frame inherits its parent's policy, so the page can narrow it but never widen it |
| Trusted Types and the guard script, run before the page's own | the elements no policy governs: `<link rel=prerender>` (which sends a real request whatever the policy says), other prefetch links, speculation rules, `<meta>`, `<iframe>` (a fresh realm), `<form>`, `<object>`, `<base>`, `<script>`, in any namespace and under any prefix. Every string the page turns into HTML (`innerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser`, ranges, shadow roots, templates) goes through one policy that refuses their markup; `createElement`, `createElementNS` and `createDocument` refuse them; and since a parser can still make one (an XML entity, another document), no node holding one may be adopted, imported or placed by any insertion method (`appendChild`, `insertBefore`, `replaceChild`, `append`, `prepend`, `replaceChildren`, `replaceWith`, `before`, `after`, `insertAdjacentElement`, `moveBefore`, a range's `insertNode` and `surroundContents`). A `<link>` takes no `rel` or `href`. XSLT is taken away. Where a browser has no Trusted Types, the guard sets the same markup refusal on each HTML sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser`, ranges, `setHTML`, `setHTMLUnsafe`) and the rest of it runs as ever; editing's `execCommand("insertHTML")`, which no policy covers, is held to it in every browser. A frame got no other way still cannot be placed by script (the insertion methods refuse it), so `window[0]` and `frames[0]` have nothing to hand over. The browser's own drop handling is not script: a person dropping HTML into an editable part can place an empty `<iframe>`, which Chrome strips of its `srcdoc` and which, inside the sandbox, is a cross-origin window the page cannot read. WebRTC (STUN goes out over UDP beside every policy) is taken away by a script of its own just before the guard (`RTC_GUARD`), which also hands no frame, object or embed's window or document to the page, since a fresh realm brings its own RTCPeerConnection; an exported file has the same. `artifact.chrome.test.ts` hides Trusted Types from a page and sees the guard still refuse a frame, by markup, by factory and by editing (in an editable element and in design mode), no frame for an index to reach, and no STUN packet leave All of it is fixed in place, and it checks with built-ins held from before the page runs, so a page that replaces `Function.prototype.call` or `RegExp.prototype.exec` changes nothing |
| `artifacts.write` | the same in the page as written: `<link>` (prefixed too), `<meta http-equiv>`, frames, objects, `<base>`, `<form>`, speculation rules, link or form targets, download links, links off the page; in its code `location`, `open()`, setting a link's `href` or `target`, `submit()`, `navigation.navigate`, WebRTC. Code is read with its strings and comments blanked, so "Pick a location" or `row.location` pass. The page is refused with what it held, because a page that tries one only breaks (it has no network to reach), and because of the one leak below. This is a best reading of the code, not a parser |

**What still leaves.** When a page starts a navigation, Chrome opens a
connection to the host it names (a DNS lookup and a TCP connect) before the
wrapper's policy refuses it. No request is sent, so no path, query or body
leaves, but the host name itself does, and a name can carry a little data.
An opaque frame has no Navigation API, which is the one way to cancel a
navigation before it starts, so this is held at write time only: a page that
names `location` or a link target plainly is refused, and one that hides it
behind computed names is not caught.

The markup part of that check (a link, frame, form, base, meta refresh, link
target, download, or a link or media off the page) is read twice: by
patterns in `@kos/shared` (`htmlpage.ts`), and on the server from the
document as parse5 builds it (`markupExits`, `systems/markup.ts`), so an
exit behind an entity, a quoted `>`, a new line or upper case is refused as
well. The parser stays on the server; nothing of it ships to the dashboard.

Before the page's own markup the frame gets:

- `data-theme` and `data-mode` on its `<html>`, `light` or `dark` from the
  dashboard's theme, changed live when the owner switches, so an artifact's
  dark tokens under `:root[data-theme=dark]` (and its
  `prefers-color-scheme` rules guarded by `:root:not([data-theme=light])`)
  follow KOS's toggle rather than the machine's setting; and `data-kind`;
- KOS's tokens as CSS variables, for the dashboard's theme at that moment,
  and again whenever the owner switches theme;
- `kit.css` and `page.css` from `@kos/kit`, so plain markup and the kit's
  classes read as KOS, whatever the kind. The body has KOS's ground and face
  and no padding: the frame is always held by something that gives it a
  gutter (the dashboard's column, the check's view), so its edges line up
  with the dashboard's head; full screen (`data-present`), or when the page
  paints a ground of its own (the bridge marks `data-ground="own"` when the
  body's background is not KOS's `--bg`), it takes its own, so its text
  never meets the edge of its colour. One rule decides whether a ground is
  KOS's, for the bridge, the check and the export (`sameGround` in
  `colourof.ts`): `--bg`, or within a Lab distance of 3.75 of it (a tunable,
  not a perceptual law), and never the kit's `--panel` or `--panel-2` (to 2
  a channel), which are the page's own. Each theme is decided on its own,
  against that theme's tokens, so a ground near KOS's in one theme only is
  KOS's there and its own in the other. One that is KOS's but not exactly
  `--bg` is marked `near` and painted `--bg` by the document's own
  `#kos-near` rule, with no slab or gutter; the bridge lifts that rule (its
  disabled flag) to read the page's colour, never touches the page's
  `data-theme`, and writes the mark only when it changes. One whose
  background fades cannot be repainted, so it stays `own`, gutter and all. Each runtime starts from the same ground: a doc's text on it in a
  reading serif under headings in KOS's face, a deck's slides as KOS's panel
  with a 1 px line (the title slide too, never inverted), a sheet's grid on
  KOS's panel;
- the fonts it names, as `@font-face` rules with the files inlined, and
  `--font-<id>` stacks for every bundled family;
- the `window.kos` bridge, which talks to the dashboard as `top`, reports
  a page's or a doc's height (above), and makes a link to a place on the
  page (`#id`) scroll there: in a `srcdoc` frame it would resolve against
  the dashboard's address and send the frame away;
- the libraries it named and its kind's runtime, inlined from the
  dashboard's own build (`dist/page-lib/`). A library missing from the build
  is a 404, never the dashboard's own page, and the frame takes only a
  script. A runtime adds its stylesheet right after itself, before the
  artifact's own, so the artifact's CSS wins without a fight.

## Asking KOS about a part, and notes

**Picking a part.** The Ask bar's Select (the arrow into a box) turns
picking on in the frame; the owner's next press on the page picks the part
under it, and nothing of the page's own runs for that press (the bridge's
capture listeners come before any of the page's code). What is picked is an
id (`PartAnchor` in `@kos/shared` `artifactanchor.ts`): a slide or a doc's
section by its `data-kos-part`, a sheet's tab by its id (the sheet runtime
marks the tab drawn, `data-kos-tab`) with the cell or range pressed (shift
extends one), or a page's element by the nearest `id` of its own. A doc's
section is picked by a press anywhere in it: its heading carries the id, and
the section runs to the next heading that does. The press's release picks
(a page's touch handling can cancel a click), text is not selected, and a
press on nothing pickable keeps the pick as it was. The bridge draws a box
around all the part covers, with a "Selected for KOS" tag in its corner (a
sheet's own cell cursor gives way to it), and sends the pick over its own
gesture port (which the page never holds), once per trusted release, read
with DOM methods kept from before the page ran; the dashboard takes it only
while picking, as an id checked by `anchorOf`, of the kind's own way of
pointing (a part on a deck or a doc, a tab on a sheet, an element on a
page). A page can still draw an outline of its own; the chip is what was
picked. Escape stops picking, in the frame or the dashboard. After a pick
the keys go to the bar, and while a part is picked, typing anywhere on the
page outside a field (a dialog, a menu, a list or a popover excepted) goes
there too; Space and Enter on a button still press it, unless Enter comes
with a request typed. The chip in the
bar says the part in words read from the artifact's files on the server
(`describeAnchor`: "Slide 3", a section's heading, "B4" on a sheet of one
tab or "Costs!B4" on one of several, "orders chart (page part)" for a
page's element), never from
the frame; after each new version it is read again, and a part since
removed is said as removed, its name kept, and asked about no more. The server refuses a place
of another kind, or one the artifact does not hold (`anchorRefusal`). A place the dashboard
shows (a comment's) is drawn as a dashed box with no tag (`{__kos: "mark",
anchor, show, reveal}`), apart from the pick; with `reveal` the bridge says
where it is (`marked`, numbers only) and a page or a doc scrolls there, a
deck goes to the slide. Each new document of the frame (a new version, or
another artifact) is a frame element of its own, so its channel is always
taken; picking and the pick are told to it again, and a deck goes back to
the slide the owner was on.

**The Ask KOS bar** sits at the foot of the viewer (`ArtifactAsk.tsx`). The
owner's words and the part picked go to `POST /api/artifacts/<id>/ask`,
which sends them to the chat that owns the artifact (its project's, its
blob's thread, KOS at the root) as the owner's turn, through every guard a
chat turn has, started as having read the artifact (its ids are its own
text), one at a time per artifact. The request (`askRequest`, `systems/artifactask.ts`) is the
owner's words, then the artifact by id, the version open, and the place by
its file and order ("slide 3, part plan, kept as slides/plan.html"), never
by a title or a heading, then how to change it (read with
`artifacts.files`, `artifacts.patch` by path on the version read). KOS's
versions from that chat while it works, and a moment after, are said in the
bar under a line echoing the request, not in a toast: "KOS changed Slide 3"
(by the chip's name, whatever KOS made the heading) with View and Undo; so
are those of a comment sent to KOS, heard until KOS replies in it (or two
minutes pass) and a moment after, so a later change in that chat is
another's. Each ask's (or comment's) changes are
one notice ("KOS changed Slide 2 (2 changes)" when a check's fix followed
its patch), and its Undo goes back to the version before that ask; another
ask's or comment's change is a notice of its own. A change by
anyone else lets that notice and its Undo go, and a late reply after an Undo
is said as undone.

Every ask, Do it and @KOS leaves the owning chat marked "Read outside text"
until the owner presses "Trust this chat again": the turn starts as having
read the artifact, whose ids and text are its own. That is a deliberate
cost. An ask said while that chat is working waits as a turn of its own,
never folded into the one running; parked, it keeps its taint and its
comment through a restart (a replayed comment turn takes the comment's
place again).

Picking by keyboard alone (moving between parts with keys in the frame) is
not built yet. Undo restores the version before KOS's first,
through the owner's restore route, made on the version KOS kept, so a change
since is refused rather than written over. When KOS changes nothing, the
bar shows the first lines of what it said, with Open chat. Suggested
follow-ups are not built.

**Comments** (notes, in the code and the routes, but never on screen, where
"Notes" is a deck's speaker notes) are threads pinned to a part (or the
whole artifact), in a panel beside the viewer (`ArtifactNotes.tsx`, the
bubble in the page bar, "Comments on it" in its menu), kept in
KOS's own tables (`artifact_notes`, `artifact_note_replies`,
`systems/artifactnotes.ts`), apart from the artifact's versions. A note
names its part by id, so it survives every edit of it and moves with it; it
is on a removed part once that id is gone from the files (read live), and
keeps the part's name it was written on ("On Staff (removed)"). The
owner writes, answers, resolves and deletes notes from the dashboard
(`/api/artifacts/<id>/notes...`); a note naming @KOS, or Do it, sends the
note's owner words to KOS as the Ask bar does, pinned where the note is, and
KOS replies in the thread with `artifacts.note`, only in the note whose
turn it is; one turn per note at a time. Do it leaves a line in the thread
("Asked KOS to do it"), which is no one's words and never sent; the comment
says KOS is working on it until KOS replies, and after two minutes that no
reply came, with Open chat. A reply that fills a thread is kept but starts
no turn, and Do it on a full thread is refused before anything runs. KOS's
replies are kept as KOS's, with the version its own change in that turn
made (none if it made none), said as undone once a restore put it back, and
marked when its turn had read text the owner did not write: quietly when
that was only artifacts (every ask starts so; an artifact read is a taint
source of its own kind, so no file named like one passes for it), in amber
when it was more (a page, mail, an upload, another file). The quiet mark
can hide that an artifact holds web text an earlier tainted turn put there:
an accepted cost, since the mark is display only and the taint, the guards
and the asks are the same either way. They are never sent
back to KOS as a request. On a screen with a pointer, a comment's reply box
and actions come with the hand or the keys. A note's words are set as text.
Deleting an artifact for good, by itself or with its project, deletes its
notes; any left at start are swept.

To try it all without a model, `scripts/standin-model.mjs` is an
OpenAI-compatible stand-in for a scratch host (its head says how): it seeds
a project with one artifact of each kind and answers the Ask bar and notes
by patching the part's first heading. Never point a real host at it.

## window.kos

| Call | What it does |
| --- | --- |
| `kos.query(sql, params?)` | A single read-only SELECT over the page's project's tables, at most 500 rows and 2 s. |
| `kos.write(table, op, values, key?)` | One insert, update or delete on a declared table, through the same guarded mutation path the widgets use. |
| `kos.writes([{ table, op, values, key }])` | Up to 1,000 of them, each checked as one is, made in one transaction: all or none, a refusal naming which and why. An update or delete changes the one row its key names; a key matching more is refused. |
| `kos.files.read(path)` | A text file inside the project's folder, up to 256 KB. |
| `kos.ask(text)` | The owner sees the text and chooses whether to send it to the project's chat. |
| `kos.theme`, `kos.onTheme(fn)` | The dashboard's theme, and its changes. |
| `kos.refresh(fn)` | Run again after the page's own writes. |
| `kos.save(edit)` | A doc's or a sheet's edit, made by the owner in the runtime, kept as the next version (above). Refused for a page or a deck. |
| `kos.mention({x, y})` | A doc being edited asks the dashboard's artifact picker to open at that place in the frame; resolves to the artifact the owner picks, `{id, title}`, or null. Only at the owner's press or key, one at a time (above). |
| `kos.open(id)` | A doc asks the dashboard to open the artifact with that id, as a pressed mention does. Only at the owner's press. |
| `kos.present(on?)` | Ask the dashboard to show the artifact full screen (`kos.present(false)` gives it back); it then posts `present` on and off, which sets `data-present` on `<html>` and fires `kos:present`. Where the browser has no full screen for an element (Safari on an iPhone) or refuses, the artifact presents in place in its frame, and Escape or Present again ends it. |

The dashboard only relays these, for its own frame. The server decides each
one (`packages/harness/src/systems/pagebridge.ts`) against the page's stored
declarations:

- A project's tables are the ones its own migrations made (`systems.migrate`,
  followed through renames), never a name that starts with its slug: a
  project called Permission does not own `permission_rules`. A new project
  never gets a slug that is, or prefixes, a table that already exists.
- A query is asked of SQLite's own plan, not read from its text. Every table
  it opens, through a join, a subquery, a CTE or a view, must be one of the
  project's. The schema, KOS's own tables, other databases and virtual
  tables (pragmas, full-text indexes) are refused.
- A query runs in a child process with its own read-only connection, capped
  at 500 rows and about 2 MB of values, and is killed 2 s after it was asked,
  time waiting for a turn included: SQLite cannot be interrupted from Node,
  so a recursive CTE that never ends would otherwise hold the server. A page
  has one query running and four waiting at most; more are refused, so one
  page cannot starve the rest. The bridge sends a frame's queries two at a
  time and holds the rest in the frame, so a page that asks for ten at once
  (`Promise.all` over its charts) gets ten answers, and the viewer and a
  check's render of the same artifact still fit. Headlines run the same way, with 1 s, and are
  kept for 30 s or until the page changes; the page list waits on them for
  1.2 s at most. Closing KOS kills every child, and a child whose server
  goes exits by itself.
- A write must name a table the page declared, with only its declared
  columns and operations, and that table must be the project's. Values are
  text, numbers, null, or true and false (as 1 and 0).
- A file must be inside the project's folder, and not in `pages/` (the
  project's pages and their history) or any `.history` folder, in any case. Only its first
  256 KB are read.

A refusal is answered with a sentence the page can show, and recorded in the
audit log as `page.query`, `page.write` or `page.file`. It is the same
sentence whether a table is missing, another project's or KOS's own, so a
page cannot use refusals to learn what else the workspace holds.

## When an artifact goes wrong

- A page is checked when it is written: its size (400,000 characters at
  most), its libraries, its declarations, that its write targets exist and are
  its own project's, that its headline is read-only, and that it holds
  nothing that would try to leave its frame. A bad page is refused with the
  reason, before anyone sees it.
- An error the page throws is shown above it with **Fix with KOS**, which
  asks the project's chat to fix the page by its id. The error is the page's
  own text, so it goes along only as a fenced, capped quote marked untrusted.
- A page whose frame loads anything a second time (it tried to leave and was
  refused) is removed, with the same button.
