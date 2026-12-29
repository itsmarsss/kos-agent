import { createHash } from "node:crypto";

import type { UndoChoice, UndoItem, UndoOutcome, UndoSheet, UndoState, UndoTurn } from "@kos/shared";

import type { Db } from "../store/db.js";
import type { Migrator } from "../systems/migrate.js";
import type { PageStore } from "../systems/pages.js";
import { UNDO_BYTES_MAX, type BlobStore } from "./blobs.js";
import { readArtifacts, restoreArtifact, sameArtifact } from "./artifacts.js";
import type { FileState, FileWatch } from "./files.js";
import type { JournalItem, JournalTurn, UndoJournal } from "./journal.js";
import { hasColumns, restoreRow, rowNow, sameRow, type Row } from "./rows.js";
import { UNWATCHED } from "./recorder.js";
import { noChange, shown } from "./sheet.js";

/**
 * Undo a turn: its sheet, and putting back what the owner chose.
 *
 * Owner-only, from the dashboard behind the write key (kernel/server.ts),
 * never a tool. Each item is checked against what the turn left before it
 * is put back: one changed since is a conflict, left as it is unless the
 * owner says to put it back anyway. Rows and schema go back in one
 * transaction, newest change first; files and artifacts after it, each on
 * its own, since a disk has no transaction.
 */

export interface TurnUndoDeps {
  journal: UndoJournal;
  blobs: BlobStore;
  files: FileWatch;
  db: () => Db;
  migrator: () => Migrator;
  pages?: () => PageStore | undefined;
  scrub: (text: string) => string;
  /** Where the dashboard shows an artifact's history. */
  artifactLink: (id: string) => string;
  /** Told the tables whose rows went back, so a store reading them (the schedules) reloads. */
  restored?: (tables: ReadonlySet<string>) => void;
  /** Why nothing may go back now (a chat is working), or undefined. */
  busy?: () => string | undefined;
  /** What went back is marked as untrusted again: a turn could launder a tainted row or file through an undo otherwise. */
  tainted?: { rows(rows: readonly { table: string; rowid: number }[]): void; files(paths: readonly string[]): void };
  /** The owner's undo, on the record. */
  audit?: (entry: { turn: string; conversationId: string; undone: number[]; left: UndoOutcome["left"]; by: string }) => void;
}

/** KOS's own bookkeeping in a row, which changes with use (a run, a recall) and is no one's edit. */
const BOOKKEEPING: Record<string, readonly string[]> = { crons: ["last_run_at", "looks", "check_state"], memory_claims: ["last_used_at", "use_count"] };
const withoutBookkeeping = (table: string, row: Row | null): Row | null => {
  const skip = BOOKKEEPING[table];
  if (!row || !skip) return row;
  return Object.fromEntries(Object.entries(row).filter(([c]) => !skip.includes(c)));
};

/** A short fingerprint of something as it is now: what the owner saw when they chose to put it back anyway. */
const fingerprint = (value: unknown): string => createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex").slice(0, 16);

const sameFile = (a: FileState, b: FileState): boolean => a.kind === b.kind && (a.kind !== "file" || (b.kind === "file" && a.sha === b.sha));
const tableOf = (target: string): string => target.slice(0, target.lastIndexOf("#"));
const rowidOf = (target: string): number => Number(target.slice(target.lastIndexOf("#") + 1));

export class TurnUndo {
  constructor(private readonly deps: TurnUndoDeps) {}

  /** A chat's turns with something on their sheet. */
  turns(conversationId: string): UndoTurn[] {
    return this.deps.journal.turns(conversationId).flatMap((t) => {
      const items = this.deps.journal.items(t.key).filter((i) => !noChange(i));
      if (!items.length) return [];
      const outside = items.filter((i) => i.kind === "outside").length;
      return [{ turn: t.key, first: t.first, last: t.last, changes: items.length - outside, outside, undone: t.undoneAt !== undefined }];
    });
  }

