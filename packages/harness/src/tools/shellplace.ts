import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { Place } from "../risk/argv.js";
import { foldedPath } from "../store/workspace.js";
import { outsideScratch } from "./files.js";

/**
 * The workspace as the judge of a shell line asks of it (risk/shellauto.ts),
 * for a line run in `cwd`: what is there outside scratch, a link in scratch to
 * what is not included, and where links lead. Nothing here throws: what the
 * disk will not say is unknown.
 */
export function shellPlace(root: string, cwd: string): Place {
  const is = (path: string, kind: "isFile" | "isDirectory"): boolean => {
    try {
      const real = realpathSync(join(root, path));
      return (outsideScratch(path) || outsideScratch(relative(root, real))) && statSync(real)[kind]();
    } catch {
      return false;
    }
  };
  const leads = (path: string): string | undefined => {
    // foldedPath takes a backslash for a slash, and a link may have one in its name.
    if (path.includes("\\")) return undefined;
    try {
      const at = join(root, path);
      const lost = lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(at);
      return lost ? undefined : foldedPath(root, path);
    } catch {
      return undefined;
    }
  };
  return { cwd, file: (path) => is(path, "isFile"), folder: (path) => is(path, "isDirectory"), leads };
}
