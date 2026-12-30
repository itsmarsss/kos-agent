/**
 * What a page shows, measured from inside it (docs/phone-checks.md). The
 * scan's harness bundles this beside the dashboard and calls it by
 * `window.phoneProbe`, in Chrome and in WebKit alike, so both engines are
 * asked the same questions. Nothing here knows a page by name: every rule is
 * about text, boxes, scrollers and controls as the engine reports them.
 * Test-only: the dashboard itself never imports it.
 */

export type Box = [x: number, y: number, w: number, h: number];

/** Why a text or a control is in the document and not seen. */
export type Hidden = "display-none" | "visibility-hidden" | "transparent" | "zero-size" | "clipped" | "off-screen" | "aria-hidden";

export interface SeenText {
  text: string;
  /** Inside `<main>` (the page) or outside it (the shell round every page). */
  region: "page" | "shell";
  hidden?: Hidden;
  /** Kept for a screen reader as the name of a button or a link that shows an icon in its place. */
  named?: true;
}

export interface Scrollers {
  /** Every element, and "document", that scrolls on the way from a row to the root: now, or once its list is long. */
  all: string[];
  /** Those that scroll with the content there is now. */
  now: string[];
  /** The most on one row's way to the root. */
  deepest: number;
}

export interface Alignment {
  gutter: number;
  rows: number;
  /** The left x of each row's first text, to how many rows start there; text set to the centre or the right starts where its type's width says, and is not counted. */
  lefts: Record<string, number>;
  /** The right x of the control or picture a row ends in (in its far half), to how many rows end there. One that ends in words ends where the type does, and is not counted. */
  rights: Record<string, number>;
  /** The x a row starts and ends at when it keeps the gutter. */
  left: number;
  right: number;
}

export interface PageFacts {
  width: number;
  height: number;
  texts: SeenText[];
  scrollers: Scrollers;
  /** Controls a key still lands on that are not seen: the page's, then the shell's (outside `<main>`). */
  hiddenFocusable: string[];
  shellHiddenFocusable: string[];
  alignment: Alignment;
  /** Controls whose box is under 44 px either way. */
  smallTaps: string[];
  /** What is wider than the window, and text cut off with no ellipsis. */
  overflow: string[];
  /** Rows' and controls' boxes by a name that is the same in both engines. */
  boxes: Record<string, Box>;
}

/** What says a page did not draw as it would for its owner: never a violation to record, always a failure. */
export function broken(): string[] {
  const out: string[] = [];
  for (const e of document.querySelectorAll(".page-crash")) out.push(`the page crashed: ${squash(e.textContent ?? "").slice(0, 160)}`);
  for (const e of document.querySelectorAll(".kos-widget-error")) out.push(`a widget failed: ${squash(e.textContent ?? "").slice(0, 160)}`);
  // The made-up host is asked for no error: one the page says is a read it could not use.
  for (const e of document.querySelectorAll(".ops-alert--err")) out.push(`the page says it failed: ${squash(e.textContent ?? "").slice(0, 160)}`);
  for (const read of (window as { UNANSWERED?: string[] }).UNANSWERED ?? []) out.push(`the made-up host has no answer for ${read}`);
  return [...new Set(out)];
}

export interface Motion {
  /** What came onto the screen: the largest first. */
  entered: string[];
  /** What kind of thing the largest is. */
  kind: "sheet" | "menu" | "content" | "nothing";
  /** Transitions and animations of place, size or opacity, and view transitions, that ran on what entered. */
  ran: string[];
  /** What entered was drawn in three or more places or sizes on its way in. */
  moved: boolean;
  /** It went there by a transition or animation of place or size, or in small steps one after another: not at a stroke, as reads landing apart lay a page out again. */
  slid: boolean;
  /** What entered was drawn at three or more opacities on its way in. */
  faded: boolean;
}

/** What a sheet or a card over the page did as it was shut. */
export interface Leaving {
  what: string;
  /** Gone from the screen within the watch. */
  gone: boolean;
  /** Drawn in three or more places or sizes on its way out. */
  moved: boolean;
  /** Drawn at three or more opacities on its way out. */
  faded: boolean;
}

const TAP = 44;
const SLACK = 1.5;
const FILLER = 4000;
const CONTROLS = 'button, a[href], [role="button"], [role="tab"], [role="switch"], input:not([type="hidden"]), select, textarea, summary';
const FOCUSABLE = `${CONTROLS}, [tabindex], [contenteditable="true"]`;

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const isWord = (s: string): boolean => /[\p{L}\p{N}]/u.test(s);

