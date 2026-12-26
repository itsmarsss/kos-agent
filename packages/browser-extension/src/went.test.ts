import { describe, expect, it } from "vitest";

import { TAKE_MS, Wents } from "./went.js";

const words = (w: { words: { words: string } }[]): string[] => w.map((x) => x.words.words);

describe("messages that went from the panel", () => {
  it("gives back each KOS did not take in its time, and none it did", () => {
    const went = new Wents();
    went.add("a", { words: "one" }, 0);
    went.add("b", { words: "two" }, 5);
    went.taken("a", "one");
    expect(went.next()).toBe(TAKE_MS + 5);
    expect(words(went.late(TAKE_MS))).toEqual([]);
    expect(words(went.late(TAKE_MS + 5))).toEqual(["two"]);
    expect(went.next()).toBeUndefined();
    // Taken, it can still fail; once, and then it is here no more.
    expect(went.back("a", "one")?.words.words).toBe("one");
    expect(went.back("a", "one")).toBeUndefined();
  });

  it("knows a message its chat already had the words of from the one before", () => {
    const went = new Wents();
    went.shown("a", ["yes"]);
    went.add("a", { words: "yes" }, 0);
    went.add("a", { words: "yes" }, 0);
    went.shown("a", ["yes"]);
    went.shown("b", ["yes", "yes", "yes"]);
    went.shown("a", ["yes", "yes"]);
    expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
  });

  it("never takes an older line with the same words for one that went to a chat already left", () => {
    const went = new Wents();
    went.shown("a", ["yes"]);
    went.shown("b", []);
    went.add("a", { words: "yes" }, 0);
    // Not late yet, and given back: the chat has the older one alone.
    expect(went.shown("a", ["yes"])).toEqual([]);
    expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
    expect(went.shown("a", ["yes"])).toEqual([]);
    expect(words(went.shown("a", ["yes", "yes"]))).toEqual(["yes"]);
  });

  it("goes by KOS's word alone in a chat whose lines are not known", () => {
    const went = new Wents();
    went.add("a", { words: "yes" }, 0);
    went.add(null, { words: "go on" }, 0);
    went.shown("a", ["yes"]);
    expect(words(went.late(TAKE_MS))).toEqual(["yes", "go on"]);
    expect(went.shown("a", ["yes", "yes"])).toEqual([]);
    expect(went.taken("a", "yes")?.words.words).toBe("yes");
    // One that gets its chat's name goes by that chat's lines, where they are known by then.
    went.shown("b", ["yes"]);
    went.add(null, { words: "yes" }, 0);
    went.taken("b", "yes");
    went.shown("b", ["yes", "yes"]);
    expect(went.back("b", "yes")).toBeUndefined();
  });

  it("gives one said before its chat had a name that chat's, once KOS says which", () => {
    const went = new Wents();
    went.add(null, { words: "and the lawn" });
    went.taken("c2", "and the lawn");
    expect(went.back("c1", "and the lawn")).toBeUndefined();
    expect(went.back("c2", "and the lawn")?.chat).toBe("c2");
  });

  it("gives long words back whole, though KOS says only what it keeps of them", () => {
    const went = new Wents();
    const long = "a word ".repeat(4_000);
    went.add("a", { words: long });
    expect(went.back("a", long.slice(0, 20_000).trim())?.words.words).toBe(long);
    went.add("a", { words: "a word or two" });
    expect(went.back("a", "a word")).toBeUndefined();
  });

  it("answers for one given back already when KOS had it after all, once, and holds it for what may come of it", () => {
    const went = new Wents();
    went.shown("a", []);
    went.add("a", { words: "one" }, 0);
    went.add("a", { words: "two" }, 0);
    went.late(TAKE_MS);
    expect(went.taken("a", "one")?.words.words).toBe("one");
    expect(went.taken("a", "one")).toBeUndefined();
    expect(went.back("a", "one")?.words.words).toBe("one");
    expect(words(went.shown("a", ["two"]))).toEqual(["two"]);
    expect(went.shown("a", ["two"])).toEqual([]);
  });

  it("waits again from when the line is back", () => {
    const went = new Wents();
    went.add("a", { words: "one" }, 0);
    went.waitAgain(TAKE_MS);
    expect(went.late(TAKE_MS)).toEqual([]);
    expect(words(went.late(2 * TAKE_MS))).toEqual(["one"]);
  });
});
