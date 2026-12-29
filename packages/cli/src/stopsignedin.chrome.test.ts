import { lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { findChrome } from "@kos/browser";
import { removeTree } from "@kos/browser/testing";
import { Kernel } from "@kos/harness";

import { runHost, type RunningHost } from "./host.js";
import { portFree } from "./porttaken.js";

const WAIT = { timeout: 30_000, interval: 50 };

/** A free port in the range these tests are allowed, so none lands on a live host. */
async function freePort(): Promise<number> {
  for (let port = 4417; port <= 4429; port++) if (await portFree("127.0.0.1", port)) return port;
  throw new Error("no free port in 4417-4429");
}

/*
 * The host's own stop, on a scratch HOME and workspace with a real Chrome:
 * something else that never stops takes the whole of the time a host has,
 * and what the owner signed in to a moment before is still signed in at the
 * next start. In a container Chrome ends with KOS, so it must have gone by
 * itself before the stop is over.
 */
describe.skipIf(!findChrome(undefined))("a host stopped while one of its parts hangs", { timeout: 120_000 }, () => {
  const saved = { ...process.env };
  const kernels: Kernel[] = [];
  let home: string;
  let workspace: string;
  let site: Server;
  let base: string;
  /** What each visit to the site brought. */
  const visits: string[][] = [];
  /** How many times a page of the site asked for its picture, signed in. */
  let drawn = 0;
  let host: RunningHost | undefined;

  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "kos-stop-")));
    workspace = join(home, "ws");
    process.env.HOME = home;
    process.env.KOS_DEVICE_LAN = "0";
    for (const key of ["KOS_DASHBOARD_TOKEN", "KOS_VAULT_KEY", "KOS_VAULT_DIR", "KOS_WRITE_KEY_FILE", "KOS_DEVICE_KEY_FILE", "KOS_DEVICE_LOCAL_KEY_FILE", "KOS_OWNER_IMESSAGE", "KOS_TWILIO_SID", "KOS_UI_DIST"]) delete process.env[key];
    site = createServer((req, res) => {
      const brought = (req.headers.cookie ?? "").split("; ").filter(Boolean).sort();
      if (req.url === "/") visits.push(brought);
      if (req.url === "/drawn" && brought.length > 0) drawn++;
      res.writeHead(200, { "content-type": "text/html", ...(brought.length ? {} : { "set-cookie": ["lasting=made-up; Max-Age=86400", "session=made-up"] }) });
      res.end('<title>Site</title><img src="/drawn" alt="">');
    });
    await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    const boot = Kernel.boot.bind(Kernel);
    vi.spyOn(Kernel, "boot").mockImplementation(async (options) => {
      const kernel = await boot(options);
      kernels.push(kernel);
      return kernel;
    });
  });
  afterAll(async () => {
    await host?.stop();
    vi.restoreAllMocks();
    site?.closeAllConnections();
    site?.close();
    process.env = saved;
    await removeTree(home);
  });

  /** A host started, and the site visited in its Chrome until the page there is signed in. */
  const visited = async (): Promise<Kernel> => {
    host = await runHost({ rootDir: workspace, allowedHosts: [], host: "127.0.0.1", port: await freePort(), discord: false, sitesPort: 0 });
    const kernel = kernels.at(-1)!;
    const seen = drawn;
    await kernel.browser.openTab(base);
    await vi.waitFor(() => expect(drawn).toBeGreaterThan(seen), WAIT);
    return kernel;
  };
  /** Chrome's hold on its profile, let go as it goes. */
  const held = (): boolean => lstatSync(join(workspace, ".kos/browser-profile/SingletonLock"), { throwIfNoEntry: false }) !== undefined;

  it("keeps a sign-in made just before, one with an expiry and one without, and names what hung", async () => {
    const first = await visited();
    expect(held()).toBe(true);
    vi.spyOn(first.supervisor, "stopAll").mockReturnValue(new Promise(() => undefined));
    expect(await host!.stop()).toEqual(["daemons (still going at the deadline)"]);
    expect(held()).toBe(false);
    await visited();
    expect(visits).toEqual([[], ["lasting=made-up", "session=made-up"]]);
  });
});
