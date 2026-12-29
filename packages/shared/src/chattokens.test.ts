import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { tokenCount, tokenFigure, tokenRows, tokenWindow, type ChatTokens, type TokenFigure, type TokenUse } from "./chattokens.js";

const { counts, use, window, rows } = JSON.parse(readFileSync(new URL("../fixtures/chattokens.json", import.meta.url), "utf8")) as {
  counts: [number, string][];
  use: { use: TokenUse; figure: TokenFigure | null }[];
  window: { window?: ChatTokens["window"]; is: ReturnType<typeof tokenWindow> }[];
  rows: { tokens: ChatTokens; rows: [string, string | null, string, string][] }[];
};
const NONE: TokenUse = { input: 0, cached: 0, output: 0, agents: 0 };

it("says a chat's tokens as the fixture does", () => {
  for (const [n, words] of counts) expect(tokenCount(n), String(n)).toBe(words);
  for (const each of use) expect(tokenFigure(each.use)).toEqual(each.figure);
  for (const each of window) expect(tokenWindow({ chat: NONE, ...(each.window ? { window: each.window } : {}) })).toEqual(each.is);
  for (const each of rows) expect(tokenRows(each.tokens).map((r) => [r.label, r.turn, r.chat, r.as])).toEqual(each.rows);
});
