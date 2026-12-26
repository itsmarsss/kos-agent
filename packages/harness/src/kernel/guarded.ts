import { STEPS_MAX, stepsOf, type GrantHold } from "@kos/browser";
import { actionsOf, digestOf, APPROVED_PREFIX, AUTO_DECIDER, BROWSE_GRANT_TOOL, DENIED_PREFIX, grantSite, LAPSED_PREFIX, placePath, summarizeAction, type ChatMode, type TaintSource } from "@kos/shared";

export { isUndone } from "@kos/shared";

import type { ToolBox } from "../agent/loop.js";
import type { ToolExecution, ToolRegistry } from "../agent/registry.js";
import { defang, type HeardWords } from "../models/heard.js";
import type { AuditLog } from "../ops/audit.js";
import type { ApprovalQueue, PendingAction } from "../ops/approvals.js";
import type { Caller, PermissionContext } from "../ops/permissions.js";
import { PAGE_UNCHECKED, mcpBrowserStep, namesCheckout, withBeyondAuto } from "../risk/beyondauto.js";
import { learnable } from "../risk/learned.js";
import { GRANT_COUNTED, grantAllows, grantChooses, grantCovers, grantStep, grantSteps, type GrantRun, type GrantScope } from "../risk/browsegrant.js";
import { noteFollowed, READ_OUTSIDE, Taint, TAINT_REASON, taintBars, taintRaises, type TaintBar } from "../risk/taint.js";
import type { BrowseGrants } from "./browsegrants.js";
import type { RiskAssessment } from "../risk/tiers.js";
import type { RowWrites } from "./rowmarks.js";
import type { CallPlace } from "../undo/index.js";
import { fileTainted, readFrom, readsPrivate } from "../risk/untrusted.js";
import { changed } from "./marks.js";
import { LEAVES_PAGE, SeenRefs, SWITCHES_TAB } from "./seenrefs.js";
import { hasSecretRef, placeSecrets, secretsNamed } from "../secrets/inject.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { allowsTool, approvedAs, askOrder, askRaised, attendance, callKey, caller, guested, onGrant, onSite, onStepGate, origin, outsideJob, ownership, type OutsideCaller, ranIn, scheduled, tainting, toolScope, turn, turnStop, underAuto, upkeepRun, type GuestOrigin, type StepGate, type TurnOrigin } from "./caller.js";

/** What holds a turn in another program's chat: see `GuardedToolsDeps.outside`. */
export type OutsideRules = NonNullable<GuardedToolsDeps["outside"]>;

export interface GuardedToolsDeps {
  /** A big result set aside as it comes back: whole with its handle, or its start and an outline when huge (in an SDK query). */
  shelve?: (tool: string, input: Record<string, unknown>, content: string, huge: boolean) => Promise<string>;
  registry: ToolRegistry;
  secrets: SecretsRegistry;
  audit: AuditLog;
  approvals: ApprovalQueue;
  userId?: string;
  /**
   * Active scope tags. When set (non-empty), tagged tools are filtered to the
   * intersection plus all untagged (global) tools. When omitted/empty, every
   * registered tool is offered (scoping is advisory, never a hard lock-out).
   */
  /**
   * Hard allow-list of tool name prefixes for this conversation. Omitted means
   * unrestricted; an empty array means no tools at all. Unlike scope tags this
   * withholds rather than merely hides, which is what makes a scoped agent
   * meaningfully scoped.
   */
  allow?: string[];
  /**
   * Tool families this turn may not reach whatever its allow-list or grant
   * says, by prefix as the allow-list reads them: the owner's Google account
   * in a place others read.
   */
  withhold?: readonly string[];
  /**
   * Restricted tools granted to this turn by name. Nothing else can reach
   * them, so a tool that operates on other conversations stays out of an
   * ordinary conversation entirely.
   */
  grant?: string[];
  /** Notified when a risky call is queued, so a channel can prompt for approval. */
  onQueued?: (action: PendingAction) => void;
  /** The conversation making the call, so approving resumes the right agent. */
  conversationId?: string;
  /** The turn making the call, so what one turn may reach stays that turn's. */
  turnId?: string;
  /** The run the calls are steps of, kept on each call's audit row; see `ranIn`. */
  runId?: number;
  /** False when the owner did not start this turn (a schedule, a guest); see `attendance`. */
  attended?: boolean;
  /** True for the owner's own turn alone; see `ownership`. */
  owner?: boolean;
  /**
   * True when the turn began from the owner's own words in this chat: not a
   * dispatch, a handoff, a trail, an aside or a resumed approval. Auto
   * covers only these.
   */
  ownWords?: boolean;
  /** The job whose run this is, for a schedule's run; see `scheduled`. */
  scheduled?: number;
  /** When that job was made: a consent learned under its id before then was another job's. */
  scheduledSince?: number;
  /** The guest's room, for a turn a guest's words started or work they passed on; see `guested`. */
  guest?: GuestOrigin;
  /** The surface the turn's words arrived on, and those words; see `origin`. */
  origin?: TurnOrigin;
  /**
   * What the turn has read that the owner did not write (risk/taint.ts):
   * marked as calls answer, carried to work the turn passes on. Its own
   * when not given, starting clean.
   */
  taint?: Taint;
  /** Table-name prefixes of projects a guest may write in: rows read from them taint the turn. */
  guestTables?: () => readonly string[];
  /** Tables tainted turns wrote, and the hook that keeps more: rows read back from them taint the turn that reads them. */
  taintedTables?: { list(): readonly string[]; add(tables: readonly string[]): void };
  /**
   * Reads what a call could write before it runs and returns what compares
   * after (kernel/rowmarks.ts): a tainted turn's changes are kept cell by
   * cell, and a clean write clears what it rewrote. A job's fixed post read
   * from a kept row asks (kernel/jobposts.ts).
   */
  rowWrites?: RowWrites;
  /** The owner's own words this turn, when it began from them: a site they name is theirs to go to, tainted or not. */
  said?: string;
  /** Whether a chat's history holds text the owner did not write, for a call reading that chat. */
  chatTainted?: (conversationId: string) => boolean;
  /** A run of KOS's own upkeep (a kos.* job): see `upkeepRun`. */
  upkeep?: boolean;
  /**
   * The turn runs in a chat that is another program's (mcpserver/): the
   * caller, why a call is the owner's to decide whatever its tier (all but
   * the few that touch only what that caller made), why no more may be
   * asked for now (it has its fill of asks waiting).
   */
  outside?: { caller: OutsideCaller; holds: (tool: string, input: Record<string, unknown>) => string | undefined; full: () => string | undefined };
  /**
   * Looks at what a call could change before it runs and returns the hook
   * that journals what it did, for the owner to undo the turn (undo/).
   */
  undo?: (tool: string, input: Record<string, unknown>, place: CallPlace) => (() => void) | undefined;
  /** Looks at a folder's files and at the workspace's tables, before and after a program runs (marks.ts). */
  marks?: { files(folder: string): Map<string, string>; tables(): Map<string, string> };
  /** Files that came from outside or a tainted turn wrote, from the workspace's root, and the hook that keeps more. */
  taintedFiles?: { list(): readonly string[]; add(paths: readonly string[]): void };
  /** Told of each call that ran, with what outside text it read and where its paths land: how a connected account's text is followed (accounttext.ts). */
  accountText?: (call: { chat: string | undefined; tool: string; input: Record<string, unknown>; read: TaintSource | undefined; place: (path: string) => string }) => void;
  /**
   * The turn's stop. Once it aborts, a call that is running answers at once
   * (what it started is told through `turnStop`, and its own end is still
   * audited when it comes), an ask it is waiting on lapses, and no new call
   * starts.
   */
  signal?: AbortSignal;
  /**
   * The chat's browsing grants (risk/browsegrant.ts): a live one covers the
   * owner's own browser steps on its sites, read at each call.
   */
  browseGrants?: Pick<BrowseGrants, "live" | "addSites" | "take" | "spend" | "left">;
  /** The owner's yes added hosts to a grant: kept, and recorded in the audit log. */
  grantAdded?: (grantId: number, hosts: readonly string[]) => void;
  /** Decisions the owner has made before. A match runs without asking. */
  permissions?: {
    allows(tool: string, input: Record<string, unknown>, project?: string, context?: PermissionContext): boolean;
    ruleFor?(tool: string, input: Record<string, unknown>, project: string | null, context?: PermissionContext): { tool: string; scope: string | null; project: string | null } | undefined;
    /** A yes learned for this caller alone: the job's consent, or the same step a moment after the owner approved it here. */
    learned?(tool: string, input: Record<string, unknown>, who: Caller, context?: PermissionContext): "job" | "burst" | false;
    /** Hold the owner's yes to this call for the same step in this chat, a short while. */
    holdBurst?(conversationId: string, tool: string, input: Record<string, unknown>, context?: PermissionContext): boolean;
  };