/** An element by tag and its first two classes, a class that says a state (`is-active`) passed over: stable while the markup is. */
export function describe(e: Element): string {
  const classes = (typeof e.className === "string" ? e.className : (e.getAttribute("class") ?? "")).split(/\s+/).filter((c) => c && !/^(is|has)-/.test(c)).slice(0, 2);
  return e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + classes.map((c) => `.${c}`).join("");
}

const named = (e: Element): string => squash(e.getAttribute("aria-label") || e.textContent || e.getAttribute("title") || "").slice(0, 40);

interface State {
  hidden?: Hidden;
  /** What cuts it, where no scroll brings the rest into view. */
  clip: { l: number; t: number; r: number; b: number };
}

const OPEN = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
const scrolls = (v: string): boolean => v === "auto" || v === "scroll" || v === "overlay";
const cuts = (v: string): boolean => v === "hidden" || v === "clip";

/** A screen reader's own words: drawn in a 1 px box, or clipped to nothing. */
function clippedAway(cs: CSSStyleDeclaration, e: Element): boolean {
  if (/rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(cs.clip) || /inset\(50%\)/.test(cs.clipPath)) return true;
  const r = e.getBoundingClientRect();
  return cuts(cs.overflowX) && cuts(cs.overflowY) && r.width <= 1.5 && r.height <= 1.5;
}

function reader(): (e: Element) => State {
  const known = new Map<Element, State>();
  const of = (e: Element): State => {
    const had = known.get(e);
    if (had) return had;
    const up: State = e.parentElement ? of(e.parentElement) : { clip: OPEN };
    const cs = getComputedStyle(e);
    let hidden = up.hidden;
    if (!hidden || hidden === "aria-hidden") {
      // Not drawn at all: `display: none`, or inside what the engine skips (a closed <details>, `content-visibility: hidden`).
      // `display: contents` has no box of its own and its children are drawn, so it is not asked.
      if (cs.display === "none" || (cs.display !== "contents" && e.checkVisibility?.() === false)) hidden = "display-none";
      else if (cs.visibility !== "visible") hidden = "visibility-hidden";
      else if (parseFloat(cs.opacity) === 0) hidden = "transparent";
      else if (clippedAway(cs, e)) hidden = "clipped";
      else if (e.getAttribute("aria-hidden") === "true") hidden = "aria-hidden";
    }
    // A fixed box is cut by the window, not by what it sits in.
    let clip = cs.position === "fixed" ? OPEN : up.clip;
    if (cs.display !== "none" && (cuts(cs.overflowX) || cuts(cs.overflowY))) {
      const r = e.getBoundingClientRect();
      clip = { l: cuts(cs.overflowX) ? Math.max(clip.l, r.left) : clip.l, t: cuts(cs.overflowY) ? Math.max(clip.t, r.top) : clip.t, r: cuts(cs.overflowX) ? Math.min(clip.r, r.right) : clip.r, b: cuts(cs.overflowY) ? Math.min(clip.b, r.bottom) : clip.b };
    }
    const state: State = { clip, ...(hidden ? { hidden } : {}) };
    known.set(e, state);
    return state;
  };
  return of;
}

/** Why a box in `e` is not seen, if it is not: `e`'s own state, then the box against what cuts it and against the page's reach. */
function unseen(state: State, r: DOMRect | undefined): Hidden | undefined {
  if (state.hidden && state.hidden !== "aria-hidden") return state.hidden;
  if (!r || r.width < 0.5 || r.height < 0.5) return "zero-size";
  const c = state.clip;
  if (Math.min(r.right, c.r) - Math.max(r.left, c.l) < 1 || Math.min(r.bottom, c.b) - Math.max(r.top, c.t) < 1) return "clipped";
  // Left of or above the page is where no scroll goes; right of it only when the page does not scroll that far.
  const root = document.scrollingElement ?? document.documentElement;
  if (r.right + root.scrollLeft <= 0 || r.bottom + root.scrollTop <= 0 || r.left + root.scrollLeft >= Math.max(innerWidth, root.scrollWidth)) return "off-screen";
  return state.hidden;
}

/** What a control says to a screen reader while it shows the eye an icon: hidden words, and not lost ones. */
function namesAnIcon(parent: Element, hidden: Hidden | undefined, of: (e: Element) => State): boolean {
  if (hidden !== "clipped" || of(parent).hidden !== "clipped") return false;
  const control = parent.closest("button, a[href], [role='button'], [role='link']");
  return [...(control?.querySelectorAll("svg, img") ?? [])].some((icon) => {
    const why = unseen(of(icon), icon.getBoundingClientRect());
    return why === undefined || why === "aria-hidden";
  });
}

