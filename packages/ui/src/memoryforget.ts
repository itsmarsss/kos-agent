import { useCallback, useEffect, useRef, useState } from "react";

import { toast } from "@kos/kit";
import { errorWords } from "@kos/shared";

import { api, type FactRow } from "./api.js";
import { capWords } from "./blobstate.js";
import { claimId, lineOf } from "./claims.js";

/**
 * Forget, held for its Undo.
 *
 * Forgetting a claim takes every claim ever made under it, its history and
 * the log lines it was drawn from (facts.delete), so it cannot be put back
 * afterwards. The claims leave the list at once and the toast offers Undo;
 * the forget itself is sent once the toast goes (its time runs out, or it is
 * put away), or the page is left. Undo before then and nothing was sent. A
 * forget the host refused brings its claims back, said in a toast.
 */
export interface HeldForget {
  /** The claims on their way out, by id: the list leaves them out. */
  held: ReadonlySet<string>;
  forget: (claims: readonly FactRow[]) => void;
}

/** Why a promise was turned down, in words. */
const reasonOf = (r: PromiseRejectedResult): string => errorWords(r.reason instanceof Error ? r.reason.message : String(r.reason));

export function useHeldForget(reload: () => Promise<void>): HeldForget {
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  /** Each forget held, by its number: its claims, and its toast, put away once it is sent. */
  const batches = useRef(new Map<number, { claims: readonly FactRow[]; toast?: number }>());
  const next = useRef(1);
  const latest = useRef(reload);
  latest.current = reload;
  const live = useRef(true);

  const letGo = useCallback((claims: readonly FactRow[]): void => {
    if (!live.current) return;
    const ids = new Set(claims.map(claimId));
    setHeld((was) => new Set([...was].filter((id) => !ids.has(id))));
  }, []);

  const send = useCallback(
    (n: number): void => {
      const batch = batches.current.get(n);
      if (!batch) return;
      batches.current.delete(n);
      // Sent, its Undo can no longer keep it: the toast goes with the page.
      if (batch.toast !== undefined) toast.dismiss(batch.toast);
      const { claims } = batch;
      void Promise.allSettled(claims.map((f) => api.deleteMemory(f.key, f.scope))).then(async (results) => {
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        if (live.current) await latest.current().catch(() => undefined);
        letGo(claims);
        if (failed.length === 0) return;
        const why = capWords(reasonOf(failed[0]!));
        if (failed.length === claims.length) toast.error(`Could not forget ${claims.length === 1 ? "the claim" : `${claims.length} claims`}; ${claims.length === 1 ? "it is" : "they are"} back`, { description: why });
        else toast.warning(`Forgot ${claims.length - failed.length} of ${claims.length}; ${failed.length} came back`, { description: why });
      });
    },
    [letGo],
  );

  // Leaving the page, or the tab, sends what is held: the toast outlives the page, its Undo does not.
  useEffect(() => {
    live.current = true;
    const all = batches.current;
    const sendAll = (): void => {
      for (const n of [...all.keys()]) send(n);
    };
    window.addEventListener("pagehide", sendAll);
    return () => {
      window.removeEventListener("pagehide", sendAll);
      live.current = false;
      sendAll();
    };
  }, [send]);

  const forget = useCallback(
    (claims: readonly FactRow[]): void => {
      if (claims.length === 0) return;
      const n = next.current++;
      batches.current.set(n, { claims });
      setHeld((was) => new Set([...was, ...claims.map(claimId)]));
      const shown = toast.success(claims.length === 1 ? `Forgot “${lineOf(claims[0]!.value, 60)}”` : `Forgot ${claims.length} claims`, {
        action: {
          label: "Undo",
          run: () => {
            if (!batches.current.delete(n)) return;
            letGo(claims);
          },
        },
        onExpire: () => send(n),
        onDismiss: () => send(n),
      });
      const batch = batches.current.get(n);
      if (batch) batch.toast = shown.id;
    },
    [letGo, send],
  );

  return { held, forget };
}
