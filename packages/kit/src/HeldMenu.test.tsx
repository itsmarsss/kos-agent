// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { heldItems, HoldMore, useHeldMenu } from "./HeldMenu.js";
import { Row } from "./List.js";

afterEach(cleanup);

describe("heldItems", () => {
  it("orders the verbs, then Select, then what destroys after a rule, and drops what is absent", () => {
    const act1 = (): void => undefined;
    const items = heldItems([{ label: "Open", act: act1 }, false, null, { label: "Edit", act: act1 }], { select: act1, danger: [{ label: "Delete", act: act1 }, false] });
    expect(items.map((i) => i.label)).toEqual(["Open", "Edit", "Select", "Delete"]);
    expect(items[3]).toMatchObject({ danger: true, divided: true });
    expect(items[2]?.danger).toBeUndefined();
  });
});

function Page({ open, verb }: { open: () => void; verb: () => void }): ReactElement {
  const held = useHeldMenu((id) => (id === "none" ? undefined : { label: id, items: heldItems([{ label: "Open", act: open }, { label: "Rename", act: verb }]) }));
  return (
    <div>
      <ul {...held.area}>
        <li data-hold-id="a" className={held.held === "a" ? "is-held" : undefined}>
          <button type="button" data-row-main="" onClick={open}>
            Alpha
          </button>
          <HoldMore id="a" name="Alpha" menu={held} />
        </li>
        <li data-hold-id="none">
          <button type="button" data-row-main="" onClick={open}>
            No verbs
          </button>
        </li>
      </ul>
      {held.menu}
    </div>
  );
}

describe("useHeldMenu", () => {
  it("opens a row's menu on a finger's long press, and a tap still opens the row", () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn();
      const verb = vi.fn();
      const { container } = render(<Page open={open} verb={verb} />);
      const main = container.querySelector('[data-hold-id="a"] [data-row-main]')!;
      fireEvent.click(main);
      expect(open).toHaveBeenCalledTimes(1);
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 20, clientY: 30 });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Open", "Rename"]);
      expect(container.querySelector('[data-hold-id="a"]')?.classList.contains("is-held")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens no menu for a row with no verbs, nor for a finger that moved", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Page open={() => undefined} verb={() => undefined} />);
      fireEvent.pointerDown(container.querySelector('[data-hold-id="none"] [data-row-main]')!, { pointerType: "touch", clientX: 20, clientY: 30 });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole("menu")).toBeNull();
      const main = container.querySelector('[data-hold-id="a"] [data-row-main]')!;
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 20, clientY: 30 });
      fireEvent.pointerMove(main, { pointerType: "touch", clientX: 20, clientY: 60 });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole("menu")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reaches the same menu from the More button, for a keyboard", () => {
    render(<Page open={() => undefined} verb={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "More for Alpha" }));
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("puts More in the Tab order on a phone alone, and gives the focus back to it as the menu shuts", () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width: 640px/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      render(<Page open={() => undefined} verb={() => undefined} />);
      const more = screen.getByRole("button", { name: "More for Alpha" });
      expect(more.tabIndex).toBe(0);
      more.focus();
      fireEvent.keyDown(more, { key: "Enter" });
      fireEvent.click(more);
      const first = screen.getByRole("menuitem", { name: "Open" });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(more);
    } finally {
      window.matchMedia = was;
    }
    cleanup();
    render(<Page open={() => undefined} verb={() => undefined} />);
    expect(screen.getByRole("button", { name: "More for Alpha" }).tabIndex).toBe(-1);
  });

  it("forgets a held row that is gone, so its menu does not come back with a row of that id", () => {
    function Vanishing({ there }: { there: boolean }): ReactElement {
      const held = useHeldMenu((id) => (there && id === "a" ? { label: "Alpha", items: [{ label: "Open", act: () => undefined }] } : undefined));
      return (
        <div>
          <button type="button" onClick={() => held.onHold("a", { x: 1, y: 1 })}>
            hold
          </button>
          {held.menu}
        </div>
      );
    }
    const { rerender } = render(<Vanishing there />);
    fireEvent.click(screen.getByRole("button", { name: "hold" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    rerender(<Vanishing there={false} />);
    rerender(<Vanishing there />);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("a Row with a held menu", () => {
  it("has a long press and a More only where its menu holds something", () => {
    function Rows(): ReactElement {
      const held = useHeldMenu((id) => ({ label: id, items: id === "a" ? [{ label: "Open", act: () => undefined }] : [] }));
      return (
        <ul>
          <Row id="a" title="Alpha" onOpen={() => undefined} {...held.row("a")} />
          <Row id="b" title="Beta" onOpen={() => undefined} {...held.row("b")} />
          {held.menu}
        </ul>
      );
    }
    vi.useFakeTimers();
    try {
      const { container } = render(<Rows />);
      const row = (id: string): Element => container.querySelector(`[data-row-id="${id}"]`)!;
      expect([row("a").hasAttribute("data-row-hold"), row("b").hasAttribute("data-row-hold")]).toEqual([true, false]);
      const press = (id: string): void => {
        fireEvent.pointerDown(row(id).querySelector("[data-row-main]")!, { pointerType: "touch", clientX: 20, clientY: 30 });
        act(() => void vi.advanceTimersByTime(600));
      };
      press("b");
      expect(screen.queryByRole("menu")).toBeNull();
      expect(row("b").className).not.toContain("is-held");
      press("a");
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(row("a").className).toContain("is-held");
    } finally {
      vi.useRealTimers();
    }
  });
});
