import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DARK_WAKE_REASON, isDarkWake, ModelReach, probeEndpoint, proxyFor, type ReachDeps, type ToldLimits } from "./reach.js";
import { linesOf } from "./notice.fixture.js";

const MINUTE_MS = 60_000;

function reach(over: Partial<Omit<ReachDeps, "limits">> & { kept?: { limits?: ToldLimits };  up?: () => boolean; dark?: () => boolean } = {}): { reach: ModelReach; told: { said: string[]; how: object }[]; probed: string[]; clock: { now: number } } {
  const told: { said: string[]; how: object }[] = [];
  const probed: string[] = [];
  const clock = { now: Date.parse("2026-12-01T14:00:00Z") };
  const { up = () => false, dark = () => false, kept = {}, ...rest } = over;
  return {
    told,
    probed,
    clock,
    reach: new ModelReach({
      endpoint: (task) => (task === "cheap" ? "http://127.0.0.1:11434/v1" : "https://models.example.test/v1"),
      tell: (said, how) => told.push({ said: linesOf(said), how }),
      probe: async (url) => {
        probed.push(url.host);
        return up() ? null : "getaddrinfo ENOTFOUND models.example.test";
      },
      darkWake: async () => dark(),
      now: () => clock.now,
      timezone: () => "UTC",
      pollMs: MINUTE_MS,
      limits: { get: () => kept.limits, set: (limits) => void (kept.limits = limits) },
      ...rest,
    }),
  };
}

