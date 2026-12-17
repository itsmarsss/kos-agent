import { useCallback, useState } from "react";

import { toast, type ToastOptions } from "@kos/kit";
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

/** Error toasts this page raised: put away when it is left, so a failure is never said over another page. */
const raised = new Set<number>();

/** Say a failure, as `toast.error` does, kept to be put away with the page. */
export function fail(what: unknown, options?: ToastOptions): void {
  raised.add(toast.error(what, options).id);
}

/** The page is left: its failures go with it. */
export function clearFailures(): void {
  for (const id of raised) toast.dismiss(id);
  raised.clear();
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

/**
 * Undo: those holds taken back. How it went is said, the live region with it:
 * brought back; brought back but said again since, the newer claim kept; or
 * a hold already over, forgotten for good.
 */
export async function restore(holds: readonly number[], what: string, reload: () => Promise<void>): Promise<void> {
  const results = await Promise.allSettled(holds.map((h) => api.restoreMemory(h)));
  await reload().catch(() => undefined);
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed.length === holds.length) fail(`Could not bring back ${what}`, { description: reasonOf(failed[0]!) });
  else if (failed.length > 0) toast.warning(`Brought back ${holds.length - failed.length} of ${holds.length}`, { description: reasonOf(failed[0]!) });
  else {
    const answers = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const back = answers.reduce((n, a) => n + a.restored, 0);
    const moved = answers.flatMap((a) => a.moved ?? []);
    if (back === 0 && moved.length > 0) toast.warning(`Did not bring back ${what}: it was renamed since, and lives under ${moved[0]!.to}`);
    else if (back === 0 && answers.some((a) => (a.newerHeld ?? []).length > 0)) toast.warning(`Did not bring back ${what}: it was said again since, and the newer claim stays (also forgotten; its own Undo brings it back)`);
    else if (back === 0) toast.warning(`Did not bring back ${what}: it was said again since, and the newer claim stays`);
    else if (answers.some((a) => a.kept.length > 0)) toast.warning(`Brought back ${what}, but where it was said again since, the newer claim stays`);
    else toast.success(`Brought back ${what}`);
  }
}

export function useForget(reload: () => Promise<void>): Forget {
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const forget = useCallback(
    (claims: readonly FactRow[]): void => {
      if (claims.length === 0) return;
      const ids = claims.map(claimId);
      setLeaving((was) => new Set([...was, ...ids]));
      void each(claims, (f) => api.holdForget(f.key, f.scope)).then(async ({ done: asked, answers, failed }) => {
        await reload().catch(() => undefined);
        setLeaving((was) => new Set([...was].filter((id) => !ids.includes(id))));
        // Only what KOS held counts: a claim gone already (forgotten elsewhere) is neither forgotten here nor undone.
        const done = asked.filter((_, i) => answers[i]!.removed);
        const holds = answers.filter((a) => a.removed).map((a) => a.hold);
        if (done.length === 0) {
          if (failed.length > 0) fail(`Could not forget ${words(claims)}`, { description: reasonOf(failed[0]!) });
          else toast.info(claims.length === 1 ? "It was already forgotten" : "They were already forgotten");
          return;
        }
        const undo = { action: { label: "Undo", run: () => void restore(holds, words(done), reload) } };
        if (done.length === claims.length) toast.success(`Forgot ${words(done)}`, undo);
        else toast.warning(`Forgot ${done.length} of ${claims.length}; ${claims.length - done.length} ${failed.length > 0 ? "failed" : "already forgotten"}`, { ...undo, ...(failed.length > 0 ? { description: reasonOf(failed[0]!) } : {}) });
      });
    },
    [reload],
  );
  return { leaving, forget };
}
