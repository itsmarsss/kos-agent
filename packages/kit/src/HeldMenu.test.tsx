// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { heldItems, HoldMore, useHeldMenu } from "./HeldMenu.js";
import { Tile } from "./Tile.js";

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
      <ul className="tiles" {...held.area}>
        <Tile id="a" title="Alpha" onOpen={open} held={held.held === "a"}>
          <HoldMore id="a" name="Alpha" menu={held} />
        </Tile>
        <Tile id="none" title="No verbs" onOpen={open} />
      </ul>
      {held.menu}
    </div>
  );
}

describe("useHeldMenu", () => {
  it("opens the tile's menu on a finger's long press, and a tap still opens the tile", () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn();
      const verb = vi.fn();
      const { container } = render(<Page open={open} verb={verb} />);
      const main = container.querySelector('[data-row-id="a"] [data-row-main]')!;
      fireEvent.click(main);
      expect(open).toHaveBeenCalledTimes(1);
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 20, clientY: 30 });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.getByRole("menu")).toBeTruthy();
      expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Open", "Rename"]);
      expect(container.querySelector('[data-row-id="a"]')?.classList.contains("is-held")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens no menu for a row with no verbs, nor for a finger that moved", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Page open={() => undefined} verb={() => undefined} />);
      fireEvent.pointerDown(container.querySelector('[data-row-id="none"] [data-row-main]')!, { pointerType: "touch", clientX: 20, clientY: 30 });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole("menu")).toBeNull();
      const main = container.querySelector('[data-row-id="a"] [data-row-main]')!;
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
});
