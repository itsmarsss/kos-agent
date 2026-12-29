import { useEffect, useState, type ReactElement, type RefObject } from "react";
import { AnimatePresence } from "motion/react";

import type { MenuItem, MessageBoxProps } from "@kos/kit";

import { api, type ContextUse } from "./api.js";
import { isCoarse } from "./touch.js";
import { RecallPanel, recallCounts } from "./TurnRecall.js";

/**
 * How full this conversation is, and what KOS remembered for its last
 * message: two rows in the message box's plus, and a dot on it when the
 * first is nearly full.
 *
 * Two different limits apply and only one of them is always knowable, so the
 * figure is the one that binds:
 *
 * - **KOS's own retention.** History is trimmed to a character budget and a
 *   number of exchanges, after which the oldest turns fall off the front. This
 *   is a KOS setting, so it is known for every model, and on a large modern
 *   context window it is what runs out first.
 * - **The model's window**, when it is known. Reported as a second figure
 *   rather than the headline, because for most models here it is not known and
 *   a bare "2%" said nothing about the trimming that was about to happen.
 */

function short(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

const FULL = { high: "Chat memory nearly full", full: "Chat memory full" } as const;

/** The figure in words, and how near its limit it is. */
export function memoryWords(use: ContextUse | null): { kept: string; level?: keyof typeof FULL } | null {
  if (!use?.history || use.history.historyChars <= 2) return null;
  const { historyChars, maxChars, exchanges, maxExchanges, pictures = 0 } = use.history;
  // Whichever budget is closer to being spent is the one worth showing: a
  // short conversation of enormous tool results runs out of characters, and a
  // long one of one-liners runs out of exchanges.
  const used = Math.max(historyChars / maxChars, exchanges / maxExchanges);
  const parts = [
    // Never a percentage past the budget beside counts that cannot explain it.
    used > 1 ? "Chat memory full" : `Chat memory ${Math.round(used * 100)}% used`,
    `${Math.min(exchanges, maxExchanges)} of ${maxExchanges} messages`,
    pictures > 0 ? `${pictures} ${pictures === 1 ? "picture" : "pictures"}` : "",
    use.last ? `last message ${short(use.last.inputTokens)}${use.window ? ` of ${short(use.window)}` : ""} tokens` : "",
  ];
  return { kept: parts.filter(Boolean).join(" · "), ...(used > 1 ? { level: "full" as const } : used > 0.85 ? { level: "high" as const } : {}) };
}

export interface ChatMemory {
  items: MenuItem[];
  note?: MessageBoxProps["plusNote"];
  /** What was remembered, while it is open. */
  panel: ReactElement;
}

/** `refreshKey` is bumped when a turn finishes, so the figures keep up; `compact` puts /compact in the box, or is absent while the box holds something. */
export function useChatMemory({ conversationId, refreshKey, anchor, back, compact }: { conversationId: string | undefined; refreshKey: number; anchor: RefObject<HTMLElement | null>; /** Where the focus goes once it is shut; under a finger, where it would bring the keyboard up, what it hangs from. */ back: RefObject<HTMLElement | null>; compact?: (() => void) | undefined }): ChatMemory {
  const [use, setUse] = useState<ContextUse | null>(null);
  // Open for the recall it was opened on: the next turn's, or none, shuts it.
  const [openAt, setOpenAt] = useState<number | null>(null);

  useEffect(() => {
    setUse(null);
    setOpenAt(null);
  }, [conversationId]);
  useEffect(() => {
    if (!conversationId) return undefined;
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

  const memory = memoryWords(use);
  const recalled = use?.recalled;
  const counts = recalled ? recallCounts(recalled) : "";
  const items: MenuItem[] = [
    ...(recalled ? [{ label: "What KOS remembered", hint: counts || "Nothing matched the last message", disabled: !counts, act: () => setOpenAt(recalled.at) }] : []),
    ...(memory ? [{ label: "Compact this chat", hint: memory.kept, disabled: !compact, act: () => compact?.() }] : []),
  ];
  if (items[0]) items[0].divided = true;
  return {
    items,
    ...(memory?.level ? { note: { words: FULL[memory.level], tone: memory.level === "full" ? "warn" : "muted" } } : {}),
    panel: (
      <AnimatePresence>
        {recalled && counts && openAt === recalled.at && (
          <RecallPanel
            recalled={recalled}
            counts={counts}
            kept={memory?.kept}
            anchor={anchor}
            onLeave={() => setOpenAt(null)}
            onClose={() => {
              setOpenAt(null);
              (isCoarse() ? anchor : back).current?.focus();
            }}
          />
        )}
      </AnimatePresence>
    ),
  };
}
