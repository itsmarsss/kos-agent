/**
 * What a device says of its own screen, as rows to read off the card or
 * paste from its Copy: the window, where the browser puts a fixed layer,
 * the height units, the viewports, the safe area, how far the document is
 * scrolled and where the shell's boxes end, with a log of what changed.
 *
 * Two kinds of reading. The steady ones (sizes, units, insets, the fixed
 * layer) change rarely and are logged as they do (screenrecorder.ts). The
 * moving ones follow every scroll and the focus: shown live, never logged
 * as changes, so a swipe or a tap into a field cannot push a real change
 * out of the log; each entry says how they stood. `readSteady` and `readMoving`
 * ask the browser; the rows, the log and the copied text are pure.
 */

export interface Size {
  width: number;
  height: number;
}

export const UNITS = ["vh", "svh", "dvh", "lvh"] as const;
export type Unit = (typeof UNITS)[number];

/** A shell box by its name, and where it ends from the window's top; null when the page has none. */
export interface ShellEdge {
  name: string;
  bottom: number | null;
}

export interface SteadyReading {
  window: Size;
  /** A `position: fixed; inset: 0` box, as the browser places it. */
  fixed: { top: number; bottom: number; height: number };
  /** A fixed box from the top, `--window-h` tall. */
  windowH: { height: number; bottom: number };
  /** 100 of each unit in px; null for a unit the browser does not know. */
  units: Record<Unit, number | null>;
  /** Null where the browser has no visual viewport. */
  visual: (Size & { scale: number }) | null;
  clientHeight: number;
  safe: { top: number; right: number; bottom: number; left: number };
  /** `--kb-inset` as computed; empty when nothing set it. */
  kbInset: string;
  /** The root's `data-scroll-lock`; null when it has none. */
  scrollLock: string | null;
  installed: boolean;
  screen: Size;
  pixelRatio: number;
}

export interface MovingReading {
  /** Whether something typed into has the focus. */
  editing: boolean;
  scrollY: number;
  /** The root's own scroll, and how tall it and the body say their content is. */
  scrollTop: number;
  scrollHeight: number;
  bodyScrollHeight: number;
  /** Null where the browser has no visual viewport. */
  visual: { offsetTop: number; pageTop: number } | null;
  shell: ShellEdge[];
}

export interface ScreenRow {
  label: string;
  value: string;
}

/** One row's value before and after. */
export interface ScreenChange {
  label: string;
  from: string;
  to: string;
}

/** What changed together: when (ms), on which page, and how things stood then (the scroll, a field in focus). */
export interface ScreenLogEntry {
  at: number;
  route: string;
  changes: ScreenChange[];
  context: string;
}

/** What is docked at a window's foot, in the order the shell draws them. */
export const FEET = [".side-foot", ".chats-foot", ".chats-composer", ".finder-side-foot"] as const;

/** How many changes the log holds, and how many of them the card shows. */
export const LOG_KEEP = 20;
export const LOG_SHOWN = 8;
/** How soon the same rows changing again are one change still under way. */
export const LOG_BURST_MS = 1000;

export const STANDALONE = "(display-mode: standalone)";
const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/** A px figure: whole where it is, else to two places. */
export function px(n: number): string {
  return String(Math.round(n * 100) / 100);
}

const size = (s: Size): string => `${px(s.width)} × ${px(s.height)}`;

