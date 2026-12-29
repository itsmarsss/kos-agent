import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { actionSteps, askIsCut, askMustOpen, BROWSE_GRANT_TOOL, detailLines, secretFieldWords, keylessArgs, READ_WHOLE_MAX, summarizeAction, usesSecret, type AskBlock, type AskView, type StepLine } from "@kos/shared";

import { barLineOf, viewOf } from "./askview.js";
import { cut, discordTime, noPreviews, reachableUrl, splitSummary } from "./discordtext.js";
import { HOST_KEYS } from "./hostkeys.js";
import { literal } from "./mentions.js";
import { offersAlways } from "./offers.js";
import type { ApprovalOutcome, ApprovalRequest } from "./types.js";

/**
 * An approval as Discord shows it, from the view every surface draws
 * (askView): what the call acts on, KOS's words for it, where, each step,
 * why it asks, and when it lapses. Plain message text, not an embed: an
 * embed's title renders no inline code and its fields cannot hold a
 * numbered list of keys.
 */

export const APPROVE_PREFIX = "kos:approve:";
export const DENY_PREFIX = "kos:deny:";
/** Approve and remember: stop asking for this shape of call. */
export const ALWAYS_PREFIX = "kos:always:";

const CODE_FENCE = "```";
const CODE_MAX = 600;
const DETAIL_MAX = 160;
/** The longest what stands under a list of steps may run. */
const OTHERS_MAX = 600;
/** How much of what the agent said before asking the card quotes. */
const WHY_MAX = 300;
/** A step's line past this is cut, and the whole call rides in call.json. */
const STEP_MAX = 300;
/** The longest an approval card's text may run: Discord takes 2,000 characters, and the line saying where it came from comes after. */
const CARD_MAX = 1900;
/** The longest the words of an ask with no tool may. */
const TEXT_MAX = 1000;
/** The longest its title may, and each line KOS adds to it: together with the small print they leave a card room for the act. */
const HEAD_MAX = 300;
const LINE_MAX = 140;
/** The longest what a browsing grant never covers may run: KOS's own words, drawn whole. */
const NOTICE_MAX = 800;
/** The file every step rides in when a card cannot hold them all. */
const STEPS_FILE = "steps.txt";
/** Where the whole call goes when the card cannot show all of it. */
const ARGS_FILE = "call.json";
/** What an ask's own words are attached as, where a card cuts them. */
const TEXT_FILE = "ask.txt";

/** An approval card: its text, the call as files when the text cannot hold it, and whether it places a secret. */
export interface ApprovalCard {
  content: string;
  files?: { attachment: Buffer; name: string }[];
  /** A script that must be read is not whole here, or is too long for a chat: no Approve. */
  unread?: true;
  /** It places a secret: decided only on the dashboard or a paired device, so it offers no Approve here. */
  secret?: boolean;
}

/** Whether an ask places a secret, which no chat surface may approve. */
export function placesSecret(req: ApprovalRequest): boolean {
  return req.secret !== undefined || (req.tool !== undefined && usesSecret(req.tool, req.args ?? {}));
}

/** The model's words, all of it, made literal: a masked link or a mention in them reads as written and does nothing. */
const words = (text: string, max = WHY_MAX): string => cut(literal(text.trim().replace(/\s*\n+\s*/g, " ").slice(0, 2 * max)), max);

/** One of KOS's own lines about an ask, made literal and kept to a line's length, on one line. */
const line = (text: string): string => cut(literal(text.replace(/\n/g, " · ")), LINE_MAX);

/** A step as a line of the numbered list: its words literal, each key as inline code. */
function stepLine(line: StepLine): string {
  return line.map((p) => ("key" in p ? `\`${p.key.replace(/`/g, "'")}\`` : literal(p.text))).join("");
}

/** The plain step, for steps.txt. */
const plainStep = (line: StepLine): string => line.map((p) => ("key" in p ? p.key : p.text)).join("");

/**
 * The ask's reason when it says where, and the place line does not: "on
 * shop.example" for a browser step with no url or rule to read the site from.
 */
function unplaced(reason: string | null | undefined, view: AskView): string | undefined {
  const said = reason?.trim();
  if (!said || view.risk || /^risky tool$/i.test(said)) return undefined;
  return (view.place ?? "").includes(said.replace(/^(on|in) /i, "")) ? undefined : said;
}

/** Parts a card has no room for. */
const partsLeft = (n: number): string => `${n} more part${n === 1 ? "" : "s"} of this ask, whole in ${ARGS_FILE}`;

