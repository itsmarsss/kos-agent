import { describe, expect, it } from "vitest";

import table from "../fixtures/secretwords.json" with { type: "json" };
import { secretsIn } from "./secretwords.js";

/** The table the Mac and iPhone apps are held to as well (SecretWordsTests.swift). */
describe("words that look like a secret", () => {
  it.each(table.secret)("finds one in: %s", (text) => expect(secretsIn(text)).not.toHaveLength(0));
  it.each(table.plain)("finds none in: %s", (text) => expect(secretsIn(text)).toHaveLength(0));
});
