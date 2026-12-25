/**
 * kos-sheet's defaults: a quiet grid where the figures are the point.
 * Numbers sit right in tabular figures, the header and the row numbers stay
 * in view, and the focused cell is plain to see. On a phone only the grid
 * scrolls sideways: its box is contained inline there, so however wide the
 * grid, it never widens what holds the sheet (a flex row, an inline block, a
 * grid's auto track), and the page never scrolls sideways. Wider, the box
 * sizes to its grid, so a sheet held by something sized to its content is
 * never clipped, up to the view less the page's gutters, past which the grid
 * scrolls in its box rather than the page sideways. On a narrow screen the
 * row numbers and the first column stay put, cells keep to one line, its key
 * figure holds at the right edge, and a press on a row reads it whole.
 * It sits on KOS's ground in KOS's face; the dashboard's column gives it its
 * gutter; full screen (data-present), or on a ground of its own
 * (data-ground="own"), it takes its own. In the phone's app
 * (data-surface="phone") it is part of the app: no box, the grid edge to edge
 * on the app's ground with hairlines between rows, the text in its gutter.
 * Selectors are one class deep, before the agent's own CSS.
 */
export const SHEET_CSS = String.raw`
:where(:root) {
  --font-ui: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  --font-display: var(--font-ui);
  --font-body: var(--font-ui);
  --font-mono: var(--mono, ui-monospace, Menlo, monospace);
  --sheet-row: 34px;
  --sheet-height: max(320px, calc(100dvh - 220px));
  --sheet-gutter: 0px;
}
:where(html[data-present], html[data-ground="own"]) { --sheet-gutter: clamp(16px, 3vw, 28px); }
:where(html[data-kind="sheet"]) body { font-family: var(--font-body); background: var(--bg); color: var(--text); padding: var(--sheet-gutter); }

.sheet { position: relative; display: flex; flex-direction: column; gap: 12px; min-width: 0; font: 400 14px / 1.4 var(--font-ui); }
.sheet + .sheet { margin-top: 32px; }
.sheet-error { border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent); color: var(--danger); border-radius: var(--r-sm, 7px); padding: 12px 14px; font: 400 14px / 1.45 var(--font-ui); }

.sheet-tabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--line); }
.sheet-tabs button { font: 500 13px / 1 var(--font-ui); color: var(--muted); background: none; border: 0; border-bottom: 2px solid transparent; padding: 10px 12px 9px; cursor: pointer; margin-bottom: -1px; }
.sheet-tabs button:hover { color: var(--text); }
.sheet-tabs button[aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); }

.sheet-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.sheet-tools input, .sheet-tools select { font: 400 13px / 1.2 var(--font-ui); color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: var(--r-sm, 7px); padding: 7px 10px; min-width: 0; }
.sheet-tools input { flex: 1 1 180px; max-width: 320px; }
.sheet-tools .sheet-rows { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.sheet-tools .sheet-spacer { flex: 1; }
.sheet-tools button { font: 500 13px / 1 var(--font-ui); color: var(--text); background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--r-sm, 7px); padding: 8px 12px; cursor: pointer; }
.sheet-tools button:hover { border-color: var(--line-strong, var(--line)); }
.sheet-status { font-size: 13px; color: var(--muted); }
.sheet-status.bad { color: var(--danger); }

/* What the owner decides before anything filled is replaced or deleted, and the import's preview: under the tools, never over the grid. */
.sheet-panel, .sheet-rowbar { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--panel); font-size: 13px; color: var(--text); }
/* Never taller than a share of the view, so a short window keeps rows of its grid in sight; what is past it scrolls in the panel. */
.sheet-panel { max-height: min(45vh, 460px); overflow: auto; overscroll-behavior: contain; flex-shrink: 0; }
.sheet-panel > * { flex-shrink: 0; }
.sheet-panel.danger { border-color: color-mix(in srgb, var(--danger) 45%, var(--line)); }
.sheet-panel p { margin: 0; }
.sheet-panel-notes { margin: 0; padding-left: 18px; color: var(--muted); display: flex; flex-direction: column; gap: 2px; }
.sheet-panel-refusal { color: var(--danger); }
.sheet-panel-actions, .sheet-rowbar { display: flex; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px; }
.sheet-rowbar { padding: 8px 10px; }
.sheet-rowbar > span { color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 4px; }
.sheet-panel button, .sheet-rowbar button { font: 500 13px / 1 var(--font-ui); color: var(--text); background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--r-sm, 7px); padding: 8px 12px; cursor: pointer; }
.sheet-panel button:hover, .sheet-rowbar button:hover { border-color: var(--line-strong, var(--line)); }
.sheet-panel button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent, #fff); }
:where(.sheet-panel, .sheet-rowbar) button.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); }
.sheet-panel :where(button, select, input):focus-visible, .sheet-rowbar button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sheet-panel select { font: 400 13px / 1.2 var(--font-ui); color: var(--text); background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--r-sm, 7px); padding: 6px 8px; min-width: 0; max-width: 100%; }
/* A select draws its own chevron, in the muted ink, as the frame's do (page.css): the browser's own is another look in each. */
.sheet-tools select, .sheet-panel select { appearance: none; padding-right: 28px; background-image: linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%); background-position: right 14px center, right 9px center; background-size: 5px 5px; background-repeat: no-repeat; }
.sheet-import-options { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; }
.sheet-import-options label { display: inline-flex; flex-direction: row; gap: 6px; align-items: center; font-size: 13px; color: var(--text); }
.sheet-import-options input[type="checkbox"] { width: auto; margin: 0; accent-color: var(--accent); }
.sheet-import-map { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr)); gap: 8px 12px; }
.sheet-import-map label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sheet-import-map span { font: 600 11px / 1.2 var(--font-ui); letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); overflow-wrap: anywhere; }
.sheet-import-shown { color: var(--muted); }
.sheet-import-preview { overflow: auto; border: 1px solid var(--line); border-radius: var(--r-sm, 7px); }
.sheet-import-preview table { border-collapse: collapse; width: max-content; min-width: 100%; font-variant-numeric: tabular-nums; }
.sheet-import-preview :where(th, td) { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; max-width: 28ch; overflow: hidden; text-overflow: ellipsis; }
.sheet-import-preview th { background: var(--panel-2); font-weight: 600; font-size: 12px; }
.sheet-import-preview tr:last-child td { border-bottom: 0; }

/* A column's menu, under its header. */
.sheet-menu { position: absolute; z-index: 20; min-width: 200px; padding: 6px; display: flex; flex-direction: column; overflow: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r-md, 10px); box-shadow: var(--float, 0 12px 32px rgba(0, 0, 0, 0.3)); font: 400 13px / 1.2 var(--font-ui); }
.sheet-menu button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: var(--r-sm, 7px); color: var(--text); cursor: pointer; }
.sheet-menu button:hover, .sheet-menu button:focus-visible { background: var(--panel-2); }
.sheet-menu button.danger { color: var(--danger); }
.sheet-menu button[role="menuitemradio"]::before { content: ""; width: 12px; color: var(--accent); }
.sheet-menu button[aria-checked="true"]::before { content: "\2713"; }
.sheet-menu-group { padding: 8px 10px 4px; font: 600 11px / 1 var(--font-ui); letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.sheet-menu-note { margin: 0; padding: 6px 10px; max-width: 26ch; color: var(--muted); line-height: 1.35; }
.sheet-menu-rule { height: 1px; margin: 5px 4px; background: var(--line); }

.sheet-scroll { overflow: auto; max-width: calc(100vw - 2 * var(--sheet-gutter)); max-height: var(--sheet-height); border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--panel); overscroll-behavior: contain; }
.sheet-grid { border-collapse: separate; border-spacing: 0; font-variant-numeric: tabular-nums lining-nums; min-width: 100%; width: max-content; }
.sheet-grid :where(th, td) { height: var(--sheet-row); padding: 0 12px; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 36ch; text-align: left; background: var(--panel); }
.sheet-grid thead th { position: sticky; top: 0; z-index: 2; background: var(--panel-2); vertical-align: bottom; padding: 6px 0 0; font-weight: 600; min-width: var(--sheet-col, auto); }
.sheet-grid thead button { all: unset; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 0 12px 7px; cursor: pointer; }
.sheet-grid thead button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.sheet-grid thead .letter { font: 500 10px / 1 var(--font-mono); color: var(--muted); letter-spacing: 0.04em; }
.sheet-grid thead .name { font: 600 12px / 1.2 var(--font-ui); color: var(--text); letter-spacing: 0.01em; display: flex; gap: 4px; align-items: center; }
.sheet-grid thead .name::after { content: ""; color: var(--accent); font-size: 10px; }
.sheet-grid thead th:has(.sheet-colmenu) button:first-child { padding-right: 30px; }
.sheet-grid thead .sheet-colmenu { all: unset; position: absolute; right: 4px; bottom: 5px; width: 22px; height: 22px; display: grid; place-items: center; border-radius: var(--r-sm, 7px); color: var(--muted); cursor: pointer; font: 600 14px / 1 var(--font-ui); opacity: 0.55; }
.sheet-grid thead th:hover .sheet-colmenu, .sheet-grid thead .sheet-colmenu:focus-visible, .sheet-grid thead .sheet-colmenu[aria-expanded="true"] { opacity: 1; background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); }
.sheet-grid thead .sheet-colmenu:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.sheet-grid thead th.renaming > :not(.sheet-rename) { visibility: hidden; }
.sheet-grid thead .sheet-rename { position: absolute; inset: 4px; box-sizing: border-box; width: auto; padding: 0 8px; font: 600 12px / 1 var(--font-ui); color: var(--text); background: var(--bg); border: 0; border-radius: var(--r-sm, 7px); box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
.sheet-grid thead th[aria-sort="ascending"] .name::after { content: "▲"; }
.sheet-grid thead th[aria-sort="descending"] .name::after { content: "▼"; }
.sheet-grid thead th.num button { align-items: flex-end; }
.sheet-grid .rownum { position: sticky; left: 0; z-index: 1; background: var(--panel-2); color: var(--muted); font: 500 11px / 1 var(--font-mono); text-align: right; padding: 0 10px; min-width: 3.5ch; }
.sheet-grid thead th.rownum { z-index: 3; }
.sheet-grid .rownum .pick { all: unset; display: block; width: 100%; cursor: pointer; text-align: right; border-radius: 4px; }
.sheet-grid .rownum .pick:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sheet-grid .frozen { position: sticky; z-index: 1; }
.sheet-grid thead th.frozen { z-index: 3; }
.sheet-grid .frozen-edge { box-shadow: 1px 0 0 var(--line-strong, var(--line)); }
.sheet-grid td.num, .sheet-grid tfoot td.num { text-align: right; }
.sheet-grid td.err { color: var(--danger); font: 500 12px var(--font-mono); }
.sheet-grid td.bool { text-align: center; color: var(--ok); }
.sheet-grid td.formula { color: var(--text); }
.sheet-grid tbody tr:hover :where(td, th) { background: color-mix(in srgb, var(--accent) 5%, var(--panel)); }
.sheet-grid tbody tr.picked :where(td, th) { background: color-mix(in srgb, var(--accent) 12%, var(--panel)); }
.sheet-grid tbody tr.picked .rownum { color: var(--accent); font-weight: 700; }
.sheet-grid td:focus { outline: none; }
.sheet-grid td.focus { box-shadow: inset 0 0 0 2px var(--accent); }
.sheet-grid td.editing { padding: 0; box-shadow: inset 0 0 0 2px var(--accent); }
.sheet-grid td input { all: unset; box-sizing: border-box; width: 100%; min-width: 8ch; height: 100%; padding: 0 10px; font: inherit; color: var(--text); background: var(--bg); }
.sheet-grid td.editing.num input { text-align: right; }
.sheet-grid td input.formula { font-family: var(--font-mono); font-size: 13px; text-align: left; }
.sheet-grid tfoot :where(th, td) { position: sticky; bottom: 0; z-index: 1; background: var(--panel-2); font-weight: 700; border-top: 1px solid var(--line-strong, var(--line)); border-bottom: 0; }
.sheet-grid tfoot th.rownum { z-index: 3; font: 600 11px / 1 var(--font-ui); letter-spacing: 0.08em; text-transform: uppercase; }
.sheet-grid tfoot .frozen { z-index: 3; }
.sheet-empty { padding: 28px 16px; color: var(--muted); text-align: center; }

.sheet-charts { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr)); }
.sheet-charts figure { margin: 0; padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--panel); display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.sheet-charts figcaption { font: 600 13px / 1.3 var(--font-ui); color: var(--text); }
.sheet-charts .kos-chart { width: 100%; height: auto; display: block; overflow: visible; }
.sheet-charts .kos-chart text { fill: var(--muted); font: 11px var(--font-ui); font-variant-numeric: tabular-nums; }
.sheet-charts .kos-chart .axis { stroke: var(--line); }
@media (max-width: 560px) {
  /* A phone's grid: the row numbers and the first column, the row's name, stay put while the rest scrolls sideways under them, and the header stays put while it scrolls down. A cell keeps to one line, cut past its width; a press on its row reads it whole. */
  .sheet-scroll { contain: inline-size; }
  /* Cut at 14ch and set close, so four columns fit a phone whole in a wider face too, as Linux's is. */
  .sheet-grid :where(th, td) { padding: 0 5px; max-width: 14ch; font-size: 13px; }
  .sheet-grid thead th:not(.rownum) { min-width: 6ch; }
  .sheet-grid tbody tr { cursor: default; }
  .sheet-grid .lead { position: sticky; left: var(--sheet-lead, 0px) !important; max-width: 14ch; box-shadow: 1px 0 0 var(--line-strong, var(--line)); }
  /* Once the rest slides under it, a pixel of ground at its left edge, so nothing shows through the seam with the row numbers. */
  .sheet-scroll:not(.at-start) .sheet-grid .lead { box-shadow: -1px 0 0 var(--panel), 1px 0 0 var(--line-strong, var(--line)); }
  /* Over the key figure too, which slides under them once the grid scrolls past it. */
  .sheet-grid .rownum, .sheet-grid .lead { z-index: 2; }
  .sheet-grid thead th.rownum, .sheet-grid thead th.lead, .sheet-grid tfoot th.rownum, .sheet-grid tfoot td.lead { z-index: 4; }
  .sheet-grid .frozen:not(.lead) { left: auto !important; }
  .sheet-grid .frozen-edge:not(.lead) { box-shadow: none; }
  /* Sideways it comes to rest on a whole column after the ones that stay put, and a column the key covers only in part is drawn blank (markUnder). */
  .sheet-scroll { scroll-snap-type: x mandatory; scroll-padding-left: var(--sheet-lead-end, 0px); }
  .sheet-grid thead th:not(.lead):not(.key) { scroll-snap-align: start; }
  .sheet-grid .under, .sheet-grid .under * { color: transparent !important; }
  /* Its head keeps a quiet mark that more columns lie that way. */
  .sheet-grid thead th.under::after { content: "\203A"; color: var(--faint, var(--muted)) !important; font: 600 15px / 1 var(--font-ui); position: absolute; left: 8px; top: 50%; transform: translateY(-55%); }
  /* The key figure holds at the right edge over what it has not reached yet, its shadow saying the columns slide under it. */
  .sheet-grid .key { position: sticky; right: 0; z-index: 1; }
  .sheet-grid thead th.key, .sheet-grid tfoot td.key { z-index: 3; }
  .sheet-scroll.held .sheet-grid .key { overflow: visible; box-shadow: -1px 0 0 var(--line-strong, var(--line)); }
  .sheet-scroll.held .sheet-grid .key::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 12px; background: linear-gradient(to left, color-mix(in srgb, #000 14%, transparent), transparent); pointer-events: none; }
  /* One row of tools, one height: the filter takes the row, in any column, and the count sits beside it. */
  .sheet-tools { flex-wrap: nowrap; }
  .sheet-tools select { display: none; }
  .sheet-tools input { flex: 1 1 auto; max-width: none; }
  .sheet-tools input, .sheet-tools button { box-sizing: border-box; height: 36px; padding-block: 0; }
  .sheet-tools .sheet-rows { display: inline-flex; align-items: center; height: 36px; flex: none; }
  .sheet-tools .sheet-spacer { display: none; }
  .sheet-tools:has(button) { flex-wrap: wrap; }
  .sheet-grid thead button { padding: 0 8px 6px; }
  /* A column's menu takes no width on a phone: it lies over the header's corner, shown once the header is pressed or focused, so the grid is as narrow as it was without it. */
  .sheet-grid thead th:has(.sheet-colmenu) button:first-child { padding-right: 8px; }
  .sheet-grid thead .sheet-colmenu { top: 2px; right: 2px; bottom: auto; width: 20px; height: 20px; opacity: 0; pointer-events: none; background: var(--panel-2); }
  .sheet-grid thead th:focus-within .sheet-colmenu, .sheet-grid thead th:hover .sheet-colmenu, .sheet-grid thead .sheet-colmenu[aria-expanded="true"] { opacity: 1; pointer-events: auto; }
  /* A sigma for the totals' label, so the row numbers' column is no wider than its numbers. */
  .sheet-grid .rownum { padding: 0 6px; min-width: 2ch; }
  .sheet-grid tfoot th.rownum .word { display: none; }
  .sheet-grid tfoot th.rownum::after { content: "\03A3"; content: "\03A3" / ""; font: 600 13px / 1 var(--font-ui); letter-spacing: 0; }
}
/* On a touch screen nothing hovers, and a press on the header sorts, so the column menu always shows there, in the corner beside the column's letter: the letter's line keeps that corner free, so the two are never drawn over each other in a narrow column. The same with or without a menu, so the menu itself takes no width. */
@media (max-width: 560px) and (hover: none) {
  .sheet-grid thead .sheet-colmenu { top: 3px; height: 14px; opacity: 1; pointer-events: auto; background: none; color: var(--muted); font-size: 13px; }
  .sheet-grid thead .letter { padding-right: 24px; }
}
/* Under a finger: a field's words at 16 px, or iOS zooms the page in on focus and leaves it there, and what is pressed a finger's 44 px high. A desk's pointer keeps the sizes above. */
@media (pointer: coarse) {
  .sheet-tools :where(input, select), .sheet-panel :where(input, select), .sheet-grid td input, .sheet-grid td input.formula, .sheet-grid thead .sheet-rename { font-size: 16px; }
  .sheet-tools :where(input, select, button), .sheet-tools .sheet-rows, .sheet-panel :where(button, select), .sheet-rowbar button, .sheet-tabs button, .sheet-menu button, .sheet-detail-box header button { box-sizing: border-box; min-height: 44px; height: auto; }
  .sheet-tabs button { display: inline-flex; align-items: center; }
}
/* A row read whole at a narrow width: a sheet up from the foot, full width, a label and its value a line. */
.sheet-detail { position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; justify-content: flex-end; background: color-mix(in srgb, #000 32%, transparent); }
.sheet-detail-box { display: flex; flex-direction: column; max-height: min(80dvh, 640px); background: var(--bg); color: var(--text); border-top: 1px solid var(--line); border-radius: var(--r-lg, 14px) var(--r-lg, 14px) 0 0; font: 400 15px / 1.4 var(--font-ui); }
.sheet-detail-box header { display: flex; align-items: center; gap: 12px; padding: 14px 16px 12px; border-bottom: 1px solid var(--line); }
.sheet-detail-box h2 { flex: 1; min-width: 0; margin: 0; font: 600 17px / 1.3 var(--font-ui); overflow-wrap: anywhere; }
.sheet-detail-box header button { flex: none; height: 32px; padding: 0 14px; font: 500 13px / 1 var(--font-ui); color: var(--text); background: var(--panel-2); border: 1px solid var(--line); border-radius: 999px; cursor: pointer; }
.sheet-detail-box header button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sheet-detail-box dl { margin: 0; padding: 0 16px calc(12px + min(env(safe-area-inset-bottom, 0px), 20px)); overflow-y: auto; overscroll-behavior: contain; }
.sheet-detail-box dl > div { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 11px 0; border-bottom: 1px solid var(--line); }
.sheet-detail-box dl > div:last-child { border-bottom: 0; }
.sheet-detail-box dt { flex: none; max-width: 45%; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.sheet-detail-box dd { margin: 0; min-width: 0; text-align: right; overflow-wrap: anywhere; white-space: pre-wrap; }
.sheet-detail-box dd.num { font-variant-numeric: tabular-nums lining-nums; }

/* In the phone's app: no box and no card, the grid edge to edge on the app's ground, hairlines between rows, the header and the row numbers quiet, the text in the app's 16 px gutter. */
:where(:root[data-surface="phone"]) { background: var(--bg); }
:where(:root[data-surface="phone"][data-kind="sheet"]) body { padding: 12px 16px 0; }
:where(:root[data-surface="phone"]) .sheet-scroll { margin-inline: -16px; max-width: 100vw; border: 0; border-radius: 0; background: var(--bg); }
:where(:root[data-surface="phone"]) .sheet-grid :where(th, td) { background: var(--bg); border-right: 0; padding-inline: 10px; font-size: 14px; }
:where(:root[data-surface="phone"]) .sheet-grid thead th { background: var(--bg); padding-top: 0; vertical-align: middle; border-bottom-color: var(--line-strong, var(--line)); }
:where(:root[data-surface="phone"]) .sheet-grid thead button { padding-block: 0; }
:where(:root[data-surface="phone"]) .sheet-grid thead .letter { display: none; }
:where(:root[data-surface="phone"]) .sheet-grid thead .name { font: 600 12px / 1.2 var(--font-ui); color: var(--muted); }
:where(:root[data-surface="phone"]) .sheet-grid .rownum { background: var(--bg); padding-left: 16px; }
:where(:root[data-surface="phone"]) .sheet-grid tr > :last-child { padding-right: 16px; }
:where(:root[data-surface="phone"]) .sheet-grid tbody tr:hover :where(td, th) { background: var(--bg); }
:where(:root[data-surface="phone"]) .sheet-grid tbody tr:active :where(td, th) { background: var(--panel-2); }
:where(:root[data-surface="phone"]) .sheet-grid td.focus:not(:focus-visible) { box-shadow: none; }
:where(:root[data-surface="phone"]) .sheet-grid tfoot :where(th, td) { background: var(--bg); }
:where(:root[data-surface="phone"]) .sheet-grid .key { box-shadow: none; }
:where(:root[data-surface="phone"]) .sheet-grid .lead { box-shadow: none; }
:where(:root[data-surface="phone"]) .sheet-scroll:not(.at-start) .sheet-grid .lead { box-shadow: -1px 0 0 var(--bg), 1px 0 0 var(--line); }
/* The held key figure has a clear edge, and what slides under it fades into the ground there rather than stopping cut. */
:where(:root[data-surface="phone"]) .sheet-scroll.held .sheet-grid .key { box-shadow: -1px 0 0 var(--line); }
:where(:root[data-surface="phone"]) .sheet-scroll.held .sheet-grid .key::before { width: 20px; background: linear-gradient(to left, var(--bg), color-mix(in srgb, var(--bg) 0%, transparent)); border-right: 1px solid var(--line-strong, var(--line)); }
:where(:root[data-surface="phone"]) .sheet-tabs { margin-inline: -16px; padding-inline: 12px; }
`;
