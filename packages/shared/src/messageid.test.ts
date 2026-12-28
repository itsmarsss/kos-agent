import { describe, expect, it } from "vitest";

import { messageIdOf, messageKey, ownMessageId } from "./messageid.js";

describe("a message's id", () => {
  it("is taken in one form only", () => {
    expect(messageIdOf("3f0c1b2a-7d1e-4c55-9a51-0a0b0c0d0e0f")).toBe("3f0c1b2a-7d1e-4c55-9a51-0a0b0c0d0e0f");
    for (const bad of [undefined, null, 12345678, "short", "a".repeat(81), "dashboard:12345678", "with space 1", "../../../etc", ["12345678"], "12345678\n"]) expect(messageIdOf(bad)).toBeUndefined();
  });

  it("is its sender's alone", () => {
    const mid = messageKey("chrome:dev_a", "12345678");
    expect(ownMessageId("chrome:dev_a", mid)).toBe("12345678");
    for (const other of ["chrome:dev_b", "chrome:dev", "mac:dev_a", "", "dashboard"]) expect(ownMessageId(other, mid)).toBeUndefined();
    expect(ownMessageId("chrome:dev_a", undefined)).toBeUndefined();
  });
});
