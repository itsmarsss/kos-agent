import type { Draft, HeardBox } from "./heardbox.js";
import { describe, expect, it, vi } from "vitest";

import { GivenBack } from "./givenback.js";
import { KeptWords, TYPED_MS } from "./keptwords.js";

/** Boxes as the panel's are, by name; `chat` is the one in sight. */
function boxes(chat = "a"): HeardBox & { type: (text: string, name?: string) => void } {
  const all = new Map<string, Draft>();
  const now = (name = chat): Draft => all.get(name) ?? { text: "", phrases: [] };
  const put = (next: Draft, name = chat): void => void all.set(name, next);
  return { chat, seat: chat, draft: now(), now, put, setText: () => undefined, type: (text, name) => put({ ...now(name), text }, name) };
}

describe("words given back to a chat's box", () => {
  it("stand in the order they were said, ahead of what was typed since", () => {
    const given = new GivenBack();
    const box = boxes();
    box.type("since");
    for (const [n, words] of [[2, "two"], [3, "three"], [1, "one"]] as const) given.put(box, "a", n, { words });
    expect(box.now("a").text).toBe("one\ntwo\nthree\nsince");
    // Typed on after them, one more still goes among them; their own words changed, it goes ahead of those.
    box.type("one\ntwo\nthree\nsince then");
    given.put(box, "a", 4, { words: "four" });
    expect(box.now("a").text).toBe("one\ntwo\nthree\nfour\nsince then");
    box.type("one\ntwo, please");
    given.put(box, "a", 5, { words: "five" });
    expect(box.now("a").text).toBe("one\nfive\ntwo, please");
  });

  it("are given up when KOS had them, by a box nobody touched since", () => {
    const given = new GivenBack();
    const box = boxes();
    const mark = { duringSession: true, at: [1] };
    box.type("since");
    given.put(box, "a", 1, { words: "one", mark });
    given.put(box, "a", 2, { words: "two" });
    expect(given.take(box, "a", 1)).toBe(false);
    expect(box.now("a").text).toBe("two\nsince");
    box.type("two\nsince then");
    expect(given.take(box, "a", 2)).toBe(true);
    expect(box.now("a").text).toBe("two\nsince then");
    // Sent from the box, they are not there to give up, and nothing typed since is touched.
    box.type("");
    expect(given.take(box, "a", 2)).toBe(false);
    box.type("something else");
    expect([given.take(box, "a", 2), box.now("a").text]).toEqual([false, "something else"]);
    // The box emptied of them is typed in by nobody: no mark of theirs is left.
    given.put(box, "b", 3, { words: "three", mark });
    expect(given.take(box, "b", 3)).toBe(false);
    expect(box.now("b")).toMatchObject({ text: "" });
    expect(box.now("b").mark).toBeUndefined();
  });

  it("are told each as it came while they are all the box holds, untouched", () => {
    const given = new GivenBack();
    const box = boxes();
    expect(given.whole(box)).toEqual([]);
    given.put(box, "a", 2, { words: "two" });
    given.put(box, "a", 1, { words: "one" });
    expect(given.whole(box)).toEqual([{ n: 1, words: { words: "one" } }, { n: 2, words: { words: "two" } }]);
    box.type("one\ntwo\nmore");
    expect(given.whole(box)).toEqual([]);
  });

  it("are kept for the next page with the id each went with, until the box is touched or KOS says how they ended", () => {
    const raw = new Map<string, string>();
    const store = { getItem: (k: string) => raw.get(k) ?? null, setItem: (k: string, v: string) => void raw.set(k, v), removeItem: (k: string) => void raw.delete(k) };
    vi.useFakeTimers();
    const kept = (): unknown[] => Object.values((JSON.parse(raw.get("k")!) as { boxes: Record<string, unknown> }).boxes);
    const given = new GivenBack(new KeptWords("k", () => "kos", store));
    const box = boxes();
    given.put(box, "a", 1, { words: "one", id: "id-one-1" });
    given.put(box, "a", 2, { words: "two", id: "id-two-2" });
    given.answered(box, "a", 2);
    expect(box.now("a").text).toBe("one\ntwo");
    expect(kept()).toMatchObject([{ words: "one\ntwo", given: [{ words: "one", id: "id-one-1" }, { words: "two" }] }]);
    given.put(box, "a", 3, { words: "three", id: "id-three" });
    box.type("one\ntwo\nthree more");
    given.follow(box);
    vi.advanceTimersByTime(TYPED_MS);
    expect(kept()).toMatchObject([{ words: "one\ntwo\nthree more" }]);
    expect(kept()[0]).not.toHaveProperty("given");
    vi.useRealTimers();
  });

  it("bring what they were said about, which a box has one of: another's goes in the words", () => {
    const given = new GivenBack();
    const box = boxes();
    const lid = { text: "the lid\nand rim", from: "Mugs" };
    given.put(box, "a", 1, { words: "why?", quote: lid });
    expect(box.now("a")).toMatchObject({ text: "why?", quote: lid });
    given.put(box, "a", 2, { words: "and this?", quote: { text: "a tray", from: "Trays" } });
    expect(box.now("a")).toMatchObject({ text: "why?\n> a tray\n\nand this?", quote: lid });
    given.move(box, "a", "b");
    expect(box.now("b")).toMatchObject({ text: "why?\n> a tray\n\nand this?", quote: lid });
    given.put(box, "c", 3, { words: "why?", quote: lid });
    given.take(box, "c", 3);
    expect(box.now("c").quote).toBeUndefined();
  });

  it("come along from the box of a chat that is gone, with what was typed under them, and lose nothing", () => {
    const given = new GivenBack();
    const box = boxes("b");
    box.type("typed there", "a");
    given.put(box, "a", 1, { words: "one" });
    given.put(box, "a", 3, { words: "three" });
    box.type("typed here", "b");
    given.put(box, "b", 2, { words: "two" });
    given.move(box, "a", "b");
    expect([box.now("a").text, box.now("b").text]).toEqual(["", "one\ntwo\nthree\ntyped there\ntyped here"]);
    box.type("one, changed", "a");
    given.move(box, "a", "b");
    expect(box.now("b").text).toBe("one\ntwo\nthree\none, changed\ntyped there\ntyped here");
  });

  it("keep their place in the box of a chat that gets its name", () => {
    const given = new GivenBack();
    const box = boxes("");
    given.put(box, "", 1, { words: "one" });
    const named = boxes("c");
    named.type("one");
    given.put(named, "c", 2, { words: "two" });
    expect(named.now("c").text).toBe("one\ntwo");
  });

  it("are one KOS's where several are talked to: the box of no chat yet is its next chat's, and no other's", () => {
    const given = new GivenBack();
    given.put(boxes("k1/"), "", 1, { words: "one" });
    const other = boxes("k2/c");
    given.put(other, "", 2, { words: "two" });
    expect(other.now("k2/c").text).toBe("two");
    const its = boxes("k1/c");
    its.type("one");
    given.put(its, "", 3, { words: "three" });
    expect(its.now("k1/c").text).toBe("one\nthree");
  });
});
