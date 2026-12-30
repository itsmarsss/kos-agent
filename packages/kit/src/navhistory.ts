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
 *  - the page that sent you to this one, for Back and the pull from the left
 *    edge (`sender`, `goBack`): the entry before, unless this one was chosen
 *    from the sidebar or reached as a parent (`openRoot`), which nothing sent
 *    you to;
 *  - overlays that Back closes (`pushLayer`): an entry with the same address
 *    as the page under it, so Back shuts the overlay instead of leaving the
 *    page. One left behind (the page was left by a link while it was open) is
 *    stepped over, in the direction of travel.
 *
 * pushState and replaceState are wrapped so every caller stamps alike: a
 * replace that passed `null` used to wipe the place, and Back to that entry
 * then read as a new page.
 */

import { askedFirst, leaving as leavingPage, send, unasked } from "./onehistory.js";

interface Stamp {
  kosPos: number;
  /**
   * The run the entry belongs to: one per document the dashboard started on
   * anew. A tab that left KOS and came back by a link starts again at 0, so
   * positions alone would read the old run's entries with the new one's addresses.
   */
  kosRun: string;
  /** The entry is an overlay's: its own place, while the overlay is open. */
  kosLayer?: number;
  /** Nothing sent you to this page: it was chosen from the sidebar, or is the parent a Back with no page before it went to. */
  kosRoot?: true;
}

/** One arrival at an entry. */
export interface Arrival {
  pos: number;
  from: number;
  /** Back or Forward (any step through history), not a link or a push. */
  traversed: boolean;
}

/** The addresses of the entries, by run and place, kept for the tab across a reload. */
const HASHES_KEY = "kos.nav.hashes";
/** How many entries' addresses are kept, across runs. */
const HASHES_MAX = 300;
/** How long Forward onto a gone overlay's entry waits for the step past it before the entry is taken as a page view. */
const STEP_PAST_MS = 150;

let win: Window | undefined;
let run = "";
let pos = 0;
let arrival = 0;
let traversed = false;
/**
 * The entry shown: its run and address, whether it is an overlay's, and the
 * entry of its page. An overlay's entry is no place of its own: coming and
 * going, it is not an arrival, and the page is where the reader has it. One
 * that says an address of its own (a run's page, `?run=`) is a page.
 */
let shown = { run: "", hash: "", layer: false, page: 0 };
/** The overlay's entry a press is leaving: what the press does with the address waits for the page's own. */
let leaving: number | undefined;
let hashes = new Map<string, string>();
const places = new Map<string, unknown>();
/** The wait on a Forward past a gone overlay's entry, cleared when history stops being kept. */
let stepPast: ReturnType<typeof setTimeout> | undefined;
/** The next entry made is a root (`kosRoot`). */
let rootNext = false;
/** A step off or past an overlay's entry is on its way: the tab does not rest where it is. */
let passing = false;
/** The wait on the step off an overlay's entry, given up on should it never land. */
let stepOff: ReturnType<typeof setTimeout> | undefined;
/** What waits for the tab to rest; each runs once, and not once it is called off. */
const waiting = new Set<() => void>();
const listeners = new Set<(a: Arrival) => void>();
/** Told of the overlays' entries as well. */
const entryListeners = new Set<(still: boolean) => void>();
const layers = new Set<number>();
/** The overlays' entries an open overlay holds: one shown and not held (shut by Back, left by a link) is free to be taken up again. */
const held = new Set<number>();
/** Of the overlays' entries, those of what hangs over the page and leaves its head in sight (a menu, a question): the page's Back says what it said. */
const hung = new Set<number>();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const at = (p: number, r = run): string => `${r}|${p}`;

