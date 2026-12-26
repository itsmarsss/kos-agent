import { describe, expect, it } from "vitest";

import { ASK, autoLeft, leftWords, liveMode, modeLabel, modeTip, parseChatMode, spanOf, untilOf } from "./chatmode.js";

const NOW = 1_700_000_000_000;

describe("chat mode", () => {
  it("reads as Ask once Auto's time is up", () => {
    expect(liveMode({ mode: "auto", until: NOW + 1 }, NOW)).toEqual({ mode: "auto", until: NOW + 1 });
    expect(liveMode({ mode: "auto", until: NOW }, NOW)).toBe(ASK);
    expect(liveMode({ mode: "auto", until: "task" }, NOW).mode).toBe("auto");
    expect(liveMode(undefined, NOW)).toBe(ASK);
  });

  it("takes only a real mode off the wire", () => {
    expect(parseChatMode({ mode: "auto", until: "task", sessions: true })).toEqual({ mode: "auto", until: "task", sessions: true });
    expect(parseChatMode({ mode: "auto", until: -5, sessions: "yes" })).toEqual({ mode: "auto" });
    expect(parseChatMode({ mode: "ask", sessions: true })).toBe(ASK);
    expect(parseChatMode({ mode: "yolo" })).toBeUndefined();
    expect(parseChatMode("auto")).toBeUndefined();
  });

  it("sets and names spans", () => {
    expect(untilOf("8h", NOW)).toBe(NOW + 8 * 3_600_000);
    expect(untilOf("task", NOW)).toBe("task");
    expect(untilOf("off", NOW)).toBeUndefined();
    expect(spanOf({ mode: "auto", until: untilOf("8h", NOW)! }, NOW)).toBe("8h");
    // An hour or less left may be the end of either.
    expect(spanOf({ mode: "auto", until: untilOf("1h", NOW)! }, NOW)).toBe("timed");
    expect(spanOf({ mode: "auto" }, NOW)).toBe("off");
  });

  it("labels the chip with what is left", () => {
    expect(modeLabel(ASK, NOW)).toBe("Ask");
    expect(modeLabel({ mode: "auto" }, NOW)).toBe("Auto");
    expect(modeLabel({ mode: "auto", until: "task" }, NOW)).toBe("Auto · this task");
    expect(modeLabel({ mode: "auto", until: NOW + 7 * 3_600_000 + 40 * 60_000 }, NOW)).toBe("Auto · 7h 40m");
    expect(modeLabel({ mode: "auto", until: NOW - 1 }, NOW)).toBe("Ask");
    expect(leftWords(30_000)).toBe("under a minute");
    expect(leftWords(45 * 60_000)).toBe("45m");
    // Just set, and read a moment later.
    expect([leftWords(3_600_000 - 1_500), leftWords(8 * 3_600_000 - 1_500), leftWords(60_000)]).toEqual(["1h", "8h", "1m"]);
  });
});

describe("the chip's words", () => {
  it("say what is left of Auto, and nothing where there is no end to say", () => {
    expect(autoLeft({ mode: "auto", until: NOW + 460 * 60_000 }, NOW)).toBe("7h 40m");
    expect(autoLeft({ mode: "auto", until: "task" }, NOW)).toBe("this task");
    for (const none of [{ mode: "auto" }, { mode: "auto", until: NOW }, ASK] as const) expect(autoLeft(none, NOW)).toBe("");
  });

  it("name the mode and what it does in the tooltip", () => {
    expect(modeTip(ASK, NOW)).toMatch(/^Ask: /);
    expect(modeTip({ mode: "auto", until: NOW + 60 * 60_000 }, NOW)).toMatch(/^Auto · 1h.*: /);
  });
});
