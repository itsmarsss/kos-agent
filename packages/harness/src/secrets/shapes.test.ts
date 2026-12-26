import { describe, expect, it } from "vitest";

import { cardSpans, luhn, scrubShapes } from "./shapes.js";

describe("scrubShapes", () => {
  it.each([
    ["spaced", "4111 1111 1111 1111"],
    ["dashed", "4111-1111-1111-1111"],
    ["no-break spaces", "4111 1111 1111 1111"],
    ["URL-encoded spaces", "4111%201111%201111%201111"],
    ["a 15-digit Amex", "378282246310005"],
  ])("masks a Luhn-valid card %s", (_how, card) => {
    expect(scrubShapes(`pay with ${card} today`).text).toMatch(/^pay with \[secret card ••\d{4}\] today$/);
  });

  it("leaves numbers that fail Luhn, are too short, or sit in a longer number", () => {
    for (const text of ["4111 1111 1111 1112", "411111111111", "94111111111111111119999"]) expect(scrubShapes(text).text).toBe(text);
  });

  it.each(["sk-proj0123456789abcdefABCD", "sk_live_abcdefgh12", "sk_test_abcdefgh12", "ghp_0123456789abcdefghij", "gho_0123456789abcdefghij", "github_pat_0123456789abcdefghij_x", "xoxb-1234567890-abc", "AKIAIOSFODNN7EXAMPLE", "AIzaSyA0123456789abcdefghijklmnopqrstuv", "glpat-0123456789abcdefghij"])("masks a key shaped %s", (key) => {
    expect(scrubShapes(`key=${key};`).text).toBe("key=[secret key];");
  });

  it("leaves the prefixes as words", () => {
    for (const text of ["ask-me", "the sk-learn docs", "AKIA alone", "risk_live_x"]) expect(scrubShapes(text).text).toBe(text);
  });

  it("checks Luhn", () => {
    expect(luhn("4242424242424242")).toBe(true);
    expect(luhn("4242424242424241")).toBe(false);
  });
});

/** The first number from `start` up that passes Luhn: a timestamp or an id that would look like a card. */
function luhnFrom(start: bigint): string {
  for (let n = start; ; n++) if (luhn(String(n))) return String(n);
}

describe("scrubShapes leaves ordinary data alone", () => {
  const stamp = luhnFrom(1763400000000n);
  const snowflake = luhnFrom(123456789012345678n);
  const sixteen = luhnFrom(4000000000000000n);

  it("keeps a Luhn-valid millisecond timestamp and an 18-digit snowflake", () => {
    for (const text of [`at ${stamp}`, `message ${snowflake}`, `<@${snowflake}>`]) expect(scrubShapes(text).text).toBe(text);
  });

  it("keeps bare JSON timestamps and ids, and turns a card there into a string, so JSON still parses", () => {
    const json = `{"at":${stamp},"id":${snowflake},"n":${sixteen},"list":[${sixteen}]}`;
    const out = scrubShapes(json).text;
    const parsed = JSON.parse(out) as { at: number; id: number; n: string; list: string[] };
    expect(out).toContain(`"at":${stamp}`);
    expect(out).toContain(`"id":${snowflake}`);
    expect(parsed.n).toBe(`[secret card ••${sixteen.slice(-4)}]`);
    expect(parsed.list).toEqual([`[secret card ••${sixteen.slice(-4)}]`]);
  });

  it("keeps an unseparated run inside an id or a longer number", () => {
    for (const text of [`id_${sixteen}`, `x${sixteen}`, `${sixteen}abc`, `9${sixteen}`]) expect(scrubShapes(text).text).toBe(text);
  });

  it("still masks a card standing alone, quoted, or written with new separators", () => {
    expect(scrubShapes(`card ${sixteen}`).text).toBe(`card [secret card ••${sixteen.slice(-4)}]`);
    expect(scrubShapes(JSON.stringify({ card: sixteen }))).toMatchObject({ text: `{"card":"[secret card ••${sixteen.slice(-4)}]"}` });
    for (const sep of ["+", "\t", "_", "/", "%C2%A0", " - "]) {
      const written = sixteen.match(/.{4}/g)!.join(sep);
      expect(scrubShapes(`pay ${written} now`).text).toBe(`pay [secret card ••${sixteen.slice(-4)}] now`);
    }
  });
});

