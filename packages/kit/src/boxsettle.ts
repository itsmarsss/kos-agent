import { BOX_SETTLE_MS, boxNewcomers, type BoxControl, type BoxRow } from "@kos/shared";
import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Whether a press on one of the message box's controls counts. One that has
 * just come to stand where another stood, or whose meaning just changed (Send
 * to the microphone, hands-free to Stop, the plus to where the cross was),
 * takes no press for BOX_SETTLE_MS: the second press of two was meant for
 * what was there. A pointer's alone: a key, and assistive tech, name the
 * control they press.
 */
export function useBoxSettle(row: Pick<BoxRow, "left" | "right">): (control: BoxControl) => boolean {
  const was = useRef(row);
  const came = useRef(new Map<BoxControl, number>());
  const key = `${row.left.join()}|${row.right.join()}`;
  useLayoutEffect(() => {
    const now = performance.now();
    for (const control of came.current.keys()) if (![...row.left, ...row.right].includes(control as never)) came.current.delete(control);
    for (const control of boxNewcomers(was.current, row)) came.current.set(control, now);
    was.current = row;
  }, [key]);
  return useCallback((control) => performance.now() - (came.current.get(control) ?? -Infinity) >= BOX_SETTLE_MS, []);
}
