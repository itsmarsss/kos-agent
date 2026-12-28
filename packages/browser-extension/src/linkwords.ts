import type { Tone } from "@kos/kit";
import type { ChatLink } from "@kos/shared";

import type { LinkState } from "./link.js";

/**
 * A KOS's line in words, the same in the popup's head, its card and the
 * side panel: a word for the pill, its tone, and a sentence that says why.
 */

export interface LineOf {
  host: string;
  name: string;
  link: LinkState;
  detail?: string;
  held: boolean;
  askFirst: boolean;
}

export interface LinkWords {
  word: string;
  tone: Tone;
  /** Why, in a sentence; none where the word says it all. */
  detail?: string;
}

/** Who decides this KOS's sessions here: the card's line under the KOS, as KOS for Mac says it. */
export const asksWords = (k: Pick<LineOf, "askFirst">): string => (k.askFirst ? "Asks first" : "Its approvals decide");

export function linkWords(k: LineOf): LinkWords {
  if (k.held) return { word: "Disconnected", tone: "muted", detail: "KOS can't reach this Chrome." };
  switch (k.link) {
    case "online":
      return { word: "Connected", tone: "ok" };
    case "connecting":
      return { word: "Connecting", tone: "accent" };
    case "offline":
      return { word: "Can't reach KOS", tone: "warn", detail: k.detail ?? "No answer. Trying again." };
    case "not-there":
      return { word: "Wrong address", tone: "warn", detail: `${k.host} answers, but KOS is not there.` };
    case "not-kos":
      return { word: "Not KOS", tone: "danger", detail: "Not the KOS you paired with. Nothing it says is acted on." };
    case "unpaired":
      return { word: "Not paired", tone: "danger", detail: /^(unknown|removed)\b/i.test(k.detail ?? "") ? "KOS removed this Chrome." : "KOS does not take this pairing." };
    case "replaced":
      return { word: "Elsewhere", tone: "warn", detail: "Another copy of KOS for Chrome took the line." };
    case "version":
      return { word: "Update", tone: "warn", detail: "KOS speaks a newer protocol. Update KOS for Chrome." };
    case "error":
      return { word: "Error", tone: "danger", detail: "This Chrome could not open its line." };
  }
}

/** A KOS's line as the chat's header says it; none yet is still connecting. */
export function chatLink(k: Pick<LineOf, "held" | "link"> | undefined): ChatLink {
  if (!k) return "connecting";
  if (k.held) return "off";
  return ({ online: "on", connecting: "connecting", offline: "away", "not-there": "elsewhere", unpaired: "refused", "not-kos": "refused", replaced: "refused", version: "refused", error: "refused" } as const)[k.link];
}

/** What the owner presses to put a line right, by its button's words: `connect` dials it again. */
export type Cure = { words: "Pair again"; does: "pair" } | { words: "Change address"; does: "address" } | { words: "Connect" | "Try now"; does: "connect" };

/** The one button for a line's trouble; none while it is on or on its way, or where only another build is the cure. */
export function cureOf(k: LineOf): Cure | undefined {
  if (k.held) return { words: "Connect", does: "connect" };
  switch (k.link) {
    case "unpaired":
    case "not-kos":
      return { words: "Pair again", does: "pair" };
    case "not-there":
      return { words: "Change address", does: "address" };
    case "offline":
    case "replaced":
    case "error":
      return { words: "Try now", does: "connect" };
    default:
      return undefined;
  }
}