describe("ModelReach", () => {
  afterEach(() => vi.useRealTimers());

  it("lets a run start when the configured route answers, and checks that route's own host", async () => {
    const { reach: r, probed } = reach({ up: () => true });
    expect(await r.ready()).toBeNull();
    expect(probed).toEqual(["models.example.test"]);
  });

  it("holds a run while the route does not answer", async () => {
    const { reach: r } = reach();
    expect(await r.ready()).toBe("couldn't reach the model");
    r.stop();
  });

  it("holds a run in a dark wake without looking at the network", async () => {
    const { reach: r, probed } = reach({ dark: () => true });
    expect(await r.ready()).toBe(DARK_WAKE_REASON);
    expect(probed).toEqual([]);
  });

  it("tells the owner once, pinged, after 30 minutes awake out of reach, and silently when it is back", async () => {
    let up = false;
    const { reach: r, told, clock } = reach({ up: () => up });
    for (let minute = 0; minute <= 45; minute++) {
      await r.ready();
      clock.now += MINUTE_MS;
    }
    expect(told).toEqual([{ said: ["Can't reach the model", "Since: 2:00 PM", "Schedules: Waiting", "Open Models #/settings/models"], how: { ping: true } }]);
    up = true;
    await r.ready();
    expect(told.slice(1)).toEqual([{ said: ["KOS reaches the model again"], how: { silent: true } }]);
  });

  it("does not count time asleep, or in dark wakes, toward the outage", async () => {
    let dark = false;
    const { reach: r, told, clock } = reach({ dark: () => dark });
    // Out of reach in short wakes hours apart: the Mac asleep, not the model gone.
    for (let wake = 0; wake < 10; wake++) {
      await r.ready();
      clock.now += 2 * 60 * MINUTE_MS;
    }
    dark = true;
    for (let minute = 0; minute < 40; minute++) {
      await r.ready();
      clock.now += MINUTE_MS;
    }
    expect(told).toEqual([]);
    r.stop();
  });

  it("says nothing on recovery from an outage it never told", async () => {
    let up = false;
    const { reach: r, told } = reach({ up: () => up });
    await r.ready();
    up = true;
    await r.ready();
    expect(told).toEqual([]);
  });

  it("checks the route the job's own task takes", async () => {
    const { reach: r, probed } = reach({ up: () => true });
    await r.ready("cheap");
    expect(probed).toEqual(["127.0.0.1:11434"]);
  });

  it("tells once when runs keep failing though the route takes connections, and only a run that gets through ends it", async () => {
    const { reach: r, told } = reach({ up: () => true });
    r.unreachable("reasoning", "529 Overloaded");
    r.unreachable("reasoning", "529 Overloaded");
    expect(told).toEqual([]);
    // The probe answering is not the model answering: the outage stands.
    expect(await r.ready()).toBeNull();
    r.unreachable("reasoning", "529 Overloaded");
    r.unreachable("reasoning", "529 Overloaded");
    expect(told).toEqual([{ said: ["Can't reach the model", "Failed: 3 runs", "Error: 529 Overloaded", "Open Models #/settings/models"], how: { ping: true } }]);
    await r.ready();
    expect(told).toHaveLength(1);
    r.reached("reasoning");
    expect(told.slice(1)).toEqual([{ said: ["KOS reaches the model again"], how: { silent: true } }]);
    r.stop();
  });

  it("tells of a usage limit from the first run that meets it, once each time, in place of the model out of reach", async () => {
    const { reach: r, told, clock } = reach({ up: () => true });
    const weekly = "You've hit your weekly limit · resets Dec 8, 2pm (UTC)";
    for (let i = 0; i < 40; i++) {
      r.unreachable("reasoning", weekly);
      expect(await r.ready()).toBeNull();
      clock.now += MINUTE_MS;
    }
    expect(told).toEqual([{ said: ["Usage limit reached", "Limit: Weekly", "Resets: Dec 8, 2:00 PM", "Open Usage #/usage"], how: { ping: true } }]);
    r.reached("reasoning");
    expect(told.slice(1)).toEqual([{ said: ["Usage limit over", "Limit: Weekly", "Open Usage #/usage"], how: { silent: true } }]);
    // Met again before its reset: the same time of it, and neither it nor its end is said again.
    r.unreachable("reasoning", weekly);
    r.reached("reasoning");
    expect(told).toHaveLength(2);
    clock.now += 7 * 24 * 60 * MINUTE_MS;
    r.unreachable("reasoning", "You've hit your weekly limit · resets Dec 15, 2pm (UTC)");
    expect(told).toHaveLength(3);
    r.stop();
  });

  it("says how many schedules wait for an account's limit, never for one model's", () => {
    const { reach: r, told } = reach({ up: () => true });
    r.unreachable("reasoning", "You've hit your Opus limit · resets 3pm (UTC)", 2);
    r.unreachable("reasoning", "You've hit your weekly limit · resets Dec 8, 2pm (UTC)", 1);
    expect(told.map((t) => t.said.slice(1, -1))).toEqual([["Limit: Opus", "Resets: 3:00 PM"], ["Limit: Weekly", "Resets: Dec 8, 2:00 PM", "Schedules: 1 waiting"]]);
    r.stop();
  });

  it("tells of a second limit met before any run got through, and says that one is over", async () => {
    const { reach: r, told, clock } = reach({ up: () => true });
    r.unreachable("reasoning", "You've hit your session limit · resets 3pm (UTC)");
    clock.now += 2 * 60 * MINUTE_MS;
    for (let i = 0; i < 3; i++) r.unreachable("reasoning", "You've hit your weekly limit · resets Dec 8, 2pm (UTC)");
    r.reached("reasoning");
    r.reached("reasoning");
    expect(told.map((t) => t.said.slice(0, 2).join(", "))).toEqual(["Usage limit reached, Limit: 5-hour", "Usage limit reached, Limit: Weekly", "Usage limit over, Limit: Weekly"]);
    r.stop();
  });

  it("tells of the model out of reach after a limit, when that is what it becomes", async () => {
    const { reach: r, told } = reach({ up: () => true });
    r.unreachable("reasoning", "You've hit your session limit · resets 3pm (UTC)");
    for (let i = 0; i < 3; i++) r.unreachable("reasoning", "529 Overloaded");
    expect(told.map((t) => t.said[0])).toEqual(["Usage limit reached", "Can't reach the model"]);
    r.stop();
  });

  it("tells nothing again after a restart, and still says the limit is over", async () => {
    const kept: { limits?: ToldLimits } = {};
    const weekly = "You've hit your weekly limit · resets Dec 8, 2pm (UTC)";
    const before = reach({ up: () => true, kept });
    before.reach.unreachable("reasoning", weekly);
    before.reach.stop();
    kept.limits = JSON.parse(JSON.stringify(kept.limits)) as ToldLimits;
    const { reach: r, told } = reach({ up: () => true, kept });
    // The route answering is not the limit over.
    expect(await r.ready()).toBeNull();
    r.unreachable("reasoning", weekly);
    expect(told).toEqual([]);
    r.reached("reasoning");
    expect(told.map((t) => t.said[0])).toEqual(["Usage limit over"]);
    r.stop();
  });

  it("tells of one model's limit with no reset once, until a call on that model goes through", async () => {
    const { reach: r, told, clock } = reach({ up: () => true });
    const fable = "You've reached your Fable limit for this week.";
    for (let day = 0; day < 10; day++) {
      r.unreachable("reasoning", fable);
      r.reached("reasoning");
      r.answered("claude-opus-4-8");
      clock.now += 24 * 60 * MINUTE_MS;
    }
    expect(told.map((t) => t.said)).toEqual([["Usage limit reached", "Limit: Fable", "Open Usage #/usage"]]);
    r.answered("claude-fable-5");
    r.unreachable("reasoning", fable);
    expect(told).toHaveLength(2);
    r.stop();
  });

  it("tells of one model's limit without counting the model as out of reach", async () => {
    const { reach: r, told, clock } = reach({ up: () => true });
    for (let i = 0; i < 4; i++) {
      r.unreachable("reasoning", "You've hit your Opus limit · resets 3pm (UTC)");
      r.reached("reasoning");
    }
    expect(told.map((t) => t.said[0])).toEqual(["Usage limit reached"]);
    // A clock time comes round again the next day; a dated reset is the same one all week.
    clock.now += 24 * 60 * MINUTE_MS;
    r.unreachable("reasoning", "You've hit your Opus limit · resets 3pm (UTC)");
    expect(told).toHaveLength(2);
    for (let day = 0; day < 5; day++) {
      r.unreachable("reasoning", "You've hit your Opus limit · resets Dec 8, 2pm (UTC)");
      clock.now += 24 * 60 * MINUTE_MS;
    }
    expect(told).toHaveLength(3);
    r.stop();
  });

  it("does not add a limit to an outage already told", async () => {
    const { reach: r, told } = reach({ up: () => true });
    for (let i = 0; i < 3; i++) r.unreachable("reasoning", "529 Overloaded");
    r.unreachable("reasoning", "You've hit your weekly limit · resets Dec 8, 2pm");
    r.reached("reasoning");
    expect(told.map((t) => t.said[0])).toEqual(["Can't reach the model", "KOS reaches the model again"]);
    r.stop();
  });

  it("tells after six hours of failing runs, however few", async () => {
    const { reach: r, told, clock } = reach({ up: () => true });
    r.unreachable("reasoning", "proxy refused CONNECT");
    clock.now += 6 * 60 * MINUTE_MS;
    r.unreachable("reasoning", "proxy refused CONNECT");
    expect(told.map((t) => t.said[2])).toEqual(["Error: proxy refused CONNECT"]);
    r.stop();
  });

  it("keeps each route's outage apart", async () => {
    const { reach: r, told } = reach({ up: () => true });
    for (let i = 0; i < 2; i++) r.unreachable("reasoning", "529 Overloaded");
    r.unreachable("cheap", "connect ECONNREFUSED 127.0.0.1:11434");
    r.reached("cheap");
    r.unreachable("reasoning", "529 Overloaded");
    expect(told.map((t) => t.said[2])).toEqual(["Error: 529 Overloaded"]);
    r.stop();
  });

  it("checks nothing when no route is configured", async () => {
    const { reach: r, probed } = reach({ endpoint: () => undefined });
    expect(await r.ready()).toBeNull();
    expect(probed).toEqual([]);
  });
});

