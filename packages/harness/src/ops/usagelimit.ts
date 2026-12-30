import { type KosNotice, notice, places } from "./notice.js";

/** What an engine said of a usage limit as it answered: one was reached, or a call went through. */
export type LimitNews =
  | {
      reached: UsageLimit;
      /** When it resets, epoch ms; absent when the engine did not say. */
      resetsAt?: number;
    }
  | { through: true; /** The limit it was counted under, when the engine named one. */ under?: string };

export interface UsageLimit {
  /** The engine's own name for it, which tells one limit from another. */
  id: string;
  /** As the owner reads it: "5-hour", "Weekly". */
  label: string;
  /** It stops every model of the engine, not one. */
  everything: boolean;
}

interface Reached extends UsageLimit {
  at: number;
  resetsAt?: number;
  /** Reached and not seen to be over. */
  standing: boolean;
}

/** Two tries' reset times this close name one reset. */
const SAME_RESET_MS = 10 * 60_000;
/** A limit that named no reset, reached again this soon after it was over, is the same one. */
const SAME_TIME_MS = 60 * 60_000;

/** Why a schedule waits on a limit, in Runs. */
export const USAGE_LIMIT_REASON = "the usage limit is reached";

export interface UsageLimitsDeps {
  tell: (said: KosNotice, how: { silent?: true }) => void;
  /** Kept across restarts, so a restart does not tell of the same limit again. */
  kept: { read: () => unknown; write: (limits: Record<string, unknown>) => void };
  timezone?: () => string | undefined;
  now?: () => number;
}

/**
 * The usage limits of the account KOS's engine runs on, as the engine tells
 * of them with its answers: nothing is asked for. The owner hears once each
 * time one is reached, however many tries meet it, and silently when a call
 * goes through again.
 */
export class UsageLimits {
  private readonly limits: Map<string, Reached>;

  constructor(private readonly deps: UsageLimitsDeps) {
    this.limits = new Map(readKept(deps.kept.read()).map((l) => [l.id, l]));
  }

  heard(news: LimitNews): void {
    if ("reached" in news) this.reached(news.reached, news.resetsAt);
    else this.through(news.under);
  }

  /** Why a scheduled run should wait: a limit on every model stands until a time that has not come. */
  holds(): string | null {
    const now = this.now();
    return [...this.limits.values()].some((l) => l.standing && l.everything && l.resetsAt !== undefined && now < l.resetsAt) ? USAGE_LIMIT_REASON : null;
  }

  private reached(limit: UsageLimit, resetsAt: number | undefined): void {
    const before = this.limits.get(limit.id);
    if (before && this.same(before, resetsAt)) return;
    const now = this.now();
    this.limits.set(limit.id, { ...limit, at: now, standing: true, ...(resetsAt === undefined ? {} : { resetsAt }) });
    this.keep();
    this.deps.tell(
      notice({
        title: "Usage limit reached",
        tone: "failed",
        facts: [
          { name: "Limit", value: limit.label },
          ...(resetsAt === undefined ? [] : [{ name: "Resets", value: this.when(resetsAt) }]),
          ...(this.holds() ? [{ name: "Schedules", value: "Waiting" }] : []),
        ],
        open: places.usage(),
      }),
      {},
    );
  }

  /** Whether a limit reached now is the time of it already told. */
  private same(before: Reached, resetsAt: number | undefined): boolean {
    const now = this.now();
    if (before.resetsAt !== undefined && resetsAt !== undefined) return Math.abs(resetsAt - before.resetsAt) < SAME_RESET_MS;
    if (before.resetsAt !== undefined) return now < before.resetsAt;
    return before.standing || now - before.at < SAME_TIME_MS;
  }

  /** A call went through: a limit on every model is over, and one on a single model when it was that one's or its reset has passed. */
  private through(under: string | undefined): void {
    const now = this.now();
    const over = [...this.limits.values()].filter((l) => l.standing && (l.everything || l.id === under || (l.resetsAt !== undefined && now >= l.resetsAt)));
    if (!over.length) return;
    // Kept, no longer standing: reached again before its reset, it is the same time of it.
    for (const limit of over) limit.standing = false;
    this.keep();
    this.deps.tell(notice({ title: "Usage limit over", facts: [{ name: "Limit", value: over.map((l) => l.label).join(", ") }], open: places.usage() }), { silent: true });
  }

  private keep(): void {
    this.deps.kept.write(Object.fromEntries(this.limits));
  }

  private when(at: number): string {
    const zone = this.deps.timezone?.();
    const far = at - this.now() > 6 * 86_400_000;
    return new Intl.DateTimeFormat("en-US", { ...(far ? { month: "short", day: "numeric" } : { weekday: "short" }), hour: "numeric", minute: "2-digit", ...(zone ? { timeZone: zone } : {}) }).format(at);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}

/** The limits as last kept, any that does not read as one left out. */
function readKept(raw: unknown): Reached[] {
  if (!raw || typeof raw !== "object") return [];
  return Object.values(raw as Record<string, Partial<Reached> | null>).filter(
    (l): l is Reached => typeof l?.id === "string" && typeof l.label === "string" && typeof l.everything === "boolean" && typeof l.at === "number" && typeof l.standing === "boolean" && (l.resetsAt === undefined || typeof l.resetsAt === "number"),
  );
}
