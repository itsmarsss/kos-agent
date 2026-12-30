/**
 * One entry in the browser's history, whatever the pages do (docs/pwa.md).
 *
 * An app on an iPhone's Home Screen has no Back button, only iOS's own swipe
 * from either edge, which slides the whole page away to the entry before it
 * or the one after. iOS begins that swipe only where there is such an entry
 * (WebKit's `canSwipeInDirection`), so here there is none: the browser holds
 * the entry shown, KOS the ones round it, and each is put in the browser's
 * one place by a replace.
 *
 * It stands between `window.history` and what the browser gives it, so
 * whoever asks (navhistory.ts and all that lean on it) asks one history and
 * hears its popstate and hashchange as a browser would send them. What cannot
 * be stood in front of is an address written to `location.hash`: `goTo` goes
 * to one, here as in a tab. A link on the page to one of KOS's addresses is
 * taken as it is pressed. An entry that comes about all the same (a frame's,
 * a page KOS was left for) is taken up as the browser says it.
 *
 * A browser puts the window's scroll back on Back and Forward, a place kept
 * with each entry. With one entry it keeps none, so that is done here too.
 */

interface Entry {
  url: string;
  state: unknown;
  /** How far down the window was as it was left. */
  scroll?: number;
}

/** The entries and which is shown, kept for the app across a reload. */
const KEPT_KEY = "kos.nav.entries";
/** How many entries are kept, the oldest let go first: a browser keeps 50 to 100. */
const ENTRIES_MAX = 100;

/** Goes to an address while one entry is kept. */
let kept: ((href: string) => void) | undefined;

const same = (a: Entry | undefined, b: Entry): boolean => a !== undefined && a.url === b.url && JSON.stringify(a.state) === JSON.stringify(b.state);

