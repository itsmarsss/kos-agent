import { readFileSync } from "node:fs";
import { join } from "node:path";

import { chromePage } from "./chromepage.js";

/**
 * What the suites of the message box on the dashboard share: its page over
 * made-up answers, with a recognizer and a microphone played in it, and an
 * owner's keys, mouse and finger on the box.
 */

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.posted = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  if (init?.method === "POST") window.posted.push([url.pathname, JSON.parse(init.body ?? "{}")]);
  while (window.HOLD && url.pathname === window.HOLD) await new Promise((r) => setTimeout(r, 30));
  // A chat of its own, whose replies come: it is working for as long as they take.
  if (window.CHAT && url.pathname === "/api/message") {
    const { events, chat } = window.CHAT;
    const said = (role, text) => (events.push({ kind: "message", role, text, at: Date.now() }), (chat.updatedAt = Date.now()));
    said("you", JSON.parse(init.body).text);
    chat.activity = "working";
    await new Promise((r) => setTimeout(r, 600));
    said("kos", "The first outline opens with the question and then answers it, so a reader knows where they are going. ".repeat(2));
    chat.activity = "idle";
  }
  const body = key in answers ? answers[key] : url.pathname === "/api/message" ? { reply: "Yes." } : url.pathname === "/api/conversations/stop" ? { stopping: true } : byPath[url.pathname];
  if (body === undefined && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  return new Response(JSON.stringify(body ?? {}), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
// A recognizer and a microphone played here: the test says what it hears.
window.speech = [];
window.webkitSpeechRecognition = class { constructor() { window.speech.push(this); } start() {} stop() { this.onend?.(); } abort() {} };
window.hears = (words) => window.speech.at(-1).onresult({ results: [[{ transcript: words }]] });
navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
const query = navigator.permissions.query.bind(navigator.permissions);
navigator.permissions.query = (d) => (d.name === "microphone" ? Promise.resolve({ state: "granted" }) : query(d));
if (!new URLSearchParams(location.search).has("asks")) localStorage.setItem("kos.voice.leaves", "yes");
else localStorage.removeItem("kos.voice.leaves");
startHistory();
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

const HOUR = 3_600_000;

/** Phonetaps' answers with one long chat, in Auto for as long as asked. */
function answers(auto: string | null): Record<string, unknown> {
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
  const chats = base["/api/conversations"] as Array<Record<string, unknown>>;
  const at = Date.now();
  const events = Array.from({ length: 24 }, (_, i) => ({ kind: "message", role: i % 2 ? "kos" : "you", text: i % 2 ? "The two outlines agree on the order and differ in the third part. ".repeat(4) : `Question ${i}`, at: at - (24 - i) * 60_000 }));
  const mode = auto === null ? {} : { mode: { mode: "auto", ...(auto === "task" ? { until: "task" } : auto ? { until: at + Number(auto) * HOUR } : {}) } };
  return {
    ...base,
    "/api/conversations": chats.map((c) => (c["id"] === "primary:owner" ? { ...c, title: "Outlines", ...mode } : c)),
    "/api/conversations/primary%3Aowner/messages?last=200": { id: "primary:owner", messages: [], events, earlier: 0, ownerAbove: 0, pending: [] },
  };
}

/** Longer than the thread is wide, and not folded. */
export const LONG = "Which one would you keep? I pour a whole pot in the morning and carry it up two flights, so it has to stay hot, stand steady on a wet tray and go in the dishwasher with the rest, and the handle has to take all four fingers.";

/** A short chat whose last turn changed a file, a message with a file in it and, `waits`, one that waits behind the turn that runs, `theirs` a guest's; `long`, the last of the owner's is, `files`, it is a file alone. */
function menusChat(kind: string | null): Record<string, unknown> {
  const at = Date.UTC(2026, 11, 14, 14, 0);
  const said = (role: string, minutes: number, text: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: "message", role, text, at: at + minutes * 60_000, ...more });
  const events = [
    said("you", 0, "Compare these two mugs", { attachments: [{ name: "mugs.pdf" }] }),
    said("kos", 1, "The taller one holds **12 oz** and is dishwasher safe. The short one is lighter, and stacks.\n\n- Tall: $18, ships Monday\n- Short: $14, ships Friday"),
    said("you", 3, "Put the short one in the gift list, and say why in a line."),
    said("kos", 4, "Done. The list has it now, with \u201clight, and it stacks\u201d beside it."),
    kind === "files" ? said("you", 6, "", { attachments: [{ name: "tray.pdf" }] }) : said("you", 6, kind === "long" ? LONG : "Which one would you keep?"),
    said("kos", 7, "The tall one. It is the only one of the two that takes a full pour, and the handle clears the cup."),
  ];
  return { id: "primary:owner", messages: [], events, earlier: 0, ownerAbove: 0, pending: kind === "waits" ? [{ id: 7, text: "And does it come in green?", attachments: [], own: true, mid: "q7" }] : kind === "theirs" ? [{ id: 8, text: "Could you order two of the tall ones?", attachments: [], origin: { via: "discord", room: { kind: "channel", name: "kitchen" }, from: { kind: "guest", name: "Robin" } } }] : [] };
}

export const FIELD = "document.querySelector('.chats-composer textarea')";
export const MAIN = ".composer-right > .send[data-main]";
export const CHIP = ".composer-left > .composer-chip";
export const SHELL = "document.querySelector('.composer-shell').getBoundingClientRect()";

export const page = chromePage({
  prefix: "kos-messagebox-chrome-",
  entry: ENTRY,
  root: (at) => `style="font-size:${at.searchParams.get("text") ?? "100"}%"`,
  head: (at) =>
    `<script>window.ANSWERS = ${JSON.stringify(answers(at.searchParams.get("auto")))};${at.searchParams.has("empty") ? `(() => { const key = "/api/conversations/primary%3Aowner/messages?last=200", events = []; window.ANSWERS[key] = { ...window.ANSWERS[key], events }; window.CHAT = { events, chat: window.ANSWERS["/api/conversations"].find((c) => c.id === "primary:owner") }; })()` : ""}${
      at.searchParams.has("menus") ? `Object.assign(window.ANSWERS, { "/api/conversations/primary%3Aowner/messages?last=200": ${JSON.stringify(menusChat(at.searchParams.get("menus")))}, "/api/conversations/rewind": { conversationId: "primary:owner" }, "/api/undo/turns?conversationId=primary%3Aowner": { turns: [{ turn: "t2", first: Date.UTC(2026, 11, 14, 14, 3, 30), last: Date.UTC(2026, 11, 14, 14, 3, 40), changes: 1, outside: 0, undone: false }] }, "/api/pending/drop": { pending: [] }, "/api/pending/take": { text: "And does it come in green?", quote: { text: "a full pour", from: "KOS" }, attachments: [], pending: [] } });${["waits", "theirs"].includes(at.searchParams.get("menus") ?? "") ? `window.ANSWERS["/api/conversations"].find((c) => c.id === "primary:owner").activity = "working";` : ""}` : ""
    }</script>`,
  // The bars of what it hears follow the voice for as long as it listens.
  time: { alive: ".listening-bars" },
  // A mouse, which a Linux machine without one does not say it has; `open` makes it a finger.
  args: ["--hide-scrollbars", "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"],
});
const { raw, value, pass } = page;

/** Until an expression is true in the page; else where the box and the focus are, said. */
export const until = (expression: string): Promise<void> =>
  page.until(expression).catch(async (err: unknown) => {
    throw new Error(`${String(err)} (box: ${await value<string>("document.querySelector('.composer-shell')?.innerText + ' | ' + document.activeElement?.outerHTML.slice(0, 160)").catch(() => "")})`);
  });
let finger = false;
export const open = async (width: number, { auto, height = 720, text = 100, touch = width <= 640, also = "" }: { auto?: string; height?: number; text?: number; touch?: boolean; also?: string } = {}): Promise<void> => {
  finger = touch;
  await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
  await raw("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: touch ? "coarse" : "fine" }, { name: "hover", value: touch ? "none" : "hover" }] });
  await raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}${auto === undefined ? "" : `&auto=${auto}`}&text=${text}${also}#/chats/primary%3Aowner` });
  await until(`(!!window.CHAT || !!document.querySelector('.chats-thread .turn')) && !!${FIELD} && !!document.querySelector('${MAIN}')`);
  // A control that has just come takes no press for half a second.
  await pass(700);
};
/** A press on the middle of what the selector finds, by the mouse or the finger. */
export const press = async (selector: string): Promise<void> => {
  const at = await value<{ x: number; y: number } | null>(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
  if (!at) throw new Error(`nothing to press: ${selector}`);
  if (finger) {
    await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await raw("Input.dispatchMouseEvent", { type, ...at, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
};
export const named = (label: string): string => `.composer-shell button[aria-label="${label}"]`;
export const key = async (k: string, { code = k, vk = 0, meta = false }: { code?: string; vk?: number; meta?: boolean } = {}): Promise<void> => {
  const text = k.length === 1 && !meta ? { text: k } : {};
  await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: meta ? (process.platform === "darwin" ? 4 : 2) : 0, ...text });
  await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
export const types = async (words: string): Promise<void> => {
  for (const letter of words) await key(letter);
};
export const focused = (): Promise<string> => value(`document.activeElement === ${FIELD} ? "field" : document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName`);
export const text = (): Promise<string> => value(`${FIELD}.value`);
export const main = (): Promise<string> => value(`document.querySelector('${MAIN}').dataset.main`);
export const hears = (words: string): Promise<unknown> => value(`(hears(${JSON.stringify(words)}), true)`);
