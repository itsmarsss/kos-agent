// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { scrollLocked } from "@kos/kit";

import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
import { startHistory } from "./navhistory.js";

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
