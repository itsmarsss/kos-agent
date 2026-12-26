// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type Conversation } from "./api.js";
import { briefModel } from "@kos/shared";

import { MODELS_HREF, useChatModel, type ChatModel } from "./chatmodel.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

function mockModels(engine: "api" | "sdk", model: string, models: string[], names?: Record<string, string>): void {
  vi.spyOn(api, "modelSettings").mockResolvedValue({ routes: { reasoning: { provider: "custom", model } } } as unknown as Awaited<ReturnType<typeof api.modelSettings>>);
  vi.spyOn(api, "availableModels").mockResolvedValue({ models, ...(names ? { names } : {}) } as Awaited<ReturnType<typeof api.availableModels>>);
  vi.spyOn(api, "behaviour").mockResolvedValue({ behaviour: { engine } } as unknown as Awaited<ReturnType<typeof api.behaviour>>);
}

/** The chat engine as the host lists it: its own default apart, then what can be picked. */
function mockEngine(fallback: { model?: string; effort?: "low" | "high" } = {}): void {
  vi.spyOn(api, "chatModels").mockResolvedValue({
    engine: "sdk",
    name: "Claude Code",
    standard: { value: "", label: "Default (recommended)", description: "Large model, long context · for most work", efforts: ["low", "high"] },
    models: [
      { value: "large", label: "Large", description: "Large · for most work", efforts: ["low", "high"] },
      { value: "small", label: "Small", description: "Small · quick" },
    ],
    fallback,
  });
}

const chat = (extra: Partial<Conversation> = {}): Conversation => ({ id: "c1", title: "Notes", ...extra }) as Conversation;

/** What the box is given for a chat, once it is read. */
async function read(of: Conversation = chat()): Promise<{ now: () => ChatModel; next: (c: Conversation) => void }> {
  const { result, rerender } = renderHook(({ c }) => useChatModel(c), { initialProps: { c: of } });
  await waitFor(() => expect(result.current).toBeDefined());
  return { now: () => result.current!, next: (c) => rerender({ c }) };
}
const labels = (m: ChatModel, set = 0): string[] => m.model.choices[set]!.options.map((o) => o.label);

