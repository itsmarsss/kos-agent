// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOG_BURST_MS, LOG_KEEP, clock, logChanges, logLine, mountProbe, px, readScreen, screenChanges, screenRows, screenText, shortValue, watchScreen, type ScreenChange, type ScreenLogEntry, type ScreenReading } from "./screenreadout.js";

/** An installed app on a phone whose shell ends a status bar short of the screen. */
const PHONE: ScreenReading = {
  window: { width: 390, height: 797 },
  screen: { width: 390, height: 844 },
  pixelRatio: 3,
  visual: { width: 390, height: 797, offsetTop: 0, pageTop: 12.5, scale: 1 },
  clientHeight: 797,
  scrollY: 12.5,
  scrollTop: 12.5,
  scrollHeight: 1400,
  bodyScrollHeight: 1388,
  units: { vh: 844, svh: 797, dvh: 797, lvh: 844 },
  windowH: 844,
  safe: { top: 47, right: 0, bottom: 34, left: 0 },
  kbInset: "0px",
  editing: false,
  scrollLock: null,
  installed: true,
  shell: [
    { name: ".app", bottom: 844 },
    { name: ".ops-page", bottom: 797.33 },
    { name: ".side-foot", bottom: 802 },
  ],
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
};

const valueOf = (r: ScreenReading, label: string): string | undefined => screenRows(r).find((row) => row.label === label)?.value;
const change = (label: string, from: string, to: string): ScreenChange => ({ label, from, to });

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-scroll-lock");
});

describe("px", () => {
  it("keeps a whole figure whole and a part to two places", () => {
    expect(px(844)).toBe("844");
    expect(px(797.3333)).toBe("797.33");
    expect(px(2.625)).toBe("2.63");
  });
});

describe("screenRows", () => {
  it("says every figure of a reading, in order", () => {
    expect(screenRows(PHONE)).toEqual([
      { label: "Window", value: "390 × 797" },
      { label: "Screen", value: "390 × 844 @3x" },
      { label: "Visual viewport", value: "390 × 797, scale 1" },
      { label: "Visual offsetTop / pageTop", value: "0 / 12.5" },
      { label: "Document", value: "797" },
      { label: "scrollY / scrollTop", value: "12.5 / 12.5" },
      { label: "Scroll height root / body", value: "1400 / 1388" },
      { label: "vh / svh / dvh / lvh", value: "844 / 797 / 797 / 844" },
      { label: "--window-h", value: "844" },
      { label: "Safe area t / r / b / l", value: "47 / 0 / 34 / 0" },
      { label: "--kb-inset", value: "0px" },
      { label: "Editing", value: "No" },
      { label: "data-scroll-lock", value: "unset" },
      { label: "Installed", value: "Yes" },
      { label: "Shell .app", value: "bottom 844 of 797" },
      { label: "Shell .ops-page", value: "bottom 797.33 of 797" },
      { label: "Shell .side-foot", value: "bottom 802 of 797" },
      { label: "User agent", value: PHONE.userAgent },
    ]);
  });

  it("says none for what the browser or the page does not have", () => {
    const bare: ScreenReading = { ...PHONE, visual: null, units: { vh: 844, svh: null, dvh: null, lvh: null }, kbInset: "", installed: false, shell: [{ name: "foot", bottom: null }] };
    expect(valueOf(bare, "Visual viewport")).toBe("none");
    expect(valueOf(bare, "Visual offsetTop / pageTop")).toBe("none");
    expect(valueOf(bare, "vh / svh / dvh / lvh")).toBe("844 / none / none / none");
    expect(valueOf(bare, "--kb-inset")).toBe("unset");
    expect(valueOf(bare, "Installed")).toBe("No");
    expect(valueOf(bare, "Shell foot")).toBe("none");
  });

  it("says a held scroll lock and a field in focus", () => {
    expect(valueOf({ ...PHONE, scrollLock: "" }, "data-scroll-lock")).toBe("on");
    expect(valueOf({ ...PHONE, scrollLock: "gutter" }, "data-scroll-lock")).toBe("gutter");
    expect(valueOf({ ...PHONE, editing: true }, "Editing")).toBe("Yes");
  });
});

describe("shortValue", () => {
  it("cuts a long value to one short line and leaves a short one whole", () => {
    expect(shortValue("390 × 797")).toBe("390 × 797");
    expect(shortValue(PHONE.userAgent)).toBe("Mozilla/5.0 (iPhone; CPU iP…");
    expect(shortValue(PHONE.userAgent)).toHaveLength(28);
  });
});

describe("screenChanges", () => {
  it("is the rows whose value moved, from and to", () => {
    const after = screenRows({ ...PHONE, window: { width: 390, height: 844 }, kbInset: "291px" });
    expect(screenChanges(screenRows(PHONE), after)).toEqual([
      change("Window", "390 × 797", "390 × 844"),
      change("--kb-inset", "0px", "291px"),
      change("Shell .app", "bottom 844 of 797", "bottom 844 of 844"),
      change("Shell .ops-page", "bottom 797.33 of 797", "bottom 797.33 of 844"),
      change("Shell .side-foot", "bottom 802 of 797", "bottom 802 of 844"),
    ]);
    expect(screenChanges(screenRows(PHONE), screenRows(PHONE))).toEqual([]);
  });

  it("says none for a row that came or went", () => {
    const before = [{ label: "Shell foot", value: "none" }];
    const after = [{ label: "Shell .side-foot", value: "bottom 802 of 797" }];
    expect(screenChanges(before, after)).toEqual([change("Shell .side-foot", "none", "bottom 802 of 797")]);
    expect(screenChanges(after, before)).toEqual([change("Shell .side-foot", "bottom 802 of 797", "none")]);
  });
});

