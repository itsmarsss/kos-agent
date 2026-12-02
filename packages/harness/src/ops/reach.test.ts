import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DARK_WAKE_REASON, isDarkWake, ModelReach, probeEndpoint, type ReachDeps } from "./reach.js";

const MINUTE_MS = 60_000;

function reach(over: Partial<ReachDeps> & { up?: () => boolean; dark?: () => boolean } = {}): { reach: ModelReach; told: { text: string; how: object }[]; probed: string[]; clock: { now: number } } {
  const told: { text: string; how: object }[] = [];
  const probed: string[] = [];
  const clock = { now: Date.parse("2026-12-01T14:00:00Z") };
  const { up = () => false, dark = () => false, ...rest } = over;
  return {
    told,
    probed,
    clock,
    reach: new ModelReach({
      endpoint: () => "https://models.example.test/v1",
      tell: (text, how) => told.push({ text, how }),
      probe: async (url) => {
        probed.push(url.host);
        return up() ? null : "getaddrinfo ENOTFOUND models.example.test";
      },
      darkWake: async () => dark(),
      now: () => clock.now,
      timezone: () => "UTC",
      pollMs: MINUTE_MS,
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
    expect(told).toEqual([{ text: "KOS can't reach the model since Tue 2:00 PM. Scheduled runs wait until it can, and run then if still worth it.", how: { ping: true } }]);
    up = true;
    await r.ready();
    expect(told.slice(1)).toEqual([{ text: "KOS reaches the model again.", how: { silent: true } }]);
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

describe("isDarkWake", () => {
  it("reads a full wake from the graphics capability, a dark wake from its absence", () => {
    expect(isDarkWake(`  "System Capabilities" = 15\n`)).toBe(false);
    expect(isDarkWake(`  "System Capabilities" = 9\n`)).toBe(true);
    expect(isDarkWake(`  "System Capabilities" = 1\n`)).toBe(true);
    expect(isDarkWake("no such key")).toBe(false);
  });
});
