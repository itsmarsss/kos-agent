import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";
import { FREE_FRAMES, pageTime } from "./chrometime.js";

/**
 * The one message box in a real Chrome, under the dashboard's sheets and
 * under KOS for Chrome's: every state at a phone's, a side panel's, a
 * tablet's and a desk's width, in both themes, with a long model's name and
 * with larger text. In each its controls stand on one row in the table's
 * order, equal gaps apart, whole and inside the box; under a finger each
 * takes a press 44 high and wide, and no two share one. Skipped without
 * Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** How often a wait looks whether it is over. */
const LOOK_MS = 10;

/** How the box is drawn on every surface, KOS for Mac's and iPhone's too. */
const LOOK = (JSON.parse(readFileSync(join(import.meta.dirname, "../../shared/fixtures/composer.json"), "utf8")) as { look: Look }).look;
interface Size {
  height: number;
  round: number;
  chip: number;
  gap: number;
  words: number;
}
interface Look extends Record<"stop" | "plus" | "cross" | "arrow" | "microphone" | "line" | "menuChip", number> {
  chevron: { desk: number; phone: number };
  desk: Size;
  phone: Size & { radius: number };
  focus: { ring: number; share: number };
}

const LONG = "Sonnet 5 Preview with 1M context";

const ENTRY = `
import { createElement as h, useRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { DeskMenus, MessageBox, useAutoGrow } from "@kos/kit";
import { HighlightedInput } from "./HighlightedInput.js";
const none = () => undefined;
function Box({ dash, text, words, working, mic, hearing, auto, model, oneLine, models = 0, usable = true, note }) {
  const ref = useRef(null);
  useAutoGrow(ref, text, 12, hearing);
  const area = (hint) => h("textarea", { ref, rows: 1, value: text, onChange: none, className: dash ? "hl-area" : undefined, placeholder: hint });
  return h("div", { className: dash ? "chats-composer composer" : "composer" }, h(MessageBox, {
    hints: ["Message KOS"], words, working, usable, sendable: text !== "", oneLine, onStop: none, onSend: none, onMode: none, over: note && h("p", { className: "voice-note" }, h("span", null, note)), plus: [{ label: "Commands", act: none }],
    mode: auto ? { mode: "auto", until: Date.now() + 27_630_000 } : { mode: "ask" },
    model: { name: model, brief: model.replace(/ with.*/, ""), choices: models ? [{ label: "Model", value: "1", onChange: none, options: Array.from({ length: models }, (_, i) => ({ value: String(i), label: "Model " + i })) }, { label: "Thinking", short: true, value: "", onChange: none, options: [{ value: "", label: "Usual" }] }] : [] },
    voice: { mic, on: mic !== "muted", end: none, take: none, sendable: Boolean(hearing), start: none, send: none, cancel: none, more: none, moreEnded: none, handsFree: { on: none, mute: none, unmute: none }, ...(hearing === undefined ? {} : { hearing: { before: "", words: hearing, waiting: "Listening…" } }) },
  }, (hint) => (dash ? h(HighlightedInput, { value: text, textareaRef: ref }, area(hint)) : area(hint))));
}
const root = createRoot(document.getElementById("root"));
let turn = 0;
window.draw = (state) => flushSync(() => root.render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "always" }, h(DeskMenus.Provider, { value: !state.dash }, h(Box, { key: ++turn, ...state }))))));
`;

