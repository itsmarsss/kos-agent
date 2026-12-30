import type { LimitNews, UsageLimit } from "../ops/usagelimit.js";

/** The subscription's limits by the SDK's names for them; the SDK may add more. */
const LIMITS: Readonly<Record<string, Omit<UsageLimit, "id">>> = {
  five_hour: { label: "5-hour", everything: true },
  seven_day: { label: "Weekly", everything: true },
  seven_day_overage_included: { label: "Weekly", everything: true },
  seven_day_opus: { label: "Weekly, Opus", everything: false },
  seven_day_sonnet: { label: "Weekly, Sonnet", everything: false },
  overage: { label: "Extra usage", everything: true },
};

/** One this KOS does not know: told, and never held to stop every model. */
function limitOf(id: unknown): UsageLimit {
  const name = typeof id === "string" ? id : "";
  return { id: name || "unnamed", ...((Object.hasOwn(LIMITS, name) ? LIMITS[name] : undefined) ?? { label: "Account", everything: false }) };
}

/** A time the SDK gives in seconds, as ms. */
const at = (seconds: unknown): { resetsAt?: number } => (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? { resetsAt: seconds * 1000 } : {});

const goes = (status: unknown): boolean => status === "allowed" || status === "allowed_warning";

/** What a message of the Agent SDK's says of the account's usage limits; nothing for most. */
export function limitNews(message: unknown): LimitNews | undefined {
  const m = message as Record<string, unknown>;
  if (m["type"] === "rate_limit_event") {
    const info = (m["rate_limit_info"] ?? {}) as Record<string, unknown>;
    const under = typeof info["rateLimitType"] === "string" ? { under: info["rateLimitType"] } : {};
    if (goes(info["status"])) return { through: true, ...under };
    // Past the plan's limit and running on extra usage: the call went through all the same.
    if (info["status"] !== "rejected" || goes(info["overageStatus"])) return undefined;
    return { reached: limitOf(info["rateLimitType"]), ...at(info["resetsAt"]) };
  }
  if (m["type"] === "system" && m["subtype"] === "api_retry") {
    const limit = m["usage_limit"] as Record<string, unknown> | undefined;
    return limit ? { reached: limitOf(limit["rate_limit_type"]), ...at(limit["resets_at"]) } : undefined;
  }
  // The model began to answer.
  if (m["type"] === "stream_event" && (m["event"] as { type?: string } | undefined)?.type === "message_start") return { through: true };
  return undefined;
}
