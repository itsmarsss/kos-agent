// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api, type SkillInfo } from "../api.js";
import { ExtensionsTab, moduleWords } from "./Extensions.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("asks in the row what an update asks, and goes on only with that yes", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const skill: SkillInfo = { name: "receipts", description: "Files receipts.", kind: "prompt", file: "skills/receipts/SKILL.md", enabled: true, promoted: false, origin: "https://github.com/x/receipts.git" };
  vi.spyOn(api, "skills").mockResolvedValue({ skills: [skill], invalid: [] });
  vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(api, "modules").mockResolvedValue({ modules: [], invalid: [], builtins: [] });
  const update = vi.spyOn(api, "updateSkill").mockImplementation(async (_name, yes) => (yes === "w1" ? { updated: "receipts" } : { ask: { text: "Updating loses those changes.", yes: "w1" } }));
  render(<ExtensionsTab sub="skills" />);
  fireEvent.click(await screen.findByRole("button", { name: /receipts.*actions|more/i }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Update" }));
  await screen.findByText("Updating loses those changes.");
  expect(update.mock.calls).toEqual([["receipts", undefined]]);
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(update.mock.calls.at(-1)).toEqual(["receipts", "w1"]));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("says of a module how it does, and what the owner may have to do for it", () => {
  const m = { name: "notes", description: "Notes", dir: "modules/notes", enabled: true, connected: true, tools: ["list"] };
  expect(moduleWords(m)).toBe("Notes · serving 1 tool");
  expect(moduleWords({ ...m, note: "its home is now modules/notes/data" })).toBe("Notes · serving 1 tool · its home is now modules/notes/data");
  expect(moduleWords({ ...m, connected: false, error: "it stopped" })).toBe("Notes · not connected: it stopped");
});

it("says on a skill's row why it cannot run or be promoted", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const skill: SkillInfo = { name: "daily", description: "Reads the day.", kind: "script", file: "skills/daily/run.mjs", enabled: true, promoted: true, problem: 'it loads "dep", which is not in its folder' };
  vi.spyOn(api, "skills").mockResolvedValue({ skills: [skill], invalid: [] });
  vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(api, "modules").mockResolvedValue({ modules: [], invalid: [], builtins: [] });
  render(<ExtensionsTab sub="skills" />);
  await screen.findByText(/it loads "dep", which is not in its folder/);
});

it("offers to remove a skill that could not be read", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(api, "skills").mockResolvedValue({ skills: [], invalid: [{ name: "odd", reason: "no skill.json" }] });
  vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(api, "modules").mockResolvedValue({ modules: [], invalid: [], builtins: [] });
  const removed = vi.spyOn(api, "removeSkill").mockResolvedValue({ removed: "odd" });
  render(<ExtensionsTab sub="skills" />);
  fireEvent.click(await screen.findByRole("button", { name: /odd.*actions|more/i }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove…" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove odd" }));
  await waitFor(() => expect(removed).toHaveBeenCalledWith("odd"));
});
