import { readFileSync } from "node:fs";
import { join } from "node:path";

import { chromePage, type ChromePage } from "../chromepage.js";

/** The dashboard as main.tsx draws it, and what no page of the made-up host opens, shown over it by name. */
const ENTRY = `
import { createElement as h, Fragment, useRef } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, LazyMotion, domMax } from "motion/react";
import { startTopStrip } from "@kos/kit";
import { App } from "./App.js";
import { AudienceWindow } from "./AudienceWindow.js";
import { DeckPresenter } from "./DeckPresenter.js";
import { startHistory } from "./navhistory.js";
import { applyTheme } from "./theme.js";
import { RecallPanel } from "./TurnRecall.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
const theme = new URLSearchParams(location.search).get("theme");
localStorage.setItem("kos.theme", theme);
const answers = window.ANSWERS;
Object.assign(answers["/api/status"], { theme, drawn: theme });
// What waits to be asked has a picture, in the chat and in the inbox.
const asks = answers["/api/inbox"].approvals;
for (const ask of asks) ask.picture = true;
answers["/api/approvals"] = asks;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  const body = url.pathname === "/api/settings/theme" ? { theme } : key in answers ? answers[key] : byPath[url.pathname];
  return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
applyTheme(theme);
startTopStrip();
startHistory();
const drawn = (el) => h(LazyMotion, { features: domMax, strict: true }, el);
createRoot(document.getElementById("root")).render(drawn(h(App)));

const deck = { id: "pitch", title: "Garden pitch", kind: "deck", html: "<main data-deck><section><h1>Garden</h1></section><section><h1>Beds</h1></section><section><h1>Tools</h1></section></main>" };
const record = { id: "pitch", projectSlug: null, title: "Garden pitch", path: "", updatedAt: 1, kind: "html", artifactKind: "deck" };
function Recall() {
  const anchor = useRef(null);
  return h(Fragment, null, h("i", { ref: anchor }), h(RecallPanel, { recalled: { at: 1, projectSlug: null, facts: [{ id: 1, key: "timezone", value: "UTC", scope: "global", pinned: false, trust: "owner" }], events: [] }, counts: "1 claim", anchor, onClose: hide, onLeave: hide }));
}
const over = {
  presenter: (on) => on && h(DeckPresenter, { record, page: deck, start: 0, count: 3, session: "0123456789abcdef01234567", audience: null, onEnd: hide }),
  audience: (on) => on && h(AudienceWindow, { id: "pitch", session: "0123456789abcdef01234567" }),
  recall: (on) => h(AnimatePresence, null, on && h(Recall, { key: "recall" })),
};
const box = document.createElement("div");
document.body.append(box);
const above = createRoot(box);
let shownNow = "presenter";
window.show = (name) => above.render(drawn(over[(shownNow = name)](true)));
const hide = (window.hide = () => above.render(drawn(over[shownNow](false))));

window.strip = () => document.querySelector('meta[name="theme-color"]').content;
/** The colours of a screenshot at the window's middle, down its top strip. */
window.pixels = async (png, ys) => {
  const image = await createImageBitmap(await (await window.realFetch("data:image/png;base64," + png)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
  canvas.drawImage(image, 0, 0);
  return ys.map((y) => [...canvas.getImageData(Math.floor(image.width / 2), y, 1, 1).data].slice(0, 3));
};
`;

const here = import.meta.dirname;
const read = (path: string): object => JSON.parse(readFileSync(join(here, path), "utf8")) as object;
const answers = JSON.stringify({ ...read("../phonetaps.fixture.json"), ...read("answers.json") });
export const overPage = (prefix: string): ChromePage => chromePage({
  prefix,
  entry: ENTRY,
  head: () => `<meta name="theme-color" content="#0c0e12"><script>window.realFetch = window.fetch.bind(window); window.ANSWERS = ${answers};</script>`,
  time: { at: "2026-12-16T12:00:00Z" },
  args: ["--window-size=900,900", "--hide-scrollbars"],
});

export const button = (words: string): string => `[...document.querySelectorAll("button, [role=button]")].find((b) => b.offsetWidth > 0 && (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(words)})`;
export const press = (el: string): string => `${el}.click()`;
export const back = "history.back()";
export const CLOSE = `[...document.querySelectorAll('button[aria-label^="Close"]')].at(-1)`;
