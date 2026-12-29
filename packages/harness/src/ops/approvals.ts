import { FULL_ACCESS, readSources, type AskSecret, type AskTargets, type DecidedVia, type LapseVia, type RefTarget, type TaintSource } from "@kos/shared";

import type { ToolRegistry } from "../agent/registry.js";
import type { GuestOrigin } from "../kernel/caller.js";
import type { RiskTier } from "../risk/tiers.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import type { Db } from "../store/db.js";

/** Expired: nobody decided in time. Reads as a refusal to the caller, and says why. */
export type ApprovalStatus = "pending" | "approved" | "denied" | "expired";

export interface EnqueueInput {
  tool: string;
  args: Record<string, unknown>;
  riskTier: RiskTier;
  reason?: string;
  userId?: string;
  /**
   * Which conversation asked. Approving has to resume the agent that was
   * waiting, and that is not always the primary one.
   */
  conversationId?: string;
  /** The rule a yes-and-remember would keep, named when the call was queued: for a scheduled run's ask, kept for its job alone. */
  rule?: { tool: string; scope: string | null; project: string | null; job?: number };
  /** A picture of what the call would act on: a browser tab, base64 JPEG. */
  picture?: string;
  /** What the agent said just before it asked: the reason, in its own words. */
  why?: string;
  /** Whether the turn that asked was the owner's own, and attended: what an orphaned approval runs as. */
  owner?: boolean;
  attended?: boolean;
  /** The guest's room, when a guest's words started the asking turn: an orphaned approval reaches no further. */
  guest?: GuestOrigin;
  /** What the asking turn was given: the turn a decision resumes has that and no more. */
  reach?: TurnReach;
  /** The asking turn holds for the answer, so the ask lapses with the approval window rather than the inbox's hours. */
  waits?: boolean;
  /** A browser call that acts in the owner's own Chrome, not KOS's browser. */
  yours?: boolean;
  /** The call reaches past the asking turn's own folder: a yes to it is never remembered. */
  reached?: boolean;
  /** Asked though the chat is in Auto, for what Auto never covers: no remembered yes is offered for it. */
  beyondAuto?: boolean;
  /** A yes is as good as full access: it is given only on the opened card. */
  fullAccess?: boolean;
  /** The secret the call would place, and where, for its card; never a value. */
  secret?: AskSecret;
  /** The scheduled job whose run asked: a yes to it becomes that job's consent. */
  job?: number;
  /** What the asking turn had read that the owner did not write (risk/taint.ts): said on its card, and carried by the turn a decision resumes. */
  taint?: readonly TaintSource[];
  /** Only what the turn read kept Auto or a saved yes from covering it: its card says so plainly. */
  heldByTaint?: boolean;
  /** The elements a browser call's refs point at, as the turn's looks named them, for its card. */
  targets?: AskTargets;
  /** The run whose call asked: an approved execution later is a step of it. */
  runId?: number;
  /** How the asking turn judged the call, whatever the chat's mode: kept so a surface reads it as the turn did. */
  assessed?: AskAssessed;
  /** What the tool was as it was asked about (ToolMeta.is), for one that can change while the ask waits. */
  toolIs?: string;
}

/** What a turn was given past its chat's own tools: restricted ones, and a scope in place of the chat's. */
export interface TurnReach {
  grant?: string[];
  allow?: string[];
}

/**
 * The asking turn's judgment of a call, kept on its ask whatever the chat's
 * mode: why its rules put it beyond Auto (null for nothing), whether it
 * reached past the turn's own folder, and what the page said of a checkout
 * (null when not read or not one). Path rules read the turn's own home, which
 * a later read outside the turn cannot.
 */
export interface AskAssessed {
  beyond: string | null;
  reached: boolean;
  checkout: string | null;
}