describe("a model's short name, for a narrow message box", () => {
  it("drops what the name adds after the model", () => {
    expect(briefModel("Opus 5 with 1M context")).toBe("Opus 5");
    expect(briefModel("Sonnet 5 (new)")).toBe("Sonnet 5");
    expect(briefModel("Haiku 5 · fast")).toBe("Haiku 5");
  });

  it("drops an id's trailing date stamp and nothing else, whoever made the model", () => {
    expect(briefModel("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5");
    expect(briefModel("gpt-4o-2024-08-06")).toBe("gpt-4o");
    expect(briefModel("command-r-plus-08-2024")).toBe("command-r-plus-08-2024");
    for (const id of ["claude-opus-4-8", "claude-3-5-sonnet", "gpt-5-mini", "mistral-large-2411", "deepseek-coder-v2", "llama-guard-3-8b", "qwen2.5-coder-32b", "gemini-2.5-pro", "o3-mini"]) expect(briefModel(id)).toBe(id);
  });
});

describe("the box's model on the API loop", () => {
  it("offers the provider's models for thinking, by its names, the id behind each", async () => {
    mockModels("api", "vendor/large-4.8", ["vendor/large-4.8", "vendor/small-3"], { "vendor/large-4.8": "Large 4.8" });
    const save = vi.spyOn(api, "setThinkingModel").mockResolvedValue({} as never);
    const { now } = await read();
    await waitFor(() => expect(now().model.name).toBe("Large 4.8"));
    expect(now().model.choices[0]!.options).toEqual([{ value: "vendor/large-4.8", label: "Large 4.8", tip: "vendor/large-4.8" }, { value: "vendor/small-3", label: "vendor/small-3" }]);
    now().model.choices[0]!.onChange("vendor/small-3");
    await waitFor(() => expect(now().model.name).toBe("vendor/small-3"));
    expect(save).toHaveBeenCalledWith("vendor/small-3");
  });

  it("is said to be for every chat, where the engine's is this chat's own", async () => {
    mockModels("api", "stub", ["stub"]);
    expect((await read()).now().model.choices[0]).toMatchObject({ label: "The model for every chat", every: true });
    cleanup();
    mockModels("sdk", "", []);
    mockEngine();
    const engine = (await read()).now().model.choices;
    expect(engine.length).toBeGreaterThan(0);
    for (const choices of engine) expect(choices.every).toBeUndefined();
  });

  it("is the way into Settings, Models", async () => {
    mockModels("api", "stub", []);
    const { now } = await read();
    now().model.settings!.act();
    expect(window.location.hash).toBe(MODELS_HREF);
    expect(MODELS_HREF).toBe("#/settings/models");
  });

  it("goes back to the model there was when the change is not kept", async () => {
    mockModels("api", "stub", ["stub", "other"]);
    vi.spyOn(api, "setThinkingModel").mockRejectedValue(new Error("no"));
    const { now } = await read();
    now().model.choices[0]!.onChange("other");
    await waitFor(() => expect(api.setThinkingModel).toHaveBeenCalled());
    await waitFor(() => expect(now().model.name).toBe("stub"));
  });

  it("says when no model is picked", async () => {
    mockModels("api", "", []);
    const { now } = await read();
    expect(now().problem).toBe("No model picked");
    expect(now().model.name).toBeUndefined();
  });
});

describe("the box's model on the chat engine", () => {
  it("names what runs with nothing picked: the engine's own default, not the reasoning route", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const { now } = await read();
    expect(now().model.name).toContain("Large model, long context");
    expect(labels(now())).toEqual(["Default", "Large", "Small"]);
    expect(now().model.choices[0]!.options[0]!.note).toContain("Large model, long context");
  });

  it("sets this chat's own model, keeping its thinking, and the default puts it back", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const set = vi.spyOn(api, "setChatModel").mockResolvedValue({ id: "c1", pick: null });
    const { now } = await read(chat({ modelPick: { model: "large", effort: "low" } }));
    expect(now().model.name).toBe("Large");
    expect(now().model.choices[1]).toMatchObject({ label: "Thinking", value: "low", short: true });
    expect(labels(now(), 1)).toEqual(["Default", "Low", "High"]);
    now().model.choices[1]!.onChange("high");
    expect(set).toHaveBeenLastCalledWith("c1", { model: "large", effort: "high" });
    await waitFor(() => expect(now().model.choices[1]!.value).toBe("high"));
    now().model.choices[0]!.onChange("small");
    expect(set).toHaveBeenLastCalledWith("c1", { model: "small", effort: "high" });
    // Small takes no thinking level: none is offered.
    await waitFor(() => expect(now().model.choices).toHaveLength(1));
    now().model.choices[0]!.onChange("");
    expect(set).toHaveBeenLastCalledWith("c1", { effort: "high" });
  });

  it("follows the owner's default for the engine, and says so", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine({ model: "small" });
    const { now } = await read();
    expect(now().model.name).toBe("Small");
    expect(now().model.choices[0]!.options[0]).toMatchObject({ label: "Default", note: "Small", tip: "From Settings, Models" });
  });

  it("says why when the engine is signed out", async () => {
    mockModels("sdk", "gpt-5.5", []);
    vi.spyOn(api, "chatModels").mockResolvedValue({ engine: "sdk", name: "Claude Code", models: [], fallback: {}, error: "Claude Code is signed out: run claude and log in" });
    const { now } = await read();
    expect(now().problem).toBe("Claude Code is signed out: run claude and log in");
  });

  it("reads the engine and its list again on another chat", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const { now, next } = await read();
    next(chat({ id: "c2", modelPick: { model: "small" } }));
    await waitFor(() => expect(now().model.name).toBe("Small"));
    expect(api.chatModels).toHaveBeenCalledTimes(2);
    expect(api.behaviour).toHaveBeenCalledTimes(2);
  });
});
