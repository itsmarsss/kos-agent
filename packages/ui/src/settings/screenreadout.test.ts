// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LOG_BURST_MS,
  LOG_KEEP,
  clock,
  contextWords,
  logChanges,
  logLine,
  mountProbe,
  movingRows,
  px,
  readMoving,
  readSteady,
  screenChanges,
  screenText,
  shortValue,
  steadyRows,
  watchMoving,
  watchSteady,
  type MovingReading,
  type ScreenChange,
  type ScreenLogEntry,
  type SteadyReading,
} from "./screenreadout.js";

/** An installed app on a phone whose fixed layer ends a status bar short of the screen. */
const STEADY: SteadyReading = {
  window: { width: 390, height: 797 },
  fixed: { top: 0, bottom: 797, height: 797 },
  windowH: { height: 844, bottom: 844 },
  units: { vh: 844, svh: 797, dvh: 797, lvh: 844 },
  visual: { width: 390, height: 797, scale: 1 },
  clientHeight: 797,
  safe: { top: 47, right: 0, bottom: 34, left: 0 },
  kbInset: "0px",
  scrollLock: null,
  installed: true,
  screen: { width: 390, height: 844 },
  pixelRatio: 3,
};

const MOVING: MovingReading = {
  editing: false,
  scrollY: 12.5,
  scrollTop: 12.5,
  scrollHeight: 1400,
  bodyScrollHeight: 1388,
  visual: { offsetTop: 0, pageTop: 12.5 },
  shell: [
    { name: ".app", bottom: 844 },
    { name: ".ops-page", bottom: 797.33 },
    { name: ".side-foot", bottom: 802 },
  ],
};

const valueOf = (r: SteadyReading, label: string): string | undefined => steadyRows(r).find((row) => row.label === label)?.value;
const change = (label: string, from: string, to: string): ScreenChange => ({ label, from, to });
const entry = (at: number, changes: ScreenChange[], route = "chats"): ScreenLogEntry => ({ at, route, changes, context: "scrollY 0" });

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-scroll-lock");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("px", () => {
  it("keeps a whole figure whole and a part to two places", () => {
    expect(px(844)).toBe("844");
    expect(px(797.3333)).toBe("797.33");
    expect(px(2.625)).toBe("2.63");
  });
});

describe("steadyRows", () => {
  it("says every steady figure, what tells a short window first", () => {
    expect(steadyRows(STEADY)).toEqual([
      { label: "Window", value: "390 × 797" },
      { label: "Fixed layer t / b / h", value: "0 / 797 / 797" },
      { label: "--window-h h / bottom", value: "844 / 844" },
      { label: "vh / svh / dvh / lvh", value: "844 / 797 / 797 / 844" },
      { label: "Visual viewport", value: "390 × 797, scale 1" },
      { label: "clientHeight", value: "797" },
      { label: "Safe area t / r / b / l", value: "47 / 0 / 34 / 0" },
      { label: "--kb-inset", value: "0px" },
      { label: "data-scroll-lock", value: "unset" },
      { label: "Installed", value: "Yes" },
      { label: "Device screen", value: "390 × 844 @3x" },
    ]);
  });

  it("says none for what the browser does not have", () => {
    const bare: SteadyReading = { ...STEADY, visual: null, units: { vh: 844, svh: null, dvh: null, lvh: null }, kbInset: "", installed: false };
    expect(valueOf(bare, "Visual viewport")).toBe("none");
    expect(valueOf(bare, "vh / svh / dvh / lvh")).toBe("844 / none / none / none");
    expect(valueOf(bare, "--kb-inset")).toBe("unset");
    expect(valueOf(bare, "Installed")).toBe("No");
  });

  it("says a held scroll lock", () => {
    expect(valueOf({ ...STEADY, scrollLock: "" }, "data-scroll-lock")).toBe("on");
    expect(valueOf({ ...STEADY, scrollLock: "gutter" }, "data-scroll-lock")).toBe("gutter");
    // The focus is not a steady reading: a tap into a field makes no entry.
    expect(valueOf(STEADY, "Editing")).toBeUndefined();
  });
});

