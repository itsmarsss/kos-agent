import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * The Secrets page on the kit's list, in a real Chrome with the dashboard's
 * own stylesheets and a stand-in KOS behind `fetch`: at a desk the rows are
 * one height, j walks them, Enter opens the 380 px pane, keys typed into its
 * fields stay in the field, Escape gives the focus back to the row; locked,
 * the page is where it is unlocked, one passphrase that nothing said under it
 * moves, and the list takes its place whole; at
 * 390 the rows are 60 px inside the window with no column of verbs, and a
 * row opens as the page, where a widening waits for Allow and save. No value is ever in the page. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { useState } from "react";
import { MessageBox, ToastHost } from "@kos/kit";
import { SecretOffer, useSecretGate } from "./SecretOffer.js";
import { SecretsPage } from "./SecretsPage.js";
const now = Date.now();
const use = (origins, hosts = []) => ({ web: { origins, frames: [] }, apps: [], http: { hosts } });
const secret = (handle, label, kind, hint, places, over) => ({ handle, label, kind, fields: kind === "card" ? ["number", "expiry"] : kind === "note" ? ["text"] : kind === "apikey" ? ["token"] : ["username", "password"], hint, use: places, policy: { ask: "always", unattended: false, chats: null, grants: [] }, createdAt: now - 864e5 * 30, updatedAt: now, source: "vault", ...over });
const secrets = [
  secret("business-visa-k2m1", "Business Visa", "card", "•••• 4242", use(["https://shop.example.com"]), { lastUsedAt: now - 36e5 }),
  secret("rogers-mill-9xq1", "Rogers Mill portal", "login", "••••••••", use(["https://portal.example.com"]), { lastUsedAt: now - 72e5 }),
  secret("school-portal-77aa", "School portal", "login", "••••••••", use(["https://learn.example.edu"])),
  secret("wifi-shop-2b2b", "Wi-Fi at the shop", "note", "1 line", use([])),
  secret("EXAMPLE_KEY", "Example API", "apikey", "••••a1b2", use([], ["api.example.com"]), { source: "env" }),
];
let locked = location.search.includes("locked");
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.sent = [];
window.fetch = async (path, init) => {
  const url = String(path);
  if (init && init.method && init.method !== "GET") window.sent.push(url);
  if (url === "/api/secrets/status") return json({ state: locked ? "locked" : "ready", slots: ["passphrase"], scrubbed: 2 });
  if (url === "/api/secrets") return json({ secrets: locked ? secrets.filter((s) => s.source === "env") : secrets });
  if (url === "/api/secrets/unlock") {
    await new Promise((r) => setTimeout(r, 300));
    const { passphrase } = JSON.parse(init.body);
    const no = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (passphrase === "too many") return no(429, { error: "at most 5 passphrase tries", retryMs: 480000 });
    if (passphrase !== "right") return no(400, { error: "that is not the vault's passphrase" });
    locked = false;
    return json({ state: "ready", slots: ["passphrase"], scrubbed: 0 });
  }
  if (url.includes("/uses")) return json({ uses: [] });
  return json({});
};
const offers = new Map();
/** A new chat's message box, a form of its own, its draft holding a card. */
function Landing() {
  const [draft, onDraft] = useState("buy it with 4242 4242 4242 4242");
  const box = { words: draft ? "typed" : "none", sendable: true, working: false, usable: true, onStop() {}, onSend() {}, plus: [], hints: ["Message"], mode: { mode: "ask" }, onMode() {} };
  return h("form", { onSubmit: (e) => { e.preventDefault(); window.sent.push("the draft"); } },
    h(MessageBox, { ...box, over: h(SecretOffer, { gate: useSecretGate("new", offers), draft, onDraft }) }, (hint) => h("textarea", { "aria-label": "Message", placeholder: hint, value: draft, onChange: (e) => onDraft(e.target.value) })));
}
const page = location.search.includes("chat") ? h(Landing) : h(SecretsPage, { conversations: [] });
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, page, h(ToastHost))));
`;

describe.skipIf(!CHROME)("the Secrets page, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let ws: WebSocket;
  let base = "";
  let n = 0;
  let session = "";
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  const CODES: Record<string, number> = { Enter: 13, Escape: 27, j: 74, k: 75, x: 88 };
  const key = async (k: string): Promise<void> => {
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : undefined;
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0, ...(text ? { text } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: CODES[k] ?? 0 });
    await pause(80);
  };
  const rect = (sel: string): Promise<{ top: number; bottom: number; left: number; right: number; width: number; height: number } | null> =>
    value(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; })()`);
  const open = async (width: number, height: number, query = "", touch = false): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 1 });
    await raw("Page.navigate", { url: `${base}/?w=${width}${query}` });
    await until(`document.querySelectorAll(".list-row").length === ${query.includes("locked") ? 1 : 5}`, "the rows");
    await pause(200);
  };
  const rowOf = (words: string): string => `[...document.querySelectorAll(".list-row")].find((r) => r.textContent.includes(${JSON.stringify(words)}))`;
  const focusedRow = (): Promise<string> => value<string>(`document.activeElement?.closest(".list-row")?.dataset.rowId ?? document.activeElement?.tagName ?? ""`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone="" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--list" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-secrets-chrome-", args: ["--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    await chrome?.close();
    host?.close();
  });

  /** A press where a hand would make it, on the middle of what `find` answers. */
  const press = async (find: string, touch: boolean): Promise<void> => {
    const at = await value<{ x: number; y: number }>(`(() => { const r = (${find}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (touch) {
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    await pause(100);
  };

  for (const [width, height] of [[1280, 800], [380, 780]] as const)
    it(`at ${width}, a card in a draft is kept through the lock's sheet, then the secret's in its place: pressed fields take the focus, and nothing is sent`, async () => {
      const phone = width < 600;
      await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: phone });
      await raw("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: 1 });
      await raw("Page.navigate", { url: `${base}/?w=${width}&locked&chat` });
      const button = (words: string): string => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
      const sheets = (): Promise<string[]> => value(`[...document.querySelectorAll("[role=dialog]")].map((d) => d.querySelector("h2, h3")?.textContent ?? "")`);
      const focused = (sel: string): Promise<boolean> => value(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`);
      await until(`!!${button("Save as a secret instead")}`, "the offer");
      await pause(500);
      await press(button("Save as a secret instead"), phone);
      await until(`!!document.querySelector(".vault-unlock [data-secret]")`, "the lock's sheet");
      await pause(500);
      expect(await sheets()).toEqual(["Vault locked"]);
      await value(`document.activeElement.blur()`);
      await press(`document.querySelector(".vault-unlock [data-secret]")`, phone);
      expect(await focused(".vault-unlock [data-secret]"), "the pressed passphrase has the focus").toBe(true);
      await raw("Input.insertText", { text: "right" });
      await key("Enter");
      await until(`!!document.querySelector(".secret-new") && document.querySelectorAll("[role=dialog]").length === 1`, "the secret's sheet in its place");
      await pause(500);
      expect(await sheets()).toEqual(["New secret"]);
      expect(await value<string>(`document.querySelector(".secret-new [name=number]").value`)).toBe("4242424242424242");
      expect(await value<boolean>(`!!document.activeElement.closest("[role=dialog]")`), "the focus went with it").toBe(true);
      await press(`document.querySelector(".secret-new [name=expiry]")`, phone);
      expect(await focused(".secret-new [name=expiry]"), "a pressed field of the secret has the focus").toBe(true);
      expect(await value<string>(`document.querySelector("textarea").value`)).toBe("buy it with");
      expect(await value<string[]>(`window.sent`)).toEqual(["/api/secrets/unlock"]);
      await key("Escape");
      await until(`!document.querySelector("[role=dialog]")`, "Escape shutting it");
      expect(await value<string>(`document.querySelector(".secret-offer")?.textContent ?? ""`)).toContain("Put it back in the draft");
    }, 60_000);

  for (const width of [390, 320])
    it(`at ${width}, a new secret is rows under its values: every kind fits, every control a 44 px box, and its question names no value`, async () => {
      await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
      await open(width, 780, "", true);
      const SHEET = `document.querySelector(".draft-drawer")`;
      const tap = (find: string): Promise<unknown> => value(`((${find}).scrollIntoView({ block: "center" }), (${find}).click(), true)`);
      const word = (words: string, box = SHEET): string => `[...${box}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
      await tap(`document.querySelector(".page-bar-acts > .icon-btn:last-child")`);
      await until(`!!${SHEET}?.querySelector("[name=password]")`, "the sheet");
      await pause(600);
      expect(await value<boolean>(`!["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)`), "no keyboard unasked").toBe(true);
      await tap(`[...${SHEET}.querySelectorAll("button.value-row-head")].at(-1)`);
      for (const kind of ["Login", "Card", "API key", "Note"]) {
        await tap(word(kind));
        await pause(500);
        for (const name of await value<string[]>(`[...${SHEET}.querySelectorAll("button.value-row-head .value-row-name")].map((e) => e.textContent)`)) {
          await tap(`[...${SHEET}.querySelectorAll("button.value-row-head")].find((b) => b.querySelector(".value-row-name").textContent === ${JSON.stringify(name)})`);
          await pause(500);
          const wide = await value<string[]>(`[...${SHEET}.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((e) => e.className || e.tagName)`);
          expect(wide, `${kind}, ${name}`).toEqual([]);
        }
        const small = await value<string[]>(`[...${SHEET}.querySelectorAll('button, [role="switch"], input')].filter((e) => !e.disabled && !e.closest("[inert]") && e.offsetHeight).map((e) => { const a = getComputedStyle(e, "::after"); const own = e.closest("label.value-row-head, label.origin-tick") ?? e; return [e.getAttribute("aria-label") || e.textContent || e.name, Math.max(own.getBoundingClientRect().height, a.content !== "none" && a.position === "absolute" ? parseFloat(a.height) || 0 : 0)]; }).filter(([, h]) => h < 42.5).map(([n, h]) => n + " " + h)`);
        expect(small, kind).toEqual([]);
      }
      // Another kind's field, typed in and left: asked about and sent no more, its row on its way out or gone.
      await tap(word("API key"));
      await pause(600);
      const username = `${SHEET}.querySelector('.value-row[data-field="Username"] input')`;
      if (!(await value<boolean>(`!!${username}?.offsetHeight`))) await tap(`${SHEET}.querySelector('.value-row[data-field="Username"] button')`);
      await pause(600);
      const left = await value<{ typed: boolean; leaving: boolean; changed: boolean; body: string }>(`(async () => {
        const sheet = ${SHEET}, was = window.fetch;
        const put = (el, words) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, words); el.dispatchEvent(new Event("input", { bubbles: true })); };
        const changed = () => !!sheet.querySelector("[data-changed]");
        const drawn = () => new Promise((r) => setTimeout(r, 20));
        let body = "";
        window.fetch = async (at, init) => String(at) === "/api/secrets" && init?.method === "POST" ? ((body = init.body), new Response(JSON.stringify({ error: "Not now." }), { status: 400, headers: { "content-type": "application/json" } })) : was(at, init);
        put(${username}, "left-behind");
        await drawn();
        const typed = changed();
        ${word("Login")}.click();
        await drawn();
        const out = { typed, leaving: [...sheet.querySelectorAll("[data-leaving] input")].some((e) => e.value === "left-behind"), changed: changed() };
        put(sheet.querySelector(".secret-new input"), "Mill shop");
        put(sheet.querySelector("[name=password]"), "made-up-0001");
        await drawn();
        ${word("Create")}.click();
        await new Promise((r) => setTimeout(r, 600));
        window.fetch = was;
        put(sheet.querySelector(".secret-new input"), "");
        put(sheet.querySelector("[name=password]"), "");
        return { ...out, body };
      })()`);
      expect({ ...left, body: "" }).toEqual({ typed: true, leaving: true, changed: false, body: "" });
      expect((JSON.parse(left.body) as { values: unknown }).values).toEqual({ password: "made-up-0001" });
      // Pressed with nothing typed and the fields scrolled off: what is at fault comes into view, first of all the label.
      const shown = (name: string): string => `(() => { const r = ${name}.getBoundingClientRect(), b = ${SHEET}.querySelector(".drawer-body").getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`;
      const LABEL = `${SHEET}.querySelector(".secret-new input")`;
      const down = `(${SHEET}.querySelector(".drawer-body").scrollTop = 9999, true)`;
      await value(`(${SHEET}.querySelector(".drawer-body").style.maxHeight = "260px", true)`);
      await value(down);
      expect(await value<boolean>(shown(LABEL)), "scrolled off").toBe(false);
      await value(`(${word("Create")}.click(), true)`);
      await until(shown(LABEL), "the label in view");
      await value(`(${LABEL}.focus(), true)`);
      await raw("Input.insertText", { text: "Mill shop" });
      await value(down);
      expect(await value<boolean>(shown(`${SHEET}.querySelector("[name=password]")`)), "scrolled off").toBe(false);
      await value(`(${word("Create")}.click(), true)`);
      await until(shown(`${SHEET}.querySelector("[name=password]")`), "the password in view");
      await value(`(${SHEET}.querySelector(".drawer-body").style.maxHeight = "", true)`);
      expect(await value<string[]>(`window.sent`)).toEqual([]);
      await value(`(${SHEET}.querySelector("[name=password]").focus(), true)`);
      await raw("Input.insertText", { text: "made-up-not-real-7731" });
      await key("Escape");
      await until(`!!document.querySelector(".modal")`, "the question");
      expect(await value<string>(`document.querySelector(".modal-body").textContent`)).toBe("Label, Password");
      expect(await value<boolean>(`JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]).includes("made-up-not-real")`)).toBe(false);
      await tap(word("Discard changes", `document.querySelector(".modal")`));
      await until(`!${SHEET}`, "it goes");
      expect(await value<string[]>(`window.sent`)).toEqual([]);
      await raw("Emulation.setEmulatedMedia", { features: [] });
    }, 60_000);

  it("at a desk, keeps the rows one height, walks them with j, opens the pane with Enter, keeps keys typed into it, and gives the focus back", async () => {
    await open(1280, 800);
    const heights = await value<number[]>(`[...document.querySelectorAll(".list-row")].map((r) => Math.round(r.getBoundingClientRect().height))`);
    expect(new Set(heights)).toEqual(new Set([56]));
    await key("j");
    await key("j");
    expect(await focusedRow()).toBe("rogers-mill-9xq1");
    await key("Enter");
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    expect(Math.round((await rect(".list-pane--beside"))!.width)).toBe(380);
    // Typed into the pane's field, j and x stay there: the list does not move and nothing is chosen.
    await value(`document.querySelector('.list-pane input[aria-label="Add to Sites"]').focus()`);
    for (const k of ["j", "x", "k"]) await key(k);
    expect(await value<string>(`document.activeElement.value`)).toBe("jxk");
    expect(await value<string>(`document.querySelector(".list-row.is-open")?.dataset.rowId ?? ""`)).toBe("rogers-mill-9xq1");
    // Escape in the field is the field's: the pane stays. Out of it, Escape shuts the pane.
    await key("Escape");
    expect(await value<boolean>(`!!document.querySelector(".list-pane")`)).toBe(true);
    await value(`document.activeElement.blur(), true`);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    await until(`document.activeElement?.closest(".list-row")?.dataset.rowId === "rogers-mill-9xq1"`, "the focus back on its row");
    expect(await value<string[]>(`window.sent`)).toEqual([]);
  }, 60_000);

  it("at a desk, opens a secret used nowhere on where it may be used", async () => {
    await open(1280, 600);
    const main = `${rowOf("Wi-Fi at the shop")}.querySelector("[data-row-main]")`;
    const at = await value<{ x: number; y: number }>(`(() => { const r = ${main}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const there = await value<string>(`(() => { const el = document.elementFromPoint(${at.x}, ${at.y}); return el && ${main}.contains(el) ? "the row" : (el ? el.outerHTML.slice(0, 160) : "nothing"); })()`);
    expect(there, `the press at ${at.x},${at.y} would land on ${there}`).toBe("the row");
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    const before = await value<number>("scrollY");
    await until(`!!document.querySelector(".list-pane--beside .secret-pane-where") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    await until(`(() => { const b = document.querySelector(".list-pane-body"); const w = document.querySelector(".secret-pane-where").getBoundingClientRect(); return w.top < b.getBoundingClientRect().top + 60; })()`, "the pane scrolled to where it may be used");
    // Inside the pane alone: the list under it stays where it was.
    expect(await value<number>("scrollY")).toBe(before);
  }, 60_000);

  for (const [width, height] of [[1280, 800], [380, 780]] as const) {
    it(`locked at ${width}, is unlocked in the page: the button never moves, a wrong and a spent try are said under it, and the list takes its place`, async () => {
      const phone = width < 600;
      await open(width, height, "&locked", phone);
      expect(await value<string>(`document.querySelector(".vault-locked")?.innerText.trim().replace(/\\s+/g, " ") ?? ""`)).toBe("Vault locked Unlock");
      expect(await value<number>(`document.querySelectorAll(".details-card, .page-bar .btn--primary, .page-bar input").length`)).toBe(0);
      const box = (await rect(".vault-unlock"))!;
      const pass = (await rect(".vault-unlock [data-secret]"))!;
      const eye = (await rect(".secret-masked .icon-btn"))!;
      const button = (await rect(".vault-unlock button[type=submit]"))!;
      const page = (await rect(".secret-rows"))!;
      expect(Math.abs((box.left + box.right) / 2 - (page.left + page.right) / 2), "off the page's middle").toBeLessThanOrEqual(1);
      expect(Math.abs(button.top - pass.top) + Math.abs(button.bottom - pass.bottom), "the button is not as tall as the field").toBeLessThanOrEqual(1);
      expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(width);
      if (phone) {
        for (const r of [pass, button]) expect(r.height).toBeGreaterThanOrEqual(44);
        // Drawn as a mark, pressed as a finger's box; and over the keyboard, which leaves about 440 px.
        expect(await value<boolean>(`[[${eye.left + 1}, ${eye.top + 1}], [${eye.right - 1}, ${eye.bottom - 1}]].every(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".secret-masked .icon-btn"))`)).toBe(true);
        expect(button.bottom).toBeLessThan(440);
        expect(await value<number>(`parseFloat(getComputedStyle(document.querySelector(".vault-unlock [data-secret]")).fontSize)`)).toBeGreaterThanOrEqual(16);
        expect(await value<string>("document.activeElement.tagName"), "the keyboard is raised unasked").not.toBe("INPUT");
      } else expect(await value<boolean>(`document.activeElement.matches(".vault-unlock [data-secret]")`)).toBe(true);

      await value(`document.activeElement.blur(), document.querySelector(".page-bar .status-chip").click()`);
      expect(await value<boolean>(`document.activeElement.matches(".vault-unlock [data-secret]") && !document.querySelector(".details-card")`)).toBe(true);
      const type = async (text: string): Promise<void> => {
        await raw("Input.insertText", { text });
        await key("Enter");
      };
      const still = async (when: string): Promise<void> => expect(await rect(".vault-unlock button[type=submit]"), when).toEqual(button);
      const listTop = (await rect(".list-row"))!.top;
      const said = `document.querySelector(".vault-unlock-line")?.textContent ?? ""`;
      await type("wrong");
      expect(await value<boolean>(`document.querySelector(".vault-unlock button[type=submit]").disabled`)).toBe(true);
      await still("while it is asked");
      await until(`${said} === "That is not the vault's passphrase."`, "the refusal");
      await still("with a wrong one said");
      expect((await rect(".list-row"))!.top, "the line moved what is under it").toBe(listTop);
      // Selected, so it is typed over; the eye shows it.
      await value(`document.querySelector(".secret-masked .icon-btn").click()`);
      await raw("Input.insertText", { text: "right" });
      expect(await value<string>(`(() => { const e = document.querySelector("[data-secret]"); return e.type + " " + e.value; })()`)).toBe("text right");
      expect(await value<string>(said), "the last try's refusal is said of this one").toBe("");
      await value(`window.seen = [], window.watching = setInterval(() => window.seen.push(document.querySelectorAll(".vault-locked").length + "/" + document.querySelectorAll(".list-row").length), 4)`);
      await key("Enter");
      await until(`document.querySelectorAll(".list-row").length === 5`, "the list");
      await pause(300);
      expect(await value<string[]>(`clearInterval(window.watching), [...new Set(window.seen)]`), "a frame between the lock and the list").toEqual(["1/1", "0/5"]);
      expect(await value<string>(`document.querySelector(".page-bar .status-chip").textContent`)).toBe(phone ? "Open" : "Vault open");
      expect((await rect(".list-row"))!.top).toBeLessThan(listTop);

      await open(width, height, "&locked", phone);
      await value(`document.querySelector(".page-bar .status-chip").click()`);
      await type("too many");
      await until(`${said} === "Too many tries. Try again in 8 minutes."`, "the wait");
      await still("while it waits");
      expect(await value<boolean>(`document.querySelector(".vault-unlock button[type=submit]").disabled`)).toBe(true);
    }, 60_000);
  }

  it("on a phone, keeps 64 px rows inside the window with no column of verbs, and opens a secret as the page", async () => {
    await open(390, 844);
    const rows = await value<{ h: number; right: number; acts: number }[]>(`[...document.querySelectorAll(".list-row")].map((r) => ({ h: Math.round(r.getBoundingClientRect().height), right: r.getBoundingClientRect().right, acts: r.querySelectorAll(".list-row-acts").length }))`);
    for (const r of rows) {
      expect(r.h).toBe(64);
      expect(r.right).toBeLessThanOrEqual(390);
      expect(r.acts).toBe(0);
    }
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    // The label has the row but its time.
    const visa = await value<{ title: number; row: number }>(`(() => { const r = ${rowOf("Business Visa")}; return { title: r.querySelector(".list-row-title").getBoundingClientRect().width, row: r.getBoundingClientRect().width }; })()`);
    expect(visa.title).toBeGreaterThan(visa.row * 0.4);
    await value(`${rowOf("Rogers Mill portal")}.querySelector("[data-row-main]").click()`);
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".list-over.is-floating")`, "the page");
    expect(await value<string>(`document.querySelector(".list-pane--page .page-bar-title-text")?.textContent ?? ""`)).toBe("Rogers Mill portal");
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    await value(`document.querySelector('.list-pane--page .page-bar button[aria-label="Back to Secrets"]').click()`);
    await until(`document.querySelectorAll(".list-row").length === 5`, "the list again");
  }, 60_000);

  it("at 320, keeps the title and the vault's state whole in the bar, and a secret's switches inside the window", async () => {
    await open(320, 700);
    const title = await value<{ scroll: number; client: number }>(`(() => { const t = document.querySelector(".page-bar-title-text"); return { scroll: t.scrollWidth, client: t.clientWidth }; })()`);
    expect(title.scroll, "the title is cut").toBeLessThanOrEqual(title.client);
    expect(await value<string>(`document.querySelector(".page-bar .status-chip")?.textContent ?? ""`)).toBe("Open");
    expect(await value<string>(`document.querySelector(".page-bar-acts > .icon-btn:last-child")?.textContent ?? ""`)).toBe("New secret");
    await value(`${rowOf("Rogers Mill portal")}.querySelector("[data-row-main]").click()`);
    await until(`!!document.querySelector(".list-pane--page .secret-switch") && !document.querySelector(".list-over.is-floating")`, "the page");
    const past = await value<number[]>(`[...document.querySelectorAll(".secret-switch [role=switch]")].map((s) => Math.ceil(s.getBoundingClientRect().right))`);
    for (const right of past) expect(right).toBeLessThanOrEqual(320);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(320);
    // A widening waits in the form: its save row in sight, Allow and save, nothing sent.
    await value(`document.querySelector('.secret-switch [role=switch]').click()`);
    await until(`!!document.querySelector(".secret-access-save")`, "the save row");
    const row = (await rect(".secret-access-save"))!;
    expect(row.right).toBeLessThanOrEqual(320);
    expect(row.bottom).toBeLessThanOrEqual(await value<number>("innerHeight"));
    expect(await value<string[]>(`[...document.querySelectorAll(".secret-access-save button")].map((b) => b.textContent)`)).toEqual(["Cancel", "Allow and save"]);
    expect(await value<string[]>(`window.sent`)).toEqual([]);
  }, 60_000);

  it("after a press on a row, shows the ring on the row j moves to", async () => {
    await open(1280, 800);
    const main = `${rowOf("Business Visa")}.querySelector("[data-row-main]")`;
    const at = await value<{ x: number; y: number }>(`(() => { const r = ${main}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const there = await value<string>(`(() => { const el = document.elementFromPoint(${at.x}, ${at.y}); return el && ${main}.contains(el) ? "the row" : (el ? el.outerHTML.slice(0, 160) : "nothing"); })()`);
    expect(there, `the press would land on ${there}`).toBe("the row");
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    await until(`!!document.querySelector(".list-pane--beside") && document.querySelector(".list-aside").offsetWidth === 400`, "the pane");
    await value(`document.activeElement.blur(), true`);
    await key("Escape");
    await until(`!document.querySelector(".list-pane")`, "the pane shut");
    await key("j");
    expect(await focusedRow()).toBe("rogers-mill-9xq1");
    expect(await value<string>(`getComputedStyle(${rowOf("Rogers Mill portal")}).boxShadow`)).toContain("inset");
  }, 60_000);
});
