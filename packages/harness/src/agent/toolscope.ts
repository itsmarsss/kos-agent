/**
 * A list of tool families as it is given or kept, read the one way
 * everywhere (a blob, a chat, a schedule): an empty list is no tools at
 * all, and only no list is every tool. One that does not read is never
 * every tool: refused where it is given, and none where it was kept.
 */

const isScope = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((f) => typeof f === "string" && f.trim() !== "");

/** A list as a caller gives it. `undefined` is no list; each caller says what that is to it. */
export function givenScope(raw: unknown, name = "tools"): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!isScope(raw) || raw.includes("all")) throw new Error(`${name} is a list of tool families: leave it out for every tool; an empty list is no tools at all`);
  return raw.map((f) => f.trim());
}

/** A list as a table keeps it, null for every tool. */
export function keptScope(json: string | null): string[] | null {
  if (json === null || json === undefined) return null;
  try {
    const kept: unknown = JSON.parse(json);
    return isScope(kept) ? kept : [];
  } catch {
    return [];
  }
}