/** What stands in the box, each control by its name, where it is drawn and whether a press 44 wide and high round it is its own. */
const MEASURE = `(() => {
  const box = document.querySelector(".composer-shell").getBoundingClientRect();
  const main = document.querySelector(".composer-right > .send[data-main]");
  // How far from its middle each way a press still lands on it, a pixel at a time.
  const reach = (el, dx, dy) => {
    const r = el.getBoundingClientRect();
    for (let i = 1; ; i++) if (!el.contains(document.elementFromPoint(r.x + r.width / 2 + dx * i, r.y + r.height / 2 + dy * i))) return i;
  };
  const own = (el) => reach(el, 1, 0) + reach(el, -1, 0) >= 44 && reach(el, 0, 1) + reach(el, 0, -1) >= 44;
  const row = [...document.querySelectorAll(".composer-left > :not(.composer-probe), .composer-right > *")].map((el) => {
    const r = el.getBoundingClientRect();
    const button = el.matches("button") ? el : el.querySelector("button");
    return { name: button?.getAttribute("aria-label") ?? el.className, left: r.left, right: r.right, middle: r.y + r.height / 2, whole: r.width < 3 || [...el.children].every((c) => c.getBoundingClientRect().left >= r.left - 1 && c.getBoundingClientRect().right <= r.right + 1), own: !button || own(button), end: !!el.closest(".composer-right") };
  });
  const field = document.querySelector(".composer-field").getBoundingClientRect();
  const colour = getComputedStyle(document.querySelector(".composer-shell")).backgroundColor;
  return {
    names: row.map((c) => c.name),
    rows: new Set(row.map((c) => Math.round(c.middle))).size,
    gaps: [false, true].flatMap((end) => row.filter((c) => c.end === end).map((c, i, all) => (i ? Math.round(c.left - all[i - 1].right) : null)).filter((g) => g !== null)),
    apart: Math.round(row.find((c) => c.end).left - row.filter((c) => !c.end).at(-1).right),
    cut: row.filter((c) => !c.whole || c.left < box.left || c.right > box.right).map((c) => c.name),
    missed: row.filter((c) => !c.own).map((c) => c.name),
    chip: document.querySelector(".composer-left > .composer-chip")?.textContent ?? null,
    mainEnd: Math.round(box.right - main.getBoundingClientRect().right),
    field: Math.round(field.width) >= 44 && field.left >= box.left && field.right <= box.right,
    page: document.documentElement.scrollWidth <= innerWidth,
    colour,
  };
})()`;

interface Drawn {
  names: string[];
  rows: number;
  gaps: number[];
  apart: number;
  cut: string[];
  missed: string[];
  chip: string | null;
  mainEnd: number;
  field: boolean;
  page: boolean;
  colour: string;
}

const TYPED = "Compare the two outlines and say which one reads better";
const HEARD = "book the lab for Thursday and tell the group";
const STATES = {
  empty: {},
  typed: { text: TYPED, words: "typed" },
  "heard, kept": { text: HEARD, words: "heard" },
  working: { working: true },
  "working and typed": { working: true, text: TYPED, words: "typed" },
  dictating: { mic: "dictating", hearing: "" },
  "dictating while working": { mic: "dictating", hearing: HEARD, working: true },
  "hands-free": { mic: "handsfree" },
  "hands-free, typed, working": { mic: "handsfree", text: TYPED, words: "typed", working: true },
  muted: { mic: "muted", working: true },
} as const;

