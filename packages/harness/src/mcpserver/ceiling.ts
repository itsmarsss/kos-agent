import { inFolder } from "@kos/shared";

import { givenName } from "../memory/callers.js";

import { allowsTool, type OutsideCaller } from "../kernel/caller.js";

/**
 * What an outside app's work may do in KOS, tool by tool.
 *
 * Every tool is on one of three lists. `NEVER` is the ceiling: no yes, no
 * chat it lands in and no button lifts it, because `ToolRegistry.execute`,
 * which every turn, approval and schedule runs through, refuses it under
 * an app's work. `ASKS` is each held call's own yes from the owner, for
 * that call alone. `UNASKED` runs when the call touches only what that app
 * made or what its key reads anyway. A tool on none of them is on the
 * first: a tool added to KOS later is not an app's until it is put here,
 * and walk.test.ts fails until it is.
 *
 * Names are matched as an allow-list's are: the tool, or its family.
 */

/** Why a family is never an app's, in the words a refused call answers with. */
const NEVER: Readonly<Record<string, string>> = {
  // What would leave KOS's own reach or the owner's devices in an app's hands.
  "chats.handoff": "work is not handed on from an outside app's",
  computer: "the owner's computer is not an outside app's to use",
  chrome: "the owner's Chrome is not an outside app's to use",
  secrets: "secrets are the owner's",
  // A yes to one call would let later ones by.
  "browser.grant": "a browsing grant covers steps no one was asked about",
  // Work that outlives the call as KOS's own, with nothing on it to say whose words it runs.
  "blobs.create": "a blob runs as KOS's own",
  "builds.run": "a build writes and runs code as KOS",
  daemons: "a program that keeps running is KOS's own",
  modules: "a module becomes part of KOS",
  "skills.commit": "a skill becomes part of KOS",
  "skills.create": "a skill becomes part of KOS",
  "skills.promote": "a skill becomes part of KOS",
  "skills.run": "a skill opens KOS's whole database",
  "skills.test": "a skill opens KOS's whole database",
  improve: "a suggestion is said to the owner as KOS's own",
  // Said on the server under KOS's name, and the server's own layout.
  discord: "KOS's name on Discord is not an outside app's to speak under",
  // Every chat's work at once, and KOS's own records.
  "kos.log": "KOS's log is the owner's to read",
  "kos.status": "what the owner's other chats are doing is not an outside app's to read",
  "search.semantic": "every chat's words at once are the owner's to search",
  "memory.page": "memory's pages are KOS's own conclusions",
  "memory.import_page": "memory's pages are KOS's own conclusions",
  "memory.pages": "memory's pages are KOS's own conclusions",
  "memory.trace": "memory's record of other chats is KOS's own",
  "memory.observe": "the memory job is KOS's own",
  "memory.review": "the memory job is KOS's own",
};

/** Programs whose reach only the sandbox holds: with none around each run, as in the container, they are never an app's. */
const JAILED: readonly string[] = ["shell.run", "python.run", "tex.pdf"];

const ASKS: readonly string[] = [
  "artifacts",
  "blobs",
  "browser",
  "calendar",
  "chats",
  "connections.calendars",
  "context.recall",
  "cron",
  "export.query",
  "http.fetch",
  "mcp",
  "memory",
  "notify",
  "search",
  "sites",
  "skills.list",
  "skills.use",
  "sql",
  "systems",
  "tasks",
  ...JAILED,
];

const familyOf = <T>(rules: Readonly<Record<string, T>>, tool: string): T | undefined => {
  const name = Object.keys(rules).find((rule) => allowsTool([rule], tool));
  return name === undefined ? undefined : rules[name];
};

/** Which list a tool is on; `unlisted` is refused as `never` is. */
export function standingOf(tool: string): "never" | "asks" | "unasked" | "unlisted" {
  if (familyOf(NEVER, tool) !== undefined) return "never";
  if (Object.hasOwn(UNASKED, tool)) return "unasked";
  return allowsTool(ASKS, tool) ? "asks" : "unlisted";
}

