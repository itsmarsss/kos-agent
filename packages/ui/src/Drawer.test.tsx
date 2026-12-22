// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Drawer } from "./Drawer.js";
import { ConfirmButton } from "./kit.js";
import { Modal } from "./Modal.js";
import { closeTo, startHistory } from "./navhistory.js";

afterEach(cleanup);

const frame = (): Promise<void> => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

function Page({ sheet }: { sheet: "drawer" | "modal" }): ReactElement {
  const [open, setOpen] = useState(false);
  const Sheet = sheet === "drawer" ? Drawer : Modal;
  return (
    <main data-focus-home tabIndex={-1}>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <button type="button">Behind</button>
      <Sheet open={open} title="Sheet" onClose={() => setOpen(false)}>
        <input aria-label="Name" />
        <button type="button">Save</button>
      </Sheet>
    </main>
  );
}

describe.each(["drawer", "modal"] as const)("the %s's focus", (sheet) => {
  it("goes in on open, stays in on Tab, shuts on Escape and goes back to the opener", async () => {
    render(<Page sheet={sheet} />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    await frame();
    // The body's first control, not the head's Close and not the page behind.
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
    screen.getByRole("button", { name: "Save" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await frame();
    expect(document.activeElement).toBe(opener);
  });
});

function Autofocused(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <main data-focus-home tabIndex={-1}>
      <button type="button" onClick={() => setOpen(true)}>
        New
      </button>
      <Drawer open={open} title="New" onClose={() => setOpen(false)}>
        <input aria-label="Name" autoFocus />
      </Drawer>
    </main>
  );
}

describe("a sheet whose field takes the focus as it mounts", () => {
  it("still gives the focus back to what opened it", async () => {
    render(<Autofocused />);
    const opener = screen.getByRole("button", { name: "New" });
    opener.focus();
    fireEvent.click(opener);
    await frame();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await frame();
    expect(document.activeElement).toBe(opener);
  });
});

/** Whether the page behind is held still (kit scrollLock.ts). */
const scrollLocked = (): boolean => document.documentElement.hasAttribute("data-scroll-lock");

/** The window answering `(pointer: coarse)` and `(max-width: 640px)` as a phone's does, or not. */
function asPhone(on: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: on && /coarse|max-width/.test(query), media: query, addEventListener() {}, removeEventListener() {} }));
}

describe("the drawer under a finger", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("waits for a tap before a field takes the focus, so the keyboard does not come up unasked", async () => {
    asPhone(true);
    render(<Autofocused />);
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    await frame();
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "New" }));
    // A sheet from the foot, which a finger pulls down.
    expect(screen.getByRole("dialog", { name: "New" }).classList.contains("kos-sheet")).toBe(true);
  });

  it("holds the page behind still while it is open", async () => {
    asPhone(false);
    render(<Page sheet="drawer" />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await frame();
    expect(scrollLocked()).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await frame();
    expect(scrollLocked()).toBe(false);
  });

  it("shuts on Back and leaves the page where it was", async () => {
    asPhone(false);
    history.replaceState(null, "", "#/schedule");
    const stop = startHistory(window);
    render(<Page sheet="drawer" />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await frame();
    expect(screen.getByRole("dialog", { name: "Sheet" })).toBeTruthy();
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    history.back();
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(window.location.hash).toBe("#/schedule");
    stop();
  });
});

/** The address, as the dashboard's routes read it. */
function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const read = (): void => setHash(location.hash);
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => (window.removeEventListener("hashchange", read), window.removeEventListener("popstate", read));
  }, []);
  return hash;
}

/** A schedule's drawer opened by its address, shut through it (App's closeCron). */
function ByAddress(): ReactElement {
  const open = useHash() === "#/schedule/backup";
  return (
    <Drawer open={open} title="Backup" backCloses={false} onClose={() => closeTo("#/schedule")}>
      <input aria-label="Name" />
    </Drawer>
  );
}

/** The schedule list's row, which opens the drawer by its address (App's onOpen). */
function ByRow(): ReactElement {
  return (
    <>
      <button type="button" onClick={() => (location.hash = "#/schedule/backup")}>
        Backup row
      </button>
      <ByAddress />
    </>
  );
}

/** A new blob's drawer: its × goes back to the list's address (AgentsPage). */
function NewBlob(): ReactElement {
  const open = useHash() === "#/blobs/new";
  return (
    <Drawer open={open} title="New blob" backCloses={false} onClose={() => closeTo("#/blobs")}>
      <input aria-label="Name" />
    </Drawer>
  );
}