function stampOf(state: unknown): Partial<Stamp> {
  if (!isObject(state)) return {};
  const out: Partial<Stamp> = {};
  if (typeof state["kosPos"] === "number") out.kosPos = state["kosPos"];
  if (typeof state["kosRun"] === "string") out.kosRun = state["kosRun"];
  if (typeof state["kosLayer"] === "number") out.kosLayer = state["kosLayer"];
  if (state["kosRoot"] === true) out.kosRoot = true;
  return out;
}

/** `data` with this run's stamp at `p`, an overlay's place when `layer` is given, and whether nothing sent you to its page. */
function stamped(data: unknown, p: number, root: boolean, layer?: number): Record<string, unknown> {
  const base: Record<string, unknown> = isObject(data) ? { ...data } : {};
  delete base["kosLayer"];
  delete base["kosRoot"];
  return { ...base, kosPos: p, kosRun: run, ...(root ? { kosRoot: true } : {}), ...(layer === undefined ? {} : { kosLayer: layer }) };
}

function readHashes(w: Window): Map<string, string> {
  try {
    const raw = w.sessionStorage.getItem(HASHES_KEY);
    const rows = raw ? (JSON.parse(raw) as [string, string][]) : [];
    return new Map(rows.filter(([k, h]) => typeof k === "string" && typeof h === "string"));
  } catch {
    return new Map();
  }
}

/** An entry gone from the tab's history: its address and every place kept on it. */
function forget(entry: string): void {
  hashes.delete(entry);
  for (const k of places.keys()) if (k.startsWith(`${entry}|`)) places.delete(k);
}

/** The address of the entry at `p`; `fresh` for a new entry, which takes nothing from one it took the place of. */
function note(w: Window, p: number, fresh = false): void {
  if (fresh) forget(at(p));
  hashes.delete(at(p));
  hashes.set(at(p), w.location.hash);
  // A push cuts off this run's forward entries: their addresses and places are not the tab's any more.
  for (const k of [...hashes.keys()]) {
    const [r, n] = k.split("|");
    if (r === run && Number(n) > p) forget(k);
  }
  // The oldest go first: a Map keeps the order they were noted in.
  for (const k of [...hashes.keys()]) {
    if (hashes.size <= HASHES_MAX) break;
    forget(k);
  }
  try {
    w.sessionStorage.setItem(HASHES_KEY, JSON.stringify([...hashes]));
  } catch {
    // Kept for this page's life only.
  }
}

/** Runs `fn`: its throw does not keep the rest from their turn, and is reported as its own task's. */
function guarded(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    setTimeout(() => {
      throw err;
    }, 0);
  }
}

/** Whether the tab is on the page it was on, an overlay's entry having come or gone over it. */
function samePage(w: Window, layer: boolean): boolean {
  return run === shown.run && w.location.hash === shown.hash && (layer ? pos >= shown.page : shown.layer && pos === shown.page);
}

/**
 * The page was there all along: a browser, and `keepOneEntry`, scroll it to
 * where it was as the overlay opened, right after the popstate. Put back
 * before that is seen, to where what heard the step left it.
 */
function staysScrolled(w: Window): void {
  queueMicrotask(() => {
    const y = w.scrollY;
    let done = false;
    const back = (): void => {
      if (!done && w.scrollY !== y) w.scrollTo(0, y);
      done = true;
    };
    // The frame, or a task where the window draws none.
    w.requestAnimationFrame(back);
    setTimeout(back, 0);
  });
}

function arrive(a: Arrival): void {
  const w = win ?? window;
  clearTimeout(stepOff);
  passing = false;
  leaving = undefined;
  const layer = stampOf(w.history.state).kosLayer !== undefined;
  const still = samePage(w, layer);
  if (!still) {
    arrival += 1;
    traversed = a.traversed;
  }
  shown = { run, hash: w.location.hash, layer, page: still ? shown.page : pos };
  for (const fn of [...entryListeners]) guarded(() => fn(still));
  if (!still) for (const fn of [...listeners]) guarded(() => fn(a));
  if (still && a.traversed) staysScrolled(w);
  rest();
}

