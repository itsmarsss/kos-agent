import { momentWords, slugWords } from "@kos/shared";

import type { DirEntry } from "../api.js";

/**
 * The file manager's rules, apart from drawing them: how a folder sorts,
 * what a kind is called, how dates are said, where a folder is in words,
 * and what the keys and a verb make of the rows.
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

/*
 * What is chosen is the kit's (useChoice): always among the rows shown. These
 * are the explorer's own rules round it.
 */

/** The row `delta` on from `at` in the order drawn, held to its ends; from nowhere, the first going down and the last going up. */
export function stepFrom(order: readonly string[], at: string | null, delta: number): string | null {
  if (!order.length) return null;
  const i = at === null ? -1 : order.indexOf(at);
  return order[i < 0 ? (delta > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, i + delta))]!;
}

/** Of these paths, those not inside another of them: a folder chosen with what it holds is moved or trashed as the folder alone. */
export function topmost(paths: readonly string[]): string[] {
  return paths.filter((p) => !paths.some((q) => q !== p && within(p, q)));
}

/** Typing a name's first letters picks the first entry, in order, whose name starts so; nothing when none does. */
export function typeSelect(entries: Pick<DirEntry, "name" | "path">[], typed: string): string | undefined {
  const q = typed.toLowerCase();
  return entries.find((e) => e.name.toLowerCase().startsWith(q))?.path;
}

/* Where a folder is, in words: projects by their names, never the `projects` folder or a slug. */

/** The folders from `root` down to `path`, as the page's bar names them: a project by its name in the `projects` folder's place, a blob's folder by the blob's name. */
export function namedTrail(path: string, root: string, rootName: string, projects: readonly { slug: string; name: string }[]): { path: string; name: string }[] {
  const steps = trail(path, root, rootName);
  if (root !== "." || !steps[2]) return steps;
  if (steps[1]!.path === "blobs") return steps.map((s, i) => (i === 2 ? { ...s, name: slugWords(s.name) } : s));
  const project = steps[1]!.path === "projects" ? projects.find((p) => `projects/${p.slug}` === steps[2]!.path) : undefined;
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
