// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type ArtifactNote } from "./api.js";
import { ArtifactNotes } from "./ArtifactNotes.js";
import { offOwnLayer, position, startHistory } from "./navhistory.js";
import { socket } from "./socket.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const note = (over: Partial<ArtifactNote> = {}): ArtifactNote => ({
  id: 1,
  artifact: "q3",
  anchor: { part: "growth" },
  version: 2,
  at: Date.now() - 60_000,
  replies: [{ id: 1, by: "owner", text: "Make this punchier", at: Date.now() - 60_000 }],
  place: { label: "Slide 2", present: true, path: "slides/growth.html", index: 1 },
  ...over,
});

function open(notes: ArtifactNote[], props: Partial<Parameters<typeof ArtifactNotes>[0]> = {}) {
  vi.spyOn(api, "notes").mockResolvedValue(notes);
  let heard: ((m: Record<string, unknown>) => void) | undefined;
  vi.spyOn(socket, "watch").mockImplementation((_c, _o, fn) => {
    heard = fn as never;
    return () => undefined;
  });
  const onShow = vi.fn();
  const onCount = vi.fn();
  const view = render(<ArtifactNotes id="q3" kind="deck" onShow={onShow} onCount={onCount} onClose={() => undefined} {...props} />);
  return { onShow, onCount, hear: (m: Record<string, unknown>) => heard?.(m), unmount: view.unmount };
}

describe("the notes beside an artifact", () => {
  it("lists open notes by their place, as text, counts them, and shows a note's part on the page", async () => {
    const { onShow, onCount } = open([note({ replies: [{ id: 1, by: "owner", text: "<b>not markup</b>", at: 1 }, { id: 2, by: "kos", text: "Done.", at: 2, tainted: "other" }] }), note({ id: 2, resolvedAt: 5 })]);
    const place = await screen.findByRole("button", { name: "Slide 2" });
    expect(screen.getByText("<b>not markup</b>")).toBeTruthy();
    expect(screen.getByText("read outside text")).toBeTruthy();
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(1));
    expect(screen.getByRole("button", { name: "Show resolved (1)" })).toBeTruthy();
    fireEvent.click(place);
    expect(onShow).toHaveBeenCalledWith({ part: "growth" }, expect.objectContaining({ index: 1 }));
  });

  it("says a comment whose part is gone keeps its name, marked removed", async () => {
    open([note({ label: "Slide 2", place: { label: "Slide 2", present: false, path: "slides/growth.html" } })]);
    // It keeps the part's name, marked removed, and has no place to show.
    expect(await screen.findByText("Slide 2 (removed)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Slide 2/ })).toBeNull();
  });

  it("pins a new note to the part picked, and sends one naming @KOS", async () => {
    open([]);
    const add = vi.spyOn(api, "addNote").mockResolvedValue({ note: note({ id: 9 }), sent: "project:bakery" });
    const box = await screen.findByRole("textbox", { name: "New comment" });
    fireEvent.change(box, { target: { value: "@KOS shorten it" } });
    fireEvent.click(screen.getByRole("button", { name: "Add and send to KOS" }));
    expect(add).toHaveBeenCalledWith("q3", "@KOS shorten it", null);
    // The comment waits on KOS's reply, on the comment itself.
    expect(await screen.findByText("KOS is working on this.")).toBeTruthy();
    cleanup();
    open([], { picked: { anchor: { tab: "spend", range: "B2" }, place: { label: "Tab Spend B2", present: true, path: "book.json" } } });
    expect(await screen.findByText("On Tab Spend B2")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "New comment" }), { target: { value: "check this" } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(add).toHaveBeenLastCalledWith("q3", "check this", { tab: "spend", range: "B2" });
  });

  it("replies, sends a note to KOS with Do it, resolves it, and reads them again when they change", async () => {
    const { hear } = open([note()]);
    const card = (await screen.findByText("Make this punchier")).closest("li.artifact-note") as HTMLElement;
    const ask = vi.spyOn(api, "askNote").mockResolvedValue({ note: note(), sent: "project:bakery" });
    fireEvent.click(within(card).getByRole("button", { name: "Do it" }));
    expect(ask).toHaveBeenCalledWith("q3", 1);
    // Working until KOS answers in the thread: not sent twice.
    expect(((await within(card).findByRole("button", { name: "Working" })) as HTMLButtonElement).disabled).toBe(true);
    const reply = vi.spyOn(api, "replyNote").mockResolvedValue({ note: note() });
    fireEvent.change(within(card).getByRole("textbox"), { target: { value: "thanks" } });
    fireEvent.click(within(card).getByRole("button", { name: "Reply" }));
    expect(reply).toHaveBeenCalledWith("q3", 1, "thanks");
    const resolve = vi.spyOn(api, "resolveNote").mockResolvedValue({ note: note({ resolvedAt: 9 }) });
    fireEvent.click(within(card).getByRole("button", { name: "Resolve" }));
    expect(resolve).toHaveBeenCalledWith("q3", 1, true);
    const again = vi.mocked(api.notes);
    const before = again.mock.calls.length;
    hear({ type: "notes", id: "other" });
    hear({ type: "notes", id: "q3" });
    expect(again.mock.calls.length).toBe(before + 1);
  });
});

describe("the comments as a phone's sheet", () => {
  afterEach(() => vi.unstubAllGlobals());
  const settle = (ms = 60): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  it("holds the page still, shuts on Back, and a page's own back leaves in one press with them open", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
    sessionStorage.clear();
    history.replaceState(null, "", "#/artifacts");
    const stop = startHistory(window);
    location.hash = "#/artifact/q3";
    await settle();
    const page = position();
    const onClose = vi.fn();
    const view = open([note()], { onClose });
    await settle();
    expect(document.documentElement.hasAttribute("data-scroll-lock")).toBe(true);
    expect(position()).toBe(page + 1);
    history.back();
    await settle();
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    // Open again: the page's back shuts them and leaves the artifact at once.
    const again = open([note()]);
    await settle();
    again.unmount();
    let left = "";
    offOwnLayer(() => {
      left = location.hash;
      history.back();
    });
    await settle(120);
    expect(left).toBe("#/artifact/q3");
    expect(location.hash).toBe("#/artifacts");
    expect(document.documentElement.hasAttribute("data-scroll-lock")).toBe(false);
    stop();
  });
});
