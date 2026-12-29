import type { ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devtoolsOf, startChrome } from "@kos/shared/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { stopChrome } from "./chrometest.js";

/**
 * The one history entry an iPhone's Home Screen app keeps (kit,
 * onehistory.ts), in a real Chrome: the same moves made in a tab and in the
 * app are heard the same, in the same order, and the browser holds one entry
 * throughout. Skipped without Chrome.
 */

const ENTRY = `
import { goTo, keepOneEntry, startHistory } from "./navhistory.js";
import { keepScroll } from "./scrollmemory.js";
const plain = Object.getOwnPropertyDescriptor(History.prototype, "length").get;
const one = new URLSearchParams(location.search).has("app") ? keepOneEntry() : undefined;
if (!new URLSearchParams(location.search).has("bare")) startHistory();
Object.assign(window, { goTo, one, keepScroll, held: () => plain.call(history) });
window.heard = [];
const say = (what) => heard.push([what, location.hash, history.state && history.state.n !== undefined ? history.state.n : null].join(" "));
addEventListener("popstate", (e) => { say("popstate " + (e.hasUAVisualTransition === true)); if (window.onceOnPop) { const f = window.onceOnPop; window.onceOnPop = null; f(); } });
addEventListener("hashchange", (e) => say("hashchange " + new URL(e.oldURL).hash + " to " + new URL(e.newURL).hash));
window.say = say;
window.ready = true;
`;

