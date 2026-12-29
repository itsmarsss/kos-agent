import type { UndoItem } from "@kos/shared";

import type { ArtifactState } from "./artifacts.js";
import type { FileState } from "./files.js";
import type { JournalItem } from "./journal.js";
import { shownCell, type Cell, type Row } from "./rows.js";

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

/** KOS's own tables, named as the owner knows them: a schedule, something remembered, a project. */
const OWN: Record<string, { kind: Shown["kind"]; name: (r: Row) => string; named?: string; columns?: readonly string[]; words?: Record<string, (cell: Cell) => string> }> = {
  // What a schedule may do when it runs again: where it posts, which tools, what it reads.
  crons: {
    kind: "schedule",
    name: (r) => `Schedule “${text(r["name"])}”`,
    named: "name",
    columns: ["name", "schedule", "type", "prompt", "query", "actions_json", "project_slug", "tool_allow", "post_template", "check_skill", "enabled"],
    words: {
      post_template: (cell) => {
        const template = parsed<{ to?: string; trustRows?: boolean }>(cell);
        return `posts to ${template?.to ?? "?"}${template?.trustRows ? ", without asking even when its rows came from the web" : ""}`;
      },
      check_skill: (cell) => (cell === null ? "starts a model turn on every run" : `${text(cell)} checks first`),
      tool_allow: (cell) => `may use ${(parsed<string[]>(cell) ?? []).join(", ") || "no tools"}`,
      actions_json: (cell) => `runs ${(parsed<{ tool?: string }[]>(cell) ?? []).map((a) => a.tool ?? "?").join(", ") || "nothing"}`,
    },
  },
  memory_claims: { kind: "memory", name: (r) => `Remembered “${text(r["key"])}”`, named: "key", columns: ["key", "value", "kind", "scope", "pinned"] },
  memory_evidence: { kind: "memory", name: () => "Where a memory came from" },
  memory_forgotten: { kind: "memory", name: () => "A memory's old name, forgotten or renamed" },
  manifest: { kind: "project", name: (r) => `Project “${text(r["name"])}”`, named: "name" },
  calendar_events: { kind: "row", name: (r) => `Calendar “${text(r["title"])}”`, named: "title", columns: ["title", "kind", "start_local", "end_local", "rrule", "exdates", "reminders"] },
};

/** Lines a row shows at most: its first columns that hold something, or the ones that changed. */
const ROW_LINES = 4;

const text = (cell: Cell | undefined): string => shownCell(cell, 60);
/** A JSON cell's value, or undefined. */
function parsed<T>(cell: Cell): T | undefined {
  if (cell === null || !("s" in cell)) return undefined;
  try {
    return JSON.parse(cell.s) as T;
  } catch {
    return undefined;
  }
}

const empty = (cell: Cell | undefined): boolean => cell === undefined || cell === null || ("s" in cell && cell.s === "");

function row(target: string, before: Row | null, after: Row | null, scrub: (text: string) => string): Shown {
  const at = target.lastIndexOf("#");
  const table = target.slice(0, at);
  const rowid = target.slice(at + 1);
  if (rowid === "*") return { kind: "row", label: table, change: "rows changed" };
  const own = OWN[table];
  const value = (column: string, r: Row | null): string => {
    if (SECRET_COLUMN.test(column)) return "(hidden)";
    const cell = r?.[column];
    const say = own?.words?.[column];
    return scrub(say && cell !== undefined && cell !== null ? say(cell) : shownCell(cell));
  };
  // KOS's own bookkeeping (when a row was made, used, run) says nothing the owner chose.
  // Nor the column its name is already in, unless the change is to that name.
  const shown = (c: string): boolean => !own || ((own.columns?.includes(c) ?? !/(_at|_count|^id|^user_id)$/.test(c)) && (c !== own.named || (before !== null && after !== null)));
  const columns = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(shown);
  const changed = before && after ? columns.filter((c) => JSON.stringify(before[c]) !== JSON.stringify(after[c])) : columns.filter((c) => !empty((before ?? after)![c]));
  // A schedule shows everything it may do; a project's row its first few columns.
  const detail = changed.slice(0, own?.columns ? own.columns.length : ROW_LINES).map((c) => (before && after ? `${c}: ${value(c, before)} → ${value(c, after)}` : `${c}: ${value(c, before ?? after)}`));
  const change = before === null ? "added" : after === null ? "removed" : "changed";
  const label = own ? scrub(own.name((after ?? before)!)) : `${table} #${rowid}`;
  return { kind: own?.kind ?? "row", label, change, ...(detail.length ? { detail } : {}) };
}

function artifact(id: string, before: ArtifactState | null, after: ArtifactState | null, scrub: (text: string) => string, link: (id: string) => string): Shown {
  const title = scrub((after ?? before)?.title ?? id);
  const change = !before ? "made" : !after ? "removed" : before.version !== after.version ? "edited" : before.title !== after.title ? "renamed" : "changed";
  const detail = before && after && before.version !== after.version ? [`version ${before.version ?? "none"} → ${after.version ?? "none"}`] : undefined;
  return { kind: "artifact", label: title, change, ...(detail ? { detail } : {}), link: link(id) };
}
