import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, device, devtools, events, hellos, popup, site, startExtension, stopExtension, until, workerTarget } from "../test/extensionrig.js";
import { GRACE_MS } from "./session.js";

/**
 * A tab of the owner's own handed to KOS, in a real Chrome against a KOS
 * played here: what a session may still see of it as it goes places, as the
 * owner takes it back, as the session or the line ends. Run on the built
 * extension, as extension.chrome.test.ts is; skipped without a Chrome or a
 * build.
 */

describe.skipIf(!READY)("the extension in a real Chrome", () => {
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

    beforeEach(async () => {
      await startExtension();
      expect(await popupSays({ type: "askFirst", id: "dev_test", on: false })).toMatchObject({ ok: true });
      await devtools.send("Target.createTarget", { url: `${site}/mine` });
      owners = await devtools.attach((u) => u.endsWith("/mine"));
      await devtools.loaded(owners);
      tab = String(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/mine")).id)`));
      await handBack();
    }, 60_000);
    afterEach(stopExtension);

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
      expect(await popupSays({ type: "hide", site: "localhost" })).toMatchObject({ ok: true });
      await begin("h2");
      try {
        const done = (await batch("h2", [{ method: "Page.navigate", params: { url: `${site}/away` } }, title]))["result"] as { results: Record<string, unknown>[] };
        expect(done.results).toEqual([{ error: expect.objectContaining({ code: "hidden_site" }) }]);
      } finally {
        await devtools.send("Page.navigate", { url: `${site}/mine` }, owners);
        await devtools.loaded(owners);
      }
    }, 30_000);

    it("gives KOS nothing of a page a click took to a hidden site, while a command ran or after", async () => {
      expect(await popupSays({ type: "hide", site: "localhost" })).toMatchObject({ ok: true });
      await begin("h2");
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
      await begin("h2");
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
      await begin("h2");
      // Past the moment after the last hand back, when the owner's hand is not yet a takeover.
      await until(() => false, GRACE_MS);
      const running = batch("h2", [slow(600), { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 5, y: 5 } }]);
      await until(() => false, 200);
      for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, x: 300, y: 300, button: "left", clickCount: 1 }, owners);
      expect((await running)["error"]).toMatchObject({ code: "paused" });
      expect(await popupSays({ type: "handback" })).toMatchObject({ ok: true });
    }, 30_000);

    it("refuses the rest of a batch once the owner takes the tab back part way, and lets go of it", async () => {
      await begin("h2");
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
      const before = hellos.length;
      await devtools.send("Target.closeTarget", { targetId: await workerTarget() });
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