describe.skipIf(!CHROME)("one history entry, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let base = "";
  let ws: WebSocket;
  let n = 0;
  let session = "";
  const tabs: string[] = [];
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}, on = session): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      wait.set(id, (m) => (wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, ...(on ? { sessionId: on } : {}) }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  const ready = async (): Promise<void> => {
    for (const end = Date.now() + 15_000; !(await value<boolean>("window.ready === true && document.readyState === 'complete'").catch(() => false)); await pause(20)) if (Date.now() >= end) throw new Error("the page did not load");
  };
  /** A tab of its own, whose history begins with this page. */
  const open = async (query: string, hash = "#/chats"): Promise<void> => {
    const { targetId } = (await raw("Target.createTarget", { url: `${base}/?${query}${hash}` }, "")) as { targetId: string };
    tabs.push(targetId);
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true }, "")) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await ready();
  };
  /** What was heard of `act`, once all of it has come. */
  const hear = async (act: string): Promise<string[]> => {
    await value(`(() => { heard.length = 0; ${act} })()`);
    await pause(250);
    return value<string[]>("[...heard]");
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: import.meta.dirname, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><body><a id="link" href="#/files"><b>Files</b></a><div style="height:4000px"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-onehistory-chrome-"));
    chrome = startChrome(CHROME!, profile);
    ws = new WebSocket(await devtoolsOf(chrome, profile));
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
  }, 60_000);
  afterEach(async () => {
    for (const targetId of tabs.splice(0)) await raw("Target.closeTarget", { targetId }, "").catch(() => undefined);
  });
  afterAll(async () => {
    ws?.close();
    host?.close();
    await stopChrome(chrome, profile);
  });

  const DEEP = `for (const p of ["a", "b", "c", "d"]) goTo("#/" + p)`;
  it.each([
    ["links, one after another", "", `goTo("#/a"); say("after the first"); goTo("#/b"); say("after both")`],
    ["a link to where it is", "", `goTo("#/chats"); say("after")`],
    ["Back", DEEP, `history.back(); say("after the call")`],
    ["two Backs at once", DEEP, `history.back(); history.back()`],
    ["two Backs at once with one entry before", `goTo("#/a")`, `history.back(); history.back()`],
    ["Back, then Forward", DEEP, `history.back(); history.forward()`],
    ["Back asked for as a Back is heard", DEEP, `window.onceOnPop = () => { history.back(); say("asked") }; history.back()`],
    ["several steps", DEEP, `history.go(-3)`],
    ["past the start, then past the end", DEEP, `history.go(-9); history.go(9); history.forward()`],
    ["an entry of the same address, and Back off it", DEEP, `history.pushState({ n: 1 }, ""); say("pushed"); history.back()`],
    ["a state put in place, and come back to", DEEP, `history.replaceState({ n: 7 }, ""); goTo("#/e"); history.back()`],
    ["a link after a Back cuts off what was ahead", `${DEEP}; history.back()`, `goTo("#/z"); history.forward()`],
  ])("hears %s as a tab does", async (name, before, act) => {
    const heard: { events: string[]; length: number; hash: string }[] = [];
    for (const query of ["tab&bare", "app&bare"]) {
      await open(query);
      const start = await value<number>("history.length");
      await hear(before);
      const events = await hear(act);
      heard.push({ events, length: (await value<number>("history.length")) - start, hash: await value<string>("location.hash") });
    }
    // Of two steps at once Chrome says the first's hashchange before or after the second's popstate, run to run: each kind is held to its own order.
    const [tab, app] = heard.map((h) => (name === "two Backs at once" ? { ...h, events: [h.events.filter((e) => e.startsWith("popstate")), h.events.filter((e) => e.startsWith("hashchange")).map((e) => e.split(" ").slice(0, 4).join(" "))] } : h));
    expect(app).toEqual(tab);
    expect(await value<number>("held()")).toBe(1);
  });

  it.each(["tab", "app"])("puts the window back where each entry was left, its top too, on Back and Forward: %s", async (query) => {
    await open(query);
    // As the app does, for a page that has yet to grow (scrollmemory.ts).
    await value("(keepScroll(), true)");
    const at = async (act: string): Promise<unknown> => (await hear(act), value("[location.hash, scrollY]"));
    expect(await at(`goTo("#/b")`)).toEqual(["#/b", 0]);
    await at("scrollTo(0, 600)");
    expect(await at("history.back()")).toEqual(["#/chats", 0]);
    expect(await at("history.forward()")).toEqual(["#/b", 600]);
    // A link lands where the page is; the page it left keeps its place, over a Back of two and a reload.
    await at(`goTo("#/c")`);
    await at("scrollTo(0, 300)");
    expect(await at("history.go(-2)")).toEqual(["#/chats", 0]);
    expect(await at("history.go(2)")).toEqual(["#/c", 300]);
    await raw("Page.reload");
    await pause(200);
    await ready();
    expect(await at("history.back()")).toEqual(["#/b", 600]);
    expect(await at("history.back()")).toEqual(["#/chats", 0]);
  });

  it("holds one entry through links, Back and Forward, and says so", async () => {
    await open("app");
    await hear(DEEP);
    await hear("history.back()");
    await hear("document.querySelector('#link b').click()");
    expect(await value("[location.hash, history.length, held(), one.more()]")).toEqual(["#/files", 5, 1, false]);
  });

  it("leaves a link alone that asks for another window, is a download, is held with a key, or was taken", async () => {
    await open("app");
    // Each press is looked at once the page has had it, and then stopped, or a tab would open.
    const pressed = (how: string, keys = "{}"): Promise<boolean> =>
      value(`(() => { const a = document.querySelector("#link"); ${how}; let taken; const last = (e) => { taken = e.defaultPrevented; e.preventDefault(); }; addEventListener("click", last, { once: true }); a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ...${keys} })); return taken; })()`);
    expect(await pressed(`a.target = "_blank"`)).toBe(false);
    expect(await pressed(`a.target = ""; a.setAttribute("download", "")`)).toBe(false);
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) expect(await pressed(`a.removeAttribute("download")`, `{ ${key}: true }`)).toBe(false);
    expect(await pressed(`a.setAttribute("href", "https://example.com/#/files")`)).toBe(false);
    expect(await value("location.hash")).toBe("#/chats");
    expect(await pressed(`a.setAttribute("href", "#/files"); a.addEventListener("click", (e) => e.preventDefault(), { once: true })`)).toBe(true);
    expect(await value("location.hash")).toBe("#/chats");
    expect(await pressed("")).toBe(true);
    expect(await value("location.hash")).toBe("#/files");
  });

  it("keeps the entries through a reload, joins a page opened at another address after them, and begins anew where what was kept is broken", async () => {
    await open("app");
    await hear(DEEP);
    await hear("history.back()");
    await raw("Page.reload");
    await pause(200);
    await ready();
    expect(await value("[location.hash, history.length, held()]")).toEqual(["#/c", 5, 1]);
    await hear("history.forward()");
    expect(await value("location.hash")).toBe("#/d");
    await hear("history.go(-2)");
    expect(await value("location.hash")).toBe("#/b");
    // As a notification opens KOS: a document of its own, in the same window.
    await raw("Page.navigate", { url: `${base}/?app&again#/inbox` });
    await pause(200);
    await ready();
    expect(await value("[location.hash, history.length, one.more()]")).toEqual(["#/inbox", 4, true]);
    await hear("history.back()");
    expect(await value("location.hash")).toBe("#/b");
    for (const broken of ["not json", '{"entries":[],"at":0}', '{"entries":[{"url":"https://example.com/","state":null}],"at":0}', '{"entries":[{"url":"x"}],"at":0}', '{"entries":null,"at":-1}', "[]"]) {
      await value(`sessionStorage.setItem("kos.nav.entries", ${JSON.stringify(broken)})`);
      await raw("Page.reload");
      await pause(200);
      await ready();
      expect(await value("[location.hash, history.length]"), broken).toEqual(["#/b", 1]);
      await hear(`goTo("#/x"); history.back()`);
      expect(await value("[location.hash, history.length]"), broken).toEqual(["#/b", 2]);
    }
  }, 60_000);

  it("keeps a hundred entries, the oldest let go first", async () => {
    // Without navhistory's stamp on each, or Chrome stops hearing so many replaces at once.
    await open("app&bare");
    await hear(`for (let i = 0; i < 130; i++) goTo("#/p" + i)`);
    expect(await value("[location.hash, history.length, held()]")).toEqual(["#/p129", 100, 1]);
    await hear("history.go(-99)");
    expect(await value("location.hash")).toBe("#/p30");
    await hear("history.back()");
    expect(await value("location.hash")).toBe("#/p30");
  });

  it("takes up an entry the browser made all the same, says there is somewhere to slide to, and follows the browser back off it", async () => {
    await open("app");
    await hear(`goTo("#/a")`);
    await hear(`location.hash = "#/stray"`);
    expect(await value("[history.length, held(), one.more()]")).toEqual([3, 2, true]);
    await hear(`goTo("#/on")`);
    await hear("History.prototype.back.call(history)");
    expect(await value("[location.hash, history.length]")).toEqual(["#/a", 4]);
    await hear("history.back()");
    expect(await value("location.hash")).toBe("#/chats");
    // One put in place of another by the browser is no entry more.
    await hear(`location.replace("#/put")`);
    expect(await value("[location.hash, history.length]")).toEqual(["#/put", 4]);
  });

  it("holds one entry though a frame shows one file after another, as a frame of its own each", async () => {
    await open("app");
    const drawn = (fresh: boolean, by: "src" | "srcdoc"): Promise<number> => value(`(async () => { let f; for (const p of ["/?one", "/?two", "/?three"]) { if (!f || ${fresh}) { f?.remove(); f = document.createElement("iframe"); f.${by} = p; document.body.append(f); } else f.${by} = p; await new Promise((r) => (f.onload = () => setTimeout(r, 100))); } return held(); })()`);
    expect(await drawn(true, "src")).toBe(1);
    expect(await drawn(true, "srcdoc")).toBe(1);
    // Sent on once its load is over: during it the browser puts the next in its place.
    // What the key on a PDF's frame is for (FilePreview, FilePane).
    const srcs = await drawn(false, "src");
    expect(srcs).toBeGreaterThan(1);
    // Chrome makes none of a srcdoc sent on, its address being the same; those frames have a key all the same, for Safari.
    expect(await drawn(false, "srcdoc")).toBe(srcs);
  });
});
