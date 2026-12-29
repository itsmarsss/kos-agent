import { showInvisible } from "@kos/shared";

/** A text's words, as the owner's words and the owner's data are compared with what a call carries. */
export function tokensOf(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const QUOTED_MAX = 60;

/** Text on one line with every unseen or direction-turning character shown, cut to `max`. */
export function oneLine(text: string, max: number): string {
  const line = showInvisible(text.replace(/[\s\p{Cc}]+/gu, " ")).trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A path or a name a call gave, as a reason says it: in quotes it cannot close, so it never reads as KOS's own words. */
export function quotedIn(text: string): string {
  return `“${oneLine(text, QUOTED_MAX).replace(/[“”„‟"]/g, "'")}”`;
}
