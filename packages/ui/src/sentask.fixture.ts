import { askView, type AskInput, type AskView } from "@kos/shared";

import type { PendingAction } from "./api.js";

/** What the host reads an ask from and does not send: a test says these where they matter. */
type Read = Pick<AskInput, "asksAlways" | "beyondAuto" | "fullAccess" | "taint" | "heldByTaint" | "targets"> & { stopped?: true };

/**
 * An ask as the host sends it: laid out from its arguments (askView, as the
 * host's cardOf does), then whatever the test says of it. The lines that
 * must be on screen, the bar and how it is answered are the host's judgment,
 * so a test that is about one says it.
 */
export function asSent({ asksAlways, beyondAuto, fullAccess, taint, heldByTaint, targets, stopped, ...a }: Omit<PendingAction, keyof AskView> & Partial<AskView> & Read): PendingAction {
  const { alwaysKeeps: _, ...view } = askView({
    tool: a.tool,
    args: a.args,
    reason: a.reason,
    rule: a.rule ?? null,
    platform: "mac",
    ...(a.yours ? { yours: true } : {}),
    ...(a.secret ? { secret: a.secret } : {}),
    ...(asksAlways ? { asksAlways } : {}),
    ...(beyondAuto ? { beyondAuto } : {}),
    ...(fullAccess ? { fullAccess } : {}),
    ...(taint ? { taint } : {}),
    ...(heldByTaint ? { heldByTaint } : {}),
    ...(targets ? { targets } : {}),
    ...(stopped ? { detached: "stopped" as const } : {}),
  });
  return { ...view, ...a };
}