describe("a drawer the address opens", () => {
  const settle = (ms = 60): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, ms)));
  let stop: () => void = () => undefined;
  afterEach(() => stop());
  /** The tab's history from `pages`, one link each, and the drawer's own last. */
  const visit = async (...pages: string[]): Promise<void> => {
    sessionStorage.clear();
    history.replaceState(null, "", pages[0]);
    stop = startHistory(window);
    for (const page of pages.slice(1)) {
      location.hash = page;
      await settle(20);
    }
  };
  const back = async (): Promise<void> => {
    history.back();
    await settle();
  };

  it("shuts by its ×, and the address with it", async () => {
    await visit("#/home", "#/schedule", "#/schedule/backup");
    render(<ByAddress />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(location.hash).toBe("#/schedule");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is left by one Back, and a second goes one page further", async () => {
    await visit("#/home", "#/schedule", "#/schedule/backup");
    const entries = history.length;
    render(<ByAddress />);
    await settle();
    expect(screen.getByRole("dialog", { name: "Backup" })).toBeTruthy();
    // No entry of its own: the address's is the one Back leaves.
    expect(history.length).toBe(entries);
    await back();
    expect(location.hash).toBe("#/schedule");
    expect(screen.queryByRole("dialog")).toBeNull();
    await back();
    expect(location.hash).toBe("#/home");
  });

  it("opened from its row, is left by one Back, and its × goes back to the list too", async () => {
    await visit("#/home", "#/schedule");
    render(<ByRow />);
    fireEvent.click(screen.getByRole("button", { name: "Backup row" }));
    await settle();
    expect(screen.getByRole("dialog", { name: "Backup" })).toBeTruthy();
    await back();
    expect(location.hash).toBe("#/schedule");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Backup row" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(location.hash).toBe("#/schedule");
    expect(screen.queryByRole("dialog")).toBeNull();
    await back();
    expect(location.hash).toBe("#/home");
  });

  it("shuts a new blob by its × onto the list it came from, so Back then leaves the list", async () => {
    await visit("#/home", "#/blobs", "#/blobs/new");
    render(<NewBlob />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(location.hash).toBe("#/blobs");
    expect(screen.queryByRole("dialog")).toBeNull();
    await back();
    expect(location.hash).toBe("#/home");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes back to the blobs from a new blob, and Back again leaves them", async () => {
    await visit("#/home", "#/blobs", "#/blobs/new");
    render(<NewBlob />);
    await settle();
    expect(screen.getByRole("dialog", { name: "New blob" })).toBeTruthy();
    await back();
    expect(location.hash).toBe("#/blobs");
    expect(screen.queryByRole("dialog")).toBeNull();
    await back();
    expect(location.hash).toBe("#/home");
  });
});

describe("a question over a drawer", () => {
  it("is shut by one Back, the drawer under it left open", async () => {
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    sessionStorage.clear();
    history.replaceState(null, "", "#/schedule");
    const stop = startHistory(window);
    function Asking(): ReactElement {
      return (
        <Drawer open title="Backup" onClose={() => undefined}>
          <ConfirmButton label="Delete" text="It goes." onConfirm={() => undefined} />
        </Drawer>
      );
    }
    render(<Asking />);
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    expect(screen.getByText("It goes.")).toBeTruthy();
    history.back();
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    expect(screen.queryByText("It goes.")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Backup" })).toBeTruthy();
    stop();
  });
});

describe("a confirm inside a drawer the address opens", () => {
  it("shuts the drawer through its address once confirmed, never back onto it", async () => {
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    sessionStorage.clear();
    history.replaceState(null, "", "#/home");
    const stop = startHistory(window);
    location.hash = "#/schedule";
    await act(() => new Promise<void>((r) => setTimeout(r, 20)));
    location.hash = "#/schedule/backup";
    await act(() => new Promise<void>((r) => setTimeout(r, 20)));
    function Deleting(): ReactElement {
      const open = useHash() === "#/schedule/backup";
      return (
        <Drawer open={open} title="Backup" backCloses={false} onClose={() => closeTo("#/schedule")}>
          <ConfirmButton label="Delete" text="It goes." onConfirm={() => closeTo("#/schedule")} />
        </Drawer>
      );
    }
    render(<Deleting />);
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!);
    await act(() => new Promise<void>((r) => setTimeout(r, 120)));
    expect(location.hash).toBe("#/schedule");
    expect(screen.queryByRole("dialog", { name: "Backup" })).toBeNull();
    history.back();
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    expect(location.hash).toBe("#/home");
    stop();
  });
});

describe("a confirm inside a drawer with a Back entry of its own", () => {
  it("acts once, and the drawer stays open", async () => {
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    sessionStorage.clear();
    history.replaceState(null, "", "#/schedule");
    const stop = startHistory(window);
    const confirmed = vi.fn();
    render(
      <Drawer open title="Backup" onClose={() => undefined}>
        <ConfirmButton label="Delete" text="It goes." onConfirm={confirmed} />
      </Drawer>,
    );
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(() => new Promise<void>((r) => setTimeout(r, 30)));
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!);
    // At its own step off, not at the give-up wait's end.
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    expect(confirmed).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog", { name: "Backup" })).toBeTruthy();
    expect(screen.queryByText("It goes.")).toBeNull();
    stop();
  });
});

describe("a dialog to fill under a finger", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("waits for a tap before its field takes the focus, where it is a form to fill", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }));
    render(
      <Modal open title="New claim" fieldsWait onClose={() => undefined}>
        <input aria-label="Name" />
      </Modal>,
    );
    await frame();
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "New claim" }));
  });
});
