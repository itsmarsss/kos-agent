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

/** What a bar means to the owner, by its kind. */
const BAR_WORDS: Readonly<Record<AskBarCategory, string>> = {
  secret: "It places a secret or shows your private data",
  money: "It may spend money",
  deletes: "It deletes or cancels something",
  sends: "It sends or publishes something others see",
  permanent: "It changes something for good",
  access: "It changes who may see something",
  other: "KOS never lets it run on its own",
  unknown: "KOS cannot say what it touches",
};

/** The reasons that say no more than their kind's words do. */
const SAYS_ONLY_ITS_KIND: ReadonlySet<string> = new Set(["places a secret or shows your private data", "may spend money", "may send or publish something others see"]);

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The bar an ask is drawn with: the host's judgment, else a secret's where the ask itself says it places one. */
function barShown(req: ToolRequest): AskBar | undefined {
  if (req.barred) return req.barred;
  return req.secret || (req.asksAlways ?? usesSecret(req.tool, req.args ?? {})) ? { reason: "places a secret or shows your private data", category: "secret" } : undefined;
}

/** What a yes to it must weigh, as one line, for every surface that asks; a warning unless the host only cannot tell. */
export function barLineOf(req: ToolRequest): { text: string; tone: "warn" | "quiet" } | undefined {
  const bar = barShown(req);
  if (!bar) return undefined;
  if (bar.plain) return { text: `It ${bar.reason}.`, tone: "quiet" };
  const words = BAR_WORDS[bar.category];
  return { text: SAYS_ONLY_ITS_KIND.has(bar.reason) ? `${words}.` : `${words}: ${bar.reason}.`, tone: bar.category === "other" || bar.category === "unknown" ? "quiet" : "warn" };
}

/**
 * The lines that must be on screen before a yes, in the order to draw them:
 * what it must weigh, why it asks, what a secret's place warns of, what was
 * read first, what becomes of a yes nobody waits on, what an Always keeps
 * and what becomes of it undecided. A test holds every warning of an
 * AskView to this list.
 */
function mustOf(req: ToolRequest, view: AskView, keeps: string | undefined): Must[] {
  const bar = barShown(req);
  const barLine = barLineOf(req);
  const why = view.notice ?? view.risk;
  // The same reason once: the bar says it, with what it means.
  const said = bar !== undefined && why?.replace(/[.]$/, "") === upperFirst(bar.reason);
  const warnings = [...(view.secret?.warnings ?? []), ...(view.secret?.origin?.includes("xn--") ? ["The address is spelled in look-alike letters (punycode)."] : [])];
  return [
    ...(barLine ? [{ id: "bar", role: "weigh", ...barLine } as const] : []),
    ...warnings.map((text, i): Must => ({ id: `warn:${i}`, role: "weigh", tone: "warn", text })),
    ...(why && !(said && !view.warns) ? [{ id: "notice", role: "why", tone: view.warns ? "warn" : "quiet", text: why } as const] : []),
    ...(view.after ? [{ id: "after", role: "after", tone: "warn", text: view.after } as const] : []),
    ...(view.detached ? [{ id: "detached", role: "detached", tone: "warn", text: view.detached } as const] : []),
    ...(view.always && keeps ? [{ id: "scope", role: "scope", tone: "quiet", text: keeps } as const] : []),
    ...(req.expiresAt !== undefined ? [{ id: "lapse", role: "lapse", tone: "quiet", text: "Undecided, it does not run." } as const] : []),
  ];
}

function answerOf(tool: string, view: AskView): AskAnswer {
  if (tool === "browser.handoff") return { kind: "done", yes: "Done", no: "Can't", remember: false };
  if (tool === "secrets.request") return { kind: "add-secret", yes: "Add it", no: "Not now", remember: false };
  return { kind: "decide", yes: "Approve", no: "Deny", remember: view.always !== undefined };
}

/** Why a key does not approve it, as the owner is told on pressing one. */
function buttonNote(tool: string, bar: AskBar): string {
  if (tool === "browser.handoff") return "Say it is done with its button, once you have done it.";
  return `${BAR_WORDS[bar.category]}, so only its button approves it.`;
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
  return {
    ...laid,
    ...(view.steps ? { steps: bothKeyboards(view.steps, req.tool, req.args ?? {}, req.targets) } : {}),
    must: mustOf(req, view, alwaysKeeps),
    ...(req.barred !== undefined ? { barred: req.barred } : {}),
    ...(req.barred ? { buttonNote: buttonNote(req.tool, req.barred) } : {}),
    answer: answerOf(req.tool, view),
    ...(whole ? { whole } : {}),
    // An app from before `whole` draws an ask cut in its rows and menus: it opens every one before a yes.
    openFirst: true,
  };
}