describe("movingRows, contextWords", () => {
  it("say what a scroll or the focus moves, each shell box against the window's height", () => {
    expect(movingRows(MOVING, 797)).toEqual([
      { label: "Editing", value: "No" },
      { label: "scrollY / scrollTop", value: "12.5 / 12.5" },
      { label: "Visual offsetTop / pageTop", value: "0 / 12.5" },
      { label: "Scroll height root / body", value: "1400 / 1388" },
      { label: "Shell .app", value: "bottom 844 of 797" },
      { label: "Shell .ops-page", value: "bottom 797.33 of 797" },
      { label: "Shell .side-foot", value: "bottom 802 of 797" },
    ]);
    expect(contextWords(MOVING)).toBe("scrollY 12.5, offsetTop 0");
    expect(movingRows({ ...MOVING, editing: true }, 797)[0]).toEqual({ label: "Editing", value: "Yes" });
    expect(contextWords({ ...MOVING, editing: true })).toBe("scrollY 12.5, offsetTop 0, editing");
  });

  it("say none without a visual viewport or a foot", () => {
    const bare: MovingReading = { ...MOVING, visual: null, shell: [{ name: "foot", bottom: null }] };
    expect(movingRows(bare, 797).slice(2)).toEqual([
      { label: "Visual offsetTop / pageTop", value: "none" },
      { label: "Scroll height root / body", value: "1400 / 1388" },
      { label: "Shell foot", value: "none" },
    ]);
    expect(contextWords(bare)).toBe("scrollY 12.5");
  });
});

describe("shortValue", () => {
  it("cuts a long value to one short line and leaves a short one whole", () => {
    const agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
    expect(shortValue("390 × 797")).toBe("390 × 797");
    expect(shortValue(agent)).toBe("Mozilla/5.0 (iPhone; CPU iP…");
    expect(shortValue(agent)).toHaveLength(28);
  });
});

describe("screenChanges", () => {
  it("is the rows whose value moved, from and to", () => {
    const after = steadyRows({ ...STEADY, window: { width: 390, height: 844 }, kbInset: "291px" });
    expect(screenChanges(steadyRows(STEADY), after)).toEqual([change("Window", "390 × 797", "390 × 844"), change("--kb-inset", "0px", "291px")]);
    expect(screenChanges(steadyRows(STEADY), steadyRows(STEADY))).toEqual([]);
  });

  it("says none for a row that came or went", () => {
    const row = [{ label: "Shell .side-foot", value: "bottom 802 of 797" }];
    expect(screenChanges([], row)).toEqual([change("Shell .side-foot", "none", "bottom 802 of 797")]);
    expect(screenChanges(row, [])).toEqual([change("Shell .side-foot", "bottom 802 of 797", "none")]);
  });
});

describe("logChanges", () => {
  it("adds an entry, the newest last, and keeps the last twenty", () => {
    let log: ScreenLogEntry[] = [];
    for (let i = 0; i < 25; i++) log = logChanges(log, entry(i, [change(i % 2 ? "Window" : "--kb-inset", String(i), String(i + 1))]));
    expect(LOG_KEEP).toBe(20);
    expect(log.map((e) => e.at)).toEqual(Array.from({ length: 20 }, (_, i) => i + 5));
  });

  it("keeps a resize under way as one entry, from its start to where it is", () => {
    let log = logChanges([], entry(1000, [change("--kb-inset", "0px", "291px")]));
    log = logChanges(log, entry(5000, [change("Window", "390 × 797", "400 × 797")]));
    log = logChanges(log, entry(5016, [change("Window", "400 × 797", "430 × 797")]));
    expect(log).toEqual([entry(1000, [change("--kb-inset", "0px", "291px")]), entry(5016, [change("Window", "390 × 797", "430 × 797")])]);
  });

  it("keeps a keyboard that came and went as two entries, however fast", () => {
    const up = change("--kb-inset", "0px", "291px");
    const down = change("--kb-inset", "291px", "0px");
    expect(logChanges(logChanges([], entry(1000, [up])), entry(1300, [down])).map((e) => e.changes)).toEqual([[up], [down]]);
    expect(logChanges(logChanges([], entry(1000, [up])), entry(9000, [down])).map((e) => e.changes)).toEqual([[up], [down]]);
  });

  it("starts a new entry for the same rows after a pause, or on another page", () => {
    const first = logChanges([], entry(1000, [change("Window", "a", "b")]));
    expect(logChanges(first, entry(1000 + LOG_BURST_MS, [change("Window", "b", "c")])).map((e) => e.at)).toEqual([1000, 1000 + LOG_BURST_MS]);
    expect(logChanges(first, entry(1010, [change("Window", "b", "c")], "settings")).map((e) => e.route)).toEqual(["chats", "settings"]);
  });

  it("is unchanged by no change", () => {
    const log = [entry(1, [change("Window", "a", "b")])];
    expect(logChanges(log, entry(2, []))).toEqual(log);
  });
});

