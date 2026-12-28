import { decidedWords as outcomeWords, type DecidedFacts } from "@kos/shared";

/** What a toast says of a decision: what was decided, by what it asked, and whether the chat still waits on another. */
export function decidedWords(approved: boolean, what: string, how: { remember: boolean; kept: boolean; held: boolean }): string {
  const said = `${approved ? "Approved" : "Denied"}: ${what}`;
  const kept = approved && how.remember ? (how.kept ? ", and remembered" : "; nothing to remember for this one") : "";
  return `${said}${kept}${how.held ? ". The chat waits on another ask" : ""}`;
}

/** Whether the thread alone says a decision made beside its steps: never when what it asked to keep was not kept, nor when the chat waits on another ask. */
export function saidByThread(how: { remember: boolean; kept: boolean; held: boolean }): boolean {
  return how.remember === how.kept && !how.held;
}

/**
 * What a toast says of a decision the host refused: not done, by what it
 * asked, and how the ask stands now (decided elsewhere first, lapsed), or
 * the host's own words when it still waits (the kill switch).
 */
export function refusedWords(approved: boolean, what: string, stands: DecidedFacts | undefined, message: string): { title: string; description: string } {
  return { title: `Not ${approved ? "approved" : "denied"}: ${what}`, description: stands ? outcomeWords(stands) : message };
}
