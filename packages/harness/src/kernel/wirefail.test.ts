import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { createDashboardServer } from "./server.js";
import { packedFile } from "./wire.js";

/** The file whose read for compressing fails while this is set; every other read is the real one. */
const failing = vi.hoisted(() => ({ file: "" }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const readFile = ((...args: Parameters<typeof real.readFile>) => (args[0] === failing.file ? Promise.reject(new Error("EIO: read failed")) : real.readFile(...args))) as typeof real.readFile;
  return { ...real, default: { ...real, readFile }, readFile };
});

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

describe("a built file that cannot be compressed", () => {
  let root: string;
  let file: string;
  let kernel: Kernel;
  let server: Server;
  let base: string;
  const script = `export const words = ${JSON.stringify("the same line again and again. ".repeat(400))};`;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-wirefail-"));
    const ui = join(root, "ui");
    mkdirSync(join(ui, "assets"), { recursive: true });
    writeFileSync(join(ui, "index.html"), "<!doctype html><title>KOS</title>");
    file = join(ui, "assets", "index-abc.js");
    writeFileSync(file, script);
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    server = createDashboardServer(kernel, { staticDir: ui });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    failing.file = "";
    await new Promise((r) => server.close(r));
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const ask = (): Promise<{ status: number; encoding: string | undefined; body: Buffer }> =>
    new Promise((ok, fail) => {
      request(`${base}/assets/index-abc.js`, { headers: { "accept-encoding": "gzip, br" } }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d: Buffer) => parts.push(d));
        res.on("end", () => ok({ status: res.statusCode ?? 0, encoding: res.headers["content-encoding"], body: Buffer.concat(parts) }));
      })
        .on("error", fail)
        .end();
    });

  it("fails for all who waited on it, is not kept, and is made the next time it is asked for", async () => {
    failing.file = file;
    const both = await Promise.allSettled([packedFile(file, "br"), packedFile(file, "br")]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    failing.file = "";
    const next = await packedFile(file, "br");
    expect(brotliDecompressSync(next!.body).toString()).toBe(script);
  });

  it("is sent as it is, whole, and compressed again once it can be", async () => {
    failing.file = file;
    const [a, b] = await Promise.all([ask(), ask()]);
    for (const plain of [a, b]) {
      expect(plain.status).toBe(200);
      expect(plain.encoding).toBeUndefined();
      expect(plain.body.toString()).toBe(script);
    }
    failing.file = "";
    const later = await ask();
    expect(later.encoding).toBe("br");
    expect(brotliDecompressSync(later.body).toString()).toBe(script);
  });
});
