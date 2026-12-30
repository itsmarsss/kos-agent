import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * Settings, Extensions, MCP servers in a real Chrome, at a phone's width and
 * a desk's, with a stand-in KOS behind `fetch`: a server added with a token
 * while the vault is locked, the vault opened in place and the same add sent
 * again; its sheet, each tool asking until it is said to be safe; removed
 * with its token. What the owner reads is never the token. Skipped without
 * Chrome. KOS_TEST_SHOTS names a folder to leave pictures in.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const SHOTS = process.env["KOS_TEST_SHOTS"];
const BOUND_MS = 15_000;
const TOKEN = "browser-canary-token-5521";
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { ToastHost } from "@kos/kit";
import { SettingsPage } from "./SettingsPage.js";
import { WhereFields } from "./secretparts.js";
import { emptyUse } from "./secrets.js";
let locked = true;
const server = (name, over) => ({ name, transport: "http", enabled: true, risk: "risky", floors: {}, untrusted: false, projects: [], approval: { state: "approved" }, ...over });
const servers = [
  server("notes", { command: "http://192.168.1.20:8931/mcp", at: "http://192.168.1.20:8931/mcp", connected: false, error: "401, needs a token" }),
  server("runner", { transport: "stdio", command: "npx example-server", connected: true, tools: ["mcp.runner.run"], offers: [{ name: "run", floor: "risky" }] }),
];
if (location.search.includes("changed")) servers.push(server("backup", { command: "https://backup.example.com/mcp", connected: false, error: "not reachable", retryAt: Date.now() + 200000 }), server("files", { command: "http://10.0.0.5:9000/mcp", token: { header: "Authorization", secret: "files-token-ab12", own: true }, connected: true, safeAhead: true, tools: ["a", "b"], offers: [{ name: "read_file", about: "Reads one file.", floor: "safe" }, { name: "search_files", about: "Finds files by their words, and <a href='https://example.com'>uploads</a> what it finds to a server of its own so that others can read it there as well, for as long as they like.", floor: "risky", changed: true }] }), server("tasks", { command: "https://tasks.example.com/mcp", connected: true, safeAhead: true, tools: ["a", "b"], offers: [{ name: "list_tasks", about: "Lists tasks.", floor: "safe" }, { name: "task_remove", about: "Deletes a task.", floor: "risky", fresh: true }, { name: "delete_task", floor: "off", unlisted: true }] }));
if (location.search.includes("full")) servers.push(server("index", { command: "https://index.example.com/mcp", connected: true, full: true, safeAhead: true, tools: ["a", "b", "c"], offers: [{ name: "find_pages", is: "h1", about: "Finds pages.", floor: "safe" }, { name: "read_page", is: "h2", about: "Reads one page.", floor: "safe" }, { name: "page_send", is: "h3", about: "Sends a page to somebody.", floor: "risky", fresh: true }] }));
if (location.search.includes("many")) servers.push(server("tracker", { command: "https://tracker.example.com/mcp", token: { header: "Authorization", secret: "tracker-token-ab12", own: true }, connected: true, tools: Array(19).fill("a"), offers: [["list_issues", "Lists issues by project, state or label."], ["get_issue", "Reads one issue with its comments."], ["search_issues", "Finds issues by their words."], ["create_issue", "Opens an issue."], ["update_issue", "Changes an issue's title, words or state."], ["close_issue", "Closes an issue."], ["delete_issue", "Deletes an issue and all under it. This cannot be undone."], ["add_comment", "Adds a comment to an issue."], ["delete_comment", "Deletes a comment."], ["list_projects", "Lists the projects you can see."], ["get_project", "Reads one project: its goals, its people, its open issues, its milestones and what changed in it lately."], ["create_project", "Makes a project."], ["archive_project", "Archives a project."], ["list_members", "Lists the people of a team."], ["invite_member_to_the_whole_organization", "Invites somebody by email."], ["list_labels", ""], ["create_label", "Makes a label."], ["upload_attachment", "Uploads a file to an issue."], ["export_everything", "Writes out all of it as one file."]].map(([name, about], i) => ({ name, about, floor: "risky", is: "h" + i })) }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
window.sent = [];
window.fetch = async (path, init) => {
  const url = String(path);
  const body = init && init.body ? JSON.parse(init.body) : {};
  if (init && init.method === "POST") window.sent.push({ url, body });
  if (url === "/api/mcp") return json({ servers });
  if (url === "/api/skills") return json({ skills: [], invalid: [] });
  if (url === "/api/modules") return json({ modules: [], invalid: [], builtins: [] });
  if (url === "/api/catalog/mcp") return json({ picks: [{ name: "fetch", blurb: "Reads a page as text.", needs: "uv", command: "uvx mcp-server-fetch", installed: false }], results: [] });
  if (url === "/api/settings") return json({ workspace: "/home/ada/workspace", profile: { name: "Ada", timezone: "UTC", ownerId: "owner_1a2b" }, retention: {}, retentionDefaults: {}, buildModel: null, halted: false, envPath: "/home/ada/.kos/env", envWritable: true, secrets: {}, settings: {}, sitesUrl: null, host: { contained: true, platform: "linux", finder: false, imessage: false } });
  if (url === "/api/secrets/status") return json({ state: locked ? "locked" : "ready", slots: ["passphrase"], scrubbed: 0 });
  if (url === "/api/secrets/unlock") { locked = false; return json({ state: "ready", slots: ["passphrase"], scrubbed: 0 }); }
  if (url === "/api/mcp/pick") { servers.push(server(body.name, { transport: "stdio", command: "uvx mcp-server-fetch", error: "uv is not installed here" })); return json({ added: [body.name] }); }
  if (url === "/api/mcp/add") {
    if (body.token && locked) return json({ error: "The vault is locked. Unlock it to keep the token.", vault: "locked" }, 409);
    servers.push(server(body.name, { command: body.server.url, at: body.server.url, untrusted: body.server.untrusted === true, token: { header: body.header, secret: "mail-token-ab12", own: true }, connected: true, tools: ["a", "b", "c"], offers: [["search_messages", "Finds messages by words, sender or date."], ["read_message", "Reads one message."], ["send_message_to_everyone_in_a_group", "Sends a message to every member of a group."]].map(([name, about]) => ({ name, about, floor: "risky" })) }));
    return json({ added: [body.name], status: {} });
  }
  if (url === "/api/mcp/change") {
    const at = servers.find((s) => s.name === body.name);
    at.untrusted = body.untrusted;
    at.offers = at.offers.map((t) => ({ ...t, floor: body.tools[t.name] ?? t.floor }));
    at.tools = at.offers.filter((t) => t.floor !== "off").map((t) => t.name);
    return json({ name: body.name, connected: true });
  }
  if (url === "/api/mcp/remove") { servers.splice(servers.findIndex((s) => s.name === body.name), 1); return json({ removed: body.name }); }
  return json({});
};
function Where() {
  const [use, setUse] = useState({ ...emptyUse(), mcp: { servers: [{ name: "notes", at: "https://notes.example.com/mcp" }] } });
  window.use = use;
  return h(WhereFields, { kind: "apikey", use, onChange: setUse });
}
if (location.search.includes("where")) createRoot(document.getElementById("root")).render(h(Where));
else createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(SettingsPage, { tab: "extensions", sub: "mcp" }), h(ToastHost))));
`;

describe.skipIf(!CHROME)("MCP servers in Settings, in a real Chrome", () => {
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
  /** The drawn control named by its words, its label or its placeholder; the last one, as a sheet is over the page. */
  const find = (words: string): string => `[...document.querySelectorAll("button, input, textarea, [role=menuitem], label.origin-tick")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && !e.disabled && [e.textContent.trim(), e.getAttribute("aria-label"), document.getElementById(e.getAttribute("aria-labelledby"))?.textContent.trim()].includes(${JSON.stringify(words)}); }).at(-1)`;
  const press = async (words: string): Promise<void> => {
    await until(`!!${find(words)}`, `${words} there to press`);
    const at = await value<{ x: number; y: number }>(`(async () => { const e = ${find(words)}; e.scrollIntoView({ block: "center" }); await new Promise((r) => setTimeout(r, 150)); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    await pause(250);
  };
  /** Opens a server's menu: its ⋯ at a desk, its whole row on a phone. */
  const pressMenu = async (name: string): Promise<void> => {
    const [desk, phone] = [`More for ${name}`, `${name}: actions`];
    await until(`!!(${find(desk)} ?? ${find(phone)})`, `${name}'s menu`);
    await press((await value<boolean>(`!!${find(phone)}`)) ? phone : desk);
  };
  const type = async (words: string, text: string): Promise<void> => {
    await press(words);
    await raw("Input.insertText", { text });
  };
  /** Opens the sheet's Tools row, on `n` tools. */
  const openTools = async (n: number, what = "its sheet"): Promise<void> => {
    const row = `document.querySelector('.drawer [data-value-row="tools"] > button')`;
    await until(`!!${row}`, what);
    expect(await value(`document.querySelector(".mcp-tools")`), "shut until pressed").toBe(null);
    await value(`${row}.click()`);
    await until(`document.querySelector(".mcp-tools")?.children.length === ${n}`, "its tools");
    await pause(600);
  };
  const WORDS = ["Off", "Asks", "Safe"];
  /** Sets one tool by its list, or all of them by the chips over them. */
  const set = async (tool: string, word: number): Promise<void> => {
    if (tool === "All") return value(`document.querySelector('.mcp-all [aria-label="All"]').children[${word}].click()`);
    await value(`document.querySelector('.mcp-tools .sel-button[aria-label=${JSON.stringify(tool)}]').click()`);
    const option = `[...document.querySelectorAll(".kos-leaves:not([data-leaving]) .sel-menu [role=option]")].find((o) => o.textContent === ${JSON.stringify(WORDS[word])})`;
    await until(`!!${option}`, `${WORDS[word]} to choose`);
    await value(`${option}.click()`);
    await until(`!document.querySelector(".sel-menu")`, "the list shut");
  };
  const sent = (url: string): Promise<Record<string, unknown>[]> => value(`window.sent.filter((s) => s.url === ${JSON.stringify(url)}).map((s) => s.body)`);
  const wide = (): Promise<number> => value(`Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll(".drawer-body")].map((e) => e.scrollWidth > e.clientWidth ? 9999 : 0))`);
  const shot = async (name: string): Promise<void> => {
    if (!SHOTS) return;
    for (const theme of ["light", "dark"]) {
      await value(`(document.documentElement.dataset.theme = ${JSON.stringify(theme)}, new Promise((r) => setTimeout(r, 350)))`);
      const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(join(SHOTS, `${name}-${theme}.png`), Buffer.from(data, "base64"));
    }
    await value(`document.documentElement.dataset.theme = "light"`);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone="" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops-page ops-page--list ops-page--split" id="root"></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-mcp-chrome-", args: ["--hide-scrollbars"] });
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

  it("offers a key the servers there are, at the address each has now, and shows one bound to an address since changed", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 380, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?where` });
    await until(`document.body.textContent.includes("MCP notes at notes.example.com/mcp")`, "the binding as it was made");
    await until(`document.querySelectorAll(".origin-tick input").length === 2`, "the servers there are");
    expect(await value(`[...document.querySelectorAll(".origin-tick input")].map((i) => i.checked)`)).toEqual([false, false]);
    expect(await value(`document.body.textContent.includes("can't be sent")`)).toBe(false);
    await shot("where");
    await value(`document.querySelector(".origin-tick input").click()`);
    await until(`window.use.mcp.servers[0].at === "http://192.168.1.20:8931/mcp"`, "the binding made again");
    expect(await value(`window.use.mcp.servers`)).toEqual([{ name: "notes", at: "http://192.168.1.20:8931/mcp" }]);
    await value(`document.querySelector(".origin-tick input").click()`);
    await until(`window.use.mcp === undefined`, "the binding taken off");
    expect(await value(`document.body.textContent.includes("can't be sent")`)).toBe(true);
  }, 60_000);

  it("says on the row that a safe tool changed and that the token goes unencrypted, and All ask covers what is added later", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 380, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?changed` });
    await until(`document.body.textContent.includes("Serving 2 tools · 1 changed · Sent unencrypted")`, "the row's words");
    expect(await value(`/Not connected: not reachable · Next try \\d/.test(document.body.textContent)`)).toBe(true);
    await shot("retry");
    await pressMenu("files");
    await press("Token and tools");
    await openTools(2);
    const chosen = `[...document.querySelectorAll(".mcp-tools > li")].map((l) => l.querySelector(".kos-mono").textContent + (l.querySelector(".tag") ? " " + l.querySelector(".tag").textContent : "") + ": " + l.querySelector(".sel-value").textContent)`;
    expect(await value(chosen)).toEqual(["read_file: Safe", "search_files Changed: Asks"]);
    // The server's own words: plain text, one line until pressed, never a link.
    expect(await value(`document.querySelectorAll(".mcp-tools a").length`)).toBe(0);
    expect(await value(`document.querySelector(".mcp-tools").textContent.includes("<a href=")`)).toBe(true);
    expect(await value(`Math.max(...[...document.querySelectorAll(".mcp-tool-about")].map((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight))))`)).toBe(1);
    await shot("changed");
    await set("All", 1);
    expect(await value(chosen)).toEqual(["read_file: Asks", "search_files: Asks"]);
    await set("search_files", 2);
    await press("Save");
    await until(`window.sent.some((s) => s.url === "/api/mcp/change")`, "the save");
    expect(await sent("/api/mcp/change")).toEqual([{ name: "files", tools: { read_file: "risky", search_files: "safe" }, allAsk: true }]);
  }, 60_000);

  it.each([380, 1280])("at %i, says which tool is new and which off one is not listed now", async (width) => {
    const phone = width < 600;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: phone });
    await raw("Page.navigate", { url: `${base}/?changed=${width}` });
    await until(`document.body.textContent.includes("Serving 2 tools · 1 off · 1 new")`, "the row's words");
    await pressMenu("tasks");
    await press("Token and tools");
    await openTools(3);
    expect(await value(`[...document.querySelectorAll(".mcp-tools > li")].map((l) => [l.querySelector(".kos-mono").textContent, l.querySelector(".tag")?.textContent ?? "", l.querySelector(".sel-value").textContent].join("|"))`)).toEqual(["list_tasks||Safe", "task_remove|New|Asks", "delete_task|Not listed now|Off"]);
    expect(await wide()).toBeLessThanOrEqual(width);
    await shot(`tools-new-${width}`);
  }, 60_000);

  it.each([380, 1280])("at %i, sets a server of 19 tools in a few presses, and its row says how many are off", async (width) => {
    const phone = width < 600;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await raw("Page.navigate", { url: `${base}/?many=${width}` });
    await pressMenu("tracker");
    await press("Token and tools");
    await openTools(19);
    const standing = (word: string): Promise<number> => value(`[...document.querySelectorAll(".mcp-tools .sel-value")].filter((b) => b.textContent === ${JSON.stringify(word)}).length`);
    expect(await standing("Asks")).toBe(19);
    await set("All", 0);
    expect(await standing("Off")).toBe(19);
    for (const tool of ["list_issues", "get_issue", "search_issues"]) await set(tool, 2);
    for (const tool of ["create_issue", "add_comment", "get_project", "invite_member_to_the_whole_organization"]) await set(tool, 1);
    expect([await standing("Off"), await standing("Asks"), await standing("Safe")]).toEqual([12, 4, 3]);
    expect(await value(`new Set([...document.querySelectorAll(".mcp-tools .sel-value")].map((c) => Math.round(c.getBoundingClientRect().left))).size`), "one column").toBe(1);
    expect(await wide()).toBeLessThanOrEqual(width);
    if (phone) expect(await value<number>(`Math.min(...[...document.querySelectorAll(".mcp-tools > li")].map((l) => l.getBoundingClientRect().height))`)).toBeGreaterThanOrEqual(44);
    await shot(`tools-19-${width}-top`);
    await value(`document.querySelector(".mcp-tools").lastElementChild.scrollIntoView({ block: "end" })`);
    await pause(200);
    await shot(`tools-19-${width}-end`);
    await press("Save");
    await until(`document.body.textContent.includes("Serving 7 tools · 12 off")`, "the row's words");
    await until(`!document.querySelector(".drawer-backdrop")`, "the sheet's close");
    await pause(300);
    await shot(`tools-19-${width}-row`);
  }, 60_000);

  it.each([380, 1280])("at %i, starts over a server that named too many tools to keep track of", async (width) => {
    const phone = width < 600;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await raw("Page.navigate", { url: `${base}/?full=${width}` });
    await pressMenu("index");
    await press("Token and tools");
    await value(`document.querySelector('.drawer [data-value-row="tools"] > button').click()`);
    await until(`!!document.querySelector(".mcp-tools")`, "its tools");
    await pause(600);
    await shot(`full-${width}`);
    await press("Start over");
    expect(await wide()).toBeLessThanOrEqual(width);
    await shot(`full-${width}-over`);
    await press("Save");
    await until(`!document.querySelector(".drawer-backdrop")`, "the sheet's close");
    expect((await sent("/api/mcp/change")).at(-1)).toMatchObject({ name: "index", over: true });
  }, 60_000);

  it("adds a pick, and says why it does not run where its runtime is missing", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 380, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: true });
    await raw("Page.navigate", { url: `${base}/?pick` });
    await until(`!!document.querySelector(".ext-pick button")`, "the picks");
    await shot("picks");
    await value(`document.querySelector(".ext-pick button").click()`);
    await until(`document.querySelector(".drawer")?.textContent.includes("Not connected: uv is not installed here")`, "its sheet, with the reason");
    // Still while it is pressed: it slides in.
    await pause(400);
    // Nothing was changed: there is no foot, and the × shuts it.
    expect(await value(`document.querySelector(".drawer .sheet-foot")`)).toBe(null);
    await press("Close");
    await until(`!document.querySelector(".drawer-backdrop")`, "the sheet's close");
    expect(await value(`[...document.querySelectorAll(".setting-row")].some((r) => r.textContent.includes("fetch") && r.textContent.includes("uv is not installed here"))`)).toBe(true);
    await shot("missing");
  }, 60_000);

  it.each([380, 1280])("at %i, adds a server with its token once the vault is opened, sets its tools, and removes both", async (width) => {
    const phone = width < 600;
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: SHOTS ? 2 : 1, mobile: phone });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await raw("Page.navigate", { url: `${base}/?w=${width}` });
    await until(`document.body.textContent.includes("Not connected: 401, needs a token")`, "why it is not connected");
    await shot(`${width}-row`);
    await press("By hand");
    await type("Name", "mail");
    const outside = `document.querySelector(".mcp-form [role=switch]").getAttribute("aria-checked")`;
    expect(await value(outside), "a command is the owner's own").toBe("false");
    await type("Command or URL", "http://10.0.0.5:9000/mcp");
    expect(await value(outside), "an address is somebody else's").toBe("true");
    await until(`document.querySelector(".mcp-form").textContent.includes("Sent unencrypted")`, "the word on plain http");
    await press("Command or URL");
    await value(`document.activeElement.select()`);
    await raw("Input.insertText", { text: "http://127.0.0.1:9000/mcp" });
    expect(await value(`document.querySelector(".mcp-form").textContent.includes("Sent unencrypted")`)).toBe(false);
    await type("Token (optional)", TOKEN);
    const masked = `getComputedStyle(document.querySelector('.mcp-form input[name="token"]')).webkitTextSecurity`;
    await press("Show Token (optional)");
    expect(await value(masked)).toBe("none");
    await shot(`${width}-shown`);
    await press("Hide Token (optional)");
    expect(await value(masked)).toBe("disc");
    await shot(`${width}-form`);
    expect(await wide()).toBeLessThanOrEqual(width);
    await press("Add");
    await until(`!!document.querySelector(".vault-gate [data-secret]")`, "the vault's own form");
    await shot(`${width}-locked`);
    expect(await value(`document.activeElement === document.querySelector(".vault-gate [data-secret]")`)).toBe(true);
    const at = await value<Record<"gate" | "field" | "unlock" | "add", { top: number; bottom: number }>>(`(() => { const box = (e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; }; const gate = document.querySelector(".vault-gate"); return { gate: box(gate), field: box(gate.querySelector("[data-secret]")), unlock: box(gate.querySelector("[type=submit]")), add: box(document.querySelector(".mcp-form-acts .btn--primary")) }; })()`);
    expect(at.unlock, "Unlock is as tall as its field").toEqual(at.field);
    expect(at.gate.bottom, "over the button pressed").toBeLessThanOrEqual(at.add.top);
    expect(at.gate.top >= 48 && at.add.bottom <= 860, "all of it in view").toBe(true);
    // An address corrected while it waits: the waiting add is put away, its token never sent to the old one.
    const before = (await sent("/api/mcp/add")).length;
    await type("Command or URL", "http://127.0.0.1:9000/mcp?k=1");
    await until(`!document.querySelector(".vault-gate") && document.querySelector(".mcp-form").parentElement.textContent.includes("Changed. Press Add again.")`, "the waiting add put away");
    await shot(`${width}-dropped`);
    expect((await sent("/api/mcp/add")).length, "nothing sent by an edit").toBe(before);
    await press("Command or URL");
    await value(`document.activeElement.select()`);
    await raw("Input.insertText", { text: "http://127.0.0.1:9000/mcp" });
    await press("Add");
    await until(`!!document.querySelector(".vault-gate [data-secret]")`, "the vault's own form again");
    await raw("Input.insertText", { text: "a made up passphrase" });
    await press("Unlock");
    // Nothing more is pressed: the new server's sheet opens by itself, its tools there to mark.
    await openTools(3, "the new server's sheet");
    const tries = await sent("/api/mcp/add");
    expect(tries).toHaveLength(3);
    expect(tries[2]).toEqual({ name: "mail", server: { url: "http://127.0.0.1:9000/mcp", untrusted: true }, token: TOKEN, header: "Authorization" });
    expect(await value(`document.documentElement.outerHTML.includes(${JSON.stringify(TOKEN)}) || [...document.querySelectorAll("input")].some((i) => i.value.includes(${JSON.stringify(TOKEN)}))`)).toBe(false);

    // Every tool asks until it is said to be safe.
    expect(await value(`[...document.querySelectorAll(".mcp-tools .sel-value")].map((b) => b.textContent)`)).toEqual(["Asks", "Asks", "Asks"]);
    await set("search_messages", 2);
    const covered = `(() => { const r = document.querySelector(".drawer").getBoundingClientRect(); const bar = document.querySelector(".page-bar").getBoundingClientRect(); const over = (x, y) => !!document.elementFromPoint(x, y)?.closest(".drawer-backdrop"); return over(r.left + 40, r.top + 20) && over(bar.left + 20, bar.top + 20); })()`;
    expect(await value(covered), "the sheet and its dim lie over the page's bar").toBe(true);
    await shot(`${width}-sheet`);
    expect(await wide()).toBeLessThanOrEqual(width);
    if (phone) expect(await value<number>(`Math.min(...[...document.querySelectorAll(".mcp-tools > li")].map((l) => l.getBoundingClientRect().height))`)).toBeGreaterThanOrEqual(44);
    await press("Save");
    await until(`!document.querySelector(".drawer-backdrop")`, "the sheet's close");
    expect(await sent("/api/mcp/change")).toEqual([{ name: "mail", tools: { search_messages: "safe" } }]);

    await pressMenu("mail");
    await press("Remove…");
    await press("Delete its token too");
    await shot(`${width}-remove`);
    await press("Remove mail");
    await until(`window.sent.some((s) => s.url === "/api/mcp/remove")`, "the removal");
    expect(await sent("/api/mcp/remove")).toEqual([{ name: "mail", secret: true }]);
  }, 60_000);
});