/** A box's right edge as far as it is drawn: what cuts it stops it. */
const shownRight = (state: State, r: DOMRect): number => Math.min(r.right, state.clip.r);

function textBox(node: Text): DOMRect | undefined {
  const range = document.createRange();
  range.selectNodeContents(node);
  return [...range.getClientRects()].find((r) => r.width >= 0.5 && r.height >= 0.5);
}

/** Whether `e` is the page's, not the shell's: in `<main>`, or in what a page opened over itself, which is drawn at the body. */
const ofPage = (e: Element): boolean => !!e.closest("main, body > .kos-leaves");

function texts(of: (e: Element) => State): Array<SeenText & { node: Text; box?: DOMRect }> {
  const out: Array<SeenText & { node: Text; box?: DOMRect }> = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const node = n as Text;
    const parent = node.parentElement;
    const text = squash(node.data);
    if (!parent || !text || !isWord(text) || parent.closest("script, style, noscript, template, option, [data-phone-probe]")) continue;
    const box = textBox(node);
    const hidden = unseen(of(parent), box);
    out.push({ node, text: text.slice(0, 90), region: ofPage(parent) ? "page" : "shell", ...(hidden ? { hidden } : {}), ...(namesAnIcon(parent, hidden, of) ? { named: true as const } : {}), ...(box ? { box } : {}) });
  }
  return out;
}

/**
 * The rows of a page: each text of the page that is seen, by the widest
 * thing round it that is still one row (most of the page across, no taller
 * than two lines of a list).
 */
function rows(seen: Array<SeenText & { node: Text; box?: DOMRect }>): Element[] {
  const main = document.querySelector("main");
  if (!main) return [];
  const across = main.getBoundingClientRect().width * 0.8;
  const found = new Set<Element>();
  for (const t of seen) {
    if (t.hidden || t.region !== "page") continue;
    let row: Element | undefined;
    for (let e = t.node.parentElement; e && e !== main; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      if (r.height > 100) break;
      if (r.width >= across) row = e;
    }
    if (row) found.add(row);
  }
  return [...found].filter((e) => ![...found].some((o) => o !== e && o.contains(e)));
}

function scrollers(list: Element[], seen: Array<SeenText & { node: Text }>): Scrollers {
  const root = document.scrollingElement ?? document.documentElement;
  const rootCs = getComputedStyle(document.documentElement);
  const documentScrolls = (): boolean => !cuts(rootCs.overflowY) && root.scrollHeight > innerHeight + 1;
  const elementScrolls = (e: Element): boolean => e.scrollHeight > e.clientHeight + 1;
  const mayScroll = (e: Element): boolean => scrolls(getComputedStyle(e).overflowY) && e.tagName !== "TEXTAREA";
  const all = new Set<string>(), now = new Set<string>();
  let deepest = 0;
  // Where content could grow: each row's parent (a page's head is not a list, and stays put), and every scroller that holds words of the page that are seen (a grid, a block of code, a pane).
  const grown = new Set<Element>(list.filter((e) => !e.closest("header")).map((e) => e.parentElement).filter((e): e is HTMLElement => !!e));
  for (const t of seen) {
    if (t.hidden || t.region !== "page") continue;
    for (let e = t.node.parentElement; e && e !== document.body; e = e.parentElement) if (mayScroll(e)) grown.add(e);
  }
  for (const parent of grown) {
    const path: Element[] = [];
    for (let e: Element | null = parent; e && e !== document.documentElement && e !== document.body; e = e.parentElement) if (mayScroll(e)) path.push(e);
    const before = new Set<string>(path.filter(elementScrolls).map(describe));
    if (documentScrolls()) before.add("document");
    // Made long: what it is in grows, and whatever holds that to a height is what scrolls.
    const filler = document.createElement("div");
    filler.dataset.phoneProbe = "";
    filler.style.cssText = `flex: none; width: 1px; height: ${FILLER}px; grid-column: 1 / -1;`;
    parent.append(filler);
    const after = new Set<string>(path.filter(elementScrolls).map(describe));
    if (documentScrolls()) after.add("document");
    filler.remove();
    for (const s of before) {
      now.add(s);
      all.add(s);
    }
    for (const s of after) all.add(s);
    deepest = Math.max(deepest, new Set([...before, ...after]).size);
  }
  return { all: [...all].sort(), now: [...now].sort(), deepest };
}

