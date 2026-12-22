import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { keyParts } from "./keynames.js";

/** The list KOS for Mac's own tests read too (KeyNamesTests.swift): a name the device takes and this side does not is a way round the gate. */
const names = JSON.parse(readFileSync(new URL("../../shared/fixtures/keynames.json", import.meta.url), "utf8")) as {
  modifiers: Record<string, string[]>;
  keys: Record<string, string[]>;
  combos: { text: string; is: string[] }[];
  unknown: string[];
};

describe("a key combination, read as the device reads it", () => {
  it("knows every name the device takes for a modifier", () => {
    for (const [is, aliases] of Object.entries(names.modifiers)) for (const alias of aliases) expect(keyParts(`${alias}+a`), alias).toEqual([is, "a"]);
  });

  it("knows every name the device takes for a key", () => {
    for (const [is, aliases] of Object.entries(names.keys)) for (const alias of aliases) expect(keyParts(alias), alias).toEqual([is]);
  });

  it("reads a combination as its parts", () => {
    for (const combo of names.combos) expect(keyParts(combo.text), combo.text).toEqual(combo.is);
  });

  it("reads nothing into what the device would not take", () => {
    for (const text of names.unknown) expect(keyParts(text), JSON.stringify(text)).toBeUndefined();
    for (const text of [undefined, 4, null, ["cmd"]]) expect(keyParts(text)).toBeUndefined();
  });

  it("says a modifier once however often it is named", () => {
    expect(keyParts("cmd+command+s")).toEqual(["cmd", "s"]);
  });
});
