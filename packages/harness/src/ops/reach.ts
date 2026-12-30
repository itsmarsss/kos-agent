import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { connect } from "node:net";

import type { Task } from "../models/router.js";
import { UNREACHABLE_REASON } from "../models/unreachable.js";
import { type UsageLimit, usageLimit } from "../models/usagelimit.js";
import { type KosNotice, notice, noticeMoment, noticeTimeIn, places } from "./notice.js";

/**
 * Whether a scheduled run can reach its model now, and telling the owner,
 * once, when it has not for a while.
 *
 * A Mac on battery wakes for seconds at a time to do maintenance, its screen
 * off and its network often not up yet. A job fired then met "can't reach
 * the API server" before doing anything, and was reported as failing. So
 * before a scheduled run starts, this looks: a dark wake waits for a full
 * one, and a model route that does not answer waits until it does.
 *
 * The route is the configured one, whichever provider or self-hosted
 * endpoint it is: what is checked is that its host resolves and takes a
 * connection, bounded to a few seconds, not any one provider's API.
 */

/** Why a run waits while the machine is in a dark wake. */
export const DARK_WAKE_REASON = "the Mac is in a dark wake, not fully awake";

const OUT = "Can't reach the model";
const PROBE_TIMEOUT_MS = 4_000;
const DEFAULT_OUTAGE_AFTER_MS = 30 * 60_000;
const DEFAULT_POLL_MS = 60_000;
/** Runs in a row that fired and still did not reach the model, or how long they have, before the owner is told. */
const RUNS_BEFORE_TOLD = 3;
const RUNS_OUTAGE_AFTER_MS = 6 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;
/** How long a limit told stays the same time of it: a clock time ("2pm") comes round each day, a date a week or so later; one with no reset ends with a call that goes through, or with its month. */
const sameLimitMs = (resets?: string): number => (!resets ? 31 * 24 : /^[a-z]{3,9} \d/i.test(resets) ? 8 * 24 : 20) * HOUR_MS;

/** The usage limits told, kept so that a restart tells none again. */
export interface ToldLimits {
  /** By which and when it resets: until when it is the same time of it. */
  told: Record<string, { label: string; resets?: string; until: number }>;
  /** By route: the account's limit its runs met, told and not over. */
  open: Record<string, string>;
}

/** The limits told less those with no reset said whose name `over` takes. */
const withoutUndated = (told: ToldLimits["told"], over: (label: string) => boolean): ToldLimits["told"] => Object.fromEntries(Object.entries(told).filter(([, t]) => t.resets || !over(t.label)));

/** A model's name or id as words joined by dashes, to find one in the other. */
const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** Why an endpoint cannot be reached, or null when it takes a connection. */
export type Probe = (url: URL, timeoutMs: number) => Promise<string | null>;

export interface ReachDeps {
  /** The base URL of the model route a task takes; nothing to check without one. */
  endpoint: (task: Task) => string | undefined;
  /** Tell the owner: pinged for the outage, silent for its end. */
  tell: (said: KosNotice, how: { ping?: true; silent?: true }) => void;
  /** Where the usage limits told are kept. */
  limits: { get: () => ToldLimits | undefined; set: (limits: ToldLimits) => void };
  probe?: Probe;
  /** Whether the machine is in a dark (maintenance) wake now. */
  darkWake?: () => Promise<boolean>;
  now?: () => number;
  /** The profile's timezone, for the time an outage started. */
  timezone?: () => string | undefined;
  /** Awake and out of reach this long before the owner is told. */
  outageAfterMs?: number;
  /** How often an outage is looked at again. */
  pollMs?: number;
}

/**
 * One route's outage as watched: when it began, how much of it the machine
 * was fully awake for, the runs that fired and still did not reach the
 * model, and whether the owner was told.
 *
 * Runs that fail while the probe says yes (a 529 that will not lift, a
 * proxy or TLS failure, a captive portal) are the outage the probe cannot
 * see: only a run that reaches the model ends one of those.
 */
interface Outage {
  since: number;
  awakeMs: number;
  lastSeen: number;
  told: boolean;
  runs: number;
  runsSince?: number;
  lastError?: string;
}

