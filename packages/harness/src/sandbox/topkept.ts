/**
 * What nobody but the owner writes at the workspace's top: every dot-name,
 * .kos, .env and .npmrc among them, and node_modules. A server KOS starts
 * there has it as HOME and looks for its settings and programs in those. A
 * repository's .git is not one. The one list: the container's launcher
 * holds a command to it, and KOS's file tools, uploads and undo refuse it.
 */
const BUT = [".git"];
const NAMES = ["node_modules"];

/** Whether a name at the top is kept, given folded (foldName). */
export function keptAtTop(name: string): boolean {
  return (name.startsWith(".") && !BUT.includes(name)) || NAMES.includes(name);
}

/** The same test as the launcher's Python has it, of `name`. */
export const KEPT_AT_TOP_PY = `(name.startswith('.') and name not in ${JSON.stringify(BUT)}) or name in ${JSON.stringify(NAMES)}`;
