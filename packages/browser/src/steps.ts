import { readStep, type Step } from "@kos/shared";

import { parseKeys } from "./keys.js";

export { STEP_KEYS, WAIT_FOR_MS, WAIT_MAX_MS, actsOnPage, touchesPage, type DragEnd, type Step, type WaitFor } from "@kos/shared";

/**
 * Whether a key activates something by itself: Enter, Return or Space, alone
 * or with others held, which press whatever has the keyboard; or a letter or
 * digit with Alt, Control or Meta, which a page's accesskey or shortcut
 * answers wherever the keyboard is. One that cannot be read is no such key;
 * the press says so when it runs.
 */
function activates(keys: string): boolean {
  try {
    const { key, modifiers } = parseKeys(keys);
    return key === "Enter" || key === " " || ((modifiers & 7) !== 0 && /^[a-z0-9]$/i.test(key));
  } catch {
    return false;
  }
}

/** One step, checked before any of its run is taken: read as every card reads it, and pressed again only where that is safe. */
export function parseStep(raw: unknown, at: number): Step {
  const step = readStep(raw, at);
  if ("press" in step && typeof step.press === "object" && step.press.times > 1 && activates(step.press.key)) throw new Error(`step ${at + 1}: Enter, Space and a shortcut (Alt, Control or Meta with a letter) act on whatever answers them, which the first press may change, so they are pressed once a step`);
  return step;
}
