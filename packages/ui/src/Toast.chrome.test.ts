import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stopChrome } from "./chrometest.js";

/**
 * Where the toasts land, in a real Chrome with the dashboard's own
 * stylesheets: bottom right at a desk and lifted over the chat's composer,
 * across the top under the phone bar on a phone. The stack is drawn over
 * every sheet, so a toast raised from inside one is seen; it must still
 * never lie on a field or a button of the sheet on top, the composer or the
 * phone bar. Three toasts, the tallest stack there is, at a desk, a narrow
 * window and a phone (Emulation.setDeviceMetricsOverride: headless Chrome's
 * window is never under 500 px). With KOS_SNAPSHOT_DIR set, every variant is
 * drawn there too, light and dark, at a desk and a phone. Skipped without
 * Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The sheets as the dashboard draws them, the toast host, and a way to raise the notes and to shut a sheet. */
const ENTRY = `
import { createElement as h, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion, MotionConfig } from "motion/react";
import { clearToasts, SheetFoot, toast, ToastHost } from "@kos/kit";
import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
const noop = () => {};
const foot = h(SheetFoot, { note: "Give it a name first.", onCancel: noop, primary: h("button", { type: "button", className: "btn btn--primary" }, "Create") });
const form = h(Fragment, null,
  h("label", { className: "field" }, "Name", h("input", { className: "input", autoFocus: true })),
  h("label", { className: "field" }, "Kind", h("select", { className: "input" }, h("option", null, "Project"))));
const drawer = (props) => h(Drawer, { open: true, title: "New project", onClose: noop, footer: foot, ...props }, form);
const modal = () => h(Modal, { open: true, title: "New artifact", onClose: noop, footer: foot }, form);
const action = (label) => ({ label, run: noop });
const held = { duration: null };
let shut = noop;
function Closing() {
  const [open, setOpen] = useState(true);
  shut = () => setOpen(false);
  return drawer({ open });
}
const SHEETS = {
  none: () => null,
  chat: () => h(Fragment, null,
    h("header", { className: "phonebar", "data-heads": "" }, h("span", { className: "brand" }, "KOS")),
    h("div", { className: "composer-box", style: { position: "fixed", left: innerWidth > 860 ? "18rem" : "0.75rem", right: "0.75rem", bottom: "0.75rem", height: "7rem" } },
      h("textarea", { className: "input", "aria-label": "Message" }),
      h("button", { type: "button", className: "btn btn--primary" }, "Send"))),
  drawer: () => drawer(),
  wide: () => drawer({ wide: true }),
  modal,
  stacked: () => h(Fragment, null, drawer(), modal()),
  closing: () => h(Closing),
  palette: () => h("div", { className: "pal-wrap" },
    h("div", { className: "pal", role: "dialog" },
      h("input", { className: "pal-input", placeholder: "Search everything" }),
      h("button", { type: "button", className: "btn btn--ghost pal-cancel" }, "Cancel"),
      h("ul", { className: "pal-list", role: "listbox" }, ["Open KOS", "New chat", "Settings"].map((t) => h("li", { key: t, role: "option", className: "pal-item" }, t))))),
  quicklook: () => h(Fragment, null, h("div", { className: "preview-backdrop" }), h("div", { className: "preview-wrap" },
    h("div", { className: "preview", role: "dialog" },
      h("header", { className: "preview-head" },
        h("span", { className: "preview-name" }, "notes/todo.md"),
        h("span", { className: "preview-acts" }, ["Open", "Reveal"].map((t) => h("button", { key: t, type: "button", className: "btn btn--sm" }, t))),
        h("button", { type: "button", className: "icon-btn preview-close", "aria-label": "Close" }, "x")),
      h("div", { className: "preview-body" }, h("pre", { style: { height: "3000px", margin: 0 } }, "text"))))),
  browser: () => h("div", { className: "browserwin is-max", style: { left: "8px", top: "8px", width: innerWidth - 16 + "px", height: innerHeight - 16 + "px" } },
    h("div", { className: "browserwin-head" }, h("button", { type: "button" }, "Close")),
    h("div", { className: "browserwin-nav" }, h("input", { className: "browserwin-address", defaultValue: "https://example.com" }), h("button", { type: "button" }, "Go"))),
};
let root = null;
const mount = (sheet) => {
  // A fresh host each time, so the last sheet's toasts are not still on their way out.
  root?.unmount();
  clearToasts();
  root = createRoot(document.getElementById("root"));
  root.render(h(LazyMotion, { features: domMax, strict: true }, h(MotionConfig, { reducedMotion: "always" }, h(ToastHost, { avoid: ".composer-box" }), SHEETS[sheet]())));
};
window.show = (sheet) => {
  mount(sheet);
  toast.success("Saved", held);
  toast.error("Could not reach the schedule runner", { ...held, description: "It will try again in a minute", action: action("Retry") });
  toast.success("Archived the Lisbon trip", { ...held, action: action("Undo") });
};
/** Every variant, in pages of three (the most shown at once), for the gallery. */
const GALLERY = [
  [
    () => toast.success("Added “Dentist”", held),
    () => toast.error("Could not reach the calendar", { ...held, description: "KOS did not answer in time", action: action("Retry") }),
    () => toast.warning("Removed Work", { ...held, description: "Microsoft keeps KOS's access until you take it away: remove KOS at myapps.microsoft.com" }),
  ],
  [
    () => toast.info("Halted", held),
    () => toast("Copied the workspace path", held),
    () => toast.progress("Exporting “Q4 brief” as PDF"),
  ],
  [
    () => toast.success("Moved notes.md to the Trash", { ...held, action: action("Undo") }),
    () => toast.success("Made the folder Receipts", { ...held, link: { label: "Open", href: "#/files/Receipts" } }),
    () => { toast.error("Could not save", held); toast.error("Could not save", held); toast.error("Could not save", held); },
  ],
];
window.gallery = (page) => {
  mount("none");
  for (const say of GALLERY[page]) say();
};
window.shut = () => shut();
`;

