import { describe, expect, it } from "vitest";

import { TooManyRequests } from "./mcphttp.js";
import { waitBefore, WAITS } from "./mcplink.js";

describe("the wait before a server is tried again", () => {
  it("grows to a ceiling, and keeps to a longer time the server names, up to a day", () => {
    expect([0, 1, 20].map((tries) => waitBefore(tries, new Error("gone"), WAITS))).toEqual([5_000, 10_000, 300_000]);
    expect(waitBefore(0, new TooManyRequests("mail", 3_600_000), WAITS)).toBe(3_600_000);
    expect(waitBefore(0, new TooManyRequests("mail", 1_000), WAITS)).toBe(5_000);
    expect(waitBefore(0, new TooManyRequests("mail", 9e12), WAITS)).toBe(86_400_000);
  });
});
