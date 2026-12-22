// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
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