  sheet(key: string): UndoSheet | undefined {
    const turn = this.deps.journal.turn(key);
    if (!turn) return undefined;
    const items = this.deps.journal.items(key).filter((i) => !noChange(i));
    const states = this.states(items);
    return {
      turn: key,
      conversationId: turn.conversationId,
      first: turn.first,
      last: turn.last,
      items: items.map((i) => this.itemOf(turn, i, states.get(i.id)!)),
      ...(turn.undoneAt !== undefined ? { undoneAt: turn.undoneAt } : {}),
      ...(items.some((i) => i.kind === "outside" && i.target.startsWith(`${UNWATCHED}#`)) ? { uncertain: true as const } : {}),
    };
  }

  /** Put back what the owner chose: every ready item not skipped, and each conflict they forced. */
  apply(choice: UndoChoice, by: string): UndoOutcome {
    const busy = this.deps.busy?.();
    if (busy) throw new Error(busy);
    const turn = this.deps.journal.turn(choice.turn);
    if (!turn) throw new Error("that turn has no journal left: it was swept, or never changed anything");
    const items = this.deps.journal.items(turn.key).filter((i) => !noChange(i));
    const skip = new Set(choice.skip ?? []);
    const force = new Set(choice.force ?? []);
    const left: UndoOutcome["left"] = [];
    let chosen: JournalItem[] = [];
    const undone: number[] = [];
    const tables = new Set<string>();
    const restoredRows: { table: string; rowid: number }[] = [];
    try {
      // Checked and put back under one write lock: nothing changes between the check and the change.
      this.deps.db().transaction(() => {
        const states = this.states(items);
        chosen = items.filter((i) => {
          const { state, why } = states.get(i.id)!;
          if (skip.has(i.id)) return false;
          if (state === "ready") return true;
          if (state !== "conflict") return false;
          if (!force.has(i.id)) {
            left.push({ id: i.id, why: why ?? "changed since" });
            return false;
          }
          // Put back anyway only over what the owner saw on the sheet.
          if (choice.seen?.[String(i.id)] !== this.seenOf(i)) {
            left.push({ id: i.id, why: "changed again since the sheet was shown" });
            return false;
          }
          return true;
        });
        // Newest change first: a row a turn added to a table it made goes before the table does.
        const inDb = [...chosen].sort((a, b) => b.id - a.id).filter((i) => i.kind === "row" || i.kind === "schema");
        for (const group of dbGroups(inDb)) {
          if (group.kind === "schema") {
            this.deps.migrator().revert(Number(group.item.target));
            continue;
          }
          for (const item of group.rows) {
            restoreRow(this.deps.db(), tableOf(item.target), rowidOf(item.target), item.before);
            tables.add(tableOf(item.target));
            if (item.before) restoredRows.push({ table: tableOf(item.target), rowid: rowidOf(item.target) });
          }
        }
        undone.push(...inDb.map((i) => i.id));
      }).immediate();
    } catch (err) {
      // Nothing in the database went back; the disk is left alone too, so the turn is not half undone.
      const why = `nothing was put back: ${this.deps.scrub(err instanceof Error ? err.message : String(err))}`;
      return this.finish(turn, items, [], [...left.filter((l) => !chosen.some((i) => i.id === l.id)), ...chosen.map((i) => ({ id: i.id, why }))], by);
    }
    const newestFirst = [...chosen].sort((a, b) => b.id - a.id);
    const restoredFiles: string[] = [];
    const onDisk = (fn: (item: JournalItem) => void) => (item: JournalItem): void => {
      try {
        fn(item);
        undone.push(item.id);
      } catch (err) {
        left.push({ id: item.id, why: this.deps.scrub(err instanceof Error ? err.message : String(err)) });
      }
    };
    for (const item of fileOrder(newestFirst)) {
      onDisk((i) => {
        if (i.kind !== "file") return;
        this.deps.files.restore(i.target, i.before);
        if (i.before.kind === "file") restoredFiles.push(i.target);
      })(item);
    }
    const pages = this.deps.pages?.();
    for (const item of newestFirst.filter((i) => i.kind === "artifact")) {
      onDisk((i) => {
        if (!pages || i.kind !== "artifact") throw new Error("artifacts are not available");
        restoreArtifact(pages, i.target, i.before);
      })(item);
    }
    if (tables.size) this.deps.restored?.(tables);
    if (restoredRows.length) this.deps.tainted?.rows(restoredRows);
    if (restoredFiles.length) this.deps.tainted?.files(restoredFiles);
    return this.finish(turn, items, undone, left, by);
  }

