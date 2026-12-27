import { KOS_SEED } from "@kos/shared";
import { Face } from "@kos/kit";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";

import { CODE } from "./code.js";

/** How often, and how many times, a worker that is not up yet is asked again. */
const AGAIN_MS = 200;
const TRIES = 15;

/** Whether the worker runs the code this page is of. One built before this was asked answers nothing, so it does not. */
async function sameCode(): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    try {
      return ((await chrome.runtime.sendMessage({ type: "code" })) as { value?: unknown } | undefined)?.value === CODE;
    } catch {
      // No worker to hear it: an extension just loaded is still putting it up.
      await new Promise((r) => setTimeout(r, AGAIN_MS));
    }
  }
  return false;
}

/** Reads the folder again, worker and pages both; a page whose extension was reloaded under it is loaded afresh instead. */
const reload = (): void => (chrome.runtime?.id ? chrome.runtime.reload() : location.reload());

/**
 * A page of the extension, drawn once its worker is known to run the same
 * code. After a rebuild it is not until the extension is reloaded, and what
 * the two say to each other may no longer read: the page says so, with the
 * button that puts it right.
 */
export function SameCode({ children }: { children: ReactNode }): ReactElement | null {
  const [same, setSame] = useState<boolean>();
  useEffect(() => void sameCode().then(setSame), []);
  if (same === undefined) return null;
  if (same) return <>{children}</>;
  return (
    <main className="reload">
      <div className="empty-state">
        <Face seed={KOS_SEED} size={56} mood="idle" label="KOS" />
        <strong>KOS was updated</strong>
        <button type="button" className="btn btn--primary" onClick={reload}>
          Reload KOS
        </button>
      </div>
    </main>
  );
}
