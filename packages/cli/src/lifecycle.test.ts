import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { BootBox, CONTAINED_RESTART_EXIT, HOST_WAIT_MS, StillStartingError, awaitNewHost, backoffMs, launchdStep, portClaim, restartArgs, restartContained, retryableLogin, startSurface, stopWithin, whenUp, type HostSeen } from "./lifecycle.js";

describe("portClaim", () => {
  let claimed: Server | undefined;
  afterEach(async () => {
    claimed?.closeAllConnections();
    await new Promise((r) => claimed?.close(r) ?? r(null));
    claimed = undefined;
  });

  it("answers 503 while KOS boots, then hands every request to the dashboard", async () => {
    const claim = portClaim({});
    claimed = claim.server;
    await new Promise<void>((r) => claim.server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(claim.server.address() as AddressInfo).port}/api/health`;
    const booting = await fetch(url);
    expect(booting.status).toBe(503);
    expect(await booting.json()).toEqual({ ok: false, error: "KOS is starting" });
    // The one route a browser on another origin asks who is there by.
    expect(booting.headers.get("access-control-allow-origin")).toBeNull();
    const asked = await fetch(url.replace("health", "devices/pair"), { method: "POST", body: "{}" });
    expect([asked.status, asked.headers.get("access-control-allow-origin")]).toEqual([503, "*"]);
    claim.attach(
      createServer((req, res) => res.end(`dashboard ${req.url}`)),
      () => undefined,
    );
    expect(await (await fetch(url)).text()).toBe("dashboard /api/health");
  });
});

describe("BootBox", () => {
  it("holds what is asked before boot and runs it in order once the value is set", () => {
    const box = new BootBox<{ n: number }>();
    const seen: string[] = [];
    box.when((v) => seen.push(`a${v.n}`));
    box.when((v) => seen.push(`b${v.n}`));
    expect(seen).toEqual([]);
    expect(() => box.get()).toThrow(StillStartingError);
    box.set({ n: 1 });
    expect(seen).toEqual(["a1", "b1"]);
    box.when((v) => seen.push(`c${v.n}`));
    expect(seen).toEqual(["a1", "b1", "c1"]);
    expect(box.get().n).toBe(1);
  });
});

describe("whenUp", () => {
  it("refuses every call in it, nested ones too, until ready stops throwing", () => {
    let up = false;
    const deps = whenUp({ a: () => 1, nested: { b: (x: number) => x + 1 }, label: "kept" }, () => {
      if (!up) throw new StillStartingError();
    });
    expect(() => deps.a()).toThrow(/still starting/);
    expect(() => deps.nested.b(1)).toThrow(/still starting/);
    expect(deps.label).toBe("kept");
    up = true;
    expect(deps.a()).toBe(1);
    expect(deps.nested.b(1)).toBe(2);
  });
});

describe("startSurface", () => {
  it("marks a surface that fails unhealthy with why, and one that starts well again", async () => {
    const seen: [string, string, boolean, string | null][] = [];
    const lines: string[] = [];
    const deps = { health: { observe: (k: string, l: string, ok: boolean, e: string | null) => seen.push([k, l, ok, e]) }, log: (l: string) => lines.push(l) };
    const refused = new Error("An invalid token was provided.");
    expect(await startSurface("Discord", () => Promise.reject(refused), deps)).toEqual({ started: false, error: refused });
    expect(seen[0]).toEqual(["surface:discord", "Discord", false, "did not start: An invalid token was provided."]);
    expect(lines[0]).toMatch(/^Discord: not started \(An invalid token was provided\.\)/);
    expect(await startSurface("Discord", async () => undefined, deps)).toEqual({ started: true });
    expect(seen[1]).toEqual(["surface:discord", "Discord", true, null]);
  });
});

describe("a Discord login that failed", () => {
  it("is tried again when the network failed it, never when the credentials did", () => {
    const coded = Object.assign(new Error("getaddrinfo ENOTFOUND discord.com"), { code: "ENOTFOUND" });
    expect(retryableLogin(coded)).toBe(true);
    expect(retryableLogin(new Error("Connect Timeout Error"))).toBe(true);
    expect(retryableLogin(new Error("read ECONNRESET"))).toBe(true);
    expect(retryableLogin(new Error("An invalid token was provided."))).toBe(false);
    expect(retryableLogin(new Error("Used disallowed intents"))).toBe(false);
    expect(retryableLogin(new Error("something else"))).toBe(false);
  });

  it("waits longer each time, up to 15 minutes", () => {
    expect([0, 1, 2, 10].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 900_000]);
  });
});

describe("stopWithin", () => {
  it("starts every step in order whatever the others do, and names those that threw or hung", async () => {
    const ran: string[] = [];
    const left = await stopWithin(
      [
        ["daemons", () => new Promise(() => void ran.push("daemons"))],
        ["discord", () => Promise.reject(new Error("gateway gone"))],
        [
          "sms",
          () => {
            throw new Error("never began");
          },
        ],
        ["chrome", () => new Promise<void>((r) => setTimeout(r, 20)).then(() => void ran.push("chrome"))],
        ["sites", () => void ran.push("sites")],
      ],
      200,
    );
    expect(ran).toEqual(["daemons", "sites", "chrome"]);
    expect(left).toEqual(["daemons (still going at the deadline)", "discord (gateway gone)", "sms (never began)"]);
  });
});

describe("restartArgs", () => {
  it("keeps the flags a host was started with", () => {
    expect(restartArgs("/m.js", { rootDir: "/w", host: "127.0.0.1", port: 4417, discord: false, sitesPort: 0 })).toEqual([
      "/m.js",
      "restart",
      "--workspace",
      "/w",
      "--host",
      "127.0.0.1",
      "--port",
      "4417",
      "--no-discord",
      "--sites-port",
      "0",
    ]);
    expect(restartArgs("/m.js", { rootDir: "/w", host: "::1", port: 1, requireDiscord: true })).toContain("--discord");
  });
});

describe("a restart in the container", () => {
  it("stops the host, then exits so the restart policy starts the next", async () => {
    const order: string[] = [];
    await restartContained(
      async () => void order.push("stopped"),
      (code) => void order.push(`exit ${code}`),
      0,
    );
    expect(order).toEqual(["stopped", `exit ${CONTAINED_RESTART_EXIT}`]);
    expect(CONTAINED_RESTART_EXIT).not.toBe(0);
  });

  it("answers the request that asked for it before the stop closes every connection", async () => {
    const exits: number[] = [];
    const server = createServer((_req, res) => {
      // As the kernel does: the restart starts before the route answers.
      void restartContained(
        async () => {
          server.close();
          server.closeAllConnections();
        },
        (code) => void exits.push(code),
        50,
      );
      res.writeHead(202, { "content-type": "application/json" }).end('{"pending":true}');
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/host/restart`, { method: "POST" });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ pending: true });
    await new Promise((r) => setTimeout(r, 120));
    expect(exits).toEqual([CONTAINED_RESTART_EXIT]);
  });

  it("exits even when the stop fails", async () => {
    const codes: number[] = [];
    await expect(restartContained(() => Promise.reject(new Error("stuck")), (code) => void codes.push(code), 0)).rejects.toThrow("stuck");
    expect(codes).toEqual([CONTAINED_RESTART_EXIT]);
  });
});

