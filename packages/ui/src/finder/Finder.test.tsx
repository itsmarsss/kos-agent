// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type DirEntry, type FileContent } from "../api.js";
import { FilesPage } from "../FilesPage.js";
import { position, startHistory } from "../navhistory.js";
import { Finder } from "./Finder.js";
import { forgetArtifactIndex, forgetHostFinder } from "./open.js";
import { clearToasts, ToastHost } from "@kos/kit";

// The app mounts the one toast host; a page on its own here gets one too.
beforeEach(() => void render(<ToastHost />));

/**
 * The file manager as Finder has it: choosing by click, Shift and Cmd, the
 * keys, Quick Look on Space, renaming in place, moving by a drag, the trash
 * and back, and one column at a phone's width.
 */

const d = (path: string, kind: "dir" | "file" = "file", size = 10): DirEntry => ({ name: path.split("/").pop()!, path, kind, size, modifiedAt: 1 });

let tree: Record<string, DirEntry[]>;
const main = (): HTMLElement => document.querySelector(".finder-main") as HTMLElement;
const row = (path: string): HTMLElement => [...document.querySelectorAll<HTMLElement>("[data-path]")].find((el) => el.dataset.path === path)!;
const chosen = (): string[] => [...document.querySelectorAll<HTMLElement>(".is-selected")].map((el) => el.dataset.path!);
const key = (k: string, mods: Partial<KeyboardEventInit> = {}): void => {
  fireEvent.keyDown(main(), { key: k, ...mods });
};

function transfer(): DataTransfer {
  const data: Record<string, string> = {};
  return {
    get types() {
      return Object.keys(data);
    },
    getData: (t: string) => data[t] ?? "",
    setData: (t: string, v: string) => {
      data[t] = v;
    },
    files: [],
    dropEffect: "none",
    effectAllowed: "all",
  } as unknown as DataTransfer;
}

beforeEach(() => {
  tree = {
    ".": [d("projects", "dir"), d("downloads", "dir"), { ...d("kos.sqlite"), reserved: true }],
    projects: [d("projects/garden", "dir")],
    "projects/garden": [d("projects/garden/beds", "dir"), d("projects/garden/a.md"), d("projects/garden/b.txt"), d("projects/garden/plan.docx"), d("projects/garden/c.txt")],
    "projects/garden/beds": [d("projects/garden/beds/bed-1.md")],
    downloads: [],
  };
  vi.stubGlobal("IntersectionObserver", class {
    observe(): void {}
    disconnect(): void {}
  });
  vi.spyOn(api, "files").mockImplementation(async (path = ".") => {
    if (!tree[path]) throw new Error(`no such folder: ${path}`);
    return { path, entries: tree[path] };
  });
  vi.spyOn(api, "projects").mockResolvedValue([{ slug: "garden", name: "Garden", type: "project", status: "active", lastTouchedAt: 0 }]);
  vi.spyOn(api, "file").mockImplementation(async (path): Promise<FileContent> => ({ path, size: 10, modifiedAt: 1, text: `words of ${path}`, language: "text" }));
  vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0 });
  vi.spyOn(api, "artifacts").mockResolvedValue([]);
  forgetHostFinder();
  forgetArtifactIndex();
  try {
    localStorage.clear();
  } catch {
    // jsdom always has it.
  }
});

