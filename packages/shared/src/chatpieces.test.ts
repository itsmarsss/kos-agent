import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CHAT_END, CHAT_HEAD_LOOK, CHAT_HEAD_WORDS, CHAT_LINKS, chatHead, MESSAGE_LOOK, MESSAGE_STATES, MESSAGE_WORDS, messageRow, QUEUED_STORY, type MessageRow, type MessageState, type ChatHeadRow, type ChatHeadState, workingLine, type WorkingLine, type WorkingState, CHAT_ASKS, CHAT_EMPTY_LOOK, CHAT_ROW_LOOK, chatAge, chatEmpty, startsChat, type ChatEmptyRow, type ChatLink, chatAgeSaid, MESSAGE_MENU_LOOK, MESSAGE_MENU_STATES, MESSAGE_MENU_WORDS, messageMenu, ownLineState, ownWords, type MessageMenuEntry, type MessageMenuState } from "./chatpieces.js";

const { row, empty, head, message, menu, working } = JSON.parse(readFileSync(new URL("../fixtures/chatpieces.json", import.meta.url), "utf8")) as {
  row: { look: unknown; ages: { ms: number; age: string; said: string }[] };
  empty: { look: unknown; asks: unknown; rows: (ChatEmptyRow & { link: ChatLink; said: boolean })[]; starts: { words: string; starts: boolean }[] };
  head: { words: Record<string, string>; look: unknown; rows: (ChatHeadState & ChatHeadRow)[] };
  message: { words: unknown; look: unknown; queuedStory: string; rows: (MessageRow & { state: MessageState })[] };
  menu: { words: unknown; look: unknown; rows: { state: MessageMenuState; own: boolean; changed: boolean; drops?: boolean; wordless?: boolean; pointer: MessageMenuEntry[]; finger: MessageMenuEntry[] }[]; lines: { when: string; later: boolean; busy: boolean; state: string }[] };
  working: { end: unknown; rows: (WorkingState & { line: WorkingLine })[] };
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

describe("what may be done with a message", () => {
  it("offers what the contract does in every state, to a pointer and to a finger", () => {
    expect([...new Set(menu.rows.map((r) => r.state))]).toEqual(MESSAGE_MENU_STATES);
    for (const { pointer, finger, ...of } of menu.rows) expect([messageMenu({ ...of, finger: false }), messageMenu({ ...of, finger: true })], JSON.stringify(of)).toEqual([pointer, finger]);
  });

  it("has the contract's words and sizes, and its state of each line", () => {
    expect(MESSAGE_MENU_WORDS).toEqual(menu.words);
    expect(MESSAGE_MENU_LOOK).toEqual(menu.look);
    for (const { when, state, ...of } of menu.lines) expect(ownLineState(of), when).toBe(state);
  });

  it("knows the owner's own words from a guest's and from another chat's", () => {
    expect([undefined, { owner: true }, {}, { owner: false }].map(ownWords)).toEqual([true, true, false, false]);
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
