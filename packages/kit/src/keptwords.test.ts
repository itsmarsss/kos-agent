import { describe, expect, it } from "vitest";

import { KeptWords, type KeptStore } from "./keptwords.js";

const storeOf = (): KeptStore & { raw: Map<string, string> } => {
  const raw = new Map<string, string>();
  return { raw, getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v) };
};

describe("the words KOS may not have, kept on the device", () => {
  it("are there for the next page, and gone once sent or cleared", () => {
    const store = storeOf();
    new KeptWords("k", store).message("m1", { chat: "c1", words: "yes", at: 5 });
    new KeptWords("k", store).box("c1", { words: "no", mark: { duringSession: true, at: [3] } });
    const next = new KeptWords("k", store);
    expect(next.messages()).toEqual([["m1", { chat: "c1", words: "yes", at: 5 }]]);
    expect(next.boxes()).toEqual([["c1", { words: "no", mark: { duringSession: true, at: [3] } }]]);
    next.message("m1", undefined);
    next.box("c1", { words: " " });
    expect([next.messages(), next.boxes()]).toEqual([[], []]);
  });

  it("never include what looks like a secret, nor leave the words it was typed into", () => {
    const store = storeOf();
    const kept = new KeptWords("k", store);
    kept.box("c1", { words: "log in" });
    kept.box("c1", { words: "log in, password: hunter2" });
    kept.message("m1", { chat: "c1", words: "the card is 4242 4242 4242 4242", at: 1 });
    expect([kept.boxes(), kept.messages(), [...store.raw.values()].join("").includes("hunter2")]).toEqual([[], [], false]);
  });

  it("read nothing out of a store that holds something else, or none", () => {
    const store = storeOf();
    for (const raw of ["{", "7", "[]", '{"messages":{"a":1,"b":{"words":"x"}},"boxes":{"c":{"words":2}}}']) {
      store.raw.set("k", raw);
      expect([new KeptWords("k", store).messages(), new KeptWords("k", store).boxes()]).toEqual([[], []]);
    }
    new KeptWords("k", { getItem: () => null, setItem: () => { throw new Error("full"); } }).box("c", { words: "x" });
  });
});
