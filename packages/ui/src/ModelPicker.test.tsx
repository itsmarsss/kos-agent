// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type Conversation } from "./api.js";
import { briefModel } from "@kos/shared";

import { middleEllipsis } from "./finder/names.js";
import { MODELS_HREF, ModelPicker } from "./ModelPicker.js";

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

const options = (): string[] => screen.getAllByRole("option").map((o) => o.textContent ?? "");

describe("a model's short name, for a narrow composer", () => {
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

describe("the composer's model chip on the API loop", () => {
  it("offers the provider's models for thinking, and is the way into Settings, Models from its menu's last item", async () => {
    mockModels("api", "stub", ["other"]);
    const save = vi.spyOn(api, "saveModelSettings");
    render(<ModelPicker chat={chat()} />);
    fireEvent.click(await screen.findByRole("button", { name: "The model for thinking" }));
    expect(options()[0]).toContain("stub");
    expect(options()[1]).toContain("other");
    fireEvent.click(await screen.findByText("All model settings…"));
    expect(window.location.hash).toBe(MODELS_HREF);
    expect(MODELS_HREF).toBe("#/settings/models");
    expect(save).not.toHaveBeenCalled();
  });
});

describe("the API loop's chip by the provider's names", () => {
  it("names the model as its provider's list does, the id its hint, wherever the provider is", async () => {
    mockModels("api", "anthropic/claude-opus-4.8", ["anthropic/claude-opus-4.8", "meta-llama/llama-3.3-70b", "mistral-large-2411"], { "anthropic/claude-opus-4.8": "Claude Opus 4.8", "meta-llama/llama-3.3-70b": "Llama 3.3 70B" });
    render(<ModelPicker chat={chat()} />);
    const chip = await screen.findByRole("button", { name: "The model for thinking" });
    await waitFor(() => expect(chip.textContent).toContain("Claude Opus 4.8"));
    expect(chip.getAttribute("title")).toBe("anthropic/claude-opus-4.8");
    fireEvent.click(chip);
    expect(options().slice(0, 3)).toEqual(["Claude Opus 4.8anthropic/claude-opus-4.8", "Llama 3.3 70Bmeta-llama/llama-3.3-70b", "mistral-large-2411"]);
  });

  it("falls back to the id, its date stamp trimmed, where the list gives no name", async () => {
    mockModels("api", "claude-haiku-4-5-20251001", ["claude-haiku-4-5-20251001"]);
    render(<ModelPicker chat={chat()} />);
    const chip = await screen.findByRole("button", { name: "The model for thinking" });
    expect(chip.querySelector(".sel-full")?.textContent).toBe("claude-haiku-4-5-20251001");
    expect(chip.querySelector(".sel-brief-shown")?.textContent).toBe("claude-haiku-4-5");
  });

  it("cuts a long id in its middle when it still does not fit, so its version stays", () => {
    // Ten characters' room, counted as characters.
    for (const id of ["claude-opus-4-8", "gpt-4.1-mini", "llama-guard-3-8b", "deepseek-coder-v2"]) {
      const cut = middleEllipsis(id, (t) => t.length <= 10, false);
      expect(cut.length).toBeLessThanOrEqual(10);
      expect(cut).toContain("…");
      expect(id.endsWith(cut.split("…")[1]!)).toBe(true);
      expect(id.startsWith(cut.split("…")[0]!)).toBe(true);
    }
    expect(middleEllipsis("claude-opus-4-8", (t) => t.length <= 10, false)).toBe("claud…-4-8");
  });
});

describe("the composer's model chip on the chat engine", () => {
  it("names what runs with nothing picked: the engine's own default, not the reasoning route", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    render(<ModelPicker chat={chat()} />);
    const chip = await screen.findByRole("button", { name: "This chat's model on Claude Code" });
    expect(chip.textContent).toContain("Large model, long context");
    expect(chip.textContent).not.toContain("gpt-5.5");
    fireEvent.click(chip);
    const offered = options();
    expect(offered[0]).toContain("Default: Large model, long context");
    expect(offered.slice(1, 3).map((o) => o.split("Large ·")[0]!.split("Small ·")[0])).toEqual(["Large", "Small"]);
    expect(offered.at(-1)).toContain("All model settings…");
  });

  it("sets this chat's own model, keeping its thinking, and the default puts it back", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const set = vi.spyOn(api, "setChatModel").mockResolvedValue({ id: "c1", pick: null });
    render(<ModelPicker chat={chat({ modelPick: { model: "large", effort: "low" } })} />);
    const chip = await screen.findByRole("button", { name: "This chat's model on Claude Code" });
    expect(chip.textContent).toContain("Large");
    expect(screen.getByRole("button", { name: "How hard it thinks" }).textContent).toContain("low thinking");
    fireEvent.click(chip);
    fireEvent.click(screen.getAllByRole("option")[2]!);
    expect(set).toHaveBeenLastCalledWith("c1", { model: "small", effort: "low" });
    await waitFor(() => expect(screen.getByRole("button", { name: "This chat's model on Claude Code" }).textContent).toContain("Small"));
    // Small takes no thinking level: none is offered.
    expect(screen.queryByRole("button", { name: "How hard it thinks" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "This chat's model on Claude Code" }));
    fireEvent.click(screen.getAllByRole("option")[0]!);
    expect(set).toHaveBeenLastCalledWith("c1", { effort: "low" });
  });

  it("on a phone offers the thinking choices in the model's menu, where its own chip has no room", async () => {
    const phone = (query: string): MediaQueryList => ({ matches: query === "(max-width: 640px)", addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;
    vi.spyOn(window, "matchMedia").mockImplementation(phone);
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const set = vi.spyOn(api, "setChatModel").mockResolvedValue({ id: "c1", pick: null });
    render(<ModelPicker chat={chat({ modelPick: { model: "large", effort: "low" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "This chat's model on Claude Code" }));
    const thinking = options().filter((o) => o.startsWith("Thinking: "));
    expect(thinking.map((o) => o.replace(/(now|how hard it thinks)$/, ""))).toEqual(["Thinking: Usual", "Thinking: low", "Thinking: high"]);
    expect(thinking[1]).toContain("now");
    fireEvent.click(screen.getAllByRole("option").find((o) => o.textContent?.startsWith("Thinking: high"))!);
    expect(set).toHaveBeenLastCalledWith("c1", { model: "large", effort: "high" });
    // The chip says the level the thinking chip would have.
    expect(screen.getByRole("button", { name: "This chat's model on Claude Code" }).textContent).toContain("Large · high");
  });

  it("keeps the thinking choices out of the model's menu at a desk, on their own chip", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    render(<ModelPicker chat={chat({ modelPick: { model: "large" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "This chat's model on Claude Code" }));
    expect(options().some((o) => o.startsWith("Thinking: "))).toBe(false);
  });

  it("follows the owner's default for the engine, and says so in the menu", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine({ model: "small" });
    render(<ModelPicker chat={chat()} />);
    const chip = await screen.findByRole("button", { name: "This chat's model on Claude Code" });
    expect(chip.textContent).toContain("Small");
    fireEvent.click(chip);
    expect(options()[0]).toContain("Default: Small");
    expect(options()[0]).toContain("as Settings, Models sets it");
  });

  it("says on the chip itself when the engine is signed out", async () => {
    mockModels("sdk", "gpt-5.5", []);
    vi.spyOn(api, "chatModels").mockResolvedValue({ engine: "sdk", name: "Claude Code", models: [], fallback: {}, error: "Claude Code is signed out: run claude and log in" });
    render(<ModelPicker chat={chat()} />);
    const link = await screen.findByRole("link", { name: "Claude Code is signed out: run claude and log in" });
    expect(link.getAttribute("href")).toBe(MODELS_HREF);
  });

  it("reads the engine and its list again on another chat", async () => {
    mockModels("sdk", "gpt-5.5", []);
    mockEngine();
    const { rerender } = render(<ModelPicker chat={chat()} />);
    await screen.findByRole("button", { name: "This chat's model on Claude Code" });
    rerender(<ModelPicker chat={chat({ id: "c2", modelPick: { model: "small" } })} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "This chat's model on Claude Code" }).textContent).toContain("Small"));
    expect(api.chatModels).toHaveBeenCalledTimes(2);
    expect(api.behaviour).toHaveBeenCalledTimes(2);
  });
});

