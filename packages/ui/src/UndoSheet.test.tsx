// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { toast } from "@kos/kit";
import type { UndoItem, UndoSheet as Sheet, UndoTurn } from "@kos/shared";

import { api, type ChatEvent } from "./api.js";
import { undoAnchors } from "./undoAnchors.js";
import { firstChoice, UndoSheet } from "./UndoSheet.js";

beforeAll(() => {
  window.matchMedia ??= (() => ({ addEventListener: () => undefined, removeEventListener: () => undefined, matches: false })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const item = (id: number, over: Partial<UndoItem>): UndoItem => ({ id, kind: "file", label: `f${id}.md`, change: "changed", tool: "files.write", state: "ready", ...over });

const SHEET: Sheet = {
  turn: "41",
  conversationId: "chat-1",
  first: 1000,
  last: 2000,
  items: [
    item(1, { label: "notes/plan.md", change: "created" }),
    item(2, { label: "budget_rows #4", kind: "row", detail: ["amount: 12 → 40"], state: "conflict", why: "changed since this turn", tool: "sql", seen: "abc123" }),
    item(3, { label: "big.bin", state: "kept", why: "what it was is not kept: past the turn's cap on copies" }),
    item(4, { kind: "outside", label: "Send a message to the owner: done", change: "done", state: "outside", tool: "notify" }),
  ],
};

describe("the undo sheet", () => {
  it("ticks what can go back cleanly, leaves a change made since unticked, and offers nothing for what stays or went outside", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(SHEET);
    render(<UndoSheet turn="41" conversationId="chat-1" onClose={() => undefined} onDone={() => undefined} />);
    expect(await screen.findByText("notes/plan.md")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Put back: notes/plan.md" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Put back anyway: budget_rows #4" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("checkbox", { name: /big\.bin/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /Send a message/ })).toBeNull();
    expect(screen.getByRole("heading", { name: /Can't undo/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo 1 change" })).toBeTruthy();
    expect(firstChoice(SHEET.items)).toEqual(new Set([1]));
  });

  /** The sheet with no change that stays: the chat may go back. */
  const CUTTABLE: Sheet = { ...SHEET, items: SHEET.items.filter((i) => i.state !== "kept") };

  it("sends a conflict ticked as forced and one unticked as skipped, then takes the chat back when asked", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(CUTTABLE);
    const undo = vi.spyOn(api, "undoTurn").mockResolvedValue({ undone: [2], left: [] });
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "chat-1" });
    const done = vi.fn();
    render(<UndoSheet turn="41" conversationId="chat-1" rewindTo={{ index: 3, at: 7 }} onClose={() => undefined} onDone={done} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Put back anyway: budget_rows #4" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Also take the chat back to before this turn" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo 2 changes" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(undo).toHaveBeenCalledWith({ turn: "41", skip: [], force: [2], seen: { "2": "abc123" }, cut: { index: 3, at: 7 } });
    expect(rewind).toHaveBeenCalledWith("chat-1", { index: 3, at: 7 }, { cut: true });
  });

  it("says what was put back when the chat could not go back after it", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(CUTTABLE);
    vi.spyOn(api, "undoTurn").mockResolvedValue({ undone: [1, 2], left: [] });
    vi.spyOn(api, "rewind").mockRejectedValue(new Error("This chat is working: stop it or wait, then try again."));
    const warned = vi.spyOn(toast, "warning");
    const done = vi.fn();
    render(<UndoSheet turn="41" conversationId="chat-1" rewindTo={{ index: 3, at: 7 }} onClose={() => undefined} onDone={done} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Put back anyway: budget_rows #4" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Also take the chat back to before this turn" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo 2 changes" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(warned).toHaveBeenCalledWith("Put back 2 changes, but not the chat", { description: "This chat is working: stop it or wait, then try again." });
  });

  it("leaves a change made since out by the owner's choice, not as one that failed", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(SHEET);
    const undo = vi.spyOn(api, "undoTurn").mockResolvedValue({ undone: [1], left: [] });
    render(<UndoSheet turn="41" conversationId="chat-1" onClose={() => undefined} onDone={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Undo 1 change" }));
    await waitFor(() => expect(undo).toHaveBeenCalledWith({ turn: "41", skip: [2], force: [], seen: {} }));
  });

  it("offers no way back for the chat while a change stays, or where a program may have written unseen", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(SHEET);
    render(<UndoSheet turn="41" conversationId="chat-1" rewindTo={{ index: 3, at: 7 }} onClose={() => undefined} onDone={() => undefined} />);
    await screen.findByText("notes/plan.md");
    expect(screen.queryByRole("checkbox", { name: /take the chat back/ })).toBeNull();
    cleanup();
    vi.spyOn(api, "undoSheet").mockResolvedValue({ ...CUTTABLE, uncertain: true });
    render(<UndoSheet turn="41" conversationId="chat-1" rewindTo={{ index: 3, at: 7 }} onClose={() => undefined} onDone={() => undefined} />);
    await screen.findByText("notes/plan.md");
    expect(screen.queryByRole("checkbox", { name: /take the chat back/ })).toBeNull();
  });

  it("does not take the chat back when something could not be put back", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue(CUTTABLE);
    vi.spyOn(api, "undoTurn").mockResolvedValue({ undone: [], left: [{ id: 1, why: "the copy kept of it is gone" }] });
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "chat-1" });
    const done = vi.fn();
    render(<UndoSheet turn="41" conversationId="chat-1" rewindTo={{ index: 3, at: 7 }} onClose={() => undefined} onDone={done} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Also take the chat back to before this turn" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo 1 change" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(rewind).not.toHaveBeenCalled();
  });

  it("holds the button until something is chosen", async () => {
    vi.spyOn(api, "undoSheet").mockResolvedValue({ ...SHEET, items: [SHEET.items[1]!, SHEET.items[3]!] });
    render(<UndoSheet turn="41" conversationId="chat-1" onClose={() => undefined} onDone={() => undefined} />);
    expect(await screen.findByText("Tick a change to put back first.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Take the chat back" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("where a turn's Undo shows", () => {
  const msg = (role: "you" | "kos", at: number, text: string = role): ChatEvent => ({ kind: "message", role, text, at });
  const turn = (key: string, first: number): UndoTurn => ({ turn: key, first, last: first + 5, changes: 1, outside: 0, undone: false });

  it("is KOS's last reply to the owner's message the turn answered", () => {
    const events: ChatEvent[] = [
      msg("you", 100),
      msg("kos", 101, "on it"),
      { kind: "tool", name: "files.write", summary: "", args: {} },
      msg("kos", 130, "done"),
      msg("you", 200),
      msg("kos", 210, "nothing to change"),
      msg("you", 300),
      msg("kos", 320, "wrote it"),
    ];
    const anchors = undoAnchors(events, [turn("a", 105), turn("c", 305)]);
    expect([...anchors].map(([i, t]) => [i, t.turn])).toEqual([
      [3, "a"],
      [7, "c"],
    ]);
  });

  it("has nowhere to show for a turn KOS said nothing after", () => {
    expect(undoAnchors([msg("you", 100)], [turn("a", 105)]).size).toBe(0);
  });
});