/** Whether words are set from the centre or the right, so that where they start follows how wide the type is. */
function startFollowsType(node: Text, box: DOMRect, row: Element): boolean {
  for (let e = node.parentElement; e; e = e === row ? null : e.parentElement) {
    const cs = getComputedStyle(e);
    if (/flex/.test(cs.display) && cs.flexDirection.startsWith("row") && /center|end|right|space-around|space-evenly/.test(cs.justifyContent)) return true;
    if (cs.display.startsWith("inline") || !/center|right|end/.test(cs.textAlign)) continue;
    if (box.left - e.getBoundingClientRect().left - e.clientLeft - parseFloat(cs.paddingLeft) > 1) return true;
  }
  return false;
}

function alignment(list: Element[], seen: Array<SeenText & { node: Text; box?: DOMRect }>, of: (e: Element) => State): Alignment {
  const main = document.querySelector("main");
  const frame = main?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
  const raw = main ? getComputedStyle(main).getPropertyValue("--page-gutter").trim() : "";
  const gutter = raw.endsWith("rem") ? parseFloat(raw) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(raw) || 0;
  const lefts: Record<string, number> = {}, rights: Record<string, number> = {};
  for (const row of list) {
    const inside = seen.filter((t) => !t.hidden && t.box && row.contains(t.node));
    const first = inside[0]?.box;
    if (!first) continue;
    if (!startFollowsType(inside[0]!.node, first, row)) {
      const l = String(Math.round(first.left));
      lefts[l] = (lefts[l] ?? 0) + 1;
    }
    // What a row ends in: whatever starts in its far half (a value, a control, a chevron). Words that only run out there end nowhere in particular.
    const box = row.getBoundingClientRect();
    const mid = box.left + box.width / 2;
    const words = inside.filter((t) => t.box !== first && t.box!.left >= mid && !t.node.parentElement!.closest("button, select, [role='switch']")).map((t) => shownRight(of(t.node.parentElement!), t.box!));
    const ends: number[] = [];
    for (const leaf of row.querySelectorAll("svg, img, button, input, select, [role='switch']")) {
      const r = leaf.getBoundingClientRect();
      if (r.left >= mid && !unseen(of(leaf), r)) ends.push(shownRight(of(leaf), r));
    }
    if (!ends.length || Math.max(...words) > Math.max(...ends) + 1) continue;
    const r = String(Math.round(Math.max(...ends)));
    rights[r] = (rights[r] ?? 0) + 1;
  }
  return { gutter, rows: list.length, lefts, rights, left: Math.round(frame.left + gutter), right: Math.round(frame.right - gutter) };
}

/** A control's box under a finger: itself, or the ::after hung round it. */
function tapBox(e: Element): { w: number; h: number } {
  const r = e.getBoundingClientRect();
  let l = r.left, t = r.top, right = r.right, b = r.bottom;
  const a = getComputedStyle(e, "::after");
  if (a.content !== "none" && a.position === "absolute" && a.pointerEvents !== "none") {
    const m = a.transform.match(/matrix\(([^)]+)\)/)?.[1]?.split(",").map(Number) ?? [1, 0, 0, 1, 0, 0];
    const x = r.left + e.clientLeft + parseFloat(a.left) + (m[4] ?? 0), y = r.top + e.clientTop + parseFloat(a.top) + (m[5] ?? 0);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      l = Math.min(l, x); right = Math.max(right, x + parseFloat(a.width)); t = Math.min(t, y); b = Math.max(b, y + parseFloat(a.height));
    }
  }
  return { w: right - l, h: b - t };
}

/** Set in a line of words: a link or chip there is its words' size, as phonetaps.chrome.test.ts reads it. */
function inProse(e: Element): boolean {
  if (!getComputedStyle(e).display.startsWith("inline")) return false;
  if (e.tagName === "A" && !e.getAttribute("class")) return true;
  return [...(e.parentElement?.childNodes ?? [])].some((n) => n.nodeType === 3 && squash(n.textContent ?? "") !== "");
}

/** The ring or shadow drawn round an element, as one word to compare. */
const ring = (e: Element): string => {
  const cs = getComputedStyle(e);
  return `${cs.outlineStyle === "none" ? "" : `${cs.outlineStyle} ${cs.outlineWidth}`} ${cs.boxShadow}`;
};

