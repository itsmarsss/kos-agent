import { describe, expect, it } from "vitest";

import { KeptWords, type KeptStore, type PageLocks } from "./keptwords.js";

const storeOf = (): KeptStore & { raw: Map<string, string> } => {
  const raw = new Map<string, string>();
  return { raw, getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v) };
};

/** The browser's locks, each held until its work is over. */
const locksOf = (): PageLocks & { held: Set<string> } => {
  const held = new Set<string>();
  return {
    held,
    request: async (name, work) => (held.add(name), work().finally(() => held.delete(name))),
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
};

describe("the words KOS may not have, kept on the device", () => {
  it("are there for the next page, and gone once sent or cleared", async () => {
    const store = storeOf();
    const next = (): KeptWords => new KeptWords("k", store, undefined);
    const first = next();
    first.message("m1", { chat: "c1", words: "yes", at: 5 });
    first.box("c1", { words: "no", mark: { duringSession: true, at: [3] } });
    const second = next();
    expect(await second.left()).toEqual({ messages: [["m1", { chat: "c1", words: "yes", at: 5 }]], boxes: [["c1", { words: "no", mark: { duringSession: true, at: [3] } }]] });
    second.message("m1", undefined);
    second.box("c1", { words: " " });
    expect(await next().left()).toEqual({ messages: [], boxes: [] });
  });

  it("stay with the page they are on while it is open, and go to one of those that open after it", async () => {
    const [store, locks] = [storeOf(), locksOf()];
    const first = new KeptWords("k", store, locks);
    await first.left();
    first.box("c1", { words: "no" });
    expect((await new KeptWords("k", store, locks).left()).boxes).toEqual([]);
    locks.held.clear();
    const both = await Promise.all([new KeptWords("k", store, locks).left(), new KeptWords("k", store, locks).left()]);
    expect(both.flatMap((l) => l.boxes)).toEqual([["c1", { words: "no" }]]);
  });

  it("never include what looks like a secret, nor leave the words it was typed into", async () => {
    const store = storeOf();
    const kept = new KeptWords("k", store, undefined);
    kept.box("c1", { words: "log in" });
    kept.box("c1", { words: "log in, password: hunter2" });
    kept.message("m1", { chat: "c1", words: "the card is 4242 4242 4242 4242", at: 1 });
    expect([await new KeptWords("k", store, undefined).left(), [...store.raw.values()].join("").includes("hunter2")]).toEqual([{ messages: [], boxes: [] }, false]);
  });

  it("read nothing out of a store that holds something else, or none", async () => {
    const store = storeOf();
    for (const raw of ["{", "7", "[]", '{"messages":{"a":1,"b":{"words":"x","page":"p"}},"boxes":{"c":{"words":2}}}']) {
      store.raw.set("k", raw);
      expect(await new KeptWords("k", store, undefined).left()).toEqual({ messages: [], boxes: [] });
    }
    new KeptWords("k", { getItem: () => null, setItem: () => { throw new Error("full"); } }, undefined).box("c", { words: "x" });
  });
});
