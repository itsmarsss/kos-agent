/**
 * What a device says of its own screen, as rows to read off one screenshot:
 * the window, the viewports, the height units, the safe area, how far the
 * document is scrolled and where the shell's boxes end, with a short log of
 * what last changed. `readScreen` asks the browser; the rows, the log and
 * the copied text are pure, from a reading on.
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

export interface ScreenReading {
  window: Size;
  screen: Size;
  pixelRatio: number;
  /** Null where the browser has no visual viewport. */
  visual: (Size & { offsetTop: number; pageTop: number; scale: number }) | null;
  clientHeight: number;
  scrollY: number;
  /** The root's own scroll, and how tall it and the body say their content is. */
  scrollTop: number;
  scrollHeight: number;
  bodyScrollHeight: number;
  /** 100 of each unit in px; null for a unit the browser does not know. */
  units: Record<Unit, number | null>;
  /** `--window-h` in px. */
  windowH: number;
  safe: { top: number; right: number; bottom: number; left: number };
  /** `--kb-inset` as computed; empty when nothing set it. */
  kbInset: string;
  /** Whether something typed into has the focus. */
  editing: boolean;
  /** The root's `data-scroll-lock`; null when it has none. */
  scrollLock: string | null;
  installed: boolean;
  shell: ShellEdge[];
  userAgent: string;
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

/** What changed together, and when (ms). */
export interface ScreenLogEntry {
  at: number;
  changes: ScreenChange[];
}

/** What is docked at a window's foot, in the order the shell draws them. */
export const FEET = [".side-foot", ".chats-foot", ".chats-composer", ".finder-side-foot"] as const;

/** How many changes the log keeps. */
export const LOG_KEEP = 8;
/** How soon the same rows changing again are one change still under way. */
export const LOG_BURST_MS = 1000;

const STANDALONE = "(display-mode: standalone)";
const EDITABLE = "input, textarea, select, [contenteditable='true']";

/** A px figure: whole where it is, else to two places. */
export function px(n: number): string {
  return String(Math.round(n * 100) / 100);
}

const size = (s: Size): string => `${px(s.width)} × ${px(s.height)}`;

