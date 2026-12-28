import { existsSync } from "node:fs";
import { delimiter, dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { childEnv, findProgram } from "../sandbox/env.js";
import { realOf } from "../secrets/vault.js";
import type { McpServerConfig } from "./mcp.js";
import type { ServerPlaces } from "./mcpfolder.js";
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

/** The program its command starts, whole: by its path or the PATH it is given, a relative one of either from the folder it starts in, KOS's own (`folder`) where it names none. */
export function programOf(server: McpServerConfig, workspaceRoot: string, folder: string): string | undefined {
  const command = server.command!;
  const from = server.cwd ? resolve(realOf(workspaceRoot), server.cwd) : folder;
  if (command.includes("/")) return resolve(from, command);
  const path = server.env?.["PATH"] ?? childEnv({ home: workspaceRoot }).PATH!;
  return findProgram(command, path.split(delimiter).filter(Boolean).map((dir) => resolve(from, dir)).join(delimiter));
}

/** Each whole path of its arguments, environment and folder outside the workspace, and its program where that is in one of them, in the workspace or in the server's own folders: where a server may write, it may put a link in its place. */
export function placesNamed(server: McpServerConfig, workspaceRoot: string, places: ServerPlaces): NamedPlace[] {
  if (!server.command || server.outside) return [];
  const root = realOf(workspaceRoot);
  const words = [...(server.args ?? []).map((word) => word.replace(/^--?[\w-]+=/, "")), ...Object.values(server.env ?? {}), ...(server.cwd ? [server.cwd] : [])];
  const place = (word: string): NamedPlace => ({ word, real: realOf(word), there: existsSync(word) });
  const named = [...new Set(words)].filter((word) => isAbsolute(word) && !inWorkspace(word, root)).map(place);
  const program = programOf(server, workspaceRoot, places.folder);
  if (program === undefined || named.some((p) => p.word === program)) return named;
  const writable = [...named.map((p) => p.real), ...[places.folder, places.home, places.tmp].map(realOf)];
  const at = realOf(dirname(program));
  return inWorkspace(program, root) || writable.some((path) => under(program, path) || under(at, path)) ? [...named, place(program)] : named;
}

const keyOf = (word: string): string => hash(["place", word]);

/** As they are now, to keep; `was`: those kept already, which stand. */
export const keptPlaces = (places: readonly NamedPlace[], was: KeptPlaces = {}): KeptPlaces => Object.fromEntries(places.map(({ word, real }) => [keyOf(word), was[keyOf(word)] ?? hash(real)]));

/** As they are now, of an entry approved before KOS kept them: the owner never saw where a link of it leads, so what is kept of one is no place, and it asks. */
export function firstPlaces(places: readonly NamedPlace[]): KeptPlaces {
  const linked = linkedPlaces(places);
  return { ...keptPlaces(places), ...Object.fromEntries(linked.map(({ word }) => [keyOf(word), ""])) };
}

/** Those that are there and lead elsewhere than was kept, or that nothing was kept of. */
export const movedPlaces = (places: readonly NamedPlace[], kept: KeptPlaces): NamedPlace[] => places.filter(({ word, real, there }) => there && kept[keyOf(word)] !== hash(real));

/** Those to show where they lead: a name that is a link, or in one. A Mac's own /private is no news. */
export const linkedPlaces = (places: readonly NamedPlace[]): NamedPlace[] => places.filter(({ word, real }) => real !== resolve(word) && real !== `/private${resolve(word)}`);