describe("clock, logLine", () => {
  it("say the time to the second and the page, each row from and to, then how things stood", () => {
    const at = new Date(2026, 0, 2, 9, 5, 7);
    expect(clock(at)).toBe("09:05:07");
    expect(logLine({ at: at.getTime(), route: "chats", changes: [change("Window", "390 × 797", "390 × 844"), change("--kb-inset", "291px", "0px")], context: "scrollY 40, offsetTop 12, editing" })).toBe(
      "09:05:07 chats: Window 390 × 797 → 390 × 844; --kb-inset 291px → 0px (scrollY 40, offsetTop 12, editing)",
    );
  });
});

describe("screenText", () => {
  it("is a line a row, then the changes", () => {
    const rows = steadyRows(STEADY);
    const bare = screenText(rows).split("\n");
    expect(bare).toHaveLength(rows.length + 1);
    expect(bare[0]).toBe("Window: 390 × 797");
    expect(bare.at(-1)).toBe("Changes: none");
    const at = new Date(2026, 0, 2, 9, 5, 7).getTime();
    const logged = screenText(rows, [entry(at, [change("--kb-inset", "291px", "0px")])]).split("\n");
    expect(logged.slice(-2)).toEqual(["Changes:", "09:05:07 chats: --kb-inset 291px → 0px (scrollY 0)"]);
  });
});

describe("mountProbe", () => {
  it("adds hidden fixed boxes that take no room, and takes them away", () => {
    const before = { height: document.documentElement.scrollHeight, body: document.body.scrollHeight };
    const probe = mountProbe(document);
    const host = document.querySelector<HTMLElement>("[data-screen-probe]")!;
    expect(host.getAttribute("aria-hidden")).toBe("true");
    for (const box of [host, ...probe.boxes]) {
      expect(box.style.position).toBe("fixed");
      expect(box.style.visibility).toBe("hidden");
      expect(box.style.pointerEvents).toBe("none");
    }
    expect(probe.fixed.style.inset).toBe("0px");
    expect(probe.windowH.style.height).toBe("var(--window-h)");
    expect({ height: document.documentElement.scrollHeight, body: document.body.scrollHeight }).toEqual(before);
    probe.remove();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
  });
});

describe("readSteady", () => {
  it("reads the window, the fixed layer and the root's marks", () => {
    document.documentElement.style.setProperty("--kb-inset", "12px");
    document.documentElement.setAttribute("data-scroll-lock", "");
    const probe = mountProbe(document);
    probe.fixed.getBoundingClientRect = () => ({ top: 0, bottom: 797, height: 797 }) as DOMRect;
    probe.windowH.getBoundingClientRect = () => ({ top: 0, bottom: 844, height: 844 }) as DOMRect;
    const r = readSteady(window, probe);
    expect(r.window).toEqual({ width: window.innerWidth, height: window.innerHeight });
    expect(r.fixed).toEqual({ top: 0, bottom: 797, height: 797 });
    expect(r.windowH).toEqual({ height: 844, bottom: 844 });
    expect(r.kbInset).toBe("12px");
    expect(r.scrollLock).toBe("");
    expect(r.installed).toBe(false);
    probe.remove();
  });
});

