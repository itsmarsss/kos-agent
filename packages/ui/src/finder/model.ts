import { momentWords } from "@kos/shared";

import type { DirEntry } from "../api.js";

/**
 * The file manager's rules, apart from drawing them: how a folder sorts,
 * what a kind is called, how dates are said, where a folder is in words,
 * and how the selection moves under the pointer and the keys.
 */

export type FinderView = "list" | "columns" | "gallery";
export type SortKey = "name" | "modified" | "size" | "kind";
export interface Sort {
  key: SortKey;
  desc: boolean;
}

const EXT_KIND: Record<string, string> = {
  docx: "Word document", docm: "Word document", doc: "Word document", dotx: "Word template", rtf: "Rich text document", odt: "OpenDocument text", pages: "Pages document",
  xlsx: "Excel workbook", xlsm: "Excel workbook", xlsb: "Excel workbook", xls: "Excel workbook", ods: "OpenDocument spreadsheet", numbers: "Numbers spreadsheet", csv: "CSV table", tsv: "TSV table",
  pptx: "PowerPoint deck", pptm: "PowerPoint deck", ppsx: "PowerPoint show", ppt: "PowerPoint deck", odp: "OpenDocument deck", key: "Keynote deck",
  pdf: "PDF document", md: "Markdown", markdown: "Markdown", txt: "Plain text", log: "Log",
  json: "JSON", jsonl: "JSON lines", yaml: "YAML", yml: "YAML", toml: "TOML", xml: "XML", html: "HTML", css: "CSS", sql: "SQL",
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", py: "Python", sh: "Shell script", rb: "Ruby", go: "Go", rs: "Rust", java: "Java", c: "C", cpp: "C++", h: "C header", swift: "Swift",
  png: "PNG image", jpg: "JPEG image", jpeg: "JPEG image", gif: "GIF image", webp: "WebP image", avif: "AVIF image", heic: "HEIC image", svg: "SVG image", bmp: "BMP image", ico: "Icon", tiff: "TIFF image",
  mp3: "MP3 audio", m4a: "AAC audio", wav: "WAV audio", flac: "FLAC audio", ogg: "Ogg audio", mp4: "MPEG-4 video", m4v: "MPEG-4 video", mov: "QuickTime movie", webm: "WebM video",
  zip: "ZIP archive", tar: "Tar archive", gz: "Gzip archive", tgz: "Gzip archive", db: "Database", sqlite: "SQLite database",
};

/** A new sort by `key`: the same key turns it round; dates and sizes start newest and largest. */
export const sortBy = (sort: Sort, key: SortKey): Sort => ({ key, desc: sort.key === key ? !sort.desc : key === "modified" || key === "size" });

export function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** What a thing is called in the Kind column. */
export function kindOf(entry: Pick<DirEntry, "name" | "kind">): string {
  if (entry.kind === "dir") return "Folder";
  const ext = extOf(entry.name);
  return EXT_KIND[ext] ?? (ext ? `${ext.toUpperCase()} file` : "Document");
}

/** Folders first, then by the key; names compare as people read them ("2" before "10"). */
export function sortEntries<T extends DirEntry>(entries: T[], sort: Sort): T[] {
  const byName = (a: T, b: T): number => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const by = (a: T, b: T): number => {
    switch (sort.key) {
      case "modified":
        return a.modifiedAt - b.modifiedAt || byName(a, b);
      case "size":
        return a.size - b.size || byName(a, b);
      case "kind":
        return kindOf(a).localeCompare(kindOf(b)) || byName(a, b);
      default:
        return byName(a, b);
    }
  };
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    const order = by(a, b);
    return sort.desc ? -order : order;
  });
}

/** A date as every list on the dashboard says one ("9:05 AM", "Yesterday 9:05 AM", "Mar 3, 9:05 AM"), or nothing for none. */
export function dateWords(ms: number, now = Date.now()): string {
  return ms ? momentWords(ms, now) : "";
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "." : path.slice(0, i);
}

export function nameOf(path: string): string {
  return path === "." ? "" : (path.split("/").pop() ?? path);
}

export function joinPath(dir: string, name: string): string {
  return dir === "." || dir === "" ? name : `${dir}/${name}`;
}

/** Whether `path` is `dir` or inside it. */
export function within(path: string, dir: string): boolean {
  return dir === "." || path === dir || path.startsWith(`${dir}/`);
}

