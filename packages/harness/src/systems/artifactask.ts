import type { ArtifactKind, PartAnchor } from "@kos/shared";

import type { AnchorView } from "./artifactfiles.js";

/**
 * What the Ask bar and a note sent to KOS (Do it, @KOS) say in the chat that
 * owns the artifact: the owner's own words first, as they typed them, then
 * which artifact, which version, and where they pointed, in KOS's words. The
 * artifact is named by its id, and the place by its file and its place in
 * the order (slides/plan.html, slide 3), never by its title, a heading or
 * anything else the artifact says, so nothing of its content
 * rides in as the owner's request: KOS reads that with artifacts.files, which
 * marks the turn as having read it, as any read of an artifact does.
 */

export interface AskInput {
  /** The owner's words. */
  words: string;
  artifact: { id: string; kind: ArtifactKind };
  version: number;
  /** Where the owner pointed, as describeAnchor read it; none for the whole artifact. */
  at?: { view: AnchorView; anchor: PartAnchor };
  /** The note this came from, for KOS to reply in its thread. */
  note?: number;
}

/** The place, in KOS's words, from ids and order only. */
function placeWords({ view, anchor }: NonNullable<AskInput["at"]>): string {
  if ("part" in anchor) return view.index !== undefined ? `slide ${view.index + 1} (part ${anchor.part}, kept as ${view.path})` : `the part ${anchor.part} (kept as ${view.path})`;
  if ("tab" in anchor) return `${anchor.range ? `the range ${anchor.range} on ` : ""}the tab with id ${anchor.tab} (in book.json)`;
  return `the element with id "${anchor.el}" (in ${view.path})`;
}

export function askRequest({ words, artifact, version, at, note }: AskInput): string {
  const about = `This is about the ${artifact.kind} @page:${artifact.id}, which the owner is looking at, at version ${version}.`;
  const where = at
    ? at.view.present
      ? ` They pointed at ${placeWords(at)}: what they say is about that part.`
      : ` They pointed at ${placeWords(at)}, which is no longer in it.`
    : "";
  const how =
    "If it asks for a change, read the files it is kept as with artifacts.files and change only what is asked with artifacts.patch by path, on the version you read; for a redesign, write it whole with artifacts.write under the same id, leaving project out. If it is a question, answer it in a line or two and change nothing.";
  const reply = note !== undefined ? ` It came from the owner's note ${note} on it: when you are done, reply in that note's thread with artifacts.note ({ id: "${artifact.id}", note: ${note}, text }) in a line saying what you did or found.` : "";
  return `${words.trim()}\n\n${about}${where} ${how}${reply}`;
}

/**
 * The asks about artifacts that are running: one at a time per artifact from
 * the Ask bar and per note from Do it or @KOS, so a second press cannot pile
 * a turn on one still working; and, for a turn a note started, which note it
 * may answer: KOS replies only in the thread that asked it.
 */
export class AskTurns {
  private readonly running = new Set<string>();
  private readonly replies = new Map<string, Set<string>>();

  /** Take the place for one turn about this key ("ask:<artifact>", "note:<artifact>#<n>"); false when one is running. */
  begin(key: string): boolean {
    if (this.running.has(key)) return false;
    this.running.add(key);
    return true;
  }

  /** Whether a turn about this key is running. */
  busy(key: string): boolean {
    return this.running.has(key);
  }

  end(key: string): void {
    this.running.delete(key);
  }

  /** The chat's turn about this note may reply in it, until forgotten. */
  expectReply(chat: string, artifact: string, note: number): void {
    const set = this.replies.get(chat) ?? new Set<string>();
    set.add(`${artifact}#${note}`);
    this.replies.set(chat, set);
  }

  forgetReply(chat: string, artifact: string, note: number): void {
    const set = this.replies.get(chat);
    set?.delete(`${artifact}#${note}`);
    if (set && !set.size) this.replies.delete(chat);
  }

  mayReply(chat: string | undefined, artifact: string, note: number): boolean {
    return chat !== undefined && this.replies.get(chat)?.has(`${artifact}#${note}`) === true;
  }
}