  /** What the caller knows about a call that its arguments do not: the browser's site. */
  permissionContext?: (tool: string) => PermissionContext | undefined;
  /** What the owner said since the last call, while this turn runs: handed to the model with this call's result. */
  heard?: () => HeardWords | undefined;
  /**
   * The owner let this call run without asking, as a remembered decision
   * does: "site" only on the site its tab is on now (a session allowed for
   * this site's steps). A chat set to Auto is `chatMode`.
   */
  autoApproves?: (tool: string, context?: PermissionContext) => "site" | false;
  /**
   * The chat's mode, read at each call. Auto lets a risky call run without
   * asking, decided by auto mode, within what `autoCovers` allows.
   */
  chatMode?: () => ChatMode;
  /** Whether the kill switch is thrown: Auto lets nothing through meanwhile. */
  halted?: () => boolean;
  /** Told when Auto lets a call run, so the turn's answer can say it went ahead under Auto. */
  onAutoRan?: () => void;
  /**
   * What the call would act on puts it beyond Auto, read only once Auto
   * would otherwise cover it: a browser step on a checkout page, which its
   * arguments alone cannot show. The reason, or undefined.
   */
  beyondAutoNow?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>;
  /**
   * The same reading, for each later step of a run: a call let through
   * because its page was no checkout (by Auto, by a learned yes, or by the
   * owner's own yes to a card that said so) is held to that as it runs, so a
   * step part way that opens a checkout does not carry the yes onto it.
   * Nothing for a tool that is no run of steps on a page.
   */
  stepGate?: (tool: string) => StepGate | undefined;
  /** Put how long each tool itself ran on its result (ToolExecution.ranMs), for a host that logs step times; off, no result carries it. */
  timeTools?: boolean;
  /** Whether a call allowed on `site` alone sets out for another, so it is asked about instead. */
  leavesSite?: (tool: string, input: Record<string, unknown>, site: string) => boolean;
  /** A picture of what a call would act on, for the approval; base64 JPEG. */
  pictureFor?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>;
  /**
   * What the calling conversation's model said since its last tool call:
   * the sentence the ask belongs to, so an approval reads as "I'll clear
   * the build folder so the rebuild is clean" and then the command, not the
   * command alone.
   */
  whyFor?: (conversationId?: string) => string | undefined;
  /** The project the calling conversation belongs to, for scoping those decisions. */
  projectSlug?: () => string | undefined;
  /**
   * Called after a tool actually ran. Some tools change state the kernel holds
   * outside the database, and it has to hear about it.
   */
  onExecuted?: (tool: string, result: ToolExecution) => void;
  /**
   * A call that ran on after its turn was stopped, and has now ended: its
   * real outcome, so the chat's next turn knows what the stopped one left.
   */
  onFinishedAfterStop?: (tool: string, result: ToolExecution) => void;
  /** Called as a call begins, so a reader can see the step it is on. */
  onStarted?: (tool: string, input: Record<string, unknown>) => void;
  /**
   * Made ready before a call is judged, in the caller's context: a session
   * its tool needs, started where the owner allows it (the side panel's
   * Chrome), so the call is judged against where it will run. Words saying
   * why it cannot be readied refuse the call.
   */
  prepare?: (tool: string) => Promise<string | undefined>;
  /** Called as a call's tool begins to run, past any approval; what it answers is called once the tool has ended. */
  running?: (tool: string) => (() => void) | undefined;
  /** Called once the owner has decided about a queued call. */
  onDecided?: (action: PendingAction, status: string) => void;
  /** How long to hold a suspended turn before treating silence as refusal. */
  approvalTimeoutMs?: number;
  /**
   * Wait for the decision, rather than queueing and moving on.
   *
   * True for a turn somebody is watching: the owner is there, the answer is
   * on screen, and holding the call keeps one turn and one bubble. False for
   * work that runs unattended, where nobody is going to decide within the
   * next half hour and waiting only holds a queue slot for that long.
   */
  waitForApproval?: boolean;
}

/**
 * A queued risky call reports success, because nothing went wrong: it simply
 * has not happened yet. Readers need to tell those apart from a call that ran,
 * so the message carries a stable prefix both the model and the transcript
 * parse, rather than each guessing from prose.
 */
export const QUEUED_PREFIX = "queued for approval (pending #";

/**
 * The result for an ask the owner denied, or that lapsed unanswered: what
 * the model is told of an ask that came to nothing, plain and final.
 *
 * It read "not approved (pending #1)", and with "pending" in the result the
 * model told the owner the delete was still waiting on them, a moment after
 * they had said no. Nothing here names an id to wait on. The prefixes are
 * `@kos/shared`'s, so a surface reads the outcome from the same words.
 */
export function undoneResult(decision: "denied" | "expired", what: string): string {
  return decision === "denied"
    ? `${DENIED_PREFIX}${what}. It was not done. Do not retry or ask again in this turn unless they say so. Tell them in one line that you did not do it.`
    : `${LAPSED_PREFIX}${what}. Do not retry it in this turn. Tell the owner in one line that you did not do it.`;
}

/** An approved call's own result, said to be approved so the model reports it rather than waiting on it. */
export function approvedResult(result: ToolExecution): ToolExecution {
  const head = result.isError ? `${APPROVED_PREFIX}; it ran and failed:` : `${APPROVED_PREFIX}, and it ran:`;
  return { ...result, content: `${head}\n${result.content}` };
}

/** Who the audit says let a call run that a tool's own grant covered (a secret's yes kept for a site or a turn). */
export const GRANT_DECIDER = "grant";

/** Where the audit says a call's yes came from when a browsing grant covered it. */
export const BROWSE_GRANT_VIA = "browse-grant";

/** Why a browser step asks once a grant's cap is spent: which steps a page sees is a choice, and the cap bounds them. */
export const CAP_SPENT = "the browsing grant has run its 60 steps, so each step that chooses something on the page asks until it ends";

/** Said to the model beside a browser step the owner approved one by one, when no grant is asked for. */
export const GRANT_HINT = "If this task visits more pages, ask once for the whole of it with browser.grant (the sites, the purpose, the minutes) rather than one ask per step.";

/**
 * The reason a turn's stop carries when the kill switch stopped it, so the
 * asks it waited on say so. An AbortError still, for whatever the signal
 * reaches (a fetch, the SDK) that reads its reason as one.
 */
export const KILL_SWITCH_STOP = new DOMException("The kill switch was thrown", "AbortError");

/** How a call auto mode let through reads to the model, so it says it went ahead under Auto. */
export const AUTO_PREFIX = "Ran under Auto, without asking the owner (this chat is set to Auto; say so when you report it):";

/** A call auto mode let through, said to be so. */
export function autoResult(result: ToolExecution): ToolExecution {
  return { ...result, content: `${AUTO_PREFIX}${result.isError ? " it failed." : ""}\n${result.content}` };
}

/** What a chat's Auto mode is weighed against for one risky call. */
export interface AutoCall {
  mode: ChatMode | undefined;
  assessment: RiskAssessment;
  /** The turn began from the owner's own words in this chat: not a schedule, a guest, a dispatch, a handoff or a resumed approval. */
  ownWords: boolean;
  /** The call's input names a secret: placing one asks every time. */
  secret: boolean;
  /** A tool of the browser's family that asks every time (script in a page, a handoff). */
  strict: boolean;
  halted: boolean;
}

