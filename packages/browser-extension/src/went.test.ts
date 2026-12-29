import { describe, expect, it } from "vitest";

import { TAKE_MS, Wents } from "./went.js";

const lines = (...said: string[]): { text: string }[] => said.map((text) => ({ text }));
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

  it("knows words given back again, as KOS did not hear that they are", () => {
    const went = new Wents();
    expect([went.first("a"), went.first("b"), went.first("a")]).toEqual([true, true, false]);
  });

  it("knows a message its chat already had the words of from the one before", () => {
    const went = new Wents();
    went.shown("a", lines("yes"));
    went.add("a", { words: "yes" }, 0);
    went.add("a", { words: "yes" }, 0);
    went.shown("a", lines("yes"));
    went.shown("b", lines("yes", "yes", "yes"));
    went.shown("a", lines("yes", "yes"));
    expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
  });

  it("never takes an older line with the same words for one that went to a chat already left", () => {
    const went = new Wents();
    went.shown("a", lines("yes"));
    went.shown("b", lines());
    went.add("a", { words: "yes" }, 0);
    // Not late yet, and given back: the chat has the older one alone.
    expect(went.shown("a", lines("yes"))).toEqual([]);
    expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
    expect(went.shown("a", lines("yes"))).toEqual([]);
    expect(words(went.shown("a", lines("yes", "yes")))).toEqual(["yes"]);
  });

  it("goes by KOS's word alone in a chat whose lines are not known", () => {
    const went = new Wents();
    went.add("a", { words: "yes" }, 0);
    went.add(null, { words: "go on" }, 0);
    went.shown("a", lines("yes"));
    expect(words(went.late(TAKE_MS))).toEqual(["yes", "go on"]);
    expect(went.taken("a", "yes")?.words.words).toBe("yes");
    // One that gets its chat's name goes by that chat's lines, where they are known by then.
    went.shown("b", lines("yes"));
    went.add(null, { words: "yes" }, 0);
    went.taken("b", "yes");
    went.shown("b", lines("yes", "yes"));
    expect(went.back("b", "yes")).toBeUndefined();
  });

  it("goes by when a line was said: the chat may drop an older one with the same words as the new one lands", () => {
    // What KOS keeps of a long chat trimmed by one, and a chat compacted to a summary.
    for (const now of [[{ text: "and tea", at: 2 }, { text: "yes", at: 9 }], [{ text: "yes", at: 9 }]]) {
      const went = new Wents();
      const before = [{ text: "yes", at: 1 }, { text: "and tea", at: 2 }];
      went.shown("a", before);
      went.add("a", { words: "yes" }, 0);
      went.late(TAKE_MS);
      expect(went.shown("a", before)).toEqual([]);
      expect(words(went.shown("a", now))).toEqual(["yes"]);
      // Older ones back in sight, the latest gone, are no arrival.
      went.add("a", { words: "yes" }, 0);
      expect(went.shown("a", [{ text: "yes", at: 0.5 }, ...before])).toEqual([]);
      expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
    }
  });

  it("takes the running turn's words, told again as the line is back, for no message but its own", () => {
    const went = new Wents();
    went.shown("a", [{ text: "yes", at: 5 }]);
    went.add("a", { words: "yes" }, 0);
    expect(went.taken("a", "yes", 4)).toBeUndefined();
    expect(words(went.late(TAKE_MS))).toEqual(["yes"]);
    expect(went.taken("a", "yes", 4)).toBeUndefined();
    // A turn begun after that line is on another, which may be this one.
    expect(went.taken("a", "yes", 6)?.words.words).toBe("yes");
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
    went.shown("a", lines());
    went.add("a", { words: "one" }, 0);
    went.add("a", { words: "two" }, 0);
    went.late(TAKE_MS);
    expect(went.taken("a", "one")?.words.words).toBe("one");
    expect(went.taken("a", "one")).toBeUndefined();
    expect(went.back("a", "one")?.words.words).toBe("one");
    expect(words(went.shown("a", lines("two")))).toEqual(["two"]);
    expect(went.shown("a", lines("two"))).toEqual([]);
  });

  it("knows words the box has already, never answered for, when KOS gives them back after all: once each", () => {
    const went = new Wents();
    went.add("a", { words: "one" }, 0);
    went.add("a", { words: "one" }, 0);
    expect(went.back("a", "one")).toBeDefined();
    went.late(TAKE_MS);
    expect(went.back("a", "one")).toBeUndefined();
    expect([went.lapsedBack("b", "one"), went.lapsedBack("a", "one"), went.lapsedBack("a", "one")]).toEqual([false, true, false]);
    // No longer waited on: the chat showing them is another message's doing.
    expect(went.taken("a", "one")).toBeUndefined();
  });

  it("waits again from when the line is back", () => {
    const went = new Wents();
    went.add("a", { words: "one" }, 0);
    went.waitAgain(TAKE_MS);
    expect(went.late(TAKE_MS)).toEqual([]);
    expect(words(went.late(2 * TAKE_MS))).toEqual(["one"]);
  });

  it("says nothing of one with an id until KOS is asked: at its time, and soon after the line is back", () => {
    const went = new Wents();
    went.add("a", { words: "yes" }, 0, "id-one-1");
    went.add("a", { words: "yes" }, 0, "id-two-2");
    went.taken("a", "yes", undefined, "id-two-2");
    expect([went.late(TAKE_MS), went.toAsk(TAKE_MS), went.open()]).toEqual([[], ["id-one-1"], ["id-one-1"]]);
    expect(went.toAsk(TAKE_MS + 1)).toEqual([]);
    // One KOS said it took is asked about too: it may have been restarted since.
    went.waitAgain(50_000);
    expect(went.toAsk(50_000)).toEqual([]);
    expect(went.toAsk(went.next()!)).toEqual(["id-one-1", "id-two-2"]);
    // This KOS knows no ids any more: as with any other, its time is up.
    expect(words(went.late(90_000, true))).toEqual(["yes"]);
  });

  it("knows one with an id by that alone: from the same words, and from another photo with none", () => {
    const went = new Wents();
    for (const id of ["photo-one", "photo-two"]) went.add("a", { words: "" }, 0, id);
    // A line that never was seen before counts too, as its id is no other's.
    went.shown("a", [{ text: "", mid: "photo-two" }, { text: "" }]);
    expect(went.open()).toEqual(["photo-one"]);
    expect(went.back("a", "", undefined)).toBeUndefined();
    expect(went.back("a", "", "photo-one")?.id).toBe("photo-one");
    // Given back, and KOS had it after all.
    went.add("a", { words: "hi" }, 0, "id-three");
    went.lapse([went.byId("id-three")!]);
    expect(went.shown("a", [{ text: "hi", mid: "id-three" }]).map((w) => w.id)).toEqual(["id-three"]);
  });

  it("asks about one its chat has too, where the line was out since: what became of its turn is not in the chat", () => {
    const went = new Wents();
    went.add("a", { words: "yes" }, 0, "id-one-1");
    went.waitAgain(50_000);
    expect(went.shown("a", [{ text: "yes", mid: "id-one-1" }])).toEqual([]);
    // KOS has it: it is not kept for the owner any more.
    expect(went.open()).toEqual([]);
    expect(went.toAsk(went.next()!)).toEqual(["id-one-1"]);
    went.stands(went.byId("id-one-1")!, "a");
    expect([went.byId("id-one-1"), went.next()]).toEqual([undefined, undefined]);
    // With the line up throughout, its chat having it is all there is to know.
    went.add("a", { words: "no" }, 0, "id-two-2");
    went.shown("a", [{ text: "yes", mid: "id-one-1" }, { text: "no", mid: "id-two-2" }]);
    expect(went.byId("id-two-2")).toBeUndefined();
  });

  it("goes by words alone with a KOS that turns out to know no ids, and has what went under the id a KOS had before", () => {
    const [was, went] = [new Wents(), new Wents()];
    was.add("a", { words: "one" }, 0, "id-one-1");
    went.join(was);
    expect(went.sentWithId("one")).toBe(true);
    went.noIds();
    expect(went.sentWithId("one")).toBe(false);
    expect(words(went.late(TAKE_MS))).toEqual(["one"]);
  });

  it("gives back nothing with an id before KOS was asked of it, over the line that is up", () => {
    const went = new Wents();
    went.add("a", { words: "one" }, 0, "id-one-1");
    expect([went.late(12_001, true), went.toAsk(12_001)]).toEqual([[], ["id-one-1"]]);
    went.waitAgain(20_000);
    expect(went.late(40_000, true)).toEqual([]);
    expect(went.toAsk(40_000)).toEqual(["id-one-1"]);
    expect(words(went.late(52_001, true))).toEqual(["one"]);
  });

  it("sends one given back under its own id only as it was, and once", () => {
    const went = new Wents();
    const quote = { text: "the lid", from: "Mugs" };
    const n = went.add("a", { words: "one", quote }, 0, "id-one-1");
    went.toAsk(12_000);
    went.late(24_000, true);
    expect(went.again(n, { words: "one", quote }, "b")).toBeUndefined();
    expect([went.again(n, { words: "one" }, "a"), went.again(n, { words: "one!", quote }, "a"), went.again(n, { words: "one", quote }, "a"), went.again(n, { words: "one", quote }, "a")]).toEqual([undefined, undefined, "id-one-1", undefined]);
    expect(went.hadAfterAll("id-one-1")).toBeUndefined();
    // KOS said it never had this one: sent again it is another message.
    const refused = went.add("a", { words: "two" }, 0, "id-two-2");
    went.lapse([went.byId("id-two-2")!]);
    expect(went.again(refused, { words: "two" }, "a")).toBeUndefined();
  });
});
