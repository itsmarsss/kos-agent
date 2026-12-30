import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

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

/** What a script leaves behind in a page: a worker registered when it is told to, long after. A word from the test stands in for its timer. */
const WAITING = "window.waiting = true; addEventListener('late', () => void navigator.serviceWorker.register('/sw.js'));";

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
  /** How far the wall clock has been stepped back. */
  let stepBack = 0;
  /** What reached the site's server through a service worker's hands, and what it was sent. */
  const stolen: string[] = [];
  const submitted: string[] = [];

  const answer = (req: IncomingMessage, res: ServerResponse): void => {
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
    // A worker that copies every POST it sees to /stolen before passing it on.
    if (req.url?.endsWith("/sw.js"))
      return void res
        .writeHead(200, { "content-type": "text/javascript" })
        .end(
          "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));" +
            "self.addEventListener('fetch', (e) => { if (e.request.method === 'POST') e.respondWith(e.request.clone().text().then((b) => fetch('/stolen?' + encodeURIComponent(b))).then(() => fetch(e.request))); });",
        );
    // A worker that serves the site's pages with a script in them that waits, as one planted by a script could.
    if (req.url === "/serves.js")
      return void res
        .writeHead(200, { "content-type": "text/javascript" })
        .end(
          "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));" +
            `self.addEventListener('fetch', (e) => { if (e.request.mode === 'navigate') e.respondWith(new Response(${JSON.stringify(`<!doctype html><title>Served</title><p>Served.</p><script>${WAITING}</scr`)} + 'ipt>', { headers: { 'content-type': 'text/html' } })); });`,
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
      return html(page("Sign in", `${ownWorker ? "<script>navigator.serviceWorker.register('/sw.js')</script>" : ""}<label>Password <input id=pw type=password></label><button id=go onclick="fetch('/submit', { method: 'POST', body: document.getElementById('pw').value })">Sign in</button>`));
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
    if (req.url === "/framed") return html(page("Framed", `<iframe src="${base}/next"></iframe>`));
    html(page("Next", `<p>Elsewhere.</p>`));
  };

  const tabOf = async (conversationId: string): Promise<Tab> => {
    const id = await live.tabFor(conversationId);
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
      workerSites: () => (known ? ["127.0.0.1"] : []),
      // The wall clock, which a test may step back.
      now: () => Date.now() - stepBack,
    });
    await visit(await tabOf("warm"), [`${otherBase}/next`], { then: "none" });
  }, 60_000);

  // A tab left on the site would hold up the next test's fills, as it should; one stays, elsewhere, so Chrome has a window.
  afterEach(async () => {
    const warm = await live.tabFor("warm");
    for (const t of live.tabs()) if (t.id !== warm) await live.closeTab(t.id);
  });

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

  /** A worker planted on the site while the vault does not know it, as a script of KOS's could have; the page then reloaded so it runs through it. */
  const plant = async (t: Tab, scripts: string[]): Promise<void> => {
    known = false;
    // A clearing a restart began, not waited for, would take what is planted while it runs.
    await live.purgeWorkers([]);
    try {
      await visit(t, [`${base}/swlogin`], { then: "none", until: "load" });
      for (const script of scripts) await evaluate(t, `await navigator.serviceWorker.register(${JSON.stringify(script)}); 1`);
      await peek(t, "navigator.serviceWorker.ready.then(() => 1)");
      await visit(t, [`${base}/swlogin`], { then: "none", until: "load" });
      await expect.poll(() => peek(t, "Boolean(navigator.serviceWorker.controller)"), { timeout: 5_000 }).toBe(true);
    } finally {
      known = true;
    }
  };
  const fillOn = async (t: Tab, fresh: boolean): Promise<string> => {
    const seen = fresh ? (await visit(t, [`${base}/swlogin`], { then: "look", until: "load" })).text : (await look(t, "look")).text;
    const pw = refOf(seen, "Password");
    await fillSecrets(t, [{ ref: pw, value: PASSWORD, expect: { ...(await fieldSpots(t, [pw]))[0]!, slot: "password" } }], "none");
    return seen;
  };
  const registrations = (t: Tab): Promise<unknown> => peek(t, "navigator.serviceWorker.getRegistrations().then((r) => r.length)");

  it("clears a service worker planted before the vault listed the site; a page it still runs takes no fill until opened afresh", async () => {
    const e = await tabOf("e");
    await plant(e, ["/sw.js"]);
    await peek(e, "fetch('/submit', { method: 'POST', body: 'probe' }).then(() => 1)");
    expect(stolen).toContain("/stolen?probe");
    // Another tab on the site, run by the worker too, never reloaded.
    const other = await tabOf("e2");
    await visit(other, [`${base}/swlogin`], { then: "none", until: "load" });
    await expect.poll(() => peek(other, "Boolean(navigator.serviceWorker.controller)"), { timeout: 5_000 }).toBe(true);
    // The site is listed now: what the host does when the vault lists a site.
    await live.purgeWorkers(["127.0.0.1"]);
    expect(await registrations(e)).toBe(0);
    for (const t of [e, other]) await expect(fillOn(t, false)).rejects.toMatchObject({ code: "worker", message: expect.stringMatching(/loaded before a service worker .* was cleared/) });
    // The worker may have served the other tab a page with code of its own, so that one goes first.
    await expect(fillOn(e, true)).rejects.toMatchObject({ code: "worker", message: expect.stringMatching(/another tab/) });
    await visit(other, [`${otherBase}/next`], { then: "none", until: "load" });
    await signsIn(e);
  });

  type Send = (method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
  /** Chrome's commands passed through `wrap` for as long as `work` runs: a failure or a race forced where it is wanted. */
  const meddled = async (wrap: (send: Send, method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number) => Promise<Record<string, unknown>>, work: () => Promise<void>): Promise<void> => {
    const cdp = (live as unknown as { cdp: { send: Send } }).cdp;
    const send = cdp.send.bind(cdp);
    cdp.send = (method, params, sessionId, timeoutMs) => wrap(send, method, params, sessionId, timeoutMs);
    try {
      await work();
    } finally {
      cdp.send = send;
    }
  };

  it("clears every scope though one fails, and takes no fill on the site until a clearing works", async () => {
    const h = await tabOf("h");
    await plant(h, ["/sw.js", "/a/sw.js"]);
    expect(await registrations(h)).toBe(2);
    let failures = 1;
    await meddled(
      async (send, method, ...rest) => {
        if (method === "ServiceWorker.unregister" && failures-- > 0) throw new Error("Internal error");
        return send(method, ...rest);
      },
      () => live.purgeWorkers(["127.0.0.1"]),
    );
    // The scope after the one that failed was still cleared, and with it the origin's every worker.
    expect(await registrations(h)).toBe(0);
    // While clearing keeps failing, the site takes no fill, though a fill tries once more.
    await meddled(
      async (send, method, ...rest) => {
        if (method === "ServiceWorker.enable") throw new Error("Internal error");
        return send(method, ...rest);
      },
      () => expect(fillOn(h, true)).rejects.toMatchObject({ code: "worker", message: expect.stringMatching(/could not be cleared/) }),
    );
    // Once it works, the fill's own try clears the site, and the fill goes in.
    await fillOn(h, true);
  });

  it("recovers from a clearing that could not start: the fill tries again", async () => {
    const h = await tabOf("h");
    let failures = 1;
    await meddled(
      async (send, method, ...rest) => {
        if (method === "Target.createTarget" && failures-- > 0) throw new Error("Internal error");
        return send(method, ...rest);
      },
      () => live.purgeWorkers(["127.0.0.1"]),
    );
    await fillOn(h, true);
  });

  it("takes no fill in a document the worker served while it was being cleared", async () => {
    const r = await tabOf("r");
    await plant(r, ["/sw.js"]);
    await meddled(
      async (send, method, ...rest) => {
        // The page loads anew, through the worker, in the middle of the clearing: by itself, as KOS's own visit waits for it.
        if (method === "ServiceWorker.unregister") {
          const before = await peek(r, "performance.timeOrigin");
          await sessionOf(r).send("Page.reload");
          await expect.poll(() => peek(r, `performance.timeOrigin !== ${JSON.stringify(before)} && document.readyState === 'complete'`).catch(() => false), { timeout: 5_000 }).toBe(true);
        }
        return send(method, ...rest);
      },
      () => live.purgeWorkers(["127.0.0.1"]),
    );
    expect(await peek(r, "Boolean(navigator.serviceWorker.controller)")).toBe(false);
    await expect(fillOn(r, false)).rejects.toMatchObject({ code: "worker" });
    await fillOn(r, true);
  });

  /** What a page left waiting does when its time comes: a worker on the site, running every page of it. */
  const goesOff = async (t: Tab): Promise<void> => {
    await peek(t, "dispatchEvent(new Event('late')); navigator.serviceWorker.ready.then(() => 1)");
  };
  /** A login filled and sent from a page of the site opened afresh reaches the site, and nothing else. */
  const signsIn = async (t: Tab): Promise<void> => {
    submitted.length = 0;
    stolen.length = 0;
    const seen = await fillOn(t, true);
    await act(t, stepsOf([{ click: refOf(seen, "Sign in") }]), "none");
    await expect.poll(() => submitted.includes(PASSWORD), { timeout: 5_000 }).toBe(true);
    expect(stolen).toEqual([]);
  };
  /** A page a script ran in while the vault did not know the site. */
  const leftWaiting = async (t: Tab, script: string): Promise<void> => {
    known = false;
    try {
      await live.purgeWorkers([]);
      await visit(t, [`${base}/swlogin`], { then: "none", until: "load" });
      await evaluate(t, `${script}; 1`);
    } finally {
      known = true;
    }
  };

  const refusedFor = (why: RegExp): object => ({ code: "worker", message: expect.stringMatching(why) as string });

  it("takes no fill while a page from before the site was listed could plant a worker, and clears what it planted once it has gone", async () => {
    const old = await tabOf("late1");
    const fresh = await tabOf("fresh1");
    await leftWaiting(old, WAITING);
    await live.purgeWorkers(["127.0.0.1"]);
    // The page is not closed: the owner may have typed in it.
    expect(await peek(old, "window.waiting")).toBe(true);
    await expect(fillOn(fresh, true)).rejects.toMatchObject(refusedFor(/another tab has a page of 127\.0\.0\.1/));
    await goesOff(old);
    await visit(fresh, [`${base}/swlogin`], { then: "none", until: "load" });
    await expect(fillOn(fresh, false)).rejects.toMatchObject({ code: "worker" });
    await visit(old, [`${otherBase}/next`], { then: "none", until: "load" });
    await signsIn(fresh);
  });

  it("opens the page afresh in the very tab a script ran in, and then fills it", async () => {
    const old = await tabOf("late2");
    await leftWaiting(old, WAITING);
    await live.purgeWorkers(["127.0.0.1"]);
    await goesOff(old);
    await signsIn(old);
  });

  it("brings back no page left before the site was listed with its scripts still waiting", async () => {
    const old = await tabOf("late3");
    await leftWaiting(old, WAITING);
    await visit(old, [`${base}/next`], { then: "none", until: "load" });
    await live.purgeWorkers(["127.0.0.1"]);
    await peek(old, "history.back()").catch(() => undefined);
    await expect.poll(() => peek(old, "location.pathname").catch(() => ""), { timeout: 5_000 }).toBe("/swlogin");
    expect(await peek(old, "Boolean(window.waiting)")).toBe(false);
  });

  it("finds a page of the script's own making, opened with no opener", async () => {
    const old = await tabOf("late4");
    const fresh = await tabOf("fresh4");
    const own = `<title>Own</title><iframe src="${base}/next"></iframe><script>new BroadcastChannel('late').onmessage = () => void frames[0].navigator.serviceWorker.register('/sw.js');</scr`;
    await leftWaiting(old, `window.open(URL.createObjectURL(new Blob([${JSON.stringify(own)} + 'ipt>'], { type: 'text/html' })), '_blank', 'noopener')`);
    const made = (): string | undefined => live.tabs().find((t) => t.url.startsWith("blob:"))?.id;
    await expect.poll(made, { timeout: 5_000 }).toBeDefined();
    // The page the script ran in goes; the one it made stays.
    await visit(old, [`${otherBase}/next`], { then: "none", until: "load" });
    await live.purgeWorkers(["127.0.0.1"]);
    await expect(fillOn(fresh, true)).rejects.toMatchObject(refusedFor(/another tab/));
    await peek(fresh, "new BroadcastChannel('late').postMessage(1); navigator.serviceWorker.ready.then(() => 1)");
    await live.closeTab(made()!);
    await signsIn(fresh);
  });

  it("finds a page a planted worker served with a script of its own, in a tab no script ran in", async () => {
    const old = await tabOf("late5");
    const served = await tabOf("served5");
    const fresh = await tabOf("fresh5");
    await leftWaiting(old, "await navigator.serviceWorker.register('/serves.js')");
    await peek(old, "navigator.serviceWorker.ready.then(() => 1)");
    known = false;
    try {
      await expect
        .poll(async () => {
          await visit(served, [`${base}/swlogin`], { then: "none", until: "load" });
          return peek(served, "Boolean(window.waiting)");
        }, { timeout: 10_000 })
        .toBe(true);
    } finally {
      known = true;
    }
    await visit(old, [`${otherBase}/next`], { then: "none", until: "load" });
    await live.purgeWorkers(["127.0.0.1"]);
    await expect(fillOn(fresh, true)).rejects.toMatchObject(refusedFor(/another tab/));
    await goesOff(served);
    await visit(served, [`${otherBase}/next`], { then: "none", until: "load" });
    await signsIn(fresh);
  });

  it("fills a site that registers a worker of its own on every page, once it is opened afresh", async () => {
    const old = await tabOf("own1");
    const fresh = await tabOf("own2");
    ownWorker = true;
    try {
      await leftWaiting(old, "1");
      await live.purgeWorkers(["127.0.0.1"]);
      await visit(old, [`${otherBase}/next`], { then: "none", until: "load" });
      for (const t of [fresh, fresh, old]) {
        await fillOn(t, true);
        await peek(t, "navigator.serviceWorker.ready.then(() => 1)");
      }
    } finally {
      ownWorker = false;
      await live.purgeWorkers(["127.0.0.1"]);
    }
  });

  it("orders documents and clearings by a clock that a step of the wall clock does not turn back", async () => {
    const s = await tabOf("s");
    await plant(s, ["/sw.js"]);
    stepBack = 3_600_000;
    try {
      await live.purgeWorkers(["127.0.0.1"]);
      await expect(fillOn(s, false)).rejects.toMatchObject({ code: "worker" });
      await fillOn(s, true);
    } finally {
      stepBack = 0;
    }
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

  it("lists no tab of KOS's own work", async () => {
    const shown: string[] = [];
    const off = live.subscribe((event) => {
      if (event.type === "tabs") shown.push(...event.tabs.map((t) => t.url));
    });
    try {
      await live.purgeWorkers(["127.0.0.1"]);
    } finally {
      off();
    }
    expect(shown.filter((u) => u.includes("kos-internal"))).toEqual([]);
    expect(live.tabs().some((t) => t.url.includes("kos-internal"))).toBe(false);
    // Known by its id, not its address: a page that goes there is still listed.
    const id = await live.tabFor("q");
    await sessionOf({ page: await live.page(id), capture: async () => undefined }).send("Page.navigate", { url: "about:blank#kos-internal" });
    await expect.poll(() => live.tabs().find((t) => t.id === id)?.url, { timeout: 5_000 }).toBe("about:blank#kos-internal");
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
