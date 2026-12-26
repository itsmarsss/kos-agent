/**
 * The list of files that came from outside, or that a tainted turn wrote,
 * from the workspace's root (taint.files). An entry ending in "/" is a
 * folder: everything in it counts. Nothing leaves the list by crowding:
 * past its cap a folder is marked whole in place of its files.
 */

/** Folders whose files came from outside by where they are: what the owner was sent, and what a browser downloaded. */
const INBOUND_FOLDER = /^(?:.*?\/)?(?:uploads|downloads)\//i;

/** Whether an entry of the list is this file, or a folder it is in. */
function covers(entry: string, path: string): boolean {
  return entry === path || (entry.endsWith("/") && path.startsWith(entry));
}

/** Whether the list holds this file, or a folder it is in. */
export function listed(files: readonly string[], path: string): boolean {
  return files.some((entry) => covers(entry, path));
}

/** Whether a folder ("" for the workspace) holds a listed file, or is in a listed folder. */
export function folderListed(files: readonly string[], folder: string): boolean {
  const at = folder.replace(/\/+$/, "");
  return at === "" ? files.length > 0 : files.some((entry) => entry === at || entry.startsWith(`${at}/`) || covers(entry, `${at}/`));
}

/** The first listed entry a text names, as the workspace names it or as a run in `folder` does. */
export function namedIn(text: string, files: readonly string[], folder?: string): string | undefined {
  const own = folder ? `${folder}/` : "";
  return files.find((entry) => text.includes(entry) || (own !== "" && (entry.startsWith(own) ? text.includes(entry.slice(own.length)) : covers(entry, own))));
}

/** The folder an entry is in, "" at the workspace's root. */
function parentOf(entry: string): string {
  return entry.slice(0, entry.replace(/\/$/, "").lastIndexOf("/") + 1);
}

/** Put one folder in place of its entries: the one with most of them, or, where none has two, the deepest entry's. Undefined when all are at the root. */
function folded(files: readonly string[]): string[] | undefined {
  const held = new Map<string, number>();
  for (const entry of files) {
    const parent = parentOf(entry);
    if (parent) held.set(parent, (held.get(parent) ?? 0) + 1);
  }
  const depth = (folder: string): number => folder.split("/").length;
  const [folder] = [...held].sort(([a, m], [b, n]) => n - m || depth(b) - depth(a))[0] ?? [];
  return folder === undefined ? undefined : [...files.filter((entry) => !covers(folder, entry)), folder];
}

/** The list with these added. A file in an inbound folder is kept as that folder, so a run there still finds it. */
export function withListed(kept: readonly string[], added: readonly string[], max: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const path of [...kept, ...added]) {
    const entry = INBOUND_FOLDER.exec(path)?.[0] ?? path;
    if (!entry || seen.has(entry) || listed(folders, entry)) continue;
    seen.add(entry);
    if (entry.endsWith("/")) folders.push(entry);
    out.push(entry);
  }
  let files = out;
  while (files.length > max) {
    const fewer = folded(files);
    if (!fewer) break;
    files = fewer;
  }
  return files;
}
