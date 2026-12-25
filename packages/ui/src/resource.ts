import { useHeld } from "@kos/kit";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";

/**
 * What the dashboard has read, kept for the tab's life.
 *
 * A page used to hold its data in its own state, so every visit began from
 * nothing: a placeholder, a round trip, the same content as a minute ago.
 * A read made through here is kept by its key. A page visited before draws
 * what it last read at once and reads again quietly; what comes back
 * replaces it only if it differs. In memory only, never on disk, and
 * dropped when KOS locks the tab out.
 *
 * It is read again: when a page that shows it opens, after any change made
 * from this tab (`changed`), and, for a `live` read, each time the
 * dashboard's poll ticks (`tick`).
 */

interface Entry {
  value: unknown;
  /** A value has been read, even an undefined one. */
  read: boolean;
  error: unknown;
  /** The read on its way; a second asker waits on it. */
  flying: Promise<unknown> | undefined;
  /** When that read left: one out too long is no longer waited on (SHARE_MS). */
  flyingSince: number;
  /** How many reads have answered: a page tells what it drew from before it opened from what was read since. */
  answered: number;
  /** About how many characters the value is, for the cap on what is kept. */
  size: number;
  /** A page began to watch since the last answer: it drew what was kept as unconfirmed, and is told of the answer even when nothing changed. */
  awaited: boolean;
  /** How to read it again, from the page that last showed it. */
  fetcher: (() => Promise<unknown>) | undefined;
  live: boolean;
  watchers: Set<() => void>;
  /** Counts each change, so a snapshot differs when the entry does. */
  version: number;
}

/** Keys with nobody watching kept at most: the oldest read goes first. */
const KEPT_MAX = 120;
/** And about this many characters of them in all: a chat's newest messages carry its pictures, a megabyte each. */
export const KEPT_MAX_CHARS = 8_000_000;
/** One value past this is not kept for a later visit at all. */
export const KEPT_ONE_MAX_CHARS = 2_000_000;
/** A read out longer than this is given up on by the next asker, who reads again: a request that hangs must not hold every later one. */
export const SHARE_MS = 8000;
const entries = new Map<string, Entry>();

/** About how many characters a value is, as it would be sent. */
function sizeOf(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** Let go of the oldest unwatched reads until the count and the size are within their caps. */
function trim(except: string): void {
  let size = 0;
  for (const e of entries.values()) size += e.size;
  for (const [k, e] of entries) {
    if (entries.size <= KEPT_MAX && size <= KEPT_MAX_CHARS) return;
    if (e.watchers.size > 0 || e.flying || k === except) continue;
    size -= e.size;
    entries.delete(k);
  }
}

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { value: undefined, read: false, error: undefined, flying: undefined, flyingSince: 0, answered: 0, size: 0, awaited: false, fetcher: undefined, live: false, watchers: new Set(), version: 0 };
    entries.set(key, entry);
    trim(key);
  }
  return entry;
}

function tell(entry: Entry): void {
  entry.version += 1;
  for (const watcher of entry.watchers) watcher();
}

/** What was last read under a key, or undefined when nothing was. */
export function peek<T>(key: string): T | undefined {
  return entries.get(key)?.value as T | undefined;
}

/**
 * Keep a value read some other way (a page's own request) under a key. One
 * too large to keep (KEPT_ONE_MAX_CHARS) is held only while a page shows it,
 * and what is kept in all stays under KEPT_MAX_CHARS.
 */
export function keep<T>(key: string, value: T): void {
  const entry = entryOf(key);
  // Last set, last out.
  entries.delete(key);
  entries.set(key, entry);
  if (entry.read && Object.is(entry.value, value) && entry.error === undefined) return;
  const size = sizeOf(value);
  if (size > KEPT_ONE_MAX_CHARS && entry.watchers.size === 0) {
    entries.delete(key);
    return;
  }
  entry.value = value;
  entry.size = size;
  entry.read = true;
  entry.error = undefined;
  tell(entry);
  trim(key);
}

/** Read a key again with its fetcher; askers of the same key while it is out share the one read. */
export function reload<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const entry = entryOf(key);
  entry.fetcher = fetcher;
  if (entry.flying && Date.now() - entry.flyingSince < SHARE_MS) return entry.flying as Promise<T>;
  const read = fetcher().then(
    (value) => {
      // A drop while it was out (a lockout), or a newer read sent since, wins: what comes back is not kept.
      if (entry.flying !== read) return value;
      entry.flying = undefined;
      entry.answered += 1;
      const before = entry.version;
      keep(key, value);
      // The same answer as held (KOS said nothing changed) draws nothing again, except for a page that opened on the
      // kept copy and waits to hear it is confirmed: told once, or its `stale` would never clear.
      if (entry.version === before && entry.awaited) tell(entry);
      entry.awaited = false;
      return value;
    },
    (error: unknown) => {
      if (entry.flying !== read) throw error;
      entry.flying = undefined;
      entry.error = error;
      tell(entry);
      throw error;
    },
  );
  entry.flying = read;
  entry.flyingSince = Date.now();
  return read;
}