/** One part of what a yes does: its name and, where it is cut, how much it is and how much is left out, then as much as fits. */
function blockLines(b: AskBlock, max: number): string[] {
  const shown = cut(b.text, max);
  const left = b.text.length - shown.length;
  const head = [literal(b.label), b.hidden, ...(left > 0 ? [b.size, `${left.toLocaleString("en-US")} characters left out where the … is, whole in ${ARGS_FILE}`] : [])].filter(Boolean).join(" · ");
  return [`-# ${head}`, CODE_FENCE, shown.split(CODE_FENCE).join("'''"), CODE_FENCE];
}

/** The call as its file holds it: whole, but for the keys the card hides too. */
function callJson(tool: string, args: string | Record<string, unknown>): string {
  let given: unknown = args;
  try {
    if (typeof args === "string") given = JSON.parse(args);
  } catch {
    // Kept as it came.
  }
  const kept = keylessArgs(tool, given);
  return typeof kept === "string" ? kept : JSON.stringify(kept, null, 2);
}

/** What the card's small print says last: why it asks, what it is, and when it lapses. */
function smallPrint(req: ApprovalRequest, risk: string | undefined, note: string | undefined): string {
  const lapse = req.expiresAt !== undefined ? [`expires ${discordTime(req.expiresAt, "R")}`] : [];
  const parts = [...(risk ? [`⚠ ${line(risk)}`] : []), ...(req.tool ? [cut(req.tool, LINE_MAX)] : []), `#${req.id}`, ...lapse, ...(note ? [line(note)] : [])];
  return `-# ${parts.join(" · ")}`;
}

export function approvalText(req: ApprovalRequest): string {
  return approvalCard(req).content;
}