describe("logChanges", () => {
  it("adds an entry, the newest last, and keeps the last eight", () => {
    let log: ScreenLogEntry[] = [];
    for (let i = 0; i < 12; i++) log = logChanges(log, i, [change(i % 2 ? "Window" : "--kb-inset", String(i), String(i + 1))]);
    expect(LOG_KEEP).toBe(8);
    expect(log.map((e) => e.at)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("keeps a scroll under way as one entry, from its start to where it is", () => {
    let log = logChanges([], 1000, [change("--kb-inset", "0px", "291px")]);
    log = logChanges(log, 5000, [change("scrollY / scrollTop", "0 / 0", "40 / 40")]);
    log = logChanges(log, 5016, [change("scrollY / scrollTop", "40 / 40", "95 / 95")]);
    expect(log).toEqual([
      { at: 1000, changes: [change("--kb-inset", "0px", "291px")] },
      { at: 5016, changes: [change("scrollY / scrollTop", "0 / 0", "95 / 95")] },
    ]);
  });

  it("keeps a keyboard that came and went as two entries, however fast", () => {
    const up = change("--kb-inset", "0px", "291px");
    const down = change("--kb-inset", "291px", "0px");
    expect(logChanges(logChanges([], 1000, [up]), 1300, [down]).map((e) => e.changes)).toEqual([[up], [down]]);
    expect(logChanges(logChanges([], 1000, [up]), 9000, [down]).map((e) => e.changes)).toEqual([[up], [down]]);
  });

  it("starts a new entry for the same rows after a pause", () => {
    const log = logChanges(logChanges([], 1000, [change("Window", "a", "b")]), 1000 + LOG_BURST_MS, [change("Window", "b", "c")]);
    expect(log.map((e) => e.at)).toEqual([1000, 1000 + LOG_BURST_MS]);
  });

  it("is unchanged by no change", () => {
    const log = [{ at: 1, changes: [change("Window", "a", "b")] }];
    expect(logChanges(log, 2, [])).toEqual(log);
  });
});

describe("clock, logLine", () => {
  it("say the time to the second, then each row from and to", () => {
    const at = new Date(2026, 0, 2, 9, 5, 7);
    expect(clock(at)).toBe("09:05:07");
    expect(logLine({ at: at.getTime(), changes: [change("Window", "390 × 797", "390 × 844"), change("--kb-inset", "291px", "0px")] })).toBe("09:05:07 Window 390 × 797 → 390 × 844; --kb-inset 291px → 0px");
  });
});

describe("screenText", () => {
  it("is a line a row, the user agent whole, then the changes", () => {
    const rows = screenRows(PHONE);
    const bare = screenText(rows).split("\n");
    expect(bare).toHaveLength(rows.length + 1);
    expect(bare[0]).toBe("Window: 390 × 797");
    expect(bare.at(-2)).toBe(`User agent: ${PHONE.userAgent}`);
    expect(bare.at(-1)).toBe("Changes: none");
    const at = new Date(2026, 0, 2, 9, 5, 7).getTime();
    const logged = screenText(rows, [{ at, changes: [change("--kb-inset", "291px", "0px")] }]).split("\n");
    expect(logged.slice(-2)).toEqual(["Changes:", "09:05:07 --kb-inset 291px → 0px"]);
  });
});

describe("readScreen", () => {
  it("reads the window, the root's marks and the shell's boxes, and leaves nothing behind", () => {
    document.documentElement.style.setProperty("--kb-inset", "12px");
    document.documentElement.setAttribute("data-scroll-lock", "");
    const app = document.createElement("div");
    app.className = "app";
    app.getBoundingClientRect = () => ({ height: 700, bottom: 700 }) as DOMRect;
    const field = document.createElement("input");
    document.body.append(app, field);
    const probe = mountProbe(document);
    expect(document.querySelector("[data-screen-probe]")).not.toBeNull();
    const r = readScreen(window, probe);
    expect(r.window).toEqual({ width: window.innerWidth, height: window.innerHeight });
    expect(r.kbInset).toBe("12px");
    expect(r.scrollLock).toBe("");
    expect(r.scrollY).toBe(0);
    expect(r.editing).toBe(false);
    field.focus();
    expect(readScreen(window, probe).editing).toBe(true);
    expect(r.installed).toBe(false);
    expect(r.shell).toEqual([
      { name: ".app", bottom: 700 },
      { name: ".ops-page", bottom: null },
      { name: "foot", bottom: null },
    ]);
    expect(r.userAgent).toBe(navigator.userAgent);
    probe.remove();
    expect(document.querySelector("[data-screen-probe]")).toBeNull();
  });

  it("names the last docked foot that is drawn", () => {
    for (const cls of ["side-foot", "chats-composer"]) {
      const el = document.createElement("div");
      el.className = cls;
      el.getBoundingClientRect = () => ({ height: 40, bottom: cls === "side-foot" ? 800 : 780 }) as DOMRect;
      document.body.append(el);
    }
    const probe = mountProbe(document);
    expect(readScreen(window, probe).shell.at(-1)).toEqual({ name: ".chats-composer", bottom: 780 });
    probe.remove();
  });
});

describe("watchScreen", () => {
  it("reads again a frame after a resize, a scroll or the focus moving, once for a burst, until stopped", () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void delete frames[id - 1]);
    const run = (): void => frames.splice(0).forEach((cb) => cb?.(0));
    const read = vi.fn();
    const stop = watchScreen(window, read);
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("orientationchange"));
    window.dispatchEvent(new Event("scroll"));
    run();
    expect(read).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event("focusin"));
    run();
    expect(read).toHaveBeenCalledTimes(2);
    stop();
    window.dispatchEvent(new Event("resize"));
    run();
    expect(read).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });
});