/** The rows, in the order they are shown and copied. */
export function screenRows(r: ScreenReading): ScreenRow[] {
  return [
    { label: "Window", value: size(r.window) },
    { label: "Screen", value: `${size(r.screen)} @${px(r.pixelRatio)}x` },
    { label: "Visual viewport", value: r.visual ? `${size(r.visual)}, scale ${px(r.visual.scale)}` : "none" },
    { label: "Visual offsetTop / pageTop", value: r.visual ? `${px(r.visual.offsetTop)} / ${px(r.visual.pageTop)}` : "none" },
    { label: "Document", value: px(r.clientHeight) },
    { label: "scrollY / scrollTop", value: `${px(r.scrollY)} / ${px(r.scrollTop)}` },
    { label: "Scroll height root / body", value: `${px(r.scrollHeight)} / ${px(r.bodyScrollHeight)}` },
    { label: UNITS.join(" / "), value: UNITS.map((u) => (r.units[u] === null ? "none" : px(r.units[u]))).join(" / ") },
    { label: "--window-h", value: px(r.windowH) },
    { label: "Safe area t / r / b / l", value: [r.safe.top, r.safe.right, r.safe.bottom, r.safe.left].map(px).join(" / ") },
    { label: "--kb-inset", value: r.kbInset || "unset" },
    { label: "Editing", value: r.editing ? "Yes" : "No" },
    { label: "data-scroll-lock", value: r.scrollLock === null ? "unset" : r.scrollLock || "on" },
    { label: "Installed", value: r.installed ? "Yes" : "No" },
    ...r.shell.map((edge) => ({ label: `Shell ${edge.name}`, value: edge.bottom === null ? "none" : `bottom ${px(edge.bottom)} of ${px(r.window.height)}` })),
    { label: "User agent", value: r.userAgent },
  ];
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
 * The log with a change added, the newest last and `LOG_KEEP` kept. The
 * same rows changing again within `LOG_BURST_MS` (a scroll, a resize under
 * way) stay one entry, from where they started to where they are, so a
 * scroll does not push the rest out. Past that it is a new entry: a
 * keyboard that came and went is two.
 */
export function logChanges(log: readonly ScreenLogEntry[], at: number, changes: readonly ScreenChange[]): ScreenLogEntry[] {
  if (changes.length === 0) return [...log];
  const last = log.at(-1);
  const burst = last !== undefined && at - last.at < LOG_BURST_MS && last.changes.length === changes.length && last.changes.every((c, i) => c.label === changes[i]!.label);
  const merged = burst ? last.changes.map((c, i) => ({ ...c, to: changes[i]!.to })) : [];
  // Back where the burst began reads as nothing moved, so it is kept as its own entry instead.
  if (!burst || merged.some((c) => c.from === c.to)) return [...log, { at, changes: [...changes] }].slice(-LOG_KEEP);
  return [...log.slice(0, -1), { at, changes: merged }];
}

/** A moment on the reader's clock, to the second. */
export function clock(at: Date): string {
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** One entry as a line: the time, then each row from and to. */
export function logLine(entry: ScreenLogEntry): string {
  return `${clock(new Date(entry.at))} ${entry.changes.map((c) => `${c.label} ${c.from} → ${c.to}`).join("; ")}`;
}

/** The rows and the log as plain text, a line each. */
export function screenText(rows: readonly ScreenRow[], log: readonly ScreenLogEntry[] = []): string {
  const lines = rows.map((row) => `${row.label}: ${row.value}`);
  return [...lines, `Changes: ${log.length === 0 ? "none" : ""}`.trimEnd(), ...log.map(logLine)].join("\n");
}

/** Hidden boxes the browser sizes for us: one per unit, one as tall as `--window-h`, one padded by the safe area. */
export interface ScreenProbe {
  units: Record<Unit, HTMLElement | null>;
  windowH: HTMLElement;
  safe: HTMLElement;
  remove(): void;
}

export function mountProbe(doc: Document): ScreenProbe {
  const host = doc.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.dataset["screenProbe"] = "";
  host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;";
  const box = (css: string): HTMLElement => {
    const el = doc.createElement("div");
    el.style.cssText = `position:absolute;top:0;left:0;width:0;box-sizing:content-box;${css}`;
    host.append(el);
    return el;
  };
  const knows = (unit: Unit): boolean => unit === "vh" || (doc.defaultView?.CSS?.supports?.("height", `100${unit}`) ?? false);
  const units = Object.fromEntries(UNITS.map((u) => [u, knows(u) ? box(`height:100${u};`) : null])) as Record<Unit, HTMLElement | null>;
  const windowH = box("height:var(--window-h);");
  const safe = box("height:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);");
  doc.body.append(host);
  return { units, windowH, safe, remove: () => host.remove() };
}

const num = (s: string): number => Number.parseFloat(s) || 0;

/** The bottom of the last box a selector draws, or null when it draws none. */
function bottomOf(doc: Document, selector: string): number | null {
  const drawn = [...doc.querySelectorAll(selector)].map((el) => el.getBoundingClientRect()).filter((rect) => rect.height > 0);
  return drawn.at(-1)?.bottom ?? null;
}

export function readScreen(win: Window, probe: ScreenProbe): ScreenReading {
  const doc = win.document;
  const root = doc.documentElement;
  const vv = win.visualViewport;
  const pad = win.getComputedStyle(probe.safe);
  const foot = [...FEET].reverse().find((sel) => bottomOf(doc, sel) !== null);
  return {
    window: { width: win.innerWidth, height: win.innerHeight },
    screen: { width: win.screen.width, height: win.screen.height },
    pixelRatio: win.devicePixelRatio,
    visual: vv ? { width: vv.width, height: vv.height, offsetTop: vv.offsetTop, pageTop: vv.pageTop, scale: vv.scale } : null,
    clientHeight: root.clientHeight,
    scrollY: win.scrollY,
    scrollTop: root.scrollTop,
    scrollHeight: root.scrollHeight,
    bodyScrollHeight: doc.body.scrollHeight,
    units: Object.fromEntries(UNITS.map((u) => [u, probe.units[u]?.getBoundingClientRect().height ?? null])) as Record<Unit, number | null>,
    windowH: probe.windowH.getBoundingClientRect().height,
    safe: { top: num(pad.paddingTop), right: num(pad.paddingRight), bottom: num(pad.paddingBottom), left: num(pad.paddingLeft) },
    kbInset: win.getComputedStyle(root).getPropertyValue("--kb-inset").trim(),
    editing: doc.activeElement?.matches(EDITABLE) ?? false,
    scrollLock: root.getAttribute("data-scroll-lock"),
    installed: (win.matchMedia?.(STANDALONE).matches ?? false) || (win.navigator as Navigator & { standalone?: boolean }).standalone === true,
    shell: [
      { name: ".app", bottom: bottomOf(doc, ".app") },
      { name: ".ops-page", bottom: bottomOf(doc, ".ops-page") },
      { name: foot ?? "foot", bottom: foot ? bottomOf(doc, foot) : null },
    ],
    userAgent: win.navigator.userAgent,
  };
}

/**
 * Calls `onChange` once a frame after anything a reading holds may have
 * moved: the window or the visual viewport resized or scrolled, the device
 * turned or came back, the focus moved, the root's attributes or the page's
 * size changed. Returns how to stop.
 */
export function watchScreen(win: Window, onChange: () => void): () => void {
  const doc = win.document;
  const vv = win.visualViewport;
  const media = win.matchMedia?.(STANDALONE);
  let frame = 0;
  const soon = (): void => {
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(onChange);
  };
  const grown = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(soon);
  const marked = new MutationObserver(soon);
  const onWindow = ["resize", "orientationchange", "scroll", "pageshow"] as const;
  const onDocument = ["focusin", "focusout", "visibilitychange"] as const;
  const onVisual = ["resize", "scroll"] as const;
  for (const type of onWindow) win.addEventListener(type, soon, { passive: true });
  for (const type of onDocument) doc.addEventListener(type, soon);
  for (const type of onVisual) vv?.addEventListener(type, soon);
  media?.addEventListener?.("change", soon);
  grown?.observe(doc.body);
  marked.observe(doc.documentElement, { attributes: true, attributeFilter: ["style", "data-scroll-lock"] });
  return () => {
    win.cancelAnimationFrame(frame);
    for (const type of onWindow) win.removeEventListener(type, soon);
    for (const type of onDocument) doc.removeEventListener(type, soon);
    for (const type of onVisual) vv?.removeEventListener(type, soon);
    media?.removeEventListener?.("change", soon);
    grown?.disconnect();
    marked.disconnect();
  };
}
