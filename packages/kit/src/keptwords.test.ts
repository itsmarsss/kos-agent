import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KEPT_MS, KeptWords, TYPED_MS, type KeptStore, type PageLocks } from "./keptwords.js";

const storeOf = (): KeptStore & { raw: Map<string, string>; all: () => string } => {
  const raw = new Map<string, string>();
  return { raw, all: () => [...raw.values()].join(""), getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v), removeItem: (k) => void raw.delete(k) };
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

/** A page whose chats are named by their KOS, as Chrome's are. */
const pageOf = (store: KeptStore, locks?: PageLocks, now?: () => number): KeptWords => new KeptWords("k", (chat) => chat.split("/")[0], store, locks, now);
const wordsOf = async (page: KeptWords): Promise<string[]> => {
  const left = await page.left();
  return [...left.messages, ...left.boxes].map(([, { words }]) => words);
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the words KOS may not have, kept on the device", () => {
  it("are there for the next page, and gone once sent or cleared, their place in the storage with them", async () => {
    const store = storeOf();
    const first = pageOf(store);
    first.message("m1", { chat: "k1/c1", words: "yes", at: Date.now() });
    first.box("k1/c1", { words: "no", mark: { duringSession: true, at: [3] } });
    const second = pageOf(store);
    expect(await second.left()).toMatchObject({ messages: [["m1", { chat: "k1/c1", kos: "k1", words: "yes" }]], boxes: [["k1/c1", { words: "no", kos: "k1", mark: { duringSession: true, at: [3] } }]] });
    second.message("m1", undefined);
    second.box("k1/c1", { words: " " });
    expect(store.raw.size).toBe(0);
  });

  it("bring what they were said about, unless that may be a secret, and wait for a pause as one is changed", async () => {
    const store = storeOf();
    const page = pageOf(store);
    const quote = { text: "the lid", from: "Mugs" };
    page.message("m1", { chat: "k1/c1", words: "why?", quote, at: Date.now() });
    page.box("k1/c1", { words: "and this", quote: { text: `sk-ant-api03-${"aB3".repeat(20)}`, from: "" } });
    page.message("m1", { chat: "k1/c1", words: "why is that?", quote, at: Date.now() }, true);
    expect(store.all()).toContain("why?");
    vi.advanceTimersByTime(TYPED_MS);
    expect(store.all()).not.toContain("sk-ant");
    const { messages, boxes } = await pageOf(store).left();
    expect([messages[0]![1], boxes[0]![1].quote]).toEqual([expect.objectContaining({ words: "why is that?", quote }), undefined]);
  });

  it("stay with the page they are on while it is open, and go to one of those that open after it", async () => {
    const [store, locks] = [storeOf(), locksOf()];
    const first = pageOf(store, locks);
    await first.left();
    first.box("k1/c1", { words: "no" });
    expect(await wordsOf(pageOf(store, locks))).toEqual([]);
    locks.held.clear();
    const both = await Promise.all([wordsOf(pageOf(store, locks)), wordsOf(pageOf(store, locks))]);
    expect(both.flat()).toEqual(["no"]);
  });

  it("never include what looks like a secret, nor leave the words it was typed into", async () => {
    const store = storeOf();
    const kept = pageOf(store);
    kept.box("k1/c1", { words: "log in" });
    kept.box("k1/c1", { words: "log in, password: hunter2" }, true);
    kept.message("m1", { chat: "k1/c1", words: "the card is 4242 4242 4242 4242 12/28 123", at: Date.now() });
    expect(store.raw.size).toBe(0);
  });

  it("are written as the owner pauses, never while they end in the start of a card or a key", () => {
    const store = storeOf();
    const kept = pageOf(store);
    kept.box("k1/c1", { words: "pay" });
    kept.box("k1/c1", { words: "pay Ana" }, true);
    expect(store.all()).not.toContain("pay Ana");
    vi.advanceTimersByTime(TYPED_MS);
    expect(store.all()).toContain("pay Ana");
    // Not as it was before that either: it would come back as what the owner has changed since.
    for (const typed of [true, false]) {
      kept.box("k1/c1", { words: "pay Ana 4242 42" }, typed);
      vi.advanceTimersByTime(TYPED_MS);
      expect(store.raw.size).toBe(0);
      kept.box("k1/c1", { words: "pay Ana 4242 42 today" }, typed);
      vi.advanceTimersByTime(TYPED_MS);
      expect(store.all()).toContain("42 today");
    }
    // It is one: gone at once.
    kept.box("k1/c1", { words: "pay Ana 4242 4242 4242 4242" }, true);
    expect(store.raw.size).toBe(0);
  });

  it("are for the KOS they were written to: another's go, and one paired again has them under its new name", async () => {
    const store = storeOf();
    const first = pageOf(store);
    for (const kos of ["k1", "k2"]) {
      first.message(`m-${kos}`, { chat: `${kos}/c1`, words: `sent to ${kos}`, at: Date.now() });
      first.box(`${kos}/new`, { words: `typed to ${kos}` });
    }
    const second = pageOf(store);
    second.only([{ id: "k3", was: ["k1"] }]);
    const left = await second.left();
    expect(left.messages).toMatchObject([["m-k1", { chat: "k3/c1", kos: "k3" }]]);
    expect(left.boxes).toMatchObject([["k3/new", { words: "typed to k1", kos: "k3" }]]);
    expect(store.all()).not.toContain("k2");
    // Unpaired while the panel is open, and then the owner's gone: nothing stays.
    expect(second.only([{ id: "k4", was: ["k1", "k3"] }])).toEqual([["k3/new", "k4/new"]]);
    second.only([]);
    expect(store.raw.size).toBe(0);
  });

  it("wait to be written until it is known whose they are, and are cleared as the owner leaves", () => {
    const store = storeOf();
    const known: { kos?: string } = {};
    const kept = new KeptWords("k", () => known.kos, store, undefined);
    kept.box("c1", { words: "no" });
    expect(store.raw.size).toBe(0);
    known.kos = "k1";
    kept.only([{ id: "k1" }]);
    expect(store.all()).toContain('"kos":"k1"');
    kept.clear();
    kept.only([{ id: "k1" }]);
    expect(store.raw.size).toBe(0);
  });

  it("end: after a week, and past so many, the oldest first", async () => {
    const store = storeOf();
    const start = Date.now();
    const first = pageOf(store);
    for (let n = 0; n < 60; n++) first.message(`m${n}`, { chat: "k1/c1", words: `n${n}.`, at: start + n });
    const words = await wordsOf(pageOf(store));
    expect(words).toHaveLength(50);
    expect(words).not.toContain("n9.");
    // One too long is not kept, and one that no longer fits holds nothing older back.
    first.box("k1/big", { words: "a ".repeat(10_001) });
    expect(store.all()).not.toContain("k1/big");
    for (let n = 0; n < 11; n++) {
      vi.advanceTimersByTime(1_000);
      first.box(`k1/long${n}`, { words: "a ".repeat(9_500) });
    }
    expect(store.all().split("k1/long").length).toBeGreaterThan(10);
    expect(store.all().length).toBeLessThan(220_000);
    expect(store.all()).toContain('"n59."');
    expect(await wordsOf(pageOf(store, undefined, () => start + KEPT_MS + 60_000))).toEqual([]);
    expect(store.raw.size).toBe(0);
  });

  it("go from every page as the owner leaves one, and are written as the page closes, still never the start of a secret", () => {
    const window = new EventTarget();
    vi.stubGlobal("window", window);
    const store = storeOf();
    const [here, there] = [pageOf(store), pageOf(store)];
    vi.unstubAllGlobals();
    here.box("k1/c1", { words: "pay" });
    here.box("k1/c1", { words: "pay Ana" }, true);
    window.dispatchEvent(new Event("pagehide"));
    expect(store.all()).toContain('"pay Ana"');
    here.box("k1/c1", { words: "pay Ana 4242 42" }, true);
    window.dispatchEvent(new Event("pagehide"));
    expect(store.all()).not.toContain("4242");
    here.box("k1/c1", { words: "pay Ana" });
    const told: [string, string][] = [];
    const set = store.setItem;
    store.setItem = (key, value) => (told.push([key, value]), set(key, value));
    const tell = (key: string, newValue: string | null): void => void window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
    // Emptied by a page that has no more to keep, it says nothing of this one's.
    tell("k", null);
    here.only([{ id: "k1" }]);
    expect(store.all()).toContain("pay Ana");
    told.length = 0;
    there.clear();
    expect(told).toHaveLength(1);
    tell(...told[0]!);
    here.only([{ id: "k1" }]);
    expect(store.raw.size).toBe(0);
  });

  it("leave no old copy where the storage takes no new one", () => {
    const store = storeOf();
    const kept = pageOf(store);
    kept.box("k1/c1", { words: "one" });
    store.setItem = () => {
      throw new Error("full");
    };
    kept.box("k1/c1", { words: "two" });
    expect(store.raw.size).toBe(0);
  });

  it("read nothing out of a store that holds something else", async () => {
    const store = storeOf();
    for (const raw of ["{", "7", "[]", '{"messages":{"a":1,"b":{"words":"x","page":"p"}},"boxes":{"c":{"words":2}}}']) {
      store.raw.set("k", raw);
      expect(await pageOf(store).left()).toEqual({ messages: [], boxes: [] });
    }
  });
});
