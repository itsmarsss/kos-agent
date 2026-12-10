import { folded } from "@kos/shared";

/**
 * A test of whether a text the owner is asked to approve (a grant's search or host)
 * holds words of their private data, read loosely enough that a word dressed
 * up to pass still shows on the card, and not so loosely that every title
 * does: common words never count; a private word of four or five letters
 * counts as a whole word (look-alike letters read as Latin); one of six or
 * more counts anywhere, spacing and punctuation dropped ("N o r t h-wind",
 * "Northwinds", "northwindrobotics"); and a run that reads as base64 is
 * decoded and read the same way.
 */
export function privateMatcher(privateWords: Iterable<string>): (text: string) => boolean {
  // Folded once for every text the card asks about.
  const words = [...new Set([...privateWords].map((w) => squash(w)))].filter((w) => w.length >= 4 && !COMMON.has(w));
  const long = words.filter((w) => w.length >= 6);
  const short = new Set(words.filter((w) => w.length < 6));
  return (text) =>
    words.length > 0 &&
    [text, ...decodedRuns(text)].some((t) => {
      const whole = squash(t);
      return long.some((w) => whole.includes(w)) || folded(t).split(/[^\p{L}\p{N}]+/u).some((token) => short.has(token));
    });
}

/** A text as it is compared: folded, letters and digits alone. */
function squash(text: string): string {
  return folded(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Words too common to say anything of the owner, whatever their memory holds. */
const COMMON = new Set(
  (
    "about after again also back because before being between book books both came come could does down each even every find first from going good great have here home house into just know last like little long look made make many more most much must name never next only other over part people place project right same says should show since some still such take than that their them then there these they thing think this those three through time under very want well were what when where which while will with without work world would year your " +
    "about after against along among around away before behind below beside between beyond during except inside instead near outside since through toward until upon within without " +
    "wind fire water earth light dark night house name home life love story world book series volume edition complete works writings collected selected chapter chapters guide history theory reader inner outer essential translation translated"
  ).split(" "),
);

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
