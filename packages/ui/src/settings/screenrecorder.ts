import { parseRoute } from "../routes.js";
import { contextWords, logChanges, mountProbe, readMoving, readSteady, screenChanges, steadyRows, watchSteady, type ScreenLogEntry, type ScreenRow } from "./screenreadout.js";

/**
 * The always-on recorder of the screen's steady readings: started with the
 * app, it keeps the rows as they are and the last changes with the page
 * each happened on, in memory alone, so a band seen on one page is in the
 * log when the card is opened on another. It holds a hidden probe and a few
 * listeners (watchSteady); it hears no scroll and no focus and does
 * nothing between events. Counted: the card starts it too, where nothing else has.
 */

export interface Recorded {
  rows: ScreenRow[];
  log: ScreenLogEntry[];
}

const EMPTY: Recorded = { rows: [], log: [] };

let state: Recorded = EMPTY;
let holders = 0;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

/** What is recorded now; the same object until it changes. */
export function recorded(): Recorded {
  return state;
}

/** Hears each change of what is recorded. Returns how to stop. */
export function onRecorded(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Starts the recorder, or holds the one running. Returns how to let go; the last to let go stops it and forgets the log. */
export function startScreenRecorder(win: Window = window, route: () => string = () => parseRoute(win.location.hash).name): () => void {
  holders++;
  if (!stop) {
    const probe = mountProbe(win.document);
    const read = (): void => {
      const rows = steadyRows(readSteady(win, probe));
      const changes = screenChanges(state.rows, rows);
      if (changes.length === 0) return;
      // The first reading is where things stand, not a change.
      const log = state.rows.length === 0 ? state.log : logChanges(state.log, { at: Date.now(), route: route(), changes, context: contextWords(readMoving(win)) });
      state = { rows, log };
      for (const listener of listeners) listener();
    };
    read();
    const unwatch = watchSteady(win, probe, read);
    stop = () => {
      unwatch();
      probe.remove();
      state = EMPTY;
    };
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--holders === 0) {
      stop?.();
      stop = null;
    }
  };
}
