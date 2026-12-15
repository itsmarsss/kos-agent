import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A booted kernel keeps things under the home folder (undo journals, locks): a home of its own, never the owner's.
const home = vi.hoisted(async () => {
  const { mkdtempSync: made } = await import("node:fs");
  const { tmpdir: tmp } = await import("node:os");
  const { join: at } = await import("node:path");
  const was = process.env.HOME;
  process.env.HOME = made(at(tmp(), "kos-reveal-home-"));
  return { dir: process.env.HOME, was };
});

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel, TAINTED_FILES_KEY } from "./kernel.js";
import { handleApiRequest, type DashboardServerOptions } from "./server.js";
import type { Opener } from "./reveal.js";

/**
 * Show in Finder: the owner's own act from the dashboard. Jailed, never
 * KOS's own or a hidden file, never a bundle or a folder holding one,
 * refused off a Mac, `open -R` given an argument array, behind the write
 * key and the cross-site check, and audited. There is no Open with the
 * default app.
 */

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

afterAll(async () => {
  const { dir, was } = await home;
  if (was === undefined) delete process.env.HOME;
  else process.env.HOME = was;
  rmSync(dir, { recursive: true, force: true });
});

describe("showing a file in Finder", () => {
  let root: string;
  let outside: string;
  let kernel: Kernel;
  let run: ReturnType<typeof vi.fn<Opener["run"]>>;
  let opener: Opener;

  const post = (path: string, body: Record<string, unknown>, options: DashboardServerOptions = { opener }, headers: Record<string, string> = {}) =>
    handleApiRequest(kernel, { method: "POST", path, body, headers }, options);

  beforeEach(async () => {
    await home;
    root = mkdtempSync(join(tmpdir(), "kos-reveal-"));
    outside = mkdtempSync(join(tmpdir(), "kos-reveal-out-"));
    kernel = await Kernel.boot({ rootDir: root, secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    mkdirSync(join(root, "projects/garden/beds"), { recursive: true });
    mkdirSync(join(root, "projects/garden/.hidden"), { recursive: true });
    writeFileSync(join(root, "projects/garden/plan.md"), "# Plan");
    writeFileSync(join(root, "projects/garden/go.command"), "echo hi");
    mkdirSync(join(root, "projects/tools/Thing.app/Contents"), { recursive: true });
    writeFileSync(join(root, "projects/tools/Thing.app/Contents/Info.plist"), "<plist/>");
    writeFileSync(join(root, "projects/tools/readme.md"), "read me");
    mkdirSync(join(root, "projects/kit/Helper.bundle"), { recursive: true });
    mkdirSync(join(root, "projects/kit/inner"), { recursive: true });
    writeFileSync(join(root, "projects/kit/inner/a.md"), "a");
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
    expect(res.body).toEqual({ path: "projects/garden/plan.md" });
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
    for (const path of [".", "../x.md", join(outside, "secret.md"), "/etc/hosts", "projects/garden/link/secret.md", "projects/garden/link", ".kos", ".kos/write.key", "kos.sqlite", "profile.json", "projects/garden/.hidden/a.md", "projects/garden/nope.md", "", 7]) {
      const res = await post("/api/files/reveal", { path });
      expect(res.status, String(path)).toBe(400);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("has no Open with the default app", async () => {
    const res = await post("/api/files/open-default", { path: "projects/garden/plan.md" });
    expect(res.status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it("never shows a bundle, anything inside one, or a folder that holds one, but shows a script file", async () => {
    for (const path of ["projects/tools/Thing.app", "projects/tools/Thing.app/Contents/Info.plist", "projects/tools/readme.md", "projects/kit/Helper.bundle"]) {
      const res = await post("/api/files/reveal", { path });
      expect(res.status, path).toBe(400);
      expect((res.body as { error: string }).error, path).toMatch(/bundle/);
    }
    expect(run).not.toHaveBeenCalled();
    // A folder beside a bundle is shown inside its own parent, which holds the bundle: refused too.
    expect((await post("/api/files/reveal", { path: "projects/kit/inner" })).status).toBe(400);
    // Below it, the folder Finder shows holds no bundle.
    expect((await post("/api/files/reveal", { path: "projects/kit/inner/a.md" })).status).toBe(200);
    // A .command file is a file: selected in Finder, run by nothing.
    expect((await post("/api/files/reveal", { path: "projects/garden/go.command" })).status).toBe(200);
    expect(run).toHaveBeenLastCalledWith("/usr/bin/open", ["-R", join(kernel.workspace.root, "projects/garden/go.command")]);
  });

  it("only ever selects, even when the file is swapped for a link while it is shown", async () => {
    run.mockImplementation(async () => {
      // A program racing the check: the file becomes a link to something that would run.
      unlinkSync(join(root, "projects/garden/plan.md"));
      symlinkSync(join(root, "projects/garden/go.command"), join(root, "projects/garden/plan.md"));
    });
    expect((await post("/api/files/reveal", { path: "projects/garden/plan.md" })).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("/usr/bin/open", ["-R", join(kernel.workspace.root, "projects/garden/plan.md")]);
    // Asked again, the link is refused by the jail.
    expect((await post("/api/files/reveal", { path: "projects/garden/plan.md" })).status).toBe(400);
    expect(run).toHaveBeenCalledTimes(1);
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

  it("audits each request, refused or not", async () => {
    await post("/api/files/reveal", { path: "projects/garden/plan.md" });
    await post("/api/files/reveal", { path: "projects/tools/Thing.app" });
    const rows = kernel.audit.recent(5).filter((r) => r.tool.startsWith("files."));
    expect(rows.map((r) => [r.tool, r.isError, JSON.parse(r.args)])).toEqual(
      expect.arrayContaining([
        ["files.reveal", false, { path: "projects/garden/plan.md" }],
        ["files.reveal", true, { path: "projects/tools/Thing.app" }],
      ]),
    );
  });

  it("tells the Info panel a file came from outside text, as taint.files keeps it", async () => {
    kernel.settings.set(TAINTED_FILES_KEY, ["projects/garden/plan.md"]);
    const info = (path: string) => handleApiRequest(kernel, { method: "GET", path: "/api/files/info", url: `/api/files/info?path=${encodeURIComponent(path)}` });
    expect((await info("projects/garden/plan.md")).body).toMatchObject({ outside: true });
    expect((await info("projects/garden/go.command")).body).not.toHaveProperty("outside");
  });

  it("says when open itself fails", async () => {
    run.mockRejectedValueOnce(new Error("open failed"));
    const res = await post("/api/files/reveal", { path: "projects/garden/plan.md" });
    expect(res.status).toBe(400);
    expect(kernel.audit.recent(1)[0]).toMatchObject({ tool: "files.reveal", isError: true, result: "open failed" });
  });
});
