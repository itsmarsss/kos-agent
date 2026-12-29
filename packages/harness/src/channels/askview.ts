import { askView, askWhole, bothKeyboards, usesSecret, type AskAnswer, type AskBar, type AskBarCategory, type AskCardWire, type AskView, type Must } from "@kos/shared";

import { barSaid } from "../risk/beyondauto.js";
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

/** The reasons that say their kind themselves: they stand without its words. */
const SAYS_ITS_KIND = /^(?:may write|moves away) |, outside the workspace/;

/** The reasons that say no more than their kind's words do. */
const SAYS_ONLY_ITS_KIND: ReadonlySet<string> = new Set(["places a secret or shows your private data", "may spend money", "may send or publish something others see"]);

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string): string => `${upperFirst(s)}.`;

/** The bar an ask is drawn with: the host's judgment, else a secret's where the ask itself says it places one. */
function barShown(req: ToolRequest): AskBar | undefined {
  if (req.barred) return req.barred;
  return req.secret || (req.asksAlways ?? usesSecret(req.tool, req.args ?? {})) ? { reason: "places a secret or shows your private data", category: "secret" } : undefined;
}

/**
 * What a yes to it must weigh, as one line, for every surface that asks: a
 * warning where something is deleted, sent, paid or the like. Else what KOS
 * found of it, quietly, where that says more than the ask's own reason.
 */
export function barLineOf(req: ToolRequest, view: AskView): { text: string; tone: "warn" | "quiet" } | undefined {
  const bar = barShown(req);
  if (!bar) return undefined;
  const words = BAR_WORDS[bar.category];
  const said = barSaid(bar);
  if (words) return { text: SAYS_ONLY_ITS_KIND.has(bar.reason) ? `${words}.` : SAYS_ITS_KIND.test(said.words) ? sentence(said.words) : `${words}: ${said.words}.`, tone: "warn" };
  const why = whyOf(view);
  if (why ? view.warns || !said.tells || !GENERAL.test(why) : bar.plain) return undefined;
  return { text: sentence(said.words), tone: "quiet" };
}

/** Why it asks, as its card says it. */
const whyOf = (view: AskView): string | undefined => view.notice ?? view.risk;

/** A reason that says only what kind of call it is; how far it reaches may follow it. */
const GENERAL = /^an? (?:command|script) that may write(?:, |\.?$)/i;

/** Whether a card's lines say this in KOS's own words: what they quote (a path, a button's name) is the call's, and says nothing for KOS. */
function says(lines: string, what: string): boolean {
  const [text, sought] = [lines.toLowerCase(), what.replace(/\.$/, "").toLowerCase()];
  for (let at = text.indexOf(sought); at >= 0; at = text.indexOf(sought, at + 1)) {
    const before = text.slice(0, at);
    if (before.lastIndexOf("“") <= before.lastIndexOf("”")) return true;
  }
  return false;
}

/**
 * Why it asks beside the bar's line: one reason is enough, so one that says
 * only its kind goes, how far it reaches stays, and any other stays whole
 * unless the bar has its words.
 */
function besideBar(why: string, bar: string): string | undefined {
  const rest = why.replace(GENERAL, "");
  return rest && !says(bar, rest) ? upperFirst(rest) : undefined;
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
  const why = given && barLine && !view.warns ? besideBar(given, `${barLine.text}\n${barShown(req)?.reason}`) : given;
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
  // A reason no line says is under Details: the ask's own, or what KOS found.
  const found = req.barred && barSaid(req.barred);
  const lines = [...must.map((line) => line.text), ...(must.some((line) => line.id === "bar") && req.barred ? [req.barred.reason] : [])].join("\n");
  const unsaid = [whyOf(view), found?.tells ? sentence(found.words) : undefined].filter((s): s is string => s !== undefined && !says(lines, s));
  const detail = [...new Set([...(view.detail ? [view.detail] : []), ...unsaid])].join(" ");
  return {
    ...laid,
    ...(detail ? { detail } : {}),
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
