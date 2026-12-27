import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, CHAT_LINKS, chatHead, type ChatHeadRow, type ChatHeadState } from "./chatpieces.js";

const { head } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  head: { words: Record<string, string>; look: unknown; rows: (ChatHeadState & ChatHeadRow)[] };
};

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
