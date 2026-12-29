import { existsSync } from "node:fs";

import { placePath, summarizeAction, usesSecret, type AskBar } from "@kos/shared";

import { cardOf, viewOf, type ToolRequest } from "../channels/askview.js";
import { HOST_KEYS } from "../channels/hostkeys.js";
import { approvalExpiry, type PendingAction } from "../ops/approvals.js";
import { barOf, namesAPayment, paysInWords } from "../risk/beyondauto.js";
import { caller } from "./caller.js";
import { detachedAs } from "./decisions.js";
import type { Kernel } from "./kernel.js";

/**
 * A held action as every surface asks about it: who asks, where its paths
 * land, what its ids are called, what bars a key, whether a turn still waits
 * on it and when it lapses. Read from the kernel once, here, so no surface
 * is told less of an ask than another.
 */

/** Stored arguments as their object, or nothing to read when they are not JSON. */
function parsedArgs(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Why an ask is decided only by its button, or null for one a key may
 * decide (risk/beyondauto.ts, `barOf`, an allow-list): the asking turn's
 * own judgment kept on the ask, joined with the tool's rules read again now
 * (outside the turn, so a second look and never the only one). A tool KOS
 * does not know, or one whose rules cannot be read here, is barred, and so
 * is one whose card says a payment or an amount anywhere the owner reads.
 */
export function barredFor(kernel: Kernel, a: PendingAction): AskBar | null {
  const judged = judgedFor(kernel, a);
  // One a key or a press away from the card may decide is read as the card reads, too.
  if (judged && !judged.plain) return judged;
  if (judged && kernel.approvals.stoppedBefore(a)) return { reason: "was stopped before by how a yes off its card is held", category: "sends" };
  return cardNamesAPayment(requestOf(kernel, a, false)) ? namesAPayment(a.tool) : judged;
}

/**
 * Why a yes given off the card (a row, a menu, a notification) is not taken,
 * judged as it is given, or null where one is: nothing bars the ask, or it is
 * a plain command the asking chat's Auto would have run, and a few lines hold
 * all of it (`whole`), so the surface could draw what it was given for.
 */
export function cardOnly(kernel: Kernel, a: PendingAction): string | null {
  const bar = barredFor(kernel, a);
  if (bar !== null && bar.plain !== true) return bar.reason;
  return cardOf({ ...requestOf(kernel, a, false), barred: bar }).whole ? null : "only the card shows the whole ask";
}

/** Whether what the card says, and not only what the call holds, names a payment: its title, its reason, a place's own name. */
export function cardNamesAPayment(req: ToolRequest): boolean {
  const view = viewOf(req);
  const args = req.args ?? {};
  return paysInWords([typeof args === "string" ? args : JSON.stringify(args), view.title, summarizeAction(req.tool, args, req.names, req.where, HOST_KEYS, req.targets), req.reason ?? undefined, view.notice, view.detail, view.always]);
}

function judgedFor(kernel: Kernel, a: PendingAction): AskBar | null {
  const parsed = parsedArgs(a.args);
  const input = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  const place = landingOf(kernel, a, input);
  const facts = {
    judged: a.assessed,
    ...(a.beyondAuto ? { asked: a.reason ?? "" } : {}),
    secret: a.secret !== null,
    tainted: a.heldByTaint || (a.taint?.length ?? 0) > 0,
    ...(place ? { place } : {}),
    ...(a.againOf !== null ? { again: true } : {}),
  };
  if (!kernel.registry.has(a.tool)) return barOf(a.tool, input, facts) ?? { reason: "a tool KOS does not know now", category: "unknown" };
  let beyond: string | undefined;
  try {
    // In the asking chat, as its turn was judged: a command's files are looked for in its folder.
    const judge = (): string | undefined => kernel.registry.classify(a.tool, input).beyondAuto;
    beyond = a.conversationId ? caller.run(a.conversationId, judge) : judge();
  } catch {
    return { reason: "its rules could not be read for this ask", category: "unknown" };
  }
  return barOf(a.tool, input, { ...facts, beyond });
}

/**
 * Where a file call lands, read now from the asking chat's own folder: in
 * it or not (the workspace root's chat has none of its own), and whether
 * something is there already. A path that cannot be read is taken as there.
 */
function landingOf(kernel: Kernel, a: PendingAction, input: Record<string, unknown>): { inHome: boolean; exists: boolean } | undefined {
  if (!a.tool.startsWith("files.") || typeof input["path"] !== "string") return undefined;
  const home = kernel.fileHome(a.conversationId ?? undefined);
  const placed = placePath(home, input["path"], kernel.workspace.root);
  const inHome = home.folder !== "" && !placed.outside && !placed.path.split("/").includes("..");
  let exists = true;
  try {
    exists = existsSync(kernel.workspace.resolve(placed.path));
  } catch {
    exists = true;
  }
  return { inHome, exists };
}

/** `pictured` false leaves its picture unread, for a list that shows none. */
export function approvalRequest(kernel: Kernel, action: PendingAction, pictured = true): ToolRequest & { barred: AskBar | null; expiresAt: number } {
  return { ...requestOf(kernel, action, pictured), barred: barredFor(kernel, action) };
}

function requestOf(kernel: Kernel, action: PendingAction, pictured: boolean): ToolRequest & { expiresAt: number } {
  const picture = pictured && action.picture ? kernel.approvals.pictureOf(action.id) : undefined;
  const asker = kernel.askerOf(action.conversationId);
  const detached = detachedAs(action, kernel.registry.detached(action.tool));
  const againAt = action.againOf !== null ? kernel.approvals.firstAskedAt(action.id) : undefined;
  return {
    ...(againAt !== undefined ? { againAt, timeZone: kernel.profile.timezone } : {}),
    id: String(action.id),
    text: `Approve ${action.tool}?`,
    tool: action.tool,
    args: action.args,
    reason: action.reason,
    expiresAt: approvalExpiry(action, kernel.behaviour(), kernel.approvals.isAwaited(action.id)),
    // The card names what the ids are: #leetcode, not 1234567890123456789.
    names: (kind: string, id: string) => kernel.labelFor(kind, id),
    where: kernel.actionHome(action.conversationId),
    ...(picture ? { picture } : {}),
    ...(action.why ? { why: action.why } : {}),
    ...(asker ? { asker } : {}),
    ...(action.rule ? { rule: action.rule } : {}),
    ...(action.yours ? { yours: true } : {}),
    ...(usesSecret(action.tool, parsedArgs(action.args)) ? { asksAlways: true } : {}),
    ...(action.secret ? { secret: action.secret } : {}),
    ...(action.beyondAuto ? { beyondAuto: true } : {}),
    ...(action.fullAccess ? { fullAccess: true } : {}),
    ...(detached ? { detached } : {}),
    ...(action.taint ? { taint: action.taint } : {}),
    ...(action.heldByTaint ? { heldByTaint: true } : {}),
    ...(action.targets ? { targets: action.targets } : {}),
  };
}
