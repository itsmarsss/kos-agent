import { Page, type Session } from "@kos/browser";
import { KOS_SEED, drawingOf, lookOf, outline, smoothPath } from "@kos/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PRESSES, READY, base, boxOf, call, device, deviceKey, devtools, drawn, events, hellos, jpegSize, lines, popup, pressed, site, startExtension, stopExtension, unpaired, until } from "../test/extensionrig.js";
import { GRACE_MS } from "./session.js";

/**
 * The extension in a real Chrome, against a KOS played here: paired, both
 * keys proved, a session the owner allows in the extension's own window, a
 * tab opened in KOS's window, commands passed on or refused, the overlay on
 * the page, and the owner's own click taking the tab over. A second KOS,
 * the same server by another name, is paired beside it and told this Chrome
 * is busy; a site the owner hides is closed to KOS. The side panel, the
 * popup and pairing again are in extensionpanel.chrome.test.ts. Run on the
 * built extension (pnpm -C packages/browser-extension build); skipped
 * without a Chrome or a build.
 */

describe.skipIf(!READY)("the extension in a real Chrome", () => {
  beforeAll(startExtension, 60_000);
  afterAll(stopExtension);

  it("pairs, proves both keys, and keeps the connection with pings", () => {
    expect(deviceKey).toBeDefined();
    expect(device).toBeDefined();
  });

  it("draws KOS by the face it sends, and keeps it", async () => {
    const face = drawingOf(lookOf(KOS_SEED, { shape: "mochi", colour: "#8b5cf6" }));
    device!.send(JSON.stringify({ t: "face", face }));
    const kept = async (): Promise<unknown> => ((await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`)) as { value: { kos: { face?: unknown }[] } }).value.kos[0]?.face;
    for (let i = 0; i < 50 && JSON.stringify(await kept()) !== JSON.stringify(face); i++) await until(() => false, 100);
    expect(await kept()).toEqual(face);
    // The popup draws it at its next look, in the colour and outline sent.
    const body = "document.querySelector('.head .blob path[data-part=\"body\"]')";
    for (let i = 0; i < 40 && (await devtools.evaluate(popup, `${body}?.getAttribute('fill')`)) !== face.fill; i++) await until(() => false, 100);
    expect(await devtools.evaluate(popup, `${body}?.getAttribute('fill')`)).toBe(face.fill);
    const stored = (await devtools.evaluate(popup, `chrome.storage.local.get("pairings").then((r) => r.pairings[0].face)`)) as unknown;
    expect(stored).toEqual(face);
    // The toolbar wears it too: drawn without a word in the log, the body in its colour, the eyes in its ink, clear around.
    const log = (await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "log" })`)) as { value: string };
    expect(log.value).not.toMatch(/icon was not drawn/);
    const icon = (await devtools.evaluate(
      popup,
      `import(chrome.runtime.getURL("icon.js")).then(({ iconPixels }) => {
        const px = iconPixels({ fill: "#8b5cf6", ink: "#141d29", body: ${JSON.stringify(smoothPath(outline(face.shape)))}, eyes: [{ x: 40, y: 48 }, { x: 60, y: 48 }] }, 32);
        const at = (x, y) => Array.from(px.data.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4));
        return { body: at(16, 26), eye: at(Math.round((40 - 4) * 32 / 92), Math.round((48 - 4) * 32 / 92)), corner: at(0, 0) };
      })`,
    )) as { body: number[]; eye: number[]; corner: number[] };
    expect(icon.body).toEqual([0x8b, 0x5c, 0xf6, 255]);
    expect(icon.eye).toEqual([0x14, 0x1d, 0x29, 255]);
    expect(icon.corner[3]).toBe(0);
  }, 20_000);

  it("asks the owner before a session, in a window of its own, and refuses a call outside one", async () => {
    expect((await call("tabs.list", { session: "s1" }))["error"]).toMatchObject({ code: "no_session" });
    const begun = call("session.begin", { session: "s1", task: "buy the thing", requester: "Shopping", minutes: 15 });
    const consent = await devtools.attach((u) => u.includes("/consent.html"));
    await devtools.loaded(consent);
    // Allow is wired only once the window has the ask from the worker; its length choices appear in the same moment.
    for (let i = 0; i < 100 && !(await devtools.evaluate(consent, "document.querySelectorAll('#minutes button').length > 0")); i++) await until(() => false, 100);
    expect(await devtools.evaluate(consent, "document.getElementById('task').textContent")).toBe("buy the thing");
    await devtools.evaluate(consent, "document.getElementById('allow').click()");
    const answer = await begun;
    expect(answer).toMatchObject({ ok: true, result: { granted: true } });
    expect((await call("session.begin", { session: "s2", task: "again", requester: "x", minutes: 5 }))["error"]).toMatchObject({ code: "busy" });
  }, 30_000);

  it("pairs a second KOS beside the first, which is told this Chrome is busy and cannot act in the other's session", async () => {
    const other = base.replace("127.0.0.1", "localhost");
    const link = `kos-device://pair?url=${encodeURIComponent(other)}&code=test-two`;
    const paired = (await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(link)}, name: "Test Chrome" })`)) as { ok: boolean; value: { kos: { id: string }[] } };
    expect(paired.value.kos.map((k) => k.id)).toEqual(["dev_test", "dev_two"]);
    await until(() => lines.has("dev_two"));
    const two = lines.get("dev_two")!;
    expect((await call("session.begin", { session: "w1", task: "mine", requester: "Work", minutes: 5 }, two))["error"]).toMatchObject({ code: "busy", message: "another KOS is using this Chrome" });
    expect((await call("tabs.list", { session: "s1" }, two))["error"]).toMatchObject({ code: "no_session" });
    const state = (await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unpair", id: "dev_two" })`)) as { value: { kos: { id: string }[] } };
    expect(state.value.kos.map((k) => k.id)).toEqual(["dev_test"]);
    await until(() => unpaired.has("dev_two"));
    expect(unpaired.has("dev_two")).toBe(true);
  }, 30_000);

  it("opens a tab in KOS's window, passes on the commands its hands use, and refuses the rest", async () => {
    const opened = await call("tabs.open", { session: "s1", url: `${site}/shop` });
    const tab = (opened["result"] as { tab: string }).tab;
    expect(tab).toMatch(/^\d+$/);
    const cdp = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session: "s1", tab, method, params });
    await cdp("Page.enable");
    await until(() => false, 500);
    const title = await cdp("Runtime.evaluate", { expression: "document.title", returnByValue: true });
    expect(title["result"]).toMatchObject({ result: { value: "Shop" } });
    expect((await cdp("Storage.getCookies"))["error"]).toMatchObject({ code: "method" });
    // No world of the overlay's name for KOS, whose binding speaks for the owner, and none with more reach than the page.
    const frameId = ((await cdp("Page.getFrameTree"))["result"] as { frameTree: { frame: { id: string } } }).frameTree.frame.id;
    expect((await cdp("Page.createIsolatedWorld", { frameId, worldName: "kos" }))["error"]).toMatchObject({ code: "method" });
    expect((await cdp("Page.createIsolatedWorld", { frameId, worldName: "kos-hands", grantUniveralAccess: true }))["error"]).toMatchObject({ code: "method" });
    expect(await cdp("Page.createIsolatedWorld", { frameId, worldName: "kos-hands" })).toMatchObject({ ok: true, result: { executionContextId: expect.any(Number) } });
    expect((await cdp("Page.navigate", { url: "file:///etc/passwd" }))["error"]).toMatchObject({ code: "url" });
    expect((await call("cdp.send", { session: "s1", tab: "999999", method: "Runtime.evaluate", params: { expression: "1" } }))["error"]).toMatchObject({ code: "tab" });
    // The overlay is on the page, and out of its accessibility tree.
    await until(() => false, 300);
    const overlay = await cdp("Runtime.evaluate", { expression: "(() => { const o = document.querySelector('kos-overlay'); return o ? o.getAttribute('aria-hidden') : 'none'; })()", returnByValue: true });
    expect(overlay["result"]).toMatchObject({ result: { value: "true" } });
    expect(await call("tabs.list", { session: "s1" })).toMatchObject({ ok: true, result: { tabs: [{ id: tab, title: "Shop" }] } });
    // A picture asked for smaller comes back that size on its longer side, in one call, taken without drawing the page again (which flashed the owner's tab).
    const metrics = (await cdp("Page.getLayoutMetrics"))["result"] as { cssVisualViewport: { clientWidth: number; clientHeight: number } };
    const { clientWidth: w, clientHeight: h } = metrics.cssVisualViewport;
    const edge = Math.round(Math.max(w, h) / 2);
    const shot = (await cdp("Page.captureScreenshot", { format: "jpeg", quality: 60, maxEdge: edge }))["result"] as { data: string };
    const size = jpegSize(shot.data);
    expect(Math.max(size.width, size.height)).toBe(edge);
    expect(size.width / size.height).toBeCloseTo(w / h, 1);
    // Asked again before the first is in, it is the same picture.
    const [a, b] = await Promise.all([cdp("Page.captureScreenshot", { format: "jpeg", quality: 60, maxEdge: edge }), cdp("Page.captureScreenshot", { format: "jpeg", quality: 60, maxEdge: edge })]);
    expect(jpegSize((a["result"] as { data: string }).data)).toEqual(size);
    expect(jpegSize((b["result"] as { data: string }).data)).toEqual(size);
    // Several commands in one round trip, each checked as one alone would be: in order up to the first refused, or side by side.
    const calls = [
      { method: "Runtime.evaluate", params: { expression: "1 + 1", returnByValue: true } },
      { method: "Storage.getCookies", params: {} },
      { method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } },
    ];
    const inOrder = (await call("cdp.batch", { session: "s1", tab, calls }))["result"] as { results: Record<string, unknown>[] };
    expect(inOrder.results).toEqual([{ result: { result: { type: "number", value: 2, description: "2" } } }, { error: expect.objectContaining({ code: "method" }) }]);
    const sideBySide = (await call("cdp.batch", { session: "s1", tab, calls, parallel: true }))["result"] as { results: Record<string, unknown>[] };
    expect(sideBySide.results).toHaveLength(3);
    expect(sideBySide.results[2]).toMatchObject({ result: { result: { value: "Shop" } } });
  }, 30_000);

  it("reads, waits for words and aims by a selector through the relay, in KOS's own world (audit 5)", async () => {
    // Its own tab at its own address, closed after, so the tests after it find the tabs they expect.
    const opened = await call("tabs.open", { session: "s1", url: `${site}/shop?probe=1` });
    const tab = (opened["result"] as { tab: string }).tab;
    // KOS's hands over this Chrome, as the host drives them: each command through the relay, its refusals as errors.
    const session: Session = {
      send: async (method, params = {}) => {
        const answer = await call("cdp.send", { session: "s1", tab, method, params });
        if (answer["error"]) throw new Error(`${method}: ${JSON.stringify(answer["error"])}`);
        return answer["result"] as Record<string, unknown>;
      },
    };
    await call("cdp.send", { session: "s1", tab, method: "Page.enable", params: {} });
    await until(() => false, 500);
    const page = new Page(session);
    expect(await page.read()).toContain("Buy");
    expect(await page.step({ wait: { text: "Buy", ms: 5_000 } })).toMatch(/^"Buy" appeared after \d\.\ds$/);
    expect(await page.targetFacts("#buy")).toMatchObject({ tag: "button", name: "Buy" });
    // A probe that cannot run says so: a selector that does not parse is not waited out as one that never matched.
    await expect(page.step({ wait: { selector: "#[", ms: 3_000 } })).rejects.toThrow(/not a valid selector|SyntaxError/);
    expect(await call("tabs.close", { session: "s1", tab })).toMatchObject({ ok: true });
  }, 30_000);

  it("keeps what the model looks for from a page's hooks through the relay, and waits through a relay timeout (audit 6)", async () => {
    const opened = await call("tabs.open", { session: "s1", url: `${site}/hooked` });
    const tab = (opened["result"] as { tab: string }).tab;
    // The first look for the words times out at the relay, as a device that did not answer in time does; the wait asks again.
    let stalls = 1;
    const session: Session = {
      send: async (method, params = {}) => {
        if (method === "Runtime.evaluate" && String(params["expression"]).includes("present") && stalls-- > 0) throw new Error(`the device did not answer ${method} in time`);
        const answer = await call("cdp.send", { session: "s1", tab, method, params });
        if (answer["error"]) throw new Error(`${method}: ${JSON.stringify(answer["error"])}`);
        return answer["result"] as Record<string, unknown>;
      },
    };
    await call("cdp.send", { session: "s1", tab, method: "Page.enable", params: {} });
    await until(() => false, 500);
    const page = new Page(session);
    expect(await page.read("#words")).toContain("Some words");
    expect(await page.step({ wait: { text: "Some words", ms: 5_000 } })).toMatch(/^"Some words" appeared after \d\.\ds$/);
    expect(await page.targetFacts("#words")).toMatchObject({ tag: "p" });
    const seen = await call("cdp.send", { session: "s1", tab, method: "Runtime.evaluate", params: { expression: "JSON.stringify(window.seen)", returnByValue: true } });
    const caught = String((seen["result"] as { result: { value: string } }).result.value);
    for (const asked of ["#words", "Some words"]) expect(caught, asked).not.toContain(asked);
    expect(await call("tabs.close", { session: "s1", tab })).toMatchObject({ ok: true });
  }, 30_000);

  it("lets no command reach the overlay's world, by any name for it or an object in it", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    const cdp = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session: "s1", tab, method, params });
    // The tab's worlds, as this test's own debugger sees them: the overlay's is the one named as the extension names it.
    const page = await devtools.attach((u) => u.endsWith("/shop"));
    await devtools.send("Runtime.enable", {}, page);
    type Context = { id: number; uniqueId: string; name: string; auxData?: { frameId?: string; isDefault?: boolean } };
    const contexts = (): Context[] => devtools.heard.filter((m) => m.sessionId === page && m.method === "Runtime.executionContextCreated").map((m) => m.params["context"] as Context);
    await until(() => contexts().some((c) => c.name === "kos"));
    const overlay = contexts().find((c) => c.name === "kos")!;
    expect(overlay).toBeDefined();
    const refused = { error: expect.objectContaining({ code: "method", message: expect.stringMatching(/overlay/) }) };
    const handback = `function () { kosOverlay(JSON.stringify({ kind: "handback" })); return 1; }`;
    // A node resolved into the overlay's world, which a function called on it would run in, is not made.
    const body = ((await cdp("Runtime.evaluate", { expression: "document.body" }))["result"] as { result: { objectId: string } }).result.objectId;
    const node = ((await cdp("DOM.describeNode", { objectId: body }))["result"] as { node: { backendNodeId: number } }).node.backendNodeId;
    expect(await cdp("DOM.resolveNode", { backendNodeId: node, executionContextId: overlay.id })).toMatchObject(refused);
    // One resolved into the hands' world is made, its id naming that world, and a function runs on it.
    const frameId = ((await cdp("Page.getFrameTree"))["result"] as { frameTree: { frame: { id: string } } }).frameTree.frame.id;
    const hands = ((await cdp("Page.createIsolatedWorld", { frameId, worldName: "kos-hands" }))["result"] as { executionContextId: number }).executionContextId;
    const resolved = ((await cdp("DOM.resolveNode", { backendNodeId: node, executionContextId: hands }))["result"] as { object: { objectId: string } }).object.objectId;
    expect(resolved).toMatch(new RegExp(`^-?\\d+\\.${hands}\\.\\d+$`));
    expect(await cdp("Runtime.callFunctionOn", { objectId: resolved, functionDeclaration: "function () { return this.tagName; }", returnByValue: true })).toMatchObject({ ok: true, result: { result: { value: "BODY" } } });
    // An object of the overlay's world, by its id, is not reached: here one this test made there.
    const theirs = ((await devtools.send("Runtime.evaluate", { expression: "document.body", contextId: overlay.id }, page))["result"] as { objectId: string }).objectId;
    expect(theirs).toMatch(new RegExp(`^-?\\d+\\.${overlay.id}\\.\\d+$`));
    expect(await cdp("Runtime.callFunctionOn", { objectId: theirs, functionDeclaration: handback })).toMatchObject(refused);
    expect(await cdp("Runtime.getProperties", { objectId: theirs })).toMatchObject(refused);
    // Each name a command may give its world is read alone: a string in one does not let the overlay's id through in another.
    expect(await cdp("Runtime.callFunctionOn", { functionDeclaration: handback, contextId: "x", executionContextId: overlay.id })).toMatchObject({ error: expect.objectContaining({ code: "method" }) });
    expect(await cdp("Runtime.callFunctionOn", { functionDeclaration: handback, contextId: 1, executionContextId: overlay.id })).toMatchObject(refused);
    expect(await cdp("Runtime.evaluate", { expression: `(${handback})()`, uniqueContextId: overlay.uniqueId })).toMatchObject(refused);
    expect(await cdp("Runtime.callFunctionOn", { functionDeclaration: handback, uniqueContextId: overlay.uniqueId })).toMatchObject(refused);
    // Only worlds Chrome has said it made, the page's and the hands': one it has not, or one another made (here this test, as an extension would), is refused.
    const unknown = { error: expect.objectContaining({ code: "method", message: expect.stringMatching(/not one Chrome has said this tab holds/) }) };
    expect(await cdp("Runtime.evaluate", { expression: "1", contextId: 999_999 })).toMatchObject(unknown);
    expect(await cdp("Runtime.getProperties", { objectId: "1.999999.1" })).toMatchObject(unknown);
    const another = ((await devtools.send("Page.createIsolatedWorld", { frameId, worldName: "another" }, page)) as { executionContextId: number }).executionContextId;
    expect(await cdp("Runtime.evaluate", { expression: "1", contextId: another })).toMatchObject({ error: expect.objectContaining({ code: "method", message: expect.stringMatching(/neither the page's nor KOS's own/) }) });
    // The page's own world, by its id, and a hands' world used the moment it is made.
    const main = contexts().find((c) => c.auxData?.isDefault && c.auxData.frameId === frameId)!;
    expect(await cdp("Runtime.evaluate", { expression: "document.title", contextId: main.id, returnByValue: true })).toMatchObject({ ok: true, result: { result: { value: "Shop" } } });
    const fresh = ((await cdp("Page.createIsolatedWorld", { frameId, worldName: "kos-hands" }))["result"] as { executionContextId: number }).executionContextId;
    expect(await cdp("Runtime.evaluate", { expression: "document.title", contextId: fresh, returnByValue: true })).toMatchObject({ ok: true, result: { result: { value: "Shop" } } });
    await until(() => false, 300);
    expect(events.some((e) => e.name === "session.resumed" || e.name === "session.ended")).toBe(false);
    await devtools.send("Target.detachFromTarget", { sessionId: page });
  }, 30_000);

  /** KOS's cursor on a page, read through the overlay's closed shadow root: where its tip is, whether it ripples, shows and lets clicks through, and its tag. */
  type Cursor = { x: number; y: number; rippling: boolean; shown: boolean; through: boolean; tag: string; tagShown: boolean };
  const cursorOn = async (page: string): Promise<Cursor> => {
    type Node = { nodeId: number; attributes?: string[]; children?: Node[]; shadowRoots?: Node[] };
    const { root } = (await devtools.send("DOM.getDocument", { depth: -1, pierce: true }, page)) as { root: Node };
    const find = (n: Node): Node | undefined => {
      const a = n.attributes ?? [];
      if (/^cursor\b/.test(a[a.indexOf("class") + 1] ?? "") && a.includes("class")) return n;
      for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) {
        const hit = find(c);
        if (hit) return hit;
      }
      return undefined;
    };
    const node = find(root);
    if (!node) throw new Error("no cursor on the page");
    const { object } = (await devtools.send("DOM.resolveNode", { nodeId: node.nodeId }, page)) as { object: { objectId: string } };
    const read = `function () {
      const m = new DOMMatrix(getComputedStyle(this).transform);
      const style = getComputedStyle(this);
      return { x: m.e, y: m.f, rippling: this.getAnimations({ subtree: true }).some((a) => a.animationName === "ripple" && a.playState === "running"),
        shown: style.visibility === "visible" && Number(style.opacity) === 1, through: style.pointerEvents === "none", tag: this.querySelector(".tag").textContent,
        tagShown: getComputedStyle(this.querySelector(".tag")).visibility === "visible" };
    }`;
    const r = (await devtools.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: read, returnByValue: true }, page)) as { result: { value: Cursor } };
    return r.result.value;
  };
  /** The cursor once it has come to rest where expected, or as it is after a second. */
  const cursorSettled = async (page: string, want: (c: Cursor) => boolean): Promise<Cursor> => {
    let c = await cursorOn(page);
    for (let i = 0; i < 40 && !want(c); i++) {
      await until(() => false, 25);
      c = await cursorOn(page);
    }
    return c;
  };
  const near = (c: { x: number; y: number }, p: { x: number; y: number }): boolean => Math.abs(c.x - p.x) < 0.5 && Math.abs(c.y - p.y) < 0.5;

  it("shows KOS's cursor from the start, and glides it to each point KOS acts at before acting there", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    const cdp = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
      const r = await call("cdp.send", { session: "s1", tab, method, params });
      if (r["error"]) throw new Error(JSON.stringify(r["error"]));
      return r["result"] as Record<string, unknown>;
    };
    const value = async <T,>(expression: string): Promise<T> => ((await cdp("Runtime.evaluate", { expression, returnByValue: true })) as { result: { value: T } }).result.value;
    const nodeOf = async (selector: string): Promise<number> => {
      const { result } = (await cdp("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` })) as { result: { objectId: string } };
      return ((await cdp("DOM.describeNode", { objectId: result.objectId })) as { node: { backendNodeId: number } }).node.backendNodeId;
    };
    const middle = async (selector: string): Promise<{ x: number; y: number }> =>
      value(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    /** The cursor's tip on a point, to within a pixel's rounding. */
    const at = (p: { x: number; y: number }) => ({ x: expect.closeTo(p.x, 0), y: expect.closeTo(p.y, 0) });
    const page = await devtools.attach((u) => u.endsWith("/shop"));
    // On the page before KOS has pointed anywhere, in the middle, letting every click through to the page.
    const view = await value<{ w: number; h: number }>("({ w: innerWidth, h: innerHeight })");
    const first = await cursorOn(page);
    expect(first).toMatchObject({ ...at({ x: view.w / 2, y: view.h / 2 }), shown: true, through: true, tag: "KOS", tagShown: true });
    expect(await value("document.elementFromPoint(innerWidth / 2, innerHeight / 2).tagName")).not.toBe("KOS-OVERLAY");

    // A click as KOS's hands make one: the cursor glides there quickly, and is there when the press lands, which ripples.
    const buy = await middle("#buy");
    /** A batch of KOS's hands at a point (a click, or a move alone), and how long its answer took. */
    const hands = async (p: { x: number; y: number }, types = ["mouseMoved", "mousePressed", "mouseReleased"]): Promise<{ ms: number; results: unknown[] }> => {
      const started = Date.now();
      const done = await call("cdp.batch", { session: "s1", tab, calls: types.map((type) => ({ method: "Input.dispatchMouseEvent", params: { type, x: p.x, y: p.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 } })) });
      return { ms: Date.now() - started, results: (done["result"] as { results: unknown[] }).results };
    };
    const clicked = await hands(buy);
    expect(clicked.results).toHaveLength(3);
    // There as the press lands, to within the moment its answer takes to reach the page.
    expect(await cursorSettled(page, (c) => near(c, buy))).toMatchObject({ ...at(buy), shown: true });
    expect(await cursorSettled(page, (c) => c.rippling)).toMatchObject({ rippling: true });
    // KOS's hands one after another, never side by side.
    const side = await call("cdp.batch", { session: "s1", tab, parallel: true, calls: [{ method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 5, y: 5 } }] });
    expect(side["error"]).toMatchObject({ code: "bad_request" });
    // Clicked again where it is: nothing to glide, nothing waited on.
    const still: number[] = [];
    for (let i = 0; i < 5; i++) still.push((await hands(buy)).ms);
    // Somewhere new, the hands wait for the glide: always its shortest, and never long. Held to the quickest of a few against the quickest with
    // nothing to glide, so the bound is of the wait itself (45 to 135 ms) and not of how busy the machine was for one of them (464 ms once on CI).
    const glided = [clicked.ms, (await hands({ x: 20, y: 20 }, ["mouseMoved"])).ms, (await hands(buy)).ms];
    for (const ms of glided) expect(ms).toBeGreaterThanOrEqual(40);
    const wait = Math.min(...glided) - Math.min(...still);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThan(250);
    expect(await cursorSettled(page, (c) => near(c, buy))).toMatchObject(at(buy));

    // A field focused to type in: the cursor goes to its middle, and its tag says KOS is typing.
    await value("(() => { document.body.insertAdjacentHTML('beforeend', `<input id='name' style='position:fixed;left:40px;top:300px;width:160px'><div style='height:3000px'></div><p id='far'>Far</p>`); return 1; })()");
    await cdp("DOM.focus", { backendNodeId: await nodeOf("#name") });
    const name = await middle("#name");
    expect(await cursorSettled(page, (c) => near(c, name))).toMatchObject(at(name));
    await cdp("Input.insertText", { text: "Ada" });
    expect((await cursorOn(page)).tag).toBe("KOS · typing");

    // Scrolled to: the cursor rests at the element's middle where the scroll brought it, a moment later.
    await cdp("DOM.scrollIntoViewIfNeeded", { backendNodeId: await nodeOf("#far") });
    expect(await value<number>("scrollY")).toBeGreaterThan(1000);
    const far = await middle("#far");
    expect(await cursorSettled(page, (c) => near(c, far))).toMatchObject(at(far));

    // A wheel turned where KOS points: the cursor there, and kept there as the page scrolls under it, as a pointer is.
    const before = await value<number>("scrollY");
    await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: 220, y: 160, deltaX: 0, deltaY: -400 });
    for (let i = 0; i < 30 && (await value<number>("scrollY")) === before; i++) await until(() => false, 50);
    expect(await value<number>("scrollY")).toBeLessThan(before);
    expect(await cursorSettled(page, (c) => near(c, { x: 220, y: 160 }))).toMatchObject({ x: 220, y: 160 });

    // A drag follows the held button closely; its press ripples where it began.
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: 300, y: 200, button: "left", buttons: 1, clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 340, y: 230, button: "left", buttons: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: 340, y: 230, button: "left", clickCount: 1 });
    expect(await cursorSettled(page, (c) => near(c, { x: 340, y: 230 }))).toMatchObject({ x: 340, y: 230 });

    // KOS's own picture of the page: the arrow alone while it is taken, its halo and tag out of the way, and whole again after.
    const host = "document.querySelector('kos-overlay')";
    await devtools.evaluate(page, `(window.kosMarks = [], new MutationObserver(() => kosMarks.push(${host}.dataset.capture)).observe(${host}, { attributeFilter: ["data-capture"] }), 1)`);
    await cdp("Page.captureScreenshot", { format: "jpeg", quality: 60, maxEdge: 400 });
    await until(() => false, 100);
    expect(await devtools.evaluate(page, "kosMarks")).toEqual(["1", ""]);
    expect((await cursorOn(page)).tagShown).toBe(true);

    // A new page of the tab: the cursor where it was, not back in the middle; and between steps it stays.
    await cdp("Page.reload");
    await devtools.loaded(page);
    for (let i = 0; i < 50 && (await cursorOn(page).catch(() => ({ x: 0 }))).x !== 340; i++) await until(() => false, 100);
    await until(() => false, 600);
    expect(await cursorOn(page)).toMatchObject({ x: 340, y: 230, shown: true });

    // Zoomed in, the point KOS's hands find for an element (the middle of its quads) is where the page puts the pointer and where the cursor goes.
    const ratio = await value<number>("devicePixelRatio");
    await devtools.evaluate(popup, `chrome.tabs.setZoom(${tab}, 1.5)`);
    for (let i = 0; i < 50 && (await value<number>("devicePixelRatio")) === ratio; i++) await until(() => false, 50);
    // The page laid out again at its new size.
    await until(() => false, 300);
    const q = ((await cdp("DOM.getContentQuads", { backendNodeId: await nodeOf("#buy") })) as { quads: number[][] }).quads[0]!;
    const aimed = { x: (q[0]! + q[4]!) / 2, y: (q[1]! + q[5]!) / 2 };
    await value("(window.kosSeen = [], addEventListener('pointermove', (e) => kosSeen.push({ x: e.clientX, y: e.clientY }), true), 1)");
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: aimed.x, y: aimed.y });
    expect(await value("kosSeen.at(-1)")).toMatchObject(at(aimed));
    const drawn = await middle("#buy");
    expect(await cursorSettled(page, (c) => near(c, drawn))).toMatchObject(at(drawn));
    await devtools.evaluate(popup, `chrome.tabs.setZoom(${tab}, 0)`);
    await devtools.send("Target.detachFromTarget", { sessionId: page });
  }, 30_000);

  it("knows its own click from the owner's, and the owner's takes the tab over", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    const cdp = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session: "s1", tab, method, params });
    // KOS's own click: the page sees it, and nothing pauses.
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: 120, y: 110, button: "left", clickCount: 1 });
    await until(() => false, 500);
    expect(events.some((e) => e.name === "session.paused")).toBe(false);
    // The small bar chosen in Settings: KOS's face and Stop alone on the page, and the owner's hand still takes over.
    const page = await devtools.attach((u) => u.endsWith("/shop"));
    const overlay = (key: string): Promise<unknown> => devtools.evaluate(page, `document.querySelector('kos-overlay')?.dataset.${key}`);
    // The full bar folded to KOS's face first: a fold the small bar must not keep.
    const face = (await boxOf(page, "class", "face"))!;
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: (face.left + face.right) / 2, y: (face.top + face.bottom) / 2, button: "left", clickCount: 1 }, page);
    for (let i = 0; i < 50 && (await overlay("folded")) !== "1"; i++) await until(() => false, 100);
    expect(await overlay("folded")).toBe("1");
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { fullBar: false } })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await overlay("bar")) !== "chip"; i++) await until(() => false, 100);
    expect(await overlay("bar")).toBe("chip");
    expect(await overlay("folded")).toBe("");
    // Drawn on the page: KOS's face and Stop, one press away, side by side and level; not Take over or the words.
    const small = (await boxOf(page, "class", "face"))!;
    const stop = (await boxOf(page, "data-act", "stop"))!;
    expect(stop.left - small.right).toBeGreaterThanOrEqual(4);
    expect(Math.abs((stop.top + stop.bottom) / 2 - (small.top + small.bottom) / 2)).toBeLessThan(1.5);
    expect(Math.abs(stop.bottom - stop.top - (small.bottom - small.top))).toBeLessThan(1);
    expect(await drawn(page, "take")).toBe(false);
    // The owner's, once the moment after they allowed it has passed: straight to the page, not through KOS.
    await until(() => false, GRACE_MS);
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: 300, y: 300, button: "left", clickCount: 1 }, page);
    await until(() => events.some((e) => e.name === "session.paused"));
    expect(events.find((e) => e.name === "session.paused")?.data).toMatchObject({ session: "s1", reason: "owner" });
    expect((await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 }))["error"]).toMatchObject({ code: "paused" });
    // Nothing that could change the page while the owner has it: going places, focus, scroll, a dialog's answer, script. Reads go on.
    const body = 1;
    for (const [method, params] of [
      ["Runtime.evaluate", { expression: "1" }],
      ["Runtime.callFunctionOn", { functionDeclaration: "() => 1", executionContextId: 1 }],
      ["DOM.focus", { backendNodeId: body }],
      ["DOM.scrollIntoViewIfNeeded", { backendNodeId: body }],
      ["Page.reload", {}],
      ["Page.navigate", { url: `${site}/shop` }],
      ["Page.handleJavaScriptDialog", { accept: true }],
    ] as const) expect((await cdp(method, params))["error"], method).toMatchObject({ code: "paused" });
    expect(await cdp("Page.getLayoutMetrics")).toMatchObject({ ok: true });
    expect(await cdp("Accessibility.getFullAXTree", { depth: 1 })).toMatchObject({ ok: true });
    // Paused, the small bar offers Hand back beside Stop; KOS's cursor is gone while the owner has the tab.
    for (let i = 0; i < 50 && (await overlay("paused")) !== "1"; i++) await until(() => false, 100);
    expect(await drawn(page, "handback")).toBe(true);
    expect(await drawn(page, "stop")).toBe(true);
    const kept = await cursorOn(page);
    expect(kept.shown).toBe(false);
    // Handed back, it is where it was.
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "handback" })`)).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await overlay("paused")) === "1"; i++) await until(() => false, 100);
    expect(await cursorOn(page)).toMatchObject({ x: kept.x, y: kept.y, shown: true });
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { fullBar: true } })`)).toMatchObject({ ok: true });
  }, 30_000);

  it("sends no click of KOS's once the owner takes the tab while its cursor is on the way", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    const page = await devtools.attach((u) => u.endsWith("/shop"));
    await devtools.evaluate(page, "(window.kosBought = 0, document.getElementById('buy').addEventListener('pointerdown', () => kosBought++), 1)");
    const buy = (await devtools.evaluate(page, "(() => { const r = document.getElementById('buy').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()")) as { x: number; y: number };
    // Past the moment after the last hand back; the cursor far from the button.
    await until(() => false, GRACE_MS);
    await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 700, y: 500 } });
    await until(() => false, 500);
    const pressing = call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mousePressed", x: buy.x, y: buy.y, button: "left", clickCount: 1 } });
    await until(() => false, 30);
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: 600, y: 60, button: "left", clickCount: 1 }, page);
    expect((await pressing)["error"]).toMatchObject({ code: "paused" });
    expect((await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseReleased", x: buy.x, y: buy.y, button: "left", clickCount: 1 } }))["error"]).toMatchObject({ code: "paused" });
    expect(await devtools.evaluate(page, "kosBought")).toBe(0);

    // Something the page puts over everything in the top layer, where no z-index reaches: the bar is over it still, and answers the owner.
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "handback" })`)).toMatchObject({ ok: true });
    const overlay = (key: string): Promise<unknown> => devtools.evaluate(page, `document.querySelector('kos-overlay')?.dataset.${key}`);
    for (let i = 0; i < 50 && (await overlay("paused")) === "1"; i++) await until(() => false, 100);
    await devtools.evaluate(page, "(() => { const d = document.createElement('div'); d.id = 'cover'; d.popover = 'manual'; d.style.cssText = 'inset: 0; width: 100vw; height: 100vh; margin: 0'; d.textContent = 'Subscribe!'; document.body.append(d); d.showPopover(); return 1; })()");
    // Folded to KOS's face since the owner pressed it: a press on it opens the bar again, over what the page put there.
    expect(await overlay("folded")).toBe("1");
    const face = (await boxOf(page, "class", "face"))!;
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: (face.left + face.right) / 2, y: (face.top + face.bottom) / 2, button: "left", clickCount: 1 }, page);
    for (let i = 0; i < 50 && (await overlay("folded")) === "1"; i++) await until(() => false, 100);
    expect(await overlay("folded")).toBe("");
    expect(await drawn(page, "stop")).toBe(true);
    await devtools.evaluate(page, "(document.getElementById('cover').hidePopover(), 1)");

    // A page that tries to hide or recolour the overlay, by a rule or on the element itself: it is put back as it was.
    await devtools.evaluate(page, `(() => {
      document.head.insertAdjacentHTML("beforeend", "<style>kos-overlay { display: none !important; opacity: 0 !important; --accent: red !important; --bar: transparent !important; }</style>");
      const o = document.querySelector("kos-overlay");
      o.style.setProperty("display", "none", "important");
      o.removeAttribute("popover");
      o.dataset.paused = "1";
      return 1;
    })()`);
    await until(() => false, 150);
    expect(await devtools.evaluate(page, "(() => { const o = document.querySelector('kos-overlay'); return [getComputedStyle(o).display, getComputedStyle(o).opacity, o.matches(':popover-open'), o.dataset.paused]; })()")).toEqual(["block", "1", true, ""]);
    expect(await drawn(page, "stop")).toBe(true);

    // The site hidden while the cursor is on its way to a press: nothing is pressed, and KOS hears the site is hidden.
    await devtools.evaluate(page, "(window.kosBought = 0, 1)");
    await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 790, y: 590 } });
    await until(() => false, 300);
    const hiding = call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mousePressed", x: buy.x, y: buy.y, button: "left", clickCount: 1 } });
    await until(() => false, 15);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "hide", site: "127.0.0.1" })`)).toMatchObject({ ok: true });
    expect((await hiding)["error"]).toMatchObject({ code: "hidden_site" });
    expect(await devtools.evaluate(page, "kosBought")).toBe(0);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unhide", site: "127.0.0.1" })`)).toMatchObject({ ok: true });
    for (const type of ["mouseReleased"]) await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type, x: buy.x, y: buy.y, button: "left", clickCount: 1 } });

    // The page sent to a hidden site while the cursor is on its way to a press: nothing is pressed, and KOS hears the site is hidden.
    const other = site.replace("127.0.0.1", "localhost");
    await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 790, y: 590 } });
    await until(() => false, 300);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "hide", site: "localhost" })`)).toMatchObject({ ok: true });
    await devtools.evaluate(page, `(${PRESSES}, 1)`);
    const before = pressed;
    const going = call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type: "mousePressed", x: buy.x, y: buy.y, button: "left", clickCount: 1 } });
    await until(() => false, 15);
    await devtools.evaluate(page, `(location.href = ${JSON.stringify(`${other}/elsewhere`)}, 1)`);
    expect((await going)["error"]).toMatchObject({ code: "hidden_site" });
    await until(() => false, 300);
    expect(pressed).toBe(before);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unhide", site: "localhost" })`)).toMatchObject({ ok: true });
    await devtools.send("Page.navigate", { url: `${site}/shop` }, page);
    await devtools.loaded(page);

    // A step back once the owner has taken the tab: refused, and the tab stays where it is. (The owner's hand landing inside the
    // worker's read of the history cannot be timed from here; the recheck after that read is what refuses it then.)
    await devtools.evaluate(page, "(history.pushState({}, '', '/shop?step'), 1)");
    const history = (await call("cdp.send", { session: "s1", tab, method: "Page.getNavigationHistory", params: {} }))["result"] as { currentIndex: number; entries: { id: number }[] };
    const back = history.entries[history.currentIndex - 1]!.id;
    await until(() => false, GRACE_MS);
    const pausedBefore = events.filter((e) => e.name === "session.paused").length;
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: 600, y: 60, button: "left", clickCount: 1 }, page);
    await until(() => events.filter((e) => e.name === "session.paused").length > pausedBefore);
    expect((await call("cdp.send", { session: "s1", tab, method: "Page.navigateToHistoryEntry", params: { entryId: back } }))["error"]).toMatchObject({ code: "paused" });
    await until(() => false, 200);
    expect(await devtools.evaluate(page, "location.search")).toBe("?step");
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "handback" })`)).toMatchObject({ ok: true });
    await devtools.send("Target.detachFromTarget", { sessionId: page });
  }, 40_000);

  it("knows KOS's own click in a frame for KOS's, and sees the owner's hand in a frame from another site", async () => {
    const tab = ((await call("tabs.open", { session: "s1", url: `${site}/mixed` }))["result"] as { tab: string }).tab;
    const page = await devtools.attach((u) => u.endsWith("/mixed"));
    await devtools.loaded(page);
    // Each frame's overlay in, the other site's in its own process too.
    await until(() => false, 1_500);
    const paused = (): number => events.filter((e) => e.name === "session.paused").length;
    const before = paused();
    const buyIn = async (frame: string): Promise<{ x: number; y: number }> =>
      (await devtools.evaluate(page, `(() => { const r = document.getElementById(${JSON.stringify(frame)}).getBoundingClientRect(); return { x: r.left + 8 + 120, y: r.top + 8 + 110 }; })()`)) as { x: number; y: number };
    // KOS's own clicks, aimed in the tab, land in a frame of this site and in one of another: neither is the owner's.
    for (const frame of ["same", "cross"]) {
      const at = await buyIn(frame);
      for (const type of ["mousePressed", "mouseReleased"]) await call("cdp.send", { session: "s1", tab, method: "Input.dispatchMouseEvent", params: { type, ...at, button: "left", clickCount: 1 } });
    }
    await until(() => false, 800);
    expect(paused()).toBe(before);
    // The owner's click in the other site's frame takes the tab over.
    const at = await buyIn("cross");
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, page);
    await until(() => paused() > before);
    expect(paused()).toBe(before + 1);
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "handback" })`)).toMatchObject({ ok: true });
    await devtools.send("Target.detachFromTarget", { sessionId: page });
    expect(await call("tabs.close", { session: "s1", tab })).toMatchObject({ ok: true });
  }, 30_000);

  it("closes a site the owner hid: no look, no way there, and no name in the tab list", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "hide", site: "127.0.0.1" })`)).toMatchObject({ ok: true });
    expect((await call("cdp.send", { session: "s1", tab, method: "Runtime.evaluate", params: { expression: "document.title" } }))["error"]).toMatchObject({ code: "hidden_site" });
    expect((await call("tabs.open", { session: "s1", url: `${site}/again` }))["error"]).toMatchObject({ code: "hidden_site" });
    expect(await call("tabs.list", { session: "s1" })).toMatchObject({ ok: true, result: { tabs: [{ id: tab, url: "", title: "Hidden from KOS", hidden: true }] } });
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unhide", site: "127.0.0.1" })`)).toMatchObject({ ok: true });
  });

  it("never works on the paired KOS's own pages: no way there, and no look at a tab already on one", async () => {
    const tab = ((await call("tabs.list", { session: "s1" }))["result"] as { tabs: { id: string }[] }).tabs[0]!.id;
    expect((await call("tabs.open", { session: "s1", url: `${base}/#/inbox` }))["error"]).toMatchObject({ code: "hidden_site", message: expect.stringContaining("KOS's own") });
    expect((await call("cdp.send", { session: "s1", tab, method: "Page.navigate", params: { url: `${base}/#/settings` } }))["error"]).toMatchObject({ code: "hidden_site" });
    // The tab taken there by other means (the owner, a redirect): nothing of it, and no name in the list.
    const page = await devtools.attach((u) => u.startsWith(site));
    await devtools.send("Page.navigate", { url: `${base}/kos-page` }, page);
    await until(() => false, 500);
    expect((await call("cdp.send", { session: "s1", tab, method: "Runtime.evaluate", params: { expression: "document.title" } }))["error"]).toMatchObject({ code: "hidden_site" });
    expect(await call("tabs.list", { session: "s1" })).toMatchObject({ ok: true, result: { tabs: [{ id: tab, url: "", hidden: true }] } });
    await devtools.send("Page.navigate", { url: `${site}/shop` }, page);
    await until(() => false, 500);
    expect(await call("cdp.send", { session: "s1", tab, method: "Runtime.evaluate", params: { expression: "document.title" } })).toMatchObject({ ok: true });
  });

  it("ends when KOS says, and lets go of the tab, leaving no overlay in any frame", async () => {
    const framed = ((await call("tabs.open", { session: "s1", url: `${site}/framed` }))["result"] as { tab: string }).tab;
    await call("cdp.send", { session: "s1", tab: framed, method: "Page.enable", params: {} });
    const page = await devtools.attach((u) => u.endsWith("/framed"));
    for (let i = 0; i < 50 && !(await devtools.evaluate(page, "!!document.querySelector('kos-overlay')")); i++) await until(() => false, 100);
    expect(await devtools.evaluate(page, "!!document.querySelector('kos-overlay')")).toBe(true);
    expect(await call("session.end", { session: "s1" })).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await devtools.evaluate(page, "!!document.querySelector('kos-overlay')")); i++) await until(() => false, 100);
    expect(await devtools.evaluate(page, "!!document.querySelector('kos-overlay')")).toBe(false);
    await until(() => events.some((e) => e.name === "session.ended"));
    expect(events.find((e) => e.name === "session.ended")?.data).toMatchObject({ session: "s1", reason: "host" });
    expect((await call("tabs.list", { session: "s1" }))["error"]).toMatchObject({ code: "no_session" });
  });

  describe("a tab the owner handed, in sessions one after another", () => {
    let tab = "";
    let owners = "";
    const popupSays = (message: Record<string, unknown>): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage(${JSON.stringify(message)})`);
    const batch = (session: string, calls: { method: string; params?: Record<string, unknown> }[]): Promise<Record<string, unknown>> => call("cdp.batch", { session, tab, calls });
    const slow = (ms: number): { method: string; params: Record<string, unknown> } => ({ method: "Runtime.evaluate", params: { expression: `new Promise((r) => setTimeout(() => r(1), ${ms}))`, awaitPromise: true, returnByValue: true } });
    const title = { method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } };
    /** A session KOS may start without asking, as one whose owner left it to its own approvals. */
    const begin = async (id: string): Promise<void> => {
      expect(await call("session.begin", { session: id, task: "work in my tab", requester: "Test", minutes: 5 })).toMatchObject({ ok: true, result: { granted: true } });
    };
    /** Whether anything but this test has a debugger on the tab: the test's own let go of to ask, and taken up again. */
    const debugged = async (): Promise<boolean> => {
      await devtools.send("Target.detachFromTarget", { sessionId: owners });
      const { targetInfos } = (await devtools.send("Target.getTargets")) as { targetInfos: { url: string; attached: boolean }[] };
      owners = await devtools.attach((u) => u.endsWith("/mine"));
      return targetInfos.some((t) => t.url.endsWith("/mine") && t.attached);
    };
    const handBack = async (): Promise<void> => {
      await popupSays({ type: "hand", tab: Number(tab), give: true });
    };

    beforeAll(async () => {
      expect(await popupSays({ type: "askFirst", id: "dev_test", on: false })).toMatchObject({ ok: true });
      await devtools.send("Target.createTarget", { url: `${site}/mine` });
      owners = await devtools.attach((u) => u.endsWith("/mine"));
      await devtools.loaded(owners);
      tab = String(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/mine")).id)`));
      await handBack();
    }, 30_000);

    afterAll(async () => {
      await popupSays({ type: "hand", tab: Number(tab), give: false });
      await popupSays({ type: "unhide", site: "localhost" });
      await popupSays({ type: "askFirst", id: "dev_test", on: true });
      await devtools.evaluate(popup, `chrome.tabs.remove(${tab})`);
    });

    it("asks Chrome where a tab is once it has let go of it: a hidden site it went to meanwhile stays closed", async () => {
      await begin("h1");
      expect(await call("cdp.send", { session: "h1", tab, method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } })).toMatchObject({ ok: true });
      expect(await call("session.end", { session: "h1" })).toMatchObject({ ok: true });
      // Between sessions, with no debugger on it to hear it, the owner goes to a site they hide.
      expect(await popupSays({ type: "hide", site: "localhost" })).toMatchObject({ ok: true });
      await devtools.send("Page.navigate", { url: `${site.replace("127.0.0.1", "localhost")}/secret` }, owners);
      await devtools.loaded(owners);
      await begin("h2");
      expect((await call("cdp.send", { session: "h2", tab, method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } }))["error"]).toMatchObject({ code: "hidden_site" });
      await devtools.send("Page.navigate", { url: `${site}/mine` }, owners);
      await devtools.loaded(owners);
      expect(await call("cdp.send", { session: "h2", tab, method: "Runtime.evaluate", params: { expression: "document.title", returnByValue: true } })).toMatchObject({ ok: true, result: { result: { value: "Shop" } } });
    }, 30_000);

    it("stops a batch whose page goes to a hidden site part way, giving nothing of where it went", async () => {
      try {
        const done = (await batch("h2", [{ method: "Page.navigate", params: { url: `${site}/away` } }, title]))["result"] as { results: Record<string, unknown>[] };
        expect(done.results).toEqual([{ error: expect.objectContaining({ code: "hidden_site" }) }]);
      } finally {
        await devtools.send("Page.navigate", { url: `${site}/mine` }, owners);
        await devtools.loaded(owners);
      }
    }, 30_000);

    it("gives KOS nothing of a page a click took to a hidden site, while a command ran or after", async () => {
      const cdp = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session: "h2", tab, method, params });
      try {
        await devtools.send("Page.navigate", { url: `${site}/link` }, owners);
        await devtools.loaded(owners);
        for (const type of ["mousePressed", "mouseReleased"]) expect(await cdp("Input.dispatchMouseEvent", { type, x: 120, y: 110, button: "left", clickCount: 1 })).toMatchObject({ ok: true });
        // A look begun as the click takes the page away, answered once the tab is on the hidden site: refused, not its answer.
        expect((await cdp("Runtime.evaluate", { expression: "new Promise((r) => setTimeout(() => r(document.title), 1500))", awaitPromise: true, returnByValue: true }))["error"]).toMatchObject({ code: "hidden_site" });
        expect((await cdp("Page.captureScreenshot", { format: "jpeg", quality: 60 }))["error"]).toMatchObject({ code: "hidden_site" });
        expect((await cdp("Runtime.evaluate", { expression: "document.title", returnByValue: true }))["error"]).toMatchObject({ code: "hidden_site" });
      } finally {
        await devtools.send("Page.navigate", { url: `${site}/mine` }, owners);
        await devtools.loaded(owners);
      }
      // The tab's history names no hidden site, and goes back to none.
      const { entries } = (await cdp("Page.getNavigationHistory"))["result"] as { entries: { id: number; url: string; title: string }[] };
      expect(entries.some((e) => e.url.includes("localhost"))).toBe(false);
      const hidden = entries.find((e) => e.title === "Hidden from KOS");
      expect(hidden).toMatchObject({ url: "" });
      expect((await cdp("Page.navigateToHistoryEntry", { entryId: hidden!.id }))["error"]).toMatchObject({ code: "hidden_site" });
      expect(await cdp("Runtime.evaluate", { expression: "location.pathname", returnByValue: true })).toMatchObject({ ok: true, result: { result: { value: "/mine" } } });
    }, 30_000);

    it("tells KOS of a route the page changes to itself, in its main frame only", async () => {
      const cdp = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => call("cdp.send", { session: "h2", tab, method, params });
      const routes = (): unknown[] => events.filter((e) => e.name === "cdp.event" && e.data["method"] === "Page.navigatedWithinDocument").map((e) => (e.data["params"] as { url?: unknown }).url);
      const before = routes().length;
      // A frame's route first, then the page's: only the page's crosses.
      await cdp("Runtime.evaluate", { expression: "new Promise((r) => { const f = document.createElement('iframe'); f.src = '/inner'; f.onload = () => { f.contentWindow.history.pushState({}, '', '/inner/next'); r(1); }; document.body.append(f); })", awaitPromise: true });
      await cdp("Runtime.evaluate", { expression: "history.pushState({}, '', '/mine/next')" });
      await until(() => routes().length > before);
      await until(() => false, 300);
      expect(routes().slice(before)).toEqual([`${site}/mine/next`]);
      await devtools.send("Page.navigate", { url: `${site}/mine` }, owners);
      await devtools.loaded(owners);
    }, 30_000);

    it("refuses the rest of a batch once the owner takes the tab over part way", async () => {
      // Past the moment after the last hand back, when the owner's hand is not yet a takeover.
      await until(() => false, GRACE_MS);
      const running = batch("h2", [slow(600), { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 5, y: 5 } }]);
      await until(() => false, 200);
      for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: 300, y: 300, button: "left", clickCount: 1 }, owners);
      expect((await running)["error"]).toMatchObject({ code: "paused" });
      expect(await popupSays({ type: "handback" })).toMatchObject({ ok: true });
    }, 30_000);

    it("refuses the rest of a batch once the owner takes the tab back part way, and lets go of it", async () => {
      const running = batch("h2", [slow(600), title, title]);
      await until(() => false, 200);
      await popupSays({ type: "hand", tab: Number(tab), give: false });
      expect((await running)["error"]).toMatchObject({ code: "tab" });
      expect(await debugged()).toBe(false);
      await handBack();
      expect(await call("session.end", { session: "h2" })).toMatchObject({ ok: true });
    }, 30_000);

    it("refuses the rest of a batch once the session ends part way, and does not take the tab up again", async () => {
      await begin("h3");
      const running = batch("h3", [slow(600), title, title]);
      await until(() => false, 200);
      expect(await call("session.end", { session: "h3" })).toMatchObject({ ok: true });
      expect((await running)["error"]).toMatchObject({ code: "no_session" });
      await until(() => false, 300);
      expect(await debugged()).toBe(false);
    }, 30_000);

    it("keeps a session across a short drop of its KOS's line, and says so in the hello", async () => {
      await begin("k1");
      // The owner takes the tab over, and hands it back while the line is down: the hello says so.
      expect(await popupSays({ type: "take" })).toMatchObject({ ok: true });
      const before = hellos.length;
      const line = device!;
      line.close();
      await until(() => line.readyState === 3);
      expect(await popupSays({ type: "handback" })).toMatchObject({ ok: true });
      await until(() => hellos.length > before && device?.readyState === 1, 15_000);
      expect(hellos.at(-1)?.["session"]).toEqual({ id: "k1", paused: false });
      expect(await call("tabs.list", { session: "k1" })).toMatchObject({ ok: true });
      expect(await call("session.end", { session: "k1" })).toMatchObject({ ok: true });
    }, 30_000);

    it("tells KOS a session its stopped worker held is over, in the next worker's hello, and lets its tab go", async () => {
      await begin("r1");
      expect(await call("cdp.send", { session: "r1", tab, method: "Runtime.evaluate", params: { expression: "1", returnByValue: true } })).toMatchObject({ ok: true });
      expect(await debugged()).toBe(true);
      // Chrome stops the worker, as it does when it likes; the next one starts on the popup's word.
      const { targetInfos } = (await devtools.send("Target.getTargets")) as { targetInfos: { targetId: string; type: string; url: string }[] };
      const worker = targetInfos.find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js"))!;
      const before = hellos.length;
      await devtools.send("Target.closeTarget", { targetId: worker.targetId });
      for (let i = 0; i < 100 && hellos.length === before; i++) {
        await popupSays({ type: "state" }).catch(() => undefined);
        await until(() => false, 100);
      }
      await until(() => hellos.length > before && device?.readyState === 1);
      expect(hellos.at(-1)?.["session"]).toEqual({ id: "r1", ended: "restarted" });
      expect((await call("tabs.list", { session: "r1" }))["error"]).toMatchObject({ code: "no_session" });
      await until(() => false, 300);
      expect(await debugged()).toBe(false);
      // Told once: the hello after that says nothing of it.
      const told = hellos.length;
      device!.close();
      await until(() => hellos.length > told, 15_000);
      expect(hellos.at(-1)?.["session"]).toBeUndefined();
    }, 45_000);
  });
});
