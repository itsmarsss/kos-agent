import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CHROME, chromePage, pause } from "./chromepage.js";

/**
 * The pull back to the page before (pagepull.ts), on pages made for it, in a
 * real Chrome: what the copy under the finger may hold, and a page with a
 * word to say before it goes. The dashboard's own pages are
 * backtosender.chrome.test.ts's.
 */

const ENTRY = `
import { createElement as h, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { Field, OriginList, PageBar, PageBarShell, PassphraseField, SearchField, SecretField, SHOWN_ONCE } from "@kos/kit";
import { HighlightedInput } from "./HighlightedInput.js";
import { goBack, goTo, startHistory } from "./navhistory.js";
import { usePagePull, useSender } from "./pagepull.js";
import kitCss from "@kos/kit/kit.css";
import appCss from "./styles.css";
document.head.append(Object.assign(document.createElement("style"), { textContent: kitCss + appCss }));
function Fields() {
  const [words, setWords] = useState("");
  const [search, setSearch] = useState("");
  const box = useRef(null);
  return h("div", null,
    h(SearchField, { value: search, onChange: setSearch, noun: "things" }),
    ...["text", "email", "url", "tel", "number", "date"].map((type) => h(Field, { key: type, label: type }, h(Held, { type }))),
    h("textarea", { defaultValue: "" }),
    h("div", { contentEditable: true, suppressContentEditableWarning: true }),
    h(OriginList, { label: "Sites", mode: "origin", value: [], onChange: () => undefined }),
    h(HighlightedInput, { value: words, textareaRef: box }, h("textarea", { ref: box, value: words, onChange: (e) => setWords(e.target.value) })),
  );
}
function Held({ type }) {
  const [v, setV] = useState("");
  return h("input", { className: "kos-input", type, value: v, onChange: (e) => setV(e.target.value) });
}
const SECRETS = {
  masked: () => h(SecretField, { label: "Token", name: "v" }),
  plain: () => h(SecretField, { label: "Token", name: "v", plain: true }),
  long: () => h(SecretField, { label: "Token", name: "v", multiline: true }),
  passphrase: () => h(PassphraseField, { account: "made-up" }),
  password: () => h("input", { type: "password" }),
  code: () => h("input", { autoComplete: "one-time-code" }),
  shown: () => h("code", { ...SHOWN_ONCE }, "typed-9"),
};
function Page({ at }) {
  const [, name, kind] = at.split("/");
  const back = { label: "Back", onBack: () => goBack("#/start") };
  // Its answer is the test's: window.answer(true or false).
  const leave = (go) => new Promise((r) => { window.asked = (window.asked ?? 0) + 1; window.answer = r; }).then((ok) => { if (ok) go(); return ok; });
  return h("div", { className: "ops-page", key: at },
    h(PageBar, { title: name, back: name === "guarded" ? { ...back, leave } : back, ...(name === "fields" ? { onRename: () => undefined } : {}) }),
    name === "fields" ? h(Fields) : name === "secret" ? SECRETS[kind]() : h("p", null, "Words of the page."));
}
function App() {
  const at = useSyncExternalStore((f) => (addEventListener("hashchange", f), () => removeEventListener("hashchange", f)), () => location.hash);
  const home = useRef(null), press = useRef([]);
  const from = useSender();
  usePagePull({ home, phone: true, press, name: "the page before" });
  return h(PageBarShell.Provider, { value: { press, ...(from ? { sender: { label: "Back", onBack: () => goBack("#/start"), always: true } } : {}) } },
    h("div", null, h("main", { className: "ops", ref: home }, h(Page, { at }))));
}
window.goTo = goTo;
startHistory();
createRoot(document.getElementById("root")).render(h(App));
`;

const page = chromePage({ prefix: "kos-pagepull-chrome-", entry: ENTRY, head: () => "" });
const { raw, value, until } = page;
const finger = (type: "touchStart" | "touchMove" | "touchEnd", x?: number): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 400 }] });
const pull = async (): Promise<void> => {
  await finger("touchStart", 6);
  for (let x = 20; x <= 260; x += 40) {
    await finger("touchMove", x);
    await pause(16);
  }
};
const link = async (to: string): Promise<void> => {
  await value(`(window.goTo(${JSON.stringify(to)}), true)`);
  await until(`document.querySelector(".ops-page .page-bar-title-text")?.textContent === ${JSON.stringify(to.split("/")[1])}`);
  await pause(80);
};
/** Types `typed-<n>` (or what its kind takes) into every field on the page. */
const typeAll = (): Promise<number> =>
  value(`(() => {
    const fields = [...document.querySelectorAll(".ops-page :is(input, textarea, [contenteditable])")].filter((e) => !e.readOnly);
    fields.forEach((e, n) => {
      if (e.isContentEditable) return void (e.textContent = "typed-" + n);
      const words = e.type === "number" ? "73519" : e.type === "date" ? "2031-07-19" : "typed-" + n;
      Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set.call(e, words);
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return fields.length;
  })()`);