/** The steady rows, what tells a short window first. */
export function steadyRows(r: SteadyReading): ScreenRow[] {
  return [
    { label: "Window", value: size(r.window) },
    { label: "Fixed layer t / b / h", value: [r.fixed.top, r.fixed.bottom, r.fixed.height].map(px).join(" / ") },
    { label: "--window-h h / bottom", value: `${px(r.windowH.height)} / ${px(r.windowH.bottom)}` },
    { label: UNITS.join(" / "), value: UNITS.map((u) => (r.units[u] === null ? "none" : px(r.units[u]))).join(" / ") },
    { label: "Visual viewport", value: r.visual ? `${size(r.visual)}, scale ${px(r.visual.scale)}` : "none" },
    { label: "clientHeight", value: px(r.clientHeight) },
    { label: "Safe area t / r / b / l", value: [r.safe.top, r.safe.right, r.safe.bottom, r.safe.left].map(px).join(" / ") },
    { label: "--kb-inset", value: r.kbInset || "unset" },
    { label: "data-scroll-lock", value: r.scrollLock === null ? "unset" : r.scrollLock || "on" },
    { label: "Installed", value: r.installed ? "Yes" : "No" },
    { label: "Device screen", value: `${size(r.screen)} @${px(r.pixelRatio)}x` },
  ];
}

/** The rows a scroll or the focus moves; a shell box ends at `bottom` of the window's `windowHeight`. */
export function movingRows(r: MovingReading, windowHeight: number): ScreenRow[] {
  return [
    { label: "Editing", value: r.editing ? "Yes" : "No" },
    { label: "scrollY / scrollTop", value: `${px(r.scrollY)} / ${px(r.scrollTop)}` },
    { label: "Visual offsetTop / pageTop", value: r.visual ? `${px(r.visual.offsetTop)} / ${px(r.visual.pageTop)}` : "none" },
    { label: "Scroll height root / body", value: `${px(r.scrollHeight)} / ${px(r.bodyScrollHeight)}` },
    ...r.shell.map((edge) => ({ label: `Shell ${edge.name}`, value: edge.bottom === null ? "none" : `bottom ${px(edge.bottom)} of ${px(windowHeight)}` })),
  ];
}

/** How things stood as a change was logged, in a few words: the scroll, and a field in focus. */
export function contextWords(r: MovingReading): string {
  return `scrollY ${px(r.scrollY)}${r.visual ? `, offsetTop ${px(r.visual.offsetTop)}` : ""}${r.editing ? ", editing" : ""}`;
}

/** A value cut to one short line for its row; the whole of it is copied. */
export function shortValue(value: string, max = 28): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

/** The rows whose value is not what it was; a row new or gone is from or to "none". */
export function screenChanges(before: readonly ScreenRow[], after: readonly ScreenRow[]): ScreenChange[] {
  const was = new Map(before.map((row) => [row.label, row.value]));
  const now = new Map(after.map((row) => [row.label, row.value]));
  const labels = [...new Set([...was.keys(), ...now.keys()])];
  return labels.map((label) => ({ label, from: was.get(label) ?? "none", to: now.get(label) ?? "none" })).filter((c) => c.from !== c.to);
}

/**
 * The log with an entry added, the newest last and `LOG_KEEP` kept. The
 * same rows changing again on the same page within `LOG_BURST_MS` (a window
 * being dragged wider) stay one entry, from where they started to where
 * they are. Past that it is a new entry: a keyboard that came and went is
 * two.
 */
export function logChanges(log: readonly ScreenLogEntry[], entry: ScreenLogEntry): ScreenLogEntry[] {
  if (entry.changes.length === 0) return [...log];
  const last = log.at(-1);
  const burst =
    last !== undefined &&
    last.route === entry.route &&
    entry.at - last.at < LOG_BURST_MS &&
    last.changes.length === entry.changes.length &&
    last.changes.every((c, i) => c.label === entry.changes[i]!.label);
  const merged = burst ? last.changes.map((c, i) => ({ ...c, to: entry.changes[i]!.to })) : [];
  // Back where the burst began reads as nothing moved, so it is kept as its own entry instead.
  if (!burst || merged.some((c) => c.from === c.to)) return [...log, entry].slice(-LOG_KEEP);
  return [...log.slice(0, -1), { ...entry, changes: merged }];
}

