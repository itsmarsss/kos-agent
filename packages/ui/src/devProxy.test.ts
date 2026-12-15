import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import config from "../vite.config.js";

interface Sent {
  headers: Record<string, string>;
  path: string;
}

/** The dev server's proxy, run on a fake request: the headers and address that reach the API. */
function proxied(route: string, event: string, headers: Record<string, string>, method = "POST"): Sent {
  const proxy = new EventEmitter();
  const rule = config.server?.proxy?.[route];
  if (!rule || typeof rule === "string") throw new Error(`no proxy rule for ${route}`);
  rule.configure?.(proxy as never, rule);
  const sent: Sent = { headers: { ...(headers.origin ? { origin: headers.origin } : {}) }, path: route };
  const proxyReq = {
    getHeader: (name: string) => sent.headers[name],
    setHeader: (name: string, value: string) => (sent.headers[name] = value),
    get path() {
      return sent.path;
    },
    set path(value: string) {
      sent.path = value;
    },
  };
  proxy.emit(event, proxyReq, { headers, method } as unknown as IncomingMessage);
  return sent;
}

const dashboard = { origin: "http://localhost:5173", "sec-fetch-site": "same-origin" };

describe("the dev server's proxy", () => {
  const api = new URL(process.env.KOS_API ?? "http://localhost:4317").origin;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes the dashboard's own page on as the API's origin", () => {
    expect(proxied("/api", "proxyReq", dashboard).headers.origin).toBe(api);
    expect(proxied("/api/socket", "proxyReqWs", dashboard).headers.origin).toBe(api);
  });

  it("leaves another site's origin as it is, so the API still refuses it", () => {
    const evil = { origin: "https://evil.example", "sec-fetch-site": "cross-site" };
    expect(proxied("/api", "proxyReq", evil).headers.origin).toBe("https://evil.example");
    expect(proxied("/api/socket", "proxyReqWs", evil).headers.origin).toBe("https://evil.example");
  });

  it("adds the write key from the file KOS keeps it in, to changes and the socket", () => {
    const dir = mkdtempSync(join(tmpdir(), "kos-devproxy-"));
    try {
      const file = join(dir, "write.key");
      writeFileSync(file, "k3y\n");
      vi.stubEnv("KOS_WRITE_KEY_FILE", file);
      expect(proxied("/api", "proxyReq", dashboard).headers["x-kos-write"]).toBe("k3y");
      expect(proxied("/api", "proxyReq", dashboard, "GET").headers["x-kos-write"]).toBeUndefined();
      expect(proxied("/api/socket", "proxyReqWs", dashboard).path).toBe("/api/socket?key=k3y");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("adds no key when there is none", () => {
    vi.stubEnv("KOS_WRITE_KEY_FILE", join(tmpdir(), "kos-devproxy-missing", "write.key"));
    expect(proxied("/api", "proxyReq", dashboard).headers["x-kos-write"]).toBeUndefined();
    expect(proxied("/api/socket", "proxyReqWs", dashboard).path).toBe("/api/socket");
  });
});
