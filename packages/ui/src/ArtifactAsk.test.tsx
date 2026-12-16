// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type PageSummary } from "./api.js";
import { ArtifactAsk, type AskHandle } from "./ArtifactAsk.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const record: PageSummary = { id: "q3", projectSlug: "bakery", title: "Q3", path: "x", updatedAt: 1, kind: "html", artifactKind: "deck" };

function bar(props: Partial<Parameters<typeof ArtifactAsk>[0]> = {}) {
  const handle: { current: AskHandle | null } = { current: null };
  const h = { onPicking: vi.fn(), onClear: vi.fn(), onOpenChat: vi.fn(), onView: vi.fn(), onReload: vi.fn() };
  render(<ArtifactAsk ref={handle} record={record} chatName="Bakery's chat" picking={false} {...h} {...props} />);
  return { handle, ...h };
}

const ask = (words: string): void => {
  fireEvent.change(screen.getByRole("textbox", { name: "Ask KOS" }), { target: { value: words } });
  fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
};

describe("the Ask KOS bar", () => {
  it("sends the owner's words with the picked part's id, says where it went, and stops picking", async () => {
    const sent = vi.spyOn(api, "askArtifact").mockReturnValue(new Promise(() => undefined));
    const { onPicking } = bar({ picking: true, picked: { anchor: { part: "growth" }, place: { label: "Slide 2", present: true, path: "slides/growth.html", index: 1 } } });
    expect(screen.getByText("Slide 2")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Ask KOS" }).getAttribute("placeholder")).toBe("Press a part of the page to select it");
    ask("Make it punchier");
    expect(sent).toHaveBeenCalledWith("q3", "Make it punchier", { part: "growth" });
    expect(onPicking).toHaveBeenCalledWith(false);
    expect(await screen.findByText("Sent to Bakery's chat, about Slide 2. KOS is working on it.")).toBeTruthy();
  });

  it("toggles selecting, and clears the part picked", () => {
    const { onPicking, onClear } = bar({ picked: { anchor: { el: "orders" } } });
    fireEvent.click(screen.getByRole("button", { name: "Select a part for KOS" }));
    expect(onPicking).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear the part picked" }));
    expect(onClear).toHaveBeenCalled();
  });

  it("says KOS's change in place of a toast, and Undo restores the version before it, made on KOS's", async () => {
    let answer!: (v: { chat: string; version: number; reply: string }) => void;
    vi.spyOn(api, "askArtifact").mockReturnValue(new Promise((r) => (answer = r)));
    const rollback = vi.spyOn(api, "pageRollback").mockResolvedValue(record);
    const { handle, onView, onReload } = bar();
    // Nothing asked: a version is the page's to tell.
    expect(handle.current!.heard({ id: "q3", version: 4, at: 40, changed: [], parts: ["Slide 2"], by: { kind: "kos" } })).toBe(false);
    ask("Make it punchier");
    let told = false;
    act(() => void (told = handle.current!.heard({ id: "q3", version: 5, at: 50, changed: [], parts: ["Slide 2"], by: { kind: "kos", chat: "project:bakery" } })));
    expect(told).toBe(true);
    act(() => void handle.current!.heard({ id: "q3", version: 6, at: 60, changed: [], parts: ["Slide 3"], by: { kind: "kos" } }));
    // The owner's own edit is never taken for KOS's.
    expect(handle.current!.heard({ id: "q3", version: 7, at: 70, changed: [], parts: ["Slide 1"], by: { kind: "owner" } })).toBe(false);
    await act(async () => answer({ chat: "project:bakery", version: 4, reply: "Done." }));
    expect(screen.getByText("KOS changed Slide 2, Slide 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(onView).toHaveBeenCalledWith(undefined, ["Slide 2", "Slide 3"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(rollback).toHaveBeenCalledWith("q3", 4, 60);
    expect(await screen.findByText("Put back as it was at version 4.")).toBeTruthy();
    expect(onReload).toHaveBeenCalled();
    // The restore Undo made is said here, not again in a toast.
    expect(handle.current!.heard({ id: "q3", version: 8, at: 80, changed: [], parts: [], by: { kind: "restore", from: 4 } })).toBe(true);
  });

  it("shows what KOS said when it changed nothing, with a way to its chat", async () => {
    vi.spyOn(api, "askArtifact").mockResolvedValue({ chat: "project:bakery", version: 4, reply: "Slide 2 shows 12% growth." });
    const { onOpenChat } = bar();
    ask("What does slide 2 say?");
    expect(await screen.findByText("Slide 2 shows 12% growth.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(onOpenChat).toHaveBeenCalled();
  });
});
