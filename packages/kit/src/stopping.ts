import { useCallback, useEffect, useState } from "react";

/**
 * Stop, said where it was pressed.
 *
 * A press is acknowledged by the surface it was made on, in the frame it was
 * made, and not by KOS's answer to it: the button goes down, the foot says
 * Stopping and its dots and clock stop, and the box still takes words. It
 * stays so until what was running has ended, which KOS pushes; when that has
 * not come in `STOP_LATE_MS` the foot says so, and Stop can be pressed again,
 * rather than looking done.
 */

/** How long a pressed Stop waits for the turn's end before the surface says KOS has not answered. */
export const STOP_LATE_MS = 2_000;

/** Stop was pressed and what was running has not ended: just now, or for longer than it should take. */
export type Stopping = "pressed" | "late";

/** What the foot says once Stop is pressed, before KOS has ended the turn. */
export function stoppingWords(stopping: Stopping): string {
  return stopping === "late" ? "Stopping, no answer from KOS yet" : "Stopping";
}

/**
 * The press, kept for as long as `running` holds for the turn `key` names:
 * the turn, not only its chat, so a turn that begins as the stopped one ends
 * (a schedule queued behind it, words sent after the press) is not drawn as
 * stopping. `press` answers whether it counts: one already pressed and not
 * yet late is not sent twice.
 */
export function useStopping(running: boolean, key: string | null = null): { stopping: Stopping | undefined; press: () => boolean; clear: () => void } {
  const [pressed, setPressed] = useState<{ key: string | null; late: boolean } | null>(null);
  const live = pressed !== null && pressed.key === key && running;
  // Over with what was running, or on leaving its chat.
  useEffect(() => {
    if (pressed && !live) setPressed(null);
  }, [pressed, live]);
  useEffect(() => {
    if (!pressed || pressed.late) return;
    const timer = setTimeout(() => setPressed((p) => (p ? { ...p, late: true } : p)), STOP_LATE_MS);
    return () => clearTimeout(timer);
  }, [pressed]);
  const stopping: Stopping | undefined = live ? (pressed.late ? "late" : "pressed") : undefined;
  const press = useCallback((): boolean => {
    if (stopping === "pressed") return false;
    setPressed({ key, late: false });
    return true;
  }, [stopping, key]);
  const clear = useCallback(() => setPressed(null), []);
  return { stopping, press, clear };
}
