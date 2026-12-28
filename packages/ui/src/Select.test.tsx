// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "./Select.js";

afterEach(cleanup);

const OPTIONS = [
  { value: "gpt-5.5", label: "GPT-5.5" },
  { value: "gpt-5.4-mini", label: "GPT-5.4 mini" },
];

/**
 * Escape belongs to whatever is innermost: a select open in a drawer closes
 * itself and leaves the drawer, and gives the focus back to its button.
 */
describe("the select", () => {
  it("says what it holds as well as what it asks, and that it opens a list", () => {
    render(<Select value="gpt-5.4-mini" options={OPTIONS} onChange={() => undefined} label="Model" />);
    const button = screen.getByRole("button", { name: "Model" });
    expect(button.getAttribute("aria-haspopup")).toBe("listbox");
    expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe("GPT-5.4 mini");
  });

  it("takes its own Escape, so the drawer it sits in stays open", () => {
    const drawerEscape = vi.fn();
    const heard = (e: KeyboardEvent): void => (e.key === "Escape" ? drawerEscape() : undefined);
    window.addEventListener("keydown", heard);
    try {
      render(<Select value="gpt-5.5" options={OPTIONS} onChange={() => undefined} label="Model" />);
      const button = screen.getByRole("button", { name: "Model" });
      fireEvent.click(button);
      act(() => void fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" }));
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(drawerEscape).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
    } finally {
      window.removeEventListener("keydown", heard);
    }
  });

  it("shuts when Tab leaves its list, the focus back on its button", () => {
    render(<Select value="gpt-5.5" options={OPTIONS} onChange={() => undefined} label="Model" />);
    const button = screen.getByRole("button", { name: "Model" });
    fireEvent.click(button);
    act(() => void fireEvent.keyDown(screen.getByRole("listbox"), { key: "Tab" }));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("picks nothing by the second click of two on its button, where the list came over it", () => {
    const onChange = vi.fn();
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    render(<Select value="gpt-5.5" options={OPTIONS} onChange={onChange} label="Model" />);
    fireEvent.click(screen.getByRole("button", { name: "Model" }), { detail: 1 });
    const option = screen.getAllByRole("option")[1]!;
    clock.mockReturnValue(1_800);
    fireEvent.click(option, { detail: 2 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(option, { detail: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("keeps the row the keys are on when its choices come again in a new array", () => {
    const drawn = (options: typeof OPTIONS): ReactElement => <Select value="gpt-5.5" options={options} onChange={() => undefined} label="Model" />;
    const { rerender } = render(drawn(OPTIONS));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });
    const lit = document.querySelector(".is-cursor")?.textContent;
    rerender(drawn(OPTIONS.map((o) => ({ ...o }))));
    expect(document.querySelector(".is-cursor")?.textContent).toBe(lit);
    rerender(drawn([{ value: "new", label: "New" }, ...OPTIONS]));
    expect(document.querySelector(".is-cursor")?.textContent).toBe("GPT-5.5");
  });

  it("lights the row a pointer is moved to, and none that comes under a still one", () => {
    const onChange = vi.fn();
    const button = (render(<Select value="gpt-5.5" options={OPTIONS} onChange={onChange} label="Model" />), screen.getByRole("button", { name: "Model" }));
    fireEvent.pointerDown(button, { clientX: 40, clientY: 60 });
    fireEvent.click(button);
    const under = screen.getAllByRole("option")[1]!;
    const lit = (): string | null | undefined => document.querySelector(".is-cursor")?.textContent;
    fireEvent.mouseEnter(under, { clientX: 40, clientY: 60 });
    fireEvent.pointerMove(under, { clientX: 40, clientY: 60 });
    expect(lit()).toBe("GPT-5.5");
    fireEvent.pointerMove(under, { clientX: 40, clientY: 61 });
    expect(lit()).toBe("GPT-5.4 mini");
    // A key takes it on, and what scrolls under the pointer since does not take it back.
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });
    fireEvent.pointerMove(under, { clientX: 40, clientY: 61 });
    expect(lit()).toBe("GPT-5.5");
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("gpt-5.5");
  });

  it("picks from the keys and gives the focus back", () => {
    const onChange = vi.fn();
    render(<Select value="gpt-5.5" options={OPTIONS} onChange={onChange} label="Model" />);
    const button = screen.getByRole("button", { name: "Model" });
    fireEvent.click(button);
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("gpt-5.4-mini");
    expect(document.activeElement).toBe(button);
  });
});
