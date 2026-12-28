import { existsSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { realOf } from "../secrets/vault.js";
import type { McpServerConfig } from "./mcp.js";
import { hash } from "./mcphash.js";

/**
 * Where what a server's entry names really is. The sandbox opens those
 * places to it, and a server that may write in one can put a link to
 * another there. So KOS keeps where each name led at the owner's yes, as
 * hashes, and one that leads elsewhere later waits for another yes.
 */

/** By a hash of each name, a hash of where it really is. */
export type KeptPlaces = Record<string, string>;

/** A name of the entry's, and where it leads now. One not there leads where it would be made; `there`: something is. */
export interface NamedPlace {
  word: string;
  real: string;
  there: boolean;
}

/** A start found a name leading elsewhere than at the owner's yes. */
export class PlaceMoved extends Error {}

export const under = (path: string, root: string): boolean => {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** Whether a path is in the workspace, by any spelling, or is reached through it: a link there is a command's to aim, and opens nothing. */
function inWorkspace(path: string, root: string): boolean {
  const at = resolve(path);
  return under(realOf(at), root) || (dirname(at) !== at && inWorkspace(dirname(at), root));
}

/** Each whole path of its arguments, environment and folder outside the workspace, and its program where that is in one of them. */
export function placesNamed(server: McpServerConfig, workspaceRoot: string): NamedPlace[] {
  if (!server.command || server.outside) return [];
  const root = realOf(workspaceRoot);
  const words = [...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {}), ...(server.cwd ? [server.cwd] : [])];
  const place = (word: string): NamedPlace => ({ word, real: realOf(word), there: existsSync(word) });
  const named = [...new Set(words)].filter((word) => isAbsolute(word) && !inWorkspace(word, root)).map(place);
  const program = server.command;
  const swappable = isAbsolute(program) && !named.some((p) => p.word === program) && named.some((p) => under(realOf(dirname(program)), p.real));
  return swappable ? [...named, place(program)] : named;
}

const keyOf = (word: string): string => hash(["place", word]);

/** As they are now, to keep; `was`: those kept already, which stand. */
export const keptPlaces = (places: readonly NamedPlace[], was: KeptPlaces = {}): KeptPlaces => Object.fromEntries(places.map(({ word, real }) => [keyOf(word), was[keyOf(word)] ?? hash(real)]));

/** Those that are there and lead elsewhere than was kept, or that nothing was kept of. */
export const movedPlaces = (places: readonly NamedPlace[], kept: KeptPlaces): NamedPlace[] => places.filter(({ word, real, there }) => there && kept[keyOf(word)] !== hash(real));

/** Those to show where they lead: a name that is a link, or in one. A Mac's own /private is no news. */
export const linkedPlaces = (places: readonly NamedPlace[]): NamedPlace[] => places.filter(({ word, real, there }) => there && real !== resolve(word) && real !== `/private${resolve(word)}`);
