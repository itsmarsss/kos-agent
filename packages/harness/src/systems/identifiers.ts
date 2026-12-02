/**
 * SQL identifier validation and slugging. Project slugs and table/column names
 * are never bound parameters (SQLite can't bind identifiers), so they must be
 * validated to a strict charset before being interpolated into DDL. This is the
 * gate that keeps the guarded migrate primitive injection-safe.
 */

const IDENTIFIER_RE = /^[a-z][a-z0-9_]*$/;
const MAX_IDENTIFIER_LEN = 63;

/**
 * Names SQLite keeps for a row's own id: a column called one hides the
 * rowid, so what is read and written "by rowid" (undo/rows.ts,
 * kernel/rowmarks.ts) would be that column instead.
 */
export const ROWID_NAMES: ReadonlySet<string> = new Set(["rowid", "oid", "_rowid_"]);

export function isValidIdentifier(s: string): boolean {
  return s.length > 0 && s.length <= MAX_IDENTIFIER_LEN && IDENTIFIER_RE.test(s) && !ROWID_NAMES.has(s);
}

export function assertIdentifier(s: string, what = "identifier"): string {
  if (!isValidIdentifier(s)) {
    throw new Error(
      `invalid ${what}: ${JSON.stringify(s)} (expected ^[a-z][a-z0-9_]*$, <= ${MAX_IDENTIFIER_LEN} chars, not rowid or oid)`,
    );
  }
  return s;
}

/** Derive a valid base slug from a human name (uniqueness handled by caller). */
export function slugify(name: string): string {
  let s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (s === "") s = "project";
  if (/^[0-9]/.test(s)) s = `p_${s}`;
  return s.slice(0, MAX_IDENTIFIER_LEN).replace(/_+$/g, "");
}

/** Namespaced physical table name for a project table (both validated). */
export function projectTable(slug: string, table: string): string {
  assertIdentifier(slug, "project slug");
  assertIdentifier(table, "table name");
  return `${slug}_${table}`;
}

/** The project a physical table belongs to by name: the longest slug that prefixes it. */
export function ownerOf(table: string, slugs: string[]): string | undefined {
  let best: string | undefined;
  for (const slug of slugs) {
    if ((table === slug || table.startsWith(`${slug}_`)) && (best === undefined || slug.length > best.length)) best = slug;
  }
  return best;
}
