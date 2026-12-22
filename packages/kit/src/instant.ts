import { useCallback, useEffect, useRef, useState } from "react";

import { toast, type ToastHandle } from "./Toast.js";

/**
 * One save model for a setting: it is written the moment it changes, and
 * the toast that says so carries Undo, which writes the value before back.
 * A write that fails says why and the control goes back to what is kept.
 *
 * What the server answers is what is shown: it clamps a number to its
 * range, so the toast says what was kept, not what was typed. Write-only
 * secrets, flows and the danger zone are not instant; they keep their own
 * explicit action. A change that widens what something may do (a secret's
 * places, when it may run unattended) is asked about first (`widens`, and
 * the control's `asking`), an Undo that widens again as well; narrowing
 * stays instant. A question is dropped by any later change or a new value
 * from where it is kept, and its Allow writes only while what is kept is
 * still what it was asked against.
 */
export interface InstantSetting<T> {
  /** The value as last read from where it is kept. */
  value: T;
  /** Writes one; resolves to what is kept, or to nothing when that is what was sent. */
  save: (next: T) => Promise<T | void>;
  /** The toast's title for what was kept: "Theme set to Dark". `asked` differs when it was clamped; `before` is what it was, so the words can name the change. */
  words: (kept: T, asked: T, before: T) => string;
  /** Whether going from `before` to `next` lets it do more: such a write, an Undo's included, waits in `asking` for Allow. */
  widens?: (next: T, before: T) => boolean;
  /** Said when an Undo would widen and the control is no longer drawn to ask in: where to go to allow it. */
  gone?: string;
  /** A quieter line under the title: "Used from the next message". */
  note?: (kept: T) => string | undefined;
  /** Told what is kept now, after a change and after an undo, to carry it into the page's own state. */
  onKept?: (kept: T) => void;
  /** Whether two values are the same; `Object.is` unless given. */
  same?: (a: T, b: T) => boolean;
}

export interface InstantControl<T> {
  /** What the control shows: the change at once, then what was kept. */
  value: T;
  /** Change it: shown now, written now. */
  set: (next: T) => void;
  /** A write is under way. */
  busy: boolean;
  /** A widening waiting for the owner's yes: what it would write, over what. */
  asking: { next: T; before: T; allow: () => void; cancel: () => void } | null;
}

interface Asked<T> {
  next: T;
  before: T;
  undoing: boolean;
  said?: ToastHandle;
}

export function useInstantSetting<T>({ value, save, words, note, onKept, same = Object.is, widens, gone }: InstantSetting<T>): InstantControl<T> {
  const [shown, setShown] = useState(value);
  const [synced, setSynced] = useState(value);
  const [busy, setBusy] = useState(false);
  // What is kept, as this hook last knew it, read in callbacks made earlier.
  const kept = useRef(value);
  const pending = useRef(0);
  /** The one toast whose Undo is live: a newer change puts it away, so an older Undo never wipes a later change. */
  const live = useRef<ToastHandle | null>(null);
  /** The latest write's number: an answer to an earlier one, arriving late, is not shown or said. */
  const latestWrite = useRef(0);
  // The newest write the host has answered: what it keeps, even when a newer one is still on its way.
  const answered = useRef(0);
  // The newest write that failed: while it is the latest, what is shown follows what is kept, even from an older answer.
  const failed = useRef(0);
  /** The widening waiting for Allow, and the same in a ref for callbacks made earlier. */
  const [asked, setAsked] = useState<Asked<T> | null>(null);
  const askedRef = useRef<Asked<T> | null>(null);
  const ask = useCallback((a: Asked<T> | null): void => {
    askedRef.current = a;
    setAsked(a);
  }, []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A new value from where it is kept replaces what is shown, unless a write of this hook's own is still on its way; a question asked over the old one is dropped.
  if (!same(value, synced)) {
    setSynced(value);
    ask(null);
    if (pending.current === 0) {
      setShown(value);
      kept.current = value;
    }
  }
  const latest = useRef({ save, words, note, onKept, same, widens, gone });
  latest.current = { save, words, note, onKept, same, widens, gone };

  const write = useCallback((next: T, before: T, undoing: boolean, said?: ToastHandle): void => {
    const { save: store, words: say, note: line, onKept: tell } = latest.current;
    if (mounted.current) ask(null);
    pending.current += 1;
    const mine = ++latestWrite.current;
    setBusy(true);
    setShown(next);
    said?.dismiss();
    live.current?.dismiss();
    live.current = null;
    void store(next).then(
      (answer) => {
        const now = answer === undefined ? next : answer;
        const newer = mine > answered.current;
        if (newer) {
          answered.current = mine;
          kept.current = now;
        }
        // An older write's answer moves only what is kept: what is shown and the toast follow the newest, unless the newest failed.
        if (mine !== latestWrite.current) {
          if (newer && failed.current === latestWrite.current) {
            setShown(now);
            tell?.(now);
          }
          return;
        }
        setShown(now);
        tell?.(now);
        const description = line?.(now);
        const options = description ? { description } : {};
        if (undoing) {
          toast.success(`Put back: ${say(now, next, before)}`, options);
          return;
        }
        const handle: ToastHandle = toast.success(say(now, next, before), {
          ...options,
          action: {
            label: "Undo",
            // Only while what it set is still what is kept: a change since is the owner's, and stays.
            run: () => {
              if (!latest.current.same(kept.current, now)) return;
              if (!latest.current.widens?.(before, now)) return write(before, now, true, handle);
              // Putting back what widens is asked about too; with the control gone there is nowhere to ask, so nothing is written.
              if (mounted.current) ask({ next: before, before: now, undoing: true, said: handle });
              else toast.info(latest.current.gone ?? "Open it again to allow this.");
            },
          },
        });
        live.current = handle;
      },
      (err: unknown) => {
        if (mine === latestWrite.current) {
          failed.current = mine;
          setShown(kept.current);
        }
        toast.error(err);
      },
    ).finally(() => {
      pending.current -= 1;
      if (pending.current === 0) setBusy(false);
    });
  }, []);

  const set = useCallback(
    (next: T): void => {
      ask(null);
      const before = kept.current;
      if (latest.current.same(next, before)) {
        setShown(before);
        return;
      }
      if (latest.current.widens?.(next, before)) {
        setShown(before);
        ask({ next, before, undoing: false });
        return;
      }
      write(next, before, false);
    },
    [write, ask],
  );
  /** The yes: written only while what is kept is what the question was asked over; anything since drops it. */
  const allow = useCallback((): void => {
    const a = askedRef.current;
    ask(null);
    if (!a || !latest.current.same(kept.current, a.before)) return;
    write(a.next, a.before, a.undoing, a.said);
  }, [write, ask]);
  const cancel = useCallback((): void => ask(null), [ask]);

  return { value: shown, set, busy, asking: asked ? { next: asked.next, before: asked.before, allow, cancel } : null };
}
