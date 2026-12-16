import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { BrowserSessions, SESSION_TTL_MS, browserLabel, overHttps, sessionCookie, sessionCookiesOf } from "./browsersessions.js";
import { Kernel } from "./kernel.js";
import { createDashboardServer, holdsToken } from "./server.js";
import { createDashboardSocket } from "./socket.js";
import WebSocket from "ws";

const TOKEN = "a".repeat(64);
const DAY = 24 * 60 * 60 * 1000;

describe("remembered browsers", () => {
  let dir: string;
  let file: string;
  let now: number;
  const clock = (): number => now;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kos-sessions-"));
    file = join(dir, "browser-sessions.json");
    now = Date.UTC(2026, 0, 1);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps the secret's HMAC, never the secret or the token", () => {
    const { session, cookie } = new BrowserSessions(TOKEN, file, clock).create("Chrome on macOS");
    const secret = cookie.split(".")[1]!;
    expect(Buffer.from(secret, "base64url")).toHaveLength(32);
    const kept = readFileSync(file, "utf8");
    expect(kept).not.toContain(secret);
    expect(kept).not.toContain(TOKEN);
    expect(kept).toContain(session.id);
    expect(JSON.parse(kept).sessions[0].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("opens only for the cookie it gave, until revoked", () => {
    const sessions = new BrowserSessions(TOKEN, file, clock);
    const { session, cookie } = sessions.create("Firefox on Linux");
    expect(sessions.verify(cookie)?.id).toBe(session.id);
    const [id, secret] = cookie.split(".") as [string, string];
    expect(sessions.verify(`${id}.${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`)).toBeUndefined();
    expect(sessions.verify(`${id}.`)).toBeUndefined();
    expect(sessions.verify(secret)).toBeUndefined();
    expect(sessions.verify(undefined)).toBeUndefined();
    expect(sessions.revoke(session.id)).toBe(true);
    expect(sessions.verify(cookie)).toBeUndefined();
    // And a host started again reads it revoked.
    expect(new BrowserSessions(TOKEN, file, clock).verify(cookie)).toBeUndefined();
  });

  it("lapses unused after 90 days, and each use moves that on", () => {
    const sessions = new BrowserSessions(TOKEN, file, clock);
    const { cookie } = sessions.create("Safari on iOS");
    now += 80 * DAY;
    expect(sessions.verify(cookie)?.expiresAt).toBe(now + SESSION_TTL_MS);
    now += 80 * DAY;
    expect(sessions.verify(cookie)).toBeDefined();
    now += 91 * DAY;
    expect(sessions.verify(cookie)).toBeUndefined();
    expect(sessions.list()).toEqual([]);
  });

  it("opens none made under a token since rotated, and drops them", () => {
    const { cookie } = new BrowserSessions(TOKEN, file, clock).create("Chrome on macOS");
    const rotated = new BrowserSessions("b".repeat(64), file, clock);
    expect(rotated.verify(cookie)).toBeUndefined();
    expect(JSON.parse(readFileSync(file, "utf8")).sessions).toEqual([]);
    // Back to the old token: the rows are gone, not hidden.
    expect(new BrowserSessions(TOKEN, file, clock).verify(cookie)).toBeUndefined();
  });

  it("opens nothing for a row written by someone without the token", () => {
    const sessions = new BrowserSessions(TOKEN, file, clock);
    const { cookie } = sessions.create("Chrome on macOS");
    const kept = JSON.parse(readFileSync(file, "utf8")) as { sessions: Array<{ id: string; hash: string }> };
    kept.sessions.push({ ...kept.sessions[0]!, id: "forged", hash: "0".repeat(64) });
    writeFileSync(file, JSON.stringify(kept));
    const reread = new BrowserSessions(TOKEN, file, clock);
    expect(reread.verify(`forged.${cookie.split(".")[1]}`)).toBeUndefined();
    expect(reread.verify(cookie)).toBeDefined();
  });

  it("sends the cookie again once a day", () => {
    const sessions = new BrowserSessions(TOKEN, file, clock);
    const { cookie } = sessions.create("Chrome on macOS");
    expect(sessions.renew(cookie)).toBe(false);
    now += DAY;
    expect(sessions.renew(cookie)).toBe(true);
    expect(sessions.renew(cookie)).toBe(false);
    expect(sessions.renew("nobody.x")).toBe(false);
  });

  it("sets the cookie HttpOnly and SameSite=Strict, Secure under __Host- over https", () => {
    expect(sessionCookie("id.s", true)).toBe(`__Host-kos-session=id.s; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; HttpOnly; SameSite=Strict; Secure`);
    expect(sessionCookie("id.s", false)).toBe(`kos-session=id.s; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; HttpOnly; SameSite=Strict`);
    expect(sessionCookie(null, true)).toMatch(/^__Host-kos-session=; Path=\/; Max-Age=0;/);
    expect(sessionCookiesOf("a=b; kos-session=p.q; __Host-kos-session=s.t; __Host-kos-session=u.v")).toEqual([{ value: "s.t", secure: true }, { value: "u.v", secure: true }, { value: "p.q", secure: false }]);
    expect(sessionCookiesOf("kos-session=p.q")).toEqual([{ value: "p.q", secure: false }]);
    expect(sessionCookiesOf("other=1")).toEqual([]);
    expect(overHttps("https", undefined)).toBe(true);
    expect(overHttps(undefined, "https://kos.example.ts.net")).toBe(true);
    expect(overHttps("http", "http://127.0.0.1:4317")).toBe(false);
  });

  it("names a browser in a few words", () => {
    expect(browserLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")).toBe("Chrome 131 on macOS");
    expect(browserLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari 18 on iOS");
    expect(browserLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).toBe("Edge 131 on Windows");
    expect(browserLabel(undefined)).toBe("A browser");
  });
});

const stub: Inference = {
  async generate() {
    return { content: [{ type: "text", text: "hi" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
  },
};

/** The container's host behind tailscale serve: the token on every request, no write key. */
describe("a remembered browser's cookie, at the server", () => {
  let root: string;
  let kernel: Kernel;
  let server: Server;
  let base: string;
  let origin: string;
  let sessions: BrowserSessions;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "kos-sessionsrv-"));
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false } });
    mkdirSync(join(root, "home"), { recursive: true });
    sessions = new BrowserSessions(TOKEN, join(root, "home", "browser-sessions.json"));
    server = createDashboardServer(kernel, { token: TOKEN, sessions, tokenForWrites: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    origin = base;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

  const remember = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${base}/api/browser-sessions`, { method: "POST", headers: { "content-type": "application/json", origin, ...headers }, body: "{}" });
  const cookieOf = (res: Response): string => res.headers.get("set-cookie")!.split(";")[0]!;
  const signIn = async (): Promise<string> => cookieOf(await remember({ "x-kos-token": TOKEN, "x-forwarded-proto": "https" }));
  const status = (headers: Record<string, string>): Promise<number> => fetch(`${base}/api/status`, { headers }).then((r) => r.status);
  const setAuto = (headers: Record<string, string>, id: string): Promise<Response> =>
    fetch(`${base}/api/conversations/mode`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ id, mode: { mode: "auto" } }) });

  it("never sets a cookie for a wrong token", async () => {
    const res = await remember({ "x-kos-token": "b".repeat(64) });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(sessions.list()).toEqual([]);
  });

  it("sets a Secure __Host- cookie for the right token over https, and the cookie opens reads", async () => {
    const res = await remember({ "x-kos-token": TOKEN, "x-forwarded-proto": "https", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36" });
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-kos-session=[0-9a-f]{12}\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict; Secure$/);
    expect(sessions.list()[0]!.label).toBe("Chrome 131 on macOS");
    const cookie = cookieOf(res);
    expect(await status({ cookie, "sec-fetch-site": "same-origin" })).toBe(200);
    expect(await status({ cookie })).toBe(200);
    expect(await status({})).toBe(401);
  });

  it("is not secure over plain http", async () => {
    const res = await remember({ "x-kos-token": TOKEN });
    expect(res.headers.get("set-cookie")).toMatch(/^kos-session=.*HttpOnly; SameSite=Strict$/);
  });

  it("opens nothing from a frame or a page on another origin", async () => {
    const cookie = await signIn();
    expect(await status({ cookie, "sec-fetch-site": "cross-site" })).toBe(401);
    expect(await status({ cookie, "sec-fetch-site": "same-site" })).toBe(401);
  });

  it("refuses a wrong, revoked or rotated session", async () => {
    const cookie = await signIn();
    expect(await status({ cookie: `${cookie.slice(0, -1)}${cookie.endsWith("x") ? "y" : "x"}` })).toBe(401);
    const id = cookie.split("=")[1]!.split(".")[0]!;
    const revoked = await fetch(`${base}/api/browser-sessions/revoke`, { method: "POST", headers: { "content-type": "application/json", cookie, origin }, body: JSON.stringify({ id }) });
    expect(revoked.status).toBe(200);
    expect(revoked.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect(await status({ cookie })).toBe(401);

    const again = await signIn();
    expect(holdsToken({ method: "GET", path: "/api/socket", headers: { cookie: again } }, { token: TOKEN, sessions })).toBe(true);
    const rotated = new BrowserSessions("c".repeat(64), join(root, "home", "browser-sessions.json"));
    expect(holdsToken({ method: "GET", path: "/api/socket", headers: { cookie: again } }, { token: "c".repeat(64), sessions: rotated })).toBe(false);
  });

  it("makes a change only with the dashboard's own Origin", async () => {
    const cookie = await signIn();
    const chat = kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Mine" });
    // A cookie with no Origin is no proof of a change at all.
    expect((await setAuto({ cookie }, chat.id)).status).toBe(401);
    expect((await setAuto({ cookie, origin: "https://elsewhere.example" }, chat.id)).status).toBe(403);
    expect((await setAuto({ cookie, origin: "null" }, chat.id)).status).toBe(403);
    expect((await setAuto({ cookie, origin }, chat.id)).status).toBe(200);
  });

  it("mints no session from a cookie, and signs this browser out", async () => {
    const cookie = await signIn();
    const minted = await remember({ cookie });
    expect(minted.status).toBe(403);
    expect(minted.headers.get("set-cookie")).toBeNull();
    const out = await fetch(`${base}/api/browser-sessions/sign-out`, { method: "POST", headers: { cookie, origin }, body: "{}" });
    expect(out.headers.get("set-cookie")).toMatch(/^__Host-kos-session=; Path=\/; Max-Age=0;/);
    expect(await status({ cookie })).toBe(401);
  });

  it("renames a browser", async () => {
    const cookie = await signIn();
    const id = cookie.split("=")[1]!.split(".")[0]!;
    const rename = (body: unknown): Promise<Response> => fetch(`${base}/api/browser-sessions/rename`, { method: "POST", headers: { "content-type": "application/json", cookie, origin }, body: JSON.stringify(body) });
    expect((await rename({ id, label: "  Work laptop  " })).status).toBe(200);
    expect(sessions.list()[0]!.label).toBe("Work laptop");
    expect((await rename({ id, label: " " })).status).toBe(400);
    expect((await rename({ id: "nobody", label: "x" })).status).toBe(400);
  });

  it("opens nothing for a request whose Origin or Referer names another origin, as a plain-http page sends no Sec-Fetch-Site", async () => {
    const cookie = await signIn();
    const other = base.replace(/:(\d+)$/, (_, p: string) => `:${Number(p) + 1}`);
    expect(await status({ cookie, referer: `${base}/#/inbox` })).toBe(200);
    expect(await status({ cookie, referer: `${other}/site/` })).toBe(401);
    expect(await status({ cookie, origin: other })).toBe(401);
    expect(await status({ cookie, origin: "null" })).toBe(401);
  });

  /** A request by Node's own client, which may name any Host. */
  const asHost = (host: string, path: string, method: string, headers: Record<string, string>): Promise<{ status: number; setCookie: string[] }> =>
    new Promise((done, fail) => {
      const req = request(`${base}${path}`, { method, headers: { ...headers, host } }, (res) => {
        res.resume();
        res.on("end", () => done({ status: res.statusCode ?? 0, setCookie: res.headers["set-cookie"] ?? [] }));
      });
      req.on("error", fail);
      req.end(method === "POST" ? "{}" : undefined);
    });

  it("remembers a browser over plain http only on this machine, and honours a plain cookie only there", async () => {
    const plain = cookieOf(await remember({ "x-kos-token": TOKEN }));
    expect(plain).toMatch(/^kos-session=/);
    expect(await status({ cookie: plain })).toBe(200);
    const lan = await asHost(`192.168.1.5:${base.split(":").at(-1)}`, "/api/browser-sessions", "POST", { "x-kos-token": TOKEN, "content-type": "application/json" });
    expect(lan.status).toBe(400);
    expect(lan.setCookie).toEqual([]);
    expect((await asHost(`192.168.1.5:${base.split(":").at(-1)}`, "/api/status", "GET", { cookie: plain })).status).toBe(401);
  });

  it("is not hidden by a cookie of the same name a page on another port planted first", async () => {
    const cookie = await signIn();
    expect(await status({ cookie: `__Host-kos-session=planted.x; ${cookie}; kos-session=also.y` })).toBe(200);
  });

  it("signs a browser with a stale cookie out without the token", async () => {
    const cookie = await signIn();
    sessions.revokeAll();
    const out = await fetch(`${base}/api/browser-sessions/sign-out`, { method: "POST", headers: { cookie, origin } });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toMatch(/^__Host-kos-session=; Path=\/; Max-Age=0;/);
    expect(await out.json()).toEqual({ signedOut: null });
  });

  it("signs no address for a cookie: a ticket would outlive a revoke", async () => {
    const cookie = await signIn();
    expect((await fetch(`${base}/api/sign?url=${encodeURIComponent("/api/socket")}`, { headers: { cookie } })).status).toBe(403);
    expect((await fetch(`${base}/api/sign?url=${encodeURIComponent("/api/socket")}`, { headers: { "x-kos-token": TOKEN } })).status).toBe(200);
  });

  it("closes the sockets a session opened when it is revoked, and only those", async () => {
    const live = createDashboardSocket(kernel, { token: TOKEN, sessions });
    /** The server's end of each connection, in the order they came. */
    const ends: Duplex[] = [];
    server.on("upgrade", (req, socket, head) => {
      ends.push(socket);
      if (!live.upgrade(req, socket, head)) socket.destroy();
    });
    const open = async (headers: Record<string, string>): Promise<WebSocket> => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/api/socket`, { headers: { origin, ...headers } });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      return ws;
    };
    const closed = (ws: WebSocket): Promise<number> => new Promise((r) => (ws.readyState === WebSocket.CLOSED ? r(-1) : ws.once("close", (code) => r(code))));
    const cut = (ws: WebSocket): Promise<unknown> => closed(ws).then((code) => expect([4001, 1006]).toContain(code));
    try {
      const first = await signIn();
      const second = await signIn();
      const a = await open({ cookie: first });
      const aEnd = ends.at(-1)!;
      const b = await open({ cookie: second });
      const byToken = await open({ "x-kos-token": TOKEN });
      // A browser that never answers the close: cut at once all the same, not after the 30 s a close may wait.
      (a as unknown as { _socket: Duplex })._socket.pause();
      sessions.revoke(first.split("=")[1]!.split(".")[0]!);
      expect(aEnd.destroyed).toBe(true);
      a.terminate();
      expect(b.readyState).toBe(WebSocket.OPEN);
      await fetch(`${base}/api/browser-sessions/sign-out`, { method: "POST", headers: { cookie: second, origin } });
      await cut(b);
      await expect(open({ cookie: first })).rejects.toThrow(/403/);
      const c = await open({ cookie: await signIn() });
      sessions.revokeAll();
      await cut(c);
      expect(byToken.readyState).toBe(WebSocket.OPEN);
      byToken.close();
    } finally {
      live.close();
    }
  });

  it("lists the browsers and says which is this one", async () => {
    const cookie = await signIn();
    await signIn();
    const listed = (await (await fetch(`${base}/api/browser-sessions`, { headers: { cookie } })).json()) as { on: boolean; current: string; sessions: Array<{ id: string }> };
    expect(listed.on).toBe(true);
    expect(listed.sessions).toHaveLength(2);
    expect(listed.current).toBe(cookie.split("=")[1]!.split(".")[0]);
    const all = await fetch(`${base}/api/browser-sessions/revoke-all`, { method: "POST", headers: { "x-kos-token": TOKEN }, body: "{}" });
    expect(await all.json()).toEqual({ revoked: 2 });
    expect(await status({ cookie })).toBe(401);
  });
});
