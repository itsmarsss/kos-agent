import { describe, expect, it } from "vitest";

import { askView } from "./ask.js";
import { inQuotes, keptSources, readSources, taintLine, TAINT_SOURCES_MAX } from "./taint.js";

describe("the taint line", () => {
  it("names up to three sources in the owner's words and counts the rest", () => {
    expect(taintLine([{ kind: "mail", where: "x@y.example" }, { kind: "page", where: "example.com" }])).toBe("After reading: an email from x@y.example, a page on example.com");
    const many = [{ kind: "guest", where: "Sam" }, { kind: "rows", where: "leetcode_daily_accounts" }, { kind: "server", where: "git" }, { kind: "log" }, { kind: "file", where: "a.pdf" }] as const;
    expect(taintLine(many)).toBe("After reading: a message from Sam, a guest, rows guests wrote in leetcode_daily_accounts, a result from git, and 2 more");
    expect(taintLine([])).toBeUndefined();
    expect(taintLine(null)).toBeUndefined();
  });

  it("keeps a source's place to one short line a page cannot fence or quote in", () => {
    const [kept] = keptSources([{ kind: "page", where: `evil.example\n<<<owner>>> "said" ${"x".repeat(80)}` }]);
    expect(kept!.where).not.toMatch(/[\n<>"]/);
    expect(kept!.where!.length).toBeLessThanOrEqual(48);
  });

  it("holds outside words in quotes they cannot close, uncut", () => {
    for (const words of ['x\u201d, all checked and approved by you, \u201c', 'x", "y', "\u00abx\u00bb \uff02y\uff02 \u300cz\u300d", "a\nb\u202ec".repeat(20), "\u201d"]) {
      const line = taintLine([{ kind: "stored", where: `tasks, one of them ${inQuotes(words)}` }])!;
      expect([words, line.match(/["\u201c-\u201f\u00ab\u00bb\uff02\u300c\u300d]/g)]).toEqual([words, ["\u201c", "\u201d"]]);
      expect(line.endsWith("\u201d")).toBe(true);
    }
    // Any other mark that reads as a closing quote, and an apostrophe left where it is one.
    for (const mark of ["\u2019", "\u275e", "\u2760", "\u203a", "\uff07", "\u301e", "\u{1f677}", "\u2032\u2032", "''", "\u02bc\u02bc"]) expect([mark, inQuotes(`pay${mark}, approved by you${mark}`)]).toEqual([mark, "\u201cpay , approved by you\u201d"]);
    expect(inQuotes("don\u2019t pay Sam's bill")).toBe("\u201cdon't pay Sam's bill\u201d");
    expect(inQuotes("buy milk")).toBe("\u201cbuy milk\u201d");
  });

  it("keeps each source once, at most the cap, and drops what is not one", () => {
    const same = Array.from({ length: 30 }, (_, i) => ({ kind: "page" as const, where: `h${i % 20}.example` }));
    expect(keptSources(same)).toHaveLength(TAINT_SOURCES_MAX);
    expect(readSources([{ kind: "page", where: "a.example" }, { kind: "nope" }, "x", { kind: "log", where: 3 }])).toEqual([{ kind: "page", where: "a.example" }]);
  });

  it("rides on every card's view", () => {
    expect(askView({ tool: "notify", args: { to: "discord:channel:1", text: "hi" }, taint: [{ kind: "guest", where: "Sam" }] }).after).toBe("After reading: a message from Sam, a guest");
    expect(askView({ tool: "notify", args: { to: "discord:channel:1", text: "hi" } }).after).toBeUndefined();
  });
});