describe("readMoving", () => {
  it("says a field, or anything that can be edited, is being typed into", () => {
    expect(readMoving(window).editing).toBe(false);
    for (const [html, editing] of [
      ["<input>", true],
      ["<textarea></textarea>", true],
      ['<div tabindex="0" contenteditable="true"></div>', true],
      ['<div tabindex="0" contenteditable=""></div>', true],
      ['<div tabindex="0" contenteditable="plaintext-only"></div>', true],
      ['<div tabindex="0" contenteditable="false"></div>', false],
      ["<button></button>", false],
    ] as const) {
      document.body.insertAdjacentHTML("beforeend", html);
      (document.body.lastElementChild as HTMLElement).focus();
      expect(readMoving(window).editing, html).toBe(editing);
    }
  });

  it("reads the scroll and the shell's boxes, none where the page has none", () => {
    const app = document.createElement("div");
    app.className = "app";
    app.getBoundingClientRect = () => ({ height: 700, bottom: 700 }) as DOMRect;
    document.body.append(app);
    const r = readMoving(window);
    expect(r.scrollY).toBe(0);
    expect(r.shell).toEqual([
      { name: ".app", bottom: 700 },
      { name: ".ops-page", bottom: null },
      { name: "foot", bottom: null },
    ]);
  });

  it("names the last docked foot that is drawn", () => {
    for (const cls of ["side-foot", "chats-composer"]) {
      const el = document.createElement("div");
      el.className = cls;
      el.getBoundingClientRect = () => ({ height: 40, bottom: cls === "side-foot" ? 800 : 780 }) as DOMRect;
      document.body.append(el);
    }
    expect(readMoving(window).shell.at(-1)).toEqual({ name: ".chats-composer", bottom: 780 });
  });
});

/** Frames run by hand, a visual viewport and observers that count what they hold. */
function harness(): { run: () => void; vv: EventTarget; observing: { resize: number; mutation: number } } {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void delete frames[id - 1]);
  const vv = new EventTarget();
  vi.stubGlobal("visualViewport", vv);
  const observing = { resize: 0, mutation: 0 };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {
        observing.resize++;
      }
      disconnect(): void {
        observing.resize = 0;
      }
    },
  );
  const Real = window.MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends Real {
      override observe(target: Node, options?: MutationObserverInit): void {
        observing.mutation++;
        super.observe(target, options);
      }
      override disconnect(): void {
        observing.mutation = 0;
        super.disconnect();
      }
    },
  );
  return { run: () => frames.splice(0).forEach((cb) => cb?.(0)), vv, observing };
}

describe("watchSteady", () => {
  it("reads a frame after a resize, a turn or the visual viewport, once for a burst, and never for a scroll or the focus", () => {
    const { run, vv, observing } = harness();
    const probe = mountProbe(document);
    const read = vi.fn();
    const stop = watchSteady(window, probe, read);
    expect(observing).toEqual({ resize: probe.boxes.length, mutation: 1 });
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("orientationchange"));
    run();
    expect(read).toHaveBeenCalledTimes(1);
    for (const fire of [() => document.dispatchEvent(new Event("visibilitychange")), () => vv.dispatchEvent(new Event("resize")), () => window.dispatchEvent(new Event("pageshow"))]) {
      fire();
      run();
    }
    expect(read).toHaveBeenCalledTimes(4);
    window.dispatchEvent(new Event("scroll"));
    vv.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("focusin"));
    document.dispatchEvent(new Event("focusout"));
    run();
    expect(read).toHaveBeenCalledTimes(4);
    stop();
    probe.remove();
  });

  it("stops hearing all of it, the visual viewport and both observers too", () => {
    const { run, vv, observing } = harness();
    const probe = mountProbe(document);
    const read = vi.fn();
    const stop = watchSteady(window, probe, read);
    window.dispatchEvent(new Event("resize"));
    stop();
    run();
    window.dispatchEvent(new Event("resize"));
    document.dispatchEvent(new Event("visibilitychange"));
    vv.dispatchEvent(new Event("resize"));
    run();
    expect(read).not.toHaveBeenCalled();
    expect(observing).toEqual({ resize: 0, mutation: 0 });
    probe.remove();
  });
});

describe("watchMoving", () => {
  it("reads a frame after a scroll of the window or the visual viewport, or the focus moving, until stopped", () => {
    const { run, vv, observing } = harness();
    const read = vi.fn();
    const stop = watchMoving(window, read);
    expect(observing.resize).toBe(1);
    window.dispatchEvent(new Event("scroll"));
    run();
    vv.dispatchEvent(new Event("scroll"));
    run();
    document.dispatchEvent(new Event("focusin"));
    run();
    expect(read).toHaveBeenCalledTimes(3);
    stop();
    document.dispatchEvent(new Event("focusout"));
    window.dispatchEvent(new Event("scroll"));
    vv.dispatchEvent(new Event("scroll"));
    vv.dispatchEvent(new Event("resize"));
    run();
    expect(read).toHaveBeenCalledTimes(3);
    expect(observing.resize).toBe(0);
  });
});
