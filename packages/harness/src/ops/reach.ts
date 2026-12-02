import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { connect } from "node:net";

import { UNREACHABLE_REASON } from "../models/unreachable.js";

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

const PROBE_TIMEOUT_MS = 4_000;
const DEFAULT_OUTAGE_AFTER_MS = 30 * 60_000;
const DEFAULT_POLL_MS = 60_000;

/** Why an endpoint cannot be reached, or null when it takes a connection. */
export type Probe = (url: URL, timeoutMs: number) => Promise<string | null>;

export interface ReachDeps {
  /** The base URL of the model route scheduled runs take; nothing to check without one. */
  endpoint: () => string | undefined;
  /** Tell the owner: pinged for the outage, silent for its end. */
  tell: (text: string, how: { ping?: true; silent?: true }) => void;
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

/** An outage as watched: when it began, how much of it the machine was fully awake for, and whether it was told. */
interface Outage {
  since: number;
  awakeMs: number;
  lastSeen: number;
  told: boolean;
}

export class ModelReach {
  private outage: Outage | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: ReachDeps) {}

  /** Why a scheduled run should wait now, or null when it may start. */
  async ready(): Promise<string | null> {
    if (await (this.deps.darkWake ?? darkWake)()) {
      // Asleep is not out of reach: the outage clock does not run.
      if (this.outage) this.outage.lastSeen = this.now();
      return DARK_WAKE_REASON;
    }
    const url = this.endpoint();
    if (!url) return null;
    const why = await (this.deps.probe ?? probeEndpoint)(url, PROBE_TIMEOUT_MS);
    if (why === null) this.reached();
    else this.missed();
    return why === null ? null : UNREACHABLE_REASON;
  }

  /** A run fired while the check said yes and still never reached the model. */
  unreachable(): void {
    this.missed();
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
  private missed(): void {
    const now = this.now();
    const poll = this.deps.pollMs ?? DEFAULT_POLL_MS;
    if (!this.outage) this.outage = { since: now, awakeMs: 0, lastSeen: now, told: false };
    else {
      this.outage.awakeMs += Math.min(now - this.outage.lastSeen, 2 * poll);
      this.outage.lastSeen = now;
    }
    if (!this.outage.told && this.outage.awakeMs >= (this.deps.outageAfterMs ?? DEFAULT_OUTAGE_AFTER_MS)) {
      this.outage.told = true;
      this.deps.tell(`KOS can't reach the model since ${this.when(this.outage.since)}. Scheduled runs wait until it can, and run then if still worth it.`, { ping: true });
    }
    this.watch();
  }

  private reached(): void {
    if (this.outage?.told) this.deps.tell("KOS reaches the model again.", { silent: true });
    this.outage = undefined;
    this.stop();
  }

  /** While out of reach, looked at again on its own: the notice does not wait for a job to fire. */
  private watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.ready().catch(() => undefined), this.deps.pollMs ?? DEFAULT_POLL_MS);
    this.timer.unref?.();
  }

  private endpoint(): URL | undefined {
    const raw = this.deps.endpoint();
    if (!raw) return undefined;
    try {
      return new URL(raw);
    } catch {
      return undefined;
    }
  }

  private when(at: number): string {
    const zone = this.deps.timezone?.();
    return new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", ...(zone ? { timeZone: zone } : {}) }).format(at);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}

/** Resolve the endpoint's host and open a connection to it, bounded; why not, or null. */
export const probeEndpoint: Probe = async (url, timeoutMs) => {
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
