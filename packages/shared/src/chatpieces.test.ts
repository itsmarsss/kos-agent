import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CHAT_END, CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, CHAT_LINKS, chatHead, MESSAGE_LOOK, MESSAGE_STATES, MESSAGE_WORDS, messageRow, QUEUED_STORY, type MessageRow, type MessageState, type ChatHeadRow, type ChatHeadState, workingLine, type WorkingLine, type WorkingState } from "./chatpieces.js";

const { head, message, working } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  head: { words: Record<string, string>; look: unknown; rows: (ChatHeadState & ChatHeadRow)[] };
  message: { words: unknown; look: unknown; queuedStory: string; rows: (MessageRow & { state: MessageState })[] };
  working: { end: unknown; rows: (WorkingState & { line: WorkingLine })[] };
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

describe("a message the owner sent", () => {
  it("says and shows what the contract does in every state", () => {
    expect(message.rows.map((r) => r.state)).toEqual(MESSAGE_STATES);
    for (const { state, ...row } of message.rows) expect(messageRow(state), state).toEqual(row);
  });

  it("has the contract's words, sizes and story", () => {
    expect(MESSAGE_WORDS).toEqual(message.words);
    expect(MESSAGE_LOOK).toEqual(message.look);
    expect(QUEUED_STORY).toBe(message.queuedStory);
  });
});

describe("the line of a turn that runs", () => {
  it("runs, stands still or is its words alone as the contract says, in every link", () => {
    for (const { line, ...state } of working.rows) expect(workingLine(state), JSON.stringify(state)).toBe(line);
    expect([...new Set(working.rows.map((r) => r.link))].sort()).toEqual([...CHAT_LINKS].sort());
  });

  it("stands where the contract has it", () => {
    expect(CHAT_END).toEqual(working.end);
  });
});