/** A moment on the reader's clock, to the second. */
export function clock(at: Date): string {
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** One entry as a line: the time and the page, each row from and to, then how things stood. */
export function logLine(entry: ScreenLogEntry): string {
  return `${clock(new Date(entry.at))} ${entry.route}: ${entry.changes.map((c) => `${c.label} ${c.from} → ${c.to}`).join("; ")} (${entry.context})`;
}

/** The rows and the whole log as plain text, a line each. */
export function screenText(rows: readonly ScreenRow[], log: readonly ScreenLogEntry[] = []): string {
  return [...rows.map((row) => `${row.label}: ${row.value}`), log.length === 0 ? "Changes: none" : "Changes:", ...log.map(logLine)].join("\n");
}

/**
 * Hidden boxes the browser sizes for us: a fixed layer over the window, one
 * `--window-h` tall from its top, one per unit, one padded by the safe
 * area. All fixed, unseen and untouchable, so the page is as it was.
 */
export interface ScreenProbe {
  fixed: HTMLElement;
  windowH: HTMLElement;
  units: Record<Unit, HTMLElement | null>;
  safe: HTMLElement;
  /** Every box, for a watcher of their sizes. */
  boxes: HTMLElement[];
  remove(): void;
}

export function mountProbe(doc: Document): ScreenProbe {
  const host = doc.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.dataset["screenProbe"] = "";
  host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;";
  const boxes: HTMLElement[] = [];
  const box = (css: string): HTMLElement => {
    const el = doc.createElement("div");
    el.style.cssText = `position:fixed;top:0;left:0;width:0;box-sizing:content-box;visibility:hidden;pointer-events:none;${css}`;
    host.append(el);
    boxes.push(el);
    return el;
  };
  const knows = (unit: Unit): boolean => unit === "vh" || (doc.defaultView?.CSS?.supports?.("height", `100${unit}`) ?? false);
  const fixed = box("inset:0;width:auto;");
  const windowH = box("height:var(--window-h);");
  const units = Object.fromEntries(UNITS.map((u) => [u, knows(u) ? box(`height:100${u};`) : null])) as Record<Unit, HTMLElement | null>;
  const safe = box("height:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);");
  doc.body.append(host);
  return { fixed, windowH, units, safe, boxes, remove: () => host.remove() };
}

const num = (s: string): number => Number.parseFloat(s) || 0;

/** The bottom of the last box a selector draws, or null when it draws none. */
function bottomOf(doc: Document, selector: string): number | null {
  const drawn = [...doc.querySelectorAll(selector)].map((el) => el.getBoundingClientRect()).filter((rect) => rect.height > 0);
  return drawn.at(-1)?.bottom ?? null;
}

export function readSteady(win: Window, probe: ScreenProbe): SteadyReading {
  const doc = win.document;
  const root = doc.documentElement;
  const vv = win.visualViewport;
  const pad = win.getComputedStyle(probe.safe);
  const fixed = probe.fixed.getBoundingClientRect();
  const windowH = probe.windowH.getBoundingClientRect();
  return {
    window: { width: win.innerWidth, height: win.innerHeight },
    fixed: { top: fixed.top, bottom: fixed.bottom, height: fixed.height },
    windowH: { height: windowH.height, bottom: windowH.bottom },
    units: Object.fromEntries(UNITS.map((u) => [u, probe.units[u]?.getBoundingClientRect().height ?? null])) as Record<Unit, number | null>,
    visual: vv ? { width: vv.width, height: vv.height, scale: vv.scale } : null,
    clientHeight: root.clientHeight,
    safe: { top: num(pad.paddingTop), right: num(pad.paddingRight), bottom: num(pad.paddingBottom), left: num(pad.paddingLeft) },
    kbInset: win.getComputedStyle(root).getPropertyValue("--kb-inset").trim(),
    scrollLock: root.getAttribute("data-scroll-lock"),
    installed: (win.matchMedia?.(STANDALONE).matches ?? false) || (win.navigator as Navigator & { standalone?: boolean }).standalone === true,
    screen: { width: win.screen.width, height: win.screen.height },
    pixelRatio: win.devicePixelRatio,
  };
}

export function readMoving(win: Window): MovingReading {
  const doc = win.document;
  const root = doc.documentElement;
  const vv = win.visualViewport;
  const foot = [...FEET].reverse().find((sel) => bottomOf(doc, sel) !== null);
  return {
    editing: doc.activeElement?.matches(EDITABLE) ?? false,
    scrollY: win.scrollY,
    scrollTop: root.scrollTop,
    scrollHeight: root.scrollHeight,
    bodyScrollHeight: doc.body.scrollHeight,
    visual: vv ? { offsetTop: vv.offsetTop, pageTop: vv.pageTop } : null,
    shell: [
      { name: ".app", bottom: bottomOf(doc, ".app") },
      { name: ".ops-page", bottom: bottomOf(doc, ".ops-page") },
      { name: foot ?? "foot", bottom: foot ? bottomOf(doc, foot) : null },
    ],
  };
}

/** `onChange` once a frame, however many times it is asked for within it. */
function framed(win: Window, onChange: () => void): { soon: () => void; cancel: () => void } {
  let frame = 0;
  return {
    soon: () => {
      win.cancelAnimationFrame(frame);
      frame = win.requestAnimationFrame(onChange);
    },
    cancel: () => win.cancelAnimationFrame(frame),
  };
}

/**
 * Calls `onChange` a frame after a steady reading may have changed: the
 * window or the visual viewport resized, the device turned or came back,
 * the root's style or scroll lock changed, the app was installed, or a
 * probe box changed size unannounced. Nothing here hears a scroll or the
 * focus, or runs between events. Returns how to stop.
 */
export function watchSteady(win: Window, probe: ScreenProbe, onChange: () => void): () => void {
  const doc = win.document;
  const vv = win.visualViewport;
  const media = win.matchMedia?.(STANDALONE);
  const { soon, cancel } = framed(win, onChange);
  const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
  const marked = new MutationObserver(soon);
  const onWindow = ["resize", "orientationchange", "pageshow"] as const;
  for (const type of onWindow) win.addEventListener(type, soon);
  doc.addEventListener("visibilitychange", soon);
  vv?.addEventListener("resize", soon);
  media?.addEventListener?.("change", soon);
  for (const box of probe.boxes) sized?.observe(box);
  marked.observe(doc.documentElement, { attributes: true, attributeFilter: ["style", "data-scroll-lock"] });
  return () => {
    cancel();
    for (const type of onWindow) win.removeEventListener(type, soon);
    doc.removeEventListener("visibilitychange", soon);
    vv?.removeEventListener("resize", soon);
    media?.removeEventListener?.("change", soon);
    sized?.disconnect();
    marked.disconnect();
  };
}

/**
 * Calls `onChange` a frame after a moving reading may have changed: a
 * scroll of the window or the visual viewport, a resize, the focus moving,
 * or the page growing. For the open card alone. Returns how to stop.
 */
export function watchMoving(win: Window, onChange: () => void): () => void {
  const doc = win.document;
  const vv = win.visualViewport;
  const { soon, cancel } = framed(win, onChange);
  const grown = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
  win.addEventListener("scroll", soon, { passive: true });
  win.addEventListener("resize", soon);
  vv?.addEventListener("scroll", soon);
  vv?.addEventListener("resize", soon);
  doc.addEventListener("focusin", soon);
  doc.addEventListener("focusout", soon);
  grown?.observe(doc.body);
  return () => {
    cancel();
    win.removeEventListener("scroll", soon);
    win.removeEventListener("resize", soon);
    vv?.removeEventListener("scroll", soon);
    vv?.removeEventListener("resize", soon);
    doc.removeEventListener("focusin", soon);
    doc.removeEventListener("focusout", soon);
    grown?.disconnect();
  };
}
