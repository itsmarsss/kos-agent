import { useEffect, useState, type ReactElement } from "react";

import { api, type ContextUse } from "./api.js";
import { TurnRecall } from "./TurnRecall.js";

/**
 * How full this conversation is.
 *
 * Two different limits apply and only one of them is always knowable, so the
 * meter shows the one that binds:
 *
 * - **KOS's own retention.** History is trimmed to a character budget and a
 *   number of exchanges, after which the oldest turns fall off the front. This
 *   is a KOS setting, so it is known for every model, and on a large modern
 *   context window it is what runs out first.
 * - **The model's window**, when it is known. Reported as a second figure
 *   rather than the headline, because for most models here it is not known and
 *   a bare "2%" said nothing about the trimming that was about to happen.
 *
 * The earlier version showed only the model window, so on a model with no
 * known window it rendered a token count with no percentage: a number with
 * nothing to compare it to, which is what "does not show how much is used up"
 * meant.
 */

function short(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

function pictureWords(n: number): string {
  return n === 1 ? "1 picture" : `${n} pictures`;
}

export function ContextMeter({
  conversationId,
  refreshKey,
}: {
  conversationId: string;
  /** Bumped by the caller when a turn finishes, so the figure keeps up. */
  refreshKey?: number;
}): ReactElement | null {
  const [use, setUse] = useState<ContextUse | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api
      .context(conversationId)
      .then((r) => {
        if (!cancelled) setUse(r);
      })
      .catch(() => {
        if (!cancelled) setUse(null);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, refreshKey]);

  if (!use) return null;
  if (!use.history || use.history.historyChars <= 2) return use.recalled ? <TurnRecall recalled={use.recalled} /> : null;

  const { historyChars, maxChars, exchanges, maxExchanges, pictures = 0 } = use.history;
  // Whichever budget is closer to being spent is the one worth showing: a
  // short conversation of enormous tool results runs out of characters, and a
  // long one of one-liners runs out of exchanges.
  const byChars = historyChars / maxChars;
  const byExchanges = exchanges / maxExchanges;
  // Clamped once, here, so the bar and the number agree. The bar was clamped
  // and the label was not, so a conversation past its budget read "100% full ·
  // 18/12 turns" — a percentage that cannot exist beside the counts that
  // explain it.
  const fraction = Math.min(1, Math.max(byChars, byExchanges));
  const over = byChars > 1 || byExchanges > 1;
  const level = fraction > 0.85 ? " is-high" : "";
  const kept = `Chat memory ${over ? "full" : `${Math.round(fraction * 100)}% used`} · ${Math.min(exchanges, maxExchanges)} of ${maxExchanges} messages`;
  const recall = use.recalled ? <TurnRecall recalled={use.recalled} kept={kept} meter={over ? "full" : level ? "high" : undefined} /> : null;

  const window = use.window;
  const windowPart =
    window && use.last
      ? ` The last message sent ${use.last.inputTokens.toLocaleString()} tokens of the ${short(window)} the model can take.`
      : use.last
        ? ` The last message sent ${use.last.inputTokens.toLocaleString()} tokens; how many ${use.last.model} can take is not known here.`
        : "";

  return (
    <>
    <div
      className={`ctx${level}`}
      title={
        // Never "keeping X of Y" with X past Y: past the budget, it says what is over.
        `How much of this chat KOS rereads with each message. ` +
        `${over ? "It is past the limit, so KOS no longer rereads the oldest messages, which stay in the chat for you: " : "Now "}` +
        `${Math.min(historyChars, maxChars).toLocaleString()} of ${maxChars.toLocaleString()} characters ` +
        `and ${Math.min(exchanges, maxExchanges)} of ${maxExchanges} messages.` +
        `${pictures > 0 ? ` ${pictureWords(pictures)} counted at a fixed allowance each, not by their bytes.` : ""}` +
        ` Past either, KOS stops rereading the oldest messages (they stay in the chat for you); type /compact to fold them into a summary instead.${windowPart}`
      }
    >
      <span className="ctx-track" aria-hidden="true">
        <span className="ctx-fill" style={{ width: `${(fraction * 100).toFixed(1)}%` }} />
      </span>
      {/* Compact in a narrow composer (styles.css): the bar and the figure stay, the words and the count go to the hover card. */}
      <span className="ctx-text">
        <span className="ctx-words">Chat memory </span>
        <span className="ctx-figure">{over ? "full" : `${Math.round(fraction * 100)}%`}</span>
        {over ? null : <span className="ctx-words"> used</span>}
        <span className="ctx-detail">
          {" · "}
          {Math.min(exchanges, maxExchanges)} of {maxExchanges} messages
          {pictures > 0 ? ` · ${pictureWords(pictures)}` : ""}
          {over ? " · the oldest stay for you" : ""}
        </span>
      </span>
    </div>
    {recall}
    </>
  );
}
