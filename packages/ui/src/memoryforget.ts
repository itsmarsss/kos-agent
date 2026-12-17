import { useCallback, useState } from "react";

import { toast } from "@kos/kit";
import { errorWords } from "@kos/shared";

import { api, type FactRow } from "./api.js";
import { capWords } from "./blobstate.js";
import { claimId, lineOf } from "./claims.js";

/**
 * Forget, with Undo.
 *
 * KOS holds a forget for two minutes (`hold` on /api/memory/delete): the
 * claims and the log lines they came from leave every read at once, recall
 * and extraction included, and its sweep forgets them for good once the
 * hold is over, so closing the tab loses nothing. The toast's Undo takes
 * back exactly that hold. The rows leave the list
 * as the forget is asked; one KOS refused comes back, said in a toast.
 */
export interface Forget {
  /** The claims on their way out, by id, while the forget is asked: the list leaves them out. */
  leaving: ReadonlySet<string>;
  forget: (claims: readonly FactRow[]) => void;
}

/** Why a promise was turned down, in words. */
const reasonOf = (r: PromiseRejectedResult): string => capWords(errorWords(r.reason instanceof Error ? r.reason.message : String(r.reason)));

/** One claim or several, for a toast. */
const words = (claims: readonly FactRow[]): string => (claims.length === 1 ? `“${lineOf(claims[0]!.value, 60)}”` : `${claims.length} claims`);

/** Each on its own: those that went, and why the rest did not. */
async function each<T>(claims: readonly FactRow[], work: (f: FactRow) => Promise<T>): Promise<{ done: FactRow[]; answers: T[]; failed: PromiseRejectedResult[] }> {
  const results = await Promise.allSettled(claims.map(work));
  const done: FactRow[] = [];
  const answers: T[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      done.push(claims[i]!);
      answers.push(r.value);
    }
  });
  return { done, answers, failed: results.filter((r): r is PromiseRejectedResult => r.status === "rejected") };
}

/** Undo: those holds taken back; a claim said again since keeps the new one, and a hold already over says so. */
async function restore(holds: readonly number[], reload: () => Promise<void>): Promise<void> {
  const results = await Promise.allSettled(holds.map((h) => api.restoreMemory(h)));
  await reload().catch(() => undefined);
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed.length > 0) toast.error(failed.length === holds.length ? "Could not bring it back" : `Could not bring back ${failed.length} of ${holds.length}`, { description: reasonOf(failed[0]!) });
  else if (results.some((r) => r.status === "fulfilled" && r.value.kept.length > 0)) toast.warning("Brought back, but said again since: the newer claim stays");
}

export function useForget(reload: () => Promise<void>): Forget {
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const forget = useCallback(
    (claims: readonly FactRow[]): void => {
      if (claims.length === 0) return;
      const ids = claims.map(claimId);
      setLeaving((was) => new Set([...was, ...ids]));
      void each(claims, (f) => api.holdForget(f.key, f.scope)).then(async ({ done, answers, failed }) => {
        await reload().catch(() => undefined);
        setLeaving((was) => new Set([...was].filter((id) => !ids.includes(id))));
        if (done.length === 0) {
          toast.error(`Could not forget ${words(claims)}`, { description: reasonOf(failed[0]!) });
          return;
        }
        const undo = { action: { label: "Undo", run: () => void restore(answers.map((a) => a.hold), reload) } };
        if (failed.length === 0) toast.success(`Forgot ${words(done)}`, undo);
        else toast.warning(`Forgot ${done.length} of ${claims.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
      });
    },
    [reload],
  );
  return { leaving, forget };
}
