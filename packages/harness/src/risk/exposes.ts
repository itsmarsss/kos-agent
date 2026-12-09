import { folded } from "@kos/shared";

/**
 * Whether a text the owner is asked to approve (a grant's search or host)
 * holds words of their private data, read loosely, so a word dressed up to
 * pass still shows on the card: look-alike letters read as Latin, spacing
 * and punctuation dropped ("N o r t h-wind"), a private word of four or more
 * letters found anywhere inside ("Northwinds", "northwindrobotics"), and a
 * run that reads as base64 decoded and looked at the same way.
 */
export function holdsPrivate(text: string, privateWords: Iterable<string>): boolean {
  const words = [...new Set([...privateWords].map(squash).filter((w) => w.length >= 4))];
  if (!words.length) return false;
  const seen = [squash(text), ...decodedRuns(text).map(squash)];
  return seen.some((s) => words.some((w) => s.includes(w)));
}

/** A text as it is compared: folded, letters and digits alone. */
function squash(text: string): string {
  return folded(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Runs of a text that read as base64, decoded. */
function decodedRuns(text: string): string[] {
  const out: string[] = [];
  for (const run of text.match(/[A-Za-z0-9+/_-]{8,}={0,2}/g) ?? []) {
    try {
      const plain = Buffer.from(run.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      if (/^[\p{L}\p{N}\p{P}\p{Zs}]+$/u.test(plain)) out.push(plain);
    } catch {
      // Not base64 after all.
    }
  }
  return out;
}