export interface PendingAction {
  id: number;
  tool: string;
  args: string;
  riskTier: RiskTier;
  reason: string | null;
  status: ApprovalStatus;
  userId: string | null;
  conversationId: string | null;
  requestedAt: number;
  decidedAt: number | null;
  decidedBy: string | null;
  /** The rule a yes-and-remember keeps, if the call's shape can be named. */
  rule: { tool: string; scope: string | null; project: string | null; job?: number } | null;
  /** There is a picture of what it would act on; fetched on its own, it is big. */
  picture: boolean;
  /** The agent's words before the ask, so the ask reads as a sentence and not a command. */
  why: string | null;
  /**
   * Who the asking turn was to the fences. An approval nobody is waiting on
   * any more runs as that turn would have, no more: the owner's reach only
   * if it was the owner's own turn. False for a row from before these were kept.
   */
  owner: boolean;
  attended: boolean;
  /** The guest's room, when a guest's words started the asking turn; null otherwise, and for a row from before. */
  guest: GuestOrigin | null;
  /** What the asking turn was given; null outside a turn, and for a row from before. */
  reach: TurnReach | null;
  /** Whether a turn held for the answer: its ask lapses with the approval window, not the inbox's. False for a row from before. */
  waits: boolean;
  /** A browser ask in the owner's own Chrome, as it was when raised. False for a row from before. */
  yours: boolean;
  /** Reaches past the asking turn's own folder, so no rule is made from a yes to it. */
  reached: boolean;
  /** Asked though the chat was in Auto, for what Auto never covers. False for a row from before. */
  beyondAuto: boolean;
  /** A yes is as good as full access: given only on the opened card, never typed. */
  fullAccess: boolean;
  /** The secret a secrets tool's ask places, for its card; null for every other ask. */
  secret: AskSecret | null;
  /** Where the decision came from (see DecidedVia); null while pending, and for a row from before this was kept. */
  decidedVia: DecidedVia | null;
  /** The paired device a decision was pressed on, by id, when one was. */
  decidedDevice: string | null;
  /** When the turn that waited on it went, for an ask kept to run with none waiting; null otherwise. */
  detachedAt: number | null;
  /** The scheduled job whose run asked, when one did. */
  job: number | null;
  /** What the asking turn had read that the owner did not write; null for an untainted turn, and for a row from before. */
  taint: TaintSource[] | null;
  /** Only that reading kept Auto or a saved yes from covering it. False for a row from before. */
  heldByTaint: boolean;
  /** The elements a browser call's refs point at, as the turn's looks named them; null when it names none, and for a row from before. */
  targets: AskTargets | null;
  /** The run whose call asked; null for an ask outside a run, and for a row from before this was kept. */
  runId: number | null;
  /** The approved ask this one asks again (from Runs, after it failed); null for every other. */
  againOf: number | null;
  /** The asking turn's judgment, as raised; null for an ask raised before it was kept, or outside a turn. */
  assessed: AskAssessed | null;
  /** What the tool was as it was asked about; absent for KOS's own tools, and for a row from before. */
  toolIs?: string;
  /** Said yes to, and then refused before its call ran (the kill switch, its tool's own rule). */
  unrun?: true;
}

/** Where a decision was taken: the surface or rule (see DecidedVia), and the paired device, when one pressed it. */
export interface DecidedHow {
  via: DecidedVia;
  device?: string;
}

/**
 * When an ask lapses, for a card to count down to: a turn held for the
 * answer gives up after the approval window; an ask nothing waits on (a
 * schedule's, a build's) stays in the inbox for its hours.
 */