  /** The fingerprint of an item's thing as it is now, for a conflict the owner forces. */
  private seenOf(item: JournalItem): string {
    switch (item.kind) {
      case "file":
        return fingerprint(this.deps.files.now(item.target));
      case "row":
        return fingerprint(rowNow(this.deps.db(), tableOf(item.target), rowidOf(item.target)));
      case "artifact": {
        const pages = this.deps.pages?.();
        return fingerprint(pages ? (readArtifacts(pages).get(item.target) ?? null) : null);
      }
      default:
        return fingerprint(null);
    }
  }

  /** Forget journals older than `days` and every copy nothing names any more. */
  sweep(days: number, now = Date.now(), cap = UNDO_BYTES_MAX): { turns: number; blobs: number } {
    let turns = this.deps.journal.sweep(now - days * 24 * 60 * 60 * 1000);
    let blobs = this.deps.blobs.sweep(this.deps.journal.liveBlobs());
    // Past the cap on disk, the oldest turns go first, whatever their age.
    while (this.deps.blobs.bytes() > cap && this.deps.journal.dropOldest()) {
      turns += 1;
      blobs += this.deps.blobs.sweep(this.deps.journal.liveBlobs());
    }
    return { turns, blobs };
  }

  /** What the journal holds on disk, and the most it may. */
  usage(): { bytes: number; cap: number } {
    return { bytes: this.deps.blobs.bytes(), cap: UNDO_BYTES_MAX };
  }

  private finish(turn: JournalTurn, items: readonly JournalItem[], undone: number[], left: UndoOutcome["left"], by: string): UndoOutcome {
    // The turn is undone once nothing it changed is left in place; one with a change that stays never is.
    const whole = items.every((i) => i.kind === "outside" || i.undoneAt !== undefined || undone.includes(i.id));
    if (undone.length) this.deps.journal.markUndone(turn.key, undone, whole);
    this.deps.audit?.({ turn: turn.key, conversationId: turn.conversationId, undone, left, by });
    return { undone, left };
  }

  private itemOf(turn: JournalTurn, item: JournalItem, at: { state: UndoState; why?: string }): UndoItem {
    const later = item.kind === "outside" || at.state === "undone" ? [] : this.deps.journal.later(turn, item);
    return {
      id: item.id,
      ...shown(item, this.deps.scrub, this.deps.artifactLink),
      tool: item.tool,
      state: at.state,
      ...(at.why ? { why: at.why } : {}),
      ...(later.length ? { later } : {}),
      ...(at.state === "conflict" ? { seen: this.seenOf(item) } : {}),
    };
  }

  /** Where each item stands now against what the turn left. */
  private states(items: readonly JournalItem[]): Map<number, { state: UndoState; why?: string }> {
    const out = new Map<number, { state: UndoState; why?: string }>();
    const pages = this.deps.pages?.();
    const artifacts = items.some((i) => i.kind === "artifact") && pages ? readArtifacts(pages) : undefined;
    // Newest first, so a schema change knows which later ones of the turn go back before it.
    const goingFirst = new Set<number>();
    for (const item of [...items].sort((a, b) => b.id - a.id)) {
      if (item.undoneAt !== undefined) out.set(item.id, { state: "undone" });
      else if (item.kind === "outside") out.set(item.id, { state: "outside", why: "done beyond KOS: it can't be taken back" });
      else if (!item.kept) out.set(item.id, { state: "kept", why: item.why ?? "what it was is not kept" });
      else if (item.kind === "schema") {
        // A schema change that cannot go back now cannot be forced either.
        const why = attempt(() => this.schemaRefusal(item, items, goingFirst));
        out.set(item.id, why ? { state: "kept", why } : { state: "ready" });
        if (!why) goingFirst.add(Number(item.target));
      } else if (item.kind === "row" && item.before && !hasColumns(this.deps.db(), tableOf(item.target), Object.keys(item.before))) {
        // Its table lost or renamed a column since: the row cannot go back as it was, forced or not.
        out.set(item.id, { state: "kept", why: "its table's columns changed since this turn" });
      } else {
        const why = this.conflict(item, artifacts);
        out.set(item.id, why ? { state: "conflict", why } : { state: "ready" });
      }
    }
    return out;
  }

