import type { KosVersion } from "./api.js";

/** A commit on GitHub, when KOS knows its repository there. */
export function commitUrl(version: Pick<KosVersion, "repo">, sha: string): string | null {
  return version.repo ? `${version.repo}/commit/${sha}` : null;
}

/** What changed between two commits, on GitHub. */
export function compareUrl(version: Pick<KosVersion, "repo">, from: string, to: string): string | null {
  return version.repo ? `${version.repo}/compare/${from}...${to}` : null;
}

/** A commit's date as the footer says it: "Dec 16", with the year when it is not this one. */
export function commitDay(date: string | null, now: Date = new Date()): string | null {
  if (!date) return null;
  const at = new Date(date);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString("en", { month: "short", day: "numeric", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** "3 commits", "1 commit"; "a newer commit" when the host could not count. */
export function commitCount(count: number | null): string {
  if (count === null) return "a newer commit";
  return `${count} commit${count === 1 ? "" : "s"}`;
}
