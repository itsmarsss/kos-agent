// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskSheet } from "./TaskSheet.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A finger pulling the sheet down from its head, far enough to shut one that has nothing to keep. */
function pull(sheet: Element): void {
  const at = (y: number): Record<string, unknown> => ({ touches: [{ clientX: 100, clientY: y }], changedTouches: [{ clientX: 100, clientY: y }] });
  const head = sheet.querySelector(".sheet-head")!;
  for (const [type, y] of [["touchstart", 100], ["touchmove", 400], ["touchend", 400]] as const) {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), at(y));
    if (type === "touchend") Object.defineProperty(e, "touches", { value: [] });
    head.dispatchEvent(e);
  }
}

describe("a task's model sheet on a phone", () => {
  const sheet = (onClose = vi.fn(), onSave = vi.fn()) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
    render(<TaskSheet task={{ key: "reasoning", label: "Reasoning" }} setting={{}} route={undefined} providers={["openai"]} efforts={["low"]} models={[]} onClose={onClose} onSave={onSave} />);
    return { onClose, onSave, box: screen.getByRole("dialog", { name: "Reasoning" }) };
  };

  it("shuts on a pull with nothing changed", async () => {
    const { onClose, box } = sheet();
    await act(async () => undefined);
    pull(box);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps an edited draft from a pull, and saves it from its foot", async () => {
    const { onClose, onSave, box } = sheet();
    await act(async () => undefined);
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gpt-5.5" } });
    pull(box);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ model: "gpt-5.5" });
  });
});
