import { askView, askWhole, bothKeyboards, usesSecret, type AskAnswer, type AskBar, type AskBarCategory, type AskCardWire, type AskView, type Must } from "@kos/shared";

import { HOST_KEYS } from "./hostkeys.js";
import type { ApprovalRequest } from "./types.js";

/**
 * An ask laid out for the surfaces that ask for a yes: the one reading of an
 * ApprovalRequest, so the dashboard, a device's card, Discord and a text say
 * the same place, the same folder and the same warnings of the same ask.
 */

export type ToolRequest = ApprovalRequest & { tool: string };

/** `plain` for a surface that draws no blocks: they come as steps, under a title that says all it can. */
export function viewOf(req: ToolRequest, plain = false): AskView {
  return askView({
    tool: req.tool,
    args: req.args ?? {},
    ...(req.reason !== undefined ? { reason: req.reason } : {}),
    ...(req.rule ? { rule: req.rule } : {}),
    ...(req.yours ? { yours: true } : {}),
    ...(req.asksAlways !== undefined ? { asksAlways: req.asksAlways } : {}),
    ...(req.secret ? { secret: req.secret } : {}),
    ...(req.beyondAuto ? { beyondAuto: true } : {}),
    ...(req.fullAccess ? { fullAccess: true } : {}),
    ...(req.detached ? { detached: req.detached } : {}),
    ...(req.againAt !== undefined ? { againAt: req.againAt, ...(req.timeZone ? { timeZone: req.timeZone } : {}) } : {}),
    ...(req.taint ? { taint: req.taint } : {}),
    ...(req.heldByTaint ? { heldByTaint: true } : {}),
    ...(req.targets ? { targets: req.targets } : {}),
    ...(req.names ? { names: req.names } : {}),
    ...(req.where ? { where: req.where } : {}),
    ...(plain ? { plain } : {}),
    platform: HOST_KEYS,
  });
}

/** What a bar warns of, by its kind. The kinds not here warn of nothing: their reason stands alone, quietly. */
const BAR_WORDS: Readonly<Partial<Record<AskBarCategory, string>>> = {
  secret: "It places a secret or shows your private data",
  money: "It may spend money",
  deletes: "It deletes or cancels something",
  sends: "It sends or publishes something others see",
  permanent: "It changes something for good",
  access: "It changes who may see something",
};

/** The reasons that say no more than their kind's words do. */
const SAYS_ONLY_ITS_KIND: ReadonlySet<string> = new Set(["places a secret or shows your private data", "may spend money", "may send or publish something others see"]);

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The bar an ask is drawn with: the host's judgment, else a secret's where the ask itself says it places one. */
function barShown(req: ToolRequest): AskBar | undefined {
  if (req.barred) return req.barred;
  return req.secret || (req.asksAlways ?? usesSecret(req.tool, req.args ?? {})) ? { reason: "places a secret or shows your private data", category: "secret" } : undefined;
}

/**
 * What a yes to it must weigh, as one line, for every surface that asks: a
 * warning where something is deleted, sent, paid or the like. Else its
 * reason, quietly, and only for an ask that says no reason of its own.
 */
export function barLineOf(req: ToolRequest, view: AskView): { text: string; tone: "warn" | "quiet" } | undefined {
  const bar = barShown(req);
  if (!bar) return undefined;
  const words = BAR_WORDS[bar.category];
  if (words) return { text: SAYS_ONLY_ITS_KIND.has(bar.reason) ? `${words}.` : `${words}: ${bar.reason}.`, tone: "warn" };
  return bar.plain || whyOf(view) ? undefined : { text: `${upperFirst(bar.reason)}.`, tone: "quiet" };
}

/** Why it asks, as its card says it. */
const whyOf = (view: AskView): string | undefined => view.notice ?? view.risk;

/**
 * Why it asks under a line that warns: one reason is enough, so what kind of
 * call it is goes ("A command that may write"), and how far it reaches stays.
 */
function besideWarning(why: string): string | undefined {
  const reach = why.indexOf(", ");
  return reach < 0 ? undefined : upperFirst(why.slice(reach + 2));
}

/**
 * The lines that must be on screen before a yes, in the order to draw them:
 * what it must weigh, why it asks, what a secret's place warns of, what was
 * read first, what becomes of a yes nobody waits on and what an Always
 * keeps. A test holds every warning of an AskView to this list.
 */
function mustOf(req: ToolRequest, view: AskView, keeps: string | undefined): Must[] {
  const barLine = barLineOf(req, view);
  const given = whyOf(view);
  const why = given && barLine && !view.warns ? besideWarning(given) : given;
  const warnings = [...(view.secret?.warnings ?? []), ...(view.secret?.origin?.includes("xn--") ? ["The address is spelled in look-alike letters (punycode)."] : [])];
  return [
    ...(barLine ? [{ id: "bar", role: "weigh", ...barLine } as const] : []),
    ...warnings.map((text, i): Must => ({ id: `warn:${i}`, role: "weigh", tone: "warn", text })),
    ...(why ? [{ id: "notice", role: "why", tone: view.warns ? "warn" : "quiet", text: why } as const] : []),
    ...(view.after ? [{ id: "after", role: "after", tone: "warn", text: view.after } as const] : []),
    ...(view.detached ? [{ id: "detached", role: "detached", tone: "warn", text: view.detached } as const] : []),
    ...(view.always && keeps ? [{ id: "scope", role: "scope", tone: "quiet", text: keeps } as const] : []),
  ];
}

function answerOf(tool: string, view: AskView): AskAnswer {
  if (tool === "browser.handoff") return { kind: "done", yes: "Done", no: "Can't", remember: false };
  if (tool === "secrets.request") return { kind: "add-secret", yes: "Add it", no: "Not now", remember: false };
  return { kind: "decide", yes: "Approve", no: "Deny", remember: view.always !== undefined };
}

/** Why a key does not approve it, as the owner is told on pressing one. */
function buttonNote(tool: string): string {
  return tool === "browser.handoff" ? "Press Done once you have done it." : "Press Approve to approve.";
}

/**
 * The card every surface that draws one is sent: the ask laid out, its keys
 * as both keyboards have them, and what must be read before a yes. `barred`
 * is passed on only where the host judged it, so a surface told nothing
 * lets no key approve.
 */
export function cardOf(req: ToolRequest, plain = false): AskView & AskCardWire {
  const view = viewOf(req, plain);
  const whole = askWhole(view, req.args, req.barred, req.where);
  // What an Always keeps goes as its line, not twice.
  const { alwaysKeeps, ...laid } = view;
  const must = mustOf(req, view, alwaysKeeps);
  const why = whyOf(view);
  return {
    ...laid,
    // A reason left out for the line that warns is under Details.
    ...(why && !view.detail && !must.some((line) => line.text === why) ? { detail: why } : {}),
    ...(view.steps ? { steps: bothKeyboards(view.steps, req.tool, req.args ?? {}, req.targets) } : {}),
    must,
    ...(req.barred !== undefined ? { barred: req.barred } : {}),
    ...(req.barred ? { buttonNote: buttonNote(req.tool) } : {}),
    answer: answerOf(req.tool, view),
    ...(whole ? { whole } : {}),
    // An app from before `whole` draws an ask cut in its rows and menus: it opens every one before a yes.
    openFirst: true,
  };
}