/**
 * Whether a chat's Auto mode lets a risky call run without asking. Never
 * with the kill switch thrown, for a turn the owner did not start in this
 * chat, for what asks every time, for what a rule puts beyond Auto (money,
 * deleting outside the workspace), or for a session's start unless the
 * owner let Auto start sessions. Refusals and Stop are settled before this.
 */
export function autoCovers(call: AutoCall): boolean {
  const { mode, assessment } = call;
  if (mode?.mode !== "auto" || call.halted || !call.ownWords || call.strict || call.secret) return false;
  if (assessment.tier !== "risky" || assessment.asksAlways || assessment.beyondAuto) return false;
  return !assessment.startsSession || mode.sessions === true;
}

/**
 * What a call answers when the owner stopped the turn under it. Stop only
 * stops the waiting: the call may have done its work, or still be doing it.
 */
export const STOPPED_RESULT = "Stopped: the owner pressed Stop before this answered. It may still have run, so check before doing it again.";

/** The chat's line for a call that ended after its turn was stopped: what finished, and how. */
export function finishedAfterStop(tool: string, result: ToolExecution): string {
  const said = result.content.replace(/\s+/g, " ").trim();
  const gist = said.length > 300 ? `${said.slice(0, 300)}...` : said;
  return `After Stop, ${tool} finished ${result.isError ? "with an error" : "and succeeded"}${gist ? `: ${gist}` : "."}`;
}

/** The work's own end, or undefined the moment the signal aborts; its listener goes with it. */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(undefined);
    const onAbort = (): void => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * How long a turn will hold, waiting on the owner, before treating silence as
 * a refusal. Long enough to walk away from the screen; short enough that a
 * conversation is not wedged for a day.
 */
const DEFAULT_APPROVAL_WAIT_MS = 30 * 60_000;

/** Identical calls allowed in one turn before the harness calls it a loop. */
const REPEAT_LIMIT = 2;
/** The most identical calls in one turn for a tool that says what its calls come to, each having come to something new. */
const OUTCOME_CALLS = 3;
/** How many times a turn one such tool is let make that third call. */
const OUTCOME_PASSES = 12;

/** One call by what it asked: the tool and its arguments in their one form. */
const repeatKey = (name: string, input: Record<string, unknown>): string => `${name}:${JSON.stringify(input)}`;