/** The entries as the last document left them, or none where they are missing, broken or another origin's. */
function read(w: Window): { entries: Entry[]; at: number } | undefined {
  try {
    const { entries, at } = JSON.parse(w.sessionStorage.getItem(KEPT_KEY) ?? "") as { entries: Entry[]; at: number };
    const sound = Array.isArray(entries) && entries.length <= ENTRIES_MAX && entries.every((e) => new URL(e.url).origin === w.location.origin) && Number.isInteger(at) && at >= 0 && at < entries.length;
    return sound ? { entries: entries.map(({ url, state, scroll }) => ({ url, state: state ?? null, scroll: Number(scroll) || 0 })), at } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Goes to an address of the dashboard's (`#/files`) as a link to it would:
 * a new entry. Every place that would write `location.hash` asks here.
 */
export function goTo(href: string): void {
  if (addressOf(href) !== window.location.href) leaving(() => send(href));
}

const addressOf = (href: string): string => new URL(href.startsWith("#") ? href : `#${href}`, window.location.href).href;

/** Goes to `href` with nothing left to ask. */
export function send(href: string): void {
  if (addressOf(href) === window.location.href) return;
  sent = addressOf(href);
  if (kept) kept(href);
  else window.location.hash = href;
}

/** Asks the owner before `go` where a change would be lost, and runs it itself once told to; false where there is nothing to ask. */
export type AsksLeaving = (go: () => void) => boolean;

/** Every open sheet with a draft, the last opened on top. */
const drafts: AsksLeaving[] = [];

/** The address a move that was asked about, or had nothing to ask, is on its way to. */
let sent: string | undefined;

/** Whether an open draft took `go` to ask about it first. */
export function askedFirst(go: () => void): boolean {
  for (const ask of [...drafts].reverse()) if (ask(go)) return true;
  return false;
}

/** Runs `go`, which leaves the page as it is: at once, or once the open draft was asked about. Asked before anything moves, so what `go` opens is judged by nothing. */
export function leaving(go: () => void): void {
  if (!askedFirst(go)) go();
}

/** Whether the tab is come to `address` by nothing that asked: typed, or written by hand. Read once for each new entry. */
export function unasked(address: string): boolean {
  const known = sent === address;
  sent = undefined;
  return !known;
}

/**
 * Holds the page while a sheet with a draft is open: `goTo`, `openRoot`, a
 * link pressed, an address typed and a step past the page (navhistory.ts,
 * `onStep`) ask it first.
 * Returns what lets go. The one place this is done, so no sheet, list or
 * palette does it for itself.
 */
export function holdPage(ask: AsksLeaving): () => void {
  if (drafts.length === 0) document.addEventListener("click", onLink, true);
  drafts.push(ask);
  return () => {
    drafts.splice(drafts.indexOf(ask), 1);
    if (drafts.length === 0) document.removeEventListener("click", onLink, true);
  };
}

/** A press on a link to another of KOS's pages, before anything hears it: pressed again once the draft is let go of. */
function onLink(e: MouseEvent): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.href === window.location.href) return;
  const [page, hash = ""] = a.href.split(/(?=#)/);
  if (page !== window.location.href.split("#")[0] || !hash.startsWith("#/")) return;
  const press = (): void => {
    if (!a.isConnected) return send(hash);
    sent = a.href;
    a.click();
  };
  if (!askedFirst(press)) return void (sent = a.href);
  e.preventDefault();
  e.stopImmediatePropagation();
}

/**
 * Keeps the browser's history at the one entry it has now; `startHistory`
 * comes after it. `more` says whether the browser holds others all the same,
 * from before KOS or a frame's; `stop` gives the browser its history back.
 */
export function keepOneEntry(w: Window = window): { more: () => boolean; stop: () => void } {
  const h = w.history;
  const theirs = Object.getPrototypeOf(h) as History;
  const replace = theirs.replaceState.bind(h);
  const lengthOf = Object.getOwnPropertyDescriptor(theirs, "length")!.get!;
  const held = (): number => lengthOf.call(h) as number;
  const shown = (): Entry => ({ url: w.location.href, state: h.state as unknown });

  const before = read(w);
  let entries = before?.entries ?? [shown()];
  let at = before?.at ?? 0;
  let browsers = held();
  /** Steps asked for, taken one at a time: each lands, and its hashchange is heard, before the next. */
  const asked: number[] = [];
  let stepping = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** Runs `fn` as a task of its own, as the browser's events come. */
  const later = (fn: () => void): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, 0);
    timers.add(timer);
  };

  const save = (): void => {
    try {
      w.sessionStorage.setItem(KEPT_KEY, JSON.stringify({ entries, at }));
    } catch {
      // Kept for this page's life only.
    }
  };
  /** Marks how far down the entry shown is, as it is left. */
  const leave = (): void => {
    entries[at]!.scroll = w.scrollY;
  };
  /** The entry shown, as a new one after the last; those ahead of it are gone. */
  const add = (): void => {
    entries = [...entries.slice(0, at + 1), shown()].slice(-ENTRIES_MAX);
    at = entries.length - 1;
    save();
  };
  /** Takes up the entry the browser shows where it is not the one kept as shown: one kept before, else one put in this one's place, else a new one. */
  const adopt = (): void => {
    const now = shown();
    const replaced = held() === browsers;
    browsers = held();
    if (same(entries[at], now)) return;
    const known = entries.findIndex((e) => same(e, now));
    if (known < 0 && !replaced) return add();
    if (known < 0) entries[at] = now;
    else at = known;
    save();
  };
  const popped = (): void => void w.dispatchEvent(new PopStateEvent("popstate", { state: h.state as unknown }));
  /** Sends the hashchange of a move from `from`, where it is one, as a task; then `then`. */
  const hashed = (from: string, then?: () => void): void => {
    const to = w.location.href;
    if (new URL(from).hash === new URL(to).hash) return then?.();
    later(() => {
      w.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: to }));
      then?.();
    });
  };
  const next = (): void => {
    if (stepping || asked.length === 0) return;
    stepping = true;
    later(() => {
      const to = at + asked.shift()!;
      const done = (): void => {
        stepping = false;
        next();
      };
      const entry = entries[to];
      // Past either end by now, a step before it having landed: it stays where it is, and says nothing.
      if (!entry) return done();
      const from = w.location.href;
      try {
        replace(entry.state, "", entry.url);
      } catch (err) {
        // Asked too often (a browser allows some hundred in half a minute): it stays where it is, and the next step is heard.
        done();
        throw err;
      }
      leave();
      at = to;
      save();
      // Set going first: a step asked for as the popstate is heard comes after it.
      hashed(from, done);
      popped();
      // As a browser does, once the popstate is heard and what it drew is drawn, before the hashchange and any frame.
      queueMicrotask(() => {
        const y = entry.scroll ?? 0;
        if (at === to && w.scrollY !== y) w.scrollTo(0, y);
      });
    });
  };
  const go = (by = 0): void => {
    if (by === 0) return theirs.go.call(h, 0);
    // Judged as it is asked, as a browser does: a Forward with nothing ahead is dropped, though a Back asked before it has yet to land.
    if (!entries[at + by]) return;
    asked.push(by);
    next();
  };
  const link = (href: string): void => {
    const from = w.location.href;
    const url = new URL(href.startsWith("#") ? href : `#${href}`, from).href;
    if (url === from) return;
    leave();
    replace(null, "", url);
    add();
    // As a browser goes to a fragment: its popstate at once, its hashchange after.
    hashed(from);
    popped();
  };
  /** A press on a link to one of KOS's addresses that nobody took, and that asks for no other window. */
  const onClick = (e: MouseEvent): void => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const on = e.composedPath()[0];
    const a = on instanceof Element ? on.closest("a[href]") : null;
    if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const [page, hash = ""] = a.href.split(/(?=#)/);
    if (page !== w.location.href.split("#")[0] || !hash.startsWith("#/")) return;
    e.preventDefault();
    link(hash);
  };

  // Laid under what is set on the history itself, so startHistory wraps it, and undoes its wrapping, as in a tab.
  const method = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true });
  Object.setPrototypeOf(
    h,
    Object.create(theirs, {
      length: { get: () => entries.length },
      pushState: method((state: unknown, unused: string, url?: string | URL | null): void => {
        leave();
        replace(state, unused, url);
        add();
      }),
      replaceState: method((state: unknown, unused: string, url?: string | URL | null): void => {
        replace(state, unused, url);
        entries[at] = shown();
        save();
      }),
      back: method(() => go(-1)),
      forward: method(() => go(1)),
      go: method(go),
    }) as History,
  );

  // A document opened at another address than the one kept as shown is an entry after it, as a browser would have it.
  if (before) browsers = -1;
  adopt();
  save();
  w.addEventListener("popstate", adopt, true);
  w.addEventListener("hashchange", adopt, true);
  w.addEventListener("click", onClick);
  kept = link;
  return {
    more: () => held() > 1,
    stop: () => {
      for (const timer of timers) clearTimeout(timer);
      w.removeEventListener("popstate", adopt, true);
      w.removeEventListener("hashchange", adopt, true);
      w.removeEventListener("click", onClick);
      Object.setPrototypeOf(h, theirs);
      kept = undefined;
    },
  };
}
