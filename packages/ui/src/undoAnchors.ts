import type { UndoTurn } from "@kos/shared";

import type { ChatEvent } from "./api.js";

/**
 * Which of KOS's messages carries each turn's Undo: its last reply to the
 * owner's message the turn answered. A turn is found by time, as nothing in
 * the transcript names it: the owner's last message said before its first
 * change, then KOS's last words before the owner's next. A turn with no
 * words of KOS's after it has nowhere to show, and a later turn on the same
 * reply (a yes that ran after its turn ended, say) takes its place.
 */
export function undoAnchors(events: readonly ChatEvent[], turns: readonly UndoTurn[]): Map<number, UndoTurn> {
  const out = new Map<number, UndoTurn>();
  const said = (e: ChatEvent | undefined): e is Extract<ChatEvent, { kind: "message" }> => e?.kind === "message";
  for (const turn of turns) {
    let asked = -1;
    events.forEach((e, i) => {
      if (said(e) && e.role === "you" && e.at !== undefined && e.at <= turn.first) asked = i;
    });
    let anchor = -1;
    for (let i = asked + 1; i < events.length; i++) {
      const e = events[i];
      if (said(e) && e.role === "you") break;
      if (said(e) && e.role === "kos" && e.text) anchor = i;
    }
    if (anchor >= 0) out.set(anchor, turn);
  }
  return out;
}