describe("scrubShapes finds a card pasted with more around it", () => {
  it.each([
    ["an expiry after", "4111 1111 1111 1111 12/27", "[secret card ••1111] 12/27"],
    ["a CVV after", "4111111111111111 123", "[secret card ••1111] 123"],
    ["an expiry with no slash after", "4111-1111-1111-1111 0427", "[secret card ••1111] 0427"],
    ["tabs", "4111\t1111\t1111\t1111\t12/27", "[secret card ••1111]\t12/27"],
    ["a numbered list marker", "1. 4111 1111 1111 1111", "1. [secret card ••1111]"],
    ["a hash list marker", "#2 4111 1111 1111 1111", "#2 [secret card ••1111]"],
    ["an expiry before", "exp 12/27 4111 1111 1111 1111", "exp 12/27 [secret card ••1111]"],
  ])("with %s", (_how, text, masked) => {
    expect(scrubShapes(text).text).toBe(masked);
  });
});

/** A made-up generator, seeded: the same runs each time. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), (s >>> 8) % n);
}

describe("scrubShapes finds every card in a run of numbers", () => {
  it.each([
    ["two", "4242 4242 4242 4242 5555 5555 5555 4444", "[secret card ••4242] [secret card ••4444]"],
    ["an Amex and a Visa", "3782 822463 10005 / 4242 4242 4242 4242", "[secret card ••0005] / [secret card ••4242]"],
    ["a row number, an expiry and a CVC around one", "row 3 4242 4242 4242 4242 12/27 123", "row 3 [secret card ••4242] 12/27 123"],
    ["a list marker, an expiry and a CVC around one", "3. 4242 4242 4242 4242 12/27 123", "3. [secret card ••4242] 12/27 123"],
    ["an expiry and a CVC between two", "4242424242424242 12/27 123 5555-5555-5555-4444 01/28 457", "[secret card ••4242] 12/27 123 [secret card ••4444] 01/28 457"],
    ["three, a dash, a slash and encoded spaces between", "1 4242-4242-4242-4242 - 5555%205555%205555%204444/378282246310005 9", "1 [secret card ••4242] - [secret card ••4444]/[secret card ••0005] 9"],
    ["the same one twice, dotted, which cannot be told apart", "4242.4242.4242.4242.4242.4242.4242.4242", "[secret card ••4242]"],
    ["a four-digit number before one, which passes with its first twelve", "pin 4022 5555 5555 5555 4444", "pin [secret card ••4444]"],
    ["a 14-digit Diners between numbers", "7 3056 930902 5904 8", "7 [secret card ••5904] 8"],
  ])("%s", (_how, text, masked) => {
    expect(scrubShapes(`${text}\n`)).toEqual({ text: `${masked}\n`, hits: new Map([["card", masked.split("[").length - 1]]) });
  });

  it("quotes a card in JSON only where it is the whole of a number", () => {
    const pair = `"4242 4242 4242 4242 5555 5555 5555 4444"`;
    const out = scrubShapes(`{"one":4242424242424242,"two":${pair},"list":[4242424242424242,5555555555554444]}`).text;
    expect(JSON.parse(out)).toEqual({ one: "[secret card ••4242]", two: "[secret card ••4242] [secret card ••4444]", list: ["[secret card ••4242]", "[secret card ••4444]"] });
  });

  it("leaves rows of years, dates, times, phone numbers and prices, and a number in a card's shape that is none", () => {
    for (const text of [
      Array.from({ length: 60 }, (_, i) => 1971 + i).join(" "),
      "2024-01-15 2024-02-15 2024-03-15 2024-04-15",
      "2026-12-25 09:30 10:45 / 2026-12-26 11:00",
      "416-555-0142 / 416-555-0199",
      "19.99 24.50 1200.00 7.25 1349.00 88.40",
      "3 4242 4242 4242 4241 12/27 124",
      "3 1242 4242 4242 4248 12/27 124",
    ]) expect(scrubShapes(text).text).toBe(text);
  });
});

describe("a run of numbers at random", () => {
  /** The one card the rule before looked for: the longest leading or trailing span that passes, by its groups. */
  const atAnEnd = (groups: string[]): [number, number] | undefined => {
    let best: [number, number] | undefined;
    const length = ([from, to]: [number, number]): number => groups.slice(from, to).join("").length;
    const spans = [...groups.map((_, i): [number, number] => [0, i + 1]), ...groups.map((_, i): [number, number] => [groups.length - 1 - i, groups.length]).slice(0, -1)];
    for (const span of spans) {
      const n = length(span);
      if (n >= 13 && n <= 19 && luhn(groups.slice(...span).join("")) && (!best || n > length(best))) best = span;
    }
    return best;
  };
  /** Which of the groups a scrubbed run still shows: the others are in a label, `cards` of them. */
  const shownOf = (groups: string[], out: string): { shown: boolean[]; cards: number } => {
    const parts = out.replace(/\[secret card ••\d{4}\]/g, "#").split(" ");
    const shown = groups.map(() => false);
    // From the front up to the first label, from the back to the last; what stands between two labels is checked by its words.
    for (let i = 0; i < parts.length && parts[i] !== "#"; i++) shown[i] = parts[i] === groups[i];
    for (let i = 1; i <= parts.length && parts.at(-i) !== "#"; i++) shown[groups.length - i] = parts.at(-i) === groups.at(-i);
    return { shown, cards: parts.filter((p) => p === "#").length };
  };
  const digits = (roll: (n: number) => number, n: number): string => Array.from({ length: n }, () => String(roll(10))).join("");

  it("shows nothing the look at its two ends masked, and masks no fewer cards", () => {
    const roll = dice(5);
    const layouts = [[4, 4, 4, 4], [4, 6, 5], [4, 6, 4], [16]];
    let before = 0;
    let now = 0;
    for (let i = 0; i < 6_000; i++) {
      const most = 1 + roll(4);
      const groups = Array.from({ length: 2 + roll(30) }, () => (roll(12) ? [digits(roll, 1 + roll(most))] : layouts[roll(4)]!.map((n) => digits(roll, n)))).flat();
      if (groups.length < 2) continue;
      const { shown, cards } = shownOf(groups, scrubShapes(groups.join(" ")).text);
      const old = atAnEnd(groups);
      if (old) before += 1;
      now += cards;
      expect(cards, groups.join(" ")).toBeGreaterThanOrEqual(old ? 1 : 0);
      if (old) expect(shown.slice(...old).some(Boolean), groups.join(" ")).toBe(false);
    }
    expect(before).toBeGreaterThan(500);
    expect(now).toBeGreaterThan(before);
  });

  it("finds no more than before in rows of years, dates, times, phone numbers and prices", () => {
    const roll = dice(3);
    const two = (n: number): string => String(1 + roll(n)).padStart(2, "0");
    const kinds = [() => [String(1900 + roll(150))], () => [String(1990 + roll(60)), two(12), two(28)], () => [two(23), two(59)], () => [digits(roll, 3), digits(roll, 3), digits(roll, 4)], () => [String(1 + roll(9_000)), digits(roll, 2)]];
    for (let i = 0; i < 6_000; i++) {
      const kind = kinds[i % kinds.length]!;
      const groups = Array.from({ length: 2 + roll(20) }, kind).flat();
      expect(scrubShapes(groups.join(" ")).hits.get("card") ?? 0, groups.join(" ")).toBe(atAnEnd(groups) ? 1 : 0);
    }
  });

  it("never leaves a card's last four after a four-digit number before it", () => {
    const roll = dice(13);
    let joined = 0;
    for (let i = 0; i < 6_000; i++) {
      const body = `4${digits(roll, 14)}`;
      const card = (body + String([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((d) => luhn(body + String(d))))).match(/.{4}/g)!;
      const before = `4${digits(roll, 3)}`;
      const out = scrubShapes(`${before} ${card.join(" ")} ok`).text;
      if (luhn([before, ...card.slice(0, 3)].join(""))) joined += 1;
      expect(out, `${before} ${card.join(" ")}`).toMatch(new RegExp(`^(?:${before} )?\\[secret card ••${card[3]!}\\] ok$`));
    }
    expect(joined).toBeGreaterThan(300);
  });

  it("shows no card of two or three among small numbers, however they are written", () => {
    const roll = dice(9);
    const card = (): string => {
      const [start, sizes] = ([["4", [4, 4, 4, 4]], ["55", [4, 4, 4, 4]], ["37", [4, 6, 5]], ["36", [4, 6, 4]]] as const)[roll(4)]!;
      const length = sizes.reduce((a, b) => a + b, 0);
      const body = start + digits(roll, length - start.length - 1);
      const number = body + String([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((d) => luhn(body + String(d))));
      if (!roll(3)) return number;
      const gap = [" ", "-", ".", "%20"][roll(4)]!;
      let at = 0;
      return sizes.map((n) => number.slice(at, (at += n))).join(gap);
    };
    for (let i = 0; i < 6_000; i++) {
      const cards = Array.from({ length: 1 + roll(3) }, card);
      const gap = (): string => [" ", " - ", "/", " 12/27 123 ", " 7 "][roll(5)]!;
      const text = `${["", "3 ", "3. ", "12/27 "][roll(4)]!}${cards.map((c) => c + gap()).join("")}`;
      const out = scrubShapes(text).text;
      for (const c of cards) expect(out, text).not.toContain(c);
    }
  });

  it("tries no more spans of it than a card has digits, from each end", () => {
    expect([...cardSpans(15_000)]).toHaveLength(38);
    const row = "0 1 1 0 ".repeat(7_500).trim();
    expect(scrubShapes(row).hits.get("card") ?? 0).toBeLessThanOrEqual(1);
    expect([...cardSpans(3)]).toEqual([[0, 1], [0, 2], [0, 3], [2, 3], [1, 3]]);
  });
});