/**
 * Whether a key landing on an unseen control still shows where it is: the
 * control comes into view, or what it belongs to is ringed for it (a row
 * whose More button is a screen reader's). Moves the focus, so it is asked
 * when all else is measured.
 */
function showsOnFocus(e: HTMLElement): boolean {
  const held: Element[] = [];
  for (let p = e.parentElement; p && p.tagName !== "MAIN" && p !== document.body; p = p.parentElement) held.push(p);
  const before = held.map(ring);
  e.focus({ preventScroll: true });
  // A fade in on focus is where it ends, not where it starts.
  for (const p of [e, ...held]) for (const a of p.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
  const shows = !unseen(reader()(e), e.getBoundingClientRect()) || held.some((p, i) => ring(p) !== before[i]);
  e.blur();
  return shows;
}

const toldHidden = (list: Array<[HTMLElement, Hidden]>): string[] => list.filter(([e]) => !showsOnFocus(e)).map(([e, why]) => `${describe(e)} "${named(e)}" (${why})`);

function controls(of: (e: Element) => State): { small: string[]; hidden: Array<[HTMLElement, Hidden]>; shellHidden: Array<[HTMLElement, Hidden]>; shown: Element[] } {
  const small: string[] = [], hidden: Array<[HTMLElement, Hidden]> = [], shellHidden: Array<[HTMLElement, Hidden]> = [], shown: Element[] = [];
  for (const e of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (e.closest("[inert], [data-phone-probe]") || (e as HTMLButtonElement).disabled) continue;
    const state = of(e);
    // What is not drawn at all takes no focus: only what a key can still land on is told.
    if (state.hidden === "display-none" || state.hidden === "visibility-hidden") continue;
    const why = unseen(state, e.getBoundingClientRect());
    if (why) {
      if (e.tabIndex >= 0) (ofPage(e) ? hidden : shellHidden).push([e, why]);
      continue;
    }
    if (!e.matches(CONTROLS) || getComputedStyle(e).pointerEvents === "none") continue;
    shown.push(e);
    if (e.matches("input, textarea, select") || inProse(e) || (e.matches('input[type="checkbox"]') && e.closest("label"))) continue;
    const box = tapBox(e);
    const short = [box.w < TAP - SLACK ? "wide" : "", box.h < TAP - SLACK ? "tall" : ""].filter(Boolean).join(" and ");
    if (short) small.push(`${describe(e)} "${named(e)}" under ${TAP} ${short}`);
  }
  return { small, hidden, shellHidden, shown };
}

function overflow(seen: Array<SeenText & { node: Text; box?: DOMRect }>, of: (e: Element) => State): string[] {
  const out: string[] = [];
  const root = document.scrollingElement ?? document.documentElement;
  if (root.scrollWidth > innerWidth + 1) out.push("the page is wider than the window");
  const wide = new Set<Element>();
  for (const e of document.body.querySelectorAll("*")) {
    if (e.parentElement && wide.has(e.parentElement)) { wide.add(e); continue; }
    const r = e.getBoundingClientRect();
    // Partly in the window and past its edge; what a sideways strip holds is a turn of a finger away.
    if (r.width < 1 || r.left >= innerWidth || r.right <= 0 || (r.right <= innerWidth + 1 && r.left >= -1)) continue;
    const state = of(e);
    if (unseen(state, r) || (shownRight(state, r) <= innerWidth + 1 && Math.max(r.left, state.clip.l) >= -1)) continue;
    let strip = false;
    for (let p = e.parentElement; p && !strip; p = p.parentElement) strip = scrolls(getComputedStyle(p).overflowX);
    if (strip) continue;
    wide.add(e);
    out.push(`${describe(e)} runs past the window`);
  }
  // Words cut off: they run past the nearest thing round them that cuts, and it does not say so with an ellipsis, a line clamp or a fade.
  const cut = new Set<Element>();
  for (const t of seen) {
    if (t.hidden) continue;
    let e = t.node.parentElement;
    // A fixed box is cut by the window, not by what it sits in: the search stops there.
    while (e && e !== document.body && !cuts(getComputedStyle(e).overflowX) && !cuts(getComputedStyle(e).overflowY)) e = getComputedStyle(e).position === "fixed" ? null : e.parentElement;
    if (!e || e === document.body || cut.has(e)) continue;
    const cs = getComputedStyle(e);
    const range = document.createRange();
    range.selectNodeContents(t.node);
    const words = range.getBoundingClientRect(), box = e.getBoundingClientRect();
    const clamp = cs.getPropertyValue("-webkit-line-clamp");
    const faded = cs.maskImage !== "none" && cs.maskImage !== "";
    const sideways = cuts(cs.overflowX) && (words.right > box.right + 1 || words.left < box.left - 1) && cs.textOverflow !== "ellipsis";
    const down = cuts(cs.overflowY) && words.bottom > box.bottom + 1 && (clamp === "none" || clamp === "");
    if ((sideways || down) && !faded) {
      cut.add(e);
      out.push(`${describe(e)} cuts "${t.text.slice(0, 40)}" with no ellipsis`);
    }
  }
  return out;
}

function boxes(list: Element[], shown: Element[]): Record<string, Box> {
  const out: Record<string, Box> = {};
  const add = (kind: string, e: Element): void => {
    const r = e.getBoundingClientRect();
    const base = `${kind} ${describe(e)} "${named(e).slice(0, 30)}"`;
    let key = base;
    for (let i = 2; key in out; i++) key = `${base} #${i}`;
    out[key] = [Math.round(r.left * 10) / 10, Math.round((r.top + (document.scrollingElement?.scrollTop ?? 0)) * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10];
  };
  for (const e of list) add("row", e);
  for (const e of shown) add("control", e);
  return out;
}

/** Everything the scan records of the page as it stands. */
export function facts(): PageFacts {
  const of = reader();
  const seen = texts(of);
  const list = rows(seen);
  const found = controls(of);
  const measured = {
    width: innerWidth,
    height: innerHeight,
    texts: seen.map(({ text, region, hidden, named }) => ({ text, region, ...(hidden ? { hidden } : {}), ...(named ? { named } : {}) })),
    scrollers: scrollers(list, seen),
    alignment: alignment(list, seen, of),
    smallTaps: found.small,
    overflow: overflow(seen, of),
    boxes: boxes(list, found.shown),
  };
  return { ...measured, hiddenFocusable: toldHidden(found.hidden), shellHiddenFocusable: toldHidden(found.shellHidden) };
}

/** What is still read: how many reads are on their way, and the kit's places for what they bring. Not aria-busy, which a chat is through a whole turn, nor a folder's place: the made-up host has no list for some folders, and theirs stands. */
export function reading(): string {
  const reads = (window as { READING?: number }).READING;
  const places = [...document.querySelectorAll("main .skeleton:not(.finder-reading *), [role='dialog'] .skeleton:not(.finder-reading *)")].map((e) => e.parentElement?.closest("[class]")?.className);
  return [...(reads ? [`${reads} reads`] : []), ...new Set(places)].join(", ");
}

/**
 * What settles when the page has: the same twice running means its reads
 * are drawn and nothing is still moving into place (how much there is, and
 * where a sample of it stands). Nothing while a part is still read.
 */
export function signature(): string {
  // A place kept for what is still read stands as still as the page does.
  if (reading()) return "";
  const every = [...document.body.querySelectorAll("main *, [role='dialog'] *")];
  const step = Math.max(1, Math.floor(every.length / 60));
  let where = 0;
  for (let i = 0; i < every.length; i += step) {
    const r = every[i]!.getBoundingClientRect();
    where += Math.round(r.left) + Math.round(r.top) + Math.round(r.width);
  }
  const moving = document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity).length;
  return `${document.body.querySelectorAll("*").length}:${document.body.innerText.length}:${where}:${moving}`;
}

const tap = (e: Element): void => {
  e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
  e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
  (e as HTMLElement).click();
};

/** The first control of a kind that is seen in the page; what each kind is, by role and not by page. */
const TARGETS: Record<string, string> = {
  tab: 'main [role="tab"][aria-selected="false"], main nav:has([aria-current="page"]) a[href]:not([aria-current])',
  menu: 'main [aria-haspopup="menu"], main [aria-haspopup="true"], main button[aria-label="More"]',
  row: "main [data-row-main]",
  dialog: 'main [aria-haspopup="dialog"]',
};

/** Whether a finger put on the middle of a control reaches it: a row under a sheet, or under a bar, is not one that can be pressed. */
function reached(e: Element): boolean {
  e.scrollIntoView({ block: "center", behavior: "instant" });
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), r.top + r.height / 2);
  return !!hit && (e.contains(hit) || !!e.parentElement?.contains(hit));
}

