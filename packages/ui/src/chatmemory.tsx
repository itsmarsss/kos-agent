import { useEffect, useState, type ReactElement, type RefObject } from "react";
import { AnimatePresence } from "motion/react";

import type { MenuItem, MessageBoxProps } from "@kos/kit";
import type { ChatTokens } from "@kos/shared";

import { api, type ContextUse } from "./api.js";
import { useChatUsed } from "./progress.js";
import { isCoarse } from "./touch.js";
import { RecallPanel, recallCounts } from "./TurnRecall.js";

/**
 * How much of this conversation KOS keeps, and what it remembered for its
 * last message: two rows in the message box's plus, and a dot on it when the
 * first is nearly full.
 *
 * The figure is KOS's own retention: history is trimmed to a character
 * budget and a number of exchanges, after which the oldest turns fall off
 * the front. The model's window is another limit, and the chat's tokens say
 * it (the kit's ChatTokens, in its head).
 */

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
  ];
  return { kept: parts.filter(Boolean).join(" · "), ...(used > 1 ? { level: "full" as const } : used > 0.85 ? { level: "high" as const } : {}) };
}

export interface ChatMemory {
  items: MenuItem[];
  note?: MessageBoxProps["plusNote"];
  /** What the chat has used: as the stream last told it, else as it was read. */
  tokens: ChatTokens | undefined;
  /** What was remembered, while it is open. */
  panel: ReactElement;
}

/** `refreshKey` is bumped when a turn finishes, so the figures keep up; `compact` puts /compact in the box, or is absent while the box holds something. */
export function useChatMemory({ conversationId, refreshKey, anchor, back, compact }: { conversationId: string | undefined; refreshKey: number; anchor: RefObject<HTMLElement | null>; /** Where the focus goes once it is shut; under a finger, where it would bring the keyboard up, what it hangs from. */ back: RefObject<HTMLElement | null>; compact?: (() => void) | undefined }): ChatMemory {
  /** The last read, whose it is and when: one that fails takes nothing away. */
  const [read, setRead] = useState<{ use: ContextUse; id: string; since: number } | null>(null);
  const { told, since } = useChatUsed(conversationId);
  // Open for the recall it was opened on: the next turn's, or none, shuts it.
  const [openAt, setOpenAt] = useState<number | null>(null);

  const use = read && read.id === conversationId ? read.use : null;
  // A read made since the line came back is newer than what was told before it did.
  const tokens = told && !(use && read && read.since > told.at) ? told.tokens : use?.tokens;

  useEffect(() => {
    setOpenAt(null);
  }, [conversationId]);
  useEffect(() => {
    if (!conversationId) return undefined;
    let cancelled = false;
    void api
      .context(conversationId)
      .then((r) => {
        if (!cancelled) setRead({ use: r, id: conversationId, since });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [conversationId, refreshKey, since]);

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
    tokens,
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
