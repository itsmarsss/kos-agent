import { describe, expect, it } from "vitest";

import { backIn, changed, dictated, EMPTY_DRAFT, keptIn, wordsIn, type Draft } from "./heardbox.js";

const heard = (words: string, d: Draft = EMPTY_DRAFT, duringSession = true): Draft => keptIn(d, { words, why: "working", duringSession, byHand: false }, 100)!;
const typed = (text: string): Draft => changed(EMPTY_DRAFT, text);
const mark = { duringSession: true, at: [100] };

describe("the side panel's box", () => {
  it("is marked from the moment heard words enter it until it is empty, whatever is done to them", () => {
    for (const [words, edited] of [["invoice Alex", "invoice to Alex"], ["it's ready", "tidy the slide"], ["\u628a\u53d1\u7968", "\u8bf7\u628a\u7968"]] as const) {
      const d = changed(heard(words), edited);
      expect(d).toMatchObject({ text: edited, mark });
      for (const blank of ["", " \n"]) expect(changed(d, blank).mark).toBeUndefined();
    }
    expect(typed("mine").mark).toBeUndefined();
  });

  it("emptied, is marked again by two or more heard words coming back whole in one step, and by nothing else", () => {
    const words = "we will send it in the morning, it's late";
    const emptied = changed(heard(words), "");
    for (const own of ["Put the chart in the second slide", "it's fine"]) expect(changed(emptied, own).mark).toBeUndefined();
    // Typed again, a letter at a time, they are the owner's.
    let d = emptied;
    for (let i = 1; i <= words.length; i++) d = changed(d, words.slice(0, i));
    expect(d).toMatchObject({ text: words });
    expect(d.mark).toBeUndefined();
    // Undone, pasted after others, or pasted over a longer draft, once a typed message has gone too.
    const after = changed(changed(emptied, "wait"), "");
    expect(changed(after, words).mark).toEqual(mark);
    expect(changed(changed(after, "say: "), `say: ${words}`).mark).toEqual(mark);
    expect(changed(changed(after, "my own words ".repeat(9)), words).mark).toEqual(mark);
    // One word is in too much of what the owner writes.
    const one = changed(heard("Continue"), "");
    expect(changed(one, "Continue").mark).toBeUndefined();
  });

  it("stands what may be the room's on a line of its own, ahead of the owner's, and their own press after what is there", () => {
    const mine = typed("email Sam the total");
    const cut = { words: "and pay", why: "stopped" as const };
    for (const why of ["stopped", "muted", "offline"] as const) expect(keptIn(mine, { ...cut, why, duringSession: true, byHand: false }, 100), why).toMatchObject({ text: "and pay\nemail Sam the total", mark, byHand: true });
    // The next goes under the last, typed on or not, and never after what the owner writes.
    const two = keptIn(changed(keptIn(mine, { words: "and pay", duringSession: false, byHand: false })!, "and pay\nemail Sam the total!"), { words: "skip the ad", duringSession: true, byHand: false })!;
    expect(two.text).toBe("and pay\nskip the ad\nemail Sam the total!");
    expect(two.muted).toBeUndefined();
    // Heard words alone are gone on from in the order they were said.
    expect(keptIn(heard("make the chart"), { words: "and the key", why: "stopped", duringSession: true, byHand: false })?.text).toBe("make the chart\nand the key");
    // Heard where hands-free takes only Stop, they go in an empty box alone: a typed draft gets neither them nor their mark.
    expect(keptIn(mine, { ...cut, why: "working", duringSession: true, byHand: false })).toBeUndefined();
    expect(keptIn(EMPTY_DRAFT, { ...cut, why: "working", duringSession: true, byHand: false }, 100)).toMatchObject({ text: "and pay", mark });
    expect(keptIn(EMPTY_DRAFT, { ...cut, why: "tookOver", duringSession: false, byHand: false })).toBeUndefined();
    expect(keptIn(mine, { ...cut, duringSession: true, byHand: true }, 100)).toMatchObject({ text: "email Sam the total and pay", mark });
    expect(keptIn(mine, { ...cut, duringSession: false, byHand: false }, 100)).toMatchObject({ text: "email Sam the total and pay", mark: { duringSession: false, at: [100] } });
    expect(keptIn(typed("Notes:\n"), { ...cut, duringSession: false, byHand: true })?.text).toBe("Notes:\nand pay");
    // A mute under it is the owner's own hand, as a Stop is.
    expect(keptIn(mine, { ...cut, why: "muted", duringSession: false, byHand: false })?.text).toBe("email Sam the total and pay");
  });

  it("takes more dictated after what is typed, and all of it is heard from then on", () => {
    const more = dictated(typed("email Sam"), "the total", true, 100);
    expect(more).toMatchObject({ text: "email Sam the total", mark });
    expect(changed(more, "email Sam the total today").mark).toEqual(mark);
    expect(dictated(EMPTY_DRAFT, "the total", false, 100)).toMatchObject({ text: "the total", mark: { duringSession: false, at: [100] } });
  });

  it("takes words given back ahead of what is typed, heard ones with their mark", () => {
    expect(backIn(typed("and pay"), [{ words: "book the flight" }])).toEqual(typed("book the flight\nand pay"));
    expect(backIn(typed("  "), [{ words: "book the flight" }]).text).toBe("book the flight");
    const both = backIn(heard("go on", EMPTY_DRAFT, false), [{ words: "wait" }, { words: "use the Visa", mark: { duringSession: true, at: [7] } }]);
    expect(both.text).toBe("wait\nuse the Visa\ngo on");
    expect(both.mark).toEqual({ duringSession: true, at: [7, 100] });
    // With words of the owner's in them, or beside them, they are not all heard.
    expect(wordsIn(both)).toBe("edited");
    expect(wordsIn(backIn(EMPTY_DRAFT, [{ words: "use the Visa", mark }]))).toBe("heard");
    expect(wordsIn(backIn(EMPTY_DRAFT, [{ words: "use the Visa on file", mark, byHand: true }]))).toBe("edited");
  });
});

describe("what the box holds, for its row", () => {
  it("is heard until the owner's own hand is in it, a file or words of theirs, and typed where nothing was heard", () => {
    expect([wordsIn(EMPTY_DRAFT), wordsIn(EMPTY_DRAFT, true), wordsIn(typed("a"))]).toEqual(["none", "typed", "typed"]);
    expect([wordsIn(heard("book the lab")), wordsIn(heard("book the lab"), true)]).toEqual(["heard", "edited"]);
    // Dictated after what the owner had typed, both are there.
    expect(wordsIn(dictated(typed("Tomorrow:"), "book the lab", false))).toBe("edited");
    expect(wordsIn(dictated(heard("book the lab"), "on Friday", false))).toBe("heard");
    const emptied = changed(dictated(typed("Tomorrow:"), "book the lab", false), "");
    expect([wordsIn(emptied), wordsIn(dictated(emptied, "again", false))]).toEqual(["none", "heard"]);
  });
});
