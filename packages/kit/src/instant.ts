import { useCallback, useRef, useState } from "react";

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
 * places, when it may run unattended) is asked about first (`confirm`),
 * an Undo that widens again as well; narrowing stays instant.
 */
export interface InstantSetting<T> {
  /** The value as last read from where it is kept. */
  value: T;
  /** Writes one; resolves to what is kept, or to nothing when that is what was sent. */
  save: (next: T) => Promise<T | void>;
  /** The toast's title for what was kept: "Theme set to Dark". `asked` differs when it was clamped; `before` is what it was, so the words can name the change. */
  words: (kept: T, asked: T, before: T) => string;
  /**
   * Asked before a write, an Undo's included: true takes the write over, to
   * be sent by `go` once the owner says yes (a widening's confirm), or never.
   */
  confirm?: (next: T, before: T, go: () => void) => boolean;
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
}

export function useInstantSetting<T>({ value, save, words, note, onKept, same = Object.is, confirm }: InstantSetting<T>): InstantControl<T> {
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
  // A new value from where it is kept replaces what is shown, unless a write of this hook's own is still on its way.
  if (!same(value, synced)) {
    setSynced(value);
    if (pending.current === 0) {
      setShown(value);
      kept.current = value;
    }
  }
  const latest = useRef({ save, words, note, onKept, same, confirm });
  latest.current = { save, words, note, onKept, same, confirm };

  const write = useCallback((next: T, before: T, undoing: boolean, said?: ToastHandle): void => {
    const { save: store, words: say, note: line, onKept: tell } = latest.current;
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
              const go = (): void => {
                if (latest.current.same(kept.current, now)) write(before, now, true, handle);
              };
              if (!latest.current.confirm?.(before, now, go)) go();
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
      const before = kept.current;
      if (latest.current.same(next, before)) {
        setShown(before);
        return;
      }
      if (latest.current.confirm?.(next, before, () => write(next, kept.current, false))) {
        setShown(before);
        return;
      }
      write(next, before, false);
    },
    [write],
  );

  return { value: shown, set, busy };
}