export function approvalCard(req: ApprovalRequest, options: { dashboardUrl?: string } = {}): ApprovalCard {
  // The sentence the ask belongs to, what KOS was saying when it reached for
  // the tool: under what a yes does, and said to be KOS's.
  const said = req.why?.trim() ? [`-# KOS said before asking: “${words(req.why.replace(/["“”]/g, ""))}”`] : [];
  // Who is asking, in the headline: "Recap needs your OK", not a bare command.
  const who = req.asker ? line(req.asker.name) : undefined;
  if (req.tool === undefined) {
    const small = `-# #${req.id}${req.reason ? ` · ${line(req.reason)}` : ""}${req.expiresAt !== undefined ? ` · expires ${discordTime(req.expiresAt, "R")}` : ""}`;
    const text = cut(req.text, TEXT_MAX);
    const whole = text === req.text;
    return {
      content: noPreviews([`**${who ? `${who} needs your OK` : "Needs your OK"}** · ${text}`, ...(whole ? [] : [`-# Cut where the … is, whole in ${TEXT_FILE}`]), ...said, small].join("\n")),
      ...(whole ? {} : { files: [{ attachment: Buffer.from(`${req.text}\n`, "utf8"), name: TEXT_FILE }] }),
    };
  }
  const tool = req.tool;
  const args = req.args ?? {};
  const view = viewOf({ ...req, tool });
  if (placesSecret(req)) return secretCard(req, view, said, options.dashboardUrl);
  const asks = `**${who ? `${who} needs your OK` : "Needs your OK"}**`;
  // Titled by what the call acts on; a single action's thing goes in a code
  // block under it, where Discord leaves it alone. A run of actions, even one
  // the card titles itself by, is listed as steps, its keys as code.
  const steps = view.steps ?? actionSteps(tool, args, HOST_KEYS, req.targets);
  const { head, body } = steps ? { head: view.title } : splitSummary(view.title);
  const weigh = barLineOf({ ...req, tool }, view);
  const title = cut(literal(head), HEAD_MAX);
  // A title that is cut says so, and the call goes with it whole.
  const headCut = title !== literal(head);
  // Nor is a call too long to lay out drawn whole.
  const partly = headCut || askIsCut(args);
  const lead = [
    // What a yes must weigh comes first, on every surface.
    ...(weigh ? [`${weigh.tone === "warn" ? "⚠" : "-#"} ${line(weigh.text)}`] : []),
    `${asks} · ${title}`,
    ...(headCut ? [`-# This line is cut where the … is, whole in ${ARGS_FILE}`] : []),
    // No yes is taken here for what no card but the dashboard's can show all of.
    ...(askIsCut(args) ? [`-# Too long to approve here. Open it in the dashboard's Inbox, #${req.id}.`] : []),
    ...(!askIsCut(args) && askMustOpen(tool, args) ? [`-# Its script is too long to approve here. Open it on the dashboard or a paired device: the Inbox, #${req.id}.`] : []),
    ...(view.place ? [`-# ${line(view.place)}`] : []),
    // Said before any yes: why it asks though the chat may be in Auto, then what the owner did not write that came first,
    // which may be what suggested this.
    ...(req.heldByTaint && view.notice ? [`⚠ ${line(view.notice)}`] : []),
    // A browsing grant's card says what it never covers, before any yes.
    ...(tool === BROWSE_GRANT_TOOL && view.notice ? [cut(view.warns ? `⚠ ${literal(view.notice)}` : `-# ${literal(view.notice)}`, NOTICE_MAX)] : []),
    ...(view.after ? [`⚠ ${line(view.after)}`] : []),
    // Said before any yes: nobody is waiting on this one's result.
    ...(view.detached ? [`⚠ ${line(view.detached)}`] : []),
  ];
  // KOS's account of it, after what it does and smaller.
  const account = [...(view.said ? [`-# KOS says: “${words(view.said)}”`] : []), ...said];
  // Offered only by the one rule every surface keeps; said why when it is not.
  const note = offersAlways(req) ? undefined : view.alwaysNote;
  const print = smallPrint(req, view.risk, [unplaced(req.reason, view), note].filter(Boolean).join(" · ") || undefined);
  // The first thing to go where a card has no room: it is no part of what a yes does.
  let small = [...account, print].join("\n");
  const json = callJson(tool, args);
  const callFile = { attachment: Buffer.from(`${json}\n`, "utf8"), name: ARGS_FILE };
  const join = (lines: string[]): string => noPreviews(lines.join("\n"));

  if (steps) {
    const lines = steps.map((s, i) => `${i + 1}. ${stepLine(s.length ? s : [{ text: "" }])}`);
    const longest = steps.some((s) => plainStep(s).length > STEP_MAX);
    const shown = lines.map((l) => cut(l, STEP_MAX));
    // What the steps do not hold is under them, as many parts as leave the steps room.
    const parts = view.blocks ?? [];
    let held = parts.length;
    const others = (): string[] => [...parts.slice(0, held).flatMap((b) => blockLines(b, DETAIL_MAX)), ...(held < parts.length ? [`-# ${partsLeft(parts.length - held)}`] : [])];
    while (held > 0 && others().join("\n").length > OTHERS_MAX) held -= 1;
    const text = (n: number, more?: string): string => join([...lead, ...shown.slice(0, n), ...(more ? [`-# ${more}`] : []), ...others(), small]);
    const whole = text(shown.length, longest ? `A step is cut short here; the whole call is in ${ARGS_FILE}` : undefined);
    if (whole.length <= CARD_MAX) return { content: whole, ...(longest || partly || held < parts.length || parts.some((b) => b.text.length > DETAIL_MAX) ? { files: [callFile] } : {}) };
    // More steps than a message holds: as many as fit, and every one of them
    // in a file on the card, so none is approved unseen.
    const more = (n: number): string => `${steps.length - n} more step${steps.length - n === 1 ? "" : "s"}; every one is in ${STEPS_FILE}, the whole call in ${ARGS_FILE}`;
    let n = shown.length;
    const over = (): boolean => text(n, more(n)).length > CARD_MAX;
    while (n > 0 && over()) n -= 1;
    while (held > 0 && over()) held -= 1;
    if (over()) small = print;
    return { content: text(n, more(n)), files: [{ attachment: Buffer.from(`${steps.map(plainStep).join("\n")}\n`, "utf8"), name: STEPS_FILE }, callFile] };
  }

  // A job's fixed post: the post itself, whole, in a block its own backticks cannot close; past the card, the call goes in a file.
  if (view.post) {
    const fence = "`".repeat(Math.max(3, ...[...view.post.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    // Whatever else it is given, where it goes above all, is said beside it.
    const others = (view.blocks ?? []).filter((b) => b.label !== "Post").flatMap((b) => blockLines(b, CODE_MAX));
    const whole = join([...lead, fence, view.post, fence, ...others, small]);
    if (whole.length <= CARD_MAX) return { content: whole, ...(others.some((l) => l.includes(ARGS_FILE)) || partly ? { files: [callFile] } : {}) };
    // Where it goes is still said.
    const rest = (view.blocks ?? []).filter((b) => b.label !== "Post").slice(0, 3).flatMap((b) => blockLines(b, DETAIL_MAX));
    const longer = (): string => join([...lead, `-# The post is longer than a card holds; it is whole in ${ARGS_FILE}`, ...rest, small]);
    if (longer().length > CARD_MAX) small = print;
    while (rest.length && longer().length > CARD_MAX) rest.splice(-4);
    return { content: longer(), files: [callFile] };
  }

  if (view.blocks) {
    const { blocks } = view;
    // One that must be read, and takes a yes here, is never cut.
    const room = (b: AskBlock, max: number): number => (b.mustRead ? Math.max(max, READ_WHOLE_MAX) : max);
    const text = (max: number, n = blocks.length): string => {
      const left = blocks.length - n;
      return join([
        ...lead,
        ...blocks.slice(0, n).flatMap((b) => blockLines(b, room(b, max))),
        ...(left ? [`-# ${partsLeft(left)}`] : []),
        small,
      ]);
    };
    // As much of each as the card holds, then fewer of them; what is left out is counted, and all of it goes in a file.
    const max = [CODE_MAX, CODE_MAX / 2, DETAIL_MAX].find((m) => text(m).length <= CARD_MAX);
    let n = blocks.length;
    // KOS's own account goes before any of what must be read.
    if (max === undefined && blocks.some((b) => b.mustRead)) small = print;
    while (max === undefined && n > 0 && text(DETAIL_MAX, n).length > CARD_MAX) n -= 1;
    if (text(DETAIL_MAX, n).length > CARD_MAX) small = print;
    const content = max === undefined ? text(DETAIL_MAX, n) : text(max);
    const drawn = (b: AskBlock, i: number): boolean => i < n && b.text.length <= room(b, max ?? DETAIL_MAX);
    const whole = !partly && max !== undefined && blocks.every(drawn);
    // Nor is a yes taken here for one longer than every chat has room for, though this card may hold it.
    const unread = askMustOpen(tool, args) || blocks.some((b, i) => b.mustRead && !drawn(b, i));
    return { content, ...(unread ? { unread } : {}), ...(whole ? {} : { files: [callFile] }) };
  }

  // The command itself, or failing that the arguments, in a code block: a
  // `--include=*.ts` that turned italic was a command you could not read
  // back, and an approval you cannot read is not one you can give.
  const details = body ? [body] : detailLines(tool, args, req.names, req.where).slice(1);
  const code = body ? [cut(body, CODE_MAX)] : details.filter((l) => !l.startsWith("…")).slice(0, 3).map((l) => cut(l, DETAIL_MAX));
  // Anything the card leaves out goes with it whole, in a file: no part of a call is approved unseen.
  const partial = code.length !== details.length || code.some((l, i) => l.includes("…") || l !== details[i]);
  const text = (more?: string): string =>
    join([
      ...lead,
      ...(code.length ? [CODE_FENCE, ...code.map((l) => l.split(CODE_FENCE).join("'''")), CODE_FENCE] : []),
      ...(more ? [`-# ${more}`] : []),
      small,
    ]);
  if (text().length > CARD_MAX) small = print;
  const whole = text();
  if (!partial && !headCut && whole.length <= CARD_MAX) return { content: whole };
  return { content: text(`The whole call is in ${ARGS_FILE}`).slice(0, CARD_MAX), files: [callFile] };
}

/**
 * A secret's ask: what it would place and where, and that it is decided on
 * the dashboard. Discord is no proof of who presses, so no Approve.
 */
function secretCard(req: ApprovalRequest, view: AskView, said: string[], dashboardUrl: string | undefined): ApprovalCard {
  const who = req.asker ? `${line(req.asker.name)} asks to use a secret` : "KOS asks to use a secret";
  const secret = view.secret;
  const fields = secret?.fields.length ? `fills ${secret.fields.map(secretFieldWords).join(", ")}` : undefined;
  const where = secret?.origin ? `On ${hostOf(secret.origin)}` : view.place;
  const link = reachableUrl(dashboardUrl, `#/inbox/${encodeURIComponent(req.id)}`);
  const lines = (account: string[]): string => noPreviews([
    `**${who}** · ${line(secret?.label ?? view.title)}`,
    ...(where || fields ? [`-# ${cut(literal([where, fields].filter(Boolean).join(" · ")), 2 * LINE_MAX)}`] : []),
    ...(secret?.warnings ?? []).map((w) => `-# ⚠ ${line(w)}`),
    ...(view.after ? [`⚠ ${line(view.after)}`] : []),
    ...account,
    // With no address a phone can open, the way there in words.
    link ? "-# A secret's use is decided on the dashboard or a paired device, never here." : `-# A secret's use is decided on the dashboard or a paired device, never here: the dashboard's Inbox, #${req.id}.`,
    smallPrint(req, view.risk, undefined),
  ].join("\n"));
  // KOS's own words go first where a card has no room, so where it is decided still stands.
  const whole = lines([...(view.said ? [`-# KOS says: “${words(view.said)}”`] : []), ...said]);
  return { content: (whole.length > CARD_MAX ? lines([]) : whole).slice(0, CARD_MAX), secret: true };
}

function hostOf(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/** Encode the approve/deny button ids for a pending action. */
export function approvalCustomIds(pendingId: string): { approve: string; deny: string; always: string } {
  return { approve: `${APPROVE_PREFIX}${pendingId}`, deny: `${DENY_PREFIX}${pendingId}`, always: `${ALWAYS_PREFIX}${pendingId}` };
}

/** Decode a button customId back into an approval decision, or null. */
export function parseApprovalCustomId(customId: string): { id: string; approved: boolean; remember?: boolean } | null {
  if (customId.startsWith(ALWAYS_PREFIX)) return { id: customId.slice(ALWAYS_PREFIX.length), approved: true, remember: true };
  if (customId.startsWith(APPROVE_PREFIX)) return { id: customId.slice(APPROVE_PREFIX.length), approved: true };
  if (customId.startsWith(DENY_PREFIX)) return { id: customId.slice(DENY_PREFIX.length), approved: false };
  return null;
}

/**
 * The card's buttons: Approve, Deny, and the remembered yes only where the
 * one rule every surface keeps offers it, in the words of what it keeps. A
 * secret's card, one too long to lay out, and one whose script is not read here (`unread`), has no Approve: a link to the ask on the dashboard instead,
 * where there is an address to link to, and Deny, which is always safe.
 */
export function approvalButtons(req: ApprovalRequest, dashboardUrl?: string): ActionRowBuilder<ButtonBuilder> {
  const ids = approvalCustomIds(req.id);
  const deny = new ButtonBuilder().setCustomId(ids.deny).setLabel("Deny").setStyle(ButtonStyle.Danger);
  if (placesSecret(req) || (req.tool !== undefined && (askIsCut(req.args ?? {}) || approvalCard(req).unread))) {
    const link = reachableUrl(dashboardUrl, `#/inbox/${encodeURIComponent(req.id)}`);
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...(link ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(link).setLabel("Decide on the dashboard")] : []),
      deny,
    );
  }
  const always = offersAlways(req) && req.tool ? (viewOf({ ...req, tool: req.tool }).always ?? "Always allow") : undefined;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ids.approve).setLabel("Approve").setStyle(ButtonStyle.Success),
    deny,
    ...(always ? [new ButtonBuilder().setCustomId(ids.always).setLabel(cut(always, 80)).setStyle(ButtonStyle.Primary)] : []),
  );
}

