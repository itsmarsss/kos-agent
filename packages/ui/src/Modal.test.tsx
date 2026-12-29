// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Modal } from "./Modal.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const frame = (): Promise<void> => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

/** The window's pointer: a finger's, or a mouse's. */
function pointer(coarse: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }));
}

function NewClaim(): ReturnType<typeof Modal> {
  return (
    <Modal open title="New claim" fieldsWait onClose={() => undefined}>
      <input aria-label="Name" />
    </Modal>
  );
}

describe("a dialog to fill", () => {
  it("waits for a tap before its field takes the focus, under a finger", async () => {
    pointer(true);
    render(<NewClaim />);
    await frame();
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "New claim" }));
  });

  it("starts in its field under a pointer", async () => {
    pointer(false);
    render(<NewClaim />);
    await frame();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
  });
});

describe("where a dialog is drawn", () => {
  const asked = (open: boolean, title = "Asks"): ReturnType<typeof Modal> => (
    <Modal open={open} title={title} onClose={() => undefined}>
      <input aria-label="Words" />
    </Modal>
  );
  const fullScreen = (el: Element | null): void => void Object.defineProperty(document, "fullscreenElement", { configurable: true, value: el });
  afterEach(() => fullScreen(null));

  it("is inside what has the whole screen, and over the page with what is typed once that is left", async () => {
    pointer(false);
    const deck = document.createElement("div");
    document.body.append(deck);
    const { rerender } = render(asked(false));
    fullScreen(deck);
    rerender(asked(true));
    await frame();
    const dialog = screen.getByRole("dialog", { name: "Asks" });
    expect(deck.contains(dialog)).toBe(true);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Words" });
    field.value = "half a line";
    field.focus();
    fullScreen(null);
    act(() => void document.dispatchEvent(new Event("fullscreenchange")));
    expect(deck.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(field.value).toBe("half a line");
    expect(document.activeElement).toBe(field);
    rerender(asked(true));
    expect(screen.getByRole("dialog", { name: "Asks" })).toBe(dialog);
    deck.remove();
  });

  it("is over what was open, whichever is written first, and the numbers start again once all have shut", async () => {
    pointer(false);
    const two = (first: boolean, second: boolean): ReactElement => (
      <>
        {asked(first, "First")}
        {asked(second, "Second")}
      </>
    );
    const at = (name: string): number => Number(screen.getByRole("dialog", { name }).closest<HTMLElement>(".kos-leaves")!.style.getPropertyValue("--over"));
    const { rerender, unmount } = render(two(false, true));
    rerender(two(true, true));
    expect(at("First")).toBeGreaterThan(at("Second"));
    unmount();
    render(asked(true, "Third"));
    expect(at("Third")).toBe(60);
  });
});