afterEach(() => {
  clearToasts();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openGarden(props: Partial<Parameters<typeof Finder>[0]> = {}) {
  const onAsk = vi.fn();
  render(<Finder path="projects/garden" onAsk={onAsk} {...props} />);
  await screen.findByText("a.md");
  return { onAsk };
}

describe("the finder", () => {
  it("chooses by click, Shift and Cmd, and moves the choice with the arrows", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    fireEvent.mouseDown(row("projects/garden/plan.docx"), { shiftKey: true });
    expect(chosen()).toEqual(["projects/garden/a.md", "projects/garden/b.txt", "projects/garden/c.txt", "projects/garden/plan.docx"]);
    fireEvent.mouseDown(row("projects/garden/b.txt"), { metaKey: true });
    expect(chosen()).toEqual(["projects/garden/a.md", "projects/garden/c.txt", "projects/garden/plan.docx"]);
    key("ArrowUp");
    expect(chosen()).toEqual(["projects/garden/c.txt"]);
    key("ArrowUp", { shiftKey: true });
    expect(chosen()).toEqual(["projects/garden/b.txt", "projects/garden/c.txt"]);
    key("a", { metaKey: true });
    expect(chosen()).toHaveLength(5);
    expect(screen.getByText("5 of 5 items")).toBeTruthy();
  });

  it("narrows a choice of several to the one clicked, but keeps them all for a drag", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    fireEvent.mouseDown(row("projects/garden/c.txt"), { shiftKey: true });
    fireEvent.click(row("projects/garden/c.txt"), { shiftKey: true });
    expect(chosen()).toHaveLength(3);
    // Pressed on one already chosen: all are kept, so a drag would take them all.
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    expect(chosen()).toHaveLength(3);
    // Let go with no drag: that one alone.
    fireEvent.click(row("projects/garden/b.txt"));
    expect(chosen()).toEqual(["projects/garden/b.txt"]);
  });

  it("clears the choice on Escape, and leaves a second Escape to what holds it", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    const first = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void main().dispatchEvent(first));
    expect(first.defaultPrevented).toBe(true);
    expect(chosen()).toEqual([]);
    const second = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void main().dispatchEvent(second));
    expect(second.defaultPrevented).toBe(false);
  });

  it("opens the folder it is in on the Files page from a panel's menu", async () => {
    const onOpenInFiles = vi.fn();
    render(<Finder root="projects/garden" rootName="Garden" path="projects/garden/beds" sidebar={false} onOpenInFiles={onOpenInFiles} />);
    await screen.findByText("bed-1.md");
    fireEvent.contextMenu(main(), { button: 2, clientX: 5, clientY: 5 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open in Files" }));
    expect(onOpenInFiles).toHaveBeenCalledWith("projects/garden/beds");
  });

  it("goes to a name as it is typed", async () => {
    await openGarden();
    key("p");
    expect(chosen()).toEqual(["projects/garden/plan.docx"]);
    key("b");
    // "pb" names nothing; a pause starts the name again.
    expect(chosen()).toEqual(["projects/garden/plan.docx"]);
  });

  it("opens Quick Look on Space, steps with the arrows, and closes on Space", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key(" ");
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    await waitFor(() => expect(document.querySelector(".preview-pre")?.textContent).toBe("words of projects/garden/a.md"));
    key("ArrowDown");
    expect(await screen.findByRole("dialog", { name: "Quick Look: b.txt" })).toBeTruthy();
    // Up past the first file stays on it: the folder above has nothing to look at, so Quick Look stays up.
    key("ArrowUp");
    key("ArrowUp");
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    key(" ");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens a folder in place under its triangle, and into it on Cmd+Down, and back on Cmd+Up", async () => {
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    fireEvent.mouseDown(row("projects/garden/beds"));
    key("ArrowLeft");
    await waitFor(() => expect(screen.queryByText("bed-1.md")).toBeNull());
    key("ArrowDown", { metaKey: true });
    await screen.findByText("bed-1.md");
    expect(screen.queryByText("a.md")).toBeNull();
    key("ArrowUp", { metaKey: true });
    await screen.findByText("a.md");
  });

  it("renames in place on F2, keeping the extension out of the selection", async () => {
    const rename = vi.spyOn(api, "renameFile").mockResolvedValue({ path: "projects/garden/notes.md" });
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("F2");
    const field = screen.getByRole("textbox", { name: "Rename a.md" }) as HTMLInputElement;
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 1]);
    fireEvent.change(field, { target: { value: "notes.md" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(rename).toHaveBeenCalledWith("projects/garden/a.md", "projects/garden/notes.md"));
  });

  it("moves what is dragged onto a folder, a sidebar place, or the path", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    fireEvent.mouseDown(row("projects/garden/b.txt"), { metaKey: true });
    const dt = transfer();
    fireEvent.dragStart(row("projects/garden/b.txt"), { dataTransfer: dt });
    fireEvent.dragOver(row("projects/garden/beds"), { dataTransfer: dt });
    expect(row("projects/garden/beds").className).toContain("is-drop");
    fireEvent.drop(row("projects/garden/beds"), { dataTransfer: dt });
    await waitFor(() => expect(rename).toHaveBeenCalledTimes(2));
    expect(rename).toHaveBeenCalledWith("projects/garden/a.md", "projects/garden/beds/a.md");
    expect(rename).toHaveBeenCalledWith("projects/garden/b.txt", "projects/garden/beds/b.txt");

    const one = transfer();
    fireEvent.dragStart(row("projects/garden/c.txt"), { dataTransfer: one });
    fireEvent.drop(within(screen.getByRole("navigation", { name: "Locations" })).getByRole("button", { name: "Downloads" }), { dataTransfer: one });
    await waitFor(() => expect(rename).toHaveBeenCalledWith("projects/garden/c.txt", "downloads/c.txt"));
  });

  it("undoes a move and a rename", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    await openGarden();
    const dt = transfer();
    fireEvent.dragStart(row("projects/garden/a.md"), { dataTransfer: dt });
    fireEvent.drop(row("projects/garden/beds"), { dataTransfer: dt });
    expect(await screen.findByText("Moved a.md to beds")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rename).toHaveBeenLastCalledWith("projects/garden/beds/a.md", "projects/garden/a.md"));
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    key("F2");
    const field = screen.getByRole("textbox", { name: "Rename b.txt" });
    fireEvent.change(field, { target: { value: "c2.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("Renamed to c2.txt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rename).toHaveBeenLastCalledWith("projects/garden/c2.txt", "projects/garden/b.txt"));
  });

  it("moves nothing for a drop of its type that it did not start", async () => {
    const rename = vi.spyOn(api, "renameFile").mockResolvedValue({ path: "x" });
    await openGarden();
    const forged = transfer();
    forged.setData("application/x-kos-paths", JSON.stringify({ token: "guess", paths: ["projects/garden/a.md"] }));
    fireEvent.drop(row("projects/garden/beds"), { dataTransfer: forged });
    const old = transfer();
    fireEvent.dragStart(row("projects/garden/a.md"), { dataTransfer: old });
    fireEvent.dragEnd(row("projects/garden/a.md"));
    fireEvent.drop(row("projects/garden/beds"), { dataTransfer: old });
    await new Promise((r) => setTimeout(r, 50));
    expect(rename).not.toHaveBeenCalled();
  });

  it("moves to the trash on Cmd+Delete, with an Undo that puts it back", async () => {
    const trash = vi.spyOn(api, "trashFile").mockResolvedValue({ id: "1-aa", path: "projects/garden/a.md", name: "a.md", kind: "file", size: 1, trashedAt: 1 });
    const restore = vi.spyOn(api, "restoreFile").mockResolvedValue({ path: "projects/garden/a.md" });
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("Backspace", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledWith("projects/garden/a.md"));
    expect(await screen.findByText("Moved a.md to the Trash")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith("1-aa"));
  });

  it("empties the trash only once asked and answered", async () => {
    vi.spyOn(api, "fileTrash").mockResolvedValue({ items: [{ id: "1-aa", path: "notes/x.md", name: "x.md", kind: "file", size: 3, trashedAt: 1 }] });
    const empty = vi.spyOn(api, "emptyFileTrash").mockResolvedValue({ removed: 1 });
    const restore = vi.spyOn(api, "restoreFile").mockResolvedValue({ path: "notes/x.md" });
    await openGarden();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Locations" })).getByRole("button", { name: "Trash" }));
    expect(await screen.findByText("x.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith("1-aa"));
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(empty).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Empty the trash?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(empty).toHaveBeenCalledWith());
  });

  it("shows columns with the chosen file's facts at the end, and remembers the view per folder", async () => {
    vi.spyOn(api, "fileInfo").mockImplementation(async (path) => ({ ...d(path), createdAt: 1, project: { slug: "garden", name: "Garden" } }));
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "View as columns" }));
    fireEvent.mouseDown(row("projects/garden/beds"));
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    fireEvent.mouseDown(row("projects/garden/beds/bed-1.md"));
    expect(await screen.findByText("Project")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("kos.finder.views")!)).toEqual({ "projects/garden": "columns" });
  });

  it("hides KOS's own files until asked, and remembers the choice", async () => {
    render(<Finder path="." />);
    await screen.findByText("projects");
    expect(screen.queryByText("kos.sqlite")).toBeNull();
    fireEvent.contextMenu(main(), { clientX: 5, clientY: 5 });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Show KOS's files" }));
    expect(await screen.findByText("kos.sqlite")).toBeTruthy();
    expect(localStorage.getItem("kos.finder.showOwn")).toBe("1");
  });

  it("opens on a tap and asks for the menu on a long press: a finger has no double press or other button", async () => {
    await openGarden();
    const tap = (el: HTMLElement): void => {
      fireEvent.pointerDown(el, { pointerType: "touch", clientX: 5, clientY: 5 });
      fireEvent.mouseDown(el);
      fireEvent.pointerUp(el, { pointerType: "touch" });
      fireEvent.click(el);
    };
    // A tap opens, as a double press does: the file view, not a glance.
    tap(row("projects/garden/a.md"));
    const view = await screen.findByRole("region", { name: "a.md" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(view, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "a.md" })).toBeNull());
    // A click from a mouse still only chooses.
    fireEvent.pointerDown(row("projects/garden/b.txt"), { pointerType: "mouse" });
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    fireEvent.click(row("projects/garden/b.txt"));
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(row("projects/garden/c.txt"), { pointerType: "touch", clientX: 5, clientY: 5 });
      act(() => vi.advanceTimersByTime(600));
      fireEvent.pointerUp(row("projects/garden/c.txt"), { pointerType: "touch" });
      fireEvent.click(row("projects/garden/c.txt"));
    } finally {
      vi.useRealTimers();
    }
    expect(screen.getByRole("menu", { name: "Actions for c.txt" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Quick Look: c.txt" })).toBeNull();
  });

  it("names a folder before making it at the workspace's top level, which cannot be renamed after", async () => {
    const make = vi.spyOn(api, "makeDir").mockResolvedValue({ path: "garden" });
    render(<Finder path="." />);
    await screen.findByText("projects");
    key("n", { shiftKey: true, metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    expect(make).not.toHaveBeenCalled();
    const field = within(dialog).getByRole("textbox") as HTMLInputElement;
    expect(field.value).toBe("untitled folder");
    fireEvent.change(field, { target: { value: "garden" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(make).toHaveBeenCalledWith("garden"));
  });

  it("opens the new folder's name selected, so typing replaces it, and Return makes it", async () => {
    const make = vi.spyOn(api, "makeDir").mockResolvedValue({ path: "garden" });
    render(<Finder path="." />);
    await screen.findByText("projects");
    key("n", { shiftKey: true, metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    const field = within(dialog).getByRole("textbox") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "untitled folder".length]);
    fireEvent.change(field, { target: { value: "garden" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(make).toHaveBeenCalledWith("garden"));
  });

  it("marks KOS's own files and offers nothing that would change them, saying why", async () => {
    const trash = vi.spyOn(api, "trashFile");
    localStorage.setItem("kos.finder.showOwn", "1");
    render(<Finder path="." />);
    await screen.findByText("kos.sqlite");
    const own = row("kos.sqlite");
    expect(own.dataset.reserved).toBe("true");
    expect(own.getAttribute("draggable")).toBe("false");
    fireEvent.contextMenu(own, { clientX: 5, clientY: 5 });
    const items = screen.getAllByRole("menuitem").map((el) => el.textContent ?? "");
    expect(items.some((t) => t.startsWith("Get Info"))).toBe(true);
    for (const word of ["Rename", "Duplicate", "Move to", "Move to trash"]) expect(items.some((t) => t.startsWith(word))).toBe(false);
    expect(items).toContain("KOS's own file: it can't be renamed, moved or trashed");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(own);
    key("Enter");
    expect(screen.queryByRole("textbox", { name: "Rename kos.sqlite" })).toBeNull();
    key("Backspace", { metaKey: true });
    expect(trash).not.toHaveBeenCalled();
  });

  it("asks KOS about what is chosen, and shows its facts on Cmd+I", async () => {
    vi.spyOn(api, "fileInfo").mockResolvedValue({ ...d("projects/garden/plan.docx"), createdAt: 1, pages: 3, pagesUnit: "pages" });
    const { onAsk } = await openGarden();
    fireEvent.contextMenu(row("projects/garden/plan.docx"), { clientX: 5, clientY: 5 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Ask KOS about this" }));
    expect(onAsk).toHaveBeenCalledWith(["projects/garden/plan.docx"]);
    fireEvent.mouseDown(row("projects/garden/plan.docx"));
    key("i", { metaKey: true });
    expect(await screen.findByText("Pages")).toBeTruthy();
    expect(screen.getByText("Word document", { selector: "dd" })).toBeTruthy();
  });

  it("chooses the copy after Cmd+D, so the next Cmd+Delete trashes the copy and not the original", async () => {
    vi.spyOn(api, "copyFile").mockImplementation(async (from) => {
      const made = from.replace(/\.md$/, " copy.md");
      tree["projects/garden"]!.push(d(made));
      return { path: made };
    });
    const trash = vi.spyOn(api, "trashFile").mockResolvedValue({ id: "1-aa", path: "projects/garden/a copy.md", name: "a copy.md", kind: "file", size: 1, trashedAt: 1 });
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("d", { metaKey: true });
    await waitFor(() => expect(chosen()).toEqual(["projects/garden/a copy.md"]));
    key("Backspace", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledWith("projects/garden/a copy.md"));
    expect(trash).not.toHaveBeenCalledWith("projects/garden/a.md");
  });

  it("opens the chosen file's own menu on the menu key and Shift+F10, and the folder's with nothing chosen", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("ContextMenu");
    expect(screen.getByRole("menu", { name: "Actions for a.md" })).toBeTruthy();
    const items = screen.getAllByRole("menuitem").map((el) => el.textContent ?? "");
    for (const word of ["Rename", "Move to", "Move to trash"]) expect(items.some((t) => t.startsWith(word))).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    key("F10", { shiftKey: true });
    expect(screen.getByRole("menu", { name: "Actions for a.md" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    // The menu key's own contextmenu event, on the list rather than a row, is the same menu.
    fireEvent.contextMenu(main(), { button: 0 });
    expect(screen.getByRole("menu", { name: "Actions for a.md" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    key("Escape");
    key("ContextMenu");
    expect(screen.getByRole("menu", { name: "Folder actions" })).toBeTruthy();
  });

  it("gives the keys back to the list, choice kept, when the Actions menu shuts on Escape", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(screen.getByRole("menu", { name: "Actions" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(main());
    expect(chosen()).toEqual(["projects/garden/b.txt"]);
  });

  it("chooses the folder come up out of on Cmd+Up", async () => {
    await openGarden();
    key("ArrowUp", { metaKey: true });
    await waitFor(() => expect(chosen()).toEqual(["projects/garden"]));
  });

  it("shuts Info on Escape and on Cmd+I again, leaving the choice behind it alone", async () => {
    vi.spyOn(api, "fileInfo").mockResolvedValue({ ...d("projects/garden/a.md"), createdAt: 1 });
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("i", { metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Info" })).toBeTruthy();
    key("Escape");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Info" })).toBeNull());
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    key("i", { metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Info" })).toBeTruthy();
    key("i", { metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Info" })).toBeNull());
    expect(chosen()).toEqual(["projects/garden/a.md"]);
  });

  it("finds by name below the folder", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const search = vi.spyOn(api, "searchFiles").mockResolvedValue({ entries: [d("projects/garden/beds/bed-1.md")], truncated: false });
    try {
      await openGarden();
      fireEvent.change(screen.getByRole("searchbox", { name: "Search this folder and below" }), { target: { value: "bed" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(search).toHaveBeenCalledWith("projects/garden", "bed", false, expect.any(AbortSignal));
      expect(await screen.findByText("bed-1.md")).toBeTruthy();
      // The folder it is in by name, its path the tooltip.
      expect(screen.getByTitle("Workspace / projects / garden / beds").textContent).toBe("beds");
      // The next keystroke drops the search before it.
      fireEvent.change(screen.getByRole("searchbox", { name: "Search this folder and below" }), { target: { value: "beds" } });
      expect((search.mock.calls[0]![3] as AbortSignal).aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names a found file's folder from a panel's root, not the workspace's", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, "searchFiles").mockResolvedValue({ entries: [d("projects/garden/beds/bed-1.md"), d("projects/garden/a.md")], truncated: false });
    try {
      render(<Finder root="projects/garden" rootName="Garden" sidebar={false} />);
      await screen.findByText("a.md");
      fireEvent.change(screen.getByRole("searchbox", { name: "Search this folder and below" }), { target: { value: "md" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      expect((await screen.findByTitle("Garden / beds")).textContent).toBe("beds");
      expect(document.querySelector('.finder-where[title="Garden"]')?.textContent).toBe("Garden");
    } finally {
      vi.useRealTimers();
    }
  });

  it("chooses on a click, glances on Space, and opens on a double press or Return: three different things", async () => {
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    // A click only chooses: nothing over the page, nothing opened.
    fireEvent.mouseDown(row("projects/garden/a.md"));
    fireEvent.click(row("projects/garden/a.md"));
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "a.md" })).toBeNull();
    // Space glances over the page, and puts it away again.
    key(" ");
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    key(" ");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // A double press opens it in the folder's place, and tells the address.
    fireEvent.doubleClick(row("projects/garden/a.md"));
    const view = await screen.findByRole("region", { name: "a.md" });
    await waitFor(() => expect(view.textContent).toContain("words of projects/garden/a.md"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".finder-main")).toBeNull();
    expect(onNavigate).toHaveBeenLastCalledWith("projects/garden/a.md", true);
    // Back puts the folder back, the file still chosen.
    fireEvent.click(within(view).getByRole("button", { name: "Back to garden" }));
    await waitFor(() => expect(main()).toBeTruthy());
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    expect(onNavigate).toHaveBeenLastCalledWith("projects/garden");
    // Return opens what is chosen; Escape goes back.
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    key("Enter");
    const next = await screen.findByRole("region", { name: "b.txt" });
    fireEvent.keyDown(next, { key: "Escape" });
    await waitFor(() => expect(main()).toBeTruthy());
    expect(chosen()).toEqual(["projects/garden/b.txt"]);
    // Return on a folder goes into it.
    fireEvent.mouseDown(row("projects/garden/beds"));
    key("Enter");
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
  });

  it("opens from Quick Look, and glances from the file view", async () => {
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key(" ");
    const look = await screen.findByRole("dialog", { name: "Quick Look: a.md" });
    fireEvent.click(within(look).getByRole("button", { name: "Open" }));
    const view = await screen.findByRole("region", { name: "a.md" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(view).getByRole("button", { name: "Quick Look" }));
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
  });

  it("opens an artifact's file on the artifact's page, and any other HTML in the file view", async () => {
    tree["projects/garden"]!.push(d("projects/garden/pages", "dir"));
    tree["projects/garden/pages"] = [d("projects/garden/pages/board.html"), d("projects/garden/pages/loose.html")];
    vi.spyOn(api, "artifacts").mockResolvedValue([{ id: "board", path: "projects/garden/pages/board.html", projectSlug: "garden", title: "Board", updatedAt: 1, kind: "html", artifactKind: "page" }]);
    render(<Finder path="projects/garden/pages" />);
    await screen.findByText("board.html");
    fireEvent.doubleClick(row("projects/garden/pages/board.html"));
    await waitFor(() => expect(window.location.hash).toBe("#/artifacts/board"));
    expect(screen.queryByRole("region", { name: "board.html" })).toBeNull();
    fireEvent.doubleClick(row("projects/garden/pages/loose.html"));
    expect(await screen.findByRole("region", { name: "loose.html" })).toBeTruthy();
    window.location.hash = "";
  });

  it("opens a file elsewhere when its holder says where: a panel sends it to the Files page", async () => {
    const onOpenFile = vi.fn();
    await openGarden({ onOpenFile });
    fireEvent.doubleClick(row("projects/garden/a.md"));
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledWith("projects/garden/a.md"));
    expect(screen.queryByRole("region", { name: "a.md" })).toBeNull();
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    key("Enter");
    await waitFor(() => expect(onOpenFile).toHaveBeenLastCalledWith("projects/garden/b.txt"));
  });

  it("shows a file opened by the address in the file view, at the line asked for", async () => {
    vi.spyOn(api, "file").mockImplementation(async (path): Promise<FileContent> => ({ path, size: 10, modifiedAt: 1, text: "one\ntwo\nthree", language: "text" }));
    Element.prototype.scrollIntoView = vi.fn();
    render(<Finder path="projects/garden" opened="projects/garden/c.txt" focusLine={2} />);
    const view = await screen.findByRole("region", { name: "c.txt" });
    await waitFor(() => expect(view.querySelector(".preview-line")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("previews the chosen file beside the columns, with Open and Quick Look, and walks the columns by the keys", async () => {
    vi.spyOn(api, "fileInfo").mockImplementation(async (path) => ({ ...d(path), createdAt: 1 }));
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "View as columns" }));
    fireEvent.mouseDown(row("projects/garden/a.md"));
    const peek = await screen.findByRole("region", { name: "Preview of a.md" });
    await waitFor(() => expect(peek.textContent).toContain("words of projects/garden/a.md"));
    expect(within(peek).getByRole("button", { name: "Open" })).toBeTruthy();
    fireEvent.click(within(peek).getByRole("button", { name: "Quick Look" }));
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    key(" ");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Down moves in the column, the preview following; Right goes into a folder, Left back out.
    key("ArrowDown");
    expect(await screen.findByRole("region", { name: "Preview of b.txt" })).toBeTruthy();
    fireEvent.mouseDown(row("projects/garden/beds"));
    await screen.findByText("bed-1.md");
    key("ArrowRight");
    await waitFor(() => expect(chosen()).toEqual(["projects/garden/beds/bed-1.md"]));
    expect(await screen.findByRole("region", { name: "Preview of bed-1.md" })).toBeTruthy();
    key("ArrowLeft");
    await waitFor(() => expect(chosen()).toEqual(["projects/garden/beds"]));
    // Typing a name goes to it in the column that has the keys.
    key("p");
    key("l");
    await waitFor(() => expect(chosen()).toEqual(["projects/garden/plan.docx"]));
  });

  it("offers Show in Finder only on a Mac host, never for KOS's own files, and never Open with Default App", async () => {
    vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0, finder: true });
    const reveal = vi.spyOn(api, "revealFile").mockResolvedValue({ path: "x" });
    await openGarden();
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    fireEvent.contextMenu(row("projects/garden/a.md"), { clientX: 5, clientY: 5 });
    expect(screen.queryByRole("menuitem", { name: /Default App/ })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Show in Finder" }));
    expect(reveal).toHaveBeenCalledWith("projects/garden/a.md");
    // A refusal is said, not swallowed.
    reveal.mockRejectedValueOnce(new Error("only a Mac host can show a file in Finder"));
    fireEvent.contextMenu(row("projects/garden/b.txt"), { clientX: 5, clientY: 5 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Show in Finder" }));
    expect(await screen.findByText("Only a Mac host can show a file in Finder")).toBeTruthy();
    cleanup();
    render(<Finder path="." />);
    await screen.findByText("projects");
    fireEvent.contextMenu(main(), { clientX: 5, clientY: 5 });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Show KOS's files" }));
    fireEvent.contextMenu(await screen.findByText("kos.sqlite"), { clientX: 5, clientY: 5 });
    expect(screen.queryByRole("menuitem", { name: "Show in Finder" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Open/ })).toBeNull();
  });

  it("never opens KOS's own files on Return or a double press, and opens the file Quick Look shows on Return", async () => {
    render(<Finder path="." />);
    await screen.findByText("projects");
    fireEvent.contextMenu(main(), { clientX: 5, clientY: 5 });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Show KOS's files" }));
    await screen.findByText("kos.sqlite");
    fireEvent.mouseDown(row("kos.sqlite"));
    key("Enter");
    fireEvent.doubleClick(row("kos.sqlite"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("region", { name: "kos.sqlite" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    await openGarden();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key(" ");
    await screen.findByRole("dialog", { name: "Quick Look: a.md" });
    key("ArrowDown");
    await screen.findByRole("dialog", { name: "Quick Look: b.txt" });
    key("Enter");
    expect(await screen.findByRole("region", { name: "b.txt" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("marks a file that came from outside text, in the preview and its facts", async () => {
    vi.spyOn(api, "fileInfo").mockImplementation(async (path) => ({ ...d(path), createdAt: 1, ...(path.endsWith("a.md") ? { outside: true as const } : {}) }));
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "View as columns" }));
    fireEvent.mouseDown(row("projects/garden/a.md"));
    const peek = await screen.findByRole("region", { name: "Preview of a.md" });
    expect(await within(peek).findByText("Outside text")).toBeTruthy();
    expect(within(peek).getByText(/Came from outside text: KOS wrote or fetched this/)).toBeTruthy();
    fireEvent.mouseDown(row("projects/garden/b.txt"));
    const plain = await screen.findByRole("region", { name: "Preview of b.txt" });
    await waitFor(() => expect(within(plain).getByText("Kind")).toBeTruthy());
    expect(within(plain).queryByText("Outside text")).toBeNull();
  });

  it("offers nothing of Finder's off a Mac", async () => {
    await openGarden();
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    fireEvent.contextMenu(row("projects/garden/a.md"), { clientX: 5, clientY: 5 });
    expect(screen.getByRole("menuitem", { name: /^Open/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Show in Finder" })).toBeNull();
  });

  it("is one column with no head in a narrow explorer: whole names, folders open in place, no path bar", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(): void {
        this.cb([{ contentRect: { width: 320 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve(): void {}
      disconnect(): void {}
    });
    tree["projects/garden"]!.push(d("projects/garden/bu252_final_cram_points_for_the_exam.md", "file", 48_000));
    render(<Finder path="projects/garden" sidebar={false} rootName="Garden" root="projects/garden" />);
    await screen.findByText("a.md");
    expect(document.querySelector(".finder-list--compact")).toBeTruthy();
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    expect(document.querySelector(".finder-divider")).toBeNull();
    expect(document.querySelector(".finder-pathbar")).toBeNull();
    // The name is whole, never cut in the middle, and says itself on hover.
    const long = row("projects/garden/bu252_final_cram_points_for_the_exam.md").querySelector(".finder-name")!;
    expect(long.textContent).toBe("bu252_final_cram_points_for_the_exam.md");
    expect(long.getAttribute("title")).toBe("bu252_final_cram_points_for_the_exam.md");
    expect(long.className).toContain("finder-name--wrap");
    // Size and date as a quiet line, never a column of dashes for folders.
    expect(row("projects/garden/bu252_final_cram_points_for_the_exam.md").querySelector(".finder-row-meta")?.textContent).toContain("48 KB");
    expect(row("projects/garden/beds").querySelector(".finder-row-meta")?.textContent).not.toContain("--");
    expect(row("projects/garden/beds").className).toContain("finder-row--dir");
    // A folder opens in place, its rows stepped in under it.
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    await screen.findByText("bed-1.md");
    expect(row("projects/garden/beds/bed-1.md").querySelector(".finder-guide")).toBeTruthy();
  });

  it("is one column at a phone's width: no sidebar, no columns view, places in a menu", async () => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(): void {
        this.cb([{ contentRect: { width: 390 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve(): void {}
      disconnect(): void {}
    });
    await openGarden();
    expect(document.querySelector(".finder--narrow")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Locations" })).toBeNull();
    expect(screen.queryByRole("button", { name: "View as columns" })).toBeNull();
    expect(screen.getByRole("button", { name: /Go to/ })).toBeTruthy();
  });
});

describe("the file view and Back", () => {
  /** Lets a step's popstate, a hashchange and an overlay's let-go run. */
  const settle = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, 40)));
  let stop: () => void;
  beforeEach(async () => {
    sessionStorage.clear();
    history.replaceState(null, "", "#/files/projects%2Fgarden");
    await new Promise((r) => setTimeout(r, 20));
    stop = startHistory(window);
  });
  afterEach(() => stop());

  it("puts the folder back on Back where no address holds the file, and on Escape without a second step", async () => {
    await openGarden();
    const start = position();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("Enter");
    await screen.findByRole("region", { name: "a.md" });
    await settle();
    expect(position()).toBe(start + 1);
    history.back();
    await settle();
    await waitFor(() => expect(main()).toBeTruthy());
    expect(chosen()).toEqual(["projects/garden/a.md"]);
    expect(position()).toBe(start);
    // Escape: the view's own close takes its entry back off, once.
    key("Enter");
    const view = await screen.findByRole("region", { name: "a.md" });
    await settle();
    fireEvent.keyDown(view, { key: "Escape" });
    await settle();
    await waitFor(() => expect(main()).toBeTruthy());
    expect(position()).toBe(start);
    expect(window.location.hash).toBe("#/files/projects%2Fgarden");
  });

  it("opens from Quick Look without stepping Back, and Back from the file then leaves Quick Look's entry behind", async () => {
    await openGarden();
    const start = position();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key(" ");
    const look = await screen.findByRole("dialog", { name: "Quick Look: a.md" });
    await settle();
    expect(position()).toBe(start + 1);
    fireEvent.click(within(look).getByRole("button", { name: "Open" }));
    await screen.findByRole("region", { name: "a.md" });
    await settle();
    await settle();
    // Still on the file: Quick Look's going did not step back over the file view's entry.
    expect(screen.getByRole("region", { name: "a.md" })).toBeTruthy();
    expect(position()).toBe(start + 2);
    history.back();
    await settle();
    await settle();
    await waitFor(() => expect(main()).toBeTruthy());
    expect(position()).toBe(start);
  });

  it("makes no entry of its own where the address holds the open file", async () => {
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    const start = position();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("Enter");
    await screen.findByRole("region", { name: "a.md" });
    await settle();
    expect(position()).toBe(start);
    expect(onNavigate).toHaveBeenLastCalledWith("projects/garden/a.md", true);
  });

  it("on the Files page, shuts the file view back to the folder it was opened over, never a new entry", async () => {
    vi.spyOn(api, "fileInfo").mockImplementation(async (path) => ({ path, kind: path.endsWith(".md") ? "file" : "dir", size: 1, modifiedAt: 1 }) as never);
    const onOpen = vi.fn();
    const { rerender } = render(<FilesPage path="projects/garden" onOpen={onOpen} />);
    await screen.findByText("a.md");
    const start = position();
    fireEvent.mouseDown(row("projects/garden/a.md"));
    key("Enter");
    await settle();
    expect(window.location.hash).toBe("#/files/projects%2Fgarden%2Fa.md?open=1");
    expect(position()).toBe(start + 1);
    rerender(<FilesPage path="projects/garden/a.md" onOpen={onOpen} />);
    const view = await screen.findByRole("region", { name: "a.md" });
    // The app routes by the address: the folder's again once it changes.
    const route = (): void => rerender(<FilesPage path={decodeURIComponent(window.location.hash.replace(/^#\/files\//, "").split("?")[0]!)} onOpen={onOpen} />);
    window.addEventListener("hashchange", route);
    fireEvent.click(within(view).getByRole("button", { name: "Back to garden" }));
    await settle();
    window.removeEventListener("hashchange", route);
    // Nothing opened over the folder on the way back: no Quick Look for the file the address named a moment ago.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.hash).toBe("#/files/projects%2Fgarden");
    expect(position()).toBe(start);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
