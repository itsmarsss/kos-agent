/**
 * The tab's history, as Back and Forward walk it.
 *
 * Every entry the dashboard makes carries its place in the tab's history
 * (`kosPos`), stamped as it is made: a link or `location.hash` makes the next
 * place, a replace keeps the place it is on. From that, an arrival is told
 * apart as a new page (a link, a push) or a step through history (Back,
 * Forward, Cmd+[, a mouse's side buttons), which a fragment change alone
 * cannot say: Chrome fires popstate for both.
 *
 * What it gives the pages:
 *  - where you were on a page, kept per entry and given back only on a step
 *    through history (`keepPlace`, `keptPlace`), so a link to a list lands at
 *    its top and Back lands where you left it;
 *  - the entry before this one, for a page's own back button to go back to
 *    rather than push a parent on top (`goBack`, `previousHash`);
 *  - overlays that Back closes (`pushLayer`): an entry with the same address
 *    as the page under it, so Back shuts the overlay instead of leaving the
 *    page. One left behind (the page was left by a link while it was open) is
 *    stepped over, in the direction of travel.
 *
 * pushState and replaceState are wrapped so every caller stamps alike: a
 * replace that passed `null` used to wipe the place, and Back to that entry
 * then read as a new page.
 */

interface Stamp {
  kosPos: number;
  /** The entry is an overlay's: its own place, while the overlay is open. */
  kosLayer?: number;
}

/** One arrival at an entry. */
export interface Arrival {
  pos: number;
  from: number;
  /** Back or Forward (any step through history), not a link or a push. */
  traversed: boolean;
}

/** The addresses of the entries before this one, kept for the tab across a reload. */
const HASHES_KEY = "kos.nav.hashes";
/** How many entries' addresses are kept. */
const HASHES_MAX = 200;

let win: Window | undefined;
let pos = 0;
let arrival = 0;
let traversed = false;
let hashes = new Map<number, string>();
const places = new Map<string, number>();
const listeners = new Set<(a: Arrival) => void>();
const layers = new Set<number>();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function stampOf(state: unknown): Partial<Stamp> {
  if (!isObject(state)) return {};
  const out: Partial<Stamp> = {};
  if (typeof state["kosPos"] === "number") out.kosPos = state["kosPos"];
  if (typeof state["kosLayer"] === "number") out.kosLayer = state["kosLayer"];
  return out;
}

function stamped(data: unknown, stamp: Stamp): Record<string, unknown> {
  const base: Record<string, unknown> = isObject(data) ? { ...data } : {};
  delete base["kosLayer"];
  return { ...base, ...stamp };
}

function readHashes(w: Window): Map<number, string> {
  try {
    const raw = w.sessionStorage.getItem(HASHES_KEY);
    const rows = raw ? (JSON.parse(raw) as [number, string][]) : [];
    return new Map(rows.filter(([p, h]) => typeof p === "number" && typeof h === "string"));
  } catch {
    return new Map();
  }
}

function note(w: Window, at: number): void {
  hashes.set(at, w.location.hash);
  // A push cuts off the forward entries: their addresses are not this tab's any more.
  for (const p of hashes.keys()) if (p > at) hashes.delete(p);
  for (const p of hashes.keys()) if (p < at - HASHES_MAX) hashes.delete(p);
  try {
    w.sessionStorage.setItem(HASHES_KEY, JSON.stringify([...hashes]));
  } catch {
    // Kept for this page's life only.
  }
}

function arrive(a: Arrival): void {
  arrival += 1;
  traversed = a.traversed;
  for (const fn of [...listeners]) fn(a);
}

/**
 * Starts keeping the tab's history: stamps the entry the dashboard opened on,
 * wraps pushState and replaceState, and listens for steps. Returns what stops
 * it, for tests.
 */
export function startHistory(w: Window = window): () => void {
  win = w;
  const h = w.history;
  hashes = readHashes(w);
  const first = stampOf(h.state).kosPos;
  pos = first ?? 0;
  traversed = false;
  if (first === undefined) {
    h.replaceState(stamped(h.state, { kosPos: pos }), "");
    // A tab opened anew starts its own run: what a reload kept belongs to the run before.
    hashes.clear();
  }
  note(w, pos);

  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  h.pushState = (data: unknown, unused: string, url?: string | URL | null): void => {
    const from = pos;
    pos += 1;
    const layer = stampOf(data).kosLayer;
    push(stamped(data, { kosPos: pos, ...(layer === undefined ? {} : { kosLayer: layer }) }), unused, url);
    note(w, pos);
    arrive({ pos, from, traversed: false });
  };
  h.replaceState = (data: unknown, unused: string, url?: string | URL | null): void => {
    const layer = stampOf(h.state).kosLayer;
    replace(stamped(data, { kosPos: pos, ...(layer === undefined ? {} : { kosLayer: layer }) }), unused, url);
    note(w, pos);
  };

  const onStep = (): void => {
    const stamp = stampOf(h.state);
    const from = pos;
    if (stamp.kosPos === undefined) {
      // A new entry, by a link or the address: the next place.
      pos = from + 1;
      replace(stamped(h.state, { kosPos: pos }), "");
      note(w, pos);
      arrive({ pos, from, traversed: false });
      return;
    }
    // The hashchange after the popstate of one step: already arrived.
    if (stamp.kosPos === from) return;
    pos = stamp.kosPos;
    if (stamp.kosLayer !== undefined && !layers.has(stamp.kosLayer)) {
      // An overlay's entry whose overlay has gone: step over it. The entry it lands on is the arrival.
      h.go(pos < from ? -1 : 1);
      return;
    }
    arrive({ pos, from, traversed: true });
  };
  w.addEventListener("popstate", onStep);
  w.addEventListener("hashchange", onStep);
  return () => {
    w.removeEventListener("popstate", onStep);
    w.removeEventListener("hashchange", onStep);
    // Own properties over the prototype's: deleting them puts the browser's back.
    delete (h as Partial<History>).pushState;
    delete (h as Partial<History>).replaceState;
    win = undefined;
    pos = 0;
    arrival = 0;
    traversed = false;
    hashes = new Map();
    places.clear();
    listeners.clear();
    layers.clear();
  };
}

