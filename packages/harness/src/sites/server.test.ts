import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { listSites, resolveSiteRequest, sitesBaseUrl, startSiteServer } from "./server.js";

describe("serving what the agent built", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-sites-"));
    ws = Workspace.open(root);
    const budget = join(ws.root, "projects", "budget", "sites");
    mkdirSync(join(budget, "tracker", "assets"), { recursive: true });
    writeFileSync(join(budget, "tracker", "index.html"), "<h1>Tracker</h1>");
    writeFileSync(join(budget, "tracker", "assets", "app.js"), "console.log(1)");
    mkdirSync(join(budget, "draft"), { recursive: true });
    // Something private, in the workspace but not in sites/.
    writeFileSync(join(ws.root, "kos.db"), "secrets");
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe("listing", () => {
    it("lists site folders, noting which have somewhere to land", () => {
      const sites = listSites(ws);
      expect(sites.map((s) => s.name)).toEqual(["draft", "tracker"]);
      expect(sites.every((s) => s.project === "budget")).toBe(true);
      expect(sites.find((s) => s.name === "tracker")?.hasIndex).toBe(true);
      expect(sites.find((s) => s.name === "draft")?.hasIndex).toBe(false);
    });

    it("is empty rather than broken when nothing has been built", () => {
      const bare = mkdtempSync(join(tmpdir(), "kos-bare-"));
      const bareWs = Workspace.open(bare);
      expect(listSites(bareWs)).toEqual([]);
      bareWs.close();
      rmSync(bare, { recursive: true, force: true });
    });
  });

  describe("what a url can reach", () => {
    it("serves a file inside a site, typed by extension", () => {
      const found = resolveSiteRequest(ws, "/budget/tracker/assets/app.js");
      expect("error" in found).toBe(false);
      if ("error" in found) return;
      expect(found.contentType).toMatch(/javascript/);
    });

    it("lands a bare site url on its index", () => {
      const found = resolveSiteRequest(ws, "/budget/tracker/");
      expect("error" in found).toBe(false);
      if ("error" in found) return;
      expect(found.file.endsWith("index.html")).toBe(true);
    });

    /*
     * The point of the whole feature: everything under sites/ is reachable and
     * nothing above it is. The database sits one level up from a site, so a
     * traversal that worked would hand out the workspace itself.
     */
    it("cannot climb out of sites/ into the workspace", () => {
      for (const attempt of [
        "/../kos.db",
        "/budget/tracker/../../../kos.db",
        "/budget/tracker/../../../../etc/passwd",
        "/%2e%2e/kos.db",
        "/budget/tracker/%2e%2e/%2e%2e/%2e%2e/kos.db",
        // A single segment names a project, not a site, and must not serve a
        // listing of it.
        "/budget/",
        "/projects/",
      ]) {
        const found = resolveSiteRequest(ws, attempt);
        expect("error" in found, `${attempt} was served`).toBe(true);
      }
    });

    it("does not follow a symlink pointed out of the workspace", () => {
      const outside = mkdtempSync(join(tmpdir(), "kos-outside-"));
      writeFileSync(join(outside, "secret.txt"), "not yours");
      symlinkSync(join(outside, "secret.txt"), join(ws.root, "projects", "budget", "sites", "tracker", "leak.txt"));
      const found = resolveSiteRequest(ws, "/budget/tracker/leak.txt");
      expect("error" in found).toBe(true);
      rmSync(outside, { recursive: true, force: true });
    });

    it("says not found for a broken escape", () => {
      expect(resolveSiteRequest(ws, "/budget/tracker/%zz")).toEqual({ error: "not-found" });
    });

    it("says not found for a missing file", () => {
      const found = resolveSiteRequest(ws, "/budget/tracker/nope.html");
      expect(found).toEqual({ error: "not-found" });
    });
  });

  describe("over http", () => {
    let server: Server;
    let base: string;

    beforeEach(async () => {
      server = startSiteServer(ws, 0);
      await new Promise((r) => server.once("listening", r));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      base = `http://127.0.0.1:${port}`;
    });

    afterEach(() => {
      server.close();
    });

    it("serves a site's page", async () => {
      const res = await fetch(`${base}/budget/tracker/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("Tracker");
    });

    /*
     * A site is agent-written markup with scripts in it. These headers are what
     * stops it phoning the workspace's contents out to someone else, so they
     * are worth asserting rather than trusting.
     */
    it("forbids a page from reaching anything off the machine", async () => {
      const res = await fetch(`${base}/budget/tracker/`);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    });

    it("refuses a traversal over the wire too", async () => {
      const res = await fetch(`${base}/budget/tracker/../../../kos.db`, { redirect: "manual" });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toContain("secrets");
    });

    it("is read-only: a write method is refused", async () => {
      const res = await fetch(`${base}/budget/tracker/index.html`, {
        method: "POST",
        body: "x",
      });
      expect(res.status).toBe(405);
    });

    it("lists the sites at the root", async () => {
      const res = await fetch(`${base}/`);
      const body = await res.text();
      expect(body).toContain("tracker");
      expect(body).toContain("draft");
      // Grouped by the project they belong to, since that is what a site is
      // part of.
      expect(body).toContain("budget");
    });
  });
});

describe("an app the agent wrote, on the sites' origin", () => {
  it("is served there, writes and all, and never sees the owner's proofs", async () => {
    const root = mkdtempSync(join(tmpdir(), "kos-sites-apps-"));
    const ws = Workspace.open(root);
    const heard: { method: string; headers: Record<string, unknown> }[] = [];
    const app = createServer((req, res) => {
      heard.push({ method: req.method ?? "", headers: req.headers });
      res.setHeader("set-cookie", "__Host-kos-session=planted.x; Path=/; Secure");
      res.end("app");
    });
    await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    const appPort = (app.address() as AddressInfo).port;
    const daemons = {
      store: { find: (project: string, name: string) => (project === "shop" && name === "api" ? { id: 1, port: appPort } : undefined) },
      supervisor: { isRunning: () => true, statusOf: () => ({ state: "running" }) },
    } as unknown as Parameters<typeof startSiteServer>[3];
    const sites = startSiteServer(ws, 0, "127.0.0.1", daemons);
    await new Promise<void>((r) => sites.once("listening", () => r()));
    const base = `http://127.0.0.1:${(sites.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${base}/apps/shop/api/items`, { method: "POST", headers: { authorization: "Bearer t", "x-kos-token": "t", "x-kos-write": "k", cookie: "a=b", "x-app": "1" }, body: "{}" });
      expect(await res.text()).toBe("app");
      // Nor sets one: cookies are not kept apart by port, so it would land on the dashboard's host.
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(heard[0]!.method).toBe("POST");
      for (const proof of ["authorization", "x-kos-token", "x-kos-write", "cookie"]) expect(heard[0]!.headers[proof], proof).toBeUndefined();
      expect(heard[0]!.headers["x-app"]).toBe("1");
    } finally {
      await new Promise((r) => sites.close(r));
      await new Promise((r) => app.close(r));
      ws.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the sites' link", () => {
  it("is where they are served, or where the owner reaches them when that is set", () => {
    expect(sitesBaseUrl({})).toBeUndefined();
    expect(sitesBaseUrl({ KOS_SITES_URL: "http://0.0.0.0:4318/" })).toBe("http://0.0.0.0:4318");
    expect(sitesBaseUrl({ KOS_SITES_URL: "http://0.0.0.0:4318", KOS_SITES_PUBLIC_URL: " https://kos.tail1234.ts.net:8443/ " })).toBe("https://kos.tail1234.ts.net:8443");
    expect(sitesBaseUrl({ KOS_SITES_URL: "http://0.0.0.0:4318", KOS_SITES_PUBLIC_URL: "  " })).toBe("http://0.0.0.0:4318");
  });

  it("is where they are served when the public address is not an http or https url", () => {
    for (const bad of ["kos.tail1234.ts.net:8443", "javascript:alert(1)", "file:///etc/passwd", "https://"]) {
      expect(sitesBaseUrl({ KOS_SITES_URL: "http://0.0.0.0:4318", KOS_SITES_PUBLIC_URL: bad })).toBe("http://0.0.0.0:4318");
    }
  });

  it("is nothing while sites are not served, whatever the public address", () => {
    expect(sitesBaseUrl({ KOS_SITES_PUBLIC_URL: "https://kos.tail1234.ts.net:8443" })).toBeUndefined();
  });
});
