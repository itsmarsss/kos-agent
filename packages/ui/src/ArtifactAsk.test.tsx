// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type PageSummary } from "./api.js";
import { ASK_GRACE_MS, ArtifactAsk, type AskHandle } from "./ArtifactAsk.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const record: PageSummary = { id: "q3", projectSlug: "bakery", title: "Q3", path: "x", updatedAt: 1, kind: "html", artifactKind: "deck" };

function bar(props: Partial<Parameters<typeof ArtifactAsk>[0]> = {}) {
  const handle: { current: AskHandle | null } = { current: null };
  const h = { onPicking: vi.fn(), onClear: vi.fn(), onOpenChat: vi.fn(), onView: vi.fn(), onReload: vi.fn() };
  render(<ArtifactAsk ref={handle} record={record} chatName="Bakery's chat" chatId="project:bakery" picking={false} {...h} {...props} />);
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
    expect(screen.getByRole("textbox", { name: "Ask KOS" }).getAttribute("placeholder")).toBe("Ask about Slide 2…");
    ask("Make it punchier");
    expect(sent).toHaveBeenCalledWith("q3", "Make it punchier", { part: "growth" });
    expect(onPicking).toHaveBeenCalledWith(false);
    expect(await screen.findByText("Sent to Bakery's chat. KOS is working on it.")).toBeTruthy();
    expect(screen.getByText("“Make it punchier”")).toBeTruthy();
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
    act(() => void handle.current!.heard({ id: "q3", version: 6, at: 60, changed: [], parts: ["Slide 3"], by: { kind: "kos", chat: "project:bakery" } }));
    await act(async () => answer({ chat: "project:bakery", version: 4, reply: "Done." }));
    // One ask's changes are one notice.
    expect(screen.getByText("KOS changed Slide 2, Slide 3 (2 changes)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(onView).toHaveBeenCalledWith(undefined, ["Slide 2", "Slide 3"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    // Undo goes back to before the ask, made on its last change.
    expect(rollback).toHaveBeenCalledWith("q3", 4, 60);
    expect(await screen.findByText("Put back.")).toBeTruthy();
    expect(onReload).toHaveBeenCalled();
    // The restore Undo made is said here, not again in a toast; another restore is not it.
    expect(handle.current!.heard({ id: "q3", version: 8, at: 80, changed: [], parts: [], by: { kind: "restore", from: 2 } })).toBe(false);
    expect(handle.current!.heard({ id: "q3", version: 8, at: 80, changed: [], parts: [], by: { kind: "restore", from: 4 } })).toBe(true);
  });

  it("takes no other chat's change as its own, and lets an old notice and its Undo go when someone else changes it", async () => {
    vi.spyOn(api, "askArtifact").mockReturnValue(new Promise(() => undefined));
    const { handle } = bar();
    ask("Make it punchier");
    act(() => void handle.current!.heard({ id: "q3", version: 5, at: 50, changed: [], parts: ["The whole document"], by: { kind: "kos", chat: "project:bakery" } }));
    // KOS's own phrase reads in the sentence in lower case.
    expect(screen.getByText("KOS changed the whole document")).toBeTruthy();
    let taken = true;
    act(() => void (taken = handle.current!.heard({ id: "q3", version: 6, at: 61, changed: [], parts: ["Slide 4"], by: { kind: "kos", chat: "cron:7" } })));
    expect(taken).toBe(false);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Nor is the owner's own edit KOS's.
    expect(handle.current!.heard({ id: "q3", version: 7, at: 70, changed: [], parts: ["Slide 1"], by: { kind: "owner" } })).toBe(false);
  });

  it("names the part picked by its chip's words, not by the heading KOS just wrote", () => {
    vi.spyOn(api, "askArtifact").mockReturnValue(new Promise(() => undefined));
    const { handle } = bar({ picked: { anchor: { part: "beds" }, place: { label: "Beds", present: true, path: "sections/beds.html" } } });
    ask("Rename it");
    act(() => void handle.current!.heard({ id: "q3", version: 5, at: 50, changed: ["sections/beds.html"], parts: ["Raised beds"], by: { kind: "kos", chat: "project:bakery" } }));
    expect(screen.getByText("KOS changed Beds")).toBeTruthy();
  });

  it("says a part picked is gone, and asks nothing about it", () => {
    const sent = vi.spyOn(api, "askArtifact");
    bar({ picked: { anchor: { part: "beds" }, place: { label: "Staff", present: false, path: "sections/staff.html" } } });
    expect(screen.getByText("Staff (removed)")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Ask KOS" }), { target: { value: "fix it" } });
    expect((screen.getByRole("button", { name: "Ask KOS" }) as HTMLButtonElement).disabled).toBe(true);
    expect(sent).not.toHaveBeenCalled();
  });

  it("takes a comment's change in its chat as an ask's, with View and Undo", () => {
    const { handle } = bar();
    act(() => handle.current!.expect("project:bakery"));
    let taken = false;
    act(() => void (taken = handle.current!.heard({ id: "q3", version: 9, at: 90, changed: [], parts: ["Slide 1"], by: { kind: "kos", chat: "project:bakery" } })));
    expect(taken).toBe(true);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("never folds a later change into an earlier notice: two asks and a comment, Undo takes back only the last", async () => {
    const rollback = vi.spyOn(api, "pageRollback").mockResolvedValue(record);
    vi.spyOn(api, "askArtifact").mockResolvedValue({ chat: "project:bakery", version: 1, reply: "Done." });
    const { handle } = bar({ picked: { anchor: { part: "orders" }, place: { label: "Slide 2", present: true, path: "slides/orders.html", index: 1 } } });
    const kos = (version: number, parts: string[]) => act(() => void handle.current!.heard({ id: "q3", version, at: version * 10, changed: ["slides/orders.html"], parts, by: { kind: "kos", chat: "project:bakery" } }));
    ask("punchier");
    kos(2, ["Orders are up!"]);
    await act(async () => undefined);
    // Named by the chip's words when picked, not the heading KOS wrote.
    expect(screen.getByText("KOS changed Slide 2")).toBeTruthy();
    ask("shorter");
    kos(3, ["Orders up"]);
    // A comment sent to KOS in that chat, its change v4.
    act(() => handle.current!.expect("project:bakery"));
    act(() => void handle.current!.heard({ id: "q3", version: 4, at: 40, changed: ["slides/orders.html"], parts: ["Slide 2"], by: { kind: "kos", chat: "project:bakery" } }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(rollback).toHaveBeenCalledWith("q3", 3, 40);
  });

  it("takes one ask's several changes as one notice, its Undo back to before the ask", async () => {
    const rollback = vi.spyOn(api, "pageRollback").mockResolvedValue(record);
    vi.spyOn(api, "askArtifact").mockReturnValue(new Promise(() => undefined));
    const { handle } = bar();
    ask("punchier");
    act(() => void handle.current!.heard({ id: "q3", version: 2, at: 20, changed: [], parts: ["Slide 2"], by: { kind: "kos", chat: "project:bakery" } }));
    act(() => void handle.current!.heard({ id: "q3", version: 3, at: 30, changed: [], parts: ["Slide 2"], by: { kind: "kos", chat: "project:bakery" } }));
    expect(screen.getByText("KOS changed Slide 2 (2 changes)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(rollback).toHaveBeenCalledWith("q3", 1, 30);
  });

  it("closes a comment's window once KOS has answered it: a later change in that chat is another's", () => {
    const { handle } = bar();
    act(() => handle.current!.expect("project:bakery"));
    act(() => handle.current!.answered());
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + ASK_GRACE_MS + 100);
    expect(handle.current!.heard({ id: "q3", version: 9, at: 90, changed: [], parts: ["Slide 1"], by: { kind: "kos", chat: "project:bakery" } })).toBe(false);
  });

  it("keeps the words typed for an artifact while the bar is put away", () => {
    const first = bar();
    fireEvent.change(screen.getByRole("textbox", { name: "Ask KOS" }), { target: { value: "half a thought" } });
    expect(first.handle.current!.hasDraft()).toBe(true);
    cleanup();
    bar();
    expect((screen.getByRole("textbox", { name: "Ask KOS" }) as HTMLTextAreaElement).value).toBe("half a thought");
    fireEvent.change(screen.getByRole("textbox", { name: "Ask KOS" }), { target: { value: "" } });
  });

  it("says Waiting for KOS on a second send, keeps the words of a refused one, and marks a late reply after Undo as undone", async () => {
    let answer!: (v: { chat: string; version: number; reply: string }) => void;
    vi.spyOn(api, "askArtifact").mockReturnValueOnce(new Promise((r) => (answer = r))).mockRejectedValueOnce(new Error("KOS is halted"));
    vi.spyOn(api, "pageRollback").mockResolvedValue(record);
    const { handle } = bar();
    ask("Round it");
    ask("and again");
    expect(screen.getByText("Waiting for KOS…")).toBeTruthy();
    act(() => void handle.current!.heard({ id: "q3", version: 5, at: 50, changed: [], parts: ["B4"], by: { kind: "kos", chat: "project:bakery" } }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Put back.")).toBeTruthy();
    await act(async () => answer({ chat: "project:bakery", version: 4, reply: "Rounded it." }));
    expect(screen.getByText("Rounded it. (undone)")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Ask KOS" }), { target: { value: "try once more" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    expect(await screen.findByText("Not sent: KOS is halted")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Ask KOS" }) as HTMLTextAreaElement).value).toBe("try once more");
  });

  it("asks about one cell in words, and keeps a later reply from undoing what the owner put back", async () => {
    let answer!: (v: { chat: string; version: number; reply: string }) => void;
    vi.spyOn(api, "askArtifact").mockReturnValue(new Promise((r) => (answer = r)));
    vi.spyOn(api, "pageRollback").mockResolvedValue(record);
    const { handle } = bar({ picked: { anchor: { tab: "costs", range: "B4" } } });
    expect(screen.getByRole("textbox", { name: "Ask KOS" }).getAttribute("placeholder")).toBe("Ask KOS about this cell");
    ask("Round it");
    act(() => void handle.current!.heard({ id: "q3", version: 5, at: 50, changed: [], parts: ["B4"], by: { kind: "kos", chat: "project:bakery" } }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Put back.")).toBeTruthy();
    await act(async () => answer({ chat: "project:bakery", version: 4, reply: "Rounded it." }));
    expect(screen.getByText("Rounded it. (undone)")).toBeTruthy();
  });

  it("stops taking KOS's versions as its answer a moment after the turn ends", async () => {
    vi.spyOn(api, "askArtifact").mockResolvedValue({ chat: "project:bakery", version: 4, reply: "Done." });
    const { handle } = bar();
    ask("Make it punchier");
    expect(await screen.findByText("Done.")).toBeTruthy();
    const late = (at: number) => ({ id: "q3", version: 5, at, changed: [], parts: ["Slide 2"], by: { kind: "kos" as const, chat: "project:bakery" } });
    expect(handle.current!.heard(late(50))).toBe(true);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + ASK_GRACE_MS + 100);
    expect(handle.current!.heard(late(60))).toBe(false);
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
