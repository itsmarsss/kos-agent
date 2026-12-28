import type { PendingMessage } from "./api.js";
import type { Live } from "./progress.js";

/**
 * Messages the owner sent while a turn ran in the chat.
 *
 * The server keeps such a message as a waiting row until the turn takes it
 * in at its next step, or runs it after. Until the page has fetched that row
 * the words would be on screen nowhere, so the page holds them as an aside:
 * under the running turn, waiting. An aside, its row, the step that heard it
 * and the turn it opens are one message by its id; its words are not, since
 * "yes" can be sent twice.
 */
export interface Aside {
  mid: string;
  conversationId: string;
  text: string;
  attachments: { name: string }[];
  /** The line went as it was sent: nobody knows whether KOS has it, and nothing is said of it. */
  asking?: true;
}

/** The asides a fetch of the chat's waiting rows has not answered: a row with its id is that aside from then on. */
export function retireAsides(asides: Aside[], conversationId: string, rows: PendingMessage[]): Aside[] {
  return asides.filter((a) => a.conversationId !== conversationId || !rows.some((r) => r.mid === a.mid));
}

/** The chat's asides the live turn has not taken in, as heard words or as the words it started with. */
export function waitingAsides(asides: Aside[], conversationId: string, live: Live | undefined): Aside[] {
  const taken = new Set([live?.mid, ...(live?.steps ?? []).map((s) => (s.kind === "said" ? s.mid : undefined))]);
  return asides.filter((a) => a.conversationId === conversationId && !taken.has(a.mid));
}

/**
 * The waiting rows still to show: not one the live turn heard, nor the one
 * it runs, which are on screen as its words. By id: the same words may
 * really be waiting again.
 */
export function waitingRows(rows: PendingMessage[], live: Live | undefined): PendingMessage[] {
  if (!live) return rows;
  const taken = new Set(live.steps.flatMap((s) => (s.kind === "said" && s.pendingId !== undefined ? [s.pendingId] : [])));
  if (live.pendingId !== undefined) taken.add(live.pendingId);
  return rows.filter((r) => !taken.has(r.id));
}

/**
 * The asides once the server has answered a send: one that ran as a turn of
 * its own, or was dropped, is not waiting any more, whatever the live view
 * shows by then. One the running turn heard stays until the turn shows it.
 */
export function answeredAside(asides: Aside[], aside: Aside, answer: { steered?: boolean }): Aside[] {
  return answer.steered ? asides : asides.filter((a) => a !== aside);
}