const SAMPLE_MS = 16;
const WATCH_MS = 700;
const BIG = 0.02;
/** What a transition or animation changes when it is one of arrival: place, size or opacity, not a colour answering a press. */
const ARRIVES = /^(opacity|transform|translate|scale|rotate|clip-path|inset|top|right|bottom|left|width|height|max-height|max-width|grid-template-rows|grid-template-columns|margin.*|offset.*)$/i;

/** Those of them that carry it from place to place or size to size. */
const CARRIES = /^(transform|translate|scale|rotate|inset|top|right|bottom|left|width|height|max-height|max-width|grid-template-rows|grid-template-columns|margin.*)$/i;
function carries(a: Animation): boolean {
  if ("transitionProperty" in a) return CARRIES.test(String(a.transitionProperty));
  return ((a.effect as KeyframeEffect | null)?.getKeyframes() ?? []).some((f) => Object.keys(f).some((k) => CARRIES.test(k)));
}

/** The most px a step of a script's slide is at its slow end, and how many of them in a row are one. A read lands by a row at a time, and then stands. */
const STEP_PX = 16;
const STEPS = 3;
/** Samples it may stand still between two: one frame seen more than once. */
const HELD = 2;

/** Whether something seen at these places and sizes, a sample each, went from one to the next in small steps. */
export function crept(samples: readonly (readonly number[])[]): boolean {
  let steps = 0, still = 0;
  for (let i = 1; i < samples.length; i++) {
    const step = Math.max(...samples[i]!.map((n, k) => Math.abs(n - samples[i - 1]![k]!)));
    if (step === 0) {
      if (++still > HELD) steps = 0;
      continue;
    }
    still = 0;
    steps = step <= STEP_PX ? steps + 1 : 0;
    if (steps >= STEPS) return true;
  }
  return false;
}

