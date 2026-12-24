import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Kernel } from "./kernel.js";
import { createDashboardServer } from "./server.js";
import { acceptedEncodings, compressible, etagOf, holds } from "./wire.js";

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

describe("what goes over the wire", () => {
  it("reads what the asker takes, and what it refuses", () => {
    expect([...acceptedEncodings("gzip, deflate, br, zstd")]).toEqual(["gzip", "br"]);
    expect([...acceptedEncodings("gzip;q=0, br;q=0.8")]).toEqual(["br"]);
    expect(acceptedEncodings(undefined).size).toBe(0);
    expect(acceptedEncodings("identity").size).toBe(0);
  });

  it("compresses text of every kind and nothing already compressed", () => {
    for (const type of ["application/json", "text/javascript; charset=utf-8", "text/css", "image/svg+xml", "application/manifest+json"]) expect(compressible(type)).toBe(true);
    for (const type of ["image/png", "font/woff2", "image/jpeg", "application/octet-stream"]) expect(compressible(type)).toBe(false);
  });

  it("marks the same words the same, and knows a mark the asker holds", () => {
    expect(etagOf('{"a":1}')).toBe(etagOf('{"a":1}'));
    expect(etagOf('{"a":1}')).not.toBe(etagOf('{"a":2}'));
    const mark = etagOf("x");
    expect(holds(`W/"other", ${mark}`, mark)).toBe(true);
    expect(holds(undefined, mark)).toBe(false);
  });
});

/** One request with exactly these headers, its body as sent: fetch would decompress it and hide the encoding's size. */
function ask(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((ok, fail) => {
    request(url, { headers }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d: Buffer) => parts.push(d));
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
    })
      .on("error", fail)
      .end();
  });
}

describe("the dashboard's answers over a slow link", () => {
  let root: string;
  let kernel: Kernel;
  let server: Server;
  let base: string;
  const script = `export const words = ${JSON.stringify("the same line again and again. ".repeat(400))};`;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-wire-"));
    const ui = join(root, "ui");
    mkdirSync(join(ui, "assets"), { recursive: true });
    writeFileSync(join(ui, "index.html"), "<!doctype html><title>KOS</title>" + "<!-- pad -->".repeat(200));
    writeFileSync(join(ui, "assets", "index-abc.js"), script);
    writeFileSync(join(ui, "assets", "font-abc.woff2"), Buffer.alloc(4096, 7));
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    for (let i = 0; i < 40; i++) kernel.conversations.create({ userId: kernel.profile.ownerId, title: `A chat about the bakery ${i}` });
    server = createDashboardServer(kernel, { staticDir: ui });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("sends a built script compressed, in the best encoding the asker takes, and whole to one that takes none", async () => {
    const br = await ask(`${base}/assets/index-abc.js`, { "accept-encoding": "gzip, deflate, br" });
    expect(br.headers["content-encoding"]).toBe("br");
    expect(br.headers["vary"]).toBe("accept-encoding");
    expect(br.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(br.body.byteLength).toBeLessThan(script.length / 10);
    expect(brotliDecompressSync(br.body).toString()).toBe(script);
    const gz = await ask(`${base}/assets/index-abc.js`, { "accept-encoding": "gzip" });
    expect(gz.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(gz.body).toString()).toBe(script);
    const plain = await ask(`${base}/assets/index-abc.js`);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.toString()).toBe(script);
  });

  it("sends a font and the page itself as they are", async () => {
    const font = await ask(`${base}/assets/font-abc.woff2`, { "accept-encoding": "gzip, br" });
    expect(font.headers["content-encoding"]).toBeUndefined();
    expect(font.body.byteLength).toBe(4096);
    // The page carries this boot's write key: never compressed beside anything an asker chose.
    const page = await ask(`${base}/`, { "accept-encoding": "gzip, br", host: "127.0.0.1", "sec-fetch-site": "none" });
    expect(page.headers["content-encoding"]).toBeUndefined();
    expect(page.headers["cache-control"]).toBe("no-store");
  });

  it("sends a read compressed, and nothing at all to an asker that already holds it", async () => {
    const first = await ask(`${base}/api/conversations`, { "accept-encoding": "gzip" });
    expect(first.status).toBe(200);
    expect(first.headers["content-encoding"]).toBe("gzip");
    expect(first.headers["cache-control"]).toBe("no-store");
    const list = JSON.parse(gunzipSync(first.body).toString()) as { title: string }[];
    expect(list.length).toBeGreaterThanOrEqual(40);
    const mark = String(first.headers["etag"]);
    expect(mark).toMatch(/^W\/"/);
    const again = await ask(`${base}/api/conversations`, { "accept-encoding": "gzip", "if-none-match": mark });
    expect(again.status).toBe(304);
    expect(again.body.byteLength).toBe(0);
    // Something changed: the whole read again, under a new mark.
    kernel.conversations.create({ userId: kernel.profile.ownerId, title: "One more" });
    const changed = await ask(`${base}/api/conversations`, { "accept-encoding": "gzip", "if-none-match": mark });
    expect(changed.status).toBe(200);
    expect(changed.headers["etag"]).not.toBe(mark);
  });

  it("leaves a small read and a change as they were", async () => {
    const small = await ask(`${base}/api/health`, { "accept-encoding": "gzip" });
    expect(small.headers["content-encoding"]).toBeUndefined();
    expect(JSON.parse(small.body.toString())).toMatchObject({ ok: true });
  });
});
