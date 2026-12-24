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
  /** How to read it again, from the page that last showed it. */
  fetcher: (() => Promise<unknown>) | undefined;
  live: boolean;
  watchers: Set<() => void>;
  /** Counts each change, so a snapshot differs when the entry does. */
  version: number;
}

/** Keys with nobody watching kept at most: the oldest read goes first. */
const KEPT_MAX = 120;
const entries = new Map<string, Entry>();

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { value: undefined, read: false, error: undefined, flying: undefined, fetcher: undefined, live: false, watchers: new Set(), version: 0 };
    entries.set(key, entry);
    if (entries.size > KEPT_MAX) for (const [k, e] of entries) if (e.watchers.size === 0 && !e.flying && k !== key && entries.size > KEPT_MAX) entries.delete(k);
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

/** Keep a value read some other way (a page's own request) under a key. */
export function keep<T>(key: string, value: T): void {
  const entry = entryOf(key);
  // Last set, last out.
  entries.delete(key);
  entries.set(key, entry);
  if (entry.read && Object.is(entry.value, value) && entry.error === undefined) return;
  entry.value = value;
  entry.read = true;
  entry.error = undefined;
  tell(entry);
}

/** Read a key again with its fetcher; askers of the same key while it is out share the one read. */
export function reload<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const entry = entryOf(key);
  entry.fetcher = fetcher;
  if (entry.flying) return entry.flying as Promise<T>;
  const read = fetcher().then(
    (value) => {
      // A drop while it was out (a lockout) wins: what comes back is not kept.
      if (entry.flying !== read) return value;
      entry.flying = undefined;
      keep(key, value);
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
    for (const [key, entry] of entries) again(entry, key);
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
  /** Read again now. */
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
  const data = useHeld(entry?.read ? (entry.value as T) : undefined);
  return { data, error: entry?.error, reload: read };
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
