import { goBack, previousHash } from "./navhistory.js";
import { parseRoute, placeWords } from "./routes.js";

/**
 * A page bar's back: only when the page was opened from another page in this
 * tab, named for where it goes. A page opened on its own address has none;
 * its crumbs are the way up.
 */
export function pageBack(fallback: string): { label: string; onBack: () => void } | undefined {
  const prev = previousHash();
  if (prev === undefined) return undefined;
  return { label: `Back to ${placeWords(parseRoute(prev))}`, onBack: () => goBack(fallback) };
}
