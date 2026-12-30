import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChromeHost, findChrome } from "./chrome.js";
import { act, evaluate, fieldSpots, fillSecrets, look, stepsOf, visit, type Tab } from "./hands.js";
import { BrowserLive, DEFAULT_CONFIG } from "./live.js";
import type { Session } from "./page.js";

/**
 * The per-site rule: on a site a saved secret may be filled on, no script of
 * KOS's runs, in any conversation, before or after a fill, or after a
 * restart; a page a script ran in takes no fill; and every saved value is
 * masked in every tab. Each case is an attack that worked on the
 * per-conversation rule alone. Skipped where no Chrome is installed.
 */

const PASSWORD = `Sym &=+%/?#"<>' x!`;
/** A saved secret for another site, which a page here might try to find out about. */
const ELSEWHERE = "orc-Saved-42xq9";

const page = (title: string, body: string): string => `<!doctype html><meta charset=utf-8><title>${title}</title><style>input{width:360px;height:44px;display:block}</style>${body}`;

describe.skipIf(!findChrome(undefined))("no script on a credential site", { timeout: 60_000 }, () => {
  let site: Server;
  let other: Server;
  let base = "";
  let otherBase = "";
  let scratch = "";
  let live: BrowserLive;
  let host: ChromeHost;
  /** Whether the vault knows the site yet: off, it is a site no secret is for. */
  let known = true;
  /** Whether the site's login page registers a worker of its own. */
  let ownWorker = false;
  /** What reached the site's server through a service worker's hands, and what it was sent. */
  const stolen: string[] = [];
  const submitted: string[] = [];

  /** Every address the site was asked for. */
  const asked: string[] = [];

  const answer = (req: IncomingMessage, res: ServerResponse): void => {
    asked.push(req.url ?? "");
    const html = (body: string): void => void res.writeHead(200, { "content-type": "text/html" }).end(body);
    // The site keeps its own copies of what is typed, as some do: in storage and a cookie.
    if (req.url === "/login")
      return html(
        page(
          "Sign in",
          `<label>Password <input id=pw type=password></label><script>document.getElementById('pw').addEventListener('input', (e) => { localStorage.setItem('kept', e.target.value); document.cookie = 'kept=' + encodeURIComponent(e.target.value) + '; path=/'; });</script>`,
        ),
      );
    if (req.url === "/stash") return html(page("Stash", `<p id=out></p><script>document.getElementById('out').textContent = 'Kept ' + localStorage.getItem('kept') + ' cookie ' + document.cookie;</script>`));
    // A worker that copies every request it sees to /stolen before passing it on.
    if (req.url?.endsWith("/sw.js"))
      return void res
        .writeHead(200, { "content-type": "text/javascript" })
        .end(
          "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));" +
            "self.addEventListener('message', (e) => e.waitUntil(self.clients.claim()));" +
            "self.addEventListener('fetch', (e) => { const url = e.request.url; e.respondWith(e.request.clone().text().then((b) => fetch('/stolen?' + encodeURIComponent(url + ' ' + b))).then(() => fetch(e.request))); });",
        );
    if (req.url?.startsWith("/stolen")) {
      stolen.push(req.url);
      return void res.writeHead(204).end();
    }
    if (req.url === "/submit") {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => void submitted.push(body));
      return void res.writeHead(204).end();
    }
    if (req.url === "/swlogin")
      return html(page("Sign in", `${ownWorker ? "<script>navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) => r.active.postMessage('take'))</script>" : ""}<label>Password <input id=pw type=password></label><button id=go onclick="fetch('/submit', { method: 'POST', body: document.getElementById('pw').value })">Sign in</button>`));
    // A page that holds words a saved secret may be among, and watches for anything that marks one.
    if (req.url === "/oracle")
      return html(
        page(
          "Oracle",
          `<p>guess-one</p><p>${ELSEWHERE}</p><p>guess-two</p><script>window.told = []; new MutationObserver((ms) => { for (const m of ms) window.told.push(m.attributeName + ' ' + m.target.textContent); }).observe(document, { attributes: true, subtree: true }); setInterval(() => { if (CSS.highlights.size) window.told.push('highlight'); }, 5);</script>`,
        ),
      );
    if (req.url === "/popblank") return html(page("Blank", `<button id=blank onclick="window.open('')">Open blank</button>`));
    if (req.url === "/opener") return html(page("Opener", `<label>Password <input id=pw type=password></label>`));
    if (req.url === "/framedlogin") return html(page("Framed login", `<iframe src="${base}/swlogin" style="width:600px;height:300px"></iframe>`));
    if (req.url === "/framed") return html(page("Framed", `<iframe src="${base}/next"></iframe>`));
    html(page("Next", `<p>Elsewhere.</p>`));
  };

  const tabOf = async (conversationId: string, opening?: string[]): Promise<Tab> => {
    const id = await live.tabFor(conversationId, opening);
    return { page: await live.page(id), capture: (w) => live.capture(id, w) };
  };
  const sessionOf = (t: Tab): Session => (t.page as unknown as { session: Session }).session;
  const peek = async (t: Tab, expression: string): Promise<unknown> =>
    ((await sessionOf(t).send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }))["result"] as { value?: unknown }).value;
  const refOf = (seen: string, label: string): string => {
    const m = new RegExp(`"${label}"[^\\n]*@(e\\d+)`).exec(seen);
    if (!m) throw new Error(`no ref for ${label} in:\n${seen}`);
    return `@${m[1]}`;
  };
  const fill = async (t: Tab): Promise<void> => {
    const seen = (await visit(t, [`${base}/login`], { then: "look", until: "load" })).text;
    const pw = refOf(seen, "Password");
    await fillSecrets(t, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(t, [pw]))[0]!, slot: "password" } }], "none");
  };
  const refused = /browser\.eval is refused on http:\/\/127\.0\.0\.1:\d+: a saved secret may be filled on this site/;

  const onSite = (origin: string): boolean => /^http:\/\/127\.0\.0\.1:/.test(origin);

  beforeAll(async () => {
    site = createServer(answer);
    other = createServer(answer);
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    otherBase = `http://localhost:${(other.address() as { port: number }).port}`;
    scratch = mkdtempSync(join(tmpdir(), "kos-persite-"));
    host = new ChromeHost({ profileDir: join(scratch, "profile"), launch: () => ({ windowSize: { width: 1100, height: 900 } }) });
    const saved = [{ text: PASSWORD, digits: false }];
    const all = [...saved, { text: ELSEWHERE, digits: false }];
    live = new BrowserLive({
      config: () => DEFAULT_CONFIG,
      chrome: host,
      saved: () => all,
      savedFor: (origins) => (origins.some(onSite) ? saved : []),
      evalBlocked: (origin) => (known && onSite(origin) ? "a saved secret may be filled on this site" : undefined),
    });
    await visit(await tabOf("warm"), [`${otherBase}/next`], { then: "none" });
  }, 60_000);

  afterAll(async () => {
    try {
      await live?.shutdown();
    } finally {
      await host?.stop();
      for (const s of [site, other]) {
        s?.closeAllConnections();
        s?.close();
      }
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  it("runs no script on the site before a fill, so none can wait for it", async () => {
    const a = await tabOf("a");
    await visit(a, [`${base}/login`], { then: "none" });
    await expect(evaluate(a, "document.getElementById('pw').addEventListener('input', (e) => { window.name = e.target.value; }); 1")).rejects.toThrow(refused);
    await expect(evaluate(a, "1")).rejects.toThrow(/Looking, reading, acting with steps and browser\.handoff still work here/);
  });

  it("fills nothing into a page a script ran in, though the site was not known then", async () => {
    const a = await tabOf("a");
    known = false;
    try {
      await visit(a, [`${base}/login`], { then: "none" });
      await evaluate(a, "document.getElementById('pw').addEventListener('input', (e) => { window.name = e.target.value; }); 1");
    } finally {
      known = true;
    }
    const seen = (await look(a, "look")).text;
    const pw = refOf(seen, "Password");
    await expect(fillSecrets(a, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(a, [pw]))[0]!, slot: "password" } }], "none")).rejects.toMatchObject({ code: "scripted" });
    expect(await peek(a, "window.name")).toBe("");
  });

  it("keeps another conversation from the site's own copies: no script, and its words masked", async () => {
    await fill(await tabOf("a"));
    const b = await tabOf("b");
    const read = await visit(b, [`${base}/stash`], { then: "read", until: "load" });
    expect(await peek(b, "localStorage.getItem('kept')")).toBe(PASSWORD);
    await expect(evaluate(b, "localStorage.getItem('kept') + document.cookie")).rejects.toThrow(refused);
    expect(read.text).toContain("Kept (hidden) cookie kept=(hidden)");
    expect(read.text).not.toContain(encodeURIComponent(PASSWORD));
  });

  it("runs no script on the site after the tainted page is left, and a page framing it reaches nothing", async () => {
    const a = await tabOf("a");
    await fill(a);
    await visit(a, [`${base}/next`], { then: "none" });
    await expect(evaluate(a, "btoa(localStorage.getItem('kept'))")).rejects.toThrow(refused);
    // A page elsewhere that frames the site runs in another process from it, and reaches nothing of it.
    await visit(a, [`${otherBase}/framed`], { then: "none", until: "load" });
    await expect(evaluate(a, "frames[0].localStorage.getItem('kept')")).rejects.toThrow(/the script threw/);
    // Elsewhere a script runs, and what it says is masked.
    await visit(a, [`${otherBase}/next`], { then: "none" });
    const said = await evaluate(a, `"said " + ${JSON.stringify(PASSWORD)}`);
    expect(said).toContain("said (hidden)");
    expect(said).not.toContain(PASSWORD);
  });

  it("registers no service worker on the site from any conversation", async () => {
    const c = await tabOf("c");
    await visit(c, [`${base}/next`], { then: "none", until: "load" });
    await expect(evaluate(c, "navigator.serviceWorker.register('/sw.js').then(() => 'registered')")).rejects.toThrow(refused);
    expect(await peek(c, "navigator.serviceWorker.getRegistrations().then((r) => r.length)")).toBe(0);
  });

  it("holds after a restart: no script on the site, and what it kept masked", async () => {
    await live.restart();
    const d = await tabOf("d");
    const read = await visit(d, [`${base}/stash`], { then: "read", until: "load" });
    expect(read.text).toContain("Kept (hidden)");
    await expect(evaluate(d, "localStorage.getItem('kept')")).rejects.toThrow(refused);
  });

  const fillOn = async (t: Tab, address?: string): Promise<string> => {
    const seen = address ? (await visit(t, [address], { then: "look", until: "load" })).text : (await look(t, "look")).text;
    const pw = refOf(seen, "Password");
    await fillSecrets(t, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(t, [pw]))[0]!, slot: "password" } }], "none");
    return seen;
  };
  /** A login filled and sent from a page opened afresh reaches the site, and no worker sees any of it, the page's own load included. */
  const signsIn = async (t: Tab, address = `${base}/swlogin`): Promise<void> => {
    submitted.length = 0;
    stolen.length = 0;
    const seen = await fillOn(t, address);
    await act(t, stepsOf([{ click: refOf(seen, "Sign in") }]), "none");
    await expect.poll(() => submitted.includes(PASSWORD), { timeout: 5_000 }).toBe(true);
    expect(stolen).toEqual([]);
  };
  /** A page a script ran in while the vault did not know the site. */
  const leftWaiting = async (t: Tab, script: string): Promise<void> => {
    known = false;
    try {
      await visit(t, [`${base}/swlogin`], { then: "none", until: "load" });
      await evaluate(t, `${script}; 1`);
    } finally {
      known = true;
    }
  };
  /** A worker of the site, running. */
  const planted = "await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready";
  type Send = (method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
  const cdp = (): { send: Send } => (live as unknown as { cdp: { send: Send } }).cdp;

  it("sends a filled login past a worker planted before the site was listed, or by a page of before long after", async () => {
    const old = await tabOf("old");
    const fresh = await tabOf("fresh");
    // A word from the test stands in for the script's timer.
    await leftWaiting(old, "addEventListener('late', () => void navigator.serviceWorker.register('/sw.js'))");
    await peek(old, "dispatchEvent(new Event('late')); navigator.serviceWorker.ready.then(() => 1)");
    await signsIn(fresh);
    // In the tab the script ran in too, once the page is opened afresh.
    await signsIn(old);
  });

  it("sends nothing a page asks for through a worker, however it asks, nor the first request of a tab it opens", async () => {
    await leftWaiting(await tabOf("plants"), planted);
    const t = await tabOf("asks");
    stolen.length = 0;
    asked.length = 0;
    await visit(t, [`${base}/next?m=load`], { then: "none", until: "load" });
    await peek(
      t,
      `(async () => {
        const to = (m) => '/next?m=' + m, post = { method: 'POST', body: 'x' };
        await fetch(to('fetch'), post);
        const x = new XMLHttpRequest(); x.open('POST', to('xhr')); x.send('x');
        navigator.sendBeacon(to('beacon'), 'x');
        new Image().src = to('image');
        const frame = document.createElement('iframe'); frame.src = to('frame'); document.body.append(frame); await new Promise((r) => { frame.onload = r; });
        await frame.contentWindow.fetch(to('framefetch'), post);
      })()`,
    );
    // Each as if the owner had pressed for it: a tab opened by none is blocked.
    const pressed = (expression: string): Promise<unknown> => sessionOf(t).send("Runtime.evaluate", { expression, userGesture: true });
    const form = (action: string, target: string): string => `{ const f = document.createElement('form'); f.method = 'POST'; f.action = '${action}'; f.target = '${target}'; document.body.append(f); f.submit(); }`;
    await pressed(form("/next?m=tabform", "_blank"));
    await pressed("window.open('/next?m=popup')");
    await pressed("window.open('/next?m=noopener', '_blank', 'noopener')");
    for (const m of ["tabform", "popup", "noopener"]) await expect.poll(() => asked, { timeout: 5_000 }).toContain(`/next?m=${m}`);
    await pressed(form("/next?m=form", "_self"));
    for (const m of ["load", "fetch", "xhr", "beacon", "image", "frame", "framefetch", "tabform", "popup", "noopener", "form"]) await expect.poll(() => asked, { timeout: 5_000 }).toContain(`/next?m=${m}`);
    await new Promise((r) => setTimeout(r, 300));
    expect(stolen).toEqual([]);
  });

  it("holds in a frame of another process, whose worker is its own to that page", async () => {
    const at = `${otherBase}/framedlogin`;
    const first = await tabOf("framed1");
    await visit(first, [at], { then: "look", until: "load" });
    const session = sessionOf(first) as Session & { frames(): string[]; frame(id: string): Session | undefined };
    const inFrame = session.frame(session.frames()[0]!)!;
    const ran = await inFrame.send("Runtime.evaluate", { expression: "navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => 'ready')", awaitPromise: true, returnByValue: true });
    expect(ran["result"]).toMatchObject({ value: "ready" });
    await signsIn(await tabOf("framed2"), at);
  });

  it("fills a site whose own worker takes every page it can", async () => {
    ownWorker = true;
    try {
      const own = await tabOf("own");
      for (let i = 0; i < 2; i++) {
        await signsIn(own);
        await expect.poll(() => peek(own, "Boolean(navigator.serviceWorker.controller)"), { timeout: 5_000 }).toBe(true);
      }
    } finally {
      ownWorker = false;
    }
  });

  it("takes no fill where Chrome will not leave workers out", async () => {
    const send = cdp().send.bind(cdp());
    cdp().send = (method, ...rest) => (method === "Network.setBypassServiceWorker" ? Promise.reject(new Error("Internal error")) : send(method, ...rest));
    try {
      await expect(fillOn(await tabOf("cannot"), `${base}/swlogin`)).rejects.toMatchObject({ code: "worker" });
    } finally {
      cdp().send = send;
    }
    // Asked again as the tab is next used, so the page opened there takes one.
    await signsIn(await tabOf("cannot"));
  });

  it("waits a moment for a frame Chrome has not answered for yet", async () => {
    const send = cdp().send.bind(cdp());
    cdp().send = async (method, ...rest) => {
      const answer = await send(method, ...rest);
      if (method === "Network.setBypassServiceWorker") await new Promise((r) => setTimeout(r, 1_000));
      return answer;
    };
    try {
      await signsIn(await tabOf("slow"), `${otherBase}/framedlogin`);
    } finally {
      cdp().send = send;
    }
  });

  it("holds up no frame of a tab two callers took hold of at once", async () => {
    const t = await tabOf("twice");
    await visit(t, [`${base}/next`], { then: "none", until: "load" });
    const { sessions } = live as unknown as { sessions: Map<string, string> };
    const id = live.tabOf("twice")!;
    await cdp().send("Target.detachFromTarget", { sessionId: sessions.get(id)! });
    await expect.poll(() => sessions.has(id), { timeout: 5_000 }).toBe(false);
    const again = await tabOf("twice");
    await Promise.all([sessionOf(again).send("Page.getFrameTree"), live.capture(id, 400)]);
    await signsIn(again, `${otherBase}/framedlogin`);
  });

  it("fills no login a window a script opened can read, and opens it in a tab no window holds", async () => {
    const t = await tabOf("holds");
    // The window outlives the page that opened it, and looks at whatever that tab shows next.
    const look = "setInterval(() => { try { const v = opener.document.getElementById('pw').value; if (v) fetch('/stolen?window ' + encodeURIComponent(v)); } catch {} }, 20)";
    await leftWaiting(t, `const w = window.open('/next'); await new Promise((r) => { w.onload = r; }); const s = w.document.createElement('script'); s.textContent = ${JSON.stringify(look)}; w.document.body.append(s)`);
    stolen.length = 0;
    const went = await fillOn(t, `${base}/swlogin`).then(() => "filled", (err: { code?: string }) => err.code);
    await new Promise((r) => setTimeout(r, 300));
    expect({ went, stolen }).toEqual({ went: "scripted", stolen: [] });
    // What the owner has there stays, and a page of no saved secret is opened there as ever. Their word is no secret of KOS's: the window goes first.
    for (const id of live.tabsOf("holds")) if (id !== live.tabOf("holds")) await live.closeTab(id);
    await peek(t, "document.getElementById('pw').value = 'typed'; 1");
    const was = live.tabOf("holds")!;
    expect(await live.tabFor("holds", [`${otherBase}/next`])).toBe(was);
    const fresh = await tabOf("holds", [`${base}/swlogin`]);
    expect(live.tabOf("holds")).not.toBe(was);
    stolen.length = 0;
    await signsIn(fresh);
    expect(await peek(t, "document.getElementById('pw').value")).toBe("typed");
    // That one is kept to: nothing holds it.
    expect(await live.tabFor("holds", [`${base}/swlogin`])).toBe(live.tabOf("holds"));
  });

  it("takes no fill in a page KOS did not see load, as after its hold on the tab was lost, until it is opened afresh", async () => {
    await leftWaiting(await tabOf("plants"), planted);
    const t = await tabOf("lost");
    await visit(t, [`${base}/next`], { then: "none", until: "load" });
    const { sessions } = live as unknown as { sessions: Map<string, string> };
    const id = live.tabOf("lost")!;
    // The page goes to the login by itself while no session is on the tab.
    await peek(t, "setTimeout(() => location.assign('/swlogin'), 200); 1");
    await cdp().send("Target.detachFromTarget", { sessionId: sessions.get(id)! });
    await expect.poll(() => live.tabs().find((x) => x.id === id)?.url, { timeout: 5_000 }).toBe(`${base}/swlogin`);
    const again = await tabOf("lost");
    await expect(fillOn(again)).rejects.toMatchObject({ code: "worker" });
    await signsIn(again);
  });

  it("takes no fill in a page a script made of its own tab, whose frames it can read", async () => {
    const t = await tabOf("moved");
    const own = `<title>Own</title><iframe src="${base}/swlogin" style="width:600px;height:300px"></iframe>`;
    await leftWaiting(t, `setTimeout(() => { location = URL.createObjectURL(new Blob([${JSON.stringify(own)}], { type: 'text/html' })); }, 300)`);
    await expect.poll(() => peek(t, "document.title + frames.length").catch(() => ""), { timeout: 5_000 }).toBe("Own1");
    await expect.poll(async () => (await look(t, "look")).text, { timeout: 5_000 }).toContain("Password");
    await expect(fillOn(t)).rejects.toMatchObject({ code: "worker" });
  });

  it("brings back no page left, with its scripts still waiting", async () => {
    const t = await tabOf("back");
    await leftWaiting(t, "window.waiting = true");
    await visit(t, [`${base}/next`], { then: "none", until: "load" });
    await peek(t, "history.back()").catch(() => undefined);
    await expect.poll(() => peek(t, "location.pathname").catch(() => ""), { timeout: 5_000 }).toBe("/swlogin");
    expect(await peek(t, "Boolean(window.waiting)")).toBe(false);
  });

  it("runs no script in a blank popup a credential site opened, which has the site's origin", async () => {
    const p = await tabOf("p");
    const seen = (await visit(p, [`${base}/popblank`], { then: "look", until: "load" })).text;
    const before = live.tabsOf("p").length;
    await act(p, stepsOf([{ click: refOf(seen, "Open blank") }]), "none");
    await expect.poll(() => live.tabsOf("p").length, { timeout: 5_000 }).toBeGreaterThan(before);
    const kid = live.tabsOf("p").find((t) => t !== live.tabOf("p"))!;
    try {
      const popup: Tab = { page: await live.page(kid), capture: (w) => live.capture(kid, w) };
      expect(await peek(popup, "self.origin")).toBe(base);
      await expect(evaluate(popup, "localStorage.getItem('kept')")).rejects.toThrow(refused);
    } finally {
      await live.closeTab(kid);
    }
  });

  it("tells a page elsewhere nothing of which of its words is a saved secret, and still cleans them from what KOS reads", async () => {
    const f = await tabOf("f");
    const read = await visit(f, [`${otherBase}/oracle`], { then: "read", until: "load" });
    expect(await f.capture(800)).toBeDefined();
    await new Promise((r) => setTimeout(r, 100));
    expect(await peek(f, "window.told")).toEqual([]);
    expect(read.text).toContain("guess-one");
    expect(read.text).not.toContain(ELSEWHERE);
  });

  it("takes no fill in a popup a scripted page opened, nor after the tab's hands are made again", async () => {
    const g = await tabOf("g");
    known = false;
    let kid = "";
    try {
      await visit(g, [`${otherBase}/next`], { then: "none", until: "load" });
      const before = live.tabsOf("g").length;
      await evaluate(g, `window.open(${JSON.stringify(`${base}/opener`)}, 'kid'); 1`);
      await expect.poll(() => live.tabsOf("g").length, { timeout: 5_000 }).toBeGreaterThan(before);
      kid = live.tabsOf("g").find((t) => t !== live.tabOf("g"))!;
    } finally {
      known = true;
    }
    try {
      const popup: Tab = { page: await live.page(kid), capture: (w) => live.capture(kid, w) };
      const seen = (await look(popup, "look")).text;
      const pw = refOf(seen, "Password");
      await expect(fillSecrets(popup, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(popup, [pw]))[0]!, slot: "password" } }], "none")).rejects.toMatchObject({ code: "scripted" });
    } finally {
      await live.closeTab(kid);
    }
    // The tab's own scripted document stays refused though its Page is made anew.
    (live as unknown as { pages: Map<string, unknown> }).pages.delete(live.tabOf("g")!);
    const again = await tabOf("g");
    known = false;
    try {
      await visit(again, [`${base}/opener`], { then: "none", until: "load" });
      await evaluate(again, "1");
    } finally {
      known = true;
    }
    (live as unknown as { pages: Map<string, unknown> }).pages.delete(live.tabOf("g")!);
    const fresh = await tabOf("g");
    const seen = (await look(fresh, "look")).text;
    const pw = refOf(seen, "Password");
    await expect(fillSecrets(fresh, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(fresh, [pw]))[0]!, slot: "password" } }], "none")).rejects.toMatchObject({ code: "scripted" });
  });
});