/** Whether the tab is on its way off an overlay's entry, or about to be. */
function stepping(): boolean {
  return passing || leaving !== undefined;
}

/** Runs what waited for the tab to rest. One that pushes an entry arrives there, and that runs the others: so each is taken off before it runs. */
function rest(): void {
  for (const then of [...waiting]) if (!stepping() && waiting.delete(then)) guarded(then);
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
  const first = stampOf(h.state);
  // A reload or a step back into an earlier document carries on that entry's run; a fresh load starts one.
  run = first.kosRun ?? Math.random().toString(36).slice(2, 10);
  pos = first.kosRun === undefined ? 0 : (first.kosPos ?? 0);
  traversed = false;
  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  // Stamped anew where it had none, and an overlay's entry reloaded is a page view: its overlay did not come back with it.
  if (first.kosRun === undefined || first.kosLayer !== undefined) replace(stamped(h.state, pos, first.kosRoot === true), "");
  note(w, pos);
  shown = { run, hash: w.location.hash, layer: false, page: pos };

  h.pushState = (data: unknown, unused: string, url?: string | URL | null): void => {
    const from = pos;
    pos += 1;
    const layer = stampOf(data).kosLayer;
    // An overlay's entry is its page's: what sent you to that is what sent you here.
    push(stamped(data, pos, layer === undefined ? rootNext : stampOf(h.state).kosRoot === true, layer), unused, url);
    if (layer === undefined) rootNext = false;
    note(w, pos, true);
    arrive({ pos, from, traversed: false });
  };
  h.replaceState = (data: unknown, unused: string, url?: string | URL | null): void => {
    const here = stampOf(h.state);
    replace(stamped(data, pos, here.kosRoot === true, here.kosLayer), unused, url);
    note(w, pos);
    if (shown.layer && shown.hash !== w.location.hash) shown.page = pos;
    shown.hash = w.location.hash;
  };

  /** An address come to over a changed draft, on its way back off: nobody hears of it. */
  let refused: string | undefined;
  let landing = false;
  /** Takes the tab `by` entries back to where the draft is asked about. */
  const refuse = (e: Event, by: number): void => {
    if (e.type === "hashchange") e.stopImmediatePropagation();
    else if (w.location.hash !== shown.hash) refused = w.location.href;
    // The question's own entry waits for this one to be gone.
    landing = true;
    passing = true;
    awaitStep(STEP_LANDS_MS);
    h.go(by);
  };
  const onStep = (e: Event): void => {
    if (refused !== undefined && e instanceof HashChangeEvent && e.newURL === refused) {
      refused = undefined;
      return e.stopImmediatePropagation();
    }
    const stamp = stampOf(h.state);
    const from = pos;
    if (stamp.kosPos === undefined || stamp.kosRun === undefined) {
      const to = w.location.hash;
      if (unasked(w.location.href) && to !== shown.hash && askedFirst(() => send(to))) return refuse(e, -1);
      // A new entry, by a link or the address: the next place.
      pos = from + 1;
      replace(stamped(h.state, pos, rootNext), "");
      rootNext = false;
      note(w, pos, true);
      arrive({ pos, from, traversed: false });
      return;
    }
    // The hashchange after the popstate of one step: already arrived.
    if (stamp.kosPos === from && stamp.kosRun === run) {
      // Or back from an address nobody heard of.
      if (landing) {
        landing = false;
        clearTimeout(stepOff);
        passing = false;
        rest();
      }
      return;
    }
    // A step of several entries, past the page a changed draft is over: the draft's own entry was not the one it left by. Told to go, it goes to the same entry from wherever the tab is by then.
    const to = stamp.kosPos;
    if (stamp.kosRun === run && to < shown.page && askedFirst(() => h.go(to - pos))) return refuse(e, from - to);
    run = stamp.kosRun;
    pos = stamp.kosPos;
    if (stamp.kosLayer !== undefined && !layers.has(stamp.kosLayer)) {
      // An overlay's entry whose overlay has gone: step over it. The entry it lands on is the arrival.
      const back = pos < from;
      clearTimeout(stepOff);
      passing = true;
      h.go(back ? -1 : 1);
      if (!back) {
        // Forward at the end of history has nowhere past it: the entry stays, as a page view of its own.
        const stuck = pos;
        clearTimeout(stepPast);
        stepPast = setTimeout(() => {
          if (pos !== stuck || stampOf(h.state).kosLayer === undefined) return;
          replace(stamped(h.state, pos, stampOf(h.state).kosRoot === true), "");
          arrive({ pos, from, traversed: true });
        }, STEP_PAST_MS);
      }
      return;
    }
    arrive({ pos, from, traversed: true });
  };
  w.addEventListener("popstate", onStep);
  w.addEventListener("hashchange", onStep);
  return () => {
    w.removeEventListener("popstate", onStep);
    w.removeEventListener("hashchange", onStep);
    clearTimeout(stepPast);
    stepPast = undefined;
    clearTimeout(stepOff);
    passing = false;
    leaving = undefined;
    waiting.clear();
    // Own properties over the prototype's: deleting them puts the browser's back.
    delete (h as Partial<History>).pushState;
    delete (h as Partial<History>).replaceState;
    win = undefined;
    run = "";
    pos = 0;
    arrival = 0;
    rootNext = false;
    traversed = false;
    hashes = new Map();
    places.clear();
    listeners.clear();
    entryListeners.clear();
    layers.clear();
    held.clear();
    hung.clear();
  };
}

