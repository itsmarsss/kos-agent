// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Gutter } from "./Gutter.js";

function handle(grows: "right" | "left", value = 160): { el: HTMLElement; sizes: number[]; done: number[] } {
  const sizes: number[] = [];
  const done: number[] = [];
  const { container } = render(
    <Gutter label="the thing" value={value} min={64} max={480} fallback={160} grows={grows} onChange={(n) => sizes.push(n)} onDone={(n) => done.push(n)} onLeave={() => done.push(-1)} />,
  );
  const el = container.querySelector("button")!;
  // jsdom has no pointer capture; the handle asks for it on every press.
  (el as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined;
  return { el, sizes, done };
}

describe("Gutter", () => {
  it("moves a column with the pointer's x, either way", () => {
    const left = handle("right");
    fireEvent.pointerDown(left.el, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(left.el, { clientX: 140, clientY: 300 });
    expect(left.sizes).toEqual([200]);
    expect(left.el.getAttribute("aria-orientation")).toBe("vertical");

    // A column right of the handle grows as the handle moves left.
    const right = handle("left");
    fireEvent.pointerDown(right.el, { button: 0, clientX: 400, clientY: 100 });
    fireEvent.pointerMove(right.el, { clientX: 370, clientY: 500 });
    fireEvent.pointerUp(right.el, { clientX: 370, clientY: 500 });
    expect(right.sizes).toEqual([190]);
    expect(right.done).toEqual([190]);
  });

  it("takes the arrow keys, and stays within bounds", () => {
    const right = handle("left", 72);
    fireEvent.keyDown(right.el, { key: "ArrowLeft" });
    fireEvent.keyDown(right.el, { key: "ArrowUp" });
    fireEvent.blur(right.el);
    expect(right.done).toEqual([88]);
    const low = handle("left", 70);
    fireEvent.keyDown(low.el, { key: "ArrowRight" });
    fireEvent.blur(low.el);
    fireEvent.dblClick(low.el);
    expect(low.done).toEqual([64, 160]);
  });

  /** A column that folds, and what it was told, in order. */
  function folding(value: number, collapsed: boolean): { el: HTMLElement; heard: string[] } {
    cleanup();
    const heard: string[] = [];
    const say = (name: string) => (n?: number) => void heard.push(n === undefined ? name : `${name} ${n}`);
    const { container } = render(<Gutter label="the thing" value={value} min={64} max={480} fallback={160} grows="right" collapsed={collapsed} onChange={say("to")} onDone={say("done")} onLeave={say("leave")} onCollapse={say("fold")} onExpand={say("open")} />);
    const el = container.querySelector("button")!;
    (el as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined;
    return { el, heard };
  }

  it("folds by a key at its narrowest, and opens by a key or a reset", () => {
    const step = (value: number, collapsed: boolean, key: string): string[] => {
      const { el, heard } = folding(value, collapsed);
      fireEvent.keyDown(el, { key });
      fireEvent.blur(el);
      return heard;
    };
    expect(step(70, false, "ArrowLeft")).toEqual(["to 64", "done 64"]);
    expect(step(64, false, "ArrowLeft")).toEqual(["fold", "leave"]);
    expect(step(200, true, "ArrowLeft")).toEqual([]);
    expect(step(200, true, "ArrowRight")).toEqual(["open", "leave"]);
    const { el, heard } = folding(200, true);
    fireEvent.dblClick(el);
    expect(heard).toEqual(["open", "done 160"]);
  });

  it("keeps nothing by a key that cannot move it, at its widest", () => {
    const { el, heard } = folding(480, false);
    fireEvent.keyDown(el, { key: "ArrowRight" });
    fireEvent.blur(el);
    expect(heard).toEqual(["leave"]);
  });

  it("settles the keys once, a second after the last of them", () => {
    vi.useFakeTimers();
    try {
      const { el, heard } = folding(200, false);
      fireEvent.keyDown(el, { key: "ArrowRight" });
      vi.advanceTimersByTime(900);
      fireEvent.keyDown(el, { key: "ArrowRight" });
      vi.advanceTimersByTime(900);
      expect(heard.splice(0)).toEqual(["to 216", "to 216"]);
      vi.advanceTimersByTime(200);
      fireEvent.blur(el);
      expect(heard).toEqual(["done 216"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles nothing by a press that does not move, nor a drag let go folded", () => {
    const { el, heard } = folding(200, false);
    fireEvent.pointerDown(el, { button: 0, clientX: 200 });
    fireEvent.pointerMove(el, { clientX: 200 });
    fireEvent.pointerUp(el, { clientX: 200 });
    expect(heard.splice(0)).toEqual(["leave"]);
    fireEvent.pointerDown(el, { button: 0, clientX: 200 });
    fireEvent.pointerMove(el, { clientX: 150 });
    fireEvent.pointerMove(el, { clientX: 0 });
    fireEvent.pointerUp(el, { clientX: 0 });
    expect(heard).toEqual(["to 150", "fold", "leave"]);
  });

  it("undoes a fold, or an opening, when the drag is taken away", () => {
    for (const [collapsed, to, did] of [[false, 0, ["fold", "open", "leave"]], [true, 300, ["open", "to 100", "fold", "leave"]]] as const) {
      const { el, heard } = folding(200, collapsed);
      fireEvent.pointerDown(el, { button: 0, clientX: 200 });
      fireEvent.pointerMove(el, { clientX: to });
      fireEvent.lostPointerCapture(el);
      expect(heard).toEqual(did);
    }
  });
});