/** The pending-action id in a queued tool result, if that is what this is. */
export function parseQueuedApproval(result: string): string | null {
  const match = /^queued for approval \(pending #([^)]+)\)/.exec(result);
  return match?.[1] ?? null;
}

/**
 * The guarded tool path the kernel hands to the agent loop. For every call it:
 *  1. classifies risk in the harness (never the model),
 *  2. queues risky calls for approval and returns without executing,
 *  3. injects `{{secret:name}}` references at call time, only into the slots
 *     a tool declared (model never sees keys), refusing them anywhere else,
 *  4. executes safe calls and records a redacted audit entry,
 *  5. scrubs every secret value from what a call answers, before the model,
 *     the audit, the shelf or a reader sees it.
 * The model is offered scoped tools when tags are active.
 */
/** File tools that write, copy or move: where a file came from goes with it. */
const FILE_WRITES = new Set(["files.write", "files.edit", "files.cp", "files.mv"]);

/** Whether a browser.act call repeats a step a covered run stopped before; a call whose steps do not read is judged elsewhere. */
function refusedBefore(input: Record<string, unknown>, refused: ReadonlySet<string>): boolean {
  try {
    return stepsOf(actionsOf(input, STEPS_MAX)).some((step) => refused.has(JSON.stringify(step)));
  } catch {
    return false;
  }
}

export class GuardedTools implements ToolBox {
  /** Identical calls made this turn, keyed by tool name and arguments. */
  private readonly repeats = new Map<string, number>();
  /** What each such call has come to this turn, as digests, for the tools that say (ToolRisk.outcome). */
  private readonly outcomes = new Map<string, Set<string>>();
  /** Calls that came to something they had come to before: going round, not on. */
  private readonly stuck = new Set<string>();
  /** How many third calls each tool was let make this turn because the call was getting somewhere. */
  private readonly passes = new Map<string, number>();

  /**
   * Set by an SDK query: there a result over the SDK's file limit is cut to
   * its start, an outline and a handle, since the SDK would otherwise write it
   * to a file the model then reads piecemeal. Elsewhere results come whole.
   */
  cutHuge = false;

  /** What this turn has read that the owner did not write. */
  readonly taint: Taint;
  /** The elements this turn's looks at a page named, by ref: what its asks call them. */
  private readonly seen = new SeenRefs();
  /** Steps a covered run stopped before on the page: asked about, not tried under the grant again, this turn. */
  private readonly grantRefused = new Set<string>();

  constructor(private readonly deps: GuardedToolsDeps) {
    this.taint = deps.taint ?? new Taint();
  }

  /**
   * Look before a program runs at what it could change unseen, and return
   * what keeps the changes after: the files of its folder, for a shell or
   * Python run in a tainted turn or one naming a file from outside; the
   * tables, for a skill, whose output taints the turn it runs in.
   */
  private watchWrites(name: string, input: Record<string, unknown>): (() => void) | undefined {
    const marks = this.deps.marks;
    if (!marks) return undefined;
    if (name === "skills.run") {
      const before = marks.tables();
      return () => this.deps.taintedTables?.add(changed(before, marks.tables()));
    }
    if (name !== "shell.run" && name !== "python.run") return undefined;
    const home = this.deps.permissionContext?.(name)?.home;
    const files = this.deps.taintedFiles?.list() ?? [];
    const said = ["command", "code"].map((k) => (typeof input[k] === "string" ? (input[k] as string) : "")).join("\n");
    // A path named as the workspace names it, or as the run's own folder does.
    const own = home?.folder ? `${home.folder}/` : "";
    const names = files.some((f) => said.includes(f) || (own !== "" && f.startsWith(own) && said.includes(f.slice(own.length))));
    if (!this.taint.tainted && !names && !fileTainted(said, {})) return undefined;
    const cwd = typeof input["cwd"] === "string" ? input["cwd"] : undefined;
    const folder = cwd && home ? placePath(home, cwd).path : (home?.folder ?? "");
    const before = marks.files(folder);
    return () => this.deps.taintedFiles?.add(changed(before, marks.files(folder)));
  }

  /** Mark the turn with what a call that ran read, if it read outside text. */
  private noteRead(name: string, input: Record<string, unknown>, result: ToolExecution, changed: readonly string[] = []): void {
    // What a look listed, as data from the page's tree; anything else a browser call returns may have moved the tab.
    // Another tab is another document, whatever its address: what the last one listed is dropped first.
    if (SWITCHES_TAB.has(name)) this.seen.clear();
    if (name.startsWith("browser.") && !LEAVES_PAGE.has(name)) this.seen.note(result.page);
    const given = this.deps.permissionContext?.(name);
    const site = name.startsWith("browser.") ? given?.browser?.site : undefined;
    const home = given?.home;
    const place = (path: string): string => (home ? placePath(home, path).path : path.replace(/^workspace:/i, "").replace(/^(\.?\/)+/, ""));
    const files = this.deps.taintedFiles?.list() ?? [];
    const context = {
      ...(site ? { site } : {}),
      guestTables: this.deps.guestTables?.() ?? [],
      taintedTables: this.deps.taintedTables?.list() ?? [],
      ...(this.deps.chatTainted ? { chatTainted: this.deps.chatTainted } : {}),
      taintedFiles: files,
      place,
      ...(home ? { folder: home.folder } : {}),
    };
    const source = readFrom(name, input, result.content, context) ?? this.deps.registry.untrusted(name, input, result, context);
    // First: whose account it was is known here alone, and the chat's taint does not say.
    if (!result.isError) this.deps.accountText?.({ chat: this.deps.conversationId, tool: name, input, read: source, place });
    if (source) {
      this.taint.mark(source);
      this.taint.saw(result.content);
    }
    if (readsPrivate(name, input)) {
      this.taint.markPrivate();
      this.notePrivate(result.content);
    }
    noteFollowed(name, input, this.taint);
    // What a tainted turn stores is as untrusted as what it read, for whoever reads it back: the tables whose cells it changed, as SQLite told them.
    if (this.taint.tainted && changed.length) this.deps.taintedTables?.add(changed);
    // A file keeps where it came from: written by a tainted turn, or moved or copied from one that came from outside.
    if (!result.isError && FILE_WRITES.has(name)) {
      const from = typeof input["from"] === "string" ? fileTainted(place(input["from"]), context) : false;
      const targets = ["to", "path"].flatMap((k) => (typeof input[k] === "string" ? [place(input[k] as string)] : []));
      if ((this.taint.tainted || from) && targets.length) this.deps.taintedFiles?.add(targets);
    }
  }

  /**
   * Keep the words of the owner's own data in front of the turn: a browsing
   * grant's card marks a search that holds one, so the owner sees it.
   */
  notePrivate(text: string): void {
    this.taint.notePrivate(text);
  }

  /** What a call under this grant is judged against: its hosts and searches, and the hosts a tap may add. */
  private grantScope(grant: { sites: readonly string[]; searches: readonly string[] }, said: string | undefined): GrantScope {
    const named = (said ?? "").toLowerCase();
    return {
      hosts: grant.sites,
      searches: grant.searches,
      // A host the owner wrote whole, on its own: "indigo.ca" in "find it on indigo.ca", never inside "notindigo.ca" or "indigo.ca.evil".
      knownHost: (host) => {
        const bare = host.toLowerCase().replace(/^www\./, "");
        return this.taint.linksHost(host) || new RegExp(`(^|[^a-z0-9.-])(www\\.)?${bare.replace(/\./g, "\\.")}($|[^a-z0-9-]|\\.(?![a-z0-9]))`).test(named);
      },
    };
  }

  /**
   * Spend a grant's cap on a browser step its chat makes, however it came to
   * run (unasked, by Auto, a saved rule or the owner's yes): every step the
   * page sees is a choice, and the cap bounds them all. A covered step takes
   * from the cap instead, before it runs.
   */
  private spendGrant(name: string, input: Record<string, unknown>): void {
    const id = this.deps.conversationId;
    if (!GRANT_COUNTED.has(name) || !id || this.deps.owner !== true || this.deps.attended === false || this.deps.guest) return;
    const grant = this.deps.browseGrants?.live(id);
    if (grant) this.deps.browseGrants!.spend(grant.id, grantSteps(name, input));
  }

  /** Does this tool survive the conversation's allow-list? */
  private permitted(name: string): boolean {
    const { allow, grant, registry, withhold } = this.deps;
    if (withhold?.length && allowsTool(withhold, name)) return false;
    if (registry.isRestricted(name)) return (grant ?? []).includes(name);
    // A grant is a grant whether or not the tool is restricted: the
    // orchestrator's allow-list is "memory" plus what it is handed, and the
    // Discord reading tools, unrestricted so a blob may use them, were
    // falling through to the allow-list and vanishing from its channel turns.
    if (grant?.includes(name)) return true;
    // A module may be for certain projects. Its tools exist only in those
    // projects' conversations: withheld, not hidden, so the model is never
    // offered a tool it cannot call.
    const projects = registry.tagsOf(name).filter((t) => t.startsWith("project:")).map((t) => t.slice("project:".length));
    if (projects.length > 0) {
      const here = this.deps.projectSlug?.();
      if (!here || !projects.includes(here)) return false;
    }
    // Undefined is unrestricted. An allow-list that happens to be empty is a
    // real answer -- no tools -- not an absent one.
    return allowsTool(allow, name);
  }

  /**
   * What to tell a scoped conversation about its own reach, or null when it is
   * unrestricted. Absent tools are invisible: without this the agent cannot
   * tell "there is no such capability" from "not in this conversation", so it
   * improvises with whatever it does have rather than saying it cannot.
   */
  scopeNote(): string | null {
    const { allow } = this.deps;
    if (allow === undefined) return null;
    if (allow.length === 0) {
      return "This conversation has no tools. Answer from what you know, and say plainly when something would need one.";
    }
    return [
      `This conversation is limited to these tools: ${allow.join(", ")}. There are no others here.`,
      "If the owner asks for something they do not cover, say that plainly in one sentence and stop. Do not reach for a tool you do have as a substitute for one you do not: writing a memory entry saying a change was made is not making the change, and leaves a false record behind.",
    ].join(" ");
  }

  /**
   * Every tool this conversation may reach, offered every turn.
   *
   * This used to narrow the set by tags inferred from the message once the
   * registry passed a cap, so tools appeared and vanished between turns as
   * the inference read each message differently. With a few dozen tools the
   * cap never engaged, and a model that cannot see a tool reports the job
   * done by other means. Everything permitted is simply offered.
   */
  defs(): ReturnType<ToolRegistry["defs"]> {
    const { registry, grant } = this.deps;
    const granted = grant?.length ? registry.restrictedDefs(grant) : [];
    return [...registry.defs(), ...granted].filter((d) => this.permitted(d.name));
  }


  /**
   * Break a repeated call.
   *
   * The same tool with the same arguments returns the same thing, so a third
   * attempt is a loop, not progress. Left alone the agent spends its whole
   * step budget on it and the turn ends with no answer at all. Counted per
   * instance, and an instance is one turn.
   *
   * A tool that works something which moves under it (ToolRisk.outcome) is
   * given one more: its third identical call runs when the first two came to
   * two different things, since the same scroll on a screen that moved is
   * progress. Never a fourth (OUTCOME_CALLS), never once the call has come to
   * something it came to before (A then A, or A, B, A), and at most
   * OUTCOME_PASSES times a turn for one tool, so a screen with a clock on it
   * cannot carry a loop to the step budget.
   */
  private repeatGuard(name: string, input: Record<string, unknown>): string | null {
    const key = repeatKey(name, input);
    const seen = (this.repeats.get(key) ?? 0) + 1;
    this.repeats.set(key, seen);
    if (seen <= REPEAT_LIMIT) return null;
    const passes = this.passes.get(name) ?? 0;
    const moved = (this.outcomes.get(key)?.size ?? 0) >= REPEAT_LIMIT && !this.stuck.has(key);
    if (moved && seen <= OUTCOME_CALLS && passes < OUTCOME_PASSES) {
      this.passes.set(name, passes + 1);
      return null;
    }
    return [
      `You have already called ${name} with these exact arguments ${seen - 1} times in this turn.`,
      moved ? "The same call is run only so many times in one turn, whatever it comes to." : "It returns the same thing every time, so calling it again cannot make progress.",
      "Do something different, or tell the owner what is blocking you.",
    ].join(" ");
  }

  /**
   * A call's result, noted for the repeat guard, for a tool that says what
   * its calls come to (ToolRisk.outcome). Every outcome an identical call
   * has had this turn is kept, as a digest; one seen before marks the call
   * as going round.
   */
  private noteOutcome(name: string, input: Record<string, unknown>, result: ToolExecution): void {
    const outcome = this.deps.registry.outcome(name, result);
    if (outcome === undefined) return;
    const key = repeatKey(name, input);
    const seen = this.outcomes.get(key) ?? new Set<string>();
    this.outcomes.set(key, seen);
    const digest = digestOf(outcome);
    if (seen.has(digest)) this.stuck.add(key);
    seen.add(digest);
  }

  /**
   * One call, and with its result whatever the owner said meanwhile: a tool
   * result is the one thing a running turn reads between steps, on either
   * engine, so it is where words said mid-turn are heard.
   */
  async execute(name: string, input: Record<string, unknown>): Promise<ToolExecution> {
    const { signal } = this.deps;
    if (signal?.aborted) return { content: STOPPED_RESULT, isError: true };
    const { runId } = this.deps;
    const started: { ran: boolean; asked?: string } = { ran: false };
    const calling = runId !== undefined ? ranIn.run(runId, () => this.call(name, input, started)) : this.call(name, input, started);
    // A call the owner was asked about and that did not run was not a try at it: the same call made again may be asked, and approved, and run.
    // It is the count that is given back, which the guard reads before anything a call came to: an unrun call came to nothing.
    // Beside the call, not in its way: what waits on the call is not made to wait on this.
    const notATry = (): void => {
      if (started.asked !== undefined && !started.ran) this.repeats.set(started.asked, Math.max(0, (this.repeats.get(started.asked) ?? 1) - 1));
    };
    void calling.then(notATry, notATry);
    /*
     * A stop answers now rather than when the call ends.
     *
     * The turn waited for whatever was running: a minute of python, a device
     * that had not answered. The call goes on to its own end (a program is
     * killed through turnStop, and what it did is audited when it ends), but
     * the turn is not held for it. Words the owner said meanwhile are not
     * taken: nothing will read this result, so they run as a turn of their own.
     */
    const called = signal ? await untilAborted(calling, signal) : await calling;
    if (!called) {
      // Only a call that reached its tool has an outcome worth telling; an ask that lapsed did nothing.
      const tell = (result: ToolExecution): void => {
        if (started.ran) this.deps.onFinishedAfterStop?.(name, result);
      };
      calling.then(tell, (err: unknown) => tell({ content: this.deps.secrets.scrub(err instanceof Error ? err.message : String(err)), isError: true }));
      return { content: STOPPED_RESULT, isError: true };
    }
    const kept = this.deps.shelve && !called.isError ? { ...called, content: await this.deps.shelve(name, input, called.content, this.cutHuge) } : called;
    // A result's own text never passes for the owner's line; their real words ride beside it.
    const result = { ...kept, content: defang(kept.content) };
    const heard = signal?.aborted ? undefined : this.deps.heard?.();
    return heard ? { ...result, heard } : result;
  }

  private async call(name: string, asked: Record<string, unknown>, started: { ran: boolean }): Promise<ToolExecution> {
    const result = await this.judged(name, asked, started);
    if (started.ran) this.noteOutcome(name, this.deps.registry.shaped(name, asked), result);
    return result;
  }

  private async judged(
    name: string,
    asked: Record<string, unknown>,
    started: { ran: boolean; asked?: string },
  ): Promise<ToolExecution> {
    const { registry, secrets, audit, approvals, userId, conversationId } =
      this.deps;
    // In its tool's one form from here on: every rule below, the owner's card and the audit read that, never a shorter spelling.
    const called = registry.shaped(name, asked);

    // Every handler runs inside the caller store, so a tool that asks which
    // conversation is calling gets this one, not whichever turn started last.
    const attended = this.deps.attended !== false;
    const owner = attended && this.deps.owner === true;
    const { turnId, signal } = this.deps;
    const stoppable = <T>(work: () => Promise<T>): Promise<T> => (signal ? turnStop.run(signal, work) : work());
    const inTurn = <T>(work: () => Promise<T>): Promise<T> => (turnId ? turn.run(turnId, () => stoppable(work)) : stoppable(work));
    const from = this.deps.origin;
    const placed = <T>(work: () => Promise<T>): Promise<T> => (from ? origin.run(from, work) : work());
    // Set for every call, cleared when this turn is no schedule's: a turn a
    // scheduled run started (a dispatch, a handoff) must not inherit its job.
    const job = this.deps.scheduled;
    const guest = this.deps.guest;
    // Who a vault secret's policy judges this call for.
    const who = { conversationId: conversationId ?? null, attended, guest: guest !== undefined };
    const scope = { allow: this.deps.allow, ...(this.deps.withhold ? { withhold: this.deps.withhold } : {}) };
    const taint = this.taint;
    const within = <T>(work: () => Promise<T>): Promise<T> =>
      outsideJob.run(this.deps.outside?.caller, () => upkeepRun.run(this.deps.upkeep === true, () => tainting.run(taint, () => toolScope.run(scope, () => scheduled.run(job, () => guested.run(guest, () => attendance.run(attended, () => ownership.run(owner, () => placed(() => (conversationId ? caller.run(conversationId, () => inTurn(work)) : inTurn(work)))))))))));
    const run = async (n: string, i: Record<string, unknown>, site?: string, yes?: { id: number; by: string; askedOrder?: number }, hold?: GrantHold): Promise<ToolExecution> => {
      // Placed at the last moment, so a key changed while the owner was asked is the one sent.
      const placed = placeSecrets(n, i, registry.secretSlots(n), secrets, who);
      if ("refused" in placed) return { content: placed.refused, isError: true };
      started.ran = true;
      const ended = this.deps.running?.(n);
      try {
        const bare = (): Promise<ToolExecution> => (site ? onSite.run(site, () => registry.execute(n, placed.input)) : registry.execute(n, placed.input));
        const execute = (): Promise<ToolExecution> => (hold ? onGrant.run(hold, bare) : bare());
        const watched = this.watchWrites(n, placed.input);
        // Whether this turn had read outside text before the call, not after what the call itself returns.
        const rows = this.deps.rowWrites?.watch(n, placed.input, this.taint.tainted, this.deps.scheduled);
        // Journaled from the call as stamped, its secrets still named rather than placed.
        const journaled = this.deps.undo?.(n, i, { home: this.deps.permissionContext?.(n)?.home ?? { folder: "" } });
        let done: ToolExecution;
        const began = Date.now();
        try {
          // On the owner's yes, recorded for this call as it runs; with none, on none: a yes around this call is not this call's.
          done = await within(() => approvedAs.run(yes ? { ...yes, call: callKey(n, placed.input) } : undefined, execute));
        } finally {
          journaled?.();
        }
        // Only for a host that logs step times: how long the tool itself ran, apart from the gate before it.
        const timed = this.deps.timeTools ? { ranMs: Date.now() - began } : {};
        const changed = !done.isError && rows ? rows() : [];
        // A page's element names are scrubbed as its words are: a field's label can echo what was filled in.
        const refs = done.page?.refs;
        const scrubbed = { ...done, ...timed, content: secrets.scrub(done.content), ...(refs ? { page: { ...done.page, refs: Object.fromEntries(Object.entries(refs).map(([ref, t]) => [ref, t.name !== undefined ? { ...t, name: secrets.scrub(t.name) } : t])) } } : {}) };
        this.noteRead(n, placed.input, scrubbed, changed);
        watched?.();
        return scrubbed;
      } finally {
        ended?.();
      }
    };

    /*
     * A call refused before it ran, on the record as a failed step.
     *
     * Kept out of the audit, a refusal was no step at all: a job whose
     * shell call its allow-list refused, which then ended quietly, read as
     * a clean run. Recorded with what the model asked for; secrets in it
     * are redacted by the log as any call's are.
     */
    const refuse = (content: string, args: Record<string, unknown> = called): ToolExecution => {
      audit.record({
        tool: name,
        args,
        result: content,
        isError: true,
        ...(turnId ? { turnId } : {}),
        ...(userId ? { userId } : {}),
        ...(conversationId ? { conversationId } : {}),
      });
      return { content, isError: true };
    };

    /**
     * A run let through on what its page was: held to it step by step
     * (GuardedToolsDeps.stepGate). A page that cannot be read holds a step as
     * a checkout does, unless `unreadKnown`: the owner said yes to a card that
     * told them the page could not be read (a sign-in page KOS runs no script
     * on), and only a checkout named since holds that run.
     */
    const stepGated = <T>(work: () => Promise<T>, unreadKnown = false): Promise<T> => {
      const gate = this.deps.stepGate?.(name);
      if (!gate) return work();
      return onStepGate.run(unreadKnown ? async (step) => { const why = await gate(step); return namesCheckout(why) ? why : undefined; } : gate, work);
    };

    const repeated = this.repeatGuard(name, called);
    if (repeated) return refuse(repeated);

    this.deps.onStarted?.(name, called);

    // Nothing runs while the kill switch is thrown, safe or not: a turn or a job still going when it was thrown does no more.
    if (this.deps.halted?.()) return refuse("KOS is halted (kill switch engaged): nothing runs until the owner resumes it.");

    // Enforced here too, not only in defs(): a model can name any tool it
    // likes, and an offered-but-not-executable list would be a fiction.
    if (!this.permitted(name)) return refuse(`tool not available in this conversation: ${name}`);

    // Refused before it is judged: a rule that refuses is the fence, and an
    // ask would only invite the owner to open a gate the harness keeps shut.
    // Judged inside the turn's stores, so a rule that asks who is calling hears this turn.
    const refused = await within(async () => registry.refusal(name, called));
    if (refused) return refuse(refused);

    // Judged, asked about and run as stamped: what the owner says yes to is
    // what runs, and the call can check it still holds.
    const input = await within(async () => registry.stamp(name, called));
    /** The audit's record of the call once it ran: as much of it as its tool keeps. */
    /** `args` as it ran, when KOS rewrote the call (a grant's search typed as approved). */
    const audited = (ran: ToolExecution, args: Record<string, unknown> = input): { args: Record<string, unknown>; result: string; isError: boolean } => {
      const kept = registry.audited(name, args, ran);
      return { args: kept.args, result: kept.result, isError: ran.isError };
    };

    // A secret where its tool declared no slot for one, or bound for another host: refused before anyone is asked.
    const misplaced = placeSecrets(name, input, registry.secretSlots(name), secrets, who);
    if ("refused" in misplaced) return refuse(misplaced.refused, input);

    /*
     * A call that sends a secret asks the owner every time, until the
     * secrets tools bring their own tier: no remembered yes and no Auto
     * covers it, and the ask names the secret and the host it goes to.
     * Judged inside the turn's stores: a call's reach depends on whose turn it is.
     */
    const using = secretsNamed(input);
    const sends = using.length > 0 ? `sends secret ${using.join(", ")} to ${registry.secretSlots(name)?.host?.(input) ?? "an unknown host"}` : undefined;
    const classified: RiskAssessment = sends ? { tier: "risky", escalated: true, reason: sends, asksAlways: true } : await within(async () => registry.classify(name, input));
    // A call that names a secret anywhere asks every time: Auto and remembered decisions never cover it.
    const secret = hasSecretRef(input);
    /*
     * A turn that has read what the owner did not write: a call that would
     * open a site it has not been on or set up work for later asks, and no
     * saved yes covers one that reaches outside (risk/taint.ts).
     */
    const callPlace = this.deps.permissionContext?.(name);
    const tabSite = callPlace?.browser?.site;
    const home = callPlace?.home?.folder;
    const said = owner && this.deps.ownWords === true ? this.deps.said : undefined;
    const judged = { tool: name, input, secret, ...(tabSite ? { site: tabSite } : {}), ...(said ? { said } : {}), ...(home !== undefined ? { home } : {}), ...(this.deps.upkeep ? { upkeep: true } : {}) };
    const raised = classified.tier === "safe" ? taintRaises(judged, taint) : false;
    // A grant whose cap is spent: every browser step that chooses something the page sees asks, safe or not, until the grant ends.
    const capped = name.startsWith("browser.") && conversationId && owner && !guest && grantChooses(name, input) ? this.deps.browseGrants?.live(conversationId) : undefined;
    const spent = capped !== undefined && this.deps.browseGrants!.left(capped.id) <= 0;
    // A job another program handed KOS: what its grant does not open is asked of the owner, and nothing saved covers it.
    const outside = this.deps.outside?.holds(name, input);
    const lifted: RiskAssessment = spent
      ? { tier: "risky", escalated: true, reason: CAP_SPENT, held: CAP_SPENT, neverLearned: true }
      : outside
        ? { tier: "risky", escalated: true, reason: outside, held: outside, neverLearned: true }
        : raised
          ? { tier: "risky", escalated: true, reason: raised, neverLearned: true }
          : classified;
    // What KOS's own rules put beyond a chat's Auto, beside what the tool's own says.
    const assessment = withBeyondAuto(lifted, name, input);
    // Held by the tool's own rule, as a tainted turn's call is: nothing saved covers it.
    const bar: TaintBar | false = raised ? { why: raised } : assessment.held ? { why: assessment.held } : assessment.tier === "risky" ? taintBars({ ...judged, assessment }, taint) : false;

    /*
     * Readied before it is judged on where it runs: a browser call from the
     * side panel is judged on the owner's tab, once the owner let KOS have
     * it. Not for a call that cannot run now whatever the session: a risky
     * one in a turn that only queues, or one of the strict tools, which no
     * rule covers and which the owner is asked about first, so a no there
     * never follows a prompt for a session.
     */
    const ready = async (): Promise<ToolExecution | undefined> => {
      const unready = this.deps.prepare ? await within(() => this.deps.prepare!(name)).catch((err: unknown) => (err instanceof Error ? err.message : String(err))) : undefined;
      if (unready) return refuse(unready, input);
      // A Stop while the owner was being asked: the turn has answered, and nothing runs for it now.
      // Not a refused step: a stopped turn is judged as stopped.
      if (signal?.aborted) return { content: STOPPED_RESULT, isError: true };
      return undefined;
    };
    const queuesOnly = assessment.tier === "risky" && this.deps.waitForApproval === false;
    const strict = assessment.tier === "risky" && this.deps.permissionContext?.(name)?.browser?.strict?.includes(name) === true;
    if (!queuesOnly && !strict) {
      const refused = await ready();
      if (refused) return refused;
    }
    /** Readied once the owner said yes, for a call that was asked about before it was readied. */
    const readyNow = (): Promise<ToolExecution | undefined> => (strict || queuesOnly ? ready() : Promise.resolve(undefined));

    if (assessment.tier === "risky") {
      /*
       * A browsing grant the owner gave this chat (risk/browsegrant.ts):
       * a step on its hosts that only navigates, typing nothing but one of
       * the searches the owner approved, runs as the grant's, in Ask and in
       * Auto, tainted or not, up to its cap. Never what asks every time,
       * what Auto never covers, a strict tool, a secret, or a checkout.
       */
      const grant =
        name.startsWith("browser.") && conversationId && owner && this.deps.ownWords === true && !guest && !secret && !strict && !assessment.asksAlways && !assessment.beyondAuto && !assessment.held && !this.deps.halted?.()
          ? this.deps.browseGrants?.live(conversationId)
          : undefined;
      const stopped = grant !== undefined && name === "browser.act" && this.grantRefused.size > 0 && refusedBefore(input, this.grantRefused);
      const verdict = grant ? (stopped ? { covers: false as const, why: "repeats a step the grant stopped before on the page" } : grantCovers({ tool: name, input, ...(tabSite ? { site: tabSite } : {}), ...(this.seen.targetsOf(input) ? { targets: this.seen.targetsOf(input)! } : {}) }, this.grantScope(grant, said))) : undefined;
      const grantPays = verdict?.covers ? await this.deps.beyondAutoNow?.(name, verdict.input).catch(() => PAGE_UNCHECKED) : undefined;
      // Past the grant's cap on steps, a step asks: what a choice among the page's links can spell is held to it.
      const full = grant && verdict?.covers && !grantPays ? !this.deps.browseGrants!.take(grant.id, verdict.steps) : false;
      if (grant && verdict?.covers === true && !grantPays && !full) {
        const unready = await readyNow();
        if (unready) return unready;
        // Held to the grant as it runs: each step on a granted host, each target what navigation is (risk/browsegrant.ts).
        const state: GrantRun = {};
        const hold: GrantHold = {
          allows: (url) => grantAllows(url, grant.sites),
          judge: (step, facts, index) => {
            // Ended or run out while the act ran: no further step is the grant's.
            const why = this.deps.browseGrants?.live(conversationId!)?.id !== grant.id ? "is past the end of the browsing grant" : grantStep(step, facts, index, grant.sites, state);
            if (why) this.grantRefused.add(JSON.stringify(step));
            return why;
          },
        };
        // Run as the grant wrote it: each search typed as the owner approved it.
        const granted = await run(name, verdict.input, undefined, undefined, hold);
        audit.record({ tool: name, ...audited(granted, verdict.input), ...(turnId ? { turnId } : {}), riskTier: "risky", approvedBy: `browse grant #${grant.id}`, decidedVia: BROWSE_GRANT_VIA, ...(userId ? { userId } : {}), ...(conversationId ? { conversationId } : {}) });
        this.deps.onExecuted?.(name, granted);
        return granted;
      }
      // Off the grant's sites and nothing else: the owner's yes adds them, one tap.
      const grantAdd = grant && verdict && !verdict.covers && verdict.add ? { id: grant.id, sites: verdict.add.flatMap((h) => { const g = grantSite(h); return "site" in g ? [g.site] : []; }) } : undefined;
      const adds = grantAdd && grantAdd.sites.length ? grantAdd : undefined;
      // Why the grant did not cover it, said on the card beside the rule's own reason.
      const grantWhy = full ? "the browsing grant has run as many steps as it may (60)" : grantPays ? `the browsing grant never covers a checkout: ${grantPays}` : verdict && !verdict.covers ? (adds ? `${verdict.why}; approving adds ${[...new Set(adds.sites)].join(", ")} to it` : `not under this chat's browsing grant: ${verdict.why}`) : undefined;
      /*
       * Already decided.
       *
       * Measured on a real workspace, 96 of 97 approvals were granted. A
       * decision the owner has made for this shape, in this project, is not
       * asked again: the call runs as an approved one would, and the audit
       * shows it ran as risky.
       */
      // A call past the turn's own folder is judged as one: no rule made inside it covers the call.
      const given = this.deps.permissionContext?.(name);
      const context = assessment.reached ? { ...given, reached: true } : given;
      // A chat set to Auto, for the owner's own turn: decided by auto mode, kept in the Inbox as such, and said to the model.
      const mode = this.deps.chatMode?.();
      const covered = !bar && autoCovers({ mode, assessment, ownWords: owner && this.deps.ownWords === true, strict, secret, halted: this.deps.halted?.() === true });
      // Why Auto held back after all, from what the call would act on: said on the card, so the owner knows why it asked.
      const heldBack = covered ? await this.deps.beyondAutoNow?.(name, input).catch(() => PAGE_UNCHECKED) : undefined;
      // Why a chat in Auto asks anyway, from its rules or what the call acts on: the card says so and offers no remembered yes.
      const beyond = heldBack ?? (mode?.mode === "auto" ? assessment.beyondAuto : undefined);
      if (covered && !heldBack) {
        const unready = await readyNow();
        if (unready) return unready;
        const settled = approvals.settled(
          {
            tool: name,
            args: input,
            riskTier: "risky",
            reason: assessment.reason ?? "risky tool",
            ...(userId ? { userId } : {}),
            ...(conversationId ? { conversationId } : {}),
            owner,
            attended,
            ...(context?.browser?.yours ? { yours: true } : {}),
          },
          AUTO_DECIDER,
          "auto",
        );
        this.deps.onAutoRan?.();
        this.spendGrant(name, input);
        const ran = await stepGated(() => underAuto.run(true, () => run(name, input)));
        audit.record({ tool: name, ...audited(ran), ...(turnId ? { turnId } : {}), riskTier: "risky", approvedBy: AUTO_DECIDER, decidedVia: "auto", approvalId: settled.id, ...(userId ? { userId } : {}) });
        this.deps.onExecuted?.(name, ran);
        return autoResult(ran);
      }
      // What asks every time is covered by no session's yes and no remembered decision either.
      const always = assessment.asksAlways === true || secret;
      // Only by a yes its own tool keeps (a secret's grant on this site, or for this turn): run, and audited as such.
      if (always && !bar && (await within(async () => registry.granted(name, input)))) {
        this.spendGrant(name, input);
        const granted = await run(name, input);
        audit.record({ tool: name, ...audited(granted), ...(turnId ? { turnId } : {}), riskTier: "risky", approvedBy: GRANT_DECIDER, decidedVia: "grant", ...(userId ? { userId } : {}), ...(conversationId ? { conversationId } : {}) });
        this.deps.onExecuted?.(name, granted);
        return granted;
      }
      // In a tainted turn, a call that reaches outside is the owner's to decide now: no session's yes or saved rule covers it.
      const session = !always && !bar && this.deps.autoApproves?.(name, context) === "site";
      const standing = session || (!always && !bar && this.deps.permissions?.allows(name, input, this.deps.projectSlug?.(), context) === true);
      // Learned from the owner's own decisions, never from what a turn read, and never for what may not be learned (risk/learned.ts).
      const learnedCall = { tool: name, input, assessment, guest: guest !== undefined, secret, strict, yours: context?.browser?.yours === true };
      const asker: Caller = { ...(conversationId ? { conversationId } : {}), ...(job !== undefined && this.deps.scheduledSince !== undefined ? { job: { id: job, since: this.deps.scheduledSince } } : {}) };
      const mayLearn = learnable(learnedCall);
      const learned = standing || always || !mayLearn || bar ? false : this.deps.permissions?.learned?.(name, input, asker, context) || false;
      // A browser step a learned yes would let through is read for a checkout first, as Auto's is: money is never learned.
      const pays = learned ? await this.deps.beyondAutoNow?.(name, input).catch(() => PAGE_UNCHECKED) : undefined;
      const yes = standing || (learned !== false && !pays);
      // A yes kept for a site holds on that site alone: the run checks each step against it, and one setting out elsewhere asks.
      const bound = yes ? context?.browser?.site : undefined;
      const allowed = yes && !(bound !== undefined && this.deps.leavesSite?.(name, input, bound) === true);
      if (allowed) {
        const unready = await readyNow();
        if (unready) return unready;
        this.spendGrant(name, input);
        // A learned yes was read for a checkout; a standing rule or a session's yes is the owner's for the site, checkout or not.
        const allowedResult = await (learned !== false ? stepGated(() => run(name, input, bound)) : run(name, input, bound));
        audit.record({
          tool: name,
          ...audited(allowedResult),
          ...(turnId ? { turnId } : {}),
          riskTier: "risky",
          decidedVia: session ? "session" : standing ? "rule" : learned || "rule",
          ...(userId ? { userId } : {}),
          ...(conversationId ? { conversationId } : {}),
        });
        this.deps.onExecuted?.(name, allowedResult);
        return allowedResult;
      }
      // Named now, while the caller's situation is known: the rule a yes-
      // and-remember would keep, and a picture of the page a browser action
      // is aimed at, which the arguments alone cannot show.
      // Said on the card where only the taint kept a saved yes from it: what asks every time, or is beyond Auto, says its own reason.
      const heldByTaint = !adds && bar !== false && !raised && !assessment.held && !always && !beyond;
      // Nor for what only a tainted turn asks about: untainted it runs unasked, so there is nothing to remember.
      // Nor where only what the turn read held it: no saved yes could have covered this ask, so none is offered on it.
      const named = always || beyond || raised || assessment.held || heldByTaint || adds ? undefined : this.deps.permissions?.ruleFor?.(name, input, this.deps.projectSlug?.() ?? null, context);
      // A scheduled run's Always is kept for its job alone, for what a job may keep: a named shape. One that names the whole
      // tool (a skill run, an MCP tool) is the standing Always it always was, the owner's to press; nothing learned covers it.
      const rule = job === undefined ? named : named && mayLearn && !pays ? (named.scope !== null ? { ...named, job } : named) : undefined;
      // The elements a browser step's refs point at, as the turn's looks named them, so its card names them.
      const targets = name.startsWith("browser.") ? this.seen.targetsOf(input) : undefined;
      const picture = await this.deps.pictureFor?.(name, input).catch(() => undefined);
      const site = context?.browser?.site;
      // A grant's card carries no line of the model's beside the owner's choice: its purpose is the model's words, said as such.
      const why = name === BROWSE_GRANT_TOOL ? undefined : this.deps.whyFor?.(conversationId)?.trim();
      const placing = registry.secretAsk(name, input);
      // The turn's own judgment, kept on the ask whatever the chat's mode: its path rules read the turn's home, and a
      // browser step's page is read now, which a surface listing the ask later cannot do. A page not read is said so.
      const pageSays =
        heldBack ?? pays ?? (name.startsWith("browser.") || mcpBrowserStep(name) ? await this.deps.beyondAutoNow?.(name, input).catch(() => PAGE_UNCHECKED) : undefined);
      const assessed = { beyond: assessment.beyondAuto ?? null, reached: assessment.reached === true, checkout: pageSays ?? null };
      // The picture takes a moment; a stop in it leaves nobody to show a card to.
      if (signal?.aborted) return { content: STOPPED_RESULT, isError: true };
      // A run nobody attends queues and moves on. The very same call it already has waiting in this chat's queue is that ask:
      // one row in the Inbox, however many times the run tries it. Another run's is its own.
      if (this.deps.waitForApproval === false && conversationId) {
        const same = JSON.stringify(input);
        const waiting = approvals.pending().find((a) => a.conversationId === conversationId && a.tool === name && a.args === same && (a.runId ?? null) === audit.callingRun());
        if (waiting) return { content: `Already queued for approval (#${waiting.id}). Nothing was done. It runs if the owner approves it.`, isError: false };
      }
      // Another program's turn leaves only so many asks waiting: past that nothing more is asked until the owner decides some.
      const tooMany = this.deps.outside?.full();
      if (tooMany) return refuse(tooMany, input);
      // Raised as whose turn this is, whatever carried the call here: an app's ask is kept as that app's with the row.
      const action = outsideJob.run(this.deps.outside?.caller, () => approvals.enqueue({
        assessed,
        tool: name,
        args: input,
        riskTier: "risky",
        // The rule's own words first; the old labels only where a rule has none.
        reason: adds
          ? `${grantWhy}${context?.browser?.yours ? ", in your Chrome" : ""}`
          : `${beyond ? `asked though the chat is in Auto: ${beyond}` : (assessment.reason ?? (assessment.escalated ? "argument escalation" : site ? `on ${site}` : "risky tool"))}${context?.browser?.yours ? ", in your Chrome" : ""}${heldByTaint ? `; ${bar.why !== assessment.reason ? `${bar.why}${bar.why.includes(READ_OUTSIDE) ? "" : ` ${READ_OUTSIDE}`}` : READ_OUTSIDE}, so ${TAINT_REASON}` : ""}${grantWhy ? `; ${grantWhy}` : ""}`,
        ...(userId ? { userId } : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(rule ? { rule } : {}),
        ...(assessment.reached ? { reached: true } : {}),
        ...(beyond ? { beyondAuto: true } : {}),
        ...(picture ? { picture } : {}),
        ...(why ? { why } : {}),
        ...(placing ? { secret: placing } : {}),
        ...(taint.tainted ? { taint: taint.sources } : {}),
        ...(heldByTaint ? { heldByTaint: true } : {}),
        ...(targets ? { targets } : {}),
        // The run asking, while it is going: its execution on a later yes is a step of it.
        ...(audit.callingRun() !== null ? { runId: audit.callingRun()! } : {}),
        owner,
        attended,
        ...(guest ? { guest } : {}),
        ...(job !== undefined ? { job } : {}),
        waits: this.deps.waitForApproval !== false,
        ...(context?.browser?.yours ? { yours: true } : {}),
      }));
      askRaised(action.id);
      this.deps.onQueued?.(action);

      /*
       * Nobody is waiting on an unattended run, so it does not wait either.
       *
       * A scheduled job that asked for something risky suspended here for the
       * approval window -- half an hour by default -- holding its place in
       * the work queue the whole time, and then failed by timeout because the
       * owner was asleep. The action is queued, the run says so and ends. The
       * decision executes it later, which is what approve() does for any
       * request nothing is waiting on.
       */
      if (this.deps.waitForApproval === false) {
        return {
          content: [
            `Queued for approval (#${action.id}).`,
            "Nothing was done. It runs if the owner approves it.",
          ].join(" "),
          isError: false,
        };
      }

      /*
       * Suspend here rather than end the turn.
       *
       * Returning "queued" told the model to stop and left the harness to
       * start a fresh turn on approval. That fresh turn cleared the live view,
       * ran the tool a second time under its own bubble, and made several
       * calls queued at once impossible to resolve together. Waiting keeps one
       * turn, one bubble, and one result: the owner's decision arrives and the
       * call carries on from where it was.
       */
      /*
       * A stop while waiting lapses the ask, as the wait running out does: a
       * turn that has gone has nothing to carry on with, and a yes given
       * later would run the call for nobody.
       */
      const lapse = (): void => void approvals.lapse(action.id, signal?.reason === KILL_SWITCH_STOP ? "kill-switch" : "stopped");
      signal?.addEventListener("abort", lapse, { once: true });
      if (signal?.aborted) lapse();
      const decision = await approvals.waitFor(
        action.id,
        this.deps.approvalTimeoutMs ?? DEFAULT_APPROVAL_WAIT_MS,
      );
      signal?.removeEventListener("abort", lapse);
      this.deps.onDecided?.(action, decision);

      if (decision !== "approved") {
        // The owner was there to be asked, and said no or let it lapse: making the call again is asking again, not a repeat.
        // A run nobody attends never gets here: what it queues counts as a try, so it cannot queue the same thing over and over.
        started.asked = repeatKey(name, called);
        return { content: undoneResult(decision === "denied" ? "denied" : "expired", summarizeAction(name, input)), isError: false };
      }

      // A key's yes creates only: the write refuses a file that has appeared since, and it holds no burst.
      const createOnly = approvals.takeCreateOnly(action.id);
      // The owner's yes holds for the same step in this chat a short while: a burst of one kind of work asks once.
      // Not in a run nobody started (a schedule's): there Approve is for this run alone, and Always is the job's.
      // Nor for a key's yes: it was given for one new file, never for writes over the folder's others.
      if (attended && conversationId && mayLearn && !assessment.reached && !bar && !createOnly) this.deps.permissions?.holdBurst?.(conversationId, name, input, context);
      // The owner's yes to a step off the grant's sites adds them to it.
      if (adds) (this.deps.grantAdded ?? ((id, hosts) => this.deps.browseGrants?.addSites(id, hosts)))(adds.id, adds.sites);
      const unready = await readyNow();
      if (unready) return unready;
      const decided = approvals.get(action.id);
      this.spendGrant(name, input);
      const approvedInput = createOnly ? { ...input, createOnly: true } : input;
      // The owner's yes was to these steps on the page the card showed. A card that named a checkout covers one; a card that
      // named none, or whose page could not be read, is held to a reading at each step, the first too: the yes may be minutes old.
      const approved = (): Promise<ToolExecution> => run(name, approvedInput, undefined, { id: action.id, by: decided?.decidedBy ?? userId ?? "owner", askedOrder: askOrder(action.id) });
      const approvedRun = await (namesCheckout(pageSays) ? approved() : stepGated(approved, pageSays !== undefined));
      audit.record({
        tool: name,
        ...audited(approvedRun),
        ...(turnId ? { turnId } : {}),
        riskTier: "risky",
        decidedVia: decided?.decidedVia ?? null,
        approvalId: action.id,
        ...(userId ? { userId } : {}),
        ...(conversationId ? { conversationId } : {}),
      });
      this.deps.onExecuted?.(name, approvedRun);
      // A browser step approved one by one, with no grant in this chat: the model is told a grant asks once.
      const hint = name.startsWith("browser.") && owner && !guest && conversationId && this.deps.browseGrants && !this.deps.browseGrants.live(conversationId);
      const shown = approvedResult(approvedRun);
      return hint ? { ...shown, content: `${shown.content}\n${GRANT_HINT}` } : shown;
    }

    this.spendGrant(name, input);

    // Safe: run (secrets placed as it starts) and audit.
    const result = await run(name, input);
    audit.record({
      tool: name,
      ...audited(result), // pre-injection; AuditLog also redacts defensively
      ...(turnId ? { turnId } : {}),
      riskTier: "safe",
      ...(userId ? { userId } : {}),
      ...(conversationId ? { conversationId } : {}),
    });
    this.deps.onExecuted?.(name, result);
    return result;
  }
}
