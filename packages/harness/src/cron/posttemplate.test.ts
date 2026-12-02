import { describe, expect, it } from "vitest";

import { escapeValue, fillPostTemplate, parsePostTemplate, placeholders, POST_TOTAL_MAX } from "./posttemplate.js";

const board = parsePostTemplate({
  text: "**Daily {day}**\n{title} · {difficulty}\n{url}",
  query: "SELECT day, title, difficulty, url FROM t",
  to: "discord:channel:42",
});

describe("escapeValue for Discord", () => {
  const esc = (v: unknown, max = 200): string => escapeValue(v, "discord", max);

  it("keeps a plain title as it reads", () => {
    expect(esc("Stone Removal Game")).toBe("Stone Removal Game");
  });

  it("defuses a masked link, so it shows as words and a bracketed address", () => {
    expect(esc("[free nitro](https://evil.example/x)")).toBe("\\[free nitro\\]\\(<https://evil.example/x>\\)");
  });

  it("brackets a bare address, so Discord draws no preview of it", () => {
    expect(esc("see https://evil.example/a_b?q=1.")).toBe("see <https://evil.example/a%5Fb?q=1>\\.");
    expect(esc("http://a")).toBe("<http://a>");
  });

  it("defuses @everyone, @here, a user ping and a role ping", () => {
    expect(esc("@everyone @here <@123> <@!123> <@&456>")).toBe("\\@everyone \\@here \\<\\@123\\> \\<\\@!123\\> \\<\\@&456\\>");
  });

  it("defuses a channel mention, a custom emoji and a timestamp", () => {
    expect(esc("<#9> <:pog:1> <t:1:R>")).toBe("\\<\\#9\\> \\<:pog:1\\> \\<t:1:R\\>");
  });

  it("keeps a code fence from opening, and a value's lines from breaking the layout", () => {
    expect(esc("```\nfake board\n```")).toBe("\\`\\`\\` fake board \\`\\`\\`");
  });

  it("defuses emphasis, spoilers, quotes, headings, subtext and lists", () => {
    expect(esc("**bold** __u__ ~~s~~ ||spoiler|| > quote")).toBe("\\*\\*bold\\*\\* \\_\\_u\\_\\_ \\~\\~s\\~\\~ \\|\\|spoiler\\|\\| \\> quote");
    expect(esc("# Heading")).toBe("\\# Heading");
    expect(esc("-# small")).toBe("\\-\\# small");
    expect(esc("1. first")).toBe("1\\. first");
  });

  it("drops direction overrides, zero-width characters and blank fillers", () => {
    expect(esc("a‮b​c\u0000d")).toBe("a b c d");
    expect(esc("ㅤ⠀ᅟ@everyone")).toBe("\\@everyone");
  });

  it("shows an invite or a gift as words, bare or as an address, so Discord draws no card", () => {
    expect(esc("join discord.gg/abc")).toBe("join discord\\.gg/abc");
    expect(esc("https://discord.gg/abc")).toBe("https://discord\\.gg/abc");
    expect(esc("https://discord.com/invite/abc")).toBe("https://discord\\.com/invite/abc");
    expect(esc("https://discord.gift/abc")).toBe("https://discord\\.gift/abc");
    expect(esc("https://DISCORD.com//%69nvite/abc")).toBe("https://DISCORD\\.com//\\%69nvite/abc");
    expect(esc("50% off")).toBe("50\\% off");
  });

  it("encodes markup inside a bracketed address, and shows as words one with a user or an odd host", () => {
    expect(esc("https://ok.example/a(b)*c~d|e[f]g")).toBe("<https://ok.example/a%28b%29%2Ac%7Ed%7Ce%5Bf%5Dg>");
    expect(esc("https://user@evil.example/")).toBe("https://user\\@evil\\.example/");
    expect(esc("http://[::1]/x")).toBe("http://\\[::1\\]/x");
  });

  it("keeps a leading plus from becoming a list", () => {
    expect(esc("+ item")).toBe("\\+ item");
  });

  it("cuts a long value to its cap", () => {
    expect(esc("x".repeat(50), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("shows nothing for a null", () => {
    expect(esc(null)).toBe("");
  });
});

describe("escapeValue for a plain surface", () => {
  it("keeps the words, on one line and cut", () => {
    expect(escapeValue("*hi*\nthere", "plain", 200)).toBe("*hi* there");
  });
});

describe("fillPostTemplate", () => {
  it("fills the text from the row, escaping only the values", () => {
    const row = { day: "2026-11-30", title: "Two_Sum", difficulty: "Easy", url: "https://leetcode.com/problems/two-sum/" };
    expect(fillPostTemplate(board, row)).toBe("**Daily 2026\\-11\\-30**\nTwo\\_Sum · Easy\n<https://leetcode.com/problems/two-sum/>");
  });

  it("refuses a placeholder the query does not return", () => {
    expect(() => fillPostTemplate(board, { day: "d", title: "t", difficulty: "e" })).toThrow(/\{url\}/);
  });

  it("cuts the values shorter until the post fits", () => {
    const wide = parsePostTemplate({ text: "{a}{b}{c}{d}{e}{f}{g}{h}{i}{j}{k}", query: "SELECT 1", to: "channel:1", fieldMax: 1000 });
    const row = Object.fromEntries("abcdefghijk".split("").map((k) => [k, "y".repeat(1000)]));
    const text = fillPostTemplate(wide, row);
    expect(text.length).toBeLessThanOrEqual(POST_TOTAL_MAX);
    expect(text).toContain("…");
  });
});

describe("parsePostTemplate", () => {
  it("defaults the per-value cap", () => {
    expect(board.fieldMax).toBe(200);
  });

  it("refuses a query that writes", () => {
    expect(() => parsePostTemplate({ text: "x", query: "DELETE FROM t", to: "channel:1" })).toThrow(/read-only/);
    expect(() => parsePostTemplate({ text: "x", query: "SELECT 1; DROP TABLE t", to: "channel:1" })).toThrow(/read-only/);
  });

  it("refuses a destination notify would not take, and keys it does not know", () => {
    expect(() => parsePostTemplate({ text: "x", query: "SELECT 1", to: "12345" })).toThrow(/destination/);
    expect(() => parsePostTemplate({ text: "x", query: "SELECT 1", to: "channel:1", card: {} })).toThrow(/not card/);
  });

  it("refuses a placeholder inside a link's address", () => {
    expect(() => parsePostTemplate({ text: "[here]({url})", query: "SELECT 1", to: "channel:1" })).toThrow(/inside a link/);
    expect(() => parsePostTemplate({ text: "<https://x.example/{slug}>", query: "SELECT 1", to: "channel:1" })).toThrow(/inside a link/);
    expect(() => parsePostTemplate({ text: "see https://x.example/{slug}", query: "SELECT 1", to: "channel:1" })).toThrow(/inside a link/);
    expect(() => parsePostTemplate({ text: "{host}https://x.example/", query: "SELECT 1", to: "channel:1" })).toThrow(/inside a link/);
    expect(() => parsePostTemplate({ text: "[{title}](https://x.example)", query: "SELECT 1", to: "channel:1" })).not.toThrow();
    expect(() => parsePostTemplate({ text: "board https://x.example/\n{title}", query: "SELECT 1", to: "channel:1" })).not.toThrow();
  });

  it("names its placeholders once each", () => {
    expect(placeholders("{a} {b} {a}")).toEqual(["a", "b"]);
  });
});