function arrives(a: Animation): boolean {
  if ("transitionProperty" in a) return ARRIVES.test(String(a.transitionProperty));
  const frames = (a.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
  return frames.some((f) => Object.keys(f).some((k) => ARRIVES.test(k)));
}

/**
 * One interaction, watched: `how` is a kind in TARGETS (its first seen
 * control is tapped) or `#/address` (the route changes). Told: what came
 * onto the screen (added to the document, or there and hidden until now),
 * the transitions and animations that ran on it, and whether it was drawn
 * in between on its way in. `undefined` when the page has no such control
 * that a finger could reach.
 */
export async function act(how: string): Promise<Motion | undefined> {
  const of = reader();
  const target = how.startsWith("#") ? undefined : [...document.querySelectorAll(TARGETS[how] ?? how)].find((e) => !unseen(of(e), e.getBoundingClientRect()) && reached(e));
  if (!how.startsWith("#") && !target) return undefined;
  const area = innerWidth * innerHeight;
  const wasUnseen = new WeakSet<Element>();
  for (const e of document.body.querySelectorAll("*")) if (unseen(of(e), e.getBoundingClientRect())) wasUnseen.add(e);
  const entered = new Set<Element>();
  const ran = new Set<string>();
  const pending: Array<[Element, string]> = [];
  const watch = new MutationObserver((records) => {
    for (const m of records) {
      if (m.type === "childList") for (const n of m.addedNodes) if (n instanceof Element && !n.closest("[data-phone-probe]")) entered.add(n);
      if (m.type === "attributes" && m.target instanceof Element && wasUnseen.has(m.target)) entered.add(m.target);
      // Words changed where they stand (a list redrawn in the same rows) are new content too.
      if (m.type === "characterData" && m.target.parentElement) entered.add(m.target.parentElement);
    }
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "open", "style", "aria-hidden", "data-state"] });
  const heard = (e: Event): void => {
    if (!(e.target instanceof Element)) return;
    if (!(e instanceof TransitionEvent)) pending.push([e.target, `animation ${(e as AnimationEvent).animationName} on ${describe(e.target)}`]);
    else if (ARRIVES.test(e.propertyName)) pending.push([e.target, `transition of ${e.propertyName} on ${describe(e.target)}`]);
  };
  document.addEventListener("transitionrun", heard, true);
  document.addEventListener("animationstart", heard, true);

  if (target) tap(target);
  else location.hash = how;

  const places = new Map<Element, Set<string>>(), opacities = new Map<Element, Set<string>>();
  const ways = new Map<Element, number[][]>(), carried = new Set<Element>();
  const note = (into: Map<Element, Set<string>>, e: Element, value: string): void => void into.set(e, (into.get(e) ?? new Set()).add(value));
  for (const end = performance.now() + WATCH_MS; performance.now() < end; await new Promise((r) => setTimeout(r, SAMPLE_MS))) {
    for (const e of [...entered].flatMap((n) => (n.isConnected ? [n, ...n.children] : []))) {
      const r = e.getBoundingClientRect();
      const place = [r.left, r.top, r.width, r.height].map(Math.round);
      note(places, e, String(place));
      ways.set(e, [...(ways.get(e) ?? []), place]);
      note(opacities, e, getComputedStyle(e).opacity);
    }
    for (const a of document.getAnimations()) {
      const effect = a.effect as KeyframeEffect | null;
      const timing = effect?.getComputedTiming();
      if (!effect?.target || !timing || timing.iterations === Infinity || Number(timing.duration) < 20) continue;
      if (carries(a)) carried.add(effect.target);
      if (effect.pseudoElement?.startsWith("::view-transition")) ran.add("view transition");
      else if (arrives(a)) pending.push([effect.target, `script animation on ${describe(effect.target)}`]);
    }
  }
  watch.disconnect();
  document.removeEventListener("transitionrun", heard, true);
  document.removeEventListener("animationstart", heard, true);

  const after = reader();
  const size = (e: Element): number => e.getBoundingClientRect().width * e.getBoundingClientRect().height;
  const seen = (e: Element): boolean => !unseen(after(e), e.getBoundingClientRect());
  // What entered may be a wrapper with no box of its own (its children are fixed, or it is `display: contents`): then it is its first children that are seen.
  const drawnOf = (e: Element, depth = 0): Element[] => (!e.isConnected ? [] : seen(e) ? [e] : depth > 3 ? [] : [...e.children].flatMap((c) => drawnOf(c, depth + 1)));
  const stayed = [...new Set([...entered].flatMap((e) => drawnOf(e)))];
  const top = stayed.filter((e) => !stayed.some((o) => o !== e && o.contains(e))).sort((a, b) => size(b) - size(a));
  // Too little of the screen to be a change of it: a count ticking, a mark on the control pressed.
  if (top.reduce((sum, e) => sum + size(e), 0) / area < BIG) top.length = 0;
  const onEntered = (e: Element): boolean => e !== document.body && e !== document.documentElement && top.some((n) => n.contains(e) || e.contains(n));
  for (const [el, name] of pending) if (onEntered(el)) ran.add(name);
  const first = top[0];
  const kind: Motion["kind"] = !first ? "nothing" : first.closest('[role="dialog"], .kos-sheet, .drawer, .modal') || first.querySelector('[role="dialog"]') ? "sheet" : first.closest('[role="menu"], [role="listbox"], .kos-pop') || first.querySelector('[role="menu"]') ? "menu" : "content";
  // Three or more: two is a read arriving and the layout answering it, not a move.
  const drawn = (seen: Map<Element, Set<string>>): boolean => [...seen].some(([e, values]) => onEntered(e) && values.size >= 3);
  return { entered: top.slice(0, 3).map(describe), kind, ran: [...ran].sort().slice(0, 4), moved: drawn(places), slid: [...carried].some(onEntered) || [...ways].some(([e, way]) => onEntered(e) && crept(way)), faded: drawn(opacities) };
}

