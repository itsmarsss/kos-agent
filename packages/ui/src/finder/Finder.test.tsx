// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type DirEntry, type FileContent, type FileInfo } from "../api.js";
import { FilesPage } from "../FilesPage.js";
import { position, startHistory } from "../navhistory.js";
import { Finder } from "./Finder.js";
import { forgetArtifactIndex, forgetHostFinder } from "./open.js";
import { clearToasts, ToastHost } from "@kos/kit";

// The app mounts the one toast host; a page on its own here gets one too.
beforeEach(() => void render(<ToastHost />));

/**
 * The file manager on the list kit: pointing by a press, picking by the
 * lead, Cmd, Shift and x, the kit's keys and the explorer's own, the pane,
 * Quick Look on Space, renaming in place, moving by a drag, the bulk bar,
 * the trash and back, a narrow panel's one column, and a phone's drill-in.
 */

const d = (path: string, kind: "dir" | "file" = "file", size = 10): DirEntry => ({ name: path.split("/").pop()!, path, kind, size, modifiedAt: 1 });
const G = "projects/garden";

let tree: Record<string, DirEntry[]>;
const main = (): HTMLElement => document.querySelector(".finder-main") as HTMLElement;
const row = (path: string): HTMLElement => [...document.querySelectorAll<HTMLElement>("[data-row-id]")].find((el) => el.dataset.rowId === path)!;
const words = (path: string): HTMLElement => row(path).querySelector<HTMLElement>("[data-row-main]")!;
/** A pointer's press on a row: the focus goes with it, as a real press's does. */
const press = (path: string, mods: MouseEventInit = {}): void => {
  act(() => words(path).focus());
  fireEvent.click(words(path), mods);
};
const box = (path: string): void => void fireEvent.click(row(path).querySelector("button.list-row-lead")!);
const ids = (cls: string): string[] => [...document.querySelectorAll<HTMLElement>(`[data-row-id].${cls}`)].map((el) => el.dataset.rowId!);
/** Pointed at: the pane's. */
const pointed = (): string[] => ids("is-open");
/** Picked for a verb: boxes ticked. */
const picked = (): string[] => ids("is-chosen");
/** A key, where the focus is: on a row, or on the list. */
const key = (k: string, mods: Partial<KeyboardEventInit> = {}): boolean => fireEvent.keyDown(main().contains(document.activeElement) ? document.activeElement! : main(), { key: k, ...mods });
const tap = (el: Element): void => {
  fireEvent.pointerDown(el, { pointerType: "touch", clientX: 5, clientY: 5 });
  fireEvent.pointerUp(el, { pointerType: "touch" });
  fireEvent.click(el);
};
/** A window as wide as said, to a Finder that measures itself. */
const width = (px: number): void =>
  void vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly cb: ResizeObserverCallback) {}
    observe(): void {
      this.cb([{ contentRect: { width: px } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve(): void {}
    disconnect(): void {}
  });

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
    ".": [d("projects", "dir"), d("downloads", "dir"), d("blobs", "dir"), { ...d("kos.sqlite"), reserved: true }],
    projects: [d(G, "dir")],
    blobs: [d("blobs/plant-watcher", "dir")],
    "blobs/plant-watcher": [],
    [G]: [d(`${G}/beds`, "dir"), d(`${G}/a.md`), d(`${G}/b.txt`), d(`${G}/plan.docx`), d(`${G}/c.txt`)],
    [`${G}/beds`]: [d(`${G}/beds/bed-1.md`)],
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
  vi.spyOn(api, "fileInfo").mockImplementation(async (path): Promise<FileInfo> => ({ ...d(path, tree[path] ? "dir" : "file"), createdAt: 1 }));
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

/** The Files page's Finder, in the garden's folder. */
async function openGarden(props: Partial<Parameters<typeof Finder>[0]> = {}) {
  const onAsk = vi.fn();
  render(<Finder page path={G} onAsk={onAsk} {...props} />);
  await screen.findByText("a.md");
  return { onAsk };
}
/** A panel's, beside a chat: kept inside the folder, no places. */
async function openPanel(props: Partial<Parameters<typeof Finder>[0]> = {}) {
  render(<Finder root={G} rootName="Garden" sidebar={false} {...props} />);
  await screen.findByText("a.md");
}
const places = (): HTMLElement => screen.getByRole("navigation", { name: "Places" });
const pane = (name: string): HTMLElement => screen.getByRole("complementary", { name });

describe("the finder", () => {
  it("points at one by a press, picks by Shift, Cmd and the lead, and says how many", async () => {
    await openGarden();
    press(`${G}/a.md`);
    expect(pointed()).toEqual([`${G}/a.md`]);
    expect(picked()).toEqual([]);
    expect(screen.getByText("5 items, 1 selected")).toBeTruthy();
    press(`${G}/plan.docx`, { shiftKey: true });
    expect(picked()).toEqual([`${G}/a.md`, `${G}/b.txt`, `${G}/c.txt`, `${G}/plan.docx`]);
    press(`${G}/b.txt`, { metaKey: true });
    expect(picked()).toEqual([`${G}/a.md`, `${G}/c.txt`, `${G}/plan.docx`]);
    expect(screen.getByRole("toolbar", { name: "3 items chosen" })).toBeTruthy();
    // A plain press on one of them points at it alone, and the bulk bar goes.
    press(`${G}/c.txt`);
    expect(picked()).toEqual([]);
    expect(pointed()).toEqual([`${G}/c.txt`]);
    expect(screen.queryByRole("toolbar")).toBeNull();
    // The lead's box picks the row pointed at, then another with it.
    box(`${G}/c.txt`);
    box(`${G}/a.md`);
    expect(picked()).toEqual([`${G}/a.md`, `${G}/c.txt`]);
    expect(row(`${G}/a.md`).querySelector("[role=checkbox]")?.getAttribute("aria-checked")).toBe("true");
  });

  it("moves with the arrows, picks with Shift, takes every row on Cmd+A, and lets none go as the keys walk among them", async () => {
    await openGarden();
    press(`${G}/c.txt`);
    key("ArrowUp");
    expect(pointed()).toEqual([`${G}/b.txt`]);
    expect(document.activeElement).toBe(words(`${G}/b.txt`));
    key("ArrowDown");
    expect(pointed()).toEqual([`${G}/c.txt`]);
    // Shift runs from where the keys were, not from a press made earlier.
    key("ArrowUp", { shiftKey: true });
    expect(picked()).toEqual([`${G}/b.txt`, `${G}/c.txt`]);
    key("ArrowUp");
    key("ArrowUp");
    expect(picked()).toEqual([`${G}/b.txt`, `${G}/c.txt`]);
    expect(document.activeElement).toBe(words(`${G}/beds`));
    key("Escape");
    expect(picked()).toEqual([]);
    press(`${G}/a.md`);
    key("a", { metaKey: true });
    expect(picked()).toHaveLength(5);
    expect(screen.getByRole("toolbar", { name: "5 items chosen" })).toBeTruthy();
  });

  it("goes to a name as it is typed: the letters are names' here, never the list's j, k, x and e", async () => {
    await openGarden();
    press(`${G}/a.md`);
    key("p");
    key("l");
    expect(pointed()).toEqual([`${G}/plan.docx`]);
    await new Promise((r) => setTimeout(r, 950));
    // No name starts with j, k or x: nothing moves, nothing is picked; e is no rename.
    for (const letter of ["j", "k", "x", "e"]) key(letter);
    expect(pointed()).toEqual([`${G}/plan.docx`]);
    expect(picked()).toEqual([]);
    expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
    await new Promise((r) => setTimeout(r, 950));
    key("c");
    expect(pointed()).toEqual([`${G}/c.txt`]);
  });

  it("ticks only the row whose box is pressed, whatever is pointed at: Trash then takes that row alone", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: path, path, name: path, kind: "file", size: 1, trashedAt: 1 }));
    await openGarden();
    press(`${G}/a.md`);
    expect(pointed()).toEqual([`${G}/a.md`]);
    box(`${G}/b.txt`);
    expect(picked()).toEqual([`${G}/b.txt`]);
    expect(screen.getByRole("toolbar", { name: "1 item chosen" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(trash).toHaveBeenCalledWith(`${G}/b.txt`));
    expect(trash).toHaveBeenCalledTimes(1);
    // A Cmd press before it does not carry over to a box pressed after.
    press(`${G}/a.md`);
    press(`${G}/c.txt`, { ctrlKey: true });
    expect(picked()).toEqual([`${G}/a.md`, `${G}/c.txt`]);
    key("Escape");
    press(`${G}/a.md`);
    fireEvent.pointerDown(row(`${G}/c.txt`), { pointerType: "mouse" });
    box(`${G}/c.txt`);
    expect(picked()).toEqual([`${G}/c.txt`]);
  });

  it("adds a Cmd-pressed row to the one already pointed at, as a file list does", async () => {
    await openGarden();
    press(`${G}/a.md`);
    press(`${G}/c.txt`, { metaKey: true });
    expect(picked()).toEqual([`${G}/a.md`, `${G}/c.txt`]);
    press(`${G}/a.md`, { metaKey: true });
    expect(picked()).toEqual([`${G}/c.txt`]);
  });

  it("keeps the choice to the rows shown: a fold shut lets go of what it held, and the bar counts what its verbs act on", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: path, path, name: path, kind: "file", size: 1, trashedAt: 1 }));
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    await screen.findByText("bed-1.md");
    box(`${G}/beds/bed-1.md`);
    box(`${G}/a.md`);
    expect(screen.getByRole("toolbar", { name: "2 items chosen" })).toBeTruthy();
    // The folder ticked too: its file is counted with it, not beside it.
    box(`${G}/beds`);
    expect(picked()).toHaveLength(3);
    expect(screen.getByRole("toolbar", { name: "2 items chosen" })).toBeTruthy();
    box(`${G}/beds`);
    fireEvent.click(screen.getByRole("button", { name: "Close beds" }));
    await waitFor(() => expect(screen.getByRole("toolbar", { name: "1 item chosen" })).toBeTruthy());
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(trash).toHaveBeenCalledWith(`${G}/a.md`));
    expect(trash).toHaveBeenCalledTimes(1);
  });

  it("moves a folder alone from the menus too when what it holds is chosen with it", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (from, to) => {
      if (from.includes("/beds/")) throw new Error("gone with its folder");
      return { path: to };
    });
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    await screen.findByText("bed-1.md");
    box(`${G}/beds`);
    box(`${G}/beds/bed-1.md`);
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "More" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Move to…" }));
    const dialog = await screen.findByRole("dialog", { name: "Move beds" });
    fireEvent.click(dialog.querySelector('[data-place="."]')!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith(`${G}/beds`, "beds"));
    expect(rename).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Could not/)).toBeNull();
  });

  it("lets go of what a search no longer shows, and of everything on going elsewhere", async () => {
    vi.spyOn(api, "searchFiles").mockResolvedValue({ entries: [d(`${G}/b.txt`)], truncated: false });
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: path, path, name: path, kind: "file", size: 1, trashedAt: 1 }));
    await openGarden();
    box(`${G}/a.md`);
    box(`${G}/b.txt`);
    box(`${G}/c.txt`);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "b" } });
    await waitFor(() => expect(screen.getByRole("toolbar", { name: "1 item chosen" })).toBeTruthy());
    expect(picked()).toEqual([`${G}/b.txt`]);
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(trash).toHaveBeenCalledTimes(1));
    expect(trash).toHaveBeenCalledWith(`${G}/b.txt`);
    // Another place: nothing chosen comes along.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    await screen.findByText("a.md");
    box(`${G}/a.md`);
    fireEvent.click(within(places()).getByRole("button", { name: "Downloads" }));
    await waitFor(() => expect(screen.queryByText("a.md")).toBeNull());
    expect(screen.queryByRole("toolbar")).toBeNull();
    fireEvent.click(within(places()).getByRole("button", { name: "Garden" }));
    await screen.findByText("a.md");
    expect(picked()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("never ticks one of KOS's own files, by its mark, Cmd, a run or Cmd+A: the bar counts only what its verbs act on", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: path, path, name: path, kind: "dir", size: 1, trashedAt: 1 }));
    const rename = vi.spyOn(api, "renameFile").mockResolvedValue({ path: "x" });
    localStorage.setItem("kos.finder.showOwn", "1");
    render(<Finder page path="." />);
    await screen.findByText("kos.sqlite");
    // Its mark is no box to press.
    expect(row("kos.sqlite").querySelector("[role=checkbox]")).toBeNull();
    expect(row("downloads").querySelector("[role=checkbox]")).toBeTruthy();
    press("kos.sqlite", { metaKey: true });
    expect(picked()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();
    // Pointed at, it does not join a choice begun with Cmd on another row.
    press("kos.sqlite");
    press("downloads", { metaKey: true });
    expect(picked()).toEqual(["downloads"]);
    key("Escape");
    // Every row: every one but KOS's own, and the count says so.
    press("downloads");
    key("a", { metaKey: true });
    expect(picked()).toEqual(["blobs", "downloads", "projects"]);
    expect(screen.getByRole("toolbar", { name: "3 items chosen" })).toBeTruthy();
    key("Escape");
    box("downloads");
    expect(screen.getByRole("toolbar", { name: "1 item chosen" })).toBeTruthy();
    fireEvent.click(within(document.querySelector<HTMLElement>(".page-bar")!).getByRole("button", { name: "More" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitemcheckbox", { name: "Show KOS's files" }));
    await waitFor(() => expect(screen.queryByText("kos.sqlite")).toBeNull());
    expect(screen.getByRole("toolbar", { name: "1 item chosen" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(trash).toHaveBeenCalledWith("downloads"));
    expect(trash).toHaveBeenCalledTimes(1);
    expect(rename).not.toHaveBeenCalled();
  });

  it("trashes a folder alone when every row is chosen with it open in place: no error for what it held", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => {
      // The host has nothing left at a path whose folder went first.
      if (path.includes("/beds/")) throw new Error("gone with its folder");
      return { id: path, path, name: path, kind: "file", size: 1, trashedAt: 1 };
    });
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    await screen.findByText("bed-1.md");
    press(`${G}/a.md`);
    key("a", { metaKey: true });
    // Six rows are ticked; the bar says the five things Trash or Move will act on, the folder standing for what it holds.
    expect(picked()).toHaveLength(6);
    expect(screen.getByRole("toolbar", { name: "5 items chosen" })).toBeTruthy();
    key("Backspace", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledTimes(5));
    expect(trash).toHaveBeenCalledWith(`${G}/beds`);
    expect(trash).not.toHaveBeenCalledWith(`${G}/beds/bed-1.md`);
    expect(await screen.findByText("Moved 5 items to the Trash")).toBeTruthy();
    expect(screen.queryByText(/Could not/)).toBeNull();
  });

  it("clears the choice on Escape, and leaves a second Escape to what holds it", async () => {
    await openGarden();
    press(`${G}/a.md`);
    expect(key("Escape")).toBe(false);
    expect(pointed()).toEqual([]);
    expect(key("Escape")).toBe(true);
  });

  it("leaves the keys alone in a panel until the focus is in it", async () => {
    await openPanel();
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(pointed()).toEqual([]);
    press(`${G}/a.md`);
    key("ArrowDown");
    expect(pointed()).toEqual([`${G}/b.txt`]);
  });

  it("opens the folder it is in on the Files page from a panel's menu", async () => {
    const onOpenInFiles = vi.fn();
    await openPanel({ onOpenInFiles });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "More" })).getByRole("menuitem", { name: "Open in Files" }));
    expect(onOpenInFiles).toHaveBeenCalledWith(G);
  });

  it("shows the file pointed at in the pane beside the list, and puts the pane away by its toggle", async () => {
    const { onAsk } = await openGarden();
    expect(screen.queryByRole("complementary")).toBeNull();
    press(`${G}/a.md`);
    const side = pane("a.md");
    expect(within(side).getByText(/Plain text|Markdown/)).toBeTruthy();
    await waitFor(() => expect(side.querySelector(".finder-peek")?.textContent).toContain("words of"));
    expect(await within(side).findByText("Garden")).toBeTruthy();
    fireEvent.click(within(side).getByRole("button", { name: "Ask KOS" }));
    expect(onAsk).toHaveBeenCalledWith([`${G}/a.md`]);
    // The next file takes its place, nothing else moving.
    key("ArrowDown");
    expect(pane("b.txt")).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Preview" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(localStorage.getItem("kos.finder.preview")).toBe("0");
    // Put away, Info still opens it, over the list.
    press(`${G}/b.txt`);
    key("i", { metaKey: true });
    expect(await screen.findByRole("dialog", { name: "b.txt" })).toBeTruthy();
    key("i", { metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "b.txt" })).toBeNull());
    expect(pointed()).toEqual([`${G}/b.txt`]);
  });

  it("opens Quick Look on Space, steps with the arrows, and closes on Space", async () => {
    await openGarden();
    press(`${G}/a.md`);
    key(" ");
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    // The arrows step through the files, past the folder.
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(await screen.findByRole("dialog", { name: "Quick Look: b.txt" })).toBeTruthy();
    fireEvent.keyDown(window, { key: " " });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Space on a folder glances at nothing.
    press(`${G}/beds`);
    key(" ");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a folder in place by its chevron and the arrows, goes into it on Cmd+Down, and back on Cmd+Up", async () => {
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    const fold = screen.getByRole("button", { name: "Open beds here" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(fold);
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close beds" }).getAttribute("aria-expanded")).toBe("true");
    // What it holds is in the keys' order, under it.
    press(`${G}/beds`);
    key("ArrowDown");
    expect(pointed()).toEqual([`${G}/beds/bed-1.md`]);
    key("ArrowLeft");
    expect(pointed()).toEqual([`${G}/beds`]);
    key("ArrowLeft");
    await waitFor(() => expect(screen.queryByText("bed-1.md")).toBeNull());
    key("ArrowRight");
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    key("ArrowDown", { metaKey: true });
    await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith(`${G}/beds`));
    await screen.findByText("bed-1.md");
    key("ArrowUp", { metaKey: true });
    await screen.findByText("a.md");
    // The folder come up out of is pointed at.
    await waitFor(() => expect(pointed()).toEqual([`${G}/beds`]));
  });

  it("renames in place on F2, keeping the extension out of the selection", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    await openGarden();
    press(`${G}/plan.docx`);
    key("F2");
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Rename plan.docx" });
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
    // The list's keys are the field's while it is typed in.
    fireEvent.keyDown(field, { key: "j" });
    expect(screen.getByRole("textbox", { name: "Rename plan.docx" })).toBeTruthy();
    fireEvent.change(field, { target: { value: "plot.docx" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(rename).toHaveBeenCalledWith(`${G}/plan.docx`, `${G}/plot.docx`));
    press(`${G}/a.md`);
    key("F2");
    const again = screen.getByRole("textbox", { name: "Rename a.md" });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Rename a.md" })).toBeNull();
    expect(rename).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(words(`${G}/a.md`)));
  });

  it("leaves the focus where a press put it when that press ended a rename: what is typed next is not the list's", async () => {
    const trash = vi.spyOn(api, "trashFile");
    await openGarden();
    press(`${G}/b.txt`);
    key("F2");
    screen.getByRole("textbox", { name: "Rename b.txt" });
    const search = screen.getByRole<HTMLInputElement>("searchbox");
    act(() => search.focus());
    expect(screen.queryByRole("textbox", { name: "Rename b.txt" })).toBeNull();
    // Past the frame a refocus would have waited for.
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 30))));
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "pl" } });
    for (const k of ["p", "l", "Backspace"]) fireEvent.keyDown(search, { key: k });
    expect(search.value).toBe("pl");
    expect(trash).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
  });

  it("moves what is dragged onto a folder or a place, several as one", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    await openGarden();
    box(`${G}/a.md`);
    box(`${G}/b.txt`);
    expect(row(`${G}/a.md`).draggable).toBe(true);
    const dt = transfer();
    fireEvent.dragStart(row(`${G}/b.txt`), { dataTransfer: dt });
    fireEvent.dragOver(row(`${G}/beds`), { dataTransfer: dt });
    expect(row(`${G}/beds`).className).toContain("is-drop");
    fireEvent.drop(row(`${G}/beds`), { dataTransfer: dt });
    await waitFor(() => expect(rename).toHaveBeenCalledTimes(2));
    expect(rename).toHaveBeenCalledWith(`${G}/a.md`, `${G}/beds/a.md`);
    expect(rename).toHaveBeenCalledWith(`${G}/b.txt`, `${G}/beds/b.txt`);

    const one = transfer();
    fireEvent.dragStart(row(`${G}/c.txt`), { dataTransfer: one });
    fireEvent.drop(within(places()).getByRole("button", { name: "Downloads" }), { dataTransfer: one });
    await waitFor(() => expect(rename).toHaveBeenCalledWith(`${G}/c.txt`, "downloads/c.txt"));
  });

  it("undoes a move and a rename", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    await openGarden();
    const dt = transfer();
    fireEvent.dragStart(row(`${G}/a.md`), { dataTransfer: dt });
    fireEvent.drop(row(`${G}/beds`), { dataTransfer: dt });
    expect(await screen.findByText("Moved a.md to beds")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rename).toHaveBeenLastCalledWith(`${G}/beds/a.md`, `${G}/a.md`));
    press(`${G}/b.txt`);
    key("F2");
    const field = screen.getByRole("textbox", { name: "Rename b.txt" });
    fireEvent.change(field, { target: { value: "c2.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("Renamed to c2.txt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(rename).toHaveBeenLastCalledWith(`${G}/c2.txt`, `${G}/b.txt`));
  });

  it("moves nothing for a drop of its type that it did not start", async () => {
    const rename = vi.spyOn(api, "renameFile").mockResolvedValue({ path: "x" });
    await openGarden();
    const forged = transfer();
    forged.setData("application/x-kos-paths", JSON.stringify({ token: "guess", paths: [`${G}/a.md`] }));
    fireEvent.drop(row(`${G}/beds`), { dataTransfer: forged });
    fireEvent.drop(within(places()).getByRole("button", { name: "Downloads" }), { dataTransfer: forged });
    const old = transfer();
    fireEvent.dragStart(row(`${G}/a.md`), { dataTransfer: old });
    fireEvent.dragEnd(row(`${G}/a.md`));
    fireEvent.drop(row(`${G}/beds`), { dataTransfer: old });
    await new Promise((r) => setTimeout(r, 50));
    expect(rename).not.toHaveBeenCalled();
  });

  it("never drags or drops onto KOS's own files", async () => {
    const rename = vi.spyOn(api, "renameFile").mockResolvedValue({ path: "x" });
    localStorage.setItem("kos.finder.showOwn", "1");
    tree["."]!.push({ ...d("locks", "dir"), reserved: true });
    render(<Finder page path="." />);
    await screen.findByText("kos.sqlite");
    expect(row("kos.sqlite").draggable).toBe(false);
    const own = transfer();
    expect(fireEvent.dragStart(row("kos.sqlite"), { dataTransfer: own })).toBe(false);
    expect(own.types).toEqual([]);
    const dt = transfer();
    fireEvent.dragStart(row("downloads"), { dataTransfer: dt });
    fireEvent.dragOver(row("locks"), { dataTransfer: dt });
    expect(row("locks").className).not.toContain("is-drop");
    fireEvent.drop(row("locks"), { dataTransfer: dt });
    await new Promise((r) => setTimeout(r, 30));
    expect(rename).not.toHaveBeenCalled();
  });

  it("moves to the trash on Cmd+Delete with an Undo that puts it back, never on a bare Delete or Backspace", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: `1-${path}`, path, name: path.split("/").pop()!, kind: "file", size: 1, trashedAt: 1 }));
    const restore = vi.spyOn(api, "restoreFile").mockResolvedValue({ path: `${G}/a.md` });
    await openGarden();
    press(`${G}/a.md`);
    key("Backspace", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledWith(`${G}/a.md`));
    expect(await screen.findByText("Moved a.md to the Trash")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith(`1-${G}/a.md`));
    press(`${G}/b.txt`);
    key("Delete");
    key("Backspace");
    fireEvent.keyDown(document.body, { key: "Backspace" });
    await new Promise((r) => setTimeout(r, 30));
    expect(trash).toHaveBeenCalledTimes(1);
    key("Delete", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledWith(`${G}/b.txt`));
  });

  it("moves, downloads and trashes what is chosen from the bulk bar, never KOS's own", async () => {
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: path, path, name: path, kind: "file", size: 1, trashedAt: 1 }));
    const download = vi.spyOn(api, "downloadFile").mockResolvedValue();
    await openGarden();
    box(`${G}/beds`);
    box(`${G}/a.md`);
    const bar = screen.getByRole("toolbar", { name: "2 items chosen" });
    fireEvent.click(within(bar).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download).toHaveBeenCalledWith(`${G}/a.md`);
    fireEvent.click(within(bar).getByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog", { name: "Move 2 items" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(trash).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("toolbar")).toBeNull());
    // The × clears a choice without doing anything to it.
    box(`${G}/c.txt`);
    fireEvent.click(screen.getByRole("button", { name: "Clear the choice" }));
    expect(picked()).toEqual([]);
    expect(trash).toHaveBeenCalledTimes(2);
  });

  it("empties the trash only once asked and answered", async () => {
    vi.spyOn(api, "fileTrash").mockResolvedValue({ items: [{ id: "1-aa", path: "notes/x.md", name: "x.md", kind: "file", size: 3, trashedAt: 1 }] });
    const empty = vi.spyOn(api, "emptyFileTrash").mockResolvedValue({ removed: 1 });
    const restore = vi.spyOn(api, "restoreFile").mockResolvedValue({ path: "notes/x.md" });
    await openGarden();
    fireEvent.click(within(places()).getByRole("button", { name: "Trash" }));
    expect(await screen.findByText("x.md")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith("1-aa"));
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(empty).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Empty the trash?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(empty).toHaveBeenCalledWith());
  });

  it("draws the trash as rows, each opening its two verbs, and asks before one goes for good", async () => {
    vi.spyOn(api, "fileTrash").mockResolvedValue({ items: [{ id: "1-aa", path: `${G}/beds/x.md`, name: "x.md", kind: "file", size: 3, trashedAt: 1 }] });
    const empty = vi.spyOn(api, "emptyFileTrash").mockResolvedValue({ removed: 1 });
    await openGarden();
    fireEvent.click(within(places()).getByRole("button", { name: "Trash" }));
    await screen.findByText("x.md");
    // Where it was, as the bar would say it: the project by its name, never its slug.
    expect(row("1-aa").textContent).toContain("From Garden / beds");
    fireEvent.click(words("1-aa"));
    const menu = await screen.findByRole("menu", { name: "Actions for x.md" });
    expect(within(menu).getByRole("menuitem", { name: "Restore" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete forever" }));
    expect(empty).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Delete forever?" });
    expect(dialog.textContent).toContain("x.md will be deleted for good.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(empty).toHaveBeenCalledWith(["1-aa"]));
  });

  it("downloads several one after another, and says how many", async () => {
    let going = 0;
    let most = 0;
    const download = vi.spyOn(api, "downloadFile").mockImplementation(async () => {
      most = Math.max(most, ++going);
      await new Promise((r) => setTimeout(r, 10));
      going--;
    });
    await openGarden();
    for (const name of ["a.md", "b.txt", "c.txt"]) box(`${G}/${name}`);
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "Download" }));
    expect(await screen.findByText("Downloaded 3 files")).toBeTruthy();
    expect(download).toHaveBeenCalledTimes(3);
    expect(most).toBe(1);
  });

  it("moves what is dropped onto a folder of the bar's path", async () => {
    const rename = vi.spyOn(api, "renameFile").mockImplementation(async (_from, to) => ({ path: to }));
    render(<Finder page path={`${G}/beds`} />);
    await screen.findByText("bed-1.md");
    const crumb = await within(document.querySelector<HTMLElement>(".page-bar")!).findByRole("button", { name: "Garden" });
    const dt = transfer();
    fireEvent.dragStart(row(`${G}/beds/bed-1.md`), { dataTransfer: dt });
    fireEvent.dragOver(crumb, { dataTransfer: dt });
    expect(crumb.className).toContain("is-drop");
    fireEvent.drop(crumb, { dataTransfer: dt });
    await waitFor(() => expect(rename).toHaveBeenCalledWith(`${G}/beds/bed-1.md`, `${G}/bed-1.md`));
  });

  it("lists the places in one list: the workspace, each project by its name, each blob's folder, the trash last", async () => {
    await openGarden();
    expect(await within(places()).findByRole("button", { name: "Plant watcher" })).toBeTruthy();
    expect([...places().querySelectorAll(".finder-side-label")].map((b) => b.textContent)).toEqual(["Workspace", "Recents", "Downloads", "Garden", "Plant watcher", "Trash"]);
    expect(within(places()).getByRole("button", { name: "Garden" }).getAttribute("aria-current")).toBe("location");
    // The bar's path names the project, never the projects folder.
    const bar = document.querySelector(".page-bar")!;
    expect(bar.textContent).toContain("Files");
    expect(bar.textContent).toContain("Garden");
    expect(bar.textContent).not.toContain("projects");
    expect(document.querySelector(".finder-pathbar")).toBeNull();
  });

  it("shows columns with the chosen file in the pane at the end, walks them by the keys, and remembers the view per folder", async () => {
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "View as columns" }));
    expect(document.querySelector(".finder-columns")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("kos.finder.views")!)).toEqual({ [G]: "columns" });
    press(`${G}/beds`);
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    // A folder's own column is its preview: no pane for it.
    expect(screen.queryByRole("complementary")).toBeNull();
    key("ArrowRight");
    expect(pointed()).toEqual([`${G}/beds/bed-1.md`]);
    expect(pane("bed-1.md")).toBeTruthy();
    expect(row(`${G}/beds`).className).toContain("is-way");
    key("ArrowLeft");
    expect(pointed()).toEqual([`${G}/beds`]);
    // Shift across two columns is no run: it picks nothing, and leaves no empty choice behind.
    press(`${G}/beds/bed-1.md`, { shiftKey: true });
    expect(picked()).toEqual([]);
    expect(screen.queryByRole("toolbar")).toBeNull();
    // The pane is the last column even with the list's preview put away.
    fireEvent.click(screen.getByRole("button", { name: "View as a list" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(screen.getByRole("button", { name: "View as columns" }));
    press(`${G}/a.md`);
    expect(pane("a.md")).toBeTruthy();
    expect(within(pane("a.md")).getByRole("button", { name: "Open" })).toBeTruthy();
  });

  it("draws the gallery as cards the keys walk, a row of them at a time", async () => {
    await openGarden();
    fireEvent.click(screen.getByRole("button", { name: "View as a gallery" }));
    expect(document.querySelectorAll(".finder-card")).toHaveLength(5);
    press(`${G}/a.md`);
    expect(row(`${G}/a.md`).className).toContain("is-open");
    key("ArrowRight");
    expect(pointed()).toEqual([`${G}/b.txt`]);
    // jsdom lays nothing out: every card is on one row, so down moves by all of them.
    key("ArrowUp");
    expect(pointed()).toEqual([`${G}/beds`]);
    press(`${G}/c.txt`, { metaKey: true });
    expect(picked()).toEqual([`${G}/beds`, `${G}/c.txt`]);
    expect(row(`${G}/c.txt`).querySelector(".finder-card-box")).toBeTruthy();
    key("Escape");
    // A long press opens a card's menu, as it does a row's, at any width: Select picks it.
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(row(`${G}/a.md`), { pointerType: "touch", clientX: 5, clientY: 5 });
      act(() => vi.advanceTimersByTime(600));
      fireEvent.pointerUp(row(`${G}/a.md`), { pointerType: "touch" });
      fireEvent.click(words(`${G}/a.md`));
    } finally {
      vi.useRealTimers();
    }
    // The long press opened its menu, which holds Select.
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    expect(picked()).toEqual([`${G}/a.md`]);
    tap(words(`${G}/b.txt`));
    expect(picked()).toEqual([`${G}/a.md`, `${G}/b.txt`]);
  });

  it("hides KOS's own files until asked, and remembers the choice", async () => {
    render(<Finder page path="." />);
    await screen.findByText("downloads");
    expect(screen.queryByText("kos.sqlite")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitemcheckbox", { name: "Show KOS's files" }));
    expect(await screen.findByText("kos.sqlite")).toBeTruthy();
    expect(localStorage.getItem("kos.finder.showOwn")).toBe("1");
  });

  it("goes into a folder on a tap and opens a file, and picks on a long press: a finger has no double press or other button", async () => {
    // No room for the pane beside: a tapped file opens.
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("640px") && !q.includes("max-width"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    tap(words(`${G}/a.md`));
    await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith(`${G}/a.md`, true));
    fireEvent.keyDown(await screen.findByRole("region", { name: "a.md" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "a.md" })).toBeNull());
    // A click from a mouse still only points.
    fireEvent.pointerDown(words(`${G}/b.txt`), { pointerType: "mouse" });
    fireEvent.click(words(`${G}/b.txt`));
    expect(pointed()).toEqual([`${G}/b.txt`]);
    expect(screen.queryByRole("region", { name: "b.txt" })).toBeNull();
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(row(`${G}/c.txt`), { pointerType: "touch", clientX: 5, clientY: 5 });
      act(() => vi.advanceTimersByTime(600));
      fireEvent.pointerUp(row(`${G}/c.txt`), { pointerType: "touch" });
      fireEvent.click(words(`${G}/c.txt`));
    } finally {
      vi.useRealTimers();
    }
    // The long press opened its menu, which holds Select.
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    expect(picked()).toEqual([`${G}/c.txt`]);
    // While choosing, a tap picks; the bulk bar's ⋯ is the row's menu.
    tap(words(`${G}/a.md`));
    expect(picked()).toEqual([`${G}/a.md`, `${G}/c.txt`]);
    fireEvent.click(within(screen.getByRole("toolbar")).getByRole("button", { name: "More" }));
    expect(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Duplicate/ })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Clear the choice" }));
    tap(words(`${G}/beds`));
    await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith(`${G}/beds`));
  });

  it("names a folder before making it at the workspace's top level, which cannot be renamed after", async () => {
    const mkdir = vi.spyOn(api, "makeDir").mockImplementation(async (path) => ({ path }));
    render(<Finder page path="." />);
    await screen.findByText("downloads");
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    expect(mkdir).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    const field = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(field.value).toBe("untitled folder");
    fireEvent.change(field, { target: { value: "archive" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(mkdir).toHaveBeenCalledWith("archive"));
  });

  it("makes a folder elsewhere at once, its name a field to type over", async () => {
    const mkdir = vi.spyOn(api, "makeDir").mockImplementation(async (path) => {
      tree[G]!.push(d(path, "dir"));
      return { path };
    });
    await openGarden();
    key("n", { metaKey: true, shiftKey: true });
    await waitFor(() => expect(mkdir).toHaveBeenCalledWith(`${G}/untitled folder`));
    const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rename untitled folder" });
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "untitled folder".length]);
  });

  it("marks KOS's own files and offers nothing that would change them, saying why", async () => {
    localStorage.setItem("kos.finder.showOwn", "1");
    const trash = vi.spyOn(api, "trashFile");
    render(<Finder page path="." />);
    await screen.findByText("kos.sqlite");
    expect(row("kos.sqlite").className).toContain("is-reserved");
    press("kos.sqlite");
    fireEvent.contextMenu(words("kos.sqlite"));
    const menu = await screen.findByRole("menu", { name: "Actions for kos.sqlite" });
    expect(within(menu).queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Move to trash" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Open" })).toBeNull();
    expect(within(menu).getByText(/KOS's own file/)).toBeTruthy();
    fireEvent.keyDown(menu, { key: "Escape" });
    key("Backspace", { metaKey: true });
    key("F2");
    key("Enter");
    fireEvent.doubleClick(words("kos.sqlite"));
    expect(trash).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "kos.sqlite" })).toBeNull();
    // The pane shows it, with no Open.
    expect(within(pane("kos.sqlite")).queryByRole("button", { name: "Open" })).toBeNull();
  });

  it("chooses the copy after Cmd+D, so the next Cmd+Delete trashes the copy and not the original", async () => {
    vi.spyOn(api, "copyFile").mockImplementation(async (from) => {
      const copy = from.replace("a.md", "a copy.md");
      tree[G]!.push(d(copy));
      return { path: copy };
    });
    const trash = vi.spyOn(api, "trashFile").mockImplementation(async (path) => ({ id: "1", path, name: "a copy.md", kind: "file", size: 1, trashedAt: 1 }));
    await openGarden();
    press(`${G}/a.md`);
    key("d", { metaKey: true });
    await waitFor(() => expect(pointed()).toEqual([`${G}/a copy.md`]));
    key("Backspace", { metaKey: true });
    await waitFor(() => expect(trash).toHaveBeenCalledWith(`${G}/a copy.md`));
    expect(trash).toHaveBeenCalledTimes(1);
  });

  it("opens the chosen file's own menu on the menu key and Shift+F10, the folder's with nothing chosen, and gives the keys back", async () => {
    await openGarden();
    press(`${G}/a.md`);
    key("ContextMenu");
    const menu = await screen.findByRole("menu", { name: "Actions for a.md" });
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(words(`${G}/a.md`));
    expect(pointed()).toEqual([`${G}/a.md`]);
    key("Escape");
    act(() => main().focus());
    key("F10", { shiftKey: true });
    expect(await screen.findByRole("menu", { name: "Folder actions" })).toBeTruthy();
  });

  it("finds by name below the folder, each row saying where it is, and by what files hold", async () => {
    const search = vi.spyOn(api, "searchFiles").mockImplementation(async (_path, _q, contents) => ({ entries: contents ? [{ ...d(`${G}/beds/bed-1.md`), line: 4, text: "tomato seedlings" }] : [d(`${G}/beds/bed-1.md`)], truncated: false }));
    await openGarden();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bed" } });
    await waitFor(() => expect(search).toHaveBeenCalledWith(G, "bed", false, expect.anything()));
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    expect(row(`${G}/beds/bed-1.md`).querySelector(".finder-where")?.textContent).toBe("beds");
    expect(row(`${G}/beds/bed-1.md`).querySelector(".finder-where")?.getAttribute("title")).toBe("Garden / beds");
    // Names or Contents, and how many, in the one row under the bar.
    const within_ = screen.getByRole("group", { name: "Search in" });
    expect(document.querySelector(".list-filter-tail")?.textContent).toBe("1 item");
    fireEvent.click(within(within_).getByRole("button", { name: "Contents" }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(G, "bed", true, expect.anything()));
    expect(await screen.findByText("Line 4: tomato seedlings")).toBeTruthy();
  });

  it("names a found file's folder from a panel's root, not the workspace's", async () => {
    vi.spyOn(api, "searchFiles").mockResolvedValue({ entries: [d(`${G}/beds/bed-1.md`)], truncated: false });
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "bed" } });
    expect(await screen.findByText("bed-1.md")).toBeTruthy();
    expect(row(`${G}/beds/bed-1.md`).querySelector(".finder-where")?.getAttribute("title")).toBe("beds");
  });

  it("points on a click, glances on Space, and opens on a double press or Return: three different things", async () => {
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    press(`${G}/a.md`);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "a.md" })).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    key(" ");
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: " " });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    key("Enter");
    expect(await screen.findByRole("region", { name: "a.md" })).toBeTruthy();
    expect(onNavigate).toHaveBeenLastCalledWith(`${G}/a.md`, true);
    fireEvent.keyDown(screen.getByRole("region", { name: "a.md" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "a.md" })).toBeNull());
    expect(pointed()).toEqual([`${G}/a.md`]);
    fireEvent.doubleClick(words(`${G}/b.txt`));
    expect(await screen.findByRole("region", { name: "b.txt" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("region", { name: "b.txt" }), { key: "Escape" });
    // A folder is gone into; a double press on a row's box or its chevron is theirs.
    fireEvent.doubleClick(row(`${G}/beds`).querySelector(".list-row-fold-btn")!);
    expect(onNavigate).not.toHaveBeenLastCalledWith(`${G}/beds`);
    fireEvent.doubleClick(words(`${G}/beds`));
    await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith(`${G}/beds`));
  });

  it("opens from Quick Look and from the pane, opens the file Quick Look shows on Return, and glances from the file view", async () => {
    await openGarden();
    press(`${G}/a.md`);
    key(" ");
    const look = await screen.findByRole("dialog", { name: "Quick Look: a.md" });
    fireEvent.click(within(look).getByRole("button", { name: "Open" }));
    const view = await screen.findByRole("region", { name: "a.md" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(view).getByRole("button", { name: "Quick Look" }));
    expect(await screen.findByRole("dialog", { name: "Quick Look: a.md" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(screen.getByRole("region", { name: "a.md" }), { key: "Escape" });
    await waitFor(() => expect(main()).toBeTruthy());
    press(`${G}/b.txt`);
    key(" ");
    await screen.findByRole("dialog", { name: "Quick Look: b.txt" });
    key("Enter");
    expect(await screen.findByRole("region", { name: "b.txt" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("region", { name: "b.txt" }), { key: "Escape" });
    await waitFor(() => expect(main()).toBeTruthy());
    press(`${G}/c.txt`);
    fireEvent.click(within(pane("c.txt")).getByRole("button", { name: "Open" }));
    expect(await screen.findByRole("region", { name: "c.txt" })).toBeTruthy();
  });

  it("opens an artifact's file on the artifact's page, and any other HTML in the file view", async () => {
    tree[G]!.push(d(`${G}/pages`, "dir"));
    tree[`${G}/pages`] = [d(`${G}/pages/board.html`), d(`${G}/pages/loose.html`)];
    vi.spyOn(api, "artifacts").mockResolvedValue([{ id: "board", path: `${G}/pages/board.html`, projectSlug: "garden", title: "Board", updatedAt: 1, kind: "html", artifactKind: "page" }]);
    render(<Finder page path={`${G}/pages`} />);
    await screen.findByText("board.html");
    fireEvent.doubleClick(words(`${G}/pages/board.html`));
    await waitFor(() => expect(window.location.hash).toBe("#/artifacts/board"));
    expect(screen.queryByRole("region", { name: "board.html" })).toBeNull();
    fireEvent.doubleClick(words(`${G}/pages/loose.html`));
    expect(await screen.findByRole("region", { name: "loose.html" })).toBeTruthy();
    window.location.hash = "";
  });

  it("opens a file elsewhere when its holder says where: a panel sends it to the Files page", async () => {
    const onOpenFile = vi.fn();
    await openPanel({ onOpenFile });
    fireEvent.doubleClick(words(`${G}/a.md`));
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledWith(`${G}/a.md`));
    expect(screen.queryByRole("region", { name: "a.md" })).toBeNull();
    press(`${G}/b.txt`);
    key("Enter");
    await waitFor(() => expect(onOpenFile).toHaveBeenLastCalledWith(`${G}/b.txt`));
  });

  it("shows a file opened by the address in the file view, at the line asked for", async () => {
    vi.spyOn(api, "file").mockImplementation(async (path): Promise<FileContent> => ({ path, size: 10, modifiedAt: 1, text: "one\ntwo\nthree", language: "text" }));
    Element.prototype.scrollIntoView = vi.fn();
    render(<Finder page path={G} opened={`${G}/c.txt`} focusLine={2} />);
    const view = await screen.findByRole("region", { name: "c.txt" });
    await waitFor(() => expect(view.querySelector(".preview-line")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Show in Finder only on a Mac host, never for KOS's own files", async () => {
    vi.spyOn(api, "status").mockResolvedValue({ halted: false, queueDepth: 0, crons: 0, pendingApprovals: 0, finder: true });
    const reveal = vi.spyOn(api, "revealFile").mockResolvedValue({ path: "x" });
    localStorage.setItem("kos.finder.showOwn", "1");
    render(<Finder page path="." />);
    await screen.findByText("kos.sqlite");
    press("downloads");
    fireEvent.contextMenu(words("downloads"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Show in Finder" }));
    expect(reveal).toHaveBeenCalledWith("downloads");
    expect(screen.queryByRole("menuitem", { name: /Open with/ })).toBeNull();
    fireEvent.contextMenu(words("kos.sqlite"));
    const menu = await screen.findByRole("menu", { name: "Actions for kos.sqlite" });
    expect(within(menu).queryByRole("menuitem", { name: "Show in Finder" })).toBeNull();
  });

  it("offers nothing of Finder's off a Mac", async () => {
    await openGarden();
    fireEvent.contextMenu(words(`${G}/a.md`));
    const menu = await screen.findByRole("menu", { name: "Actions for a.md" });
    expect(within(menu).queryByRole("menuitem", { name: "Show in Finder" })).toBeNull();
  });

  it("marks a file that came from outside text, in the pane", async () => {
    vi.spyOn(api, "fileInfo").mockImplementation(async (path): Promise<FileInfo> => ({ ...d(path), createdAt: 1, outside: true }));
    await openGarden();
    press(`${G}/a.md`);
    expect(await within(pane("a.md")).findByText("Outside text")).toBeTruthy();
  });

  it("is one column with no head in a narrow panel: whole names, folders open in place, no pane beside", async () => {
    width(320);
    tree[G]!.push(d(`${G}/bu252_final_cram_points_for_the_exam.md`, "file", 48_000));
    await openPanel();
    expect(document.querySelector(".finder-list--compact")).toBeTruthy();
    expect(document.querySelector(".finder-list-head")).toBeNull();
    expect(document.querySelector(".finder-divider")).toBeNull();
    // The name is whole, never cut in the middle, and says itself on hover.
    const long = row(`${G}/bu252_final_cram_points_for_the_exam.md`).querySelector(".finder-name")!;
    expect(long.textContent).toBe("bu252_final_cram_points_for_the_exam.md");
    expect(long.getAttribute("title")).toBe("bu252_final_cram_points_for_the_exam.md");
    expect(long.className).toContain("finder-name--wrap");
    // A folder opens in place, what it holds folded under it.
    fireEvent.click(screen.getByRole("button", { name: "Open beds here" }));
    await screen.findByText("bed-1.md");
    expect(row(`${G}/beds/bed-1.md`).closest(".list-row-fold")).toBeTruthy();
    press(`${G}/a.md`);
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("goes from a project's or a blob's folder to its own page by a long press, on a phone", async () => {
    width(390);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: /max-width: 640px/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(<Finder page onNavigate={() => undefined} onUp={() => undefined} />);
    await screen.findByRole("button", { name: "Garden" });
    for (const [name, to, hash] of [["Garden", "Open the project", "#/project/garden"], ["Plant watcher", "Open its chat", "#/blobs/plant-watcher"]] as const) {
      fireEvent.click(await screen.findByRole("button", { name: `More for ${name}` }));
      expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Open", to]);
      fireEvent.click(screen.getByRole("menuitem", { name: to }));
      expect(window.location.hash).toBe(hash);
    }
    window.location.hash = "";
  });

  it("drills in on a phone: the places are the root, a folder is pushed, a file is its page, and back goes up", async () => {
    width(390);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: /max-width: 640px/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
    const onNavigate = vi.fn();
    const onUp = vi.fn();
    render(<Finder page onNavigate={onNavigate} onUp={onUp} />);
    // The root: the places as rows, no folder shown.
    expect(await screen.findByRole("button", { name: "Garden" })).toBeTruthy();
    expect(document.querySelector(".finder--phone")).toBeTruthy();
    // A project's folder has a way to its project; a place that only opens has no menu.
    expect(screen.getByRole("button", { name: "More for Garden" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More for Trash" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Places" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Back/ })).toBeNull();
    tap(screen.getByRole("button", { name: "Garden" }));
    expect(onNavigate).toHaveBeenLastCalledWith(G);
    await screen.findByText("a.md");
    expect(document.querySelector(".finder-list--phone")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View as columns" })).toBeNull();
    // A folder's facts under its name; sorting is in the bar's menu, the order it is in ticked.
    expect(row(`${G}/beds`).textContent).toContain("Folder");
    expect(screen.queryByRole("group", { name: "Sort by" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const sorts = (): HTMLElement[] => screen.getAllByRole("menuitemradio").filter((i) => /^Sort by/.test(i.textContent ?? ""));
    expect(sorts().find((i) => i.getAttribute("aria-checked") === "true")?.textContent).toMatch(/^Sort by Name/);
    fireEvent.click(sorts().find((i) => /^Sort by Size/.test(i.textContent ?? ""))!);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(sorts().find((i) => i.getAttribute("aria-checked") === "true")?.textContent).toMatch(/^Sort by Size/);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Open beds here" })).toBeNull();
    // A file tapped is the pane as the page, its pair at the thumb.
    tap(words(`${G}/a.md`));
    const page = await screen.findByRole("region", { name: "a.md" });
    expect(page.className).toContain("list-pane--page");
    expect([...page.querySelectorAll(".list-pane-bottom button")].map((b) => b.textContent)).toEqual(["Open"]);
    fireEvent.click(within(page).getByRole("button", { name: "Back to Garden" }));
    await screen.findByText("a.md");
    // Back from a project's own folder is the places, told as a step up.
    fireEvent.click(screen.getByRole("button", { name: "Back to Files" }));
    expect(onUp).toHaveBeenLastCalledWith(null);
    expect(await screen.findByRole("button", { name: "Trash" })).toBeTruthy();
  });

  it("says Empty with an Upload button under a finger, where nothing is dropped", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("coarse"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(<Finder page path="downloads" />);
    expect(await screen.findByText("Empty")).toBeTruthy();
    expect(screen.queryByText(/Drop files/)).toBeNull();
    expect(within(main()).getByRole("button", { name: "Upload" })).toBeTruthy();
  });

  it("gives the bar a back, up a level, where the kit folds its crumbs away, in the history arrows' place", async () => {
    // A tablet upright: wider than a phone, narrower than the bar's crumbs need.
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 860px)" || q === "(min-width: 640px)", addEventListener: () => undefined, removeEventListener: () => undefined }));
    const onNavigate = vi.fn();
    const onUp = vi.fn();
    render(<Finder page path={`${G}/beds`} onNavigate={onNavigate} onUp={onUp} />);
    await screen.findByText("bed-1.md");
    expect(document.querySelector(".finder--phone")).toBeNull();
    expect(screen.queryByRole("button", { name: "Forward" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Garden" }));
    expect(onUp).toHaveBeenLastCalledWith(G);
    await screen.findByText("a.md");
    fireEvent.click(screen.getByRole("button", { name: "Back to projects" }));
    expect(onUp).toHaveBeenLastCalledWith("projects");
  });

  it("offers Select in a phone's menu, after which a tap picks", async () => {
    width(390);
    render(<Finder page path={G} />);
    await screen.findByText("a.md");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Select" }));
    expect(screen.getByRole("toolbar", { name: "Choose items" })).toBeTruthy();
    tap(words(`${G}/a.md`));
    expect(picked()).toEqual([`${G}/a.md`]);
    expect(screen.queryByRole("region", { name: "a.md" })).toBeNull();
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
    press(`${G}/a.md`);
    key("Enter");
    await screen.findByRole("region", { name: "a.md" });
    await settle();
    expect(position()).toBe(start + 1);
    history.back();
    await settle();
    await waitFor(() => expect(main()).toBeTruthy());
    expect(pointed()).toEqual([`${G}/a.md`]);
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
    press(`${G}/a.md`);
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

  it("gives a phone's Recents and Trash an entry of their own, so Back shuts that one layer", async () => {
    width(390);
    vi.spyOn(api, "fileTrash").mockResolvedValue({ items: [] });
    history.replaceState(null, "", "#/files");
    await settle();
    render(<Finder page />);
    await screen.findByRole("button", { name: "Trash" });
    const start = position();
    tap(screen.getByRole("button", { name: "Trash" }));
    await screen.findByRole("button", { name: "Empty trash" });
    await settle();
    expect(position()).toBe(start + 1);
    history.back();
    await settle();
    expect(await screen.findByRole("button", { name: "Garden" })).toBeTruthy();
    expect(position()).toBe(start);
    // Its own back takes the entry off with it.
    tap(screen.getByRole("button", { name: "Recents" }));
    await settle();
    expect(position()).toBe(start + 1);
    fireEvent.click(screen.getByRole("button", { name: "Back to Files" }));
    await settle();
    expect(await screen.findByRole("button", { name: "Garden" })).toBeTruthy();
    expect(position()).toBe(start);
  });

  it("shuts a file at the workspace's root, opened by its address, to the workspace's own address", async () => {
    tree["."]!.push(d("readme.md"));
    vi.spyOn(api, "fileInfo").mockImplementation(async (path) => ({ ...d(path, path.endsWith(".md") ? "file" : "dir"), createdAt: 1 }));
    history.replaceState(null, "", "#/files/readme.md?open=1");
    await settle();
    const onOpen = vi.fn();
    render(<FilesPage path="readme.md" onOpen={onOpen} />);
    await screen.findByRole("region", { name: "readme.md" });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await settle();
    // The folder by name: a bare #/files is a phone's places, not where the file was.
    expect(window.location.hash).toBe("#/files/.");
  });

  it("makes no entry of its own where the address holds the open file", async () => {
    const onNavigate = vi.fn();
    await openGarden({ onNavigate });
    const start = position();
    press(`${G}/a.md`);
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
    press(`${G}/a.md`);
    key("Enter");
    await settle();
    expect(window.location.hash).toBe("#/files/projects%2Fgarden%2Fa.md?open=1");
    expect(position()).toBe(start + 1);
    rerender(<FilesPage path="projects/garden/a.md" onOpen={onOpen} />);
    const view = await screen.findByRole("region", { name: "a.md" });
    // The app routes by the address: the folder's again once it changes.
    const route = (): void => rerender(<FilesPage path={decodeURIComponent(window.location.hash.replace(/^#\/files\//, "").split("?")[0]!)} onOpen={onOpen} />);
    window.addEventListener("hashchange", route);
    // The page's bar has the way back; the view under it draws none of its own.
    expect(within(view).queryByRole("button", { name: /^Back/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await settle();
    window.removeEventListener("hashchange", route);
    // Nothing opened over the folder on the way back: no Quick Look for the file the address named a moment ago.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.hash).toBe("#/files/projects%2Fgarden");
    expect(position()).toBe(start);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
