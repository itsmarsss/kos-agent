import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type LooseBucket, type TimelineRun, type TimelineStep } from "./api.js";
import { useKept } from "./resource.js";
import type { RunFilter } from "./runview.js";

/**
 * History's data: runs a page at a time, kept by the host for the filter,
 * the project and the words searched for, and the calls no run holds over
 * the same stretch, the first page read again as it polls; and the steps
 * of what is unfolded or open, read only then.
 */

const POLL_MS = 5000;

/** What the host keeps runs by. */
export interface TimelineAsk {
  filter: RunFilter;
  project: string;
  query: string;
}

export interface Timeline {
  runs: TimelineRun[] | null;
  loose: LooseBucket[];
  /** Whether the list is the one asked for: false between a new filter and its first page. */
  settled: boolean;
  /** How many runs the search has read so far, when the last page it read stopped short; undefined otherwise. */
  searched: number | undefined;
  /** A page of this search read some runs without all their steps. */
  stepsCut: boolean;
  more: boolean;
  older: boolean;
  error: string | null;
  loadOlder: () => void;
  reload: () => void;
  /** A run linked to, read on its own when no page read so far holds it. */
  include: (id: number) => void;
}

export function useTimeline(ask: TimelineAsk): Timeline {
  // Kept between visits (resource.ts): Runs opens on the list it last read, and reads its first page again behind it.
  const [runs, setRuns] = useKept<TimelineRun[] | null>("runs:timeline", null);
  const [firstLoose, setFirstLoose] = useState<LooseBucket[]>([]);
  /** Each older page's calls outside a run, by the cursor it was read from: a page read twice is counted once. */
  const [olderLoose, setOlderLoose] = useState<ReadonlyMap<number, LooseBucket[]>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [older, setOlder] = useState(false);
  const [settled, setSettled] = useState(false);
  /** Runs read so far for this search, and whether the last page stopped short. */
  const [scan, setScan] = useState<{ read: number; stopped: boolean; cut: boolean }>({ read: 0, stopped: false, cut: false });
  const key = `${ask.filter}\u0000${ask.project}\u0000${ask.query.trim()}`;
  const keyNow = useRef(key);
  keyNow.current = key;
  const params = useMemo(
    () => ({ ...(ask.filter !== "all" ? { filter: ask.filter } : {}), ...(ask.project ? { project: ask.project } : {}), ...(ask.query.trim() ? { q: ask.query.trim() } : {}) }),
    [ask.filter, ask.project, ask.query],
  );
  /** Once an older page is read: its cursor, and where the first page's calls outside a run end below. */
  const olderPages = useRef<{ before: number | null; looseFrom: number } | null>(null);
  const firstFrom = useRef(0);
  const held = useRef<TimelineRun[]>(runs ?? []);
  /** Runs read on their own for a link: kept whatever the first page holds. */
  const linked = useRef(new Set<number>());
  /** The newest first page asked for, and the newest shown: an answer older than one already shown is dropped. */
  const asked = useRef(0);
  const shown = useRef(0);

  const reload = useCallback((): void => {
    const n = ++asked.current;
    const forKey = keyNow.current;
    const sentFrom = olderPages.current?.looseFrom;
    const stale = (): boolean => forKey !== keyNow.current || n < shown.current;
    void api
      .timeline({ ...params, ...(sentFrom !== undefined ? { looseFrom: sentFrom } : {}) })
      .then(async (page) => {
        // Read as things are now, not as they were when this was sent: a page sent before an older page was read is dropped.
        const pages = olderPages.current;
        if (stale() || (pages !== null && sentFrom === undefined)) return;
        // The first page anew, and what older pages held below it (a run that slid off the first page stays), and runs linked to.
        const floor = page.runs.length > 0 ? page.runs[page.runs.length - 1]!.id : Number.MAX_SAFE_INTEGER;
        let below = held.current.filter((r) => !page.runs.some((p) => p.id === r.id) && ((pages !== null && r.id < floor) || linked.current.has(r.id)));
        // Runs still going below the first page are read again, so none of them says Running for good.
        const going = below.filter((r) => r.status === "running").map((r) => r.id);
        if (going.length > 0) {
          const fresh = new Map((await api.timelineRuns(going)).map((r) => [r.id, r]));
          below = below.map((r) => fresh.get(r.id) ?? r);
        }
        if (stale()) return;
        shown.current = n;
        held.current = [...page.runs, ...below].sort((a, b) => b.id - a.id);
        setRuns(held.current);
        setFirstLoose(page.loose);
        firstFrom.current = page.looseFrom;
        setBefore(pages ? pages.before : page.before);
        if (!pages) setScan({ read: page.scanned ?? 0, stopped: page.stopped === true, cut: page.stepsCut === true });
        setSettled(true);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!stale()) setError(err instanceof Error ? err.message : String(err));
      });
  }, [params]);

  // A new filter, project or search is a new list, read from the top; what was read shows, filtered, until it comes.
  useEffect(() => {
    olderPages.current = null;
    shown.current = asked.current;
    setSettled(false);
    setOlderLoose(new Map());
    setFirstLoose([]);
    setBefore(null);
    reload();
    // A search is read again only when its words change: the first page of the whole list is what polls.
    if (params.q) return undefined;
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") reload();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [reload, params.q]);

  const loadOlder = useCallback((): void => {
    if (before === null || older) return;
    const forKey = keyNow.current;
    const from = before;
    setOlder(true);
    void api
      .timeline({ ...params, before: from })
      .then((page) => {
        if (forKey !== keyNow.current) return;
        // The first page's calls outside a run end where this page's begin, from now on.
        olderPages.current = { before: page.before, looseFrom: olderPages.current?.looseFrom ?? firstFrom.current };
        held.current = [...held.current, ...page.runs.filter((r) => !held.current.some((h) => h.id === r.id))];
        setRuns(held.current);
        setOlderLoose((had) => new Map(had).set(from, page.loose));
        setScan((was) => ({ read: was.read + (page.scanned ?? 0), stopped: page.stopped === true, cut: was.cut || page.stepsCut === true }));
        setBefore(page.before);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setOlder(false));
  }, [before, older, params]);

  const include = useCallback((id: number): void => {
    if (held.current.some((r) => r.id === id)) return;
    void api
      .timelineRuns([id])
      .then(([run]) => {
        if (!run || held.current.some((r) => r.id === id)) return;
        linked.current.add(id);
        held.current = [...held.current, run].sort((a, b) => b.id - a.id);
        setRuns(held.current);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const loose = useMemo(() => [...firstLoose, ...[...olderLoose.values()].flat()], [firstLoose, olderLoose]);
  return { runs, loose, settled, searched: params.q && scan.stopped ? scan.read : undefined, stepsCut: Boolean(params.q) && scan.cut, more: before !== null, older, error, loadOlder, reload, include };
}

export type Steps = { steps: TimelineStep[]; total: number } | "loading" | "failed";

/** What a row's steps are read by: its key, a count that moves while it runs, and the read. */
export interface StepsSource {
  key: string;
  count: number;
  read: () => Promise<{ steps: TimelineStep[]; total: number }>;
}

/** Steps by row, read when first wanted and again when the row's count moves (a run still going). */
export function useSteps(): { of: (key: string) => Steps | undefined; want: (source: StepsSource) => void; reread: (source: StepsSource) => void } {
  const [cache, setCache] = useState<ReadonlyMap<string, Steps>>(new Map());
  const asked = useRef(new Map<string, number>());
  const want = useCallback((source: StepsSource): void => {
    if (asked.current.get(source.key) === source.count) return;
    asked.current.set(source.key, source.count);
    setCache((c) => (c.has(source.key) ? c : new Map(c).set(source.key, "loading")));
    void source
      .read()
      .then((r) => setCache((c) => new Map(c).set(source.key, { steps: r.steps, total: r.total })))
      .catch(() => {
        asked.current.delete(source.key);
        setCache((c) => new Map(c).set(source.key, "failed"));
      });
  }, []);
  /** Read again though the count has not moved: what an ask asked again changed about its steps. */
  const reread = useCallback(
    (source: StepsSource): void => {
      asked.current.delete(source.key);
      want(source);
    },
    [want],
  );
  return useMemo(() => ({ of: (key: string) => cache.get(key), want, reread }), [cache, want, reread]);
}