export class ModelReach {
  private readonly outages = new Map<string, Outage>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: ReachDeps) {}

  /** Why a scheduled run on a task's route should wait now, or null when it may start. */
  async ready(task: Task = "reasoning"): Promise<string | null> {
    if (await (this.deps.darkWake ?? darkWake)()) {
      // Asleep is not out of reach: the outage clock does not run.
      for (const outage of this.outages.values()) outage.lastSeen = this.now();
      return DARK_WAKE_REASON;
    }
    const url = this.endpoint(task);
    if (!url) return null;
    const why = await (this.deps.probe ?? probeEndpoint)(url, PROBE_TIMEOUT_MS);
    if (why === null) this.probed(url.href);
    else this.missed(url.href);
    return why === null ? null : UNREACHABLE_REASON;
  }

  /** A run on a task's route fired and still never reached the model: counted until one does. `waiting` schedules are owed a run once a usage limit is over. */
  unreachable(task: Task, error: string, waiting = 0): void {
    const url = this.endpoint(task);
    if (!url) return;
    const limit = usageLimit(error, this.deps.timezone?.());
    // Why nothing answers is known, so it is told as itself and counts toward no outage.
    if (limit) return this.limited(url.href, limit, limit.everything ? waiting : 0);
    const outage = this.missed(url.href);
    const now = this.now();
    outage.runs += 1;
    outage.runsSince ??= now;
    outage.lastError = error;
    if (!outage.told && (outage.runs >= RUNS_BEFORE_TOLD || now - outage.runsSince >= RUNS_OUTAGE_AFTER_MS)) {
      outage.told = true;
      this.deps.tell(notice({ title: OUT, tone: "failed", facts: [{ name: "Failed", value: `${outage.runs} ${outage.runs === 1 ? "run" : "runs"}` }, { name: "Error", value: error, long: true, outside: true }], open: places.models() }), { ping: true });
    }
  }

  /**
   * Tell of a usage limit, sure from the first run that meets it, once each
   * time it is reached. The whole account's is over with the next run that
   * gets through; one model's is not followed, as the others answer. Nothing
   * is added to an outage already told.
   */
  private limited(route: string, { label, resets, everything }: UsageLimit, waiting: number): void {
    if (this.outages.get(route)?.told) return;
    const now = this.now();
    const { told, open } = this.limits();
    const key = resets ? `${label} ${resets}` : label;
    if (told[key] && now < told[key].until) return;
    this.deps.limits.set({
      told: { ...Object.fromEntries(Object.entries(told).filter(([, t]) => now < t.until)), [key]: { label, ...(resets ? { resets } : {}), until: now + sameLimitMs(resets) } },
      open: everything ? { ...open, [route]: label } : open,
    });
    this.deps.tell(notice({ title: "Usage limit reached", tone: "failed", facts: [{ name: "Limit", value: label }, ...(resets ? [{ name: "Resets", value: noticeTimeIn(resets) }] : []), ...(waiting > 0 ? [{ name: "Schedules", value: `${waiting} waiting` }] : [])], open: places.usage() }), { ping: true });
  }

  /** A run on a task's route reached the model: whatever outage or limit that route had is over. */
  reached(task: Task): void {
    const url = this.endpoint(task);
    if (!url) return;
    this.clear(url.href);
    const { told, open } = this.limits();
    const { [url.href]: label, ...rest } = open;
    if (!label) return;
    this.deps.limits.set({ told: withoutUndated(told, (t) => t === label), open: rest });
    this.deps.tell(notice({ title: "Usage limit over", facts: [{ name: "Limit", value: label }], open: places.usage() }), { silent: true });
  }

  /** A call on a model went through: a limit told of that model, with no reset said, is over. */
  answered(model: string): void {
    const { told, open } = this.limits();
    const left = withoutUndated(told, (label) => slug(model).includes(slug(label)));
    if (Object.keys(left).length < Object.keys(told).length) this.deps.limits.set({ told: left, open });
  }

  private limits(): ToldLimits {
    return this.deps.limits.get() ?? { told: {}, open: {} };
  }

  /** Stop watching, for a host shutting down. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Out of reach while fully awake. Time counts only between looks a poll
   * apart or so: a gap longer than that is the machine asleep, which is no
   * outage of the model's.
   */
  private missed(route: string): Outage {
    const now = this.now();
    const poll = this.deps.pollMs ?? DEFAULT_POLL_MS;
    let outage = this.outages.get(route);
    if (!outage) {
      outage = { since: now, awakeMs: 0, lastSeen: now, told: false, runs: 0 };
      this.outages.set(route, outage);
    } else {
      outage.awakeMs += Math.min(now - outage.lastSeen, 2 * poll);
      outage.lastSeen = now;
    }
    if (!outage.told && outage.awakeMs >= (this.deps.outageAfterMs ?? DEFAULT_OUTAGE_AFTER_MS)) {
      outage.told = true;
      this.deps.tell(notice({ title: OUT, tone: "failed", facts: [{ name: "Since", value: noticeMoment(outage.since, now, this.deps.timezone?.()) }, { name: "Schedules", value: "Waiting" }], open: places.models() }), { ping: true });
    }
    this.watch();
    return outage;
  }

  /** The route takes a connection. That ends an outage the probe saw; one that runs saw is kept until a run gets through. */
  private probed(route: string): void {
    if (this.outages.get(route)?.runs) return;
    this.clear(route);
  }

  private clear(route: string): void {
    const outage = this.outages.get(route);
    if (outage?.told) this.deps.tell(notice({ title: "KOS reaches the model again" }), { silent: true });
    this.outages.delete(route);
    if (![...this.outages.values()].some((o) => o.runs === 0)) this.stop();
  }

  /** While out of reach, looked at again on its own: the notice does not wait for a job to fire. */
  private watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.lookAgain(), this.deps.pollMs ?? DEFAULT_POLL_MS);
    this.timer.unref?.();
  }

  /** Each route the probe saw out of reach, looked at again. */
  private async lookAgain(): Promise<void> {
    if (await (this.deps.darkWake ?? darkWake)().catch(() => false)) {
      for (const outage of this.outages.values()) outage.lastSeen = this.now();
      return;
    }
    for (const [route, outage] of [...this.outages.entries()]) {
      if (outage.runs > 0) continue;
      const why = await (this.deps.probe ?? probeEndpoint)(new URL(route), PROBE_TIMEOUT_MS).catch((err: unknown) => String(err));
      if (why === null) this.probed(route);
      else this.missed(route);
    }
  }

  private endpoint(task: Task): URL | undefined {
    const raw = this.deps.endpoint(task);
    if (!raw) return undefined;
    try {
      return new URL(raw);
    } catch {
      return undefined;
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}

/** Resolve the endpoint's host and open a connection to it, bounded; why not, or null. */
export const probeEndpoint: Probe = async (target, timeoutMs) => {
  // Through the proxy the clients would take, when one is set: the proxy is what must answer.
  const url = proxyFor(target, process.env) ?? target;
  const port = Number(url.port) || (url.protocol === "http:" ? 80 : 443);
  const deadline = async <T,>(work: Promise<T>, what: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out (ETIMEDOUT)`)), timeoutMs);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const { address } = await deadline(lookup(url.hostname), `resolving ${url.hostname}`);
    await deadline(
      new Promise<void>((resolve, reject) => {
        const socket = connect({ host: address, port });
        socket.once("connect", () => {
          socket.destroy();
          resolve();
        });
        socket.once("error", (err) => {
          socket.destroy();
          reject(err);
        });
        socket.setTimeout(timeoutMs, () => socket.destroy(new Error("connect timed out (ETIMEDOUT)")));
      }),
      `connecting to ${url.hostname}`,
    );
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
};

/**
 * The proxy a request to `url` goes through, as the Anthropic and OpenAI
 * clients and the subscription engine read it: HTTPS_PROXY (or HTTP_PROXY
 * for plain http), unless NO_PROXY names the host or a domain it is in.
 */
export function proxyFor(url: URL, env: Record<string, string | undefined>): URL | undefined {
  const raw = url.protocol === "http:" ? (env.HTTP_PROXY ?? env.http_proxy) : (env.HTTPS_PROXY ?? env.https_proxy);
  if (!raw?.trim()) return undefined;
  const host = url.hostname.toLowerCase();
  const bypass = (env.NO_PROXY ?? env.no_proxy ?? "").split(",").map((h) => h.trim().toLowerCase().replace(/^\*?\./, "")).filter(Boolean);
  if (bypass.some((h) => h === "*" || host === h || host.endsWith(`.${h}`))) return undefined;
  try {
    return new URL(raw.includes("://") ? raw : `http://${raw}`);
  } catch {
    return undefined;
  }
}

/** IOKit's system capability for graphics: set in a full wake, clear in a dark (maintenance) wake. */
const GRAPHICS_CAPABILITY = 0x2;

/** Whether IOPMrootDomain's "System Capabilities" say dark wake; false when it cannot be read. */
export function isDarkWake(ioreg: string): boolean {
  const caps = /"System Capabilities"\s*=\s*(\d+)/.exec(ioreg);
  return caps !== null && (Number(caps[1]) & GRAPHICS_CAPABILITY) === 0;
}

/** On macOS, whether the machine is in a dark wake, read from IOKit; never elsewhere, nor when the read fails. */
export function darkWake(): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile("/usr/sbin/ioreg", ["-r", "-n", "IOPMrootDomain", "-d1"], { timeout: 3_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(!err && isDarkWake(stdout)));
  });
}