/**
 * Resolves once the three notes are there, nothing matches `gone` (a sheet on
 * its way out), and nothing has moved across two frames: no fixed wait, which
 * an animation can outlast. Bounded inside the call's own bound.
 */
const settled = (gone = ""): string => `new Promise((done, fail) => {
  const end = performance.now() + ${BOUND_MS - 1_000};
  let last = "";
  const tick = () => {
    const rects = [...document.querySelectorAll(".kos-toast, .drawer, .modal")].map((n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(","); }).join(";");
    const ready = document.querySelectorAll(".kos-toast").length === 3 && !(${JSON.stringify(gone)} && document.querySelector(${JSON.stringify(gone)}));
    if (ready && rects === last) return done();
    last = rects;
    if (performance.now() > end) return fail(new Error("the notes did not settle"));
    requestAnimationFrame(() => requestAnimationFrame(tick));
  };
  tick();
})`;

/** Each toast against each control of the sheet on top, the composer and the phone bar, and whether each toast is the thing drawn at its own centre. */
const MEASURE = `(() => {
  const stack = document.querySelector(".kos-toasts");
  const notes = [...stack.querySelectorAll(".kos-toast")].map((n) => n.getBoundingClientRect());
  const over = (r) => notes.some((q) => Math.min(r.right, q.right) > Math.max(r.left, q.left) && Math.min(r.bottom, q.bottom) > Math.max(r.top, q.top));
  const sheet = [...document.querySelectorAll(".pal, .modal, .drawer, .preview, .browserwin")].at(-1);
  const hits = [];
  for (const el of sheet ? sheet.querySelectorAll("input, select, textarea, button, [role=option], .preview-name") : []) {
    if (over(el.getBoundingClientRect())) hits.push(el.getAttribute("aria-label") || el.textContent || el.tagName);
  }
  const bars = [...document.querySelectorAll(".composer-box, .phonebar")].filter((el) => el.getBoundingClientRect().height && over(el.getBoundingClientRect())).map((el) => el.className);
  const seen = notes.every((q) => stack.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)));
  const inside = notes.every((q) => q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight);
  const texts = [...stack.querySelectorAll(".kos-toast-title")].map((n) => n.firstChild.textContent);
  return { count: notes.length, hits, bars, seen, inside, texts, widths: [...new Set(notes.map((q) => Math.round(q.width)))], left: Math.round(Math.min(...notes.map((q) => q.left))), right: Math.round(Math.max(...notes.map((q) => q.right))), top: Math.round(Math.min(...notes.map((q) => q.top))), bottom: Math.round(Math.max(...notes.map((q) => q.bottom))), newest: Math.round(notes[0].top) };
})()`;

interface Measured {
  count: number;
  hits: string[];
  /** The composer or the phone bar, where a toast lies on one. */
  bars: string[];
  seen: boolean;
  inside: boolean;
  texts: string[];
  /** The notes' widths, each once: one column has one. */
  widths: number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** The top of the newest toast. */
  newest: number;
}

const WINDOWS = [
  { name: "a desk", width: 1440, height: 900, coarse: false },
  { name: "a narrow window", width: 1024, height: 768, coarse: false },
  { name: "a phone", width: 390, height: 844, coarse: true },
] as const;

