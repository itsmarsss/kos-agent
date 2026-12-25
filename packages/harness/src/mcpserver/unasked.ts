import { inFolder } from "@kos/shared";

import type { OutsideCaller } from "../kernel/caller.js";

/**
 * What a turn in another program's chat does without asking the owner.
 *
 * Deny by default. A call runs unasked only when its tool is listed here
 * and the call touches nothing but what that caller made or what its key
 * reads anyway: the workspace's files and artifacts, the schedule list,
 * the projects; files in its own folder; the schedules it made; a
 * connected account the owner granted it. Every other call, of any tool,
 * whatever that tool's own tier, is the owner's to decide in the Inbox,
 * and no saved yes covers it. A tool added to KOS later is asked about
 * until it is listed here.
 *
 * A listed call is still judged by KOS's own rules after this: a tool that
 * asks in a tainted turn asks here too.
 */

/** A turn in a caller's chat, as far as this rule reads it. */
export interface OutsideTurn {
  caller: OutsideCaller;
  /** Its key stands and its grant is to act: otherwise nothing runs unasked. */
  acting: boolean;
  /** The connected accounts the owner granted it, by id. */
  accounts: readonly string[];
  /** Every connected account there is, by id. */
  connected: () => readonly string[];
  /** The account a call names (or the default, naming none); undefined when there is no such account. */
  account: (named: string | undefined) => { id: string; label: string } | undefined;
  /** The one folder its turns write unasked, from the workspace root. */
  folder: string;
  /** Where a call's path lands, from the workspace root, through the jail; undefined when the jail refuses it. */
  place: (tool: string, path: string) => string | undefined;
  /** Whether a schedule is one this caller made. */
  ownsSchedule: (id: number) => boolean;
  /** Why it may make no more schedules, when it has its fill. */
  schedulesFull: () => string | undefined;
}

/** Where every caller's own folder is. */
export const APPS_FOLDER = "scratch/apps";

/** The folder a caller's turns write unasked: named for it and its id, so it is never a later caller's. A name holds only a-z, 0-9, _ and - (memory/callers.ts), so it is one plain folder. */
export function ownFolder(caller: OutsideCaller): string {
  return `${APPS_FOLDER}/${caller.name}-${caller.id}`;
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

const ownSchedule: Rule = (input, turn) => (typeof input.id === "number" && turn.ownsSchedule(input.id) ? undefined : "it is not a schedule that app made");

const grantedAccount: Rule = (input, turn) => {
  // No such account: the tool says so itself, and reads nothing.
  const account = turn.account(typeof input.account === "string" && input.account.trim() ? input.account.trim() : undefined);
  return !account || turn.accounts.includes(account.id) ? undefined : `you have not granted it the account "${account.label}"`;
};

const UNASKED: Readonly<Record<string, Rule>> = {
  // What its key reads anyway (reads.ts), through the tools' own fences.
  "files.read": open,
  "files.ls": open,
  "files.list": open,
  "cron.list": open,
  "artifacts.list": open,
  "artifacts.get": open,
  "artifacts.files": open,
  "artifacts.guide": open,
  "systems.project_list": open,
  // Its own folder.
  "files.write": inOwnFolder("path"),
  "files.edit": inOwnFolder("path"),
  "files.mkdir": inOwnFolder("path"),
  "files.cp": inOwnFolder("to"),
  "files.mv": inOwnFolder("from", "to"),
  "files.rm": inOwnFolder("path"),
  // Its own schedules, as many as its grant allows.
  "cron.schedule": (_input, turn) => turn.schedulesFull(),
  "cron.remove": ownSchedule,
  "cron.run": ownSchedule,
  // The accounts the owner granted it. The list names every account, so it is open only when all of them are granted.
  "connections.accounts": (_input, turn) => (turn.connected().every((id) => turn.accounts.includes(id)) ? undefined : "you have not granted it every connected account"),
  "connections.mail_search": grantedAccount,
  "connections.mail_read": grantedAccount,
  "connections.files_search": grantedAccount,
  "connections.file_read": grantedAccount,
};

/** Why a call of a caller's turn is the owner's to decide, in the words its card says; undefined when it runs unasked. */
export function outsideHold(turn: OutsideTurn, tool: string, input: Record<string, unknown>): string | undefined {
  const why = !turn.acting ? "its key no longer lets it act" : UNASKED[tool] ? UNASKED[tool](input, turn, tool) : PAST;
  return why === undefined ? undefined : `${turn.caller.name}, an outside app, asked for this, and ${why}`;
}