describe("a restart under launchd", () => {
  const WS = "/Users/owner/kos-workspace";
  /** A clock that moves only when the wait sleeps, and a port that answers as `answers` says at each moment. */
  const host = (answers: (at: number) => HostSeen | undefined) => {
    let at = 0;
    const probed: number[] = [];
    return {
      probed,
      run: (before: number | undefined, timeoutMs = HOST_WAIT_MS) =>
        awaitNewHost({
          probe: async () => (probed.push(at), answers(at)),
          workspace: WS,
          before,
          timeoutMs,
          now: () => at,
          sleep: async (ms) => void (at += ms),
        }),
    };
  };

  it("is a restart once this workspace's host answers under a new pid, however long a cold boot takes within the wait", async () => {
    // The old host still answers for 2 s, nothing while the new one boots, then it does at 40 s: past the 15 s the wait once was.
    const h = host((at) => (at < 2_000 ? { pid: 100, workspace: WS } : at < 40_000 ? undefined : { pid: 200, workspace: WS }));
    expect(await h.run(100)).toEqual({ ok: true, pid: 200 });
    expect(h.probed.at(-1)).toBe(40_000);
  });

  it("is not a restart while only the old host answers, and says so", async () => {
    expect(await host(() => ({ pid: 100, workspace: WS })).run(100, 5_000)).toEqual({ ok: false, why: "only the host from before answered (pid 100)" });
  });

  it("is not a restart when another workspace's host holds the port, or nothing answers", async () => {
    expect(await host(() => ({ pid: 300, workspace: "/tmp/scratch" })).run(100, 5_000)).toEqual({ ok: false, why: "another workspace's host answered (pid 300, /tmp/scratch)" });
    const silent = host(() => undefined);
    expect(await silent.run(100, 5_000)).toEqual({ ok: false, why: "nothing answered" });
    // Bounded: it probes until the wait is out, and once more at the end.
    expect(silent.probed.at(-1)).toBe(5_000);
  });

  it("takes any pid of this workspace's when nothing ran before", async () => {
    expect(await host(() => ({ pid: 100, workspace: WS })).run(undefined)).toEqual({ ok: true, pid: 100 });
  });

  it("starts the host unless launchd already brought one back under a new pid", () => {
    expect(launchdStep(undefined, 100)).toBe("kickstart");
    // Still the old one: stop could not end it, and kickstart -k does.
    expect(launchdStep(100, 100)).toBe("kickstart");
    // KeepAlive relaunched it: kickstart -k would kill it mid-boot.
    expect(launchdStep(200, 100)).toBe("wait");
    expect(launchdStep(undefined, undefined)).toBe("kickstart");
  });
});
