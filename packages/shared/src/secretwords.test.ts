import { describe, expect, it } from "vitest";

import table from "../fixtures/secretwords.json" with { type: "json" };
import { KEEP_MAX_CHARS, mayBeginSecret, mayKeep } from "./secretshapes.js";
import { secretsIn } from "./secretwords.js";

/** The table the Mac and iPhone apps are held to as well (SecretWordsTests.swift). */
describe("words that look like a secret", () => {
  it.each(table.secret)("finds one in: %s", (text) => expect(secretsIn(text)).not.toHaveLength(0));
  it.each(table.plain)("finds none in: %s", (text) => expect(secretsIn(text)).toHaveLength(0));
});

/** Held to the same lines as `SecretWords` of the Mac and iPhone apps. */
describe("words a device may write down", () => {
  it.each([...table.secret, ...table.never])("not: %j", (text) => expect(mayKeep(text)).toBe(false));
  it.each(table.kept)("written: %j", (text) => expect(mayKeep(text)).toBe(true));
  it("not past their length, nor held back by what an end long since typed on from began", () => {
    expect([mayKeep("a ".repeat(KEEP_MAX_CHARS / 2)), mayKeep("a ".repeat(KEEP_MAX_CHARS / 2 + 1))]).toEqual([true, false]);
    expect([mayBeginSecret(`${"a ".repeat(5_000)}4242 4242`), mayBeginSecret(`sk-${"a".repeat(300)}`)]).toEqual([true, false]);
  });
  it.each(table.begun)("not while they end so: %j", (text) => expect(mayBeginSecret(text)).toBe(true));
  it.each(table.ended)("written as they are typed: %j", (text) => expect(mayBeginSecret(text)).toBe(false));
});