/** What the copy under the finger holds: whether there is one, and any typed word in its markup, its fields or its words. */
const under = (): Promise<{ copy: boolean; words: string[] }> =>
  value(`(() => {
    const u = document.querySelector(".page-under");
    const all = [u.outerHTML, u.textContent, ...[...u.querySelectorAll("*")].flatMap((e) => [e.value, e.defaultValue])].join(" ");
    return { copy: !!u.querySelector(".ops-page"), words: [...new Set(all.match(/typed-\\d+|73519|2031-07-19/g) ?? [])] };
  })()`);
const x = (): Promise<number> => value(`Math.round(document.querySelector("main").getBoundingClientRect().left)`);

describe.skipIf(!CHROME)("the pull back to the page before, in a real Chrome", () => {
  beforeAll(async () => {
    await page.start();
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }, 90_000);
  beforeEach(async () => {
    await raw("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] }).catch(() => undefined);
    await raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}#/start` });
    await until(`!!document.querySelector(".ops-page .page-bar")`);
  });
  afterAll(() => page.stop());

  it("carries nothing typed into any kind of field", async () => {
    await link("#/fields");
    // The title being renamed is a field as well.
    await value(`(document.querySelector(".page-bar-title-btn, .page-bar-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true)`);
    await until(`!!document.querySelector(".page-bar-rename")`);
    expect(await typeAll()).toBe(12);
    await pause(50);
    expect(await value(`document.querySelector(".hl-mirror").textContent`)).toContain("typed-");
    await link("#/next");
    await pull();
    expect(await under()).toEqual({ copy: true, words: [] });
  }, 60_000);

  it.each(["masked", "plain", "long", "passphrase", "password", "code", "shown"])("takes no copy of a page with a secret on it: %s", async (kind) => {
    await link(`#/secret/${kind}`);
    if (kind !== "shown") expect(await typeAll()).toBeGreaterThan(0);
    // Its eye open: the words as they are.
    await value(`(document.querySelector(".ops-page button[aria-label^='Show']")?.click(), true)`);
    await pause(50);
    await link("#/next");
    await pull();
    expect(await under()).toEqual({ copy: false, words: [] });
  }, 60_000);

  it("waits for a page that saves first, back where it lay, then goes with the page before under it", async () => {
    await link("#/guarded");
    await pull();
    await finger("touchEnd");
    await until(`window.asked === 1`);
    await pause(1000);
    expect([await value("location.hash"), await x()]).toEqual(["#/guarded", 0]);
    await value(`(window.bare = [], (function look() { if (location.hash === "#/start") window.bare.push(!!document.querySelector(".page-under")); requestAnimationFrame(look); })(), window.answer(true), true)`);
    await until(`location.hash === "#/start" && !document.querySelector(".page-under, .is-pulled")`);
    expect(await value(`window.bare[0]`)).toBe(true);
    expect(await value(`window.asked`)).toBe(1);
  }, 60_000);

  it.each(["the pull", "the bar"])("does nothing on a late yes once another page is shown, asked by %s", async (by) => {
    await link("#/guarded");
    if (by === "the pull") {
      await pull();
      await finger("touchEnd");
    } else await value(`(document.querySelector(".page-bar-back").click(), true)`);
    await until(`window.asked === 1`);
    await pause(700);
    await link("#/next");
    await value(`(window.answer(true), true)`);
    await pause(900);
    expect([await value("location.hash"), await x(), await value(`!!document.querySelector(".page-under, .is-pulled")`)]).toEqual(["#/next", 0, false]);
    // And the pull is the new page's.
    await pull();
    await finger("touchEnd");
    await until(`location.hash === "#/guarded"`);
  }, 60_000);

  it("stays on a page whose owner stays, whenever that is said, and asks again the next time", async () => {
    await link("#/guarded");
    for (const [n, wait] of [[1, 0], [2, 1000]] as const) {
      await pull();
      await finger("touchEnd");
      await until(`window.asked === ${n}`);
      await pause(wait);
      await value(`(window.answer(false), true)`);
      await until(`!document.querySelector(".page-under, .is-pulled")`);
      await pause(400);
      expect([await value("location.hash"), await x()]).toEqual(["#/guarded", 0]);
    }
  }, 60_000);
});
