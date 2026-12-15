import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { handleApiRequest, type DashboardServerOptions } from "./server.js";
import type { Opener } from "./reveal.js";

/**
 * Show in Finder and Open with the default app: the owner's own act from
 * the dashboard. Jailed, never KOS's own or a hidden file, refused off a
 * Mac, `open` given an argument array, a document opened only by an
 * allowlisted extension and never with an execute bit, behind the write key
 * and the cross-site check, and audited.
 */

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

describe("handing a file to the Mac", () => {
  let root: string;
  let outside: string;
  let kernel: Kernel;
  let run: ReturnType<typeof vi.fn<Opener["run"]>>;
  let opener: Opener;

  const post = (path: string, body: Record<string, unknown>, options: DashboardServerOptions = { opener }, headers: Record<string, string> = {}) =>
    handleApiRequest(kernel, { method: "POST", path, body, headers }, options);

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-reveal-"));
    outside = mkdtempSync(join(tmpdir(), "kos-reveal-out-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    mkdirSync(join(root, "projects/garden/beds"), { recursive: true });
    mkdirSync(join(root, "projects/garden/.hidden"), { recursive: true });
    writeFileSync(join(root, "projects/garden/plan.md"), "# Plan");
    writeFileSync(join(root, "projects/garden/notes.pdf"), "%PDF-1.4");
    writeFileSync(join(root, "projects/garden/run.md"), "#!/bin/sh");
    chmodSync(join(root, "projects/garden/run.md"), 0o755);
    writeFileSync(join(root, "projects/garden/page.html"), "<script></script>");
    writeFileSync(join(root, "projects/garden/go.command"), "echo hi");
    writeFileSync(join(root, "projects/garden/site.webloc"), "<plist/>");
    writeFileSync(join(root, "projects/garden/.hidden/a.md"), "hidden");
    writeFileSync(join(outside, "secret.md"), "secret");
    symlinkSync(outside, join(root, "projects/garden/link"));
    run = vi.fn<Opener["run"]>().mockResolvedValue(undefined);
    opener = { platform: "darwin", run };
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("shows a file or a folder in Finder with open -R and the absolute path as one argument", async () => {
    const res = await post("/api/files/reveal", { path: "projects/garden/plan.md" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ path: "projects/garden/plan.md", how: "reveal" });
    expect(run).toHaveBeenCalledWith("/usr/bin/open", ["-R", join(kernel.workspace.root, "projects/garden/plan.md")]);
    expect((await post("/api/files/reveal", { path: "projects/garden/beds" })).status).toBe(200);
    expect(run).toHaveBeenLastCalledWith("/usr/bin/open", ["-R", join(kernel.workspace.root, "projects/garden/beds")]);
  });

  it("passes a name with shell characters as it is, never through a shell", async () => {
    const name = "projects/garden/a; rm -rf ~ $(x) `y`.md";
    writeFileSync(join(root, name), "x");
    expect((await post("/api/files/reveal", { path: name })).status).toBe(200);
    expect(run).toHaveBeenCalledWith("/usr/bin/open", ["-R", join(kernel.workspace.root, name)]);
  });

  it("refuses traversal, absolute paths, links out, hidden files and KOS's own", async () => {
    for (const path of ["../x.md", join(outside, "secret.md"), "/etc/hosts", "projects/garden/link/secret.md", "projects/garden/link", ".kos", ".kos/write.key", "kos.sqlite", "profile.json", "projects/garden/.hidden/a.md", "projects/garden/nope.md", "", 7]) {
      const res = await post("/api/files/reveal", { path });
      expect(res.status, String(path)).toBe(400);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("opens a document in its default app, and refuses scripts, bundles, links, folders and anything executable", async () => {
    expect((await post("/api/files/open-default", { path: "projects/garden/notes.pdf" })).status).toBe(200);
    expect(run).toHaveBeenCalledWith("/usr/bin/open", [join(kernel.workspace.root, "projects/garden/notes.pdf")]);
    run.mockClear();
    const refusals: Record<string, string> = {
      "projects/garden/run.md": "executable",
      "projects/garden/page.html": "not opened from KOS",
      "projects/garden/go.command": "not opened from KOS",
      "projects/garden/site.webloc": "not opened from KOS",
      "projects/garden/beds": "only a document",
    };
    for (const [path, why] of Object.entries(refusals)) {
      const res = await post("/api/files/open-default", { path });
      expect(res.status, path).toBe(400);
      expect((res.body as { error: string }).error, path).toContain(why);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses off a Mac and says so on the status the dashboard polls", async () => {
    const linux: Opener = { platform: "linux", run };
    const res = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener: linux });
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain("only a Mac");
    expect(run).not.toHaveBeenCalled();
    expect((await handleApiRequest(kernel, { method: "GET", path: "/api/status" }, { opener: linux })).body).toMatchObject({ finder: false });
    expect((await handleApiRequest(kernel, { method: "GET", path: "/api/status" }, { opener })).body).toMatchObject({ finder: true });
  });

  it("is the dashboard's own: refused from another site and without the write key", async () => {
    const evil = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener }, { host: "127.0.0.1:4317", origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    expect(evil.status).toBe(403);
    const framed = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener }, { host: "127.0.0.1:4317", origin: "null" });
    expect(framed.status).toBe(403);
    const keyless = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener, writeKey: "k" });
    expect(keyless.status).toBe(403);
    const tokenless = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener, token: "t" });
    expect(tokenless.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
    const keyed = await post("/api/files/reveal", { path: "projects/garden/plan.md" }, { opener, writeKey: "k" }, { "x-kos-write": "k" });
    expect(keyed.status).toBe(200);
  });

  it("audits each hand-off, refused or not", async () => {
    await post("/api/files/reveal", { path: "projects/garden/plan.md" });
    await post("/api/files/open-default", { path: "projects/garden/page.html" });
    const rows = kernel.audit.recent(5).filter((r) => r.tool.startsWith("files."));
    expect(rows.map((r) => [r.tool, r.isError, JSON.parse(r.args)])).toEqual(
      expect.arrayContaining([
        ["files.reveal", false, { path: "projects/garden/plan.md" }],
        ["files.open", true, { path: "projects/garden/page.html" }],
      ]),
    );
  });

  it("says when open itself fails", async () => {
    run.mockRejectedValueOnce(new Error("open failed"));
    const res = await post("/api/files/reveal", { path: "projects/garden/plan.md" });
    expect(res.status).toBe(400);
    expect(kernel.audit.recent(1)[0]).toMatchObject({ tool: "files.reveal", isError: true, result: "open failed" });
  });
});