/** Why a call is past what any app's work may do; undefined for one the owner, or the rules below, may let by. */
export function pastCeiling(tool: string, jailed: boolean): string | undefined {
  const never = familyOf(NEVER, tool);
  if (never !== undefined) return `${tool} is refused: an outside app asked for this work, and ${never}. No approval changes that.`;
  if (standingOf(tool) === "unlisted") return `${tool} is refused: an outside app asked for this work, and it is not among the tools KOS lets one use.`;
  if (!jailed && JAILED.includes(tool)) return `${tool} is refused: an outside app asked for this work, and here a program runs with nothing narrower than KOS's own reach around it.`;
  return undefined;
}

/** The tools a turn of an app's is not even shown. */
export const withheldFrom = (tools: readonly string[], jailed: boolean): string[] => tools.filter((tool) => pastCeiling(tool, jailed) !== undefined);

/** A turn in a caller's chat, as far as the rules for running unasked read it. */
export interface OutsideTurn {
  caller: OutsideCaller;
  /** Its key stands and its grant is to act, read as each call is made: otherwise nothing runs. */
  acting: () => boolean;
  /** The connected accounts the owner granted it, by id, read as each call is made. */
  accounts: () => readonly string[];
  /** Every connected account there is, by id. */
  connected: () => readonly string[];
  /** The account a call names (or the default, naming none); undefined when there is no such account. */
  account: (named: string | undefined) => { id: string; label: string } | undefined;
  /** The one folder its turns write unasked, from the workspace root. */
  folder: string;
  /** Where a call's path lands, from the workspace root, through the jail; undefined when the jail refuses it. */
  place: (tool: string, path: string) => string | undefined;
  /** Whether its folder has room for this many bytes at a path in it (folder.ts). */
  room: (path: string, bytes: number) => boolean;
  /** A file's bytes; 0 when there is none. */
  size: (path: string) => number;
  /** Whether a file or an artifact may hold text of a connected account its grant does not cover (Kernel.keptFrom, as its key's own reads ask). */
  kept: (kind: "file" | "artifact", ref: string) => boolean;
  /** Whether a program, a query or a search may read, beside what it names, a thing so kept (holdersRead). */
  mayRead: (tool: string, input: Record<string, unknown>) => boolean;
  /** Whether a schedule is one this caller made. */
  ownsSchedule: (id: number) => boolean;
  /** Why it may make no more schedules, when it has its fill. */
  schedulesFull: () => string | undefined;
}

/** Where every caller's own folder is. */
export const APPS_FOLDER = "scratch/apps";

/** The folder a caller's turns write unasked: named for it and its id, so it is never a later caller's. The name given holds only a-z, 0-9, _ and - (memory/callers.ts), so it is one plain folder. */
export function ownFolder(caller: OutsideCaller): string {
  return `${APPS_FOLDER}/${givenName(caller.name)}-${caller.id}`;
}

/** Why a call is held, when it is; undefined lets it by. */
type Rule = (input: Record<string, unknown>, turn: OutsideTurn, tool: string) => string | undefined;

const PAST = "it reaches past what that app made";

const open: Rule = () => undefined;

/** Every path the call names lands in the caller's own folder. */
const inOwnFolder = (...keys: string[]): Rule => (input, turn, tool) => {
  const lands = keys.map((key) => (typeof input[key] === "string" ? turn.place(tool, input[key] as string) : undefined));
  return lands.every((path) => path !== undefined && inFolder(path, turn.folder)) ? undefined : `it changes a file outside ${turn.folder}, its own folder`;
};

/** There is room for what the call writes there. */
const withRoom = (key: string, bytes: (input: Record<string, unknown>, size: (key: string) => number) => number): Rule => (input, turn, tool) => {
  const at = (named: string): string | undefined => (typeof input[named] === "string" ? turn.place(tool, input[named] as string) : undefined);
  const path = at(key);
  const size = (named: string): number => turn.size(at(named) ?? "");
  return path === undefined || turn.room(path, bytes(input, size)) ? undefined : `${turn.folder}, its own folder, holds all it may without asking`;
};