/**
 * The dialog on top shut, by its own close or by Escape, and watched until
 * it is gone: whether it was drawn on its way out or was there one frame
 * and not the next. `undefined` with no dialog open.
 */
export async function leave(): Promise<Leaving | undefined> {
  const seen = (e: Element): boolean => e.isConnected && !unseen(reader()(e), e.getBoundingClientRect());
  const box = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(seen).at(-1);
  if (!box) return undefined;
  const what = describe(box);
  const parts = [box, ...box.children];
  const places = new Map<Element, Set<string>>(), opacities = new Map<Element, Set<string>>();
  const close = box.querySelector('button[aria-label^="Close"]');
  if (close) tap(close);
  else (box.contains(document.activeElement) ? document.activeElement! : box).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  let gone = false;
  for (const end = performance.now() + WATCH_MS; !gone && performance.now() < end; await new Promise((r) => setTimeout(r, SAMPLE_MS))) {
    gone = !seen(box);
    if (gone) break;
    for (const e of parts) {
      const r = e.getBoundingClientRect();
      places.set(e, (places.get(e) ?? new Set()).add(`${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`));
      opacities.set(e, (opacities.get(e) ?? new Set()).add(getComputedStyle(e).opacity));
    }
  }
  const drawn = (on: Map<Element, Set<string>>): boolean => [...on.values()].some((values) => values.size >= 3);
  return { what, gone, moved: drawn(places), faded: drawn(opacities) };
}
