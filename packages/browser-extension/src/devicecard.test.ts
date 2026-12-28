import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { LinkState } from "./link.js";
import { asksWords, cureOf, linkWords, type LineOf } from "./linkwords.js";

/** The words of a card are one table for KOS for Chrome and KOS for Mac, which its own tests hold to it too (CardWordsTests). */
interface State { word: string; tone: string; why?: string; button?: string; only?: string }
const table = JSON.parse(readFileSync(new URL("../../shared/fixtures/devicecard.json", import.meta.url), "utf8")) as { asks: Record<"first" | "kos", string>; here: { chrome: Record<string, string> }; states: Record<string, State> };

const line = (over: Partial<LineOf>): LineOf => ({ host: "kos.example.ts.net", name: "Test Chrome", link: "online", held: false, askFirst: true, ...over });
const here = (words: string): string => Object.entries({ ...table.here.chrome, host: "kos.example.ts.net" }).reduce((said, [name, is]) => said.replaceAll(`{${name}}`, is), words);

/** Each of Chrome's lines, by its name in the table; `error` is a line only a browser cannot open. */
const LINKS: Record<Exclude<LinkState, "error">, string> = { online: "connected", connecting: "connecting", offline: "offline", "not-there": "notThere", "not-kos": "untrusted", unpaired: "removed", replaced: "replaced", version: "outdated" };

describe("the shared table of a card's words", () => {
  it("is what each line says here, and its one button", () => {
    const said = (k: LineOf): State => {
      const { word, tone, detail: why } = linkWords(k);
      const button = cureOf(k)?.words;
      return { word, tone, ...(why && { why }), ...(button && { button }) };
    };
    const meant = (name: string): State => {
      const { why, ...state } = table.states[name]!;
      return { ...state, ...(why && { why: here(why) }) };
    };
    for (const [link, name] of Object.entries(LINKS)) expect(said(line({ link: link as LinkState, ...(link === "unpaired" && { detail: "Unknown device: KOS has no device by this id; pair again." }) })), link).toEqual(meant(name));
    expect(said(line({ held: true }))).toEqual(meant("disconnected"));
    expect(Object.keys(table.states).filter((name) => table.states[name]!.only !== "mac").sort()).toEqual([...Object.values(LINKS), "disconnected"].sort());
    expect([asksWords(line({})), asksWords(line({ askFirst: false }))]).toEqual([table.asks.first, table.asks.kos]);
  });
});
