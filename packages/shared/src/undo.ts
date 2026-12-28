/**
 * Undo a turn: what the dashboard is shown of a turn's journal and what it
 * sends back. The journal itself (pre-images, blobs) stays in the harness;
 * this is the sheet the owner reads, with no raw value that could be a
 * secret in it.
 */

/** What a change was made to: KOS's own stores (a schedule, a memory, a project) by name, a project's tables by row. */
export type UndoKind = "file" | "folder" | "row" | "schedule" | "memory" | "project" | "schema" | "artifact" | "outside";

/**
 * Where an item stands now:
 * - ready: as the turn left it, so it can be put back;
 * - conflict: changed since, by someone or something else; put back only if the owner says so;
 * - kept: KOS could not keep what it was before (too big, or no reverse), so it stays;
 * - outside: done beyond KOS (a message sent, a site acted on), never attempted;
 * - undone: already put back.
 */
export type UndoState = "ready" | "conflict" | "kept" | "outside" | "undone";

export interface UndoItem {
  id: number;
  kind: UndoKind;
  /** What it is: a path, "table #rowid", an artifact's title, a call's summary. */
  label: string;
  /** What the turn did to it, in a word or two: "created", "changed", "removed". */
  change: string;
  /** Lines safe to show: sizes, the columns that changed with clipped values. Never a secret's value. */
  detail?: string[];
  /** The tool whose call made the change. */
  tool: string;
  state: UndoState;
  /** Why it is in conflict, kept or outside. */
  why?: string;
  /** Later turns in this chat that changed the same thing: undoing this one first may lose theirs. */
  later?: string[];
  /** Where to see more: an artifact's history. */
  link?: string;
  /** For a conflict: a fingerprint of what is there now, sent back to put it back anyway, so nothing changed since the sheet is overwritten. */
  seen?: string;
}

/** One turn's changes, as the sheet lists them. */
export interface UndoSheet {
  turn: string;
  conversationId: string;
  /** When its first change was made and its last, epoch milliseconds. */
  first: number;
  last: number;
  items: UndoItem[];
  /** When it was undone, if it was. */
  undoneAt?: number;
  /** A program may have written where nothing could look: the chat is never taken back over it. */
  uncertain?: true;
}

/** A turn in a chat that has something on its sheet. */
export interface UndoTurn {
  turn: string;
  first: number;
  last: number;
  /** Changes KOS can put back now, or could have. */
  changes: number;
  /** Things done beyond KOS. */
  outside: number;
  undone: boolean;
}

/** One of the owner's messages in a chat: its number as KOS counts them, and the id or the time it was seen with, by which KOS knows it is still that one. */
export interface OwnerLine {
  index: number;
  at?: number;
  mid?: string;
}

/** What the owner chose on the sheet: items left as they are, and conflicts to put back anyway. */
export interface UndoChoice {
  turn: string;
  skip?: number[];
  force?: number[];
  /** Each forced item's `seen`, by id. */
  seen?: Record<string, string>;
  /** The chat is to go back to before the turn after it: refused whole, before anything is put back, while it cannot. */
  cut?: OwnerLine;
}

/** What an undo did. */
export interface UndoOutcome {
  undone: number[];
  /** Items not put back, and why: a conflict not forced, or one that failed. */
  left: { id: number; why: string }[];
}