/** Told of every page come to, by a push or a step, after its entry is stamped. An overlay opened or shut over it is not one. */
export function onArrive(fn: (a: Arrival) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Told of every entry come to, an overlay's too: `still` where that opened or shut and the page is the one it was. */
export function onEntry(fn: (still: boolean) => void): () => void {
  entryListeners.add(fn);
  return () => entryListeners.delete(fn);
}

/**
 * Runs `then` where the tab rests: at once, or as the step off or past an
 * overlay's entry lands. An entry pushed before that would be the one the
 * step takes the tab off. Returns what calls it off.
 */
export function atRest(then: () => void): () => void {
  if (!stepping()) {
    then();
    return () => undefined;
  }
  waiting.add(then);
  return () => waiting.delete(then);
}

/** Runs what moves the page's address `atRest`, on the page it was asked on or one under it: dropped where the tab has gone on to another since. */
export function onPage(then: () => void): void {
  const asked = { run, page: shown.page };
  atRest(() => {
    if (run === asked.run && shown.page <= asked.page) then();
  });
}

/** How long, in ms, a wait for a step that may never be made lasts before it is given up on. */
const STEP_OFF_MS = 400;
/**
 * The same for a step the browser was asked for, which lands however late on
 * a busy machine: acting before it does moves the wrong entry, and the step
 * then takes the tab back to what was left.
 */
const STEP_LANDS_MS = 5000;

/**
 * Runs `then` once the tab is below the overlay entry it is on now: at
 * once when it is on a page's, else as the Back that shutting that one
 * overlay makes arrives. A question over a drawer acts once its own entry
 * is gone, the drawer's still there under it; a page's own back pressed
 * with a sheet open shuts the sheet and leaves the page in one press.
 *
 * Should no step be made (the overlay's entry was already gone), it runs
 * anyway after STEP_OFF_MS, once, but only while the tab is still at
 * that address and no further on: an owner who has moved on since is not
 * taken back.
 */
export function offOwnLayer(then: () => void): void {
  const at = pos;
  // An entry no overlay holds (one shut by Back, or a pane's kept as the window widened) is a page's.
  if (!held.has(at)) {
    then();
    return;
  }
  const w = win ?? window;
  const address = w.location.hash;
  let done = false;
  const finish = (run: boolean): void => {
    if (done) return;
    done = true;
    stop();
    clearTimeout(late);
    if (run) then();
  };
  const stop = onEntry(() => {
    if (pos < at) finish(true);
  });
  const giveUp = (): void => {
    if (passing) late = setTimeout(giveUp, STEP_OFF_MS);
    else finish(pos <= at && w.location.hash === address);
  };
  let late = setTimeout(giveUp, STEP_OFF_MS);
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
  return pos > 0 ? hashes.get(at(pos - 1)) : undefined;
}

/** Whether Back goes past the page at `hash`, from the one at `here`. */
let over: (hash: string, here: string) => boolean = () => false;

/** Says which pages Back goes past: the dashboard knows whose thing is gone. */
export function passOver(which: (hash: string, here: string) => boolean): void {
  over = which;
}

/** The page that sent you to this one: its address, its entry's place, and how many entries back that is. */
export interface Sender {
  hash: string;
  at: number;
  steps: number;
}

/**
 * The page that sent you here, for Back and the pull from the left edge.
 * None where nothing did: opened on its address, chosen from the sidebar, or
 * reached as a parent; and none while something open over the page has an
 * entry of its own, which is what shuts first. An entry of this same address
 * (a sheet's, reloaded into a page of its own) is not the page before it, and
 * one that `passOver` names is gone past. A menu or a question over the page
 * (`hung`) changes nothing of it.
 */
export function sender(): Sender | undefined {
  const here = (win ?? window).location.hash;
  let page = pos;
  while (hung.has(page) && held.has(page)) page -= 1;
  if (held.has(page) || stampOf((win ?? window).history.state).kosRoot) return undefined;
  for (let p = page - 1; p >= 0; p -= 1) {
    const hash = hashes.get(at(p));
    if (hash === undefined) return undefined;
    if (hash !== here && !over(hash, here)) return { hash, at: p, steps: pos - p };
  }
  return undefined;
}

/** Whether something open over the page has the entry shown: Back shuts it, and the page stays. */
export function overPage(): boolean {
  return held.has(pos);
}

/**
 * A page's Back, the one there is: to the page that sent you here, as you
 * left it; with none, to `parent`, which is a root from then on, or the two
 * would send you to each other for ever.
 */
export function goBack(parent: string): void {
  // Pressed with something open over the page: that goes first, and the page with it.
  onPage(() =>
    offOwnLayer(() => {
      const from = sender();
      if (from) (win ?? window).history.go(-from.steps);
      else openRoot(parent);
    }),
  );
}

/** `href`, as a page nothing sent you to: one chosen from the sidebar, or a parent. */
export function openRoot(href: string): void {
  leavingPage(() => {
    // The page shown already is not opened again, and makes no entry to mark.
    rootNext = (win ?? window).location.hash !== href;
    send(href);
  });
}

/** The entry's name, for what is kept of a page by the entry it was left on (`at`: this one). */
export const entryKey = (p = pos): string => at(p);

/**
 * A sheet with an address of its own (`#/schedule/<job>`) shut: back to the
 * entry it was opened over when that is `href`, so Forward opens it again
 * and Back does not; else this entry becomes `href`.
 */
export function closeTo(href: string): void {
  const w = win ?? window;
  onPage(() => {
    if (previousHash() === href) w.history.back();
    else replaceHash(href);
  });
}

/**
 * Goes to `href` in this entry's place, as `location.replace` would, and
 * says so as a hashchange: `location.replace` made a new entry the stamps
 * could not tell from a link.
 */
export function replaceHash(href: string): void {
  const w = win ?? window;
  onPage(() => {
    if (w.location.hash === href) return;
    w.history.replaceState(w.history.state, "", href);
    w.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

/** Where `key` (a page, a thread, a list) was on this entry: a scroll offset, or what a scroller says its place is. */
export function keepPlace(key: string, place: unknown): void {
  places.set(`${at(pos)}|${key}`, place);
}

/** The same of the page an overlay opens over, where nothing is kept of it yet: it was not moved. */
export function keepPagePlace(key: string, place: unknown): void {
  const of = `${at(shown.page)}|${key}`;
  if (!places.has(of)) places.set(of, place);
}

/**
 * Where `key` was on this entry, only when the arrival was Back or Forward:
 * a link lands at a page's start. Put back once per arrival (`arrivalCount`),
 * not on every render after it. The caller knows the shape it kept.
 */
export function keptPlace<T = number>(key: string): T | undefined {
  return traversed ? (places.get(`${at(pos)}|${key}`) as T | undefined) : undefined;
}

/** Which arrival this is, so a hook puts a place back once for it. */
export function arrivalCount(): number {
  return arrival;
}

/**
 * An overlay's entry, over the page's: the same address, so Back shuts the
 * overlay and leaves the page. Returns the entry's place; `dropLayer` with
 * it when the overlay shuts by its own close. `hangs`: it leaves the page's
 * head in sight (a menu, a question).
 */
export function pushLayer(hangs = false): number {
  const w = win ?? window;
  const layer = pos + 1;
  layers.add(layer);
  held.add(layer);
  if (hangs) hung.add(layer);
  else hung.delete(layer);
  w.history.pushState({ kosLayer: layer }, "");
  return layer;
}

/** Waits for the step off an overlay's entry, and gives it up should it never land. */
function awaitStep(ms: number): void {
  clearTimeout(stepOff);
  stepOff = setTimeout(() => {
    passing = false;
    leaving = undefined;
    rest();
  }, ms);
}

/**
 * The overlay at `layer` shuts for what was chosen in it. The choice acts
 * now, in the press itself: a file picker, the clipboard and a phone's
 * keyboard are given to nothing later. What it does with the address or
 * another overlay (`atRest`) waits for the page's own entry.
 */
export function leaveLayer(layer: number): void {
  if (pos !== layer || !held.has(layer)) return;
  leaving = layer;
  awaitStep(STEP_OFF_MS);
}

/** The overlay at `at` has shut by its own close: its entry goes too, if it is still the one shown. */
export function dropLayer(layer: number): void {
  const w = win ?? window;
  layers.delete(layer);
  held.delete(layer);
  if (pos !== layer) return;
  passing = true;
  awaitStep(STEP_LANDS_MS);
  w.history.back();
}

/**
 * The overlay at `layer` no longer holds its entry, which stays an overlay's
 * (not stepped over): it was shut by Back, or left by a link while open (a
 * run's page, then its chat). Back or Forward onto it lands there, and the
 * page opening the overlay again from the entry's address takes it up
 * (`adoptLayer`) rather than making another over it.
 */
export function releaseLayer(layer: number): void {
  held.delete(layer);
}

/** The entry shown, when it is an overlay's that nothing holds: taken up by the overlay opening on it. */
export function adoptLayer(): number | null {
  const w = win ?? window;
  const here = stampOf(w.history.state).kosLayer;
  if (here === undefined || here !== pos || held.has(here)) return null;
  held.add(here);
  layers.add(here);
  return here;
}

/**
 * Whether the entry shown is an overlay's that no overlay holds: one kept
 * for its address (a run's page, `?run=`) and now shown in the page itself,
 * as the window widened. Shutting what it shows steps back off it
 * (`closeTo`) rather than leaving a second entry of the page under it.
 */
export function onFreeLayer(): boolean {
  const w = win ?? window;
  const here = stampOf(w.history.state).kosLayer;
  return here !== undefined && here === pos && !held.has(here);
}

/** Whether the entry the overlay at `at` was opened on has been left, back past it. */
export function layerLeft(layer: number): boolean {
  return pos < layer;
}

/** Whether a key went to something being typed in, where Cmd+[ may be the field's own. */
function typing(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null;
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
