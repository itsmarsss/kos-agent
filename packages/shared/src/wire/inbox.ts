import type { AskBar } from "../ask.js";

/**
 * What the host adds to an ask, a suggestion and a decided row for the
 * surfaces that draw them. Every field is optional and only ever added:
 * a surface that does not know one draws as it did, and one drawing an
 * older host's ask falls back to the ask's own lines (AskView).
 */

/** What a line that must be on screen is there for. */
export type MustRole =
  /** What a yes must weigh: money, a delete, a secret, a page that is not encrypted. */
  | "weigh"
  /** Why it asks. */
  | "why"
  /** What was read before it asked, that the owner did not write. */
  | "after"
  /** What becomes of a yes no turn waits on. */
  | "detached"
  /** What the remembered yes keeps. Drawn with it, and only where one is offered. */
  | "scope"
  /** What becomes of it when nobody decides: how long is left is the card's own count. */
  | "lapse"
  /** What a yes does, where the act itself does not say. */
  | "does";

/**
 * A line that must be on the screen before a yes, on every surface and at
 * every size. The host writes it and says so; a page chooses only how it
 * looks. Nothing in it is explanation, which a phone may leave out.
 */
export interface Must {
  /** Stable, and one of a kind in its list: "bar", "notice", "warn:0", "after", "detached", "scope", "lapse", "does". */
  id: string;
  role: MustRole;
  tone: "warn" | "quiet";
  text: string;
}

/** How an ask is answered: what yes and no are called, and whether a yes may be remembered. */
export interface AskAnswer {
  /** `done`: the owner did it by hand. `add-secret`: a yes opens the new secret's sheet, and saving it is the yes. */
  kind: "decide" | "done" | "add-secret";
  yes: string;
  no: string;
  remember: boolean;
}

/** An ask's own part of the card, judged by the host. */
export interface AskCardWire {
  /** The lines that must be on screen, in the order to draw them. */
  must?: Must[];
  /** Why only a press of its button approves it, or null for one a key may; absent, a key may not. */
  barred?: AskBar | null;
  /** The same as a sentence, for a key that was pressed all the same. */
  buttonNote?: string;
  answer?: AskAnswer;
}