describe.skipIf(!CHROME)("the toasts over an open sheet, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let ws: WebSocket;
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
  const measured = (gone?: string): Promise<Measured> => value<Measured>(`${settled(gone)}.then(() => ${MEASURE})`);
  const shown = async (sheet: string): Promise<Measured> => {
    await value(`show(${JSON.stringify(sheet)})`);
    return measured();
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    // In main.tsx's order: the kit, its scrollbars, the dashboard, then the finger's rules.
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "styles.css", "touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="root" data-phone=""></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-toast-chrome-"));
    const port = 9950 + Math.floor(Math.random() * 40);
    chrome = spawn(CHROME!, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore", detached: true });
    let version: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 300 && !version; i++) {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
      if (!version) await pause(100);
    }
    ws = new WebSocket(version!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Page.navigate", { url: base });
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(`typeof window.show === "function"`).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error("the page did not load");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    // Its whole group gone first, then the profile: a helper writes it until it has gone.
    await stopChrome(chrome, profile);
  });

  for (const w of WINDOWS) {
    describe(`at ${w.name}`, () => {
      beforeAll(async () => {
        await raw("Emulation.setDeviceMetricsOverride", { width: w.width, height: w.height, deviceScaleFactor: 1, mobile: w.coarse });
        await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: w.coarse ? "coarse" : "fine" }, { name: "hover", value: w.coarse ? "none" : "hover" }] });
      });

      it("draws one line of every variant at one height, its mark and close centred on it", async () => {
        const rows: { variant: string; height: number; lines: number; mark: number; close: number }[] = [];
        for (const theme of ["dark", "light"]) {
          await value(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
          for (let page = 0; page < 3; page++) {
            await value(`gallery(${page})`);
            await measured();
            rows.push(...(await value<typeof rows>(`[...document.querySelectorAll(".kos-toast")].map((n) => {
              const r = n.getBoundingClientRect();
              const mid = (el) => { const b = el.getBoundingClientRect(); return Math.round(b.top + b.height / 2 - (r.top + r.height / 2)); };
              const title = n.querySelector(".kos-toast-title");
              return { variant: n.className.replace(/.*kos-toast--/, ""), height: Math.round(r.height), lines: n.querySelector(".kos-toast-desc") ? 2 : Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)), mark: mid(n.querySelector(".kos-toast-mark")), close: mid(n.querySelector(".kos-toast-close")) };
            })`)));
            const dir = process.env["KOS_SNAPSHOT_DIR"];
            if (dir) {
              mkdirSync(dir, { recursive: true });
              const shot = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
              writeFileSync(join(dir, `toasts-${w.coarse ? "phone" : w.width}-${page + 1}-${theme}.png`), Buffer.from(shot.data, "base64"));
            }
          }
        }
        await value(`document.documentElement.dataset.theme = "dark"`);
        const single = rows.filter((r) => r.lines === 1);
        expect(single.length).toBeGreaterThan(0);
        expect(new Set(single.map((r) => r.height)).size).toBe(1);
        for (const r of rows) expect(Math.max(Math.abs(r.mark), Math.abs(r.close))).toBeLessThanOrEqual(1);
      }, 60_000);

      it("keeps to its corner with no sheet open, newest nearest it, in one column", async () => {
        const m = await shown("none");
        expect(m.count).toBe(3);
        expect(m.texts[0]).toBe("Archived the Lisbon trip");
        expect(m.widths).toHaveLength(1);
        expect(m.inside).toBe(true);
        if (w.coarse) {
          // Across the top under the phone bar, the newest first.
          expect([m.left, m.right]).toEqual([8, w.width - 8]);
          expect(m.newest).toBe(m.top);
        } else {
          // Bottom right, the newest at the bottom.
          expect([m.right, m.bottom]).toEqual([w.width - 16, w.height - 16]);
          expect(m.newest).toBeGreaterThan(m.top);
        }
      }, 30_000);

      it("lies on neither the chat's composer nor the phone bar", async () => {
        const m = await shown("chat");
        expect(m.count).toBe(3);
        expect(m.bars).toEqual([]);
        expect(m.hits).toEqual([]);
        expect(m.inside).toBe(true);
      }, 30_000);

      it("goes back to its corner once a drawer has shut", async () => {
        const corner = await shown("none");
        await shown("closing");
        await value("shut()");
        const m = await measured(".drawer");
        expect([m.right, m.top]).toEqual([corner.right, corner.top]);
      }, 30_000);

      it.skipIf(w.coarse)("stays clear of a drawer on its way out, which keeps its taps", async () => {
        await shown("closing");
        const leaving = await value<{ left: boolean; taps: string; still: boolean }>(`(async () => {
          const edge = () => Math.round(document.querySelector(".kos-toasts").getBoundingClientRect().right);
          const before = edge();
          shut();
          for (let i = 0; i < 30 && !document.querySelector("[data-leaving]"); i++) await new Promise(requestAnimationFrame);
          const away = document.querySelector(".drawer-backdrop[data-leaving]");
          return { left: !!away, taps: away && getComputedStyle(away).pointerEvents, still: edge() === before };
        })()`);
        expect(leaving).toEqual({ left: true, taps: "auto", still: true });
      }, 30_000);

      const SHEETS = [
        ["drawer", "a drawer"],
        ["wide", "a wide drawer"],
        ["modal", "a dialog"],
        ["stacked", "a dialog opened over a drawer"],
        ["palette", "the palette"],
        ["quicklook", "Quick Look"],
        ["browser", "KOS's browser filling the window"],
      ] as const;
      for (const [sheet, name] of SHEETS) {
        it(`lies on none of the fields or buttons of ${name}, and is seen over it`, async () => {
          const m = await shown(sheet);
          expect(m.count).toBe(3);
          expect(m.hits).toEqual([]);
          expect(m.seen).toBe(true);
          expect(m.inside).toBe(true);
          expect(m.widths).toHaveLength(1);
        }, 30_000);
      }
    });
  }
});