const bytesOf = (text: unknown): number => (typeof text === "string" ? Buffer.byteLength(text) : 0);

const KEPT = "it reads what holds text of a connected account you have not granted it";

/** The file the call reads holds nothing its key would not be given. */
const readableFile = (key: string): Rule => (input, turn, tool) => {
  const path = typeof input[key] === "string" ? turn.place(tool, input[key] as string) : undefined;
  // One the jail refuses is not read: the tool says so itself.
  return path !== undefined && turn.kept("file", path) ? KEPT : undefined;
};

const readableArtifact: Rule = (input, turn) => (typeof input.id === "string" && turn.kept("artifact", input.id) ? KEPT : undefined);

/** Each rule in turn: the first that holds the call says why. */
const all = (...rules: Rule[]): Rule => (input, turn, tool) => {
  for (const rule of rules) {
    const why = rule(input, turn, tool);
    if (why !== undefined) return why;
  }
  return undefined;
};

const ownSchedule: Rule = (input, turn) => (typeof input.id === "number" && turn.ownsSchedule(input.id) ? undefined : "it is not a schedule that app made");

const grantedAccount: Rule = (input, turn) => {
  // No such account: the tool says so itself, and reads nothing.
  const account = turn.account(typeof input.account === "string" && input.account.trim() ? input.account.trim() : undefined);
  return !account || turn.accounts().includes(account.id) ? undefined : `you have not granted it the account "${account.label}"`;
};

/**
 * What runs unasked, each held to its rule. A listed call is still judged
 * by KOS's own rules after this: a tool that asks in a tainted turn, as
 * cron.schedule does, asks here too.
 */
const UNASKED: Readonly<Record<string, Rule>> = {
  // What its key reads anyway (reads.ts), and no more of it, through the tools' own fences.
  "files.read": readableFile("path"),
  "files.ls": open,
  "cron.list": open,
  "artifacts.list": open,
  "artifacts.get": readableArtifact,
  "artifacts.files": readableArtifact,
  "artifacts.guide": open,
  "systems.project_list": open,
  // Its own folder.
  "files.write": all(inOwnFolder("path"), withRoom("path", (input) => bytesOf(input.content))),
  "files.edit": all(inOwnFolder("path"), withRoom("path", (input, size) => size("path") + bytesOf(input.replace))),
  "files.mkdir": all(inOwnFolder("path"), withRoom("path", () => 0)),
  "files.cp": all(inOwnFolder("to"), readableFile("from"), withRoom("to", (_input, size) => size("from"))),
  "files.mv": inOwnFolder("from", "to"),
  "files.rm": inOwnFolder("path"),
  // Its own schedules, as many as its grant allows.
  "cron.schedule": (_input, turn) => turn.schedulesFull(),
  "cron.remove": ownSchedule,
  "cron.run": ownSchedule,
  // The accounts the owner granted it. The list names every account, so it is open only when all of them are granted.
  "connections.accounts": (_input, turn) => (turn.connected().every((id) => turn.accounts().includes(id)) ? undefined : "you have not granted it every connected account"),
  "connections.mail_search": grantedAccount,
  "connections.mail_read": grantedAccount,
  "connections.files_search": grantedAccount,
  "connections.file_read": grantedAccount,
};

/** Why a call of a caller's turn is the owner's to decide, in the words its card says; undefined when it runs unasked. */
export function outsideHold(turn: OutsideTurn, tool: string, input: Record<string, unknown>): string | undefined {
  const rule = Object.hasOwn(UNASKED, tool) ? UNASKED[tool] : undefined;
  const why = !turn.acting() ? "it may no longer act" : rule ? rule(input, turn, tool) : turn.mayRead(tool, input) ? `${PAST}, and may read what holds text of a connected account you have not granted it` : PAST;
  return why === undefined ? undefined : `${turn.caller.name}, an outside app, asked for this, and ${why}`;
}
