import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CHAT_ASKS, CHAT_EMPTY_LOOK, CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, CHAT_LINKS, CHAT_ROW_LOOK, chatAge, chatAgeSaid, chatEmpty, chatHead, startsChat, type ChatEmptyRow, type ChatHeadRow, type ChatHeadState, type ChatLink } from "./chatpieces.js";

const { row, empty, head } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  row: { look: unknown; ages: { ms: number; age: string; said: string }[] };
  empty: { look: unknown; asks: unknown; rows: (ChatEmptyRow & { link: ChatLink; said: boolean })[]; starts: { words: string; starts: boolean }[] };
  head: { words: Record<string, string>; look: unknown; rows: (ChatHeadState & ChatHeadRow)[] };
};

describe("a chat in the list of them", () => {
  it("has the contract's sizes, and says its age as the contract does", () => {
    expect(CHAT_ROW_LOOK).toEqual(row.look);
    const now = 1_800_000_000_000;
    for (const { ms, age, said } of row.ages) expect([chatAge(now - ms, now), chatAgeSaid(now - ms, now)], String(ms)).toEqual([age, said]);
  });
});

describe("the empty chat", () => {
  it("shows what the contract does on every link, and says why once", () => {
    expect(empty.rows.map((r) => [r.link, r.said])).toEqual(CHAT_LINKS.flatMap((l) => [[l, false], [l, true]]));
    for (const { link, said, ...shows } of empty.rows) expect(chatEmpty(link, said), `${link}, ${said ? "said" : "not said"} elsewhere`).toEqual(shows);
  });

  it("has the contract's sizes and things to ask, and knows the words that start one", () => {
    expect(CHAT_EMPTY_LOOK).toEqual(empty.look);
    expect(CHAT_ASKS).toEqual(empty.asks);
    for (const { words, starts } of empty.starts) expect(startsChat(words), words).toBe(starts);
  });
});

describe("the chat's header", () => {
  it("says and shows what the contract does in every state of it", () => {
    for (const { link, working, waiting, held, outside, ...row } of head.rows) {
      const state = { link, working, waiting, held, outside };
      expect(chatHead(state), JSON.stringify(state)).toEqual(row);
    }
  });

  it("has every link in the contract, and each state of a live one", () => {
    expect([...new Set(head.rows.map((r) => r.link))].sort()).toEqual([...CHAT_LINKS].sort());
    const live = head.rows.filter((r) => r.link === "on").map((r) => [r.working, r.waiting, r.held, r.outside].join(" "));
    expect(new Set(live).size).toBe(2 * 3 * 2 * 2);
  });

  it("has the contract's words and sizes", () => {
    expect(CHAT_HEAD_WORDS).toEqual(head.words);
    expect(CHAT_HEAD_LOOK).toEqual(head.look);
  });

  it("keeps the chat's name whenever there is a chat to name", () => {
    for (const row of head.rows) expect(row.under === null, row.link).toBe(row.link !== "unpaired" && row.link !== "silent");
  });
});
