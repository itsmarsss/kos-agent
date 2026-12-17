import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, type LooseBucket, type TimelineRun, type TimelineStep } from "./api.js";

/**
 * History's data: runs a page at a time and the calls no run holds over the
 * same stretch, the first page read again as it polls; and the steps of
 * what is unfolded or open, read only then.
 */

const POLL_MS = 5000;

export interface Timeline {
  runs: TimelineRun[] | null;
  loose: LooseBucket[];
  more: boolean;
  older: boolean;
  error: string | null;
  loadOlder: () => void;
  reload: () => void;
}

export function useTimeline(): Timeline {
  const [runs, setRuns] = useState<TimelineRun[] | null>(null);
  const [firstLoose, setFirstLoose] = useState<LooseBucket[]>([]);
  const [olderLoose, setOlderLoose] = useState<LooseBucket[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Where the next page starts: the first page's, until an older page is read. */
  const [before, setBefore] = useState<number | null>(null);
  const [older, setOlder] = useState(false);
  /** Once an older page is read: where its cursor stands, and where the first page's stretch of time now ends below. */
  const olderPages = useRef<{ before: number | null; looseFrom: number } | null>(null);
  const firstFrom = useRef(0);
  const held = useRef<TimelineRun[]>([]);

  const reload = useCallback((): void => {
    const pages = olderPages.current;
    void api
      .timeline(undefined, pages?.looseFrom)
      .then(async (page) => {
        // The first page anew, and what older pages held below it: a run that slid off the first page stays.
        const floor = page.runs.length > 0 ? page.runs[page.runs.length - 1]!.id : Number.MAX_SAFE_INTEGER;
        let below = pages ? held.current.filter((r) => r.id < floor) : [];
        // Runs still going on the older pages are read again, so none of them says Running for good.
        const going = below.filter((r) => r.status === "running").map((r) => r.id);
        if (going.length > 0) {
          const fresh = new Map((await api.timelineRuns(going)).map((r) => [r.id, r]));
          below = below.map((r) => fresh.get(r.id) ?? r);
        }
        held.current = [...page.runs, ...below];
        setRuns(held.current);
        setFirstLoose(page.loose);
        firstFrom.current = page.looseFrom;
        setBefore(pages ? pages.before : page.before);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    reload();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") reload();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [reload]);

  const loadOlder = useCallback((): void => {
    if (before === null || older) return;
    setOlder(true);
    void api
      .timeline(before)
      .then((page) => {
        // The first page's calls outside a run end where this page's begin, from now on.
        olderPages.current = { before: page.before, looseFrom: olderPages.current?.looseFrom ?? firstFrom.current };
        held.current = [...held.current, ...page.runs.filter((r) => !held.current.some((h) => h.id === r.id))];
        setRuns(held.current);
        setOlderLoose((had) => [...had, ...page.loose]);
        setBefore(page.before);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setOlder(false));
  }, [before, older]);

  const loose = useMemo(() => [...firstLoose, ...olderLoose], [firstLoose, olderLoose]);
  return { runs, loose, more: before !== null, older, error, loadOlder, reload };
}

export type Steps = { steps: TimelineStep[]; total: number } | "loading" | "failed";

/** What a row's steps are read by: its key, a count that moves while it runs, and the read. */
export interface StepsSource {
  key: string;
  count: number;
  read: () => Promise<{ steps: TimelineStep[]; total: number }>;
}

/** Steps by row, read when first wanted and again when the row's count moves (a run still going). */
export function useSteps(): { of: (key: string) => Steps | undefined; want: (source: StepsSource) => void } {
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
  return useMemo(() => ({ of: (key: string) => cache.get(key), want }), [cache, want]);
}