/** The one-line summary a settled card keeps of its ask. */
export function askSummary(req: ApprovalRequest): string {
  return req.tool !== undefined ? summarizeAction(req.tool, req.args ?? {}, req.names, req.where, HOST_KEYS) : req.text;
}

/** Who decided and when, for a settled card. */
export interface Decided {
  /** A name for whoever decided: "you", a member's name, "auto mode". */
  by?: string;
  /** When, epoch ms. */
  at?: number;
}

/**
 * What a settled prompt becomes: one small line saying how it went, by whom
 * and when, and what it was. A lapse was nobody's decision.
 */
export function settledText(outcome: ApprovalOutcome | "gone", summary: string | undefined, id: string, already = false, here = false, decided: Decided = {}): string {
  const how = outcome === "approved" ? "✅ Approved" : outcome === "expired" ? "⌛ Lapsed" : outcome === "gone" ? "No longer waiting" : "❌ Denied";
  // Pressed after it was settled: how it went, and where, said as that.
  const mark = !already || outcome === "gone" ? how : here || outcome === "expired" ? `Already decided: ${how}` : `Already decided on the dashboard: ${how}`;
  const by = decided.by && outcome !== "expired" && outcome !== "gone" ? ` by ${literal(decided.by)}` : "";
  const at = decided.at !== undefined && outcome !== "gone" ? ` ${discordTime(decided.at)}` : "";
  const line = `${mark}${by}${at}`;
  if (!summary) return `-# ${line} · #${id}`;
  const { head, body } = splitSummary(summary);
  return noPreviews(`-# ${line} · ${literal(head)}${body ? ` \`${cut(body.replace(/`/g, "'"), 80)}\`` : ""}`);
}
