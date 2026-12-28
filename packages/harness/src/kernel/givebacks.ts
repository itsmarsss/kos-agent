import { randomUUID } from "node:crypto";

/** How long a sender has to say the words are back in its box: past a slow line, short of the owner wondering where they went. */
const WAIT_MS = 20_000;

/**
 * Notes of words a Stop took, held while the page or device they came from
 * puts them back in its box. It says so, and nothing is written in the chat;
 * one that does not (closed, asleep, its line gone) leaves the note there,
 * so the words are always in one place or the other.
 */
export class GiveBacks {
  private readonly held = new Map<string, { write: () => void; timer: NodeJS.Timeout }>();

  constructor(private readonly waitMs = WAIT_MS) {}

  /** Holds a note, for `took` to drop; what it is known by. */
  hold(write: () => void): string {
    const id = randomUUID();
    const timer = setTimeout(() => this.release(id), this.waitMs);
    timer.unref();
    this.held.set(id, { write, timer });
    return id;
  }

  /** The words are in a box again. */
  took(id: string): void {
    clearTimeout(this.held.get(id)?.timer);
    this.held.delete(id);
  }

  /** As KOS stops: every note still held is written. */
  flush(): void {
    for (const id of [...this.held.keys()]) this.release(id);
  }

  private release(id: string): void {
    const note = this.held.get(id);
    this.took(id);
    note?.write();
  }
}
