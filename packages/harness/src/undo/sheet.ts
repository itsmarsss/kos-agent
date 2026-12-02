import type { UndoItem } from "@kos/shared";

import type { ArtifactState } from "./artifacts.js";
import type { FileState } from "./files.js";
import type { JournalItem } from "./journal.js";
import { shownCell, type Row } from "./rows.js";

/**
 * How a journal item reads on the undo sheet: what it is, what the turn
 * did to it, and a few lines of detail. A value is shown clipped and
 * scrubbed of the vault's secrets, and a column whose name says it holds
 * one is never shown at all: the pre-image is kept exactly, the sheet is
 * not where it is read.
 */

/** Columns whose values are never shown, whatever they hold. */
const SECRET_COLUMN = /pass|secret|token|api_?key|private|auth|cookie|session|otp|pin\b|ssn|card|cvv/i;

const bytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 102.4) / 10} KB` : `${Math.round(n / 104857.6) / 10} MB`);

/** An item whose state the turn left as it found it: nothing to show or undo. */
export function noChange(item: JournalItem): boolean {
  if (item.kind === "outside" || !item.kept) return false;
  return JSON.stringify(item.before) === JSON.stringify(item.after);
}

type Shown = Pick<UndoItem, "kind" | "label" | "change" | "detail" | "link">;

export function shown(item: JournalItem, scrub: (text: string) => string, artifactLink: (id: string) => string): Shown {
  switch (item.kind) {
    case "file":
      return file(item.target, item.before, item.after);
    case "row":
      return row(item.target, item.before, item.after, scrub);
    case "schema":
      return { kind: "schema", label: item.after ? `${item.after.slug}: ${item.after.op.replace(/_/g, " ")}` : item.target, change: "schema changed", ...(item.after ? { detail: [scrub(item.after.sql)] } : {}) };
    case "artifact":
      return artifact(item.target, item.before, item.after, scrub, artifactLink);
    case "outside":
      return { kind: "outside", label: item.why ?? item.tool, change: "done" };
  }
}

function file(path: string, before: FileState, after: FileState): Shown {
  const folder = before.kind === "dir" || after.kind === "dir";
  const change = before.kind === "absent" ? "created" : after.kind === "absent" ? "removed" : "changed";
  const size = (s: FileState): string | undefined => (s.kind === "file" ? bytes(s.size) : undefined);
  const detail = before.kind === "file" && after.kind === "file" ? [`${size(before)} → ${size(after)}`] : before.kind === "file" ? [`was ${size(before)}`] : after.kind === "file" ? [size(after)!] : undefined;
  return { kind: folder ? "folder" : "file", label: folder ? `${path}/` : path, change, ...(detail ? { detail } : {}) };
}

function row(target: string, before: Row | null, after: Row | null, scrub: (text: string) => string): Shown {
  const at = target.lastIndexOf("#");
  const table = target.slice(0, at);
  const rowid = target.slice(at + 1);
  if (rowid === "*") return { kind: "row", label: table, change: "rows changed" };
  const value = (column: string, r: Row | null): string => (SECRET_COLUMN.test(column) ? "(hidden)" : scrub(shownCell(r?.[column])));
  const columns = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const changed = before && after ? columns.filter((c) => JSON.stringify(before[c]) !== JSON.stringify(after[c])) : columns;
  const detail = changed.slice(0, 6).map((c) => (before && after ? `${c}: ${value(c, before)} → ${value(c, after)}` : `${c}: ${value(c, before ?? after)}`));
  return { kind: "row", label: `${table} #${rowid}`, change: before === null ? "added" : after === null ? "removed" : "changed", ...(detail.length ? { detail } : {}) };
}

function artifact(id: string, before: ArtifactState | null, after: ArtifactState | null, scrub: (text: string) => string, link: (id: string) => string): Shown {
  const title = scrub((after ?? before)?.title ?? id);
  const change = !before ? "made" : !after ? "removed" : before.version !== after.version ? "edited" : before.title !== after.title ? "renamed" : "changed";
  const detail = before && after && before.version !== after.version ? [`version ${before.version ?? "none"} → ${after.version ?? "none"}`] : undefined;
  return { kind: "artifact", label: title, change, ...(detail ? { detail } : {}), link: link(id) };
}