/** Told of every arrival, a push or a step, after the entry is stamped. */
export function onArrive(fn: (a: Arrival) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** This entry's place in the tab's history. */
export function position(): number {
  return pos;
}

/** Whether the last arrival was a step through history (Back, Forward), not a new page. */
export function arrivedByStep(): boolean {
  return traversed;
}

/** The address of the entry before this one, if the dashboard made it. */
export function previousHash(): string | undefined {
  return pos > 0 ? hashes.get(pos - 1) : undefined;
}

/**
 * A page's own back: the entry before, when the dashboard made it, so the
 * page you came from comes back as you left it; else `fallback`, the page's
 * parent, as a new entry (a tab opened on this address has nowhere to go back to).
 */
export function goBack(fallback: string): void {
  const w = win ?? window;
  if (previousHash() !== undefined) w.history.back();
  else w.location.hash = fallback;
}

/**
 * A sheet with an address of its own (`#/schedule/<job>`) shut: back to the
 * entry it was opened over when that is `href`, so Forward opens it again
 * and Back does not; else this entry becomes `href`.
 */
export function closeTo(href: string): void {
  const w = win ?? window;
  if (previousHash() === href) w.history.back();
  else replaceHash(href);
}

/**
 * Goes to `href` in this entry's place, as `location.replace` would, and
 * says so as a hashchange: `location.replace` made a new entry the stamps
 * could not tell from a link.
 */
export function replaceHash(href: string): void {
  const w = win ?? window;
  if (w.location.hash === href) return;
  w.history.replaceState(w.history.state, "", href);
  w.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Where `key` (a page, a thread, a list) was scrolled to on this entry. */
export function keepPlace(key: string, y: number): void {
  places.set(`${pos}|${key}`, y);
}

/**
 * Where `key` was on this entry, only when the arrival was Back or Forward:
 * a link lands at a page's start. Put back once per arrival (`arrivalCount`),
 * not on every render after it.
 */
export function keptPlace(key: string): number | undefined {
  return traversed ? places.get(`${pos}|${key}`) : undefined;
}

/** Which arrival this is, so a hook puts a place back once for it. */
export function arrivalCount(): number {
  return arrival;
}

/**
 * An overlay's entry, over the page's: the same address, so Back shuts the
 * overlay and leaves the page. Returns the entry's place; `dropLayer` with
 * it when the overlay shuts by its own close.
 */
export function pushLayer(): number {
  const w = win ?? window;
  const at = pos + 1;
  layers.add(at);
  w.history.pushState({ kosLayer: at }, "");
  return at;
}

/** The overlay at `at` has shut by its own close: its entry goes too, if it is still the one shown. */
export function dropLayer(at: number): void {
  const w = win ?? window;
  layers.delete(at);
  if (pos === at) w.history.back();
}

/** Whether the entry the overlay at `at` was opened on has been left, back past it. */
export function layerLeft(at: number): boolean {
  return pos < at;
}

/** Whether a key went to something being typed in, where Cmd+[ may be the field's own. */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") !== null;
}

/**
 * Back and Forward by Cmd+[ and Cmd+] (Ctrl elsewhere, and Alt with the
 * arrows off a Mac), and by a mouse's side buttons: a browser answers these itself,
 * a window that hosts the dashboard (an app's web view) does not. Each is
 * taken here and its default stopped, so a browser that would have answered
 * too does not step twice.
 */
export function watchStepKeys(w: Window = window): () => void {
  const mac = /Mac|iPhone|iPad/.test(w.navigator.platform);
  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.shiftKey || typing(e.target)) return;
    const mod = mac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && !e.metaKey && !e.altKey;
    // Alt and an arrow is Windows' and Linux's; on a Mac, Option and an arrow moves by a word.
    const alt = !mac && e.altKey && !e.metaKey && !e.ctrlKey;
    const step = mod && e.key === "[" ? -1 : mod && e.key === "]" ? 1 : alt && e.key === "ArrowLeft" ? -1 : alt && e.key === "ArrowRight" ? 1 : 0;
    if (step === 0) return;
    e.preventDefault();
    w.history.go(step);
  };
  // The side buttons are 3 (Back) and 4 (Forward); a browser steps on their release, which this stops.
  const onButton = (e: MouseEvent): void => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.type === "mouseup") w.history.go(e.button === 3 ? -1 : 1);
  };
  w.addEventListener("keydown", onKey);
  w.addEventListener("mousedown", onButton);
  w.addEventListener("mouseup", onButton);
  return () => {
    w.removeEventListener("keydown", onKey);
    w.removeEventListener("mousedown", onButton);
    w.removeEventListener("mouseup", onButton);
  };
}