  /** Why an item is no longer as the turn left it, or undefined. */
  private conflict(item: JournalItem, artifacts: ReturnType<typeof readArtifacts> | undefined): string | undefined {
    try {
      switch (item.kind) {
        case "file":
          return sameFile(this.deps.files.now(item.target), item.after) ? undefined : "changed since this turn";
        case "row":
          return sameRow(withoutBookkeeping(tableOf(item.target), rowNow(this.deps.db(), tableOf(item.target), rowidOf(item.target))), withoutBookkeeping(tableOf(item.target), item.after)) ? undefined : "changed since this turn";
        case "artifact":
          return sameArtifact(artifacts?.get(item.target) ?? null, item.after) ? undefined : "changed since this turn";
        default:
          return undefined;
      }
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }

  /** A table the turn made may go if every row in it is one the turn added and will take away first. */
  private schemaRefusal(item: Extract<JournalItem, { kind: "schema" }>, all: readonly JournalItem[], goingFirst: ReadonlySet<number>): string | undefined {
    const refused = this.deps.migrator().revertRefusal(Number(item.target), goingFirst);
    if (!refused || item.after?.op !== "create_table") return refused;
    const table = /^CREATE TABLE (\S+)/.exec(item.after.sql)?.[1] ?? "";
    const added = new Set(all.filter((i) => i.kind === "row" && i.before === null && tableOf(i.target) === table).map((i) => rowidOf(i.target)));
    const rowids = (this.deps.db().prepare(`SELECT rowid AS id FROM "${table.replace(/"/g, '""')}"`).all() as { id: number }[]).map((r) => r.id);
    return rowids.every((id) => added.has(id)) && !/later schema change/.test(refused) ? undefined : refused;
  }
}

type RowItem = Extract<JournalItem, { kind: "row" }>;
type DbGroup = { kind: "rows"; rows: RowItem[] } | { kind: "schema"; item: Extract<JournalItem, { kind: "schema" }> };

/**
 * The database's items in the order they go back: newest first, split at
 * each schema change; within a run of rows, the ones the turn added are
 * taken away first, then changed ones put back, then removed ones added
 * again, so a unique key a row gave up to another (a memory replaced) is
 * free before it is taken back.
 */
function dbGroups(items: readonly JournalItem[]): DbGroup[] {
  const out: DbGroup[] = [];
  for (const item of items) {
    if (item.kind === "schema") out.push({ kind: "schema", item });
    else if (item.kind === "row") {
      const last = out[out.length - 1];
      if (last?.kind === "rows") last.rows.push(item);
      else out.push({ kind: "rows", rows: [item] });
    }
  }
  const rank = (i: RowItem): number => (i.before === null ? 0 : i.after !== null ? 1 : 2);
  for (const g of out) if (g.kind === "rows") g.rows.sort((a, b) => rank(a) - rank(b));
  return out;
}

/** What a check says, or what stopped it. */
function attempt(check: () => string | undefined): string | undefined {
  try {
    return check();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Files in the order they can go back: folders made first, shallow to deep; then files; then folders taken away, deep to shallow. */
function fileOrder(items: readonly JournalItem[]): JournalItem[] {
  const files = items.filter((i): i is Extract<JournalItem, { kind: "file" }> => i.kind === "file");
  const depth = (i: JournalItem): number => i.target.split("/").length;
  const makes = files.filter((i) => i.before.kind === "dir").sort((a, b) => depth(a) - depth(b));
  const takes = files.filter((i) => i.before.kind === "absent" && i.after.kind === "dir").sort((a, b) => depth(b) - depth(a));
  const rest = files.filter((i) => !makes.includes(i) && !takes.includes(i));
  return [...makes, ...rest, ...takes];
}
