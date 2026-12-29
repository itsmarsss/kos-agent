import { describe, expect, it } from "vitest";

import { SentFrom } from "./sentfrom.js";

describe("which panel words went from", () => {
  it("is the latest that said them in that chat, whichever opened first, each taken once", () => {
    const sent = new SentFrom<string>();
    sent.went("a", "k", "c1", "go on");
    sent.went("b", "k", "c1", "go on");
    sent.went("a", "k", "c2", "go on");
    sent.went("a", "k2", "c1", "go on");
    expect(sent.take("k", "c1", "go on", ["a", "b"])).toBe("b");
    expect(sent.take("k", "c1", "go on", ["a", "b"])).toBe("a");
    expect(sent.take("k", "c1", "go on", ["a", "b"])).toBeUndefined();
    expect(sent.take("k", "c2", "go on", ["b"])).toBeUndefined();
    expect(sent.take("k", "c2", "go on", ["a", "b"])).toBe("a");
  });

  it("forgets words once the chat has them, the first sent first, and a panel once it closed", () => {
    const sent = new SentFrom<string>();
    // An older "go on" is in the chat already: it answers nothing sent since.
    sent.show("k", "c1", ["go on"]);
    sent.went("a", "k", "c1", "go on");
    sent.show("k", "c1", ["go on"]);
    sent.went("b", "k", "c1", "go on");
    sent.show("k", "c1", ["go on", "go on"]);
    expect(sent.take("k", "c1", "go on", ["a"])).toBeUndefined();
    expect(sent.take("k", "c1", "go on", ["a", "b"])).toBe("b");
    sent.went("a", "k", "c1", "use the Visa");
    sent.show("k", "c1", ["go on", "go on", "use the Visa"]);
    expect(sent.take("k", "c1", "use the Visa", ["a", "b"])).toBeUndefined();
    sent.went("a", "k", "c1", "stay");
    sent.gone("a");
    expect(sent.take("k", "c1", "stay", ["a", "b"])).toBeUndefined();
  });

  it("knows words sent before the panel showed a chat", () => {
    const sent = new SentFrom<string>();
    sent.went("a", "k", undefined, "hello");
    expect(sent.take("k", "c1", "hello", ["b", "a"])).toBe("a");
  });
});
