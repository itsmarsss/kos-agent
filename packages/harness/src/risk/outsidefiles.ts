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

/** Every folder an entry is in, the nearest first. */
function* foldersOf(entry: string): Generator<string> {
  for (let at = parentOf(entry); at; at = parentOf(at)) yield at;
}

/** Entries with what a folder among them covers left out, each once. */
function uncovered(entries: Iterable<string>): string[] {
  const all = new Set(entries);
  return [...all].filter((entry) => ![...foldersOf(entry)].some((folder) => all.has(folder)));
}

/** Folders that hold every project's or blob's work: too wide to mark whole, as the workspace's root is. */
const TOO_WIDE: ReadonlySet<string> = new Set(["", "projects/", "blobs/"]);

/** The deepest folder all these files are in, "" for the workspace's root. */
function sharedFolder(files: readonly string[]): string {
  let shared = parentOf(files[0] ?? "");
  for (const file of files) while (!file.startsWith(shared)) shared = parentOf(shared);
  return shared;
}

/**
 * The list with these added, what one call wrote. A file in an inbound
 * folder is kept as that folder, so a run there still finds it.
 *
 * Past the cap, files give way to the folder they are in, the fullest
 * first; and where this call's files are spread too thin for that, to the
 * folder that holds them all. Never to one above it: that would mark the
 * owner's own files for standing near. So a list with nothing left to fold
 * goes past its cap rather than drop a mark.
 */
export function withListed(kept: readonly string[], added: readonly string[], max: number): string[] {
  const asKept = (path: string): string => INBOUND_FOLDER.exec(path)?.[0] ?? path;
  const files = uncovered([...kept, ...added].filter(Boolean).map(asKept));
  if (files.length <= max) return files;
  const held = new Map<string, number>();
  for (const entry of files) {
    const parent = entry.endsWith("/") ? "" : parentOf(entry);
    if (!TOO_WIDE.has(parent)) held.set(parent, (held.get(parent) ?? 0) + 1);
  }
  const folders: string[] = [];
  let left = files.length;
  for (const [folder, count] of [...held].sort(([, m], [, n]) => n - m)) {
    if (left <= max || count < 2) break;
    folders.push(folder);
    left -= count - 1;
  }
  const folded = uncovered([...files, ...folders]);
  if (folded.length <= max) return folded;
  const known = new Set(kept);
  const fresh = folded.filter((entry) => !known.has(entry) && !entry.endsWith("/"));
  const shared = fresh.length > 1 ? sharedFolder(fresh) : "";
  return TOO_WIDE.has(shared) ? folded : uncovered([...folded, shared]);
}