describe("probeEndpoint", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it("answers null for a host that takes a connection, and why for one that refuses", async () => {
    server = createServer((s) => s.destroy());
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    expect(await probeEndpoint(new URL(`http://127.0.0.1:${port}/v1`), 2_000)).toBeNull();
    server.close();
    await new Promise((r) => setTimeout(r, 20));
    expect(await probeEndpoint(new URL(`http://127.0.0.1:${port}/v1`), 2_000)).toMatch(/ECONNREFUSED/);
  });
});

describe("proxyFor", () => {
  const api = new URL("https://api.anthropic.com");
  it("probes through the proxy the clients take, unless NO_PROXY names the host", () => {
    expect(proxyFor(api, {})).toBeUndefined();
    expect(proxyFor(api, { HTTPS_PROXY: "http://proxy.corp:3128" })?.host).toBe("proxy.corp:3128");
    expect(proxyFor(api, { https_proxy: "proxy.corp:8080" })?.host).toBe("proxy.corp:8080");
    expect(proxyFor(api, { HTTPS_PROXY: "http://proxy.corp:3128", NO_PROXY: "localhost,.anthropic.com" })).toBeUndefined();
    expect(proxyFor(new URL("http://127.0.0.1:11434"), { HTTPS_PROXY: "http://proxy.corp:3128" })).toBeUndefined();
  });
});

describe("isDarkWake", () => {
  it("reads a full wake from the graphics capability, a dark wake from its absence", () => {
    expect(isDarkWake(`  "System Capabilities" = 15\n`)).toBe(false);
    expect(isDarkWake(`  "System Capabilities" = 9\n`)).toBe(true);
    expect(isDarkWake(`  "System Capabilities" = 1\n`)).toBe(true);
    expect(isDarkWake("no such key")).toBe(false);
  });
});
