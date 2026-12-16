import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { payloadOf, plainLine, safeRoute, WebPush } from "./push.js";
import { pushLabel, webPushRoutes } from "./routes.js";
import { isPushService, PushStore } from "./store.js";
import { loadVapidKey, vapidAuthorization } from "./vapid.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kos-webpush-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A browser's subscription, with keys a real one would have. */
function browser(host = "fcm.googleapis.com"): { endpoint: string; p256dh: string; auth: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: `https://${host}/fcm/send/${randomBytes(8).toString("hex")}`, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

/** A push service that answers each endpoint as told, and keeps what it was sent. */
function service(answers: Record<string, number> = {}): { fetch: typeof fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(null, { status: answers[String(url)] ?? 201 });
  }) as typeof fetch;
  return { fetch: fake, calls };
}

describe("the VAPID key", () => {
  it("is made once at 0600 and read back the same", () => {
    const path = join(dir, "keys", "vapid.key");
    const made = loadVapidKey({ path });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(loadVapidKey({ path }).publicKey).toBe(made.publicKey);
    expect(Buffer.from(made.publicKey, "base64url")).toHaveLength(65);
  });

  it("signs an ES256 claim for the push service's origin", () => {
    const key = loadVapidKey({ path: join(dir, "vapid.key") });
    const header = vapidAuthorization(key, "https://web.push.apple.com/abc", "https://kos.example.ts.net", 1_000_000);
    const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(k).toBe(key.publicKey);
    const [head, claims, sig] = token!.split(".");
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({ aud: "https://web.push.apple.com", exp: 1000 + 12 * 3600, sub: "https://kos.example.ts.net" });
    const pub = createPublicKey(key.privateKey);
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
  });
});

