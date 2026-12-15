import { describe, expect, it } from "vitest";

import { effectivePick, parseModelPick, pickLabel, type EngineChoice } from "./chatmodel.js";

const choice: Pick<EngineChoice, "models" | "standard"> = {
  standard: { value: "", label: "Default (recommended)", description: "Large model, long context · Best for most work", efforts: ["low", "high"] },
  models: [
    { value: "large", label: "Large", efforts: ["low", "high"] },
    { value: "small", label: "Small" },
  ],
};

describe("a chat's model pick", () => {
  it("keeps only a model or a thinking level it can act on", () => {
    expect(parseModelPick({ model: " large ", effort: "high" })).toEqual({ model: "large", effort: "high" });
    expect(parseModelPick({ effort: "hard" })).toBeUndefined();
    expect(parseModelPick({ model: "" })).toBeUndefined();
    expect(parseModelPick(null)).toBeUndefined();
    // Only what an id can be: the engine's own marks, and short.
    expect(parseModelPick({ model: "claude-fable-5[1m]" })).toEqual({ model: "claude-fable-5[1m]" });
    expect(parseModelPick({ model: "model:tag" })).toEqual({ model: "model:tag" });
    expect(parseModelPick({ model: "org/model" })).toBeUndefined();
    expect(parseModelPick({ model: "x; rm -rf /" })).toBeUndefined();
    expect(parseModelPick({ model: "a".repeat(101), effort: "low" })).toEqual({ effort: "low" });
  });

  it("runs the chat's own pick over the owner's default, field by field", () => {
    expect(effectivePick({ model: "large" }, { model: "small", effort: "low" }, choice)).toEqual({ model: "large", effort: "low" });
    expect(effectivePick(undefined, { model: "small" }, choice)).toEqual({ model: "small" });
    expect(effectivePick(undefined, {}, choice)).toEqual({});
  });

  it("drops a thinking level the model does not take, and keeps one for a model the engine did not list", () => {
    expect(effectivePick({ model: "small", effort: "high" }, {}, choice)).toEqual({ model: "small" });
    expect(effectivePick({ effort: "high" }, {}, choice)).toEqual({ effort: "high" });
    expect(effectivePick({ model: "unlisted", effort: "high" }, {}, choice)).toEqual({ model: "unlisted", effort: "high" });
    expect(effectivePick({ model: "small", effort: "high" }, {})).toEqual({ model: "small", effort: "high" });
  });

  it("names what runs as the engine names it, and its own default by what it says of it", () => {
    expect(pickLabel(choice, "small")).toBe("Small");
    expect(pickLabel(choice, "unlisted")).toBe("unlisted");
    expect(pickLabel(choice, undefined)).toBe("Large model, long context");
    expect(pickLabel({ models: [] }, undefined)).toBe("Engine default");
  });
});
