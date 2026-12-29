import { foldName } from "@kos/shared";

/**
 * What nobody but the owner writes at the workspace's top: every dot-name,
 * .kos, .env and .npmrc among them, and node_modules. A server KOS starts
 * there has it as HOME and looks for its settings and programs in those. A
 * repository's .git is not one. The one list: the container's launcher
 * holds a command to it, and KOS's file tools, uploads and undo refuse it.
 */
export const BUT = [".git"];
const NAMES = ["node_modules"];

/** Whether a name at the top is kept, given folded (foldName). */
export function keptAtTop(name: string): boolean {
  return (name.startsWith(".") && !BUT.includes(name)) || NAMES.includes(name);
}

/**
 * Why a shell line KOS judges may not write this path, given from the
 * workspace's root: git reads its settings and hooks there, or it is under a
 * name kept at the top. Each names programs that run later.
 */
export function heldWrite(path: string): string | undefined {
  const names = foldName(path).split("/").filter((name) => name !== "" && name !== ".");
  if (names.includes(".git")) return "inside git's own folder";
  return names[0] !== undefined && keptAtTop(names[0]) ? "which only you change" : undefined;
}

/** The same test as the launcher's Python has it, of `name`. */
export const KEPT_AT_TOP_PY = `(name.startswith('.') and name not in ${JSON.stringify(BUT)}) or name in ${JSON.stringify(NAMES)}`;

/** And as macOS's sandbox has it: a name at the top that is kept, or one of BUT, in either case. */
export const KEPT_AT_TOP_RE = `(\\.[^/]+|${NAMES.map((name) => name.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)).join("|")})`;