describe("the subscriptions", () => {
  it("take only a known push service over https, with a browser's keys", () => {
    expect(isPushService("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isPushService("https://web.push.apple.com/x")).toBe(true);
    expect(isPushService("https://wns2-bl2p.notify.windows.com/w/?token=x")).toBe(true);
    expect(isPushService("http://fcm.googleapis.com/x")).toBe(false);
    expect(isPushService("https://127.0.0.1/x")).toBe(false);
    expect(isPushService("https://fcm.googleapis.com.evil.test/x")).toBe(false);
    expect(isPushService("https://fcm.googleapis.com:8443/x")).toBe(false);
    const store = new PushStore(join(dir, "push.json"));
    expect(() => store.add({ ...browser(), p256dh: "short" }, "x", "")).toThrow(/P-256/);
    expect(() => store.add({ ...browser(), endpoint: "https://localhost/x" }, "x", "")).toThrow(/push service/);
  });

  it("keep one row per endpoint, at 0600, listed without endpoints or keys", () => {
    const file = join(dir, "push.json");
    const store = new PushStore(file);
    const one = browser();
    const a = store.add(one, "Safari on iPhone", "https://kos.example.ts.net");
    const again = store.add(one, "KOS on iPhone", "https://kos.example.ts.net");
    expect(again.id).toBe(a.id);
    expect(store.list()).toEqual([{ id: a.id, label: "KOS on iPhone", service: "fcm.googleapis.com", createdAt: a.createdAt }]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(new PushStore(file).list()).toHaveLength(1);
    expect(JSON.stringify(store.list())).not.toContain(one.auth);
    expect(store.remove({ endpoint: one.endpoint })).toBe(true);
    expect(new PushStore(file).list()).toEqual([]);
  });
});

describe("sending", () => {
  it("posts each browser an encrypted, signed message, and forgets one its service answers 404 or 410", async () => {
    const store = new PushStore(join(dir, "push.json"));
    const kept = store.add(browser(), "Chrome on Android", "https://kos.example.ts.net");
    const gone = browser("web.push.apple.com");
    const missing = browser("updates.push.services.mozilla.com");
    store.add(gone, "KOS on iPhone", "https://kos.example.ts.net");
    store.add(missing, "Firefox on Linux", "http://localhost:4317");
    const { fetch, calls } = service({ [gone.endpoint]: 410, [missing.endpoint]: 404 });
    const logs: string[] = [];
    const push = new WebPush({ store, key: () => loadVapidKey({ path: join(dir, "vapid.key") }), fetch, log: (l) => logs.push(l) });

    const outcome = await push.send({ title: "Garden asks", body: "Write notes/list.md", url: "/#/inbox/41", tag: "ask-41", urgency: "high", ttl: 120 });

    expect(outcome).toEqual({ sent: 1, dropped: 2, failed: 0 });
    expect(store.list().map((b) => b.id)).toEqual([kept.id]);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "120", urgency: "high", topic: "ask-41" });
    expect(headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect(calls[0]!.init.redirect).toBe("error");
    // Encrypted: none of the words are on the wire.
    expect(Buffer.from(calls[0]!.init.body as Buffer).toString("latin1")).not.toContain("Garden");
    // The log names the service, never an endpoint.
    expect(logs.join("\n")).not.toContain(gone.endpoint);
    expect(logs.join("\n")).toContain("web.push.apple.com");
    // Not on https, the contact is a mailto.
    const firefox = calls.find((c) => c.url === missing.endpoint)!;
    const claims = (firefox.init.headers as Record<string, string>).authorization!.split(" ")[1]!.slice(2).split(".")[1]!;
    expect(JSON.parse(Buffer.from(claims, "base64url").toString()).sub).toBe("mailto:kos@localhost");
  });

  it("keeps a browser whose service failed for another reason, and sends nothing with no browsers", async () => {
    const store = new PushStore(join(dir, "push.json"));
    const one = browser();
    store.add(one, "Chrome", "");
    const { fetch, calls } = service({ [one.endpoint]: 500 });
    const push = new WebPush({ store, key: () => loadVapidKey({ path: join(dir, "vapid.key") }), fetch, log: () => undefined });
    expect(await push.send({ title: "t", body: "b", url: "/" })).toEqual({ sent: 0, dropped: 0, failed: 1 });
    expect(store.list()).toHaveLength(1);
    store.remove({ endpoint: one.endpoint });
    expect(push.reaches).toBe(false);
    await push.send({ title: "t", body: "b", url: "/" });
    expect(calls).toHaveLength(1);
    // The key is made on first use, not before.
    expect(existsSync(join(dir, "vapid.key"))).toBe(true);
  });

  it("carries a title, one plain scrubbed line and a dashboard route, nothing else", () => {
    const scrub = (t: string): string => t.replaceAll("sk-live-123", "[secret]");
    const sent = payloadOf({ title: "**Garden** asks", body: "Pay with sk-live-123 at [the shop](https://evil.test)\n‮evil `now` <t:0:R> <@123>", url: "javascript:alert(1)", tag: "ask 41/x" }, scrub, "UTC");
    expect(sent).toEqual({ title: "Garden asks", body: "Pay with [secret] at the shop evil now Thu 12:00 AM", url: "/", tag: "ask-41-x" });
    expect(safeRoute("/#/inbox/41")).toBe("/#/inbox/41");
    expect(safeRoute("https://evil.test/#/inbox")).toBe("/");
    expect(safeRoute("/#/chats/a\"><script>")).toBe("/");
    expect(plainLine("x".repeat(300), 180)).toHaveLength(180);
  });
});

describe("the routes", () => {
  const kernel = {} as Kernel;

  function setup(): { store: PushStore; options: Parameters<typeof handleApiRequest>[2] } {
    const store = new PushStore(join(dir, "push.json"));
    const push = new WebPush({ store, key: () => loadVapidKey({ path: join(dir, "vapid.key") }), fetch: service().fetch });
    return { store, options: { token: "owner-token", writeKey: "page-key", extensions: [webPushRoutes(push, store)] } };
  }
  const sub = browser("web.push.apple.com");
  const subscribe = { subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, standalone: true };
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

  it("let only the owner's signed-in dashboard subscribe", async () => {
    const { store, options } = setup();
    const post = (headers: Record<string, string>) => handleApiRequest(kernel, { method: "POST", path: "/api/push/subscribe", body: subscribe, headers: { "content-type": "application/json", ...headers } }, options);
    expect((await post({})).status).toBe(401);
    expect((await post({ "x-kos-token": "wrong" })).status).toBe(401);
    expect((await post({ "x-kos-token": "owner-token", origin: "https://evil.test", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(store.list()).toEqual([]);
    const ok = await post({ "x-kos-token": "owner-token", host: "kos.example.ts.net", origin: "https://kos.example.ts.net", "sec-fetch-site": "same-origin", "user-agent": iphone });
    expect(ok.status).toBe(200);
    expect(store.list()).toMatchObject([{ label: "Safari 18 on iOS, Home Screen app", service: "web.push.apple.com" }]);
    expect(store.all()[0]!.origin).toBe("https://kos.example.ts.net");
  });

  it("give the public key and the browsers to a reader with the token, and revoke one", async () => {
    const { store, options } = setup();
    const authed = { "x-kos-token": "owner-token" };
    expect((await handleApiRequest(kernel, { method: "GET", path: "/api/push", headers: {} }, options)).status).toBe(401);
    await handleApiRequest(kernel, { method: "POST", path: "/api/push/subscribe", body: subscribe, headers: authed }, options);
    const got = await handleApiRequest(kernel, { method: "GET", path: "/api/push", headers: authed }, options);
    const body = got.body as { publicKey: string; browsers: { id: string }[] };
    expect(Buffer.from(body.publicKey, "base64url")).toHaveLength(65);
    expect(JSON.stringify(body)).not.toContain(sub.endpoint);
    const lookup = await handleApiRequest(kernel, { method: "POST", path: "/api/push/lookup", body: { endpoint: sub.endpoint }, headers: authed }, options);
    expect((lookup.body as { browser: { id: string } }).browser.id).toBe(body.browsers[0]!.id);
    const test = await handleApiRequest(kernel, { method: "POST", path: "/api/push/test", body: { endpoint: sub.endpoint }, headers: authed }, options);
    expect(test.body).toEqual({ sent: 1, dropped: 0, failed: 0 });
    const gone = await handleApiRequest(kernel, { method: "POST", path: "/api/push/unsubscribe", body: { id: body.browsers[0]!.id }, headers: authed }, options);
    expect(gone.body).toEqual({ removed: true });
    expect(store.list()).toEqual([]);
    expect(readFileSync(join(dir, "push.json"), "utf8")).not.toContain(sub.endpoint);
  });

  it("name a browser as it is remembered, and drop it with its session", async () => {
    const store = new PushStore(join(dir, "push.json"));
    const push = new WebPush({ store, key: () => loadVapidKey({ path: join(dir, "vapid.key") }), fetch: service().fetch });
    const session = { id: "s1", label: "My phone", createdAt: 1, lastUsedAt: 1, expiresAt: 2 };
    const options = { token: "owner-token", extensions: [webPushRoutes(push, store, () => session)] };
    await handleApiRequest(kernel, { method: "POST", path: "/api/push/subscribe", body: subscribe, headers: { "x-kos-token": "owner-token" } }, options);
    expect(store.list()).toMatchObject([{ label: "My phone, Home Screen app", session: "s1" }]);
    const other = browser();
    store.add(other, "Chrome", "");
    expect(store.removeSessions(["s2"])).toBe(0);
    expect(store.removeSessions(["s1"])).toBe(1);
    expect(store.list()).toMatchObject([{ label: "Chrome" }]);
    expect(pushLabel(iphone, false)).toBe("Safari 18 on iOS");
  });
});