describe.skipIf(!CHROME)("the message box in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome | undefined;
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
  /** At least `ms` of the page's own time gone by, and the page at rest after it. */
  const pass = (ms: number): Promise<void> => value(`window.__pass(${ms})`);
  const show = async (surface: "dash" | "chrome", width: number, finger: boolean, theme = "dark", zoom = 100): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: finger });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: finger, maxTouchPoints: finger ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: finger ? "coarse" : "fine" }, { name: "hover", value: finger ? "none" : "hover" }] });
    await raw("Page.navigate", { url: `${base}/?surface=${surface}&theme=${theme}&zoom=${zoom}&n=${++n}` });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.draw === "function"`).catch(() => false)); await pause(LOOK_MS)) if (Date.now() >= end) throw new Error("the page did not load");
  };
  const drawn = (state: Record<string, unknown>): Promise<Drawn> =>
    value(`(async () => { draw(${JSON.stringify({ text: "", words: "none", working: false, mic: "off", auto: false, oneLine: false, model: "Opus 5.5", ...state })}); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return ${MEASURE}; })()`);

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "ts" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0]!.text;
    const css = (paths: string[]): string => ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", ...paths].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    const sheets = { dash: css(["styles.css", "touch.css"]), chrome: css(["../../browser-extension/static/kos.css"]) };
    host = createServer((req, res) => {
      const at = new URL(req.url ?? "/", "http://box");
      if (at.pathname === "/app.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      const surface = at.searchParams.get("surface") === "chrome" ? "chrome" : "dash";
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="${at.searchParams.get("theme")}" style="font-size:${at.searchParams.get("zoom")}%"><head><meta name="viewport" content="width=device-width"><style>${sheets[surface]}</style></head><body class="${surface === "chrome" ? "side" : ""}"><div id="root" style="display:block;position:fixed;bottom:20px;left:0;right:0"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-message-box-chrome-", args: ["--hide-scrollbars", ...FREE_FRAMES] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.enable");
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: pageTime() });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  /** One row, whole, its gaps equal, its two ends never touching, Send's end where it always is. */
  const holds = (m: Drawn, gap: number, what: string): void => {
    expect(m, what).toMatchObject({ rows: 1, cut: [], field: true, page: true });
    expect(new Set([...m.gaps, gap]), `${what}: gaps ${m.gaps.join(", ")}`).toEqual(new Set([gap]));
    expect(m.apart, `${what}: its two ends apart`).toBeGreaterThanOrEqual(gap);
  };

  for (const surface of ["dash", "chrome"] as const) {
    for (const width of [320, 380, 768, 1280]) {
      const finger = surface === "dash" && width < 1280;
      const phone = finger && width <= 640;
      const gap = phone ? 8 : finger ? 12 : 6;
      it(`${surface === "dash" ? "the dashboard" : "KOS for Chrome"} at ${width}: every state on one row, whole, in both themes`, async () => {
        const colours = new Set<string>();
        for (const theme of ["dark", "light"]) {
          await show(surface, width, finger, theme);
          for (const auto of [false, true]) {
            for (const model of ["Opus 5.5", LONG]) {
              const ends = new Set<number>();
              for (const [name, state] of Object.entries(STATES)) {
                const what = `${name}${auto ? ", Auto" : ""}, ${model}, ${theme}`;
                const m = await drawn({ dash: surface === "dash", ...state, auto, model, oneLine: phone });
                if (!(phone && m.names.length < 2)) holds(m, gap, what);
                // Under a finger each control's own 44, and nobody else's.
                if (finger) expect(m.missed, what).toEqual([]);
                // The model's name is whole or not there; Auto's sign outlasts it.
                if (m.chip && auto) expect(m.chip, what).toMatch(/7h 41m/);
                if (m.chip?.includes("Sonnet")) expect(m.chip, what).toMatch(/Sonnet 5 Preview( with 1M context)?( · Ask)?$/);
                ends.add(m.mainEnd);
                colours.add(m.colour);
              }
              // The main button never moves sideways, whatever stands beside it.
              expect(ends.size, `${model}: the main button's ends ${[...ends].join(", ")}`).toBe(1);
            }
          }
        }
        expect(colours.size, "a panel's colour for each theme").toBe(2);
      }, 90_000);
    }

    it(`${surface === "dash" ? "the dashboard" : "KOS for Chrome"} with text half as large again and twice as large: still one row, nothing cut`, async () => {
      for (const [width, zoom] of [[380, 150], [320, 150], [380, 200]] as const) {
        const finger = surface === "dash";
        await show(surface, width, finger, "dark", zoom);
        for (const auto of [false, true]) {
          for (const [name, state] of Object.entries(STATES)) {
            const m = await drawn({ dash: surface === "dash", ...state, auto, model: LONG, oneLine: finger });
            holds(m, finger ? 8 : 6, `${name}${auto ? ", Auto" : ""} at ${width}, ${zoom}%`);
          }
        }
      }
    }, 60_000);
  }

  it("names the model where there is room, and gives it up before Auto's sign", async () => {
    await show("dash", 1280, false);
    expect((await drawn({ dash: true, model: LONG, auto: true })).chip).toBe(`Auto 7h 41m · ${LONG}`);
    await show("dash", 380, true);
    expect((await drawn({ dash: true, model: LONG, ...STATES.typed, auto: true, oneLine: true })).chip).toBe("Auto 7h 41m · Sonnet 5 Preview");
    expect((await drawn({ dash: true, model: LONG, ...STATES["working and typed"], auto: true, oneLine: true })).chip).toMatch(/^Auto 7h 41m/);
    await show("chrome", 320, false);
    expect((await drawn({ dash: false, model: LONG, auto: false })).chip).toMatch(/Ask$/);
  });

  it("is one line on a phone until there are words, then two rows", async () => {
    await show("dash", 380, true);
    const lines = (): Promise<{ lines: string; height: number }> => value(`(() => { const el = document.querySelector(".composer-shell"); return { lines: el.firstElementChild.dataset.lines, height: Math.round(el.getBoundingClientRect().height) }; })()`);
    await drawn({ dash: true, oneLine: true });
    expect(await lines()).toEqual({ lines: "1", height: 50 });
    await drawn({ dash: true, oneLine: true, ...STATES.typed });
    expect((await lines()).lines).toBe("2");
  });

  it("says it is not connected in full on the phone's line, Auto on or not, with larger text too", async () => {
    for (const [width, zoom] of [[320, 100], [380, 100], [380, 150]] as const) {
      await show("dash", width, true, "dark", zoom);
      for (const auto of [false, true]) {
        await drawn({ dash: true, oneLine: true, auto, usable: false });
        const room = await value<{ words: number; field: number }>(`(() => {
          const field = document.querySelector(".composer-field textarea"), own = getComputedStyle(field), pen = document.createElement("canvas").getContext("2d");
          pen.font = own.font;
          return { words: pen.measureText(field.placeholder).width, field: field.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight) };
        })()`);
        expect(room.field, `${width} at ${zoom}%, Auto ${auto}`).toBeGreaterThanOrEqual(room.words);
      }
    }
  });

  it("starts a note as far under its top edge as the words stand without one", async () => {
    for (const surface of ["dash", "chrome"] as const) {
      for (const [width, finger] of [[768, false], [380, true]] as const) {
        await show(surface, width, finger);
        const tops: number[] = [];
        for (const note of [undefined, "Not sent: muted."]) {
          await drawn({ dash: surface === "dash", ...STATES["heard, kept"], oneLine: finger, ...(note ? { note } : {}) });
          // Once the box has grown to it.
          await pass(300);
          // The tops of the capitals, which is what the eye measures from.
          tops.push(await value<number>(`(() => {
            const own = document.querySelector(".voice-note span") ?? document.querySelector("textarea"), look = getComputedStyle(own), pen = document.createElement("canvas").getContext("2d");
            pen.font = look.font;
            const n = pen.measureText("N"), size = n.fontBoundingBoxAscent + n.fontBoundingBoxDescent, r = own.getBoundingClientRect();
            const line = own.matches("textarea") ? r.top + parseFloat(look.paddingTop) + parseFloat(look.borderTopWidth) + (parseFloat(look.lineHeight) - size) / 2 : r.top + (r.height - size) / 2;
            return line + n.fontBoundingBoxAscent - n.actualBoundingBoxAscent - document.querySelector(".composer-shell").getBoundingClientRect().top;
          })()`));
        }
        // Two sizes of letter, so how near they come is the font's too: within a pixel on a Mac, a little more on Linux.
        expect(Math.abs(tops[1]! - tops[0]!), `${surface} at ${width}: ${tops.join(", ")}`).toBeLessThanOrEqual(1.5);
      }
    }
  });

  it("is one height and one inset on the dashboard and in Chrome", async () => {
    const at: unknown[] = [];
    for (const surface of ["dash", "chrome"] as const) {
      await show(surface, 768, false);
      const seen: unknown[] = [];
      for (const state of [{}, STATES.typed, STATES.dictating, STATES["heard, kept"]]) {
        await drawn({ dash: surface === "dash", ...state });
        seen.push(await value(`(() => {
          const box = document.querySelector(".composer-shell").getBoundingClientRect(), own = document.querySelector(".composer-heard") ?? document.querySelector("textarea"), r = own.getBoundingClientRect(), look = getComputedStyle(own);
          const from = (side) => parseFloat(look["padding" + side]) + parseFloat(look["border" + side + "Width"]);
          return { height: box.height, left: r.left + from("Left") - box.left, top: r.top + from("Top") - box.top, size: look.fontSize };
        })()`));
      }
      at.push(seen);
    }
    expect(at[1]).toEqual(at[0]);
  });

  it("is drawn to the shared table's sizes: its signs in one weight, its row, its corners, its ring and its menus' edge", async () => {
    // A sign's ink, its stroke in it, as shares of the circle it stands in.
    const ink = (of: string, side: "width" | "height"): Promise<number> =>
      value(`(() => {
        const svg = document.querySelector(${JSON.stringify(of)} + " svg"), round = svg.closest("button").getBoundingClientRect().width, scale = svg.getBoundingClientRect().width / 24;
        const parts = [...svg.querySelectorAll("path, rect")].filter((p) => !p.closest("mask")).map((p) => [p.getBBox(), getComputedStyle(p).stroke === "none" ? 0 : parseFloat(getComputedStyle(p).strokeWidth)]);
        const from = ${JSON.stringify(side)} === "width" ? "x" : "y";
        return (Math.max(...parts.map(([b, w]) => (b[from] + b.${side}) * scale + w / 2)) - Math.min(...parts.map(([b, w]) => b[from] * scale - w / 2))) / round;
      })()`);
    const main = ".send[data-main]";
    for (const [surface, width, finger] of [["dash", 1280, false], ["chrome", 380, false], ["dash", 380, true]] as const) {
      const what = `${surface} at ${width}`;
      const size = finger ? LOOK.phone : LOOK.desk;
      await show(surface, width, finger);
      // Drawn, and its controls done coming in.
      const at = async (state: Record<string, unknown>): Promise<void> => (await drawn({ dash: surface === "dash", oneLine: finger, ...state }), pass(300));
      await at({ ...STATES["working and typed"], text: "And match the legend" });
      expect(await ink(main, "height"), `${what}: arrow`).toBeCloseTo(LOOK.arrow, 1.7);
      expect(await ink(".composer-plus", "width"), `${what}: plus`).toBeCloseTo(LOOK.plus, 1.7);
      expect(await ink(".send--stop", "width"), `${what}: Stop`).toBeCloseTo(LOOK.stop, 1.7);
      const box = await value<Record<string, number>>(`(() => {
        const r = (of) => document.querySelector(of).getBoundingClientRect(), shell = document.querySelector(".composer-shell"), look = getComputedStyle(shell);
        const own = document.querySelector("textarea"), from = getComputedStyle(own), chevron = document.querySelector(".composer-left > .composer-chip .composer-open");
        const line = parseFloat(getComputedStyle(chevron).strokeWidth) * chevron.getBoundingClientRect().width / 24;
        return { height: r(".composer-shell").height, round: r(".composer-plus").width, chip: r(".composer-left > .composer-chip").height, gap: r(".composer-left > .composer-chip").left - r(".composer-plus").right,
          words: r("textarea").left + parseFloat(from.paddingLeft) + parseFloat(from.borderLeftWidth) - r(".composer-shell").left, radius: parseFloat(look.borderTopLeftRadius),
          chevron: 12 * chevron.getBoundingClientRect().width / 24 + line,
          line: parseFloat(getComputedStyle(document.querySelector(".composer-plus path")).strokeWidth) / r(".composer-plus").width };
      })()`);
      for (const [name, wanted] of Object.entries({ ...size, line: LOOK.line, chevron: finger ? LOOK.chevron.phone : LOOK.chevron.desk })) expect(Math.abs(box[name]! - wanted), `${what}: ${name} is ${box[name]}`).toBeLessThanOrEqual(name === "line" ? 0.002 : 0.5);
      if (!finger) {
        await value(`document.querySelector("textarea").focus()`);
        await pass(300);
        const ring = await value<string>(`getComputedStyle(document.querySelector(".composer-shell")).boxShadow`);
        expect(ring, `${what}: the ring`).toMatch(new RegExp(`[ /]${LOOK.focus.share}\\) 0px 0px 0px ${LOOK.focus.ring}px`));
      }
      await at({ auto: true });
      for (const opens of [".composer-plus", ".composer-left > .composer-chip"]) {
        await value(`document.querySelector(${JSON.stringify(opens)}).click()`);
        await pass(300);
        // The window's own edge kept clear, where the box stands against it; a phone's sheet is on it.
        const edge = await value<number[]>(`[document.querySelector("[role=menu]").getBoundingClientRect().left, ${finger} ? 0 : Math.max(8, document.querySelector(".composer-shell").getBoundingClientRect().left)]`);
        expect(Math.abs(edge[0]! - edge[1]!), `${what}: ${opens}'s menu from ${edge.join(" and ")}`).toBeLessThanOrEqual(1);
        if (finger && opens !== ".composer-plus") expect(await value(`document.querySelector(".box-menu-chips button").getBoundingClientRect().height`)).toBe(LOOK.menuChip);
        await value(`document.querySelector(${JSON.stringify(opens)}).click()`);
        await pass(300);
      }
      await at({ mic: "handsfree", hearing: "tell" });
      expect(await ink(main, "height"), `${what}: microphone`).toBeCloseTo(LOOK.microphone, 1.7);
      expect(await ink(".composer-cross", "width"), `${what}: cross`).toBeCloseTo(LOOK.cross, 1.7);
      expect(await value(`document.querySelector(".send[data-main] rect").getAttribute("fill")`), `${what}: filled while it listens`).toBe("currentColor");
      await at({ mic: "muted" });
      expect(await ink(main, "height"), `${what}: crossed microphone`).toBeCloseTo(LOOK.microphone, 1.3);
    }
  }, 60_000);

  it("is as tall while it listens as it was, on either surface", async () => {
    for (const surface of ["dash", "chrome"] as const) {
      await show(surface, 768, false);
      const tall = async (state: Record<string, unknown>): Promise<number> => (await drawn({ dash: surface === "dash", ...state }), value(`Math.round(document.querySelector(".composer-shell").getBoundingClientRect().height)`));
      const still = await tall({});
      expect([await tall(STATES.typed), await tall(STATES.dictating), await tall(STATES.muted)], surface).toEqual([still, still, still]);
    }
  });

  it("on a phone with no room for words beside Auto's time is one line still, with the bolt alone, as the shared table's tight row", async () => {
    await show("dash", 320, true, "dark", 200);
    const m = await drawn({ dash: true, oneLine: true, auto: true, working: true, model: "O5" });
    expect(m.chip).toBe("");
    expect(m).toMatchObject({ cut: [], missed: [], page: true });
    expect(m.names.slice(-2)).toEqual(["Stop", "Talk to KOS"]);
    expect(await value(`document.querySelector(".composer-in").dataset.lines`)).toBe("1");
  });

  it("opens the one menu inside the window and over the row, its words on one edge and of one size, and scrolls past the room", async () => {
    for (const [surface, width, height, models] of [["dash", 380, 660, 12], ["dash", 380, 660, 2], ["dash", 1280, 720, 30], ["chrome", 380, 660, 30]] as const) {
      const what = `${surface} at ${width} by ${height}, ${models} models`;
      await show(surface, width, surface === "dash" && width < 1280);
      await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: surface === "dash" && width < 1280 });
      await drawn({ dash: surface === "dash", auto: true, oneLine: width === 380 && surface === "dash", working: true, models });
      const m = await value<{ top: number; bottom: number; left: number; right: number; stop: number; scrolls: boolean; more: boolean; edges: number[]; sizes: string[] }>(`(async () => {
        document.querySelector(".composer-left > .composer-chip").click();
        await window.__pass(250);
        const menu = document.querySelector("[role=menu]"), sheet = menu.querySelector(".kos-menu-list"), body = sheet ?? menu.querySelector(".box-menu-body"), r = menu.getBoundingClientRect();
        const words = [...menu.querySelectorAll(".box-menu-switch > span:first-child, .box-menu-link, .box-menu-rows span, .box-menu-short > span"), ...menu.querySelectorAll(".box-menu-chips")];
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, stop: sheet ? innerHeight : document.querySelector(".send--stop").getBoundingClientRect().top, scrolls: body.scrollHeight > body.clientHeight + 1, more: !menu.querySelector(".menu-more[data-way=down]").hidden,
          edges: [...new Set(words.map((w) => Math.round(w.getBoundingClientRect().left)))], sizes: [...new Set(words.map((w) => getComputedStyle(w).fontSize))] };
      })()`);
      expect(m.top, what).toBeGreaterThanOrEqual(0);
      expect(m.left, what).toBeGreaterThanOrEqual(0);
      expect(m.right, what).toBeLessThanOrEqual(width);
      expect(m.bottom, `${what}: Stop`).toBeLessThanOrEqual(m.stop + 1);
      expect([m.edges.length, m.sizes.length], `${what}: ${m.edges.join()} ${m.sizes.join()}`).toEqual([1, surface === "dash" && width < 640 ? 2 : 1]);
      expect([m.scrolls, m.more], what).toEqual([models > 2, models > 2]);
    }
  });
});
