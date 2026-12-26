import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { Db } from "../store/db.js";
import { isKernelTable, tableNames } from "../tools/fence.js";

/**
 * What a program changed, told by looking before and after: the files of a
 * folder by size and time, and the tables by their newest row and count. A
 * shell run or a skill writes where the harness cannot see the call say so,
 * and what it wrote after outside text is as untrusted as that text
 * (risk/taint.ts, taint.files and taint.tables).
 */

/** Folders no run's own writes are kept from: dependencies, history, KOS's own. */
const SKIPPED = new Set(["node_modules", ".git", ".kos", ".venv", "__pycache__"]);
/** The most files one look counts: past this a folder is too big to watch, and nothing is claimed for it. */
const FILES_MAX = 20_000;

/**
 * The files under a folder, from the workspace's root, each with its inode,
 * size and times: compared before and after a run. The inode tells a file
 * moved over another of the same size within the same millisecond apart,
 * and the time of its last change of any kind one whose modified time the
 * program put back; a path new or gone counts whatever it
 * holds (`changed`).
 */
export function fileMarks(root: string, folder: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string): void => {
    if (out.size >= FILES_MAX) return;
    let entries: string[];
    try {
      entries = readdirSync(join(root, rel));
    } catch {
      return;
    }
    for (const name of entries) {
      if (SKIPPED.has(name) || out.size >= FILES_MAX) continue;
      const path = rel ? `${rel}/${name}` : name;
      try {
        const st = statSync(join(root, path));
        if (st.isDirectory()) walk(path);
        else if (st.isFile()) out.set(path, `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
      } catch {
        // Gone between the listing and the look: not this run's to claim.
      }
    }
  };
  walk(folder.replace(/\/+$/, ""));
  return out;
}

/** The workspace's own tables, each with its newest row and its count. An update in place moves neither: see docs/security.md. */
export function tableMarks(db: Db): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of tableNames(db)) {
    if (isKernelTable(name)) continue;
    try {
      const row = db.prepare(`SELECT max(rowid) AS top, count(*) AS n FROM "${name.replace(/"/g, '""')}"`).get() as { top: number | null; n: number };
      out.set(name, `${row.top ?? 0}:${row.n}`);
    } catch {
      // A view or a virtual table without rowids: nothing to compare.
    }
  }
  return out;
}

/** What differs between two looks: changed, new and removed. */
export function changed(before: Map<string, string>, after: Map<string, string>): string[] {
  const out = new Set<string>();
  for (const [key, mark] of after) if (before.get(key) !== mark) out.add(key);
  for (const key of before.keys()) if (!after.has(key)) out.add(key);
  return [...out];
}
