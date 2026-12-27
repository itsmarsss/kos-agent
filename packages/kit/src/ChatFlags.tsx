import { useEffect, useState, type ReactElement } from "react";

import { browsingLabel, browsingTip, CHAT_HEAD_WORDS, outsideTextTip, TRUSTED_AGAIN, type BrowsingGrant } from "@kos/shared";

import { Tooltip } from "./Tooltip.js";

/** A grant's end, as a surface says a time: "1:50 AM". */
function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export interface ChatFlagsProps {
  /** What the chat's history read that the owner did not write: the host's "After reading: ..." line. */
  tainted?: string | undefined;
  /** The chat's live browsing grant. */
  browsing?: BrowsingGrant | undefined;
  /** Trust the chat again; the flag says what that changed once it has. */
  onTrust?: () => Promise<unknown>;
  /** End the browsing grant early. */
  onEndBrowsing?: () => Promise<unknown>;
}

/**
 * What stands for a chat under its title: that it read outside text, and that
 * a browsing grant covers it. Each is a flag in the kit's capsule shape, its
 * whole meaning on a tooltip and as its accessible description (hover or
 * keyboard focus), with its one action as a real button beside it. Trusting
 * the chat again says what it changed, in place, so the flag going away
 * never reads as nothing happened.
 */
export function ChatFlags({ tainted, browsing, onTrust, onEndBrowsing }: ChatFlagsProps): ReactElement | null {
  const [busy, setBusy] = useState(false);
  const [trusted, setTrusted] = useState(false);
  // Read outside text again: the note of the last trust no longer holds.
  useEffect(() => {
    if (tainted) setTrusted(false);
  }, [tainted]);
  if (!tainted && !browsing && !trusted) return null;
  const until = browsing ? clock(browsing.until) : "";
  const press = (work: (() => Promise<unknown>) | undefined, after?: () => void) => async () => {
    if (!work || busy) return;
    setBusy(true);
    try {
      await work();
      after?.();
    } finally {
      setBusy(false);
    }
  };
  const outside = tainted ? outsideTextTip(tainted, browsing ? { sites: browsing.sites, until } : undefined) : "";
  const grant = browsing ? browsingTip(browsing, until) : "";
  return (
    <div className="kos-chat-flags" role="group" aria-label="This chat's state">
      {tainted && (
        <span className="kos-chat-flag-row">
          <Tooltip tip={<span className="kos-chat-flag-tip">{outside}</span>} describe={outside} control>
            <span className="kos-chat-flag kos-chat-flag--warn" tabIndex={0}>
              <span className="kos-chat-flag-mark" aria-hidden="true" />
              <span className="kos-chat-flag-text">Read outside text</span>
            </span>
          </Tooltip>
          {onTrust && (
            <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void press(onTrust, () => setTrusted(true))()}>
              {CHAT_HEAD_WORDS.trust}
            </button>
          )}
        </span>
      )}
      {browsing && (
        <span className="kos-chat-flag-row">
          <Tooltip tip={<span className="kos-chat-flag-tip">{grant}</span>} describe={grant} control>
            <span className="kos-chat-flag kos-chat-flag--accent" tabIndex={0}>
              <span className="kos-chat-flag-mark" aria-hidden="true" />
              <span className="kos-chat-flag-text">{browsingLabel(browsing.sites, until)}</span>
            </span>
          </Tooltip>
          {onEndBrowsing && (
            <button type="button" className="btn btn--sm" disabled={busy} aria-label="End browsing" onClick={() => void press(onEndBrowsing)()}>
              End
            </button>
          )}
        </span>
      )}
      {trusted && !tainted && (
        <p className="kos-chat-flag-note" role="status">
          {TRUSTED_AGAIN}
        </p>
      )}
    </div>
  );
}
