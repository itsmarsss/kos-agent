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
 * claims leave every read at once, recall included, and its sweep forgets
 * them for good once the hold is over, so closing the tab loses nothing.
 * The toast's Undo restores them within the hold. The rows leave the list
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

/** Undo: the held forgets restored; a claim said again since keeps the new one, and the toast says so. */
async function restore(claims: readonly FactRow[], reload: () => Promise<void>): Promise<void> {
  const { answers, failed } = await each(claims, (f) => api.restoreMemory(f.key, f.scope));
  await reload().catch(() => undefined);
  if (failed.length > 0) toast.error(`Could not bring back ${failed.length === claims.length ? words(claims) : `${failed.length} of ${claims.length}`}`, { description: reasonOf(failed[0]!) });
  else if (answers.some((a) => a.kept.length > 0)) toast.warning("Brought back, but said again since: the newer claim stays");
}

export function useForget(reload: () => Promise<void>): Forget {
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const forget = useCallback(
    (claims: readonly FactRow[]): void => {
      if (claims.length === 0) return;
      const ids = claims.map(claimId);
      setLeaving((was) => new Set([...was, ...ids]));
      void each(claims, (f) => api.holdForget(f.key, f.scope)).then(async ({ done, failed }) => {
        await reload().catch(() => undefined);
        setLeaving((was) => new Set([...was].filter((id) => !ids.includes(id))));
        if (done.length === 0) {
          toast.error(`Could not forget ${words(claims)}`, { description: reasonOf(failed[0]!) });
          return;
        }
        const undo = { action: { label: "Undo", run: () => void restore(done, reload) } };
        if (failed.length === 0) toast.success(`Forgot ${words(done)}`, undo);
        else toast.warning(`Forgot ${done.length} of ${claims.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
      });
    },
    [reload],
  );
  return { leaving, forget };
}

/**
 * A name changed in the pane: the claim under the new name is written first,
 * then the old name's forget held, so Undo puts the old name back and holds
 * the new one's.
 */
export async function renameUndo(was: FactRow, now: FactRow, reload: () => Promise<void>): Promise<void> {
  const back = await Promise.allSettled([api.restoreMemory(was.key, was.scope), api.holdForget(now.key, now.scope)]);
  await reload().catch(() => undefined);
  const failed = back.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed.length > 0) toast.error(`Could not put the name back to ${was.key}`, { description: reasonOf(failed[0]!) });
}