function again(entry: Entry, key: string): void {
  if (entry.watchers.size === 0 || !entry.fetcher) return;
  void reload(key, entry.fetcher).catch(() => undefined);
}

let changing: ReturnType<typeof setTimeout> | undefined;
/** Something was changed from this tab: every read on screen is made again, once the burst of changes is over. */
export function changed(): void {
  if (changing !== undefined) return;
  changing = setTimeout(() => {
    changing = undefined;
    for (const [key, entry] of entries) {
      // A read that left before the change would answer with what was there before it.
      entry.flying = undefined;
      again(entry, key);
    }
  }, 0);
}

/** The dashboard's poll ticked: the live reads on screen are made again. */
export function tick(): void {
  for (const [key, entry] of entries) if (entry.live) again(entry, key);
}

/** Forget everything: the tab was locked out. What is still on screen is read again from nothing. */
export function dropAll(): void {
  for (const [key, entry] of [...entries]) {
    entry.flying = undefined;
    if (entry.watchers.size === 0) {
      entries.delete(key);
      continue;
    }
    entry.value = undefined;
    entry.size = 0;
    entry.read = false;
    entry.error = undefined;
    tell(entry);
    again(entry, key);
  }
}

export interface Resource<T> {
  /** What was last read; undefined before the first answer, and while a placeholder that showed must stay. */
  data: T | undefined;
  /** Why the last read failed, when it did. */
  error: unknown;
  /**
   * What is drawn was read before this page opened, and no read has answered
   * since: it may be out of date. Whatever on the page decides something
   * waits for the answer (the kit's `Unconfirmed`).
   */
  stale: boolean;
  /** Read again now, giving up on a read still out. */
  reload: () => void;
}

/**
 * A read kept by its key: what was last read at once, then read again on
 * opening. `key` null reads nothing. `live` reads again on each of the
 * dashboard's polls. Held to the kit's waiting rule (`useHeld`).
 */
export function useResource<T>(key: string | null, fetcher: () => Promise<T>, { live = false }: { live?: boolean } = {}): Resource<T> {
  const latest = useRef(fetcher);
  latest.current = fetcher;
  const subscribe = useCallback(
    (watcher: () => void) => {
      if (key === null) return () => undefined;
      const entry = entryOf(key);
      entry.watchers.add(watcher);
      entry.awaited = true;
      return () => void entry.watchers.delete(watcher);
    },
    [key],
  );
  useSyncExternalStore(subscribe, () => (key === null ? -1 : (entries.get(key)?.version ?? 0)));
  const read = useCallback(() => {
    if (key === null) return;
    const entry = entryOf(key);
    entry.live = live;
    void reload(key, () => latest.current()).catch(() => undefined);
  }, [key, live]);
  useEffect(read, [read]);
  const entry = key === null ? undefined : entries.get(key);
  // How many reads had answered when this page took the key: the same count later means nothing has answered since.
  const opened = useRef<{ key: string | null; answered: number } | null>(null);
  if (opened.current?.key !== key) opened.current = { key, answered: entry?.answered ?? 0 };
  const data = useHeld(entry?.read ? (entry.value as T) : undefined);
  const retry = useCallback(() => {
    if (key !== null) entryOf(key).flying = undefined;
    read();
  }, [key, read]);
  return { data, error: entry?.error, stale: Boolean(entry?.read) && entry!.answered === opened.current.answered, reload: retry };
}

/**
 * A page's own state, kept under a key between visits: it starts from what
 * was last kept (else `initial`), and what is set is kept. For a page that
 * reads its data its own way (a paged list, a form's settings): opened
 * again, it draws what it last held while its read is made again. A key
 * that changes takes what is kept under the new one, when something is.
 */
export function useKept<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: peek<T>(key) ?? initial }));
  let value = state.value;
  if (state.key !== key) {
    value = peek<T>(key) ?? state.value;
    setState({ key, value });
  }
  const at = useRef(key);
  at.current = key;
  const set = useCallback<Dispatch<SetStateAction<T>>>((update) => {
    setState((was) => {
      const next = typeof update === "function" ? (update as (prev: T) => T)(was.value) : update;
      if (Object.is(next, was.value)) return was;
      keep(at.current, next);
      return { key: at.current, value: next };
    });
  }, []);
  return [value, set];
}
