import { startTransition, useEffect, useReducer, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Skeleton } from "./kit.js";
import { UnconfirmedContext } from "./unconfirmed.js";

/**
 * Waiting, the same on every page.
 *
 * A pane that waits draws where its content will be (a placeholder in its
 * shape) so nothing jumps when it lands. A wait under `PLACEHOLDER_DELAY_MS`
 * shows no placeholder at all: the skeleton is in the page at once, holding
 * the room, and only fades in after the delay (`.skeleton`, kit.css). One
 * that did show stays `PLACEHOLDER_MIN_MS`, so it never flashes. A wait
 * past `SLOW_MS` says so, with Retry.
 */
export const PLACEHOLDER_DELAY_MS = 150;
export const PLACEHOLDER_MIN_MS = 300;
export const SLOW_MS = 4000;

/**
 * When what arrived may take its placeholder's place: at once if it came
 * before the placeholder showed, else no sooner than the placeholder has
 * been up its minimum. Times in ms on one clock.
 */
export function showAt(startedAt: number, arrivedAt: number, delay = PLACEHOLDER_DELAY_MS, min = PLACEHOLDER_MIN_MS): number {
  return arrivedAt - startedAt <= delay ? arrivedAt : Math.max(arrivedAt, startedAt + delay + min);
}

const clock = (): number => performance.now();

/**
 * A value that is waited for, held back while its placeholder must stay:
 * undefined while it is, the value once it may show. A value there from
 * the first render (kept from an earlier visit) is never held. The swap is
 * a transition, so drawing what arrived never blocks a press.
 */
export function useHeld<T>(value: T | undefined): T | undefined {
  const started = useRef<number | null>(value === undefined ? clock() : null);
  const until = useRef(0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  if (value === undefined) {
    if (started.current === null) started.current = clock();
    until.current = 0;
  } else if (started.current !== null) {
    until.current = showAt(started.current, clock());
    started.current = null;
  }
  const due = value === undefined ? 0 : until.current;
  const held = due > clock();
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => startTransition(redraw), Math.max(0, due - clock()));
    return () => clearTimeout(timer);
  }, [held, due]);
  return held ? undefined : value;
}

/** Whether a wait has gone on long enough to say so. */
export function useSlow(waiting: boolean, after = SLOW_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), after);
    return () => clearTimeout(timer);
  }, [waiting, after]);
  return waiting && slow;
}

/**
 * A pane that waits: its placeholder, busy to a screen reader, and one
 * short line with Retry once the wait is slow or has failed.
 */
export function Waiting({ children, onRetry, failed = false, className }: { children: ReactNode; onRetry?: () => void; failed?: boolean; className?: string }): ReactElement {
  const slow = useSlow(!failed);
  return (
    <div className={`waiting${className ? ` ${className}` : ""}`} aria-busy="true">
      {(slow || failed) && (
        <p className="waiting-note" role="status">
          <span>{failed ? "Couldn't load" : "Still loading"}</span>
          {onRetry && (
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              Retry
            </button>
          )}
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * What is drawn inside is from an earlier read that KOS has not confirmed
 * yet (a page opened again on what it kept). It reads as it did, but what
 * decides something waits: every control of the kit that decides (an ask's
 * Approve and Deny, a `Switch`) is disabled and busy until `when` is false,
 * and a page's own such button asks `useUnconfirmed`. A read that is slow or
 * failed says so in one line with Retry, as `Waiting` does. Its box lays
 * nothing out (`display: contents`).
 *
 * `whole` is for a pane where every control decides (a form of settings):
 * all of it is out of reach (`inert`) until the read confirms, so nothing
 * is edited from, or merged with, values that may not be the ones in force.
 */
export function Unconfirmed({ when, onRetry, failed = false, whole = false, children }: { when: boolean; onRetry?: () => void; failed?: boolean; whole?: boolean; children: ReactNode }): ReactElement {
  const slow = useSlow(when && !failed);
  return (
    <div className="unconfirmed" aria-busy={when || undefined}>
      {when && (slow || failed) && (
        <p className="waiting-note" role="status">
          <span>{failed ? "Couldn't load" : "Still loading"}</span>
          {onRetry && (
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              Retry
            </button>
          )}
        </p>
      )}
      <UnconfirmedContext.Provider value={when}>
        {whole ? (
          <div className="unconfirmed unconfirmed--whole" inert={when}>
            {children}
          </div>
        ) : (
          children
        )}
      </UnconfirmedContext.Provider>
    </div>
  );
}

/** Where a chat's messages will be: a message of the owner's at the right, a reply's lines at the left, a few times. */
export function TranscriptLoading({ turns = 3 }: { turns?: number }): ReactElement {
  return (
    <div className="transcript-loading" role="status" aria-label="Loading messages">
      {Array.from({ length: turns }, (_, i) => (
        <div key={i} className="transcript-loading-turn" aria-hidden="true">
          <Skeleton className="transcript-loading-said" width={`${46 - (i % 3) * 9}%`} />
          <Skeleton className="transcript-loading-line" width="92%" />
          <Skeleton className="transcript-loading-line" width={`${84 - (i % 2) * 12}%`} />
          <Skeleton className="transcript-loading-line" width={`${52 + (i % 3) * 8}%`} />
        </div>
      ))}
    </div>
  );
}

/** Where a chart will be: bars along a floor, in the chart's own height. */
export function ChartLoading({ bars = 12, height = 120 }: { bars?: number; height?: number }): ReactElement {
  return (
    <div className="chart-loading" style={{ height }} role="status" aria-label="Loading">
      {Array.from({ length: bars }, (_, i) => (
        <Skeleton key={i} className="chart-loading-bar" height={`${30 + ((i * 37) % 60)}%`} />
      ))}
    </div>
  );
}

/** Where a few figures will be: a label over a number, each in a tile. */
export function TilesLoading({ tiles = 3 }: { tiles?: number }): ReactElement {
  return (
    <div className="tiles-loading" role="status" aria-label="Loading">
      {Array.from({ length: tiles }, (_, i) => (
        <div key={i} className="tiles-loading-tile" aria-hidden="true">
          <Skeleton width="45%" height="0.7em" />
          <Skeleton width="65%" height="1.3em" />
        </div>
      ))}
    </div>
  );
}
