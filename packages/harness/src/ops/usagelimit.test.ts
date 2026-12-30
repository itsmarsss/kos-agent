import { describe, expect, it } from "vitest";

import { limitNews } from "../chat/sdklimit.js";
import { linesOf } from "./notice.fixture.js";
import { USAGE_LIMIT_REASON, UsageLimits } from "./usagelimit.js";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-01T19:00:00Z");

/** The limits over the SDK's own messages, with a store a restart keeps. */
function limits() {
  let kept: unknown;
  const told: { said: string[]; how: object }[] = [];
  const clock = { now: START };
  const start = (): UsageLimits => new UsageLimits({ tell: (said, how) => void told.push({ said: linesOf(said), how }), kept: { read: () => kept, write: (l) => (kept = JSON.parse(JSON.stringify(l))) }, timezone: () => "America/Toronto", now: () => clock.now });
  let now = start();
  const hear = (message: unknown): void => {
    const news = limitNews(message);
    if (news) now.heard(news);
  };
  return {
    told,
    clock,
    hear,
    event: (info: Record<string, unknown>) => hear({ type: "rate_limit_event", rate_limit_info: info }),
    answers: () => hear({ type: "stream_event", event: { type: "message_start" } }),
    restart: () => (now = start()),
    holds: () => now.holds(),
    keep: (raw: unknown) => ((kept = raw), (now = start())),
  };
}
const resets = (hours: number): number => (START + hours * HOUR) / 1000;

describe("a usage limit", () => {
  it("is told once each time it is reached, with when it resets and what waits, and silently when a call goes through again", () => {
    const l = limits();
    l.event({ status: "rejected", rateLimitType: "five_hour", resetsAt: resets(3) });
    expect(l.told).toEqual([{ said: ["Usage limit reached", "Limit: 5-hour", "Resets: Tue 5:00 PM", "Schedules: Waiting", "Open Usage #/usage"], how: {} }]);
    expect(l.holds()).toBe(USAGE_LIMIT_REASON);
    // Tried again and again, its reset a few seconds off, and across a restart.
    for (let i = 0; i < 5; i++) l.event({ status: "rejected", rateLimitType: "five_hour", resetsAt: resets(3) + i });
    l.restart();
    l.event({ status: "rejected", rateLimitType: "five_hour", resetsAt: resets(3) });
    l.hear({ type: "system", subtype: "api_retry", usage_limit: { rate_limit_type: "five_hour", resets_at: resets(3) } });
    expect(l.told).toHaveLength(1);
    // Its reset comes: a schedule may try, and the first answer ends it.
    l.clock.now += 3 * HOUR;
    expect(l.holds()).toBeNull();
    l.answers();
    l.answers();
    expect(l.told.slice(1)).toEqual([{ said: ["Usage limit over", "Limit: 5-hour", "Open Usage #/usage"], how: { silent: true } }]);
    // The next time is news.
    l.event({ status: "rejected", rateLimitType: "five_hour", resetsAt: resets(8) });
    expect(l.told).toHaveLength(3);
  });

  it("is said to be over once when more is bought before its reset, and not told again if it comes back in the same time", () => {
    const l = limits();
    l.event({ status: "rejected", rateLimitType: "seven_day", resetsAt: resets(48) });
    l.event({ status: "allowed", rateLimitType: "five_hour" });
    expect(l.holds()).toBeNull();
    l.event({ status: "rejected", rateLimitType: "seven_day", resetsAt: resets(48) });
    l.answers();
    expect(l.told.map((t) => t.said[0])).toEqual(["Usage limit reached", "Usage limit over"]);
  });

  it("on one model holds no schedule, and another model's answer does not end it", () => {
    const l = limits();
    l.event({ status: "rejected", rateLimitType: "seven_day_opus", resetsAt: resets(24 * 7) });
    expect(l.told[0]!.said).toEqual(["Usage limit reached", "Limit: Weekly, Opus", "Resets: Dec 8, 2:00 PM", "Open Usage #/usage"]);
    expect(l.holds()).toBeNull();
    l.answers();
    l.event({ status: "allowed", rateLimitType: "five_hour" });
    expect(l.told).toHaveLength(1);
    l.event({ status: "allowed_warning", rateLimitType: "seven_day_opus" });
    expect(l.told).toHaveLength(2);
  });

  it("with no reset said is told once while it stands, and holds nothing", () => {
    const l = limits();
    l.event({ status: "rejected" });
    expect(l.told[0]!.said).toEqual(["Usage limit reached", "Limit: Account", "Open Usage #/usage"]);
    l.clock.now += 30 * HOUR;
    l.event({ status: "rejected" });
    expect(l.told).toHaveLength(1);
    expect(l.holds()).toBeNull();
  });

  it("is not reached while extra usage carries the call, nor by a warning, and an unknown name is not shown", () => {
    const l = limits();
    l.event({ status: "rejected", rateLimitType: "five_hour", overageStatus: "allowed", isUsingOverage: true });
    l.event({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.9 });
    l.hear({ type: "system", subtype: "api_retry", error: "overloaded" });
    l.hear({ type: "assistant" });
    expect(l.told).toEqual([]);
    l.event({ status: "rejected", rateLimitType: "constructor" });
    expect(l.told[0]!.said).toContain("Limit: Account");
  });

  it("reads what was kept, and nothing that is not it", () => {
    const l = limits();
    for (const odd of [null, "x", [1], { a: null, b: { id: "x" } }]) {
      l.keep(odd);
      expect(l.holds()).toBeNull();
    }
  });
});