/** The folders from `root` down to `path`, each with its name; the root is named `rootName`. */
export function trail(path: string, root: string, rootName: string): { path: string; name: string }[] {
  const out = [{ path: root, name: rootName }];
  if (!within(path, root) || path === root) return out;
  const rest = root === "." ? path : path.slice(root.length + 1);
  let at = root;
  for (const part of rest.split("/")) {
    at = joinPath(at, part);
    out.push({ path: at, name: part });
  }
  return out;
}

/** A name for a new thing in a folder that nothing has yet: "untitled folder", then "untitled folder 2". */
export function freeName(taken: Iterable<string>, base: string): string {
  const names = new Set([...taken].map((n) => n.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/* Selection: a set of paths, the anchor a Shift range runs from, the lead the keys move, and whether it was picked for a verb. */

export interface Selection {
  paths: string[];
  anchor: string | null;
  lead: string | null;
  /**
   * Picked on purpose for a verb on several (a press on a row's lead, Cmd or
   * Shift with a press or a move, x, a long press): the rows show their
   * boxes and the bulk bar its verbs. A plain press or move only points at
   * one, which the preview pane follows.
   */
  picked: boolean;
}

export const EMPTY_SELECTION: Selection = { paths: [], anchor: null, lead: null, picked: false };

export function only(path: string): Selection {
  return { paths: [path], anchor: path, lead: path, picked: false };
}

/** Every path given, picked: Cmd+A, or copies just made. */
export function pickAll(paths: string[]): Selection {
  return { paths, anchor: paths[0] ?? null, lead: paths[paths.length - 1] ?? null, picked: paths.length > 0 };
}

/** A press: alone it points at one; Cmd adds or removes one; Shift picks the run from the anchor. */
export function clickSelect(sel: Selection, path: string, order: string[], mods: { shift?: boolean; meta?: boolean }): Selection {
  if (mods.shift && sel.anchor && order.includes(sel.anchor)) {
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(path);
    const run = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    const kept = mods.meta ? sel.paths.filter((p) => !run.includes(p)) : [];
    return { paths: [...kept, ...run], anchor: sel.anchor, lead: path, picked: true };
  }
  if (mods.meta || mods.shift) {
    // What was only pointed at is not part of a choice begun now, as on every list page: the first one picked is the one pressed.
    const held = sel.picked ? sel.paths : [];
    const has = held.includes(path);
    const paths = has ? held.filter((p) => p !== path) : [...held, path];
    return { paths, anchor: path, lead: has ? (paths[paths.length - 1] ?? null) : path, picked: paths.length > 0 };
  }
  return only(path);
}

/** The arrow keys: the lead moves by `delta` (a row, or a row of cards); with Shift the selection grows from the anchor. */
export function moveLead(sel: Selection, order: string[], delta: number, extend: boolean): Selection {
  if (!order.length) return sel;
  const at = sel.lead ? order.indexOf(sel.lead) : -1;
  const next = order[at < 0 ? (delta > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + delta))]!;
  if (!extend || !sel.anchor) return only(next);
  return clickSelect(sel, next, order, { shift: true });
}

/* Where a folder is, in words: projects by their names, never the `projects` folder or a slug. */

/** The folders from `root` down to `path`, as the page's bar names them: a project by its name in the `projects` folder's place. */
export function namedTrail(path: string, root: string, rootName: string, projects: readonly { slug: string; name: string }[]): { path: string; name: string }[] {
  const steps = trail(path, root, rootName);
  if (root !== ".") return steps;
  const project = steps[2] && steps[1]?.path === "projects" ? projects.find((p) => `projects/${p.slug}` === steps[2]!.path) : undefined;
  if (!project) return steps;
  return [steps[0]!, { path: steps[2]!.path, name: project.name }, ...steps.slice(3)];
}

/* Remembered per folder: how it is looked at. */

const VIEWS_KEY = "kos.finder.views";
const VIEWS_KEPT = 400;

function readViews(): Record<string, FinderView> {
  try {
    const parsed = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, FinderView>) : {};
  } catch {
    return {};
  }
}

export function viewFor(path: string, fallback: FinderView): FinderView {
  const v = readViews()[path];
  return v === "list" || v === "columns" || v === "gallery" ? v : fallback;
}

export function rememberView(path: string, view: FinderView): void {
  try {
    const views = readViews();
    delete views[path];
    views[path] = view;
    const keys = Object.keys(views);
    for (const old of keys.slice(0, Math.max(0, keys.length - VIEWS_KEPT))) delete views[old];
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
  } catch {
    // Not remembering is no reason to refuse the view.
  }
}