export function approvalExpiry(action: Pick<PendingAction, "requestedAt" | "waits">, windows: { approvalMinutes: number; approvalExpiryHours: number }, awaited = true): number {
  // A turn that held for the answer and has since stopped no longer gives up on it: the ask keeps the inbox's hours.
  return action.requestedAt + (action.waits && awaited ? windows.approvalMinutes * 60_000 : windows.approvalExpiryHours * 3_600_000);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pending_actions (
  id INTEGER PRIMARY KEY,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  risk_tier TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  user_id TEXT,
  conversation_id TEXT,
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT
);
`;

interface Row {
  id: number;
  tool: string;
  args: string;
  risk_tier: string;
  reason: string | null;
  status: string;
  user_id: string | null;
  conversation_id: string | null;
  requested_at: number;
  decided_at: number | null;
  decided_by: string | null;
  rule: string | null;
  has_picture: number;
  why: string | null;
  owner: number;
  attended: number;
  guest: string | null;
  waits: number;
  yours: number;
  reached: number;
  beyond_auto: number;
  full_access: number;
  secret: string | null;
  decided_via: string | null;
  decided_device: string | null;
  detached_at: number | null;
  job: number | null;
  taint: string | null;
  held_by_taint: number;
  targets: string | null;
  run_id?: number | null;
  again_of?: number | null;
  assessed: string | null;
  tool_is?: string | null;
  unrun?: number | null;
  reach?: string | null;
}

/** The columns added since the table was first made, in the order they came. */
const APPROVAL_COLUMNS = ["conversation_id", "rule", "picture", "why", "owner", "attended", "guest", "waits", "yours", "reached", "beyond_auto", "secret", "decided_via", "decided_device", "detached_at", "job", "taint", "held_by_taint", "targets", "run_id", "again_of", "assessed", "full_access", "tool_is", "unrun", "reach"] as const;

/** Every column a listed action needs: the picture is only whether there is one, read on its own when shown. */
const LIST_COLUMNS = `id, tool, args, risk_tier, reason, status, user_id, conversation_id, requested_at, decided_at, decided_by, rule, (picture IS NOT NULL) AS has_picture, why, owner, attended, guest, waits, yours, reached, beyond_auto, secret, decided_via, decided_device, detached_at, job, taint, held_by_taint, targets, run_id, again_of, assessed, full_access, tool_is, unrun, reach`;

/** The most decided asks one page may hold. */
export const DECIDED_MAX = 500;

/** One page of the decided history: after a row, of one outcome, matching some words. */
export interface DecidedPage {
  limit?: number;
  before?: { decidedAt: number; id: number };
  status?: Exclude<ApprovalStatus, "pending">;
  q?: string;
}

/** A stored guest's room; a row without its chat reaches no chat of its own. */
function guestOf(stored: { project: string | null; chat?: string; home?: string }): GuestOrigin {
  return { project: stored.project ?? undefined, chat: stored.chat ?? "", ...(stored.home ? { home: stored.home } : {}) };
}

function toAction(row: Row): PendingAction {
  return {
    id: row.id,
    tool: row.tool,
    args: row.args,
    riskTier: row.risk_tier as RiskTier,
    reason: row.reason,
    status: row.status as ApprovalStatus,
    userId: row.user_id,
    conversationId: row.conversation_id,
    requestedAt: row.requested_at,
    rule: row.rule ? (JSON.parse(row.rule) as PendingAction["rule"]) : null,
    picture: row.has_picture === 1,
    why: row.why ?? null,
    owner: row.owner === 1,
    attended: row.attended === 1,
    guest: row.guest === null ? null : guestOf(JSON.parse(row.guest) as { project: string | null; chat?: string; home?: string }),
    reach: row.reach ? (JSON.parse(row.reach) as TurnReach) : null,
    waits: row.waits === 1,
    yours: row.yours === 1,
    reached: row.reached === 1,
    beyondAuto: row.beyond_auto === 1,
    fullAccess: row.full_access === 1,
    secret: row.secret ? (JSON.parse(row.secret) as AskSecret) : null,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by,
    decidedVia: row.decided_via,
    decidedDevice: row.decided_device,
    detachedAt: row.detached_at,
    job: row.job,
    taint: taintOf(row.taint),
    heldByTaint: row.held_by_taint === 1,
    targets: targetsOf(row.targets),
    runId: row.run_id ?? null,
    againOf: row.again_of ?? null,
    assessed: assessedOf(row.assessed),
    ...(row.tool_is ? { toolIs: row.tool_is } : {}),
    ...(row.unrun ? { unrun: true as const } : {}),
  };
}

/** A stored judgment, read back: of its shape, or none. */
function assessedOf(stored: string | null): AskAssessed | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored) as Partial<AskAssessed>;
    if (!v || typeof v !== "object" || typeof v.reached !== "boolean") return null;
    // Anything but a reason or a plain null is not a judgment that found nothing: read as one that could not be read.
    const beyond = v.beyond === null ? null : typeof v.beyond === "string" ? v.beyond : "its judgment could not be read";
    const checkout = v.checkout === null || v.checkout === undefined ? null : typeof v.checkout === "string" ? v.checkout : "its page could not be read";
    return { beyond, reached: v.reached, checkout };
  } catch {
    return null;
  }
}

/** Stored targets, read back: those of their shape, none when none are left. */
function targetsOf(stored: string | null): AskTargets | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const out: Record<string, RefTarget> = {};
    for (const [ref, t] of Object.entries(v as Record<string, unknown>)) {
      const { role, name } = (t ?? {}) as { role?: unknown; name?: unknown };
      if (!/^e\d+$/.test(ref) || typeof role !== "string") continue;
      out[ref] = typeof name === "string" ? { role, name } : { role };
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

/** What a stored taint reads as when it cannot be read back: still a taint, never none. */
const UNREADABLE_TAINT: readonly TaintSource[] = Object.freeze([Object.freeze({ kind: "stored", where: "a record of what it read that KOS could not read back" })]);

/** A stored taint read back; no taint only when none was stored, and one kept but unreadable (or of kinds no longer known) is still one. */
function taintOf(stored: string | null): TaintSource[] | null {
  if (!stored) return null;
  try {
    const sources = readSources(JSON.parse(stored));
    return sources.length ? sources : [...UNREADABLE_TAINT];
  } catch {
    return [...UNREADABLE_TAINT];
  }
}

/** A command by its chat and its line: how long it may take, or what it says it is for, makes it no other command. */
function stoppedKey(a: PendingAction): string {
  let line: unknown;
  try {
    line = (JSON.parse(a.args) as Record<string, unknown> | null)?.["command"];
  } catch {
    line = undefined;
  }
  return JSON.stringify([a.conversationId, a.tool, line ?? a.args]);
}

/**
 * The approval queue: risky actions land here and wait for the user to
 * approve/deny via a channel (Discord buttons) or the dashboard. Args are
 * redacted through the secrets registry so the queue never stores key values.
 */
export class ApprovalQueue {
  /** Turns suspended on a decision, by pending-action id. */
  private readonly waiters = new Map<number, (status: ApprovalStatus) => void>();

  /**
   * Told when an action is decided.
   *
   * A build blocked on a permission prompt polled the row every 500ms, which
   * is a busy loop that also makes the owner wait up to half a second after
   * they have already answered. Listeners are woken the moment the decision
   * lands instead.
   */
  private readonly listeners = new Set<(action: PendingAction) => void>();

  onDecided(listener: (action: PendingAction) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  constructor(
    private readonly db: Db,
    private readonly secrets?: SecretsRegistry,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    // Added in place so a workspace with queued actions keeps them; the check and the change in one IMMEDIATE transaction,
    // so two processes opening one workspace cannot both add a column.
    const have = (): Set<string> => new Set((this.db.prepare(`PRAGMA table_info(pending_actions)`).all() as { name: string }[]).map((c) => c.name));
    const present = have();
    // Read first, so an open that needs nothing takes no write lock.
    if (!APPROVAL_COLUMNS.every((c) => present.has(c))) this.db.transaction(() => {
      const columns = have();
      if (!columns.has("conversation_id")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN conversation_id TEXT`);
      }
      if (!columns.has("rule")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN rule TEXT`);
      }
      if (!columns.has("picture")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN picture TEXT`);
      }
      if (!columns.has("why")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN why TEXT`);
      }
      // A row from before is nobody's turn in particular: neither the owner's nor attended.
      if (!columns.has("owner")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN owner INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("attended")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN attended INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("guest")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN guest TEXT`);
      }
      if (!columns.has("waits")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN waits INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("yours")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN yours INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("reached")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN reached INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("beyond_auto")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN beyond_auto INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("secret")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN secret TEXT`);
      }
      // Where each decision came from; a row from before reads as unknown.
      if (!columns.has("decided_via")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN decided_via TEXT`);
      }
      if (!columns.has("decided_device")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN decided_device TEXT`);
      }
      if (!columns.has("detached_at")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN detached_at INTEGER`);
      }
      if (!columns.has("job")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN job INTEGER`);
      }
      if (!columns.has("taint")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN taint TEXT`);
      }
      if (!columns.has("held_by_taint")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN held_by_taint INTEGER NOT NULL DEFAULT 0`);
      }
      if (!columns.has("targets")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN targets TEXT`);
      }
      // The run whose call asked, so the approved execution is a step of that run.
      if (!columns.has("run_id")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN run_id INTEGER`);
      }
      // The approved ask a copy asks again, so one is never asked twice at once.
      if (!columns.has("again_of")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN again_of INTEGER`);
      }
      if (!columns.has("assessed")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN assessed TEXT`);
      }
      // An ask waiting through the upgrade says it in its reason alone.
      if (!columns.has("full_access")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN full_access INTEGER NOT NULL DEFAULT 0`);
        this.db.prepare(`UPDATE pending_actions SET full_access = 1 WHERE status = 'pending' AND instr(reason, ?) > 0`).run(FULL_ACCESS);
      }
      if (!columns.has("tool_is")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN tool_is TEXT`);
      }
      if (!columns.has("unrun")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN unrun INTEGER`);
      }
      if (!columns.has("reach")) {
        this.db.exec(`ALTER TABLE pending_actions ADD COLUMN reach TEXT`);
      }
    }).immediate();
    // The decided history is read by outcome and time, a page at a time: one outcome by the first,
    // every outcome (the Inbox's default page, and its mark) by the second, which holds only what was decided.
    this.db.exec(`CREATE INDEX IF NOT EXISTS pending_actions_status_decided ON pending_actions (status, decided_at, id)`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS pending_actions_decided ON pending_actions (decided_at, id) WHERE status != 'pending'`);
  }

  /** The picture queued with an action, if one was: base64 JPEG. */
  pictureOf(id: number): string | undefined {
    const row = this.db.prepare(`SELECT picture FROM pending_actions WHERE id = ?`).get(id) as { picture: string | null } | undefined;
    return row?.picture ?? undefined;
  }

  enqueue(input: EnqueueInput): PendingAction {
    const argsJson = JSON.stringify(input.args);
    const args = this.secrets ? this.secrets.redact(argsJson) : argsJson;
    const info = this.db
      .prepare(
        `INSERT INTO pending_actions (tool, args, risk_tier, reason, user_id, conversation_id, requested_at, rule, picture, why, owner, attended, guest, waits, yours, reached, beyond_auto, secret, job, taint, held_by_taint, targets, run_id, assessed, full_access, tool_is, reach)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.tool,
        args,
        input.riskTier,
        input.reason ?? null,
        input.userId ?? null,
        input.conversationId ?? null,
        this.now(),
        input.rule ? JSON.stringify(input.rule) : null,
        input.picture ?? null,
        input.why?.trim() ? input.why.trim() : null,
        input.owner === true ? 1 : 0,
        input.attended === true ? 1 : 0,
        input.guest ? JSON.stringify({ project: input.guest.project ?? null, chat: input.guest.chat, ...(input.guest.home ? { home: input.guest.home } : {}) }) : null,
        input.waits === true ? 1 : 0,
        input.yours === true ? 1 : 0,
        input.reached === true ? 1 : 0,
        input.beyondAuto === true ? 1 : 0,
        input.secret ? JSON.stringify(input.secret) : null,
        input.job ?? null,
        input.taint?.length ? (this.secrets ? this.secrets.redact(JSON.stringify(input.taint)) : JSON.stringify(input.taint)) : null,
        input.heldByTaint === true ? 1 : 0,
        input.targets ? (this.secrets ? this.secrets.redact(JSON.stringify(input.targets)) : JSON.stringify(input.targets)) : null,
        input.runId ?? null,
        input.assessed ? JSON.stringify(input.assessed) : null,
        input.fullAccess === true ? 1 : 0,
        input.toolIs ?? null,
        input.reach ? JSON.stringify(input.reach) : null,
      );
    return this.get(Number(info.lastInsertRowid))!;
  }

  /**
   * A call decided as it was raised, kept in the decided history: one a
   * chat's Auto mode let through, by `decidedBy`. Nobody waits on it and
   * nobody is told, since nothing is being asked.
   */
  settled(input: EnqueueInput, decidedBy: string, via: DecidedVia): PendingAction {
    const action = this.enqueue(input);
    this.db.prepare(`UPDATE pending_actions SET status = 'approved', decided_at = requested_at, decided_by = ?, decided_via = ? WHERE id = ?`).run(decidedBy, via, action.id);
    return this.get(action.id)!;
  }

  get(id: number): PendingAction | undefined {
    const row = this.db
      .prepare(`SELECT ${LIST_COLUMNS} FROM pending_actions WHERE id = ?`)
      .get(id) as Row | undefined;
    return row ? toAction(row) : undefined;
  }

  /**
   * An approved ask, asked again: a copy waiting on the owner as it was
   * asked, its run, its chat, its taint and what barred it carried over, and
   * its fate with them: one a turn held for is marked as having no turn now.
   * Never run until it is said yes to again. Whether it may be asked again
   * (askAgainRefusal) is the caller's to judge first. A new ask is of the
   * tool as it is now (`toolIs`); as it was, while it is not here to tell.
   */
  again(id: number, toolIs?: string): PendingAction | undefined {
    const was = this.get(id);
    if (!was) return undefined;
    const kept = `tool, args, risk_tier, reason, user_id, conversation_id, rule, picture, why, owner, attended, guest, waits, yours, reached, beyond_auto, secret, job, taint, held_by_taint, targets, run_id, assessed, full_access, reach`;
    const info = this.db
      .prepare(`INSERT INTO pending_actions (${kept}, tool_is, requested_at, detached_at, again_of) SELECT ${kept}, COALESCE(?, tool_is), ?, CASE WHEN waits = 1 THEN ? END, id FROM pending_actions WHERE id = ?`)
      .run(toolIs ?? null, this.now(), this.now(), id);
    return this.get(Number(info.lastInsertRowid));
  }

  /** The copy of an ask that is waiting on the owner or was said yes to: while one is, the ask is not asked again. */
  copyOf(id: number): PendingAction | undefined {
    const row = this.db.prepare(`SELECT ${LIST_COLUMNS} FROM pending_actions WHERE again_of = ? AND status IN ('pending', 'approved') ORDER BY id DESC LIMIT 1`).get(id) as Row | undefined;
    return row ? toAction(row) : undefined;
  }

  /**
   * For these asks, in one read: which are still on record, and the copy
   * each was asked again as (waiting or said yes to), by the ask's id.
   */
  copiesAndKept(ids: readonly number[]): { kept: Set<number>; copies: Map<number, number> } {
    const list = JSON.stringify([...new Set(ids)]);
    const kept = new Set(this.db.prepare(`SELECT id FROM pending_actions WHERE id IN (SELECT value FROM json_each(?))`).pluck().all(list) as number[]);
    const rows = this.db.prepare(`SELECT again_of AS of, MAX(id) AS copy FROM pending_actions WHERE again_of IN (SELECT value FROM json_each(?)) AND status IN ('pending', 'approved') GROUP BY again_of`).all(list) as { of: number; copy: number }[];
    return { kept, copies: new Map(rows.map((r) => [r.of, r.copy])) };
  }

  /** When an ask was first asked: its own time, or for a copy asked again, the time of the ask it copies, however many back. */
  firstAskedAt(id: number): number | undefined {
    let at: PendingAction | undefined = this.get(id);
    for (const seen = new Set<number>(); at?.againOf != null && !seen.has(at.id); ) {
      seen.add(at.id);
      const was = this.get(at.againOf);
      if (!was) break;
      at = was;
    }
    return at?.requestedAt;
  }

  /**
   * What was decided, newest first, a page at a time: approved, denied or
   * lapsed, so a reference to an old ask still lands.
   *
   * The Inbox read the latest 500 whole on every poll, pictures and all,
   * which on a busy workspace was megabytes a few seconds apart. A page
   * names its columns (never the picture), starts after the last row of the
   * one before it, and can be held to one outcome or a few words.
   */
  decided(page: DecidedPage = {}): PendingAction[] {
    const where = [`status ${page.status ? "= ?" : "!= 'pending'"}`];
    const params: (string | number)[] = page.status ? [page.status] : [];
    if (page.before) {
      where.push(`(decided_at < ? OR (decided_at = ? AND id < ?))`);
      params.push(page.before.decidedAt, page.before.decidedAt, page.before.id);
    }
    const q = page.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(`(tool LIKE ? ESCAPE '\\' OR args LIKE ? ESCAPE '\\' OR reason LIKE ? ESCAPE '\\' OR why LIKE ? ESCAPE '\\' OR id = ?)`);
      params.push(like, like, like, like, Number(q.replace(/^#/, "")) || -1);
    }
    const limit = Math.max(1, Math.min(DECIDED_MAX, Math.floor(page.limit ?? 25)));
    const rows = this.db
      .prepare(`SELECT ${LIST_COLUMNS} FROM pending_actions WHERE ${where.join(" AND ")} ORDER BY decided_at DESC, id DESC LIMIT ?`)
      .all(...params, limit) as Row[];
    return rows.map(toAction);
  }

  /** How many were decided, by outcome, for the Inbox's filters. */
  decidedCounts(): Record<Exclude<ApprovalStatus, "pending">, number> {
    const counts = { approved: 0, denied: 0, expired: 0 };
    const rows = this.db.prepare(`SELECT status, COUNT(*) AS n FROM pending_actions WHERE status != 'pending' GROUP BY status`).all() as { status: string; n: number }[];
    for (const r of rows) if (r.status in counts) counts[r.status as keyof typeof counts] = r.n;
    return counts;
  }

  /** What the decided history looks like right now, so a reader can tell whether it changed without reading it. */
  decidedMark(): { total: number; latest: number | null } {
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM pending_actions WHERE status != 'pending'`).get() as { n: number }).n;
    const last = this.db.prepare(`SELECT id FROM pending_actions WHERE status != 'pending' ORDER BY decided_at DESC, id DESC LIMIT 1`).get() as { id: number } | undefined;
    return { total, latest: last?.id ?? null };
  }

  /**
   * A chat's asks since a moment that ended without running: denied, or
   * lapsed with nobody deciding. Such a call is never in the audit log, so
   * a run judged by its steps alone read as clean when what it was for
   * never happened.
   */
  unrunSince(conversationId: string, since: number): PendingAction[] {
    const rows = this.db
      .prepare(`SELECT ${LIST_COLUMNS} FROM pending_actions WHERE conversation_id = ? AND requested_at >= ? AND status IN ('denied', 'expired') ORDER BY id`)
      .all(conversationId, since) as Row[];
    return rows.map(toAction);
  }

  pending(): PendingAction[] {
    const rows = this.db
      .prepare(
        `SELECT ${LIST_COLUMNS} FROM pending_actions WHERE status = 'pending' ORDER BY id`,
      )
      .all() as Row[];
    return rows.map(toAction);
  }

  /**
   * Wait for the owner to decide about one action.
   *
   * A queued call used to end the turn: the model was told to stop, and
   * approving started a fresh turn to continue. That is why the live view
   * emptied on approval, why a second tool bubble appeared for the same call,
   * and why several calls queued at once could not be resolved together.
   * Awaiting instead suspends the turn where it stands, so it carries on with
   * the real result in the same breath.
   *
   * Bounded, because a turn that waits forever holds its conversation's queue
   * forever. A decision that never comes reads as a refusal, and the ask
   * lapses with the wait: it left the inbox and every prompt for it settled
   * the moment the turn stopped waiting, rather than sitting there for a
   * decision nothing would act on.
   */
  waitFor(id: number, timeoutMs: number): Promise<ApprovalStatus> {
    const current = this.get(id);
    if (current && current.status !== "pending") {
      return Promise.resolve(current.status);
    }
    return new Promise<ApprovalStatus>((resolve) => {
      const timer = setTimeout(() => {
        // Deciding wakes the waiter set below; only a race with a real
        // decision leaves nothing to wake, and then that decision stands.
        if (!this.lapse(id, "timeout")) {
          this.waiters.delete(id);
          resolve(this.get(id)?.status ?? "expired");
        }
      }, timeoutMs);
      // Unref so a pending decision cannot keep the process alive on its own.
      if (typeof timer === "object" && "unref" in timer) timer.unref();
      this.waiters.set(id, (status) => {
        clearTimeout(timer);
        this.waiters.delete(id);
        resolve(status);
      });
    });
  }

  /** A decided action's arguments, as its tool keeps them on the record: less than its card showed. */
  restate(id: number, args: Record<string, unknown>): void {
    this.db.prepare(`UPDATE pending_actions SET args = ? WHERE id = ? AND status != 'pending'`).run(this.secrets ? this.secrets.redact(JSON.stringify(args)) : JSON.stringify(args), id);
  }

  /** Asks approved to create only (a key's yes to a new file): their write refuses a file that is there. In memory: the run follows at once. */
  private readonly createOnlyIds = new Set<number>();

  markCreateOnly(id: number): void {
    this.createOnlyIds.add(id);
  }

  /** Whether this ask's yes may only create, spent as it is read. */
  takeCreateOnly(id: number): boolean {
    return this.createOnlyIds.delete(id);
  }

  /** Asks approved off their card: the waiting turn runs the call as Auto would. In memory: the run follows at once. */
  private readonly heldIds = new Set<number>();

  markHeld(id: number): void {
    this.heldIds.add(id);
  }

  /** Whether this ask's yes was given off its card, spent as it is read. */
  takeHeld(id: number): boolean {
    return this.heldIds.delete(id);
  }

  /** Commands a held yes let through that its hold then stopped, by chat. In memory: forgotten, such an ask is only held again. */
  private readonly stoppedCalls = new Set<string>();

  noteStopped(id: number): void {
    const row = this.get(id);
    if (row) this.stoppedCalls.add(stoppedKey(row));
  }

  /** Whether this same command was let through off its card in this chat before, and stopped by its hold. */
  stoppedBefore(action: PendingAction): boolean {
    return this.stoppedCalls.has(stoppedKey(action));
  }

  /** Whether a turn is currently suspended on this action. */
  isAwaited(id: number): boolean {
    return this.waiters.has(id);
  }

  /** The asks a turn of this process is suspended on, by id. */
  awaited(): number[] {
    return [...this.waiters.keys()];
  }

  /**
   * Asks a turn held for that no turn of this process waits on, and that
   * were not yet kept to run detached: what a restart leaves behind.
   */
  orphaned(): PendingAction[] {
    const rows = this.db
      .prepare(`SELECT ${LIST_COLUMNS} FROM pending_actions WHERE status = 'pending' AND waits = 1 AND detached_at IS NULL ORDER BY id`)
      .all() as Row[];
    return rows.map(toAction).filter((a) => !this.waiters.has(a.id));
  }

  approve(id: number, decidedBy: string, how: DecidedHow): PendingAction | undefined {
    return this.decide(id, "approved", decidedBy, how);
  }

  deny(id: number, decidedBy: string, how: DecidedHow): PendingAction | undefined {
    return this.decide(id, "denied", decidedBy, how);
  }

  /** An ask nothing will act on any more, settled as lapsed, and why: the wait ran out, the turn waiting on it was stopped. */
  lapse(id: number, via: LapseVia): PendingAction | undefined {
    return this.decide(id, "expired", via, { via });
  }

  /** A yes whose call was refused before it ran: approved still, and never read as run. */
  markUnrun(id: number): void {
    this.db.prepare(`UPDATE pending_actions SET unrun = 1 WHERE id = ? AND status = 'approved'`).run(id);
  }

  /** A yes whose call never ran and never will, its chat deleted while it waited its turn: lapsed as that chat's other asks are. */
  lapseUnrun(id: number): PendingAction | undefined {
    return this.decide(id, "expired", "chat-deleted", { via: "chat-deleted" }, "approved");
  }

  /**
   * An ask kept pending though the turn that waited on it has gone: a yes
   * runs it for nobody waiting, so its card says so first. Returns it, or
   * undefined when it is no longer pending.
   */
  detach(id: number): PendingAction | undefined {
    const info = this.db.prepare(`UPDATE pending_actions SET detached_at = ? WHERE id = ? AND status = 'pending' AND detached_at IS NULL`).run(this.now(), id);
    return info.changes === 0 ? undefined : this.get(id);
  }

  /**
   * Asks nobody has answered in a long while lapse. An unattended run queues
   * its ask and moves on, and a turn cut by a restart leaves its ask behind;
   * either way the inbox is for today's decisions, not last week's.
   */
  expire(maxAgeMs: number): PendingAction[] {
    const rows = this.db
      .prepare(`SELECT id FROM pending_actions WHERE status = 'pending' AND requested_at <= ? ORDER BY id`)
      .all(this.now() - maxAgeMs) as { id: number }[];
    return rows.map((r) => this.lapse(r.id, "timeout")).filter((a): a is PendingAction => a !== undefined);
  }

  private decide(
    id: number,
    status: ApprovalStatus,
    decidedBy: string,
    how: DecidedHow,
    from: ApprovalStatus = "pending",
  ): PendingAction | undefined {
    // Only a still-pending action can be decided (idempotent against races), but for a yes taken back.
    const info = this.db
      .prepare(
        `UPDATE pending_actions SET status = ?, decided_at = ?, decided_by = ?, decided_via = ?, decided_device = ?
         WHERE id = ? AND status = ?`,
      )
      .run(status, this.now(), decidedBy, how.via, how.device ?? null, id, from);
    if (info.changes === 0) return undefined;
    const decided = this.get(id);
    // Before the listeners: whoever is suspended on this should be moving
    // again before anything else reacts to the decision.
    this.waiters.get(id)?.(status);
    if (decided) {
      for (const listener of this.listeners) {
        try {
          listener(decided);
        } catch {
          // A listener that throws is a broken waiter, not a broken decision.
        }
      }
    }
    return decided;
  }
}

export type GateDecision =
  | { decision: "run"; riskTier: RiskTier }
  | { decision: "queued"; action: PendingAction };

/**
 * The safety gate for a prospective tool call: classify risk in the harness,
 * run safe calls immediately, and queue risky ones for approval. The caller
 * executes the tool when the decision is "run".
 */
export function gateToolCall(
  registry: ToolRegistry,
  queue: ApprovalQueue,
  name: string,
  input: Record<string, unknown>,
  opts: { reason?: string; userId?: string } = {},
): GateDecision {
  const assessment = registry.classify(name, input);
  if (assessment.tier === "safe") {
    return { decision: "run", riskTier: "safe" };
  }
  const action = queue.enqueue({
    tool: name,
    args: input,
    riskTier: assessment.tier,
    reason: opts.reason,
    userId: opts.userId,
  });
  return { decision: "queued", action };
}

/**
 * Every ask, once settled however it settled, kept on the record as its
 * tool's audit keeps the call (ToolRisk.audited): what its card alone
 * showed, the start of the owner's clipboard, goes with the decision.
 */
export function keepOnRecord(approvals: ApprovalQueue, registry: Pick<ToolRegistry, "keepsLess" | "audited">): () => void {
  return approvals.onDecided((action) => {
    if (!registry.keepsLess(action.tool)) return;
    approvals.restate(action.id, registry.audited(action.tool, JSON.parse(action.args) as Record<string, unknown>, { content: "", isError: false }).args);
  });
}
