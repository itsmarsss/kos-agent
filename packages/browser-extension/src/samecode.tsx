import { KOS_SEED } from "@kos/shared";
import { Face } from "@kos/kit";
import { Component, useEffect, useState, type ReactElement, type ReactNode } from "react";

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

/** Whether KOS works in this Chrome now, as far as an older worker says. */
async function atWork(): Promise<boolean> {
  const state = (await chrome.runtime.sendMessage({ type: "state" }).catch(() => undefined)) as { value?: { session?: unknown } } | undefined;
  return Boolean(state?.value?.session);
}

/** Reads the folder again, worker and pages both; a page whose extension was reloaded under it is loaded afresh instead. */
const reload = (): void => (chrome.runtime?.id ? chrome.runtime.reload() : location.reload());

/** A page beside an older worker, which may say what it cannot read: Reload KOS then, not nothing. */
class Guarded extends Component<{ children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError(): { broke: boolean } {
    return { broke: true };
  }
  override render(): ReactNode {
    return this.state.broke ? <Reload /> : this.props.children;
  }
}

/**
 * A page of the extension, drawn once its worker is known to run the same
 * code. After a rebuild it is not until the extension is reloaded, and what
 * the two say to each other may no longer read: the page says so, with the
 * button that puts it right. Not while KOS works here, nor on an ask's own
 * page (`ask`): a reload ends either, so Stop and Deny stay at hand.
 */
export function SameCode({ ask = false, children }: { ask?: boolean; children: ReactNode }): ReactElement | null {
  const [draws, setDraws] = useState<"page" | "guarded" | "reload">();
  useEffect(() => void sameCode().then(async (same) => setDraws(same ? "page" : ask || (await atWork()) ? "guarded" : "reload")), [ask]);
  if (draws === undefined) return null;
  if (draws === "page") return <>{children}</>;
  return draws === "guarded" ? <Guarded>{children}</Guarded> : <Reload />;
}

function Reload(): ReactElement {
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
